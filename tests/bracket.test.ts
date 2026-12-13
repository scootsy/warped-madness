import { describe, expect, it } from 'vitest';
import {
  autoSeed,
  canPickGame,
  computeGames,
  firstRoundSeeds,
  gamesInRound,
  halfOfGame,
  regionOfGame,
  roundName,
  sCurveSeats,
} from '../src/shared/bracket';
import { artistKeys, normalizeAppleUrl, parseAppleLink, primaryArtistKey, sameSong, titleKey, versionTags } from '../src/shared/songs';

describe('bracket structure', () => {
  it('pairs first-round seeds in the standard order', () => {
    const pairs = Array.from({ length: 8 }, (_, i) => firstRoundSeeds(64, i).seeds);
    expect(pairs).toEqual([
      [1, 16],
      [8, 9],
      [5, 12],
      [4, 13],
      [6, 11],
      [3, 14],
      [7, 10],
      [2, 15],
    ]);
    expect(firstRoundSeeds(64, 8).region).toBe(1);
    expect(firstRoundSeeds(32, 0).seeds).toEqual([1, 8]);
    expect(firstRoundSeeds(16, 1).seeds).toEqual([2, 3]);
  });

  it('knows regions, halves and round names', () => {
    expect(gamesInRound(64, 1)).toBe(32);
    expect(regionOfGame(64, 1, 31)).toBe(3);
    expect(regionOfGame(64, 4, 1)).toBe(1);
    expect(regionOfGame(64, 5, 0)).toBeNull();
    expect(halfOfGame(64, 5, 0)).toBe('left');
    expect(halfOfGame(64, 5, 1)).toBe('right');
    expect(halfOfGame(64, 6, 0)).toBeNull();
    expect(roundName(64, 1)).toBe('Round of 64');
    expect(roundName(64, 3)).toBe('Sweet Sixteen');
    expect(roundName(64, 5)).toBe('Final Four');
    expect(roundName(64, 6)).toBe('Championship');
    expect(roundName(16, 3)).toBe('Final Four');
  });

  it('cascades when an earlier pick changes', () => {
    const entries = [];
    for (let r = 0; r < 4; r++) for (let s = 1; s <= 4; s++) entries.push({ id: `r${r}s${s}`, region: r, seed: s });
    const picks = new Map([
      ['1-0', 'r0s1'],
      ['1-1', 'r0s2'],
      ['2-0', 'r0s2'],
    ]);
    let games = computeGames(16, entries, picks);
    expect(games[1][0].winner).toBe('r0s2');
    picks.set('1-1', 'r0s3');
    games = computeGames(16, entries, picks);
    expect(games[1][0].b).toBe('r0s3');
    expect(games[1][0].winner).toBeNull(); // old pick no longer fits
  });

  it('only allows a round once the previous round on that half is done', () => {
    const entries = [];
    for (let r = 0; r < 4; r++) for (let s = 1; s <= 4; s++) entries.push({ id: `r${r}s${s}`, region: r, seed: s });
    const picks = new Map([
      ['1-0', 'r0s1'],
      ['1-1', 'r0s2'],
    ]);
    const games = computeGames(16, entries, picks);
    expect(canPickGame(16, games, 2, 0).ok).toBe(false); // region 1 (left half) round 1 still open
    expect(canPickGame(16, games, 1, 2).ok).toBe(true);
    expect(canPickGame(16, games, 4, 0).ok).toBe(false); // championship
  });

  it('spreads seeds in an S-curve across two regions', () => {
    expect(sCurveSeats(4, [0, 1]).slice(0, 6)).toEqual([
      { region: 0, seed: 1 },
      { region: 1, seed: 1 },
      { region: 1, seed: 2 },
      { region: 0, seed: 2 },
      { region: 0, seed: 3 },
      { region: 1, seed: 3 },
    ]);
    const songs = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, score: 100 - i }));
    const plan = autoSeed(4, [0, 1], songs);
    const at = (id: string) => plan.find((p) => p.id === id);
    expect(at('s0')).toEqual({ id: 's0', region: 0, seed: 1 });
    expect(at('s1')).toEqual({ id: 's1', region: 1, seed: 1 });
    expect(at('s2')).toEqual({ id: 's2', region: 1, seed: 2 });
    expect(at('s3')).toEqual({ id: 's3', region: 0, seed: 2 });
  });

  it('keeps hand-placed seeds when auto-seeding', () => {
    const songs = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, score: 100 - i, pinned: i === 7 ? { region: 0, seed: 1 } : null }));
    const plan = autoSeed(4, [0, 1], songs);
    expect(plan.find((p) => p.id === 's7')).toEqual({ id: 's7', region: 0, seed: 1 });
    expect(plan.find((p) => p.id === 's0')).toEqual({ id: 's0', region: 1, seed: 1 });
    expect(new Set(plan.map((p) => `${p.region}:${p.seed}`)).size).toBe(8);
  });
});

describe('song identity', () => {
  it('treats versions of a song as the same song', () => {
    expect(titleKey('Until the Day I Die (10 Year Version)')).toBe('until the day i die');
    expect(titleKey("Cute Without the 'E' (Cut from the Team)")).toBe(titleKey('Cute Without the E - Cut From the Team'));
    expect(titleKey('Smile In Your Sleep (Live At The El Macambo / Toronto, ON, CA / 20 Mar 2010)')).toBe('smile in your sleep');
    expect(titleKey('Welcome to My Life (Acoustic Version)')).toBe('welcome to my life');
    expect(titleKey('Buried a Lie - Acoustic')).toBe('buried a lie');
    expect(sameSong({ title: 'Dead!', artist: 'My Chemical Romance' }, { title: 'Dead! (Remastered)', artist: 'My Chemical Romance' })).toBe(true);
    expect(sameSong({ title: 'Dead!', artist: 'My Chemical Romance' }, { title: 'Dead!', artist: 'Sparrow Sleeps' })).toBe(false);
  });

  it('keeps band names whole', () => {
    expect(primaryArtistKey('Sleeping with Sirens')).toBe('sleeping with sirens');
    expect(primaryArtistKey('Coheed and Cambria')).toBe('coheed and cambria');
    expect(primaryArtistKey('The Used')).toBe('used');
    expect(artistKeys('Steve Aoki & Taking Back Sunday')).toContain('taking back sunday');
    expect(primaryArtistKey('Simple Plan feat. Somebody')).toBe('simple plan');
  });

  it('labels versions', () => {
    expect(versionTags({ trackName: 'Until the Day I Die', collectionName: 'Until the Day I Die - Single' })).toContain('Single');
    expect(versionTags({ trackName: 'Smile in Your Sleep', collectionName: 'Redux: The First 10 Years' })).toContain('Re-recorded');
    expect(versionTags({ trackName: 'Dead!', collectionName: 'The Black Parade', trackExplicitness: 'cleaned' })).toContain('Clean');
    expect(versionTags({ trackName: 'Buried a Lie (Live)', collectionName: 'Joshua Tree (Live)' })).toContain('Live');
  });

  it('reads Apple Music links', () => {
    expect(parseAppleLink('https://music.apple.com/us/album/dead/1156310650?i=1156310689&uo=4')).toEqual({ country: 'us', trackId: '1156310689', albumId: '1156310650' });
    expect(parseAppleLink('Check this https://music.apple.com/gb/song/dead/1156310689 lol')).toEqual({ country: 'gb', trackId: '1156310689', albumId: null });
    expect(parseAppleLink('https://music.apple.com/us/album/the-black-parade/1156310650')).toEqual({ country: 'us', trackId: null, albumId: '1156310650' });
    expect(parseAppleLink('https://example.com/nope')).toBeNull();
    expect(normalizeAppleUrl('https://music.apple.com/us/album/dead/1156310650?i=1156310689&uo=4')).toBe('https://music.apple.com/us/album/dead/1156310650?i=1156310689');
  });
});
