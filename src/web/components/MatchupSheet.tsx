import { useState } from 'react';
import { Headphones } from 'lucide-react';
import { AppleLink, Art, PopLabel, PreviewButton, Seed, Sheet, SongTags, UpsetStamp } from './ui';
import { api } from '../lib/api';
import { useAudio } from '../lib/audio';
import { useAction } from '../lib/toast';
import { slotColor, type View } from '../lib/view';
import { canPickGame, roundName, type Game } from '../../shared/bracket';
import type { Entry } from '../../shared/types';

const EMOJI = ['🔥', '💀', '😤', '🐐', '🤡', '😭'];

export function MatchupSheet({ v, game, onClose }: { v: View; game: Game | null; onClose: () => void }) {
  const g = game ? v.games[game.round - 1][game.slot] : null; // always read the live game
  return (
    <Sheet open={!!g} onClose={onClose} title={g ? roundName(v.s.size, g.round) : ''}>
      {g && <MatchupDetail v={v} g={g} />}
    </Sheet>
  );
}

export function MatchupDetail({ v, g }: { v: View; g: Game }) {
  const audio = useAudio();
  const { run, busy } = useAction();
  const ea = g.a ? v.byId.get(g.a) : undefined;
  const eb = g.b ? v.byId.get(g.b) : undefined;
  const pick = v.s.picks.find((p) => p.round === g.round && p.slot === g.slot);
  const mayPick = v.s.phase === 'picks' && !!v.me && !v.me.picksFinalAt && g.half === v.pickHalf && canPickGame(v.s.size, v.games, g.round, g.slot).ok;
  const mayReact = !!v.me && g.half === v.myHalf && !!pick && v.s.phase !== 'setup' && !v.s.archivedAt;
  const mine = v.s.reactions.find((r) => r.round === g.round && r.slot === g.slot && r.userSlot === v.me?.slot);
  const reactions = v.s.reactions.filter((r) => r.round === g.round && r.slot === g.slot);
  const picker = g.half ? v.pickerOf(g.half) : undefined;
  const [take, setTake] = useState(pick?.hotTake ?? '');

  const choose = (e: Entry) => run(() => api.post(`/api/brackets/${v.s.id}/picks`, { round: g.round, slot: g.slot, winnerId: e.id }));
  const react = (emoji: string | null, robbed: boolean) => run(() => api.post(`/api/brackets/${v.s.id}/reactions`, { round: g.round, slot: g.slot, emoji, robbed }));

  return (
    <div className="stack">
      {[ea, eb].map((e, i) =>
        e ? (
          <div key={e.id} className={`big-card ${g.winner ? (g.winner === e.id ? 'winner' : 'loser') : ''}`} style={{ '--slot': slotColor(e.ownerSlot), cursor: mayPick ? 'pointer' : 'default' } as React.CSSProperties}>
            <div className="inner">
              <Art song={e.song} size={76} radius={10} />
              <div className="grow">
                <div className="row" style={{ gap: 6 }}>
                  <Seed n={e.seed} slot={e.ownerSlot} />
                  <SongTags song={e.song} limit={2} />
                  {g.winner === e.id && v.isUpset(g) && <UpsetStamp small />}
                </div>
                <div className="t" style={{ fontWeight: 750, marginTop: 6 }}>{e.song.title}</div>
                <div className="small muted trunc">{e.song.artist} · {e.song.year ?? ''}</div>
                <PopLabel pop={e.pop} />
              </div>
              <div className="stack tight" style={{ alignItems: 'flex-end' }}>
                <PreviewButton song={e.song} />
                <AppleLink song={e.song} label={false} />
              </div>
            </div>
            {mayPick && (
              <div style={{ padding: '0 14px 14px' }}>
                <button className={`btn block ${g.winner === e.id ? 'primary' : ''}`} disabled={busy} onClick={() => choose(e)}>
                  {g.winner === e.id ? 'Advancing ✓' : 'Advance this one'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div key={i} className="song-row empty">Waiting on an earlier game</div>
        ),
      )}

      {ea && eb && (ea.song.previewUrl || eb.song.previewUrl) && (
        <button className="btn" onClick={() => audio.startListenOff(ea.song, eb.song)}>
          <Headphones size={16} /> Listen-off (12s each)
        </button>
      )}

      {pick && !mayPick && (
        <div className="panel tight">
          <div className="kicker">{picker?.name ?? 'Picker'}’s pick</div>
          {pick.hotTake ? <div className="hot-take" style={{ marginTop: 6 }}>“{pick.hotTake}”</div> : <div className="small faint" style={{ marginTop: 4 }}>No hot take.</div>}
        </div>
      )}

      {mayPick && g.winner && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.post(`/api/brackets/${v.s.id}/picks/hot-take`, { round: g.round, slot: g.slot, hotTake: take || null }), 'Hot take saved');
          }}
        >
          <input className="input" placeholder="Hot take (optional, one line)" value={take} maxLength={140} onChange={(e) => setTake(e.target.value)} />
          <button className="btn" disabled={busy}>
            Save
          </button>
        </form>
      )}

      {reactions.length > 0 && (
        <div className="row wrap">
          {reactions.map((r) => (
            <span key={r.userSlot} className="chip" style={{ borderColor: slotColor(r.userSlot) }}>
              {v.player(r.userSlot)?.name}: {r.emoji ?? ''} {r.robbed && <span className="stamp robbed sm" style={{ marginLeft: 4 }}>robbed</span>}
            </span>
          ))}
        </div>
      )}

      {mayReact && (
        <div className="panel tight stack tight">
          <div className="kicker">React to {picker?.name}’s pick</div>
          <div className="row wrap">
            {EMOJI.map((em) => (
              <button key={em} className={`icon-btn ${mine?.emoji === em ? 'playing' : ''}`} style={{ fontSize: 20 }} onClick={() => react(mine?.emoji === em ? null : em, mine?.robbed ?? false)} aria-label={`React ${em}`}>
                {em}
              </button>
            ))}
            <button className={`btn sm ${mine?.robbed ? 'danger' : ''}`} onClick={() => react(mine?.emoji ?? null, !mine?.robbed)}>
              <span className="marker">{mine?.robbed ? 'Robbed! (undo)' : 'I was robbed'}</span>
            </button>
          </div>
          <span className="small faint">You can protest, but you can’t change it.</span>
        </div>
      )}
    </div>
  );
}
