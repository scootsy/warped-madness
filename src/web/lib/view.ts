// Derived, read-only helpers over a BracketState for the screens.
import { useMemo } from 'react';
import { computeGames, finalRound, halfFinalRound, otherHalf, perRegion, picksMap, type Game, cinderellas } from '../../shared/bracket';
import type { BracketState, Entry, Half, Phase, PlayerInfo, PlayerSlot } from '../../shared/types';

export interface View {
  s: BracketState;
  games: Game[][];
  byId: Map<string, Entry>;
  me: PlayerInfo | null;
  them: PlayerInfo | null;
  myHalf: Half | null;
  pickHalf: Half | null; // the half I pick
  player: (slot: PlayerSlot | null | undefined) => PlayerInfo | undefined;
  halfOwner: (h: Half) => PlayerInfo | undefined;
  pickerOf: (h: Half) => PlayerInfo | undefined;
  per: number;
  isUpset: (g: Game) => boolean;
  cinderellaIds: Set<string>;
  waitingOn: PlayerSlot[];
  finalGame: Game;
}

export function useView(s: BracketState | null): View | null {
  return useMemo(() => (s ? buildView(s) : null), [s]);
}

export function buildView(s: BracketState): View {
  const games = computeGames(s.size, s.entries, picksMap(s.picks), s.champion?.entryId ?? null);
  const byId = new Map(s.entries.map((e) => [e.id, e]));
  const player = (slot: PlayerSlot | null | undefined) => s.players.find((p) => p.slot === slot);
  const me = player(s.viewer.slot) ?? null;
  const them = me ? player(me.slot === 'A' ? 'B' : 'A') ?? null : null;
  const halfOwner = (h: Half) => s.players.find((p) => p.half === h);
  const pickerOf = (h: Half) => s.players.find((p) => p.half && p.half !== h);
  const isUpset = (g: Game) => {
    if (!g.winner || !g.a || !g.b) return false;
    const w = byId.get(g.winner);
    const l = byId.get(g.winner === g.a ? g.b : g.a);
    return !!w && !!l && w.seed > l.seed;
  };
  const cinderellaIds = new Set(cinderellas(s.size, s.entries, games).map((c) => c.entry.id));
  return {
    s,
    games,
    byId,
    me,
    them,
    myHalf: me?.half ?? null,
    pickHalf: me?.half ? otherHalf(me.half) : null,
    player,
    halfOwner,
    pickerOf,
    per: perRegion(s.size),
    isUpset,
    cinderellaIds,
    waitingOn: waitingOn(s),
    finalGame: games[finalRound(s.size) - 1][0],
  };
}

export function waitingOn(s: BracketState): PlayerSlot[] {
  const unresolved = s.duplicates.filter((d) => d.status !== 'resolved');
  switch (s.phase) {
    case 'setup':
      return s.players.some((p) => !p.joined) ? s.players.filter((p) => !p.joined).map((p) => p.slot) : ['A'];
    case 'draft':
      return s.players.filter((p) => !p.lockedAt).map((p) => p.slot);
    case 'reveal':
      return unresolved.length ? [...new Set(unresolved.map((d) => d.loserSlot ?? 'A'))] : ['A', 'B'];
    case 'picks':
      return s.players.filter((p) => !p.picksFinalAt).map((p) => p.slot);
    case 'championship':
      return ['A', 'B'];
    default:
      return [];
  }
}

export const PHASES: { id: Phase | 'seeding' | 'lock'; label: string }[] = [
  { id: 'setup', label: 'Setup' },
  { id: 'draft', label: 'Draft' },
  { id: 'seeding', label: 'Seeding' },
  { id: 'lock', label: 'Lock & Reveal' },
  { id: 'picks', label: 'Picks' },
  { id: 'championship', label: 'Championship' },
  { id: 'complete', label: 'Wrap-up' },
];

/** Where this viewer is in the seven phases (Draft splits into draft / seeding / lock per player). */
export function stepIndex(v: View): number {
  const { s, me } = v;
  switch (s.phase) {
    case 'setup':
      return 0;
    case 'draft': {
      if (!me) return 1;
      if (me.lockedAt) return 3;
      const mine = s.entries.filter((e) => e.ownerSlot === me.slot).length;
      return mine >= v.per * 2 ? 2 : 1;
    }
    case 'reveal':
      return 3;
    case 'picks':
      return 4;
    case 'championship':
      return 5;
    default:
      return 6;
  }
}

/** One plain sentence: what's going on and who it's waiting on. */
export function statusText(v: View): string {
  const { s, me, them } = v;
  const name = (slot: PlayerSlot) => v.player(slot)?.name ?? slot;
  const youOr = (slot: PlayerSlot) => (me?.slot === slot ? 'you' : name(slot));
  switch (s.phase) {
    case 'setup': {
      const b = v.player('B');
      if (!b?.joined) return `Waiting for ${b?.name ?? 'player 2'} to join from the invite link.`;
      if (!s.players.every((p) => p.half)) return 'Flip the coin to decide who builds which half.';
      return 'Ready to start the draft.';
    }
    case 'draft': {
      if (me && them) {
        const mine = s.entries.filter((e) => e.ownerSlot === me.slot).length;
        const theirs = s.regions.filter((r) => r.ownerSlot === them.slot).reduce((n, r) => n + r.filled, 0);
        if (me.lockedAt && them.lockedAt) return 'Both halves locked.';
        if (me.lockedAt) return `Your half is locked. Waiting on ${them.name} (${theirs} of ${v.per * 2}).`;
        if (them.lockedAt) return `${them.name} has locked. Waiting on you (${mine} of ${v.per * 2}).`;
        return `You: ${mine} of ${v.per * 2} · ${them.name}: ${theirs} of ${v.per * 2}`;
      }
      return 'Both players are building their halves.';
    }
    case 'reveal': {
      const open = s.duplicates.filter((d) => d.status !== 'resolved');
      if (open.length) return `${open.length} duplicate song${open.length > 1 ? 's' : ''} to settle before the picks.`;
      return 'The full bracket is set. Start the picks when you’re ready.';
    }
    case 'picks': {
      const w = v.waitingOn;
      if (!w.length) return 'All picks are in.';
      const names = [...w].sort((x, y) => Number(y === v.me?.slot) - Number(x === v.me?.slot)).map(youOr);
      return `Waiting on ${names.join(' and ')} to finish picking.`;
    }
    case 'championship':
      return 'The Debate Room is open. Make your case.';
    case 'complete': {
      const c = s.champion ? v.byId.get(s.champion.entryId) : null;
      return c ? `${c.song.title} is the champion.` : 'Bracket complete.';
    }
  }
}

export const slotClass = (slot: PlayerSlot | null | undefined) => (slot === 'A' ? 'a' : slot === 'B' ? 'b' : '');
export const slotColor = (slot: PlayerSlot | null | undefined) => (slot === 'A' ? 'var(--a)' : slot === 'B' ? 'var(--b)' : 'var(--text)');

/** Path of an entry through the bracket: the games it won. */
export function pathOf(v: View, entryId: string) {
  const out: { round: number; game: Game; beat: Entry | null; hotTake: string | null }[] = [];
  for (const round of v.games) {
    for (const g of round) {
      if (g.winner === entryId && g.a && g.b) {
        const other = g.a === entryId ? g.b : g.a;
        const pick = v.s.picks.find((p) => p.round === g.round && p.slot === g.slot);
        out.push({ round: g.round, game: g, beat: v.byId.get(other) ?? null, hotTake: pick?.hotTake ?? null });
      }
    }
  }
  return out;
}

export function lastPickRound(v: View) {
  return halfFinalRound(v.s.size);
}
