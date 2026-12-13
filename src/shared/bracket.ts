// Pure bracket math, used by both the server (to enforce rules) and the app (to draw).
import type { BracketSize, Entry, Half, Pick as BracketPick, PlayerSlot } from './types';

export const SIZES: BracketSize[] = [64, 32, 16];

export const perRegion = (size: number) => size / 4;
export const regionRounds = (size: number) => Math.log2(size / 4); // 64 → 4
export const totalRounds = (size: number) => Math.log2(size); // 64 → 6
export const halfFinalRound = (size: number) => regionRounds(size) + 1;
export const finalRound = (size: number) => totalRounds(size);
export const gamesInRound = (size: number, round: number) => size / 2 ** round;
export const regionHalf = (region: number): Half => (region < 2 ? 'left' : 'right');
export const halfRegions = (half: Half): [number, number] => (half === 'left' ? [0, 1] : [2, 3]);
export const otherHalf = (h: Half): Half => (h === 'left' ? 'right' : 'left');
export const otherSlot = (s: PlayerSlot): PlayerSlot => (s === 'A' ? 'B' : 'A');

/** Standard first-round seed order (pairs are read two at a time). */
const SEED_ORDER: Record<number, number[]> = {
  16: [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15],
  8: [1, 8, 4, 5, 3, 6, 2, 7],
  4: [1, 4, 2, 3],
};
export function seedOrder(perRegionCount: number): number[] {
  const o = SEED_ORDER[perRegionCount];
  if (!o) throw new Error(`Unsupported region size ${perRegionCount}`);
  return o;
}

export function roundName(size: number, round: number): string {
  const teams = size / 2 ** (round - 1);
  if (round === finalRound(size)) return 'Championship';
  if (round === halfFinalRound(size)) return 'Final Four';
  if (teams === 8) return 'Elite Eight';
  if (teams === 16) return 'Sweet Sixteen';
  return `Round of ${teams}`;
}
export function shortRoundName(size: number, round: number): string {
  const teams = size / 2 ** (round - 1);
  if (round === finalRound(size)) return 'Final';
  if (round === halfFinalRound(size)) return 'Final 4';
  if (teams === 8) return 'Elite 8';
  if (teams === 16) return 'Sweet 16';
  return `R${teams}`;
}

export const gameKey = (round: number, slot: number) => `${round}-${slot}`;

/** Region a game belongs to, or null for Final Four / Championship. */
export function regionOfGame(size: number, round: number, slot: number): number | null {
  if (round > regionRounds(size)) return null;
  const gamesPerRegion = perRegion(size) / 2 ** round;
  return Math.floor(slot / gamesPerRegion);
}

/** Which half's songs play in this game; null for the Championship. */
export function halfOfGame(size: number, round: number, slot: number): Half | null {
  if (round <= regionRounds(size)) return regionHalf(regionOfGame(size, round, slot)!);
  if (round === halfFinalRound(size)) return slot === 0 ? 'left' : 'right';
  return null;
}

/** Seeds in a first-round game. */
export function firstRoundSeeds(size: number, slot: number): { region: number; seeds: [number, number] } {
  const per = perRegion(size);
  const gamesPerRegion = per / 2;
  const region = Math.floor(slot / gamesPerRegion);
  const i = slot % gamesPerRegion;
  const order = seedOrder(per);
  return { region, seeds: [order[2 * i], order[2 * i + 1]] };
}

export interface Game {
  round: number;
  slot: number;
  key: string;
  region: number | null;
  half: Half | null;
  a: string | null; // entry ids (a is the upper line on the bracket)
  b: string | null;
  winner: string | null;
}

/**
 * Build every game from seeded entries and picks. Picks that no longer fit (because an
 * earlier pick changed) are ignored, which cascades naturally down the bracket.
 */
export function computeGames(
  size: number,
  entries: Pick<Entry, 'id' | 'region' | 'seed'>[],
  picks: Map<string, string>,
  championId?: string | null,
): Game[][] {
  const bySeat = new Map<string, string>();
  for (const e of entries) bySeat.set(`${e.region}:${e.seed}`, e.id);
  const rounds: Game[][] = [];
  const total = totalRounds(size);
  for (let r = 1; r <= total; r++) {
    const list: Game[] = [];
    for (let g = 0; g < gamesInRound(size, r); g++) {
      let a: string | null;
      let b: string | null;
      if (r === 1) {
        const { region, seeds } = firstRoundSeeds(size, g);
        a = bySeat.get(`${region}:${seeds[0]}`) ?? null;
        b = bySeat.get(`${region}:${seeds[1]}`) ?? null;
      } else {
        a = rounds[r - 2][2 * g].winner;
        b = rounds[r - 2][2 * g + 1].winner;
      }
      const key = gameKey(r, g);
      let winner = r === total ? championId ?? null : picks.get(key) ?? null;
      if (winner && winner !== a && winner !== b) winner = null;
      if (!a || !b) winner = null;
      list.push({ round: r, slot: g, key, region: regionOfGame(size, r, g), half: halfOfGame(size, r, g), a, b, winner });
    }
    rounds.push(list);
  }
  return rounds;
}

export function picksMap(picks: BracketPick[]): Map<string, string> {
  return new Map(picks.map((p) => [gameKey(p.round, p.slot), p.winnerId]));
}

/** Games on one half that a picker is responsible for (every round through the Final Four). */
export function pickableGames(size: number, games: Game[][], half: Half): Game[] {
  const out: Game[] = [];
  for (let r = 1; r <= halfFinalRound(size); r++) for (const g of games[r - 1]) if (g.half === half) out.push(g);
  return out;
}

/** The round a picker should be working on: the first round on that half with an open game. */
export function currentPickRound(size: number, games: Game[][], half: Half): number | null {
  for (let r = 1; r <= halfFinalRound(size); r++) {
    const open = games[r - 1].filter((g) => g.half === half && !g.winner);
    if (open.length) return r;
  }
  return null; // every game picked
}

/** Whether a game can be picked now: both songs known and the previous round on that half is done. */
export function canPickGame(size: number, games: Game[][], round: number, slot: number): { ok: boolean; reason?: string } {
  if (round < 1 || round > halfFinalRound(size)) return { ok: false, reason: 'The Championship is settled in the Debate Room.' };
  const g = games[round - 1]?.[slot];
  if (!g) return { ok: false, reason: 'No such matchup.' };
  if (!g.a || !g.b) return { ok: false, reason: 'Both songs are not set yet.' };
  if (round > 1) {
    const prevOpen = games[round - 2].some((x) => x.half === g.half && !x.winner);
    if (prevOpen) return { ok: false, reason: 'Finish the previous round on this half first.' };
  }
  return { ok: true };
}

/** Seat order for S-curve distribution across a player's two regions. */
export function sCurveSeats(per: number, regions: [number, number]): { region: number; seed: number }[] {
  const seats: { region: number; seed: number }[] = [];
  for (let seed = 1; seed <= per; seed++) {
    const pair = seed % 2 === 1 ? regions : ([regions[1], regions[0]] as [number, number]);
    seats.push({ region: pair[0], seed }, { region: pair[1], seed });
  }
  return seats;
}

/**
 * Auto-seed a player's songs. Pinned entries (set by hand) keep their seat; everything else
 * fills the remaining seats in S-curve order, most popular first.
 */
export function autoSeed(
  per: number,
  regions: [number, number],
  songs: { id: string; score: number | null; pinned?: { region: number; seed: number } | null }[],
): { id: string; region: number; seed: number }[] {
  const taken = new Set<string>();
  const out: { id: string; region: number; seed: number }[] = [];
  for (const s of songs) {
    if (s.pinned && !taken.has(`${s.pinned.region}:${s.pinned.seed}`)) {
      taken.add(`${s.pinned.region}:${s.pinned.seed}`);
      out.push({ id: s.id, ...s.pinned });
    }
  }
  const pinnedIds = new Set(out.map((o) => o.id));
  const rest = songs
    .filter((s) => !pinnedIds.has(s.id))
    .sort((x, y) => (y.score ?? -1) - (x.score ?? -1));
  const seats = sCurveSeats(per, regions).filter((s) => !taken.has(`${s.region}:${s.seed}`));
  rest.forEach((s, i) => {
    if (seats[i]) out.push({ id: s.id, ...seats[i] });
  });
  return out;
}

export function isUpset(winnerSeed: number, loserSeed: number) {
  return winnerSeed > loserSeed;
}

/** Seeds at or below this line count as Cinderellas when they keep winning. */
export function cinderellaSeed(size: number) {
  const per = perRegion(size);
  return Math.ceil(per * 0.6); // 16 → 10, 8 → 5, 4 → 3
}
/** Wins needed before a low seed counts as a Cinderella run. */
export function cinderellaWins(size: number) {
  return Math.max(1, regionRounds(size) - 2); // 64 → 2 wins (Sweet Sixteen)
}

/** Wins for each entry, counting picks plus the championship. */
export function winCounts(games: Game[][]): Map<string, number> {
  const m = new Map<string, number>();
  for (const round of games) for (const g of round) if (g.winner) m.set(g.winner, (m.get(g.winner) ?? 0) + 1);
  return m;
}

export function cinderellas(size: number, entries: Entry[], games: Game[][]): { entry: Entry; wins: number }[] {
  const wins = winCounts(games);
  const line = cinderellaSeed(size);
  const need = cinderellaWins(size);
  return entries
    .filter((e) => e.seed >= line && (wins.get(e.id) ?? 0) >= need)
    .map((e) => ({ entry: e, wins: wins.get(e.id) ?? 0 }))
    .sort((a, b) => b.wins - a.wins || b.entry.seed - a.entry.seed);
}

export const DEFAULT_REGION_NAMES = ['Main Stage', 'Basement Show', 'Myspace Top 8', 'Parking Lot'];
