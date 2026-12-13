// Song identity: decide when two catalog tracks are "the same song", and label versions.

const VERSION_WORDS =
  /\b(live|acoustic|remaster(ed)?|re-?record(ed|ing)?|version|demo|edit|mix|remix|radio|single|explicit|clean|mono|stereo|anniversary|deluxe|unplugged|instrumental|reprise|bonus|stripped|orchestral|lofi|lo-fi|sped up|slowed|redux|session|b-?side|hidden track)\b/i;

export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’“”'"`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Title with version noise removed: "Until the Day I Die (10 Year Version)" → "until the day i die". */
export function titleKey(title: string): string {
  let t = title;
  // Drop featured-artist credits.
  t = t.replace(/[([]\s*(feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/gi, ' ');
  t = t.replace(/\s(feat\.?|ft\.?|featuring)\s.*$/i, ' ');
  // Drop bracketed groups that describe a version.
  t = t.replace(/[([]([^)\]]*)[)\]]/g, (m, inner: string) => (VERSION_WORDS.test(inner) ? ' ' : ` ${inner} `));
  // Drop " - Live at ..." style suffixes.
  const parts = t.split(/\s[-–—]\s/);
  t = [parts[0], ...parts.slice(1).filter((p) => !VERSION_WORDS.test(p))].join(' ');
  return fold(t);
}

/** Every artist credited on a track, normalized ("Steve Aoki & Taking Back Sunday" → two). */
// Band names like "Sleeping with Sirens" or "Coheed and Cambria" must stay whole, so only
// split on separators Apple uses for credits. The whole name is always kept as the first key.
export function artistKeys(artist: string): string[] {
  const clean = (a: string) => fold(a).replace(/^the /, '');
  const main = artist.replace(/\s(feat\.?|ft\.?|featuring)\s.*$/i, '');
  const parts = artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i).map(clean).filter(Boolean);
  return [...new Set([clean(main), ...parts])].filter(Boolean);
}

/** The artist a song counts against for the artist cap. */
export function primaryArtistKey(artist: string): string {
  return artistKeys(artist)[0] ?? fold(artist);
}

/** Two songs are the same if their cleaned titles match and they share an artist. */
export function sameSong(a: { title: string; artist: string }, b: { title: string; artist: string }): boolean {
  if (titleKey(a.title) !== titleKey(b.title)) return false;
  const ak = new Set(artistKeys(a.artist));
  return artistKeys(b.artist).some((x) => ak.has(x));
}

/** Tags that make the recording clear in search results. */
export function versionTags(t: {
  trackName: string;
  collectionName?: string | null;
  collectionArtistName?: string | null;
  artistName?: string | null;
  trackExplicitness?: string | null;
}): string[] {
  const tags = new Set<string>();
  const name = `${t.trackName}`;
  const coll = `${t.collectionName ?? ''}`;
  const both = `${name} ${coll}`;
  if (/\blive\b/i.test(name) || /\blive\b/i.test(coll)) tags.add('Live');
  if (/acoustic|unplugged|stripped/i.test(both)) tags.add('Acoustic');
  if (/remaster/i.test(both)) tags.add('Remaster');
  if (/re-?record|\(\s*\d+\s*year version|taylor.s version|redux/i.test(both)) tags.add('Re-recorded');
  if (/\bdemo\b/i.test(name)) tags.add('Demo');
  if (/\bremix\b|\bmix\)/i.test(name)) tags.add('Remix');
  if (/instrumental/i.test(name)) tags.add('Instrumental');
  if (/lullaby|string quartet|lo-?fi|tribute/i.test(both)) tags.add('Cover/Tribute');
  if (/\s-\sSingle$/i.test(coll)) tags.add('Single');
  else if (/\s-\sEP$/i.test(coll)) tags.add('EP');
  if (/anniversary|deluxe|expanded/i.test(coll)) tags.add('Deluxe');
  if (t.collectionArtistName && /various artists/i.test(t.collectionArtistName)) tags.add('Compilation');
  if (t.trackExplicitness === 'cleaned') tags.add('Clean');
  return [...tags];
}

/**
 * Normalize an Apple Music / iTunes link so iOS hands it to the Music app.
 * Returns null if it is not an Apple Music link.
 */
export function normalizeAppleUrl(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (!/(^|\.)music\.apple\.com$|(^|\.)itunes\.apple\.com$/.test(u.hostname)) return null;
    const out = new URL(`https://music.apple.com${u.pathname}`);
    const i = u.searchParams.get('i');
    if (i) out.searchParams.set('i', i);
    return out.toString();
  } catch {
    return null;
  }
}

/** Pull ids and storefront out of any Apple Music share link. */
export function parseAppleLink(text: string): { country: string; trackId: string | null; albumId: string | null } | null {
  const m = text.match(/https?:\/\/[^\s]*(?:music|itunes)\.apple\.com\/[^\s]+/i);
  if (!m) return null;
  let u: URL;
  try {
    u = new URL(m[0]);
  } catch {
    return null;
  }
  const parts = u.pathname.split('/').filter(Boolean);
  let country = 'us';
  if (parts[0] && /^[a-z]{2}$/i.test(parts[0])) country = parts.shift()!.toLowerCase();
  const kind = parts[0];
  const lastNum = [...parts].reverse().find((p) => /^(id)?\d+$/.test(p))?.replace(/^id/, '') ?? null;
  const i = u.searchParams.get('i');
  if (i && /^\d+$/.test(i)) return { country, trackId: i, albumId: lastNum };
  if (kind === 'song') return { country, trackId: lastNum, albumId: null };
  if (kind === 'album') return { country, trackId: null, albumId: lastNum };
  return lastNum ? { country, trackId: lastNum, albumId: null } : null;
}

export function artworkAt(template: string | null, size: number): string | null {
  if (!template) return null;
  return template.replace('{w}', String(size)).replace('{h}', String(size));
}

export function formatCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
}
