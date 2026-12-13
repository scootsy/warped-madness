import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config';
import { getSetting, now, setSetting, type DB } from './db';
import { bad, checkPin, forbidden, hashPin, HttpError, newId, sha256, shortCode, token } from './util';
import { fold } from '../shared/songs';

export interface User {
  id: string;
  name: string;
  isOwner: boolean;
}

export const SESSION_COOKIE = 'wm_sid';
const SESSION_DAYS = 400;

export function adminCode(db: DB): string {
  if (config.adminCode) return config.adminCode;
  let code = getSetting(db, 'generated_admin_code');
  if (!code) {
    code = shortCode(8);
    setSetting(db, 'generated_admin_code', code);
  }
  return code;
}

export function needsSetup(db: DB): boolean {
  return !db.prepare('SELECT 1 FROM users WHERE is_owner = 1').get();
}

function validName(name: string) {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 1 || n.length > 24) throw bad('Pick a name between 1 and 24 characters.');
  return n;
}
function validPin(pin: string) {
  if (!/^\d{4,8}$/.test(pin)) throw bad('Your PIN should be 4 to 8 digits.');
  return pin;
}

export function createUser(db: DB, name: string, pin: string, isOwner = false): User {
  const n = validName(name);
  validPin(pin);
  const key = fold(n);
  if (db.prepare('SELECT 1 FROM users WHERE name_key = ?').get(key)) throw bad(`Someone already goes by “${n}”. Try another name, or sign in.`, 'name_taken');
  const id = newId();
  db.prepare('INSERT INTO users (id, name, name_key, pin_hash, is_owner, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, n, key, hashPin(pin), isOwner ? 1 : 0, now());
  return { id, name: n, isOwner };
}

export function setPin(db: DB, userId: string, pin: string) {
  validPin(pin);
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(pin), userId);
}

export function renameUser(db: DB, userId: string, name: string) {
  const n = validName(name);
  const key = fold(n);
  const other = db.prepare('SELECT id FROM users WHERE name_key = ?').get(key) as { id: string } | undefined;
  if (other && other.id !== userId) throw bad(`Someone already goes by “${n}”.`);
  db.prepare('UPDATE users SET name = ?, name_key = ? WHERE id = ?').run(n, key, userId);
}

export function getUser(db: DB, id: string): User | null {
  const row = db.prepare('SELECT id, name, is_owner FROM users WHERE id = ?').get(id) as { id: string; name: string; is_owner: number } | undefined;
  return row ? { id: row.id, name: row.name, isOwner: !!row.is_owner } : null;
}

// ---- Rate limiting for PIN and code guesses ----
const WINDOW_MS = 15 * 60 * 1000;
function failures(db: DB, key: string) {
  const row = db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?').get(key, Date.now() - WINDOW_MS) as { n: number };
  return row.n;
}
function recordFailure(db: DB, key: string) {
  db.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').run(key, Date.now());
  db.prepare('DELETE FROM login_failures WHERE at < ?').run(Date.now() - WINDOW_MS);
}
function guard(db: DB, keys: string[], limit: number) {
  for (const k of keys) if (failures(db, k) >= limit) throw new HttpError(429, 'Too many wrong tries. Wait 15 minutes and try again.', 'rate_limited');
}

export function loginWithPin(db: DB, name: string, pin: string, ip: string): User {
  const key = fold(name.trim());
  guard(db, [`name:${key}`], 8);
  guard(db, [`ip:${ip}`], 30);
  const row = db.prepare('SELECT id, name, pin_hash, is_owner FROM users WHERE name_key = ?').get(key) as
    | { id: string; name: string; pin_hash: string; is_owner: number }
    | undefined;
  if (!row || !checkPin(String(pin), row.pin_hash)) {
    recordFailure(db, `name:${key}`);
    recordFailure(db, `ip:${ip}`);
    throw new HttpError(401, 'That name and PIN don’t match.', 'bad_login');
  }
  return { id: row.id, name: row.name, isOwner: !!row.is_owner };
}

/** One-time sign-in code (for a second device, or an owner-issued recovery link). */
export function createLoginCode(db: DB, userId: string, kind: 'device' | 'recovery'): { code: string; expiresAt: string } {
  const code = kind === 'device' ? shortCode(6) : token(18);
  const minutes = kind === 'device' ? 15 : 60 * 24;
  const expiresAt = new Date(Date.now() + minutes * 60000).toISOString();
  db.prepare('INSERT INTO login_codes (code_hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').run(sha256(code.toUpperCase()), userId, kind, expiresAt);
  return { code, expiresAt };
}

export function redeemLoginCode(db: DB, code: string, ip: string): User {
  guard(db, [`ip:${ip}`], 30);
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/gi, '');
  const row = db.prepare('SELECT user_id, expires_at, used_at FROM login_codes WHERE code_hash = ?').get(sha256(clean)) as
    | { user_id: string; expires_at: string; used_at: string | null }
    | undefined;
  if (!row || row.used_at || row.expires_at < now()) {
    recordFailure(db, `ip:${ip}`);
    throw new HttpError(401, 'That code is wrong or has expired.', 'bad_code');
  }
  db.prepare('UPDATE login_codes SET used_at = ? WHERE code_hash = ?').run(now(), sha256(clean));
  const user = getUser(db, row.user_id);
  if (!user) throw forbidden();
  return user;
}

// ---- Sessions ----
export function startSession(db: DB, reply: FastifyReply, req: FastifyRequest, user: User) {
  const t = token(32);
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen, label) VALUES (?, ?, ?, ?, ?)').run(
    sha256(t),
    user.id,
    now(),
    now(),
    String(req.headers['user-agent'] ?? '').slice(0, 120),
  );
  reply.setCookie(SESSION_COOKIE, t, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: req.protocol === 'https',
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

export function endSession(db: DB, req: FastifyRequest, reply: FastifyReply) {
  const t = req.cookies[SESSION_COOKIE];
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

const touched = new Map<string, number>();
export function sessionUser(db: DB, req: FastifyRequest): User | null {
  const t = req.cookies[SESSION_COOKIE];
  if (!t) return null;
  const h = sha256(t);
  const row = db
    .prepare('SELECT u.id, u.name, u.is_owner FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?')
    .get(h) as { id: string; name: string; is_owner: number } | undefined;
  if (!row) return null;
  const last = touched.get(h) ?? 0;
  if (Date.now() - last > 3600_000) {
    touched.set(h, Date.now());
    db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now(), h);
  }
  return { id: row.id, name: row.name, isOwner: !!row.is_owner };
}
