// The bracket engine: builds each viewer's view of a bracket and applies every change, checking
// who may do what in each phase. Every change is logged and pushed to open screens.
import type { User } from './auth';
import { cacheGet, cacheSet, now, type DB } from './db';
import { publish } from './events';
import type { Notice } from './push';
import { blendScores, headline, storedValues } from './popularity';
import { bad, conflict, forbidden, newId, notFound, token, coinFlip } from './util';
import {
  autoSeed,
  canPickGame,
  computeGames,
  DEFAULT_REGION_NAMES,
  finalRound,
  gameKey,
  halfFinalRound,
  halfOfGame,
  halfRegions,
  otherHalf,
  otherSlot,
  perRegion,
  pickableGames,
  regionHalf,
  SIZES,
} from '../shared/bracket';
import { primaryArtistKey, sameSong } from '../shared/songs';
import type {
  ActivityItem,
  BracketSize,
  BracketState,
  DebatePost,
  DuplicateIssue,
  Entry,
  Half,
  Phase,
  Pick as BracketPick,
  PlayerInfo,
  PlayerSlot,
  PopSource,
  Reaction,
  Rules,
  Song,
  Viewer,
} from '../shared/types';

// ---------- Rows ----------
interface BracketRow {
  id: string;
  title: string;
  topic: string;
  size: BracketSize;
  phase: Phase;
  rules: string;
  version: number;
  created_by: string;
  created_at: string;
  archived_at: string | null;
  invite_token: string;
  spectate_token: string;
  judge_token: string;
  coin: string | null;
  champion: string | null;
  judge_vote: string | null;
  seq: number;
}
interface PlayerRow {
  bracket_id: string;
  slot: PlayerSlot;
  user_id: string | null;
  name: string;
  half: Half | null;
  locked_at: string | null;
  picks_final_at: string | null;
}
interface EntryRow {
  id: string;
  bracket_id: string;
  owner_slot: PlayerSlot;
  region: number;
  seed: number;
  seed_source: 'manual' | 'auto' | null;
  apple_id: string;
  song: string;
  added_at: string;
  added_seq: number;
}

export const DEFAULT_RULES: Rules = {
  artistCap: 2,
  blindDraft: false,
  dupRule: 'first',
  pickVisibility: 'live',
  champMethod: 'concede',
  popMode: 'blend',
};

const PHASE_ORDER: Phase[] = ['setup', 'draft', 'reveal', 'picks', 'championship', 'complete'];

/** Who is looking: a signed-in player, the app owner, a spectator link or the judge link. */
export interface Access {
  user: User | null;
  via?: 'spectate' | 'judge';
}

export class Brackets {
  constructor(private db: DB) {}

  /** Called with each notification after the change that caused it is saved. */
  onNotice: ((n: Notice) => void) | null = null;
  private queued: Notice[] = [];

  // ---------- Loading ----------
  row(id: string): BracketRow {
    const r = this.db.prepare('SELECT * FROM brackets WHERE id = ?').get(id) as BracketRow | undefined;
    if (!r) throw notFound('That bracket doesn’t exist.');
    return r;
  }
  rowByToken(kind: 'invite' | 'spectate' | 'judge', t: string): BracketRow {
    const col = kind === 'invite' ? 'invite_token' : kind === 'spectate' ? 'spectate_token' : 'judge_token';
    const r = this.db.prepare(`SELECT * FROM brackets WHERE ${col} = ?`).get(t) as BracketRow | undefined;
    if (!r) throw notFound('That link doesn’t work anymore.');
    return r;
  }
  players(id: string): PlayerRow[] {
    return this.db.prepare('SELECT * FROM bracket_players WHERE bracket_id = ? ORDER BY slot').all(id) as PlayerRow[];
  }
  entries(id: string): EntryRow[] {
    return this.db.prepare('SELECT * FROM entries WHERE bracket_id = ? ORDER BY region, seed').all(id) as EntryRow[];
  }
  rules(row: BracketRow): Rules {
    return { ...DEFAULT_RULES, ...(JSON.parse(row.rules) as Partial<Rules>) };
  }
  slotOf(id: string, user: User | null): PlayerSlot | null {
    if (!user) return null;
    return this.players(id).find((p) => p.user_id === user.id)?.slot ?? null;
  }

  listFor(user: User) {
    const rows = this.db
      .prepare(
        `SELECT b.id, b.title, b.topic, b.size, b.phase, b.created_at, b.archived_at, b.champion, b.version
         FROM brackets b WHERE b.id IN (SELECT bracket_id FROM bracket_players WHERE user_id = ?)
            OR (? = 1)
         ORDER BY b.archived_at IS NOT NULL, b.created_at DESC`,
      )
      .all(user.id, user.isOwner ? 1 : 0) as (Pick<BracketRow, 'id' | 'title' | 'topic' | 'size' | 'phase' | 'created_at' | 'archived_at' | 'champion' | 'version'>)[];
    return rows.map((r) => {
      const players = this.players(r.id);
      const mine = players.find((p) => p.user_id === user.id);
      const champ = r.champion ? (JSON.parse(r.champion) as { entryId: string }) : null;
      let champion: Song | null = null;
      if (champ) {
        const e = this.db.prepare('SELECT song FROM entries WHERE id = ?').get(champ.entryId) as { song: string } | undefined;
        champion = e ? (JSON.parse(e.song) as Song) : null;
      }
      return {
        id: r.id,
        title: r.title,
        topic: r.topic,
        size: r.size,
        phase: r.phase,
        createdAt: r.created_at,
        archivedAt: r.archived_at,
        players: players.map((p) => ({ slot: p.slot, name: p.name, joined: !!p.user_id })),
        mySlot: mine?.slot ?? null,
        waitingOnMe: mine ? this.waitingOn(r.id).includes(mine.slot) : false,
        champion,
      };
    });
  }

  /** What a player still has to do, in a sentence (for nudges). */
  owes(id: string, slot: PlayerSlot): string | null {
    const row = this.row(id);
    const p = this.players(id).find((x) => x.slot === slot);
    if (!p) return null;
    switch (row.phase) {
      case 'setup':
        return this.players(id).every((x) => x.half) ? 'Start the draft.' : 'Flip the coin to decide who builds which half.';
      case 'draft': {
        if (p.locked_at) return null;
        const need = perRegion(row.size) * 2;
        const have = this.entries(id).filter((e) => e.owner_slot === slot).length;
        return have < need ? `You have ${have} of ${need} songs in. Finish your half and lock it.` : 'Your half is full. Lock it in.';
      }
      case 'reveal': {
        const mine = this.db.prepare("SELECT COUNT(*) n FROM duplicates WHERE bracket_id = ? AND status != 'resolved' AND (loser_slot = ? OR loser_slot IS NULL)").get(id, slot) as { n: number };
        return mine.n ? 'There’s a duplicate song to settle.' : 'The bracket is set. Start the picks.';
      }
      case 'picks': {
        if (p.picks_final_at) return null;
        const open = pickableGames(row.size, this.games(id), otherHalf(p.half!)).filter((g) => !g.winner).length;
        return open ? `You have ${open} matchup${open === 1 ? '' : 's'} left to pick.` : 'Every matchup is picked. Finalize your picks.';
      }
      case 'championship':
        return 'The Debate Room is waiting on you.';
      default:
        return null;
    }
  }

  private lastNudge = new Map<string, number>();
  /** Build a nudge for the other player (the caller sends it). */
  nudge(id: string, user: User): { notice: Notice; to: string; userId: string | null } {
    const row = this.row(id);
    if (row.archived_at || row.phase === 'complete') throw forbidden('This bracket is finished.');
    const me = this.requirePlayer(id, user);
    const other = this.players(id).find((p) => p.slot !== me.slot)!;
    if (!other.user_id) throw conflict(`${other.name} hasn’t joined yet. Send the invite link.`);
    if (!this.waitingOn(id).includes(other.slot)) throw conflict(`${other.name} isn’t holding things up right now.`);
    if (this.eitherCanMove(id)) throw conflict('Either of you can take this step, so go ahead and do it.');
    const key = `${id}:${me.slot}`;
    const last = this.lastNudge.get(key) ?? 0;
    if (Date.now() - last < 10 * 60_000) throw conflict(`You just nudged ${other.name}. Give it a few minutes.`, 'too-soon');
    this.lastNudge.set(key, Date.now());
    const what = this.owes(id, other.slot) ?? 'Open the bracket.';
    this.change(id, () => this.log(id, user.name, 'sent a nudge', other.name));
    return {
      notice: { userIds: [other.user_id], title: `👋 ${me.name} nudged you`, body: `${row.title}: ${what}`, url: `/b/${id}`, tag: `${id}:nudge` },
      to: other.name,
      userId: other.user_id,
    };
  }

  /** True when the next step is one either player can take (so a nudge makes no sense). */
  eitherCanMove(id: string): boolean {
    const row = this.row(id);
    if (row.phase === 'setup') return this.players(id).every((p) => p.user_id);
    if (row.phase === 'reveal') return !(this.db.prepare("SELECT 1 FROM duplicates WHERE bracket_id = ? AND status != 'resolved'").get(id));
    return false;
  }

  /** Which players the bracket is waiting on right now. */
  waitingOn(id: string): PlayerSlot[] {
    const row = this.row(id);
    const players = this.players(id);
    switch (row.phase) {
      case 'setup':
        return players.filter((p) => !p.user_id || p.slot === 'A').map((p) => p.slot);
      case 'draft':
        return players.filter((p) => !p.locked_at).map((p) => p.slot);
      case 'reveal': {
        const d = this.db.prepare("SELECT loser_slot, status FROM duplicates WHERE bracket_id = ? AND status != 'resolved'").all(id) as { loser_slot: PlayerSlot | null; status: string }[];
        if (!d.length) return ['A', 'B'];
        return [...new Set(d.map((x) => x.loser_slot ?? 'A'))] as PlayerSlot[];
      }
      case 'picks':
        return players.filter((p) => !p.picks_final_at).map((p) => p.slot);
      case 'championship':
        return ['A', 'B'];
      default:
        return [];
    }
  }

  // ---------- The view each person gets ----------
  state(id: string, access: Access): BracketState {
    const row = this.row(id);
    const rules = this.rules(row);
    const players = this.players(id);
    const viewerSlot = this.slotOf(id, access.user);
    const isOwner = !!access.user?.isOwner;
    if (!viewerSlot && !isOwner && !access.via) throw forbidden('You’re not part of this bracket.');
    const role: Viewer['role'] = access.via === 'judge' ? 'judge' : viewerSlot ? 'player' : 'spectator';
    const viewer: Viewer = { userId: access.user?.id ?? null, name: access.user?.name ?? null, slot: viewerSlot, isOwner, role };

    const phaseIdx = PHASE_ORDER.indexOf(row.phase);
    const blindActive = rules.blindDraft && phaseIdx <= PHASE_ORDER.indexOf('draft');
    const allEntries = this.entries(id);
    const visibleRows = allEntries.filter((e) => !blindActive || e.owner_slot === viewerSlot);

    // Popularity, scored within each player's own pool.
    const values = storedValues(this.db, [...new Set(allEntries.map((e) => e.apple_id))]);
    const scores = new Map<string, number | null>();
    for (const slot of ['A', 'B'] as PlayerSlot[]) {
      const pool = new Map(allEntries.filter((e) => e.owner_slot === slot).map((e) => [e.id, values.get(e.apple_id) ?? []]));
      for (const [eid, s] of blendScores(pool, rules.popMode)) scores.set(eid, s);
    }
    const entries: Entry[] = visibleRows.map((e) => {
      const vals = values.get(e.apple_id) ?? [];
      return {
        id: e.id,
        ownerSlot: e.owner_slot,
        region: e.region,
        seed: e.seed,
        seedSource: e.seed_source,
        song: JSON.parse(e.song) as Song,
        pop: { values: vals, score: scores.get(e.id) ?? null, headline: headline(vals, rules.popMode) },
        addedAt: e.added_at,
      };
    });

    // Picks: sealed mode hides the other picker's picks until both are done.
    const pickRows = this.db.prepare('SELECT * FROM picks WHERE bracket_id = ?').all(id) as {
      round: number;
      slot: number;
      winner_id: string;
      picker_slot: PlayerSlot;
      hot_take: string | null;
      at: string;
    }[];
    const sealed = rules.pickVisibility === 'sealed' && row.phase === 'picks';
    const visiblePicks = pickRows.filter((p) => !sealed || (viewerSlot && p.picker_slot === viewerSlot));
    const picks: BracketPick[] = visiblePicks.map((p) => ({ round: p.round, slot: p.slot, winnerId: p.winner_id, pickerSlot: p.picker_slot, hotTake: p.hot_take, at: p.at }));
    const visibleKeys = new Set(picks.map((p) => gameKey(p.round, p.slot)));
    const reactions: Reaction[] = (
      this.db.prepare('SELECT * FROM reactions WHERE bracket_id = ?').all(id) as { round: number; slot: number; user_slot: PlayerSlot; emoji: string | null; robbed: number; at: string }[]
    )
      .filter((r) => visibleKeys.has(gameKey(r.round, r.slot)))
      .map((r) => ({ round: r.round, slot: r.slot, userSlot: r.user_slot, emoji: r.emoji, robbed: !!r.robbed, at: r.at }));

    const posts: DebatePost[] = (
      this.db.prepare('SELECT * FROM posts WHERE bracket_id = ? ORDER BY at').all(id) as { id: string; author_slot: string; author_name: string; body: string; at: string }[]
    ).map((p) => ({ id: p.id, author: p.author_name, authorSlot: p.author_slot as DebatePost['authorSlot'], body: p.body, at: p.at }));

    const duplicates: DuplicateIssue[] =
      phaseIdx >= PHASE_ORDER.indexOf('reveal')
        ? (this.db.prepare('SELECT * FROM duplicates WHERE bracket_id = ?').all(id) as {
            id: string;
            entry_a: string;
            entry_b: string;
            keep_entry: string | null;
            loser_slot: PlayerSlot | null;
            coin: 'heads' | 'tails' | null;
            status: DuplicateIssue['status'];
            title: string;
          }[]).map((d) => ({ id: d.id, entryIds: [d.entry_a, d.entry_b], keepEntryId: d.keep_entry, loserSlot: d.loser_slot, coin: d.coin, status: d.status, title: d.title }))
        : [];

    const playerInfo: PlayerInfo[] = players.map((p) => ({
      slot: p.slot,
      userId: p.user_id,
      name: p.name,
      half: p.half,
      joined: !!p.user_id,
      lockedAt: p.locked_at,
      picksFinalAt: p.picks_final_at,
      notify: p.user_id ? !!this.db.prepare('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1').get(p.user_id) : false,
    }));
    const regions = (this.db.prepare('SELECT idx, name FROM regions WHERE bracket_id = ? ORDER BY idx').all(id) as { idx: number; name: string }[]).map((r) => {
      const half = regionHalf(r.idx);
      return {
        index: r.idx,
        name: r.name,
        half,
        ownerSlot: players.find((p) => p.half === half)?.slot ?? null,
        filled: allEntries.filter((e) => e.region === r.idx).length,
      };
    });

    const activityRows = this.db
      .prepare('SELECT id, user_name, action, detail, at FROM activity WHERE bracket_id = ? ORDER BY id DESC LIMIT 80')
      .all(id) as { id: number; user_name: string; action: string; detail: string; at: string }[];
    const activity: ActivityItem[] = activityRows.map((a) => ({ id: a.id, who: a.user_name, action: a.action, detail: a.detail, at: a.at }));

    const isPlayer = role === 'player';
    return {
      id: row.id,
      title: row.title,
      topic: row.topic,
      size: row.size,
      phase: row.phase,
      version: row.version,
      createdAt: row.created_at,
      archivedAt: row.archived_at,
      rules,
      players: playerInfo,
      regions,
      entries,
      picks,
      picksHidden: pickRows.length > visiblePicks.length || (sealed && role !== 'player'),
      reactions,
      posts,
      duplicates,
      coin: row.coin ? JSON.parse(row.coin) : null,
      champion: row.champion ? JSON.parse(row.champion) : null,
      judgeVote: row.judge_vote ? JSON.parse(row.judge_vote) : null,
      viewer,
      links: {
        invite: (isPlayer || isOwner) && players.some((p) => !p.user_id) ? `/join/${row.invite_token}` : null,
        spectate: isPlayer || isOwner ? `/watch/${row.spectate_token}` : null,
        judge: (isPlayer || isOwner) && rules.champMethod === 'judge' ? `/judge/${row.judge_token}` : null,
      },
      activity,
    };
  }

  // ---------- Change plumbing ----------
  private change<T>(id: string, fn: () => T): T {
    this.queued = [];
    let result: T;
    try {
      result = this.db.transaction(() => {
        const out = fn();
        this.db.prepare('UPDATE brackets SET version = version + 1 WHERE id = ?').run(id);
        return out;
      })();
    } catch (e) {
      this.queued = [];
      throw e;
    }
    const v = (this.db.prepare('SELECT version FROM brackets WHERE id = ?').get(id) as { version: number } | undefined)?.version;
    if (v) publish(id, v);
    this.flushNotices();
    return result;
  }
  private flushNotices() {
    const out = this.queued;
    this.queued = [];
    for (const n of out) if (n.userIds.length) this.onNotice?.(n);
  }
  /** Queue a notification for the given players (sent once the change is saved). */
  private tell(id: string, to: PlayerSlot[], title: string, body: string, tag: string) {
    const userIds = this.players(id)
      .filter((p) => to.includes(p.slot) && p.user_id)
      .map((p) => p.user_id!);
    this.queued.push({ userIds, title, body, url: `/b/${id}`, tag: `${id}:${tag}` });
  }
  private log(id: string | null, who: string, action: string, detail = '') {
    this.db.prepare('INSERT INTO activity (bracket_id, user_name, action, detail, at) VALUES (?, ?, ?, ?, ?)').run(id, who, action, detail, now());
  }
  private requirePhase(row: BracketRow, ...phases: Phase[]) {
    if (row.archived_at) throw forbidden('This bracket is archived.');
    if (!phases.includes(row.phase)) throw forbidden(`That can’t be done during the ${row.phase} phase.`);
  }
  private requirePlayer(id: string, user: User | null): PlayerRow {
    if (!user) throw forbidden('Sign in first.');
    const p = this.players(id).find((x) => x.user_id === user.id);
    if (!p) throw forbidden('Only the two players can do that.');
    return p;
  }
  private requireAdmin(user: User | null) {
    if (!user?.isOwner) throw forbidden('Only the app owner can do that.');
  }
  private nameOf(id: string, slot: PlayerSlot) {
    return this.players(id).find((p) => p.slot === slot)?.name ?? slot;
  }

  // ---------- Setup ----------
  create(user: User, input: { title: string; topic: string; size: BracketSize; names: [string, string]; rules: Partial<Rules>; regionNames?: string[] }) {
    if (!SIZES.includes(input.size)) throw bad('Size must be 64, 32 or 16.');
    const id = newId();
    const rules = { ...DEFAULT_RULES, ...input.rules };
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO brackets (id, title, topic, size, phase, rules, created_by, created_at, invite_token, spectate_token, judge_token)
           VALUES (?, ?, ?, ?, 'setup', ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, input.title.trim() || 'Warped Madness', input.topic.trim(), input.size, JSON.stringify(rules), user.id, now(), token(), token(), token());
      this.db.prepare('INSERT INTO bracket_players (bracket_id, slot, user_id, name) VALUES (?, ?, ?, ?)').run(id, 'A', user.id, input.names[0].trim() || user.name);
      this.db.prepare('INSERT INTO bracket_players (bracket_id, slot, user_id, name) VALUES (?, ?, NULL, ?)').run(id, 'B', input.names[1].trim() || 'Player 2');
      for (let i = 0; i < 4; i++) {
        this.db.prepare('INSERT INTO regions (bracket_id, idx, name) VALUES (?, ?, ?)').run(id, i, input.regionNames?.[i]?.trim() || DEFAULT_REGION_NAMES[i]);
      }
      this.log(id, user.name, 'created the bracket', input.title);
    })();
    return id;
  }

  updateSetup(id: string, user: User, patch: { title?: string; topic?: string; size?: BracketSize; names?: [string, string]; rules?: Partial<Rules> }) {
    const row = this.row(id);
    const p = this.requirePlayer(id, user);
    if (p.slot !== 'A' && !user.isOwner) throw forbidden('Only the bracket’s creator can change the setup.');
    // Title and topic can be fixed any time; the rest only before the draft starts.
    if ((patch.size || patch.rules || patch.names) && row.phase !== 'setup') this.requirePhase(row, 'setup');
    if (patch.size && !SIZES.includes(patch.size)) throw bad('Size must be 64, 32 or 16.');
    this.change(id, () => {
      if (patch.title !== undefined) this.db.prepare('UPDATE brackets SET title = ? WHERE id = ?').run(patch.title.trim().slice(0, 80) || row.title, id);
      if (patch.topic !== undefined) this.db.prepare('UPDATE brackets SET topic = ? WHERE id = ?').run(patch.topic.trim().slice(0, 120), id);
      if (patch.size) this.db.prepare('UPDATE brackets SET size = ? WHERE id = ?').run(patch.size, id);
      if (patch.rules) this.db.prepare('UPDATE brackets SET rules = ? WHERE id = ?').run(JSON.stringify({ ...this.rules(row), ...patch.rules }), id);
      if (patch.names) {
        this.db.prepare('UPDATE bracket_players SET name = ? WHERE bracket_id = ? AND slot = ?').run(patch.names[0].trim().slice(0, 24) || 'Player 1', id, 'A');
        this.db.prepare('UPDATE bracket_players SET name = ? WHERE bracket_id = ? AND slot = ?').run(patch.names[1].trim().slice(0, 24) || 'Player 2', id, 'B');
      }
      this.log(id, user.name, 'updated the setup');
    });
  }

  join(inviteToken: string, user: User) {
    const row = this.rowByToken('invite', inviteToken);
    const players = this.players(row.id);
    if (players.some((p) => p.user_id === user.id)) return row.id;
    const open = players.find((p) => !p.user_id);
    if (!open) throw conflict('This bracket already has two players.', 'full');
    this.change(row.id, () => {
      this.db.prepare('UPDATE bracket_players SET user_id = ? WHERE bracket_id = ? AND slot = ?').run(user.id, row.id, open.slot);
      // If the creator left the default placeholder, use the joiner's own name.
      if (/^player 2$/i.test(open.name)) this.db.prepare('UPDATE bracket_players SET name = ? WHERE bracket_id = ? AND slot = ?').run(user.name, row.id, open.slot);
      this.log(row.id, user.name, 'joined the bracket');
      this.tell(row.id, [otherSlot(open.slot)], `${user.name} joined ${row.title}`, 'Flip the coin to decide who builds which half.', 'setup');
    });
    return row.id;
  }

  flipForHalves(id: string, user: User) {
    const row = this.row(id);
    this.requirePhase(row, 'setup');
    this.requirePlayer(id, user);
    if (row.coin) throw conflict('The coin has already been flipped.');
    const result = coinFlip();
    // Heads: the bracket's creator builds the left half.
    const leftSlot: PlayerSlot = result === 'heads' ? 'A' : 'B';
    this.change(id, () => {
      this.db.prepare('UPDATE brackets SET coin = ? WHERE id = ?').run(JSON.stringify({ result, leftSlot, at: now() }), id);
      this.setHalves(id, leftSlot);
      this.log(id, user.name, 'flipped the coin', `${result} — ${this.nameOf(id, leftSlot)} builds the left half`);
      const me = this.slotOf(id, user)!;
      const mine = leftSlot === me ? 'left' : 'right';
      this.tell(id, [otherSlot(me)], `${user.name} flipped the coin: ${result}`, `You build the ${mine === 'left' ? 'right' : 'left'} half. Start the draft when you’re ready.`, 'setup');
    });
  }

  assignHalves(id: string, user: User, leftSlot: PlayerSlot) {
    const row = this.row(id);
    this.requirePhase(row, 'setup');
    const p = this.requirePlayer(id, user);
    if (p.slot !== 'A' && !user.isOwner) throw forbidden('Only the bracket’s creator can choose halves.');
    this.change(id, () => {
      this.db.prepare('UPDATE brackets SET coin = NULL WHERE id = ?').run(id);
      this.setHalves(id, leftSlot);
      this.log(id, user.name, 'assigned halves', `${this.nameOf(id, leftSlot)} builds the left half`);
      const me = this.slotOf(id, user);
      if (me) this.tell(id, [otherSlot(me)], `${user.name} chose the halves`, `You build the ${leftSlot === me ? 'right' : 'left'} half.`, 'setup');
    });
  }
  private setHalves(id: string, leftSlot: PlayerSlot) {
    this.db.prepare('UPDATE bracket_players SET half = ? WHERE bracket_id = ? AND slot = ?').run('left', id, leftSlot);
    this.db.prepare('UPDATE bracket_players SET half = ? WHERE bracket_id = ? AND slot = ?').run('right', id, otherSlot(leftSlot));
  }

  startDraft(id: string, user: User) {
    const row = this.row(id);
    this.requirePhase(row, 'setup');
    this.requirePlayer(id, user);
    const players = this.players(id);
    if (players.some((p) => !p.user_id)) throw conflict('Waiting for the second player to join.');
    if (players.some((p) => !p.half)) throw conflict('Flip the coin or choose halves first.');
    this.change(id, () => {
      this.db.prepare("UPDATE brackets SET phase = 'draft' WHERE id = ?").run(id);
      this.log(id, user.name, 'started the draft');
      const me = this.slotOf(id, user)!;
      this.tell(id, [otherSlot(me)], 'The draft is open', `Pick your ${perRegion(row.size) * 2} songs whenever you have a minute, then lock your half.`, 'draft');
    });
  }

  renameRegion(id: string, user: User, idx: number, name: string) {
    const row = this.row(id);
    const p = this.requirePlayer(id, user);
    const clean = name.trim().slice(0, 32);
    if (!clean) throw bad('Give the region a name.');
    const owns = p.half === regionHalf(idx);
    if (!user.isOwner) {
      if (row.phase === 'setup') {
        if (p.slot !== 'A' && !owns) throw forbidden('You can only rename your own regions.');
      } else {
        this.requirePhase(row, 'draft');
        if (!owns || p.locked_at) throw forbidden('You can only rename your own regions before you lock.');
      }
    }
    this.change(id, () => {
      this.db.prepare('UPDATE regions SET name = ? WHERE bracket_id = ? AND idx = ?').run(clean, id, idx);
      this.log(id, user.name, 'renamed a region', clean);
    });
  }

  // ---------- Draft ----------
  private songFor(appleId: string): Song {
    const s = cacheGet<Song>(this.db, `song:${appleId}`, true);
    if (!s) throw bad('Search for that song again, then add it.', 'song_unknown');
    return s.value;
  }
  rememberSongs(songs: Song[]) {
    for (const s of songs) cacheSet(this.db, `song:${s.appleId}`, s, 90 * 24 * 3600_000);
  }

  private draftingPlayer(id: string, user: User): { row: BracketRow; player: PlayerRow } {
    const row = this.row(id);
    this.requirePhase(row, 'draft');
    const player = this.requirePlayer(id, user);
    if (player.locked_at) throw forbidden('Your half is locked. Unlock it to make changes.');
    if (!player.half) throw forbidden('Halves aren’t assigned yet.');
    return { row, player };
  }

  /** Problems adding this song for this player: own duplicates, cross-half duplicates, artist cap. */
  checkSong(id: string, slot: PlayerSlot, song: Song, ignoreEntryId?: string): { blocked: string | null; warning: string | null } {
    const row = this.row(id);
    const rules = this.rules(row);
    const all = this.entries(id).filter((e) => e.id !== ignoreEntryId);
    const mine = all.filter((e) => e.owner_slot === slot).map((e) => JSON.parse(e.song) as Song);
    const theirs = all.filter((e) => e.owner_slot !== slot);
    if (mine.some((s) => s.appleId === song.appleId || sameSong(s, song))) return { blocked: 'That song is already on your half.', warning: null };
    if (rules.artistCap) {
      const k = primaryArtistKey(song.artist);
      const n = mine.filter((s) => primaryArtistKey(s.artist) === k).length;
      if (n >= rules.artistCap) return { blocked: `Artist cap: you already have ${n} by ${song.artist}.`, warning: null };
    }
    const clash = theirs.find((e) => sameSong(JSON.parse(e.song) as Song, song));
    if (clash) {
      const other = this.nameOf(id, clash.owner_slot);
      if (rules.blindDraft) return { blocked: null, warning: null }; // stays secret until the reveal
      if (rules.dupRule === 'first') return { blocked: `${other} already has that song (first one in keeps it).`, warning: null };
      return { blocked: null, warning: `${other} has this song too. A coin flip at the reveal decides who keeps it.` };
    }
    return { blocked: null, warning: null };
  }

  addSong(id: string, user: User, appleId: string, region: number) {
    const { row, player } = this.draftingPlayer(id, user);
    if (!halfRegions(player.half!).includes(region)) throw forbidden('That region belongs to the other player.');
    const song = this.songFor(appleId);
    const per = perRegion(row.size);
    const inRegion = this.entries(id).filter((e) => e.region === region);
    if (inRegion.length >= per) throw conflict('That region is full. Remove or move a song first.', 'region_full');
    const check = this.checkSong(id, player.slot, song);
    if (check.blocked) throw conflict(check.blocked, 'blocked');
    const rules = this.rules(row);
    const entryId = newId();
    this.change(id, () => {
      const seq = row.seq + 1;
      this.db.prepare('UPDATE brackets SET seq = ? WHERE id = ?').run(seq, id);
      this.db
        .prepare('INSERT INTO entries (id, bracket_id, owner_slot, region, seed, seed_source, apple_id, song, added_at, added_seq) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)')
        .run(entryId, id, player.slot, region, inRegion.length + 1, song.appleId, JSON.stringify(song), now(), seq);
      this.log(id, user.name, 'added a song', rules.blindDraft ? '' : `${song.title} — ${song.artist}`);
    });
    return { entryId, warning: check.warning, song };
  }

  private myEntry(id: string, slot: PlayerSlot, entryId: string): EntryRow {
    const e = this.entries(id).find((x) => x.id === entryId);
    if (!e) throw notFound('That song isn’t in the bracket.');
    if (e.owner_slot !== slot) throw forbidden('That’s the other player’s song.');
    return e;
  }

  private compact(id: string, region: number, order?: string[]) {
    const list = this.entries(id).filter((e) => e.region === region);
    const ids = order ?? list.map((e) => e.id);
    ids.forEach((eid, i) => this.db.prepare('UPDATE entries SET seed = ? WHERE id = ?').run(i + 1, eid));
  }

  removeSong(id: string, user: User, entryId: string) {
    const { player } = this.draftingPlayer(id, user);
    const e = this.myEntry(id, player.slot, entryId);
    const song = JSON.parse(e.song) as Song;
    const rules = this.rules(this.row(id));
    this.change(id, () => {
      this.db.prepare('DELETE FROM entries WHERE id = ?').run(entryId);
      this.compact(id, e.region);
      this.log(id, user.name, 'removed a song', rules.blindDraft ? '' : song.title);
    });
  }

  /** Replace a song but keep its seat (editing during the draft, or a duplicate replacement). */
  replaceSong(id: string, user: User, entryId: string, appleId: string) {
    const row = this.row(id);
    const player = this.requirePlayer(id, user);
    const e = this.myEntry(id, player.slot, entryId);
    let dup: { id: string; loser_slot: string; status: string } | undefined;
    if (row.phase === 'reveal') {
      dup = this.db
        .prepare("SELECT id, loser_slot, status FROM duplicates WHERE bracket_id = ? AND status = 'pending-replacement' AND (entry_a = ? OR entry_b = ?) AND (keep_entry IS NULL OR keep_entry != ?)")
        .get(id, entryId, entryId, entryId) as typeof dup;
      if (!dup || dup.loser_slot !== player.slot) throw forbidden('Only a song that lost a duplicate flip can be replaced now.');
    } else {
      this.draftingPlayer(id, user);
    }
    const song = this.songFor(appleId);
    const check = this.checkSong(id, player.slot, song, entryId);
    if (check.blocked) throw conflict(check.blocked, 'blocked');
    if (row.phase === 'reveal') {
      // The replacement can't be another clash.
      const clash = this.entries(id).find((x) => x.owner_slot !== player.slot && sameSong(JSON.parse(x.song) as Song, song));
      if (clash) throw conflict(`${this.nameOf(id, clash.owner_slot)} has that one too. Pick another.`, 'blocked');
    }
    const old = JSON.parse(e.song) as Song;
    this.change(id, () => {
      this.db.prepare('UPDATE entries SET apple_id = ?, song = ? WHERE id = ?').run(song.appleId, JSON.stringify(song), entryId);
      if (dup) {
        this.db.prepare("UPDATE duplicates SET status = 'resolved' WHERE id = ?").run(dup.id);
        this.log(id, user.name, 'replaced a duplicate', `${old.title} → ${song.title}`);
      } else {
        this.log(id, user.name, 'swapped a song', this.rules(row).blindDraft ? '' : `${old.title} → ${song.title}`);
      }
    });
    return { warning: check.warning };
  }

  /** Move a song to a seat in one of the player's own regions (drag to seed). */
  moveSong(id: string, user: User, entryId: string, region: number, seed: number) {
    const { row, player } = this.draftingPlayer(id, user);
    if (!halfRegions(player.half!).includes(region)) throw forbidden('You can only move songs between your own regions.');
    const e = this.myEntry(id, player.slot, entryId);
    const per = perRegion(row.size);
    const all = this.entries(id);
    this.change(id, () => {
      if (e.region === region) {
        const order = all.filter((x) => x.region === region && x.id !== entryId).map((x) => x.id);
        order.splice(Math.max(0, Math.min(seed - 1, order.length)), 0, entryId);
        this.compact(id, region, order);
      } else {
        const target = all.filter((x) => x.region === region);
        if (target.length < per) {
          const order = target.map((x) => x.id);
          order.splice(Math.max(0, Math.min(seed - 1, order.length)), 0, entryId);
          this.db.prepare('UPDATE entries SET region = ? WHERE id = ?').run(region, entryId);
          this.compact(id, e.region);
          this.compact(id, region, order);
        } else {
          // Region is full: swap with whoever holds that seed.
          const other = target.find((x) => x.seed === seed) ?? target[target.length - 1];
          this.db.prepare('UPDATE entries SET region = ?, seed = ?, seed_source = ? WHERE id = ?').run(e.region, e.seed, 'manual', other.id);
          this.db.prepare('UPDATE entries SET region = ?, seed = ? WHERE id = ?').run(region, other.seed, entryId);
        }
      }
      this.db.prepare("UPDATE entries SET seed_source = 'manual' WHERE id = ?").run(entryId);
      this.log(id, user.name, 'moved a song');
    });
  }

  /** Auto-seed by popularity with an S-curve across the player's two regions. */
  autoSeed(id: string, user: User, keepManual: boolean) {
    const { row, player } = this.draftingPlayer(id, user);
    const state = this.state(id, { user });
    const mine = state.entries.filter((e) => e.ownerSlot === player.slot);
    if (!mine.length) throw conflict('Add some songs first.');
    if (mine.every((e) => e.pop.score === null)) throw conflict('No popularity numbers yet. Tap “Get numbers” first.', 'no_numbers');
    const regions = halfRegions(player.half!);
    const plan = autoSeed(
      perRegion(row.size),
      regions,
      mine.map((e) => ({ id: e.id, score: e.pop.score, pinned: keepManual && e.seedSource === 'manual' ? { region: e.region, seed: e.seed } : null })),
    );
    this.change(id, () => {
      for (const p of plan) {
        const pinned = keepManual && mine.find((e) => e.id === p.id)?.seedSource === 'manual';
        this.db.prepare('UPDATE entries SET region = ?, seed = ?, seed_source = ? WHERE id = ?').run(p.region, p.seed, pinned ? 'manual' : 'auto', p.id);
      }
      // Close gaps if the half isn't full yet.
      for (const r of regions) {
        const list = this.entries(id).filter((e) => e.region === r);
        const contiguous = list.every((e, i) => e.seed === i + 1);
        if (!contiguous) this.compact(id, r);
      }
      this.log(id, user.name, 'auto-seeded their half', keepManual ? 'kept hand-placed seeds' : '');
    });
  }

  lock(id: string, user: User) {
    const { row, player } = this.draftingPlayer(id, user);
    const mine = this.entries(id).filter((e) => e.owner_slot === player.slot);
    const need = perRegion(row.size) * 2;
    if (mine.length < need) throw conflict(`Fill your half first (${mine.length} of ${need}).`, 'incomplete');
    this.change(id, () => {
      this.db.prepare('UPDATE bracket_players SET locked_at = ? WHERE bracket_id = ? AND slot = ?').run(now(), id, player.slot);
      this.log(id, user.name, 'locked their half');
      const players = this.players(id);
      if (players.every((p) => p.locked_at)) {
        this.beginReveal(id);
        this.tell(id, [otherSlot(player.slot)], 'Both halves are locked', `${user.name} locked in. Open the app for the reveal.`, 'draft');
      } else {
        const other = players.find((p) => p.slot !== player.slot)!;
        const theirs = this.entries(id).filter((e) => e.owner_slot === other.slot).length;
        this.tell(id, [other.slot], `${user.name} locked their half`, `Your turn: you have ${theirs} of ${need} songs. Lock yours to see the reveal.`, 'draft');
      }
    });
  }

  unlock(id: string, user: User) {
    const row = this.row(id);
    this.requirePhase(row, 'draft');
    const player = this.requirePlayer(id, user);
    if (!player.locked_at) return;
    const other = this.players(id).find((p) => p.slot !== player.slot)!;
    if (other.locked_at) throw forbidden('Both halves are locked. Only the app owner can reopen one now.');
    this.change(id, () => {
      this.db.prepare('UPDATE bracket_players SET locked_at = NULL WHERE bracket_id = ? AND slot = ?').run(id, player.slot);
      this.log(id, user.name, 'unlocked their half');
    });
  }

  private beginReveal(id: string) {
    const rules = this.rules(this.row(id));
    this.db.prepare("UPDATE brackets SET phase = 'reveal' WHERE id = ?").run(id);
    this.db.prepare('DELETE FROM duplicates WHERE bracket_id = ?').run(id);
    const all = this.entries(id);
    const a = all.filter((e) => e.owner_slot === 'A');
    const b = all.filter((e) => e.owner_slot === 'B');
    for (const ea of a) {
      for (const eb of b) {
        const sa = JSON.parse(ea.song) as Song;
        const sb = JSON.parse(eb.song) as Song;
        if (!sameSong(sa, sb)) continue;
        if (rules.dupRule === 'first') {
          const keep = ea.added_seq < eb.added_seq ? ea : eb;
          const lose = keep === ea ? eb : ea;
          this.db
            .prepare("INSERT INTO duplicates (id, bracket_id, entry_a, entry_b, keep_entry, loser_slot, status, title) VALUES (?, ?, ?, ?, ?, ?, 'pending-replacement', ?)")
            .run(newId(), id, ea.id, eb.id, keep.id, lose.owner_slot, sa.title);
        } else {
          this.db.prepare("INSERT INTO duplicates (id, bracket_id, entry_a, entry_b, status, title) VALUES (?, ?, ?, ?, 'pending-flip', ?)").run(newId(), id, ea.id, eb.id, sa.title);
        }
      }
    }
    this.log(id, 'Warped Madness', 'revealed the bracket', '');
  }

  flipDuplicate(id: string, user: User, dupId: string) {
    const row = this.row(id);
    this.requirePhase(row, 'reveal');
    this.requirePlayer(id, user);
    const d = this.db.prepare('SELECT * FROM duplicates WHERE id = ? AND bracket_id = ?').get(dupId, id) as { entry_a: string; entry_b: string; status: string; title: string } | undefined;
    if (!d) throw notFound();
    if (d.status !== 'pending-flip') throw conflict('That coin has already been flipped.');
    const result = coinFlip();
    // Heads: the left half keeps the song.
    const entries = this.entries(id);
    const ea = entries.find((e) => e.id === d.entry_a)!;
    const eb = entries.find((e) => e.id === d.entry_b)!;
    const left = regionHalf(ea.region) === 'left' ? ea : eb;
    const keep = result === 'heads' ? left : left === ea ? eb : ea;
    const lose = keep === ea ? eb : ea;
    this.change(id, () => {
      this.db.prepare("UPDATE duplicates SET coin = ?, keep_entry = ?, loser_slot = ?, status = 'pending-replacement' WHERE id = ?").run(result, keep.id, lose.owner_slot, dupId);
      this.log(id, user.name, 'flipped for a duplicate', `${d.title}: ${result} — ${this.nameOf(id, keep.owner_slot)} keeps it`);
      const me = this.slotOf(id, user)!;
      const loser = lose.owner_slot === otherSlot(me);
      this.tell(id, [otherSlot(me)], `Coin flip for “${d.title}”: ${result}`, loser ? 'You lost it. Pick a replacement song.' : 'You keep it.', 'reveal');
    });
  }

  startPicks(id: string, user: User) {
    const row = this.row(id);
    this.requirePhase(row, 'reveal');
    this.requirePlayer(id, user);
    const open = this.db.prepare("SELECT COUNT(*) n FROM duplicates WHERE bracket_id = ? AND status != 'resolved'").get(id) as { n: number };
    if (open.n) throw conflict('Settle the duplicate songs first.');
    this.change(id, () => {
      this.db.prepare("UPDATE brackets SET phase = 'picks' WHERE id = ?").run(id);
      this.log(id, user.name, 'opened the picks');
      const me = this.slotOf(id, user)!;
      this.tell(id, [otherSlot(me)], 'Picks are open', `Pick every winner on ${user.name}’s half, round by round, whenever suits you.`, 'picks');
    });
  }

  // ---------- Picks ----------
  private games(id: string) {
    const row = this.row(id);
    const picks = this.db.prepare('SELECT round, slot, winner_id FROM picks WHERE bracket_id = ?').all(id) as { round: number; slot: number; winner_id: string }[];
    const champ = row.champion ? (JSON.parse(row.champion) as { entryId: string }).entryId : null;
    return computeGames(
      row.size,
      this.entries(id).map((e) => ({ id: e.id, region: e.region, seed: e.seed })),
      new Map(picks.map((p) => [gameKey(p.round, p.slot), p.winner_id])),
      champ,
    );
  }

  pick(id: string, user: User, round: number, slot: number, winnerId: string, hotTake?: string | null) {
    const row = this.row(id);
    this.requirePhase(row, 'picks');
    const player = this.requirePlayer(id, user);
    if (player.picks_final_at) throw forbidden('You finalized your picks. Ask the app owner to reopen them.');
    const pickHalf = otherHalf(player.half!);
    if (halfOfGame(row.size, round, slot) !== pickHalf) throw forbidden('You pick the other player’s half, not your own.');
    const games = this.games(id);
    const ok = canPickGame(row.size, games, round, slot);
    if (!ok.ok) throw conflict(ok.reason!);
    const g = games[round - 1][slot];
    if (winnerId !== g.a && winnerId !== g.b) throw bad('That song isn’t in this matchup.');
    const existing = this.db.prepare('SELECT winner_id, hot_take FROM picks WHERE bracket_id = ? AND round = ? AND slot = ?').get(id, round, slot) as
      | { winner_id: string; hot_take: string | null }
      | undefined;
    const take = hotTake === undefined ? (existing && existing.winner_id === winnerId ? existing.hot_take : null) : hotTake?.trim().slice(0, 140) || null;
    const rules = this.rules(row);
    const winner = JSON.parse(this.entries(id).find((e) => e.id === winnerId)!.song) as Song;
    this.change(id, () => {
      this.db
        .prepare(
          `INSERT INTO picks (bracket_id, round, slot, winner_id, picker_slot, hot_take, at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(bracket_id, round, slot) DO UPDATE SET winner_id = excluded.winner_id, hot_take = excluded.hot_take, at = excluded.at`,
        )
        .run(id, round, slot, winnerId, player.slot, take, now());
      if (existing && existing.winner_id !== winnerId) {
        this.db.prepare('DELETE FROM reactions WHERE bracket_id = ? AND round = ? AND slot = ?').run(id, round, slot);
        this.prunePicks(id);
      }
      this.log(id, user.name, existing ? 'changed a pick' : 'made a pick', rules.pickVisibility === 'sealed' ? '' : `${winner.title}${take ? ` — “${take}”` : ''}`);
    });
  }

  /** Drop picks that no longer fit after an earlier pick changed. */
  private prunePicks(id: string) {
    const games = this.games(id);
    const stored = this.db.prepare('SELECT round, slot FROM picks WHERE bracket_id = ?').all(id) as { round: number; slot: number }[];
    for (const p of stored) {
      if (!games[p.round - 1][p.slot].winner) {
        this.db.prepare('DELETE FROM picks WHERE bracket_id = ? AND round = ? AND slot = ?').run(id, p.round, p.slot);
        this.db.prepare('DELETE FROM reactions WHERE bracket_id = ? AND round = ? AND slot = ?').run(id, p.round, p.slot);
      }
    }
  }

  setHotTake(id: string, user: User, round: number, slot: number, hotTake: string | null) {
    const row = this.row(id);
    this.requirePhase(row, 'picks');
    const player = this.requirePlayer(id, user);
    if (player.picks_final_at) throw forbidden('You finalized your picks.');
    const p = this.db.prepare('SELECT picker_slot FROM picks WHERE bracket_id = ? AND round = ? AND slot = ?').get(id, round, slot) as { picker_slot: string } | undefined;
    if (!p || p.picker_slot !== player.slot) throw forbidden('Make the pick first.');
    this.change(id, () => {
      this.db.prepare('UPDATE picks SET hot_take = ? WHERE bracket_id = ? AND round = ? AND slot = ?').run(hotTake?.trim().slice(0, 140) || null, id, round, slot);
      if (hotTake && this.rules(row).pickVisibility === 'live') this.log(id, user.name, 'posted a hot take', `“${hotTake.trim().slice(0, 140)}”`);
    });
  }

  finalizePicks(id: string, user: User) {
    const row = this.row(id);
    this.requirePhase(row, 'picks');
    const player = this.requirePlayer(id, user);
    const games = this.games(id);
    const half = otherHalf(player.half!);
    const open = pickableGames(row.size, games, half).filter((g) => !g.winner).length;
    if (open) throw conflict(`You still have ${open} matchup${open === 1 ? '' : 's'} to pick.`);
    this.change(id, () => {
      this.db.prepare('UPDATE bracket_players SET picks_final_at = ? WHERE bracket_id = ? AND slot = ?').run(now(), id, player.slot);
      this.log(id, user.name, 'finalized their picks');
      if (this.players(id).every((p) => p.picks_final_at)) {
        this.db.prepare("UPDATE brackets SET phase = 'championship' WHERE id = ?").run(id);
        this.log(id, 'Warped Madness', 'opened the Debate Room');
        const fin = this.games(id)[finalRound(row.size) - 1][0];
        const title = (eid: string | null) => {
          const e = this.entries(id).find((x) => x.id === eid);
          return e ? (JSON.parse(e.song) as Song).title : '?';
        };
        this.tell(id, [otherSlot(player.slot)], 'The Debate Room is open', `${title(fin.a)} vs ${title(fin.b)}. Make your case.`, 'championship');
      } else {
        this.tell(id, [otherSlot(player.slot)], `${user.name} finished their picks`, `Your turn: ${user.name} is waiting on your picks.`, 'picks');
      }
    });
  }

  react(id: string, user: User, round: number, slot: number, emoji: string | null, robbed: boolean) {
    const row = this.row(id);
    if (row.archived_at) throw forbidden('This bracket is archived.');
    if (!['picks', 'championship', 'complete'].includes(row.phase)) throw forbidden('No picks to react to yet.');
    const player = this.requirePlayer(id, user);
    if (halfOfGame(row.size, round, slot) !== player.half) throw forbidden('You can react to picks made on your own songs.');
    const rules = this.rules(row);
    if (rules.pickVisibility === 'sealed' && row.phase === 'picks') throw forbidden('Picks are sealed until both players finish.');
    const pick = this.db.prepare('SELECT 1 FROM picks WHERE bracket_id = ? AND round = ? AND slot = ?').get(id, round, slot);
    if (!pick) throw conflict('That matchup hasn’t been picked yet.');
    const e = emoji ? [...emoji].slice(0, 2).join('') : null;
    this.change(id, () => {
      if (!e && !robbed) this.db.prepare('DELETE FROM reactions WHERE bracket_id = ? AND round = ? AND slot = ? AND user_slot = ?').run(id, round, slot, player.slot);
      else
        this.db
          .prepare(
            `INSERT INTO reactions (bracket_id, round, slot, user_slot, emoji, robbed, at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(bracket_id, round, slot, user_slot) DO UPDATE SET emoji = excluded.emoji, robbed = excluded.robbed, at = excluded.at`,
          )
          .run(id, round, slot, player.slot, e, robbed ? 1 : 0, now());
      if (robbed) {
        this.log(id, user.name, 'cried robbery', '');
        this.tell(id, [otherSlot(player.slot)], `${user.name} says they were robbed`, 'They’re protesting one of your picks.', `robbed:${round}:${slot}`);
      }
    });
  }

  // ---------- Championship ----------
  private finalists(id: string) {
    const row = this.row(id);
    const games = this.games(id);
    const g = games[finalRound(row.size) - 1][0];
    if (!g.a || !g.b) throw conflict('The finalists aren’t set yet.');
    return { a: g.a, b: g.b, row };
  }

  post(id: string, access: Access, body: string, judgeName?: string) {
    const row = this.row(id);
    if (row.archived_at) throw forbidden('This bracket is archived.');
    if (!['championship', 'complete'].includes(row.phase)) throw forbidden('The Debate Room opens once the picks are in.');
    const text = body.trim().slice(0, 1000);
    if (!text) throw bad('Say something first.');
    let slot: string;
    let name: string;
    if (access.via === 'judge') {
      slot = 'judge';
      name = (judgeName?.trim().slice(0, 24) || 'Guest judge') + ' (judge)';
    } else {
      const p = this.requirePlayer(id, access.user);
      slot = p.slot;
      name = p.name;
    }
    this.change(id, () => {
      this.db.prepare('INSERT INTO posts (id, bracket_id, author_slot, author_name, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), id, slot, name, text, now());
      this.log(id, name, 'posted in the Debate Room');
      const to: PlayerSlot[] = slot === 'A' ? ['B'] : slot === 'B' ? ['A'] : ['A', 'B'];
      this.tell(id, to, `${name} in the Debate Room`, text.length > 140 ? `${text.slice(0, 137)}…` : text, 'debate');
    });
  }

  private crown(id: string, entryId: string, method: string, note: string | null, who: string, actorId: string | null = null) {
    const e = this.entries(id).find((x) => x.id === entryId)!;
    const song = JSON.parse(e.song) as Song;
    this.db.prepare("UPDATE brackets SET champion = ?, phase = 'complete' WHERE id = ?").run(JSON.stringify({ entryId, method, at: now(), note }), id);
    this.log(id, who, 'crowned the champion', `${song.title} — ${song.artist}`);
    // Everyone hears about it, except a player who crowned it themselves.
    const to = this.players(id)
      .filter((p) => !actorId || p.user_id !== actorId)
      .map((p) => p.slot);
    this.tell(id, to, `👑 ${song.title} is the champion`, `${song.artist}${note ? ` · ${note}` : ''}`, 'complete');
  }

  concede(id: string, user: User) {
    const { a, b, row } = this.finalists(id);
    this.requirePhase(row, 'championship');
    if (this.rules(row).champMethod !== 'concede') throw forbidden('This bracket is settled another way.');
    const player = this.requirePlayer(id, user);
    const entries = this.entries(id);
    const mine = [a, b].find((x) => entries.find((e) => e.id === x)!.owner_slot === player.slot)!;
    const winner = mine === a ? b : a;
    this.change(id, () => this.crown(id, winner, 'concede', `${player.name} conceded`, user.name, user.id));
  }

  judgeVote(judgeToken: string, entryId: string, name: string) {
    const row = this.rowByToken('judge', judgeToken);
    this.requirePhase(row, 'championship');
    if (this.rules(row).champMethod !== 'judge') throw forbidden('This bracket isn’t using a guest judge.');
    if (row.judge_vote) throw conflict('The judge has already voted.');
    const { a, b } = this.finalists(row.id);
    if (entryId !== a && entryId !== b) throw bad('Vote for one of the two finalists.');
    const judge = name.trim().slice(0, 24) || 'Guest judge';
    this.change(row.id, () => {
      this.db.prepare('UPDATE brackets SET judge_vote = ? WHERE id = ?').run(JSON.stringify({ entryId, name: judge, at: now() }), row.id);
      this.crown(row.id, entryId, 'judge', `${judge} cast the deciding vote`, judge);
    });
    return row.id;
  }

  settleByNumbers(id: string, user: User) {
    const { a, b, row } = this.finalists(id);
    this.requirePhase(row, 'championship');
    if (this.rules(row).champMethod !== 'popularity') throw forbidden('This bracket is settled another way.');
    this.requirePlayer(id, user);
    const entries = this.entries(id);
    const ea = entries.find((e) => e.id === a)!;
    const eb = entries.find((e) => e.id === b)!;
    const vals = storedValues(this.db, [ea.apple_id, eb.apple_id]);
    const va = vals.get(ea.apple_id) ?? [];
    const vb = vals.get(eb.apple_id) ?? [];
    const mode = this.rules(row).popMode;
    const order: PopSource[] = mode === 'blend' ? ['lastfm', 'youtube', 'deezer'] : [mode, 'lastfm', 'youtube', 'deezer'];
    const source = order.find((s) => va.some((v) => v.source === s) && vb.some((v) => v.source === s));
    if (!source) throw conflict('Both finalists need a number from the same source. Tap “Get numbers” on each.', 'no_numbers');
    const x = va.find((v) => v.source === source)!;
    const y = vb.find((v) => v.source === source)!;
    const winner = x.value >= y.value ? a : b;
    this.change(id, () => this.crown(id, winner, 'popularity', `${x.label} vs ${y.label}`, user.name, user.id));
  }

  // ---------- Wrap-up ----------
  archive(id: string, user: User, archived: boolean) {
    const row = this.row(id);
    if (!user.isOwner) this.requirePlayer(id, user);
    if (archived && row.phase !== 'complete' && !user.isOwner) throw forbidden('Finish the bracket before archiving it.');
    this.change(id, () => {
      this.db.prepare('UPDATE brackets SET archived_at = ? WHERE id = ?').run(archived ? now() : null, id);
      this.log(id, user.name, archived ? 'archived the bracket' : 'restored the bracket');
    });
  }

  rematch(id: string, user: User) {
    const row = this.row(id);
    this.requirePlayer(id, user);
    const players = this.players(id);
    const regions = this.db.prepare('SELECT name FROM regions WHERE bracket_id = ? ORDER BY idx').all(id) as { name: string }[];
    const a = players.find((p) => p.slot === 'A')!;
    const b = players.find((p) => p.slot === 'B')!;
    const newId_ = newId();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO brackets (id, title, topic, size, phase, rules, created_by, created_at, invite_token, spectate_token, judge_token)
           VALUES (?, ?, ?, ?, 'setup', ?, ?, ?, ?, ?, ?)`,
        )
        .run(newId_, `${row.title.replace(/ — Rematch( \d+)?$/, '')} — Rematch`, row.topic, row.size, row.rules, user.id, now(), token(), token(), token());
      // Swap halves for the rematch so each player builds the other side.
      this.db.prepare('INSERT INTO bracket_players (bracket_id, slot, user_id, name, half) VALUES (?, ?, ?, ?, ?)').run(newId_, 'A', a.user_id, a.name, a.half ? otherHalf(a.half) : null);
      this.db.prepare('INSERT INTO bracket_players (bracket_id, slot, user_id, name, half) VALUES (?, ?, ?, ?, ?)').run(newId_, 'B', b.user_id, b.name, b.half ? otherHalf(b.half) : null);
      regions.forEach((r, i) => this.db.prepare('INSERT INTO regions (bracket_id, idx, name) VALUES (?, ?, ?)').run(newId_, i, r.name));
      this.log(newId_, user.name, 'started a rematch', row.title);
    })();
    const me = players.find((p) => p.user_id === user.id);
    if (me) {
      this.queued = [];
      this.tell(newId_, [otherSlot(me.slot)], `${user.name} wants a rematch`, 'Halves are swapped this time. Open it to start the draft.', 'setup');
      this.flushNotices();
    }
    return newId_;
  }

  exportFile(id: string, user: User) {
    const state = this.state(id, { user });
    return {
      format: 'warped-madness-bracket',
      version: 1,
      exportedAt: now(),
      bracket: state,
      activity: this.db.prepare('SELECT user_name AS who, action, detail, at FROM activity WHERE bracket_id = ? ORDER BY id').all(id),
    };
  }

  // ---------- Owner admin ----------
  rollback(id: string, user: User) {
    this.requireAdmin(user);
    const row = this.row(id);
    const idx = PHASE_ORDER.indexOf(row.phase);
    if (idx <= 0) throw conflict('Already at the start.');
    const to = PHASE_ORDER[idx - 1];
    this.change(id, () => {
      switch (row.phase) {
        case 'complete':
          this.db.prepare('UPDATE brackets SET champion = NULL, judge_vote = NULL WHERE id = ?').run(id);
          break;
        case 'championship':
          this.db.prepare('UPDATE bracket_players SET picks_final_at = NULL WHERE bracket_id = ?').run(id);
          break;
        case 'picks':
          this.db.prepare('DELETE FROM picks WHERE bracket_id = ?').run(id);
          this.db.prepare('DELETE FROM reactions WHERE bracket_id = ?').run(id);
          this.db.prepare('UPDATE bracket_players SET picks_final_at = NULL WHERE bracket_id = ?').run(id);
          break;
        case 'reveal':
          this.db.prepare('UPDATE bracket_players SET locked_at = NULL WHERE bracket_id = ?').run(id);
          this.db.prepare('DELETE FROM duplicates WHERE bracket_id = ?').run(id);
          break;
        case 'draft':
          break;
      }
      this.db.prepare('UPDATE brackets SET phase = ? WHERE id = ?').run(to, id);
      this.log(id, user.name, 'rolled the bracket back', `${row.phase} → ${to}`);
    });
  }

  adminUnlock(id: string, user: User, slot: PlayerSlot) {
    this.requireAdmin(user);
    const row = this.row(id);
    if (!['draft', 'reveal'].includes(row.phase)) throw conflict('Roll the bracket back to the reveal first.');
    this.change(id, () => {
      this.db.prepare('UPDATE bracket_players SET locked_at = NULL WHERE bracket_id = ? AND slot = ?').run(id, slot);
      if (row.phase === 'reveal') {
        this.db.prepare("UPDATE brackets SET phase = 'draft' WHERE id = ?").run(id);
        this.db.prepare('DELETE FROM duplicates WHERE bracket_id = ?').run(id);
      }
      this.log(id, user.name, 'reopened a half (admin)', this.nameOf(id, slot));
    });
  }

  adminReopenPicks(id: string, user: User, slot: PlayerSlot) {
    this.requireAdmin(user);
    const row = this.row(id);
    if (!['picks', 'championship'].includes(row.phase)) throw conflict('Picks aren’t open in this phase.');
    this.change(id, () => {
      this.db.prepare('UPDATE bracket_players SET picks_final_at = NULL WHERE bracket_id = ? AND slot = ?').run(id, slot);
      this.db.prepare("UPDATE brackets SET phase = 'picks' WHERE id = ?").run(id);
      this.log(id, user.name, 'reopened picks (admin)', this.nameOf(id, slot));
    });
  }

  adminCrown(id: string, user: User, entryId: string) {
    this.requireAdmin(user);
    const { a, b, row } = this.finalists(id);
    this.requirePhase(row, 'championship');
    if (entryId !== a && entryId !== b) throw bad('Pick one of the finalists.');
    this.change(id, () => this.crown(id, entryId, 'admin', 'Set by the app owner', user.name, user.id));
  }

  remove(id: string, user: User) {
    this.requireAdmin(user);
    this.row(id);
    this.db.prepare('DELETE FROM brackets WHERE id = ?').run(id);
    this.log(null, user.name, 'deleted a bracket', id);
    publish(id, -1);
  }
}

export { PHASE_ORDER };
