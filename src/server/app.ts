import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { z, ZodError } from 'zod';
import { config } from './config';
import type { DB } from './db';
import {
  adminCode,
  createLoginCode,
  createUser,
  endSession,
  getUser,
  loginWithPin,
  needsSetup,
  redeemLoginCode,
  renameUser,
  sessionUser,
  setPin,
  startSession,
  type User,
} from './auth';
import { Brackets } from './brackets';
import { Push } from './push';
import { streamEvents, publish } from './events';
import { artistTopSongs, resolveLink, searchSongs } from './apple';
import { availableSources, candidates, chooseMatch, clearMatch, fetchMissing, refreshValues } from './popularity';
import { getArt, isAllowedArt } from './art';
import { checkPin, forbidden, HttpError } from './util';
import { SONG_IDEAS } from '../shared/ideas';
import type { PopSource, Song } from '../shared/types';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

const slot = z.enum(['A', 'B']);
const rulesSchema = z
  .object({
    artistCap: z.number().int().min(1).max(16).nullable(),
    blindDraft: z.boolean(),
    dupRule: z.enum(['first', 'coinflip']),
    pickVisibility: z.enum(['live', 'sealed']),
    champMethod: z.enum(['concede', 'judge', 'popularity']),
    popMode: z.enum(['blend', 'lastfm', 'youtube', 'deezer']),
  })
  .partial();
const sizeSchema = z.union([z.literal(16), z.literal(32), z.literal(64)]);

export function createApp(db: DB, opts: { push?: Push } = {}): FastifyInstance {
  const app = Fastify({ trustProxy: true, logger: process.env.NODE_ENV === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info' }, logController: new LogController({ disableRequestLogging: process.env.LOG_REQUESTS !== '1' }), bodyLimit: 256 * 1024 });
  const brackets = new Brackets(db);
  const push = opts.push ?? new Push(db);
  brackets.onNotice = (n) => {
    push.send(n).catch((e) => app.log.warn(`Push failed: ${(e as Error).message}`));
  };

  app.register(cookie);
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (req) => {
    req.user = req.url.startsWith('/api/') ? sessionUser(db, req) : null;
  });
  // Changes must come from our own app: a custom header can't be sent cross-site without CORS.
  app.addHook('preHandler', async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/') && req.headers['x-wm'] !== '1') {
      throw new HttpError(403, 'Missing app header.', 'csrf');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err instanceof ZodError) return reply.status(400).send({ error: 'Something in that request didn’t look right.', code: 'invalid', issues: err.issues });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong on the server.' });
  });

  const me = (req: FastifyRequest): User => {
    if (!req.user) throw new HttpError(401, 'Sign in first.', 'signed_out');
    return req.user;
  };
  const ip = (req: FastifyRequest) => req.ip ?? 'unknown';

  /** Kick off popularity lookups without making the player wait, then refresh screens. */
  const fetchNumbersLater = (bracketId: string, songs: Song[], force = false) => {
    void (async () => {
      for (const s of songs) await (force ? refreshValues(db, s) : fetchMissing(db, s));
      try {
        db.prepare('UPDATE brackets SET version = version + 1 WHERE id = ?').run(bracketId);
        const v = (db.prepare('SELECT version FROM brackets WHERE id = ?').get(bracketId) as { version: number } | undefined)?.version;
        if (v) publish(bracketId, v);
      } catch {
        /* bracket deleted meanwhile */
      }
    })();
  };

  // ---------------- Session ----------------
  app.get('/api/session', async (req) => ({
    setupNeeded: needsSetup(db),
    user: req.user,
    publicUrl: config.publicUrl,
    sources: availableSources(),
  }));

  app.post('/api/setup', async (req, reply) => {
    const body = z.object({ name: z.string(), pin: z.string(), adminCode: z.string() }).parse(req.body);
    if (!needsSetup(db)) throw forbidden('The app is already set up.');
    if (body.adminCode.trim() !== adminCode(db)) throw new HttpError(401, 'That setup code is wrong. It’s the ADMIN_CODE in your compose file (or in the container log).', 'bad_code');
    const user = createUser(db, body.name, body.pin, true);
    startSession(db, reply, req, user);
    return { user };
  });

  app.post('/api/login', async (req, reply) => {
    const body = z.object({ name: z.string().min(1), pin: z.string().min(1) }).parse(req.body);
    const user = loginWithPin(db, body.name, body.pin, ip(req));
    startSession(db, reply, req, user);
    return { user };
  });

  app.post('/api/login/code', async (req, reply) => {
    const body = z.object({ code: z.string().min(4) }).parse(req.body);
    const user = redeemLoginCode(db, body.code, ip(req));
    startSession(db, reply, req, user);
    return { user };
  });

  app.post('/api/logout', async (req, reply) => {
    endSession(db, req, reply);
    return { ok: true };
  });

  app.post('/api/me/device-code', async (req) => {
    const user = me(req);
    const { code, expiresAt } = createLoginCode(db, user.id, 'device');
    return { code, expiresAt, link: `/signin/${code}` };
  });

  app.post('/api/me', async (req) => {
    const user = me(req);
    const body = z.object({ name: z.string().optional(), pin: z.string().optional(), currentPin: z.string().optional() }).parse(req.body);
    if (body.pin) {
      const row = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(user.id) as { pin_hash: string };
      if (!body.currentPin || !checkPin(body.currentPin, row.pin_hash)) throw new HttpError(401, 'Your current PIN is wrong.');
      setPin(db, user.id, body.pin);
    }
    if (body.name) renameUser(db, user.id, body.name);
    return { user: getUser(db, user.id) };
  });

  app.get('/api/invite/:token', async (req) => {
    const { token } = req.params as { token: string };
    const row = brackets.rowByToken('invite', token);
    const players = brackets.players(row.id);
    const open = players.find((p) => !p.user_id);
    const creator = players.find((p) => p.slot === 'A');
    return { bracketId: row.id, title: row.title, topic: row.topic, size: row.size, from: creator?.name ?? '', open: !!open, openName: open?.name ?? null, alreadyIn: !!req.user && players.some((p) => p.user_id === req.user!.id) };
  });

  app.post('/api/join/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const body = z.object({ name: z.string().optional(), pin: z.string().optional() }).parse(req.body ?? {});
    let user = req.user;
    if (!user) {
      if (!body.name || !body.pin) throw new HttpError(401, 'Pick a name and PIN to join.', 'signed_out');
      brackets.rowByToken('invite', token); // check the link before making an account
      user = createUser(db, body.name, body.pin, false);
      startSession(db, reply, req, user);
    }
    const id = brackets.join(token, user);
    return { bracketId: id, user };
  });

  // ---------------- Admin (app owner) ----------------
  app.get('/api/admin/users', async (req) => {
    const user = me(req);
    if (!user.isOwner) throw forbidden();
    return db.prepare('SELECT id, name, is_owner AS isOwner, created_at AS createdAt FROM users ORDER BY created_at').all();
  });
  app.post('/api/admin/users/:id/recovery', async (req) => {
    const user = me(req);
    if (!user.isOwner) throw forbidden();
    const { id } = req.params as { id: string };
    if (!getUser(db, id)) throw new HttpError(404, 'No such player.');
    const { code, expiresAt } = createLoginCode(db, id, 'recovery');
    return { link: `/signin/${code}`, expiresAt };
  });

  // ---------------- Music ----------------
  app.get('/api/music/search', async (req) => {
    me(req);
    const { q } = z.object({ q: z.string().max(100) }).parse(req.query);
    const results = await searchSongs(db, q);
    brackets.rememberSongs(results);
    return { results };
  });

  app.post('/api/music/resolve', async (req) => {
    me(req);
    const { text } = z.object({ text: z.string().max(500) }).parse(req.body);
    const out = await resolveLink(db, text);
    brackets.rememberSongs([...(out.song ? [out.song] : []), ...out.album]);
    return out;
  });

  app.get('/api/music/ideas', async (req) => {
    const user = me(req);
    const { bracketId } = z.object({ bracketId: z.string() }).parse(req.query);
    const state = brackets.state(bracketId, { user });
    const mine = state.entries.filter((e) => e.ownerSlot === state.viewer.slot);
    const counts = new Map<string, number>();
    for (const e of mine) if (e.song.artistId) counts.set(e.song.artistId, (counts.get(e.song.artistId) ?? 0) + 1);
    const artistIds = [...counts.keys()].slice(-3);
    const fromArtists: Song[] = [];
    for (const aid of artistIds) {
      try {
        fromArtists.push(...(await artistTopSongs(db, aid)).slice(0, 6));
      } catch {
        /* Apple busy: just skip */
      }
    }
    brackets.rememberSongs(fromArtists);
    return { fromArtists, classics: SONG_IDEAS };
  });

  app.get('/api/art', async (req, reply) => {
    const { u, s } = z.object({ u: z.string().max(400), s: z.coerce.number().int().min(50).max(1200).default(300) }).parse(req.query);
    if (!isAllowedArt(u.replace('{w}', '1').replace('{h}', '1'))) throw new HttpError(400, 'Not an Apple artwork link.');
    const out = await getArt(u, s);
    if ('redirect' in out) return reply.redirect(out.redirect);
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    reply.type('image/jpeg');
    return reply.send(fs.createReadStream(out.file));
  });

  // ---------------- Brackets ----------------
  app.get('/api/brackets', async (req) => brackets.listFor(me(req)));

  app.post('/api/brackets', async (req) => {
    const user = me(req);
    const body = z
      .object({
        title: z.string().max(80),
        topic: z.string().max(120).default(''),
        size: sizeSchema,
        names: z.tuple([z.string().max(24), z.string().max(24)]),
        rules: rulesSchema,
        regionNames: z.array(z.string().max(32)).max(4).optional(),
      })
      .parse(req.body);
    return { id: brackets.create(user, body) };
  });

  const bid = (req: FastifyRequest) => (req.params as { id: string }).id;

  app.get('/api/brackets/:id', async (req) => brackets.state(bid(req), { user: me(req) }));
  app.get('/api/brackets/:id/events', async (req, reply) => {
    const state = brackets.state(bid(req), { user: me(req) });
    streamEvents(req, reply, state.id, state.version);
  });
  app.get('/api/brackets/:id/export', async (req, reply) => {
    const data = brackets.exportFile(bid(req), me(req));
    reply.header('content-disposition', `attachment; filename="warped-madness-${bid(req).slice(0, 8)}.json"`);
    return data;
  });

  const ok = { ok: true };
  app.patch('/api/brackets/:id/setup', async (req) => {
    const body = z
      .object({ title: z.string().max(80).optional(), topic: z.string().max(120).optional(), size: sizeSchema.optional(), names: z.tuple([z.string(), z.string()]).optional(), rules: rulesSchema.optional() })
      .parse(req.body);
    brackets.updateSetup(bid(req), me(req), body);
    return ok;
  });
  app.post('/api/brackets/:id/coin', async (req) => (brackets.flipForHalves(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/halves', async (req) => {
    const { leftSlot } = z.object({ leftSlot: slot }).parse(req.body);
    brackets.assignHalves(bid(req), me(req), leftSlot);
    return ok;
  });
  app.post('/api/brackets/:id/start-draft', async (req) => (brackets.startDraft(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/regions/:idx', async (req) => {
    const { name } = z.object({ name: z.string() }).parse(req.body);
    const idx = Number((req.params as { idx: string }).idx);
    if (![0, 1, 2, 3].includes(idx)) throw new HttpError(400, 'No such region.');
    brackets.renameRegion(bid(req), me(req), idx, name);
    return ok;
  });

  app.post('/api/brackets/:id/entries', async (req) => {
    const body = z.object({ appleId: z.string(), region: z.number().int().min(0).max(3) }).parse(req.body);
    const out = brackets.addSong(bid(req), me(req), body.appleId, body.region);
    fetchNumbersLater(bid(req), [out.song]);
    return { entryId: out.entryId, warning: out.warning };
  });
  app.delete('/api/brackets/:id/entries/:eid', async (req) => {
    brackets.removeSong(bid(req), me(req), (req.params as { eid: string }).eid);
    return ok;
  });
  app.post('/api/brackets/:id/entries/:eid/replace', async (req) => {
    const { appleId } = z.object({ appleId: z.string() }).parse(req.body);
    const out = brackets.replaceSong(bid(req), me(req), (req.params as { eid: string }).eid, appleId);
    const entry = brackets.entries(bid(req)).find((e) => e.id === (req.params as { eid: string }).eid);
    if (entry) fetchNumbersLater(bid(req), [JSON.parse(entry.song) as Song]);
    return out;
  });
  app.post('/api/brackets/:id/entries/:eid/move', async (req) => {
    const body = z.object({ region: z.number().int().min(0).max(3), seed: z.number().int().min(1).max(16) }).parse(req.body);
    brackets.moveSong(bid(req), me(req), (req.params as { eid: string }).eid, body.region, body.seed);
    return ok;
  });
  app.post('/api/brackets/:id/auto-seed', async (req) => {
    const { keepManual } = z.object({ keepManual: z.boolean().default(true) }).parse(req.body ?? {});
    brackets.autoSeed(bid(req), me(req), keepManual);
    return ok;
  });

  // Popularity
  const myEntrySong = (req: FastifyRequest) => {
    const user = me(req);
    const state = brackets.state(bid(req), { user });
    const e = state.entries.find((x) => x.id === (req.params as { eid: string }).eid);
    if (!e) throw new HttpError(404, 'That song isn’t in the bracket.');
    if (e.ownerSlot !== state.viewer.slot && !user.isOwner) throw forbidden('Only the song’s owner can change its match.');
    return { e, state };
  };
  app.post('/api/brackets/:id/popularity/fetch', async (req) => {
    const user = me(req);
    const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    const state = brackets.state(bid(req), { user });
    const mine = state.entries.filter((e) => e.ownerSlot === state.viewer.slot);
    fetchNumbersLater(bid(req), mine.map((e) => e.song), force);
    return { started: mine.length };
  });
  app.post('/api/brackets/:id/entries/:eid/popularity/refresh', async (req) => {
    const { e } = myEntrySong(req);
    await refreshValues(db, e.song);
    fetchNumbersLater(bid(req), []);
    return ok;
  });
  app.get('/api/brackets/:id/entries/:eid/popularity/candidates', async (req) => {
    const { e } = myEntrySong(req);
    const { source } = z.object({ source: z.enum(['lastfm', 'youtube', 'deezer']) }).parse(req.query);
    return { candidates: await candidates(db, e.song, source as PopSource) };
  });
  app.post('/api/brackets/:id/entries/:eid/popularity/select', async (req) => {
    const { e } = myEntrySong(req);
    const body = z.object({ source: z.enum(['lastfm', 'youtube', 'deezer']), matchId: z.string().nullable().optional(), url: z.string().nullable().optional(), clear: z.boolean().optional() }).parse(req.body);
    if (body.clear) clearMatch(db, e.song.appleId, body.source);
    else await chooseMatch(db, e.song, body.source, body.matchId ?? null, body.url ?? null);
    fetchNumbersLater(bid(req), []);
    return ok;
  });

  app.post('/api/brackets/:id/lock', async (req) => (brackets.lock(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/unlock', async (req) => (brackets.unlock(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/duplicates/:did/flip', async (req) => (brackets.flipDuplicate(bid(req), me(req), (req.params as { did: string }).did), ok));
  app.post('/api/brackets/:id/start-picks', async (req) => (brackets.startPicks(bid(req), me(req)), ok));

  app.post('/api/brackets/:id/picks', async (req) => {
    const body = z.object({ round: z.number().int(), slot: z.number().int(), winnerId: z.string(), hotTake: z.string().max(140).nullable().optional() }).parse(req.body);
    brackets.pick(bid(req), me(req), body.round, body.slot, body.winnerId, body.hotTake);
    return ok;
  });
  app.post('/api/brackets/:id/picks/hot-take', async (req) => {
    const body = z.object({ round: z.number().int(), slot: z.number().int(), hotTake: z.string().max(140).nullable() }).parse(req.body);
    brackets.setHotTake(bid(req), me(req), body.round, body.slot, body.hotTake);
    return ok;
  });
  app.post('/api/brackets/:id/finalize', async (req) => (brackets.finalizePicks(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/reactions', async (req) => {
    const body = z.object({ round: z.number().int(), slot: z.number().int(), emoji: z.string().max(16).nullable(), robbed: z.boolean().default(false) }).parse(req.body);
    brackets.react(bid(req), me(req), body.round, body.slot, body.emoji, body.robbed);
    return ok;
  });
  app.post('/api/brackets/:id/posts', async (req) => {
    const { body } = z.object({ body: z.string().max(1000) }).parse(req.body);
    brackets.post(bid(req), { user: me(req) }, body);
    return ok;
  });
  app.post('/api/brackets/:id/nudge', async (req) => {
    const out = brackets.nudge(bid(req), me(req));
    const sent = await push.send(out.notice);
    return { to: out.to, sent };
  });

  // Push notifications
  const subSchema = z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) });
  app.get('/api/push/key', async (req) => ({ publicKey: push.publicKey, devices: push.devices(me(req).id) }));
  app.post('/api/push/subscribe', async (req) => {
    const body = z.object({ subscription: subSchema, device: z.string().max(120).nullable().optional() }).parse(req.body);
    push.subscribe(me(req).id, body.subscription, body.device ?? null);
    return ok;
  });
  app.post('/api/push/unsubscribe', async (req) => {
    const body = z.object({ endpoint: z.string().max(2000) }).parse(req.body);
    push.unsubscribe(me(req).id, body.endpoint);
    return ok;
  });
  app.post('/api/push/test', async (req) => {
    const user = me(req);
    const sent = await push.send({ userIds: [user.id], title: 'Notifications are on', body: 'You’ll hear from Warped Madness when it’s your turn.', url: '/', tag: 'test' });
    return { sent };
  });

  app.post('/api/brackets/:id/concede', async (req) => (brackets.concede(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/settle-by-numbers', async (req) => (brackets.settleByNumbers(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/archive', async (req) => {
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    brackets.archive(bid(req), me(req), archived);
    return ok;
  });
  app.post('/api/brackets/:id/rematch', async (req) => ({ id: brackets.rematch(bid(req), me(req)) }));

  app.post('/api/brackets/:id/admin/rollback', async (req) => (brackets.rollback(bid(req), me(req)), ok));
  app.post('/api/brackets/:id/admin/unlock', async (req) => {
    const { slot: s } = z.object({ slot }).parse(req.body);
    brackets.adminUnlock(bid(req), me(req), s);
    return ok;
  });
  app.post('/api/brackets/:id/admin/reopen-picks', async (req) => {
    const { slot: s } = z.object({ slot }).parse(req.body);
    brackets.adminReopenPicks(bid(req), me(req), s);
    return ok;
  });
  app.post('/api/brackets/:id/admin/crown', async (req) => {
    const { entryId } = z.object({ entryId: z.string() }).parse(req.body);
    brackets.adminCrown(bid(req), me(req), entryId);
    return ok;
  });
  app.delete('/api/brackets/:id', async (req) => (brackets.remove(bid(req), me(req)), ok));

  // ---------------- Spectators and the guest judge ----------------
  app.get('/api/watch/:token', async (req) => {
    const row = brackets.rowByToken('spectate', (req.params as { token: string }).token);
    return brackets.state(row.id, { user: req.user, via: 'spectate' });
  });
  app.get('/api/watch/:token/events', async (req, reply) => {
    const row = brackets.rowByToken('spectate', (req.params as { token: string }).token);
    streamEvents(req, reply, row.id, row.version);
  });
  app.get('/api/judge/:token', async (req) => {
    const row = brackets.rowByToken('judge', (req.params as { token: string }).token);
    return brackets.state(row.id, { user: req.user, via: 'judge' });
  });
  app.get('/api/judge/:token/events', async (req, reply) => {
    const row = brackets.rowByToken('judge', (req.params as { token: string }).token);
    streamEvents(req, reply, row.id, row.version);
  });
  app.post('/api/judge/:token/vote', async (req) => {
    const body = z.object({ entryId: z.string(), name: z.string().max(24) }).parse(req.body);
    brackets.judgeVote((req.params as { token: string }).token, body.entryId, body.name);
    return ok;
  });
  app.post('/api/judge/:token/posts', async (req) => {
    const body = z.object({ body: z.string().max(1000), name: z.string().max(24) }).parse(req.body);
    const row = brackets.rowByToken('judge', (req.params as { token: string }).token);
    brackets.post(row.id, { user: null, via: 'judge' }, body.body, body.name);
    return ok;
  });

  app.get('/api/health', async () => ({ ok: true }));

  // ---------------- The web app ----------------
  if (fs.existsSync(config.webDir)) {
    app.register(fastifyStatic, {
      root: config.webDir,
      wildcard: false,
      setHeaders(res, filePath) {
        const set = (v: string) => {
          const r = res as unknown as { header?: (k: string, v: string) => void; setHeader?: (k: string, v: string) => void };
          if (r.setHeader) r.setHeader('cache-control', v);
          else r.header?.('cache-control', v);
        };
        set(filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        reply.header('cache-control', 'no-cache');
        return reply.sendFile('index.html');
      }
      return reply.status(404).send({ error: 'Not found.' });
    });
  }

  return app;
}
