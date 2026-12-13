// End-to-end walk through a whole bracket over the HTTP API (no outside network).
import { beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.WM_OFFLINE = '1';
process.env.ADMIN_CODE = 'letmein';
process.env.WEB_DIR = '/nonexistent';

const { openDb, cacheSet } = await import('../src/server/db');
const { createApp } = await import('../src/server/app');
const { computeGames, picksMap, halfFinalRound, pickableGames, otherHalf } = await import('../src/shared/bracket');
const { computeStats } = await import('../src/shared/stats');
import type { BracketState, Song } from '../src/shared/types';

const db = openDb('', ':memory:');
const app = createApp(db);

function song(i: number, artist = `Band ${i}`, title = `Song ${i}`): Song {
  return {
    appleId: String(1000 + i),
    title,
    artist,
    artistId: String(500 + i),
    album: 'Album',
    collectionId: '1',
    year: 2000 + (i % 10),
    releaseDate: `${2000 + (i % 10)}-01-01T00:00:00Z`,
    artworkUrl: null,
    previewUrl: null,
    explicit: 'none',
    url: `https://music.apple.com/us/song/${1000 + i}`,
    durationMs: 1000,
    tags: [],
    trackNumber: 1,
  };
}
for (let i = 0; i < 80; i++) cacheSet(db, `song:${1000 + i}`, song(i), 1e9);
// A song both players want (different versions of the same song).
cacheSet(db, 'song:9001', { ...song(90, 'Story of the Year', 'Until the Day I Die'), appleId: '9001' }, 1e9);
cacheSet(db, 'song:9002', { ...song(91, 'Story of the Year', 'Until the Day I Die (10 Year Version)'), appleId: '9002' }, 1e9);
cacheSet(db, 'song:9003', { ...song(92, 'Story of the Year', 'Anthem of Our Dying Day'), appleId: '9003' }, 1e9);

class Client {
  cookie = '';
  async call<T = unknown>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: { 'x-wm': '1', cookie: this.cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers['set-cookie'];
    if (set) this.cookie = String(Array.isArray(set) ? set[0] : set).split(';')[0];
    return { status: res.statusCode, data: res.json() as T };
  }
  get = <T,>(u: string) => this.call<T>('GET', u);
  post = <T,>(u: string, b: unknown = {}) => this.call<T>('POST', u, b);
}

const scott = new Client();
const bro = new Client();
let id = '';
const state = async (c: Client) => (await c.get<BracketState>(`/api/brackets/${id}`)).data;

describe('a full bracket', () => {
  beforeAll(async () => {
    await app.ready();
  });

  it('sets up the owner and refuses a wrong setup code', async () => {
    expect((await scott.get<{ setupNeeded: boolean }>('/api/session')).data.setupNeeded).toBe(true);
    expect((await scott.post('/api/setup', { name: 'Scott', pin: '1234', adminCode: 'nope' })).status).toBe(401);
    const r = await scott.post<{ user: { isOwner: boolean } }>('/api/setup', { name: 'Scott', pin: '1234', adminCode: 'letmein' });
    expect(r.status).toBe(200);
    expect(r.data.user.isOwner).toBe(true);
  });

  it('rejects changes without the app header', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: scott.cookie } });
    expect(res.statusCode).toBe(403);
  });

  it('creates a bracket and the brother joins from the invite', async () => {
    const r = await scott.post<{ id: string }>('/api/brackets', {
      title: 'Warped Madness',
      topic: 'Pop punk',
      size: 16,
      names: ['Scott', 'Player 2'],
      rules: { artistCap: 1, dupRule: 'first', blindDraft: true, pickVisibility: 'sealed' },
    });
    id = r.data.id;
    const s = await state(scott);
    expect(s.links.invite).toMatch(/^\/join\//);
    const token = s.links.invite!.split('/').pop();
    expect((await bro.get(`/api/brackets/${id}`)).status).toBe(401);
    const j = await bro.post<{ bracketId: string }>(`/api/join/${token}`, { name: 'Mike', pin: '9876' });
    expect(j.status).toBe(200);
    const s2 = await state(bro);
    expect(s2.viewer.slot).toBe('B');
    expect(s2.players.find((p) => p.slot === 'B')!.name).toBe('Mike');
    expect((await new Client().post(`/api/join/${token}`, { name: 'Rando', pin: '1111' })).status).toBe(409);
  });

  it('assigns halves and starts the draft', async () => {
    expect((await scott.post(`/api/brackets/${id}/start-draft`)).status).toBe(409);
    expect((await bro.post(`/api/brackets/${id}/halves`, { leftSlot: 'A' })).status).toBe(403);
    expect((await scott.post(`/api/brackets/${id}/halves`, { leftSlot: 'A' })).status).toBe(200);
    expect((await scott.post(`/api/brackets/${id}/start-draft`)).status).toBe(200);
    expect((await state(scott)).phase).toBe('draft');
  });

  it('enforces regions, artist cap and blind draft', async () => {
    expect((await scott.post(`/api/brackets/${id}/entries`, { appleId: '1000', region: 2 })).status).toBe(403);
    expect((await scott.post(`/api/brackets/${id}/entries`, { appleId: '9001', region: 0 })).status).toBe(200);
    // Same artist again breaks the cap of 1.
    const same = await scott.post<{ error: string }>(`/api/brackets/${id}/entries`, { appleId: '9002', region: 0 });
    expect(same.data.error).toMatch(/already on your half/);
    const capped = await scott.post<{ error: string }>(`/api/brackets/${id}/entries`, { appleId: '9003', region: 0 });
    expect(capped.status).toBe(409);
    expect(capped.data.error).toMatch(/Artist cap/);
    for (let i = 1; i < 8; i++) expect((await scott.post(`/api/brackets/${id}/entries`, { appleId: String(1000 + i), region: i < 4 ? 0 : 1 })).status).toBe(200);
    // Brother adds the other version of Scott's song: allowed, because Blind Draft hides it.
    expect((await bro.post(`/api/brackets/${id}/entries`, { appleId: '9002', region: 2 })).status).toBe(200);
    for (let i = 40; i < 47; i++) expect((await bro.post(`/api/brackets/${id}/entries`, { appleId: String(1000 + i), region: i < 43 ? 2 : 3 })).status).toBe(200);
    const s = await state(bro);
    expect(s.entries.every((e) => e.ownerSlot === 'B')).toBe(true);
    expect(s.regions[0].filled).toBe(4);
  });

  it('moves songs between a player’s own regions', async () => {
    const s = await state(scott);
    const e = s.entries.find((x) => x.region === 0 && x.seed === 4)!;
    expect((await scott.post(`/api/brackets/${id}/entries/${e.id}/move`, { region: 0, seed: 1 })).status).toBe(200);
    const after = await state(scott);
    const moved = after.entries.find((x) => x.id === e.id)!;
    expect(moved.seed).toBe(1);
    expect(moved.seedSource).toBe('manual');
    expect(after.entries.filter((x) => x.region === 0).map((x) => x.seed).sort()).toEqual([1, 2, 3, 4]);
    // Full region: moving swaps.
    const other = after.entries.find((x) => x.region === 1 && x.seed === 2)!;
    expect((await scott.post(`/api/brackets/${id}/entries/${other.id}/move`, { region: 0, seed: 3 })).status).toBe(200);
    const s3 = await state(scott);
    expect(s3.entries.find((x) => x.id === other.id)).toMatchObject({ region: 0, seed: 3 });
    expect(s3.entries.filter((x) => x.region === 1).length).toBe(4);
  });

  it('locks, unlocks, and reveals with a duplicate to settle', async () => {
    expect((await scott.post(`/api/brackets/${id}/lock`)).status).toBe(200);
    expect((await scott.post(`/api/brackets/${id}/unlock`)).status).toBe(200);
    expect((await scott.post(`/api/brackets/${id}/lock`)).status).toBe(200);
    expect((await bro.post(`/api/brackets/${id}/lock`)).status).toBe(200);
    expect((await scott.post(`/api/brackets/${id}/unlock`)).status).toBe(403);
    const s = await state(bro);
    expect(s.phase).toBe('reveal');
    expect(s.entries.length).toBe(16);
    expect(s.duplicates.length).toBe(1);
    expect(s.duplicates[0].loserSlot).toBe('B'); // Scott entered it first
    expect((await bro.post(`/api/brackets/${id}/start-picks`)).status).toBe(409);
    const dupEntry = s.entries.find((e) => e.song.appleId === '9002')!;
    expect((await scott.post(`/api/brackets/${id}/entries/${dupEntry.id}/replace`, { appleId: '1050' })).status).toBe(403);
    expect((await bro.post(`/api/brackets/${id}/entries/${dupEntry.id}/replace`, { appleId: '1001' })).status).toBe(409); // Scott has that
    expect((await bro.post(`/api/brackets/${id}/entries/${dupEntry.id}/replace`, { appleId: '1050' })).status).toBe(200);
    expect((await bro.post(`/api/brackets/${id}/start-picks`)).status).toBe(200);
  });

  it('only lets each player pick the other half, round by round, sealed', async () => {
    let s = await state(scott);
    const scottHalf = s.players.find((p) => p.slot === 'A')!.half!;
    const games = computeGames(16, s.entries, picksMap(s.picks));
    const own = games[0].find((g) => g.half === scottHalf)!;
    expect((await scott.post(`/api/brackets/${id}/picks`, { round: 1, slot: own.slot, winnerId: own.a })).status).toBe(403);

    const pickAll = async (c: Client, slot: 'A' | 'B', underdog: boolean) => {
      for (let r = 1; r <= halfFinalRound(16); r++) {
        const st = await state(c);
        const half = otherHalf(st.players.find((p) => p.slot === slot)!.half!);
        const gs = computeGames(16, st.entries, picksMap(st.picks));
        for (const g of gs[r - 1].filter((x) => x.half === half)) {
          const ea = st.entries.find((e) => e.id === g.a)!;
          const eb = st.entries.find((e) => e.id === g.b)!;
          const win = underdog ? (ea.seed > eb.seed ? ea : eb) : ea.seed < eb.seed ? ea : eb;
          const res = await c.post(`/api/brackets/${id}/picks`, { round: r, slot: g.slot, winnerId: win.id, hotTake: r === 1 ? 'Easy call.' : undefined });
          expect(res.status).toBe(200);
        }
      }
    };
    // Can't skip ahead a round.
    const r2 = games[1].find((g) => g.half !== scottHalf)!;
    expect((await scott.post(`/api/brackets/${id}/picks`, { round: 2, slot: r2.slot, winnerId: 'x' })).status).toBe(409);

    await pickAll(scott, 'A', true);
    s = await state(bro);
    expect(s.picks.length).toBe(0); // sealed: Scott's picks hidden from Mike
    expect(s.picksHidden).toBe(true);
    await pickAll(bro, 'B', false);
    expect((await scott.post(`/api/brackets/${id}/finalize`)).status).toBe(200);
    expect((await bro.post(`/api/brackets/${id}/finalize`)).status).toBe(200);
    s = await state(bro);
    expect(s.phase).toBe('championship');
    expect(s.picks.length).toBe(14);
    const st = computeGames(16, s.entries, picksMap(s.picks));
    expect(pickableGames(16, st, 'left').every((g) => g.winner)).toBe(true);
  });

  it('lets the half owner react but not change picks', async () => {
    const s = await state(scott);
    const scottHalf = s.players.find((p) => p.slot === 'A')!.half!;
    const g = computeGames(16, s.entries, picksMap(s.picks))[0].find((x) => x.half === scottHalf)!;
    expect((await scott.post(`/api/brackets/${id}/reactions`, { round: 1, slot: g.slot, emoji: '🔥', robbed: true })).status).toBe(200);
    expect((await bro.post(`/api/brackets/${id}/reactions`, { round: 1, slot: g.slot, emoji: '🔥', robbed: false })).status).toBe(403);
    expect((await scott.post(`/api/brackets/${id}/picks`, { round: 1, slot: g.slot, winnerId: g.a })).status).toBe(403);
  });

  it('settles the final by concession and reports stats', async () => {
    expect((await bro.post(`/api/brackets/${id}/posts`, { body: 'Mine is better.' })).status).toBe(200);
    expect((await bro.post(`/api/brackets/${id}/concede`)).status).toBe(200);
    const s = await state(scott);
    expect(s.phase).toBe('complete');
    const champ = s.entries.find((e) => e.id === s.champion!.entryId)!;
    expect(champ.ownerSlot).toBe('A'); // Mike conceded, so Scott's song wins
    const stats = computeStats(s);
    expect(stats.pickers.find((p) => p.slot === 'A')!.upsets).toBeGreaterThan(0);
    expect(stats.pickers.find((p) => p.slot === 'B')!.chalkPct).toBe(100);
    expect(s.posts[0].body).toBe('Mine is better.');
  });

  it('lets the owner roll back and start a rematch', async () => {
    expect((await bro.post(`/api/brackets/${id}/admin/rollback`)).status).toBe(403);
    expect((await scott.post(`/api/brackets/${id}/admin/rollback`)).status).toBe(200);
    expect((await state(scott)).phase).toBe('championship');
    expect((await scott.post(`/api/brackets/${id}/admin/crown`, { entryId: (await state(scott)).entries[0].id })).status).toBeGreaterThanOrEqual(200);
    const rm = await bro.post<{ id: string }>(`/api/brackets/${id}/rematch`);
    expect(rm.status).toBe(200);
    const list = (await bro.get<{ id: string; phase: string }[]>('/api/brackets')).data;
    expect(list.length).toBe(2);
    const fresh = (await bro.get<BracketState>(`/api/brackets/${rm.data.id}`)).data;
    expect(fresh.players.every((p) => p.joined)).toBe(true);
    expect(fresh.players.find((p) => p.slot === 'A')!.half).toBe('right');
  });

  it('serves spectators read-only and signs in with a device code', async () => {
    const s = await state(scott);
    const watch = await new Client().get<BracketState>(`/api/watch/${s.links.spectate!.split('/').pop()}`);
    expect(watch.status).toBe(200);
    expect(watch.data.viewer.role).toBe('spectator');
    const code = await bro.post<{ code: string }>('/api/me/device-code');
    const phone = new Client();
    expect((await phone.post('/api/login/code', { code: code.data.code })).status).toBe(200);
    expect((await phone.get<{ user: { name: string } }>('/api/session')).data.user.name).toBe('Mike');
    expect((await phone.post('/api/login/code', { code: code.data.code })).status).toBe(401); // single use
    expect((await new Client().post('/api/login', { name: 'mike', pin: '9876' })).status).toBe(200);
    expect((await new Client().post('/api/login', { name: 'mike', pin: '0000' })).status).toBe(401);
  });
});
