import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    pin_hash TEXT NOT NULL,
    is_owner INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    label TEXT
  );
  CREATE TABLE login_codes (
    code_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE login_failures (key TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX login_failures_key ON login_failures(key, at);

  CREATE TABLE brackets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL,
    phase TEXT NOT NULL,
    rules TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    archived_at TEXT,
    invite_token TEXT NOT NULL UNIQUE,
    spectate_token TEXT NOT NULL UNIQUE,
    judge_token TEXT NOT NULL UNIQUE,
    coin TEXT,
    champion TEXT,
    judge_vote TEXT,
    seq INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE bracket_players (
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    slot TEXT NOT NULL,
    user_id TEXT REFERENCES users(id),
    name TEXT NOT NULL,
    half TEXT,
    locked_at TEXT,
    picks_final_at TEXT,
    PRIMARY KEY (bracket_id, slot)
  );
  CREATE TABLE regions (
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (bracket_id, idx)
  );
  CREATE TABLE entries (
    id TEXT PRIMARY KEY,
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    owner_slot TEXT NOT NULL,
    region INTEGER NOT NULL,
    seed INTEGER NOT NULL,
    seed_source TEXT,
    apple_id TEXT NOT NULL,
    song TEXT NOT NULL,
    added_at TEXT NOT NULL,
    added_seq INTEGER NOT NULL
  );
  CREATE INDEX entries_bracket ON entries(bracket_id);
  CREATE TABLE popularity (
    apple_id TEXT NOT NULL,
    source TEXT NOT NULL,
    value REAL NOT NULL,
    label TEXT NOT NULL,
    match_id TEXT,
    match_title TEXT,
    match_url TEXT,
    fetched_at TEXT NOT NULL,
    manual INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (apple_id, source)
  );
  CREATE TABLE picks (
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    winner_id TEXT NOT NULL,
    picker_slot TEXT NOT NULL,
    hot_take TEXT,
    at TEXT NOT NULL,
    PRIMARY KEY (bracket_id, round, slot)
  );
  CREATE TABLE reactions (
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    user_slot TEXT NOT NULL,
    emoji TEXT,
    robbed INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL,
    PRIMARY KEY (bracket_id, round, slot, user_slot)
  );
  CREATE TABLE posts (
    id TEXT PRIMARY KEY,
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    author_slot TEXT NOT NULL,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    at TEXT NOT NULL
  );
  CREATE TABLE duplicates (
    id TEXT PRIMARY KEY,
    bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
    entry_a TEXT NOT NULL,
    entry_b TEXT NOT NULL,
    keep_entry TEXT,
    loser_slot TEXT,
    coin TEXT,
    status TEXT NOT NULL,
    title TEXT NOT NULL
  );
  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bracket_id TEXT,
    user_name TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL
  );
  CREATE INDEX activity_bracket ON activity(bracket_id, id);
  CREATE TABLE api_cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,
  // 2: phones that asked for push notifications
  `
  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device TEXT,
    created_at TEXT NOT NULL,
    last_ok_at TEXT
  );
  CREATE INDEX push_user ON push_subscriptions(user_id);
  `,
];

export function openDb(dataDir: string, file = 'warped-madness.sqlite'): DB {
  let db: DB;
  if (file === ':memory:') {
    db = new Database(':memory:');
  } else {
    fs.mkdirSync(dataDir, { recursive: true });
    db = new Database(path.join(dataDir, file));
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

export const now = () => new Date().toISOString();

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}
export function setSetting(db: DB, key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** Simple key/value cache for outside API responses. */
export function cacheGet<T>(db: DB, key: string, allowStale = false): { value: T; fresh: boolean } | null {
  const row = db.prepare('SELECT value, expires_at FROM api_cache WHERE key = ?').get(key) as { value: string; expires_at: number } | undefined;
  if (!row) return null;
  const fresh = row.expires_at > Date.now();
  if (!fresh && !allowStale) return null;
  return { value: JSON.parse(row.value) as T, fresh };
}
export function cacheSet(db: DB, key: string, value: unknown, ttlMs: number) {
  const t = Date.now();
  db.prepare(
    'INSERT INTO api_cache (key, value, fetched_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at',
  ).run(key, JSON.stringify(value), t, t + ttlMs);
}
