// Popularity numbers for auto-seeding. Deezer needs no key; Last.fm and YouTube are used when
// their keys are set. Matches and numbers are cached per Apple track with the date fetched.
import { config } from './config';
import { cacheGet, cacheSet, now, type DB } from './db';
import { fetchJson, HttpError } from './util';
import { artistKeys, fold, formatCount, titleKey } from '../shared/songs';
import type { PopSource, PopValue, Song } from '../shared/types';

export interface Candidate {
  source: PopSource;
  id: string;
  title: string;
  subtitle: string;
  value: number | null;
  label: string;
  url: string | null;
  score: number; // how good a match it looks (higher is better)
}

export function availableSources(): PopSource[] {
  const s: PopSource[] = [];
  if (config.lastfmKey) s.push('lastfm');
  if (config.youtubeKey) s.push('youtube');
  s.push('deezer');
  return s;
}

const labelFor = (source: PopSource, value: number) =>
  source === 'lastfm' ? `${formatCount(value)} Last.fm plays` : source === 'youtube' ? `${formatCount(value)} YouTube views` : `${formatCount(value)} Deezer rank`;

/** Title without version noise, for searching other services. */
function plainTitle(song: Song) {
  return song.title
    .replace(/[([][^)\]]*(live|acoustic|remaster|version|demo|edit|mix|explicit|clean|feat\.?|ft\.?)[^)\]]*[)\]]/gi, '')
    .replace(/\s[-–]\s.*(live|remaster|version|acoustic).*$/i, '')
    .trim();
}
function mainArtist(song: Song) {
  return song.artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
}
function artistMatches(candidateArtist: string, song: Song) {
  const want = new Set(artistKeys(song.artist));
  return artistKeys(candidateArtist).some((a) => want.has(a));
}

// ---------------- Deezer (keyless) ----------------
interface DeezerTrack {
  id: number;
  title: string;
  rank: number;
  link: string;
  artist: { name: string };
  album: { title: string };
}
async function deezerSearch(q: string): Promise<DeezerTrack[]> {
  const { status, data } = await fetchJson<{ data?: DeezerTrack[] }>(`https://api.deezer.com/search?${new URLSearchParams({ q, limit: '10' })}`);
  if (status !== 200 || !data) throw new HttpError(503, 'Deezer is not answering right now.');
  return data.data ?? [];
}
async function deezerCandidates(song: Song): Promise<Candidate[]> {
  let list = await deezerSearch(`artist:"${mainArtist(song)}" track:"${plainTitle(song)}"`);
  if (!list.length) list = await deezerSearch(`${mainArtist(song)} ${plainTitle(song)}`);
  const want = titleKey(song.title);
  return list.map((t) => {
    let score = 0;
    if (artistMatches(t.artist.name, song)) score += 4;
    if (titleKey(t.title) === want) score += 4;
    if (/live|acoustic|remix|instrumental|karaoke/i.test(t.title) && !/live|acoustic|remix/i.test(song.title)) score -= 3;
    if (fold(t.album.title) === fold(song.album)) score += 1;
    return { source: 'deezer' as const, id: String(t.id), title: t.title, subtitle: `${t.artist.name} · ${t.album.title}`, value: t.rank, label: labelFor('deezer', t.rank), url: t.link, score };
  });
}
async function deezerById(id: string): Promise<Candidate | null> {
  const { status, data } = await fetchJson<DeezerTrack & { error?: unknown }>(`https://api.deezer.com/track/${encodeURIComponent(id)}`);
  if (status !== 200 || !data || data.error) return null;
  return { source: 'deezer', id: String(data.id), title: data.title, subtitle: `${data.artist.name} · ${data.album?.title ?? ''}`, value: data.rank, label: labelFor('deezer', data.rank), url: data.link, score: 0 };
}

// ---------------- Last.fm ----------------
async function lastfm<T>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, api_key: config.lastfmKey!, format: 'json' });
  const { status, data } = await fetchJson<T & { error?: number; message?: string }>(`https://ws.audioscrobbler.com/2.0/?${qs}`);
  if (!data || (data as { error?: number }).error) {
    const msg = (data as { message?: string } | null)?.message;
    throw new HttpError(status === 200 ? 404 : 503, msg ? `Last.fm: ${msg}` : 'Last.fm is not answering right now.');
  }
  return data;
}
interface LfmTrackInfo {
  track: { name: string; url: string; playcount: string; listeners: string; artist: { name: string } };
}
async function lastfmInfo(artist: string, track: string): Promise<Candidate> {
  const d = await lastfm<LfmTrackInfo>({ method: 'track.getInfo', artist, track, autocorrect: '1' });
  const plays = Number(d.track.playcount);
  return {
    source: 'lastfm',
    id: `${d.track.artist.name}␟${d.track.name}`,
    title: d.track.name,
    subtitle: `${d.track.artist.name} · ${formatCount(Number(d.track.listeners))} listeners`,
    value: plays,
    label: labelFor('lastfm', plays),
    url: d.track.url,
    score: 0,
  };
}
async function lastfmCandidates(song: Song): Promise<Candidate[]> {
  const d = await lastfm<{ results: { trackmatches: { track: { name: string; artist: string; listeners: string; url: string }[] } } }>({
    method: 'track.search',
    track: plainTitle(song),
    artist: mainArtist(song),
    limit: '8',
  });
  const want = titleKey(song.title);
  const list = d.results?.trackmatches?.track ?? [];
  return list.map((t) => {
    let score = 0;
    if (artistMatches(t.artist, song)) score += 4;
    if (titleKey(t.name) === want) score += 4;
    if (/live|acoustic|remix|demo/i.test(t.name) && !/live|acoustic|remix|demo/i.test(song.title)) score -= 3;
    const listeners = Number(t.listeners);
    return {
      source: 'lastfm' as const,
      id: `${t.artist}␟${t.name}`,
      title: t.name,
      subtitle: `${t.artist} · ${formatCount(listeners)} listeners`,
      value: null, // plays need a second call; fetched when chosen
      label: `${formatCount(listeners)} listeners`,
      url: t.url,
      score,
    };
  });
}

// ---------------- YouTube ----------------
function ytQuotaKey() {
  return `yt-search-count:${new Date().toISOString().slice(0, 10)}`;
}
function ytSearchesLeft(db: DB) {
  const used = cacheGet<number>(db, ytQuotaKey())?.value ?? 0;
  return config.youtubeSearchesPerDay - used;
}
interface YtVideo {
  id: string;
  snippet: { title: string; channelTitle: string };
  statistics?: { viewCount?: string };
}
async function ytVideos(ids: string[]): Promise<YtVideo[]> {
  if (!ids.length) return [];
  const qs = new URLSearchParams({ part: 'snippet,statistics', id: ids.join(','), key: config.youtubeKey! });
  const { status, data } = await fetchJson<{ items?: YtVideo[] }>(`https://www.googleapis.com/youtube/v3/videos?${qs}`);
  if (status !== 200 || !data) throw new HttpError(503, 'YouTube is not answering right now.');
  return data.items ?? [];
}
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
function ytScore(v: YtVideo, song: Song) {
  const title = fold(decode(v.snippet.title));
  const channel = fold(v.snippet.channelTitle);
  let score = 0;
  const artist = artistKeys(song.artist)[0] ?? '';
  if (artist && (channel.includes(artist.replace(/ /g, '')) || channel.includes(artist))) score += 4;
  if (/vevo$/.test(channel.replace(/ /g, ''))) score += 3;
  if (/ topic$/.test(channel)) score += 2;
  if (title.includes(titleKey(song.title))) score += 3;
  if (/official/.test(title)) score += 2;
  const bad = /\b(cover|live|reaction|karaoke|lyrics?|acoustic|guitar|drum|bass|instrumental|nightcore|sped|slowed|8d|tutorial|remix|piano|fan made)\b/;
  const own = fold(song.title);
  const m = title.match(bad);
  if (m && !own.includes(m[1])) score -= 5;
  return score;
}
async function youtubeCandidates(db: DB, song: Song): Promise<Candidate[]> {
  const cacheKey = `yt-cands:${song.appleId}`;
  const cached = cacheGet<string[]>(db, cacheKey);
  let ids: string[];
  if (cached) ids = cached.value;
  else {
    if (ytSearchesLeft(db) <= 0) throw new HttpError(429, 'YouTube search is out of quota for today. Paste a YouTube link instead, or try tomorrow.', 'yt_quota');
    const qs = new URLSearchParams({
      part: 'snippet',
      q: `${mainArtist(song)} ${plainTitle(song)}`,
      type: 'video',
      videoCategoryId: '10',
      maxResults: '8',
      key: config.youtubeKey!,
    });
    const { status, data } = await fetchJson<{ items?: { id: { videoId: string } }[] }>(`https://www.googleapis.com/youtube/v3/search?${qs}`);
    cacheSet(db, ytQuotaKey(), (cacheGet<number>(db, ytQuotaKey())?.value ?? 0) + 1, 2 * 24 * 3600_000);
    if (status !== 200 || !data) throw new HttpError(503, 'YouTube is not answering right now.');
    ids = (data.items ?? []).map((i) => i.id.videoId).filter(Boolean);
    cacheSet(db, cacheKey, ids, 365 * 24 * 3600_000);
  }
  const videos = await ytVideos(ids);
  return videos.map((v) => {
    const views = Number(v.statistics?.viewCount ?? 0);
    return {
      source: 'youtube' as const,
      id: v.id,
      title: decode(v.snippet.title),
      subtitle: v.snippet.channelTitle,
      value: views,
      label: labelFor('youtube', views),
      url: `https://www.youtube.com/watch?v=${v.id}`,
      score: ytScore(v, song),
    };
  });
}
export function youtubeIdFrom(text: string): string | null {
  const m = text.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([A-Za-z0-9_-]{11})/) ?? text.match(/^([A-Za-z0-9_-]{11})$/);
  return m ? m[1] : null;
}

// ---------------- Shared ----------------
export async function candidates(db: DB, song: Song, source: PopSource): Promise<Candidate[]> {
  if (config.offline) return [];
  let list: Candidate[];
  if (source === 'deezer') list = await deezerCandidates(song);
  else if (source === 'lastfm') {
    if (!config.lastfmKey) throw new HttpError(400, 'Last.fm is not set up (no API key).');
    list = await lastfmCandidates(song);
  } else {
    if (!config.youtubeKey) throw new HttpError(400, 'YouTube is not set up (no API key).');
    list = await youtubeCandidates(db, song);
  }
  return list.sort((a, b) => b.score - a.score || (b.value ?? 0) - (a.value ?? 0));
}

function best(list: Candidate[]): Candidate | null {
  const good = list.filter((c) => c.score >= 5);
  if (!good.length) return null;
  const top = Math.max(...good.map((c) => c.score));
  // Among the best-looking matches, take the most played (the official upload usually wins).
  return good.filter((c) => c.score >= top - 2).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
}

function save(db: DB, appleId: string, c: Candidate, manual: boolean): PopValue {
  const v: PopValue = {
    source: c.source,
    value: c.value ?? 0,
    label: c.label,
    matchTitle: `${c.title} — ${c.subtitle}`,
    matchUrl: c.url,
    matchId: c.id,
    fetchedAt: now(),
    manual,
  };
  db.prepare(
    `INSERT INTO popularity (apple_id, source, value, label, match_id, match_title, match_url, fetched_at, manual)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(apple_id, source) DO UPDATE SET value=excluded.value, label=excluded.label, match_id=excluded.match_id,
       match_title=excluded.match_title, match_url=excluded.match_url, fetched_at=excluded.fetched_at, manual=excluded.manual`,
  ).run(appleId, v.source, v.value, v.label, v.matchId, v.matchTitle, v.matchUrl, v.fetchedAt, manual ? 1 : 0);
  return v;
}

export function storedValues(db: DB, appleIds: string[]): Map<string, PopValue[]> {
  const out = new Map<string, PopValue[]>();
  if (!appleIds.length) return out;
  const rows = db
    .prepare(`SELECT * FROM popularity WHERE apple_id IN (${appleIds.map(() => '?').join(',')})`)
    .all(...appleIds) as { apple_id: string; source: PopSource; value: number; label: string; match_id: string | null; match_title: string | null; match_url: string | null; fetched_at: string; manual: number }[];
  for (const r of rows) {
    const list = out.get(r.apple_id) ?? [];
    list.push({ source: r.source, value: r.value, label: r.label, matchId: r.match_id, matchTitle: r.match_title, matchUrl: r.match_url, fetchedAt: r.fetched_at, manual: !!r.manual });
    out.set(r.apple_id, list);
  }
  return out;
}

/** Find and store a number for every available source that doesn't have one yet. */
export async function fetchMissing(db: DB, song: Song, force = false): Promise<void> {
  if (config.offline) return;
  const have = new Set((storedValues(db, [song.appleId]).get(song.appleId) ?? []).map((v) => v.source));
  for (const source of availableSources()) {
    if (have.has(source) && !force) continue;
    try {
      const pick = best(await candidates(db, song, source));
      if (!pick) continue;
      if (source === 'lastfm') {
        const [artist, track] = pick.id.split('␟');
        save(db, song.appleId, await lastfmInfo(artist, track), false);
      } else save(db, song.appleId, pick, false);
    } catch {
      // A source being down should never block the draft.
    }
  }
}

/** Re-read the numbers for the matches we already have (no new searching). */
export async function refreshValues(db: DB, song: Song): Promise<void> {
  if (config.offline) return;
  const values = storedValues(db, [song.appleId]).get(song.appleId) ?? [];
  for (const v of values) {
    try {
      let c: Candidate | null = null;
      if (v.source === 'deezer' && v.matchId) c = await deezerById(v.matchId);
      if (v.source === 'lastfm' && v.matchId && config.lastfmKey) {
        const [artist, track] = v.matchId.split('␟');
        c = await lastfmInfo(artist, track);
      }
      if (v.source === 'youtube' && v.matchId && config.youtubeKey) {
        const [vid] = await ytVideos([v.matchId]);
        if (vid) c = { source: 'youtube', id: vid.id, title: decode(vid.snippet.title), subtitle: vid.snippet.channelTitle, value: Number(vid.statistics?.viewCount ?? 0), label: labelFor('youtube', Number(vid.statistics?.viewCount ?? 0)), url: `https://www.youtube.com/watch?v=${vid.id}`, score: 0 };
      }
      if (c) save(db, song.appleId, c, v.manual);
    } catch {
      /* keep the old number */
    }
  }
  await fetchMissing(db, song);
}

/** The player chose a different match (from the candidate list or by pasting a link). */
export async function chooseMatch(db: DB, song: Song, source: PopSource, matchId: string | null, url: string | null): Promise<PopValue> {
  let c: Candidate | null = null;
  if (source === 'youtube') {
    if (!config.youtubeKey) throw new HttpError(400, 'YouTube is not set up (no API key).');
    const id = matchId ?? (url ? youtubeIdFrom(url) : null);
    if (!id) throw new HttpError(400, 'Paste a YouTube video link.');
    const [vid] = await ytVideos([id]);
    if (!vid) throw new HttpError(404, 'YouTube doesn’t know that video.');
    const views = Number(vid.statistics?.viewCount ?? 0);
    c = { source, id: vid.id, title: decode(vid.snippet.title), subtitle: vid.snippet.channelTitle, value: views, label: labelFor('youtube', views), url: `https://www.youtube.com/watch?v=${vid.id}`, score: 0 };
  } else if (source === 'lastfm') {
    if (!config.lastfmKey) throw new HttpError(400, 'Last.fm is not set up (no API key).');
    let artist: string | undefined, track: string | undefined;
    if (matchId) [artist, track] = matchId.split('␟');
    else if (url) {
      const m = url.match(/last\.fm\/music\/([^/]+)\/_\/([^/?#]+)/);
      if (m) [artist, track] = [decodeURIComponent(m[1].replace(/\+/g, ' ')), decodeURIComponent(m[2].replace(/\+/g, ' '))];
    }
    if (!artist || !track) throw new HttpError(400, 'Paste a Last.fm track link.');
    c = await lastfmInfo(artist, track);
  } else {
    const id = matchId ?? url?.match(/track\/(\d+)/)?.[1] ?? null;
    if (!id) throw new HttpError(400, 'Paste a Deezer track link.');
    c = await deezerById(id);
    if (!c) throw new HttpError(404, 'Deezer doesn’t know that track.');
  }
  return save(db, song.appleId, c, true);
}

export function clearMatch(db: DB, appleId: string, source: PopSource) {
  db.prepare('DELETE FROM popularity WHERE apple_id = ? AND source = ?').run(appleId, source);
}

/** Percentile blend inside one player's pool, 0..100. */
export function blendScores(values: Map<string, PopValue[]>, mode: 'blend' | PopSource): Map<string, number | null> {
  const ids = [...values.keys()];
  const sources: PopSource[] = ['lastfm', 'youtube', 'deezer'];
  const pct = new Map<string, Map<PopSource, number>>();
  for (const s of sources) {
    const withVal = ids.map((id) => ({ id, v: values.get(id)?.find((x) => x.source === s)?.value })).filter((x) => x.v !== undefined) as { id: string; v: number }[];
    withVal.sort((a, b) => a.v - b.v);
    withVal.forEach((x, i) => {
      const p = withVal.length === 1 ? 100 : (100 * i) / (withVal.length - 1);
      if (!pct.has(x.id)) pct.set(x.id, new Map());
      pct.get(x.id)!.set(s, p);
    });
  }
  const out = new Map<string, number | null>();
  for (const id of ids) {
    const m = pct.get(id);
    if (!m || !m.size) {
      out.set(id, null);
      continue;
    }
    if (mode !== 'blend' && m.has(mode)) {
      out.set(id, Math.round(m.get(mode)!));
      continue;
    }
    // Blend: Last.fm and YouTube count fully, Deezer half (it is an opaque score).
    let sum = 0;
    let w = 0;
    for (const [s, p] of m) {
      const weight = s === 'deezer' ? 0.5 : 1;
      sum += p * weight;
      w += weight;
    }
    out.set(id, Math.round(sum / w));
  }
  return out;
}

export function headline(vals: PopValue[], mode: 'blend' | PopSource): PopValue | null {
  if (!vals.length) return null;
  const order: PopSource[] = mode === 'blend' ? ['lastfm', 'youtube', 'deezer'] : [mode, 'lastfm', 'youtube', 'deezer'];
  for (const s of order) {
    const v = vals.find((x) => x.source === s);
    if (v) return v;
  }
  return vals[0];
}
