import { cinderellas, computeGames, halfFinalRound, picksMap, roundName, type Game } from './bracket';
import { primaryArtistKey } from './songs';
import type { BracketState, Entry, Half, PlayerSlot } from './types';

export interface PickerStats {
  slot: PlayerSlot;
  name: string;
  picks: number;
  upsets: number;
  chalkPct: number | null; // share of picks where the better seed won
}

export interface BracketStats {
  pickers: PickerStats[];
  cinderella: { entry: Entry; wins: number; reached: string } | null;
  topArtist: { name: string; count: number } | null;
  avgYear: Record<Half, number | null>;
  oldest: Entry | null;
  newest: Entry | null;
  totalUpsets: number;
}

export function gamesFor(state: Pick<BracketState, 'size' | 'entries' | 'picks' | 'champion'>): Game[][] {
  return computeGames(state.size, state.entries, picksMap(state.picks), state.champion?.entryId ?? null);
}

export function computeStats(state: BracketState): BracketStats {
  const games = gamesFor(state);
  const byId = new Map(state.entries.map((e) => [e.id, e]));
  const halfOwner = (h: Half) => state.players.find((p) => p.half === h)?.slot ?? null;
  const pickers: PickerStats[] = state.players.map((p) => ({ slot: p.slot, name: p.name, picks: 0, upsets: 0, chalkPct: null }));
  const chalk: Record<string, { chalk: number; decided: number }> = { A: { chalk: 0, decided: 0 }, B: { chalk: 0, decided: 0 } };
  let totalUpsets = 0;
  for (let r = 1; r <= halfFinalRound(state.size); r++) {
    for (const g of games[r - 1]) {
      if (!g.winner || !g.a || !g.b || !g.half) continue;
      const owner = halfOwner(g.half);
      const picker = owner === 'A' ? 'B' : 'A';
      const ps = pickers.find((x) => x.slot === picker)!;
      const w = byId.get(g.winner)!;
      const l = byId.get(g.winner === g.a ? g.b : g.a)!;
      ps.picks++;
      if (w.seed > l.seed) {
        ps.upsets++;
        totalUpsets++;
      }
      if (w.seed !== l.seed) {
        chalk[picker].decided++;
        if (w.seed < l.seed) chalk[picker].chalk++;
      }
    }
  }
  for (const p of pickers) {
    const c = chalk[p.slot];
    p.chalkPct = c.decided ? Math.round((100 * c.chalk) / c.decided) : null;
  }

  const cins = cinderellas(state.size, state.entries, games);
  const top = cins[0] ?? null;
  const cinderella = top ? { ...top, reached: roundName(state.size, Math.min(top.wins + 1, games.length)) } : null;

  const artistCounts = new Map<string, { name: string; count: number }>();
  for (const e of state.entries) {
    const k = primaryArtistKey(e.song.artist);
    const cur = artistCounts.get(k) ?? { name: e.song.artist, count: 0 };
    cur.count++;
    artistCounts.set(k, cur);
  }
  const topArtist = [...artistCounts.values()].sort((a, b) => b.count - a.count)[0] ?? null;

  const avgYear = { left: null, right: null } as Record<Half, number | null>;
  for (const h of ['left', 'right'] as Half[]) {
    const ys = state.entries.filter((e) => (e.region < 2 ? 'left' : 'right') === h && e.song.year).map((e) => e.song.year!);
    avgYear[h] = ys.length ? Math.round((ys.reduce((a, b) => a + b, 0) / ys.length) * 10) / 10 : null;
  }
  const dated = state.entries.filter((e) => e.song.releaseDate || e.song.year);
  const dateOf = (e: Entry) => e.song.releaseDate ?? `${e.song.year}-12-31`;
  dated.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  return {
    pickers,
    cinderella,
    topArtist: topArtist && topArtist.count > 1 ? topArtist : topArtist,
    avgYear,
    oldest: dated[0] ?? null,
    newest: dated[dated.length - 1] ?? null,
    totalUpsets,
  };
}
