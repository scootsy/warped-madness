// Push notifications and nudges: who gets told what, and that payloads really encrypt.
import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.WM_OFFLINE = '1';
process.env.ADMIN_CODE = 'letmein';
process.env.WEB_DIR = '/nonexistent';

const { openDb, cacheSet } = await import('../src/server/db');
const { createApp } = await import('../src/server/app');
const { Push } = await import('../src/server/push');
import webpush from 'web-push';
// @ts-expect-error: no type definitions for this small library (it comes with web-push)
import ece from 'http_ece';
import type { BracketState, Song } from '../src/shared/types';

const db = openDb('', ':memory:');
const sent: { endpoint: string; title: string; body: string; tag: string }[] = [];
const push = new Push(
  db,
  async (sub, payload) => {
    if (sub.endpoint.includes('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    const p = JSON.parse(payload);
    sent.push({ endpoint: sub.endpoint, title: p.title, body: p.body, tag: p.tag });
    return { statusCode: 201 };
  },
  true,
);
const app = createApp(db, { push });

const song = (i: number): Song => ({
  appleId: String(1000 + i),
  title: `Song ${i}`,
  artist: `Band ${i}`,
  artistId: String(500 + i),
  album: 'Album',
  collectionId: '1',
  year: 2005,
  releaseDate: '2005-01-01T00:00:00Z',
  artworkUrl: null,
  previewUrl: null,
  explicit: 'none',
  url: `https://music.apple.com/us/song/${1000 + i}`,
  durationMs: 1000,
  tags: [],
  trackNumber: 1,
});
for (let i = 0; i < 40; i++) cacheSet(db, `song:${1000 + i}`, song(i), 1e9);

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
const sub = (name: string) => ({ subscription: { endpoint: `https://push.test/${name}`, keys: { p256dh: 'BPx'.padEnd(87, 'x'), auth: 'authsecret12' } } });
const settle = () => new Promise((r) => setTimeout(r, 20));
const to = (name: string) => sent.filter((s) => s.endpoint.endsWith(`/${name}`));

const scott = new Client();
const mike = new Client();
let id = '';
const state = async (c: Client) => (await c.get<BracketState>(`/api/brackets/${id}`)).data;

describe('push notifications', () => {
  beforeAll(async () => {
    await app.ready();
    await scott.post('/api/setup', { name: 'Scott', pin: '1234', adminCode: 'letmein' });
  });

  it('keeps one set of server keys and hands out the public one', async () => {
    const r = await scott.get<{ publicKey: string; devices: number }>('/api/push/key');
    expect(r.data.publicKey).toBe(push.publicKey);
    expect(r.data.devices).toBe(0);
    expect(new Push(db).publicKey).toBe(push.publicKey); // stored, not remade
  });

  it('refuses addresses that aren’t real push services', () => {
    const strict = new Push(db);
    expect(() => strict.subscribe('u', { endpoint: 'https://192.168.1.10/hook', keys: { p256dh: 'x', auth: 'y' } }, null)).toThrow(/isn’t supported/);
    expect(() => strict.subscribe('u', { endpoint: 'http://web.push.apple.com/x', keys: { p256dh: 'x', auth: 'y' } }, null)).toThrow();
  });

  it('tells the creator when the opponent joins, and shows who has notifications on', async () => {
    expect((await scott.post('/api/push/subscribe', sub('scott'))).status).toBe(200);
    id = (await scott.post<{ id: string }>('/api/brackets', { title: 'Warped Madness', topic: 'Pop punk', size: 16, names: ['Scott', 'Mike'], rules: {} })).data.id;
    const token = (await state(scott)).links.invite!.split('/').pop();
    await mike.post(`/api/join/${token}`, { name: 'Mike', pin: '9876' });
    await settle();
    expect(to('scott').at(-1)?.title).toBe('Mike joined Warped Madness');
    expect((await mike.post('/api/push/subscribe', sub('mike'))).status).toBe(200);
    const s = await state(scott);
    expect(s.players.map((p) => p.notify)).toEqual([true, true]);
  });

  it('tells only the other player about a coin flip and the draft opening', async () => {
    // Either player can flip the coin, so there's no one to nudge yet.
    expect((await mike.post(`/api/brackets/${id}/nudge`)).status).toBe(409);
    const before = to('scott').length;
    await scott.post(`/api/brackets/${id}/coin`);
    await scott.post(`/api/brackets/${id}/start-draft`);
    await settle();
    expect(to('scott').length).toBe(before); // never notified about your own moves
    expect(to('mike').at(-2)?.title).toMatch(/^Scott flipped the coin/);
    expect(to('mike').at(-1)?.title).toBe('The draft is open');
  });

  it('says whose turn it is when one half locks, and nudges with what’s left', async () => {
    const s = await state(scott);
    const left = s.players.find((p) => p.slot === 'A')!.half === 'left';
    const mine = left ? [0, 1] : [2, 3];
    const theirs = left ? [2, 3] : [0, 1];
    for (let i = 0; i < 8; i++) await scott.post(`/api/brackets/${id}/entries`, { appleId: String(1000 + i), region: mine[i < 4 ? 0 : 1] });
    for (let i = 0; i < 3; i++) await mike.post(`/api/brackets/${id}/entries`, { appleId: String(1020 + i), region: theirs[0] });
    expect((await scott.post(`/api/brackets/${id}/lock`)).status).toBe(200);
    await settle();
    expect(to('mike').at(-1)).toMatchObject({ title: 'Scott locked their half', body: expect.stringContaining('3 of 8') });

    const n = await scott.post<{ to: string; sent: number }>(`/api/brackets/${id}/nudge`);
    expect(n.data).toEqual({ to: 'Mike', sent: 1 });
    expect(to('mike').at(-1)).toMatchObject({ title: '👋 Scott nudged you', body: 'Warped Madness: You have 3 of 8 songs in. Finish your half and lock it.' });
    expect((await scott.post<{ error: string }>(`/api/brackets/${id}/nudge`)).status).toBe(409); // too soon
    const wrongWay = await mike.post<{ error: string }>(`/api/brackets/${id}/nudge`);
    expect(wrongWay.status).toBe(409);
    expect(wrongWay.data.error).toMatch(/isn’t holding things up/);
    expect((await state(mike)).activity.some((a) => a.action === 'sent a nudge')).toBe(true);
  });

  it('tells the first locker when the reveal is ready', async () => {
    const s = await state(mike);
    const region = s.players.find((p) => p.slot === 'B')!.half === 'left' ? [0, 1] : [2, 3];
    for (let i = 3; i < 8; i++) await mike.post(`/api/brackets/${id}/entries`, { appleId: String(1020 + i), region: region[i < 4 ? 0 : 1] });
    expect((await mike.post(`/api/brackets/${id}/lock`)).status).toBe(200);
    await settle();
    expect(to('scott').at(-1)?.title).toBe('Both halves are locked');
  });

  it('drops a phone the push service says is gone, and can be turned off', async () => {
    await mike.post('/api/push/subscribe', sub('gone-phone'));
    expect((await mike.get<{ devices: number }>('/api/push/key')).data.devices).toBe(2);
    const r = await mike.post<{ sent: number }>('/api/push/test');
    expect(r.data.sent).toBe(1);
    expect((await mike.get<{ devices: number }>('/api/push/key')).data.devices).toBe(1);
    await mike.post('/api/push/unsubscribe', { endpoint: 'https://push.test/mike' });
    expect((await mike.get<{ devices: number }>('/api/push/key')).data.devices).toBe(0);
    expect((await state(scott)).players.find((p) => p.slot === 'B')!.notify).toBe(false);
  });
});

describe('push encryption', () => {
  it('produces a payload only the phone can read, signed with the server key', () => {
    // A phone's subscription keys, made the way a browser makes them.
    const phone = crypto.createECDH('prime256v1');
    phone.generateKeys();
    const authSecret = crypto.randomBytes(16);
    const subscription = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: phone.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') } };
    const vapid = webpush.generateVAPIDKeys();
    const payload = JSON.stringify({ title: 'Mike locked their half', body: 'Your turn', url: '/b/1', tag: 't' });
    const req = webpush.generateRequestDetails(subscription, payload, {
      TTL: 60,
      vapidDetails: { subject: 'https://warped.example', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    });
    expect(req.endpoint).toBe(subscription.endpoint);
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=.+, k=/);
    expect(String(req.headers.Authorization)).toContain(vapid.publicKey);
    const plain = ece.decrypt(req.body, { version: 'aes128gcm', privateKey: phone, authSecret: authSecret });
    expect(JSON.parse(plain.toString())).toMatchObject({ title: 'Mike locked their half' });
  });
});
