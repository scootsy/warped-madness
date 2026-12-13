// Apple Music catalog through the free iTunes Search API, with caching, a rate limiter,
// and a workaround for the explicit-track gap (search hides explicit songs; lookup does not).
import { config } from './config';
import { cacheGet, cacheSet, type DB } from './db';
import { fetchJson, HttpError } from './util';
import { fold, normalizeAppleUrl, parseAppleLink, titleKey, versionTags } from '../shared/songs';
import type { SearchResult, Song } from '../shared/types';

interface ItunesTrack {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  trackName?: string;
  artistName?: string;
  artistId?: number;
  collectionName?: string;
  collectionId?: number;
  collectionArtistName?: string;
  releaseDate?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackExplicitness?: string;
  trackViewUrl?: string;
  trackTimeMillis?: number;
  trackNumber?: number;
}
interface ItunesResponse {
  resultCount: number;
  results: ItunesTrack[];
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

// ---- Rate limiter (token bucket shared by every Apple call) ----
let tokens = config.appleRatePerMinute;
let lastRefill = Date.now();
let backoffUntil = 0;
function takeToken(): boolean {
  const t = Date.now();
  if (t < backoffUntil) return false;
  const perMs = config.appleRatePerMinute / 60000;
  tokens = Math.min(config.appleRatePerMinute, tokens + (t - lastRefill) * perMs);
  lastRefill = t;
  if (tokens >= 1) {
    tokens -= 1;
    return true;
  }
  return false;
}
async function waitForToken(maxWaitMs: number) {
  const start = Date.now();
  while (!takeToken()) {
    if (Date.now() - start > maxWaitMs) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
  return true;
}

export class AppleBusyError extends HttpError {
  constructor() {
    super(503, 'Apple’s search needs a breather. Try again in a few seconds.', 'apple_busy');
  }
}

async function itunes(db: DB, endpoint: 'search' | 'lookup', params: Record<string, string | number>, ttlMs: number, maxWaitMs = 4000): Promise<ItunesResponse> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  qs.sort();
  const key = `itunes:${endpoint}?${qs}`;
  const cached = cacheGet<ItunesResponse>(db, key, true);
  if (cached?.fresh) return cached.value;
  if (config.offline) {
    if (cached) return cached.value;
    throw new AppleBusyError();
  }
  if (!(await waitForToken(maxWaitMs))) {
    if (cached) return cached.value;
    throw new AppleBusyError();
  }
  const { status, data } = await fetchJson<ItunesResponse>(`https://itunes.apple.com/${endpoint}?${qs}`, { timeoutMs: 9000 }).catch(() => ({
    status: 0,
    data: null,
  }));
  if (status === 403 || status === 429) backoffUntil = Date.now() + 30_000;
  if (status !== 200 || !data) {
    if (cached) return cached.value;
    throw new AppleBusyError();
  }
  cacheSet(db, key, data, ttlMs);
  return data;
}

export function toSong(t: ItunesTrack): Song {
  const year = t.releaseDate ? Number(t.releaseDate.slice(0, 4)) : null;
  return {
    appleId: String(t.trackId),
    title: t.trackName ?? 'Unknown',
    artist: t.artistName ?? 'Unknown',
    artistId: t.artistId ? String(t.artistId) : null,
    album: t.collectionName ?? '',
    collectionId: t.collectionId ? String(t.collectionId) : null,
    year: Number.isFinite(year) ? year : null,
    releaseDate: t.releaseDate ?? null,
    artworkUrl: t.artworkUrl100 ? t.artworkUrl100.replace(/\/\d+x\d+(bb)?(\.\w+)$/, '/{w}x{h}bb$2') : null,
    previewUrl: t.previewUrl ?? null,
    explicit: t.trackExplicitness === 'explicit' ? 'explicit' : t.trackExplicitness === 'cleaned' ? 'clean' : 'none',
    url: normalizeAppleUrl(t.trackViewUrl ?? '') ?? `https://music.apple.com/${config.storefront}/song/${t.trackId}`,
    durationMs: t.trackTimeMillis ?? null,
    tags: versionTags({
      trackName: t.trackName ?? '',
      collectionName: t.collectionName,
      collectionArtistName: t.collectionArtistName,
      trackExplicitness: t.trackExplicitness,
    }),
    trackNumber: t.trackNumber ?? null,
  };
}

const isSong = (t: ItunesTrack) => t.wrapperType === 'track' && (t.kind === 'song' || !t.kind) && !!t.trackId;

/** Up to 200 songs by an artist. Lookup returns explicit tracks that search leaves out. */
async function artistCatalog(db: DB, artistId: string, country: string): Promise<ItunesTrack[]> {
  const data = await itunes(db, 'lookup', { id: artistId, entity: 'song', limit: 200, country }, 7 * DAY, 2500);
  return data.results.filter(isSong);
}

const tokensOf = (s: string) => fold(s).split(' ').filter((w) => w && w !== 'the');

export async function searchSongs(db: DB, term: string, country = config.storefront): Promise<SearchResult[]> {
  const q = term.trim().slice(0, 100);
  if (q.length < 2) return [];
  const resultKey = `search-merged:${country}:${fold(q)}`;
  const cached = cacheGet<SearchResult[]>(db, resultKey);
  if (cached) return cached.value;

  const base = await itunes(db, 'search', { term: q, entity: 'song', limit: 25, country, media: 'music' }, DAY);
  const results: SearchResult[] = base.results.filter(isSong).map(toSong);

  // Explicit recovery: find the artists the player is searching for and check their catalog.
  const qTokens = new Set(tokensOf(q));
  const counts = new Map<string, number>();
  for (const r of base.results.filter(isSong)) {
    const aTokens = tokensOf(r.artistName ?? '');
    const named = aTokens.length > 0 && aTokens.every((t) => qTokens.has(t));
    if ((named || r.trackExplicitness === 'cleaned') && r.artistId) counts.set(String(r.artistId), (counts.get(String(r.artistId)) ?? 0) + (named ? 2 : 1));
  }
  const artistIds = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id);
  const have = new Set(results.map((r) => r.appleId));
  for (const aid of artistIds) {
    let catalog: ItunesTrack[] = [];
    try {
      catalog = await artistCatalog(db, aid, country);
    } catch {
      continue; // explicit recovery is best effort
    }
    const artistTokens = new Set(tokensOf(catalog[0]?.artistName ?? ''));
    const titleWords = [...qTokens].filter((t) => !artistTokens.has(t));
    const found = catalog.filter((t) => {
      if (t.trackExplicitness !== 'explicit' || have.has(String(t.trackId))) return false;
      if (!titleWords.length) return true;
      const tt = new Set(tokensOf(t.trackName ?? ''));
      return titleWords.every((w) => tt.has(w) || [...tt].some((x) => x.startsWith(w)));
    });
    // Original album versions first (no Live/Deluxe/compilation tags), oldest first.
    const ranked = found
      .map((t) => ({ ...toSong(t), recovered: true }) as SearchResult)
      .sort((a, b) => a.tags.length - b.tags.length || (a.releaseDate ?? '').localeCompare(b.releaseDate ?? ''))
      .slice(0, titleWords.length ? 8 : 6);
    // Inserting before a twin reverses order, so walk the list backwards.
    for (const song of ranked.reverse()) {
      have.add(song.appleId);
      // Put the explicit version right before its clean twin, or near the top for a title match.
      const k = titleKey(song.title);
      const twin = results.findIndex((r) => titleKey(r.title) === k);
      if (twin >= 0) results.splice(twin, 0, song);
      else if (titleWords.length) results.unshift(song);
      else results.push(song);
    }
  }
  const out = results.slice(0, 30);
  cacheSet(db, resultKey, out, 6 * HOUR);
  return out;
}

export async function lookupSong(db: DB, id: string, country = config.storefront): Promise<Song | null> {
  const data = await itunes(db, 'lookup', { id, country, entity: 'song' }, 30 * DAY, 6000);
  const t = data.results.find((r) => isSong(r) && String(r.trackId) === id) ?? data.results.find(isSong);
  return t ? toSong(t) : null;
}

export async function albumTracks(db: DB, albumId: string, country = config.storefront): Promise<Song[]> {
  const data = await itunes(db, 'lookup', { id: albumId, entity: 'song', limit: 200, country }, 30 * DAY, 6000);
  return data.results.filter(isSong).map(toSong);
}

/** Resolve any Apple Music share link: a song, or an album's track list to choose from. */
export async function resolveLink(db: DB, text: string): Promise<{ song: Song | null; album: Song[] }> {
  const parsed = parseAppleLink(text);
  if (!parsed) throw new HttpError(400, 'That doesn’t look like an Apple Music link.', 'bad_link');
  const countries = [...new Set([parsed.country, config.storefront, 'us'])];
  if (parsed.trackId) {
    for (const c of countries) {
      const s = await lookupSong(db, parsed.trackId, c);
      if (s) return { song: s, album: [] };
    }
  }
  if (parsed.albumId) {
    for (const c of countries) {
      const tracks = await albumTracks(db, parsed.albumId, c);
      if (tracks.length) return { song: null, album: tracks };
    }
  }
  throw new HttpError(404, 'Apple Music didn’t recognize that link.', 'link_not_found');
}

/** Top songs from artists the player already picked, for the song ideas drawer. */
export async function artistTopSongs(db: DB, artistId: string, country = config.storefront): Promise<Song[]> {
  const catalog = await artistCatalog(db, artistId, country);
  const seen = new Set<string>();
  const out: Song[] = [];
  for (const t of catalog) {
    const s = toSong(t);
    const k = titleKey(s.title);
    if (seen.has(k) || s.tags.some((x) => ['Live', 'Demo', 'Remix', 'Instrumental', 'Acoustic'].includes(x))) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= 15) break;
  }
  return out;
}
