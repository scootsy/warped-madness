// Types shared by the server and the web app.

export type BracketSize = 16 | 32 | 64;
export type Half = 'left' | 'right';
export type PlayerSlot = 'A' | 'B';
export type Phase = 'setup' | 'draft' | 'reveal' | 'picks' | 'championship' | 'complete';
export type DupRule = 'first' | 'coinflip';
export type PickVisibility = 'live' | 'sealed';
export type ChampMethod = 'concede' | 'judge' | 'popularity';
export type PopSource = 'lastfm' | 'youtube' | 'deezer';
export type PopMode = 'blend' | PopSource;
export type SeedSource = 'manual' | 'auto' | null;

export interface Rules {
  artistCap: number | null; // max songs per artist per player, null = no limit
  blindDraft: boolean;
  dupRule: DupRule;
  pickVisibility: PickVisibility;
  champMethod: ChampMethod;
  popMode: PopMode;
}

/** A track from the Apple Music catalog, as stored with each entry. */
export interface Song {
  appleId: string;
  title: string;
  artist: string;
  artistId: string | null;
  album: string;
  collectionId: string | null;
  year: number | null;
  releaseDate: string | null;
  artworkUrl: string | null; // Apple template with {w}x{h}
  previewUrl: string | null;
  explicit: 'explicit' | 'clean' | 'none';
  url: string; // normalized music.apple.com link
  durationMs: number | null;
  tags: string[]; // version tags: Live, Acoustic, Remaster, Single...
  trackNumber: number | null;
}

export interface PopValue {
  source: PopSource;
  value: number;
  label: string; // "41.2M YouTube views"
  matchTitle: string | null;
  matchUrl: string | null;
  matchId: string | null;
  fetchedAt: string;
  manual: boolean; // the player picked this match by hand
}

export interface EntryPopularity {
  values: PopValue[];
  score: number | null; // 0..100 blend within the player's pool
  headline: PopValue | null;
}

export interface Entry {
  id: string;
  ownerSlot: PlayerSlot;
  region: number; // 0..3
  seed: number; // 1..perRegion
  seedSource: SeedSource;
  song: Song;
  pop: EntryPopularity;
  addedAt: string;
}

export interface PlayerInfo {
  slot: PlayerSlot;
  userId: string | null;
  name: string;
  half: Half | null;
  joined: boolean;
  lockedAt: string | null;
  picksFinalAt: string | null;
  notify: boolean; // has push notifications turned on somewhere
}

export interface RegionInfo {
  index: number;
  name: string;
  half: Half;
  ownerSlot: PlayerSlot | null;
  filled: number; // count, even when hidden by Blind Draft
}

export interface Pick {
  round: number;
  slot: number;
  winnerId: string;
  pickerSlot: PlayerSlot;
  hotTake: string | null;
  at: string;
}

export interface Reaction {
  round: number;
  slot: number;
  userSlot: PlayerSlot;
  emoji: string | null;
  robbed: boolean;
  at: string;
}

export interface DebatePost {
  id: string;
  author: string; // display name
  authorSlot: PlayerSlot | 'judge';
  body: string;
  at: string;
}

export interface DuplicateIssue {
  id: string;
  keepEntryId: string | null; // null until resolved by coin flip
  entryIds: [string, string];
  loserSlot: PlayerSlot | null;
  coin: 'heads' | 'tails' | null;
  status: 'pending-flip' | 'pending-replacement' | 'resolved';
  title: string;
}

export interface ActivityItem {
  id: number;
  who: string;
  action: string;
  detail: string;
  at: string;
}

export interface Viewer {
  userId: string | null;
  name: string | null;
  slot: PlayerSlot | null;
  isOwner: boolean; // owner of the app (admin)
  role: 'player' | 'spectator' | 'judge';
}

export interface BracketState {
  id: string;
  title: string;
  topic: string;
  size: BracketSize;
  phase: Phase;
  version: number;
  createdAt: string;
  archivedAt: string | null;
  rules: Rules;
  players: PlayerInfo[];
  regions: RegionInfo[];
  entries: Entry[];
  picks: Pick[];
  picksHidden: boolean; // sealed mode: some picks are hidden from this viewer
  reactions: Reaction[];
  posts: DebatePost[];
  duplicates: DuplicateIssue[];
  coin: { result: 'heads' | 'tails'; leftSlot: PlayerSlot; at: string } | null;
  champion: { entryId: string; method: string; at: string; note: string | null } | null;
  judgeVote: { entryId: string; name: string; at: string } | null;
  viewer: Viewer;
  links: { invite: string | null; spectate: string | null; judge: string | null };
  activity: ActivityItem[];
}

export interface SearchResult extends Song {
  recovered?: boolean; // explicit version found through the artist catalog
}
