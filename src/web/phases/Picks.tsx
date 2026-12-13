import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Headphones, CheckCircle2, Flag } from 'lucide-react';
import { AppleLink, PopLabel, PreviewButton, Seed, SongTags, UpsetStamp } from '../components/ui';
import { MatchupCard } from '../components/Bracket';
import { MatchupSheet } from '../components/MatchupSheet';
import { api, artSrc } from '../lib/api';
import { useAudio } from '../lib/audio';
import { useAction } from '../lib/toast';
import { slotColor, type View } from '../lib/view';
import { currentPickRound, halfFinalRound, pickableGames, roundName, type Game } from '../../shared/bracket';
import type { Entry } from '../../shared/types';

function PickCard({ e, state, onPick, upset, disabled }: { e: Entry; state: 'winner' | 'loser' | null; onPick: () => void; upset: boolean; disabled: boolean }) {
  const bg = artSrc(e.song.artworkUrl, 300);
  return (
    <motion.div
      layout
      className={`big-card ${state ?? ''}`}
      style={{ '--slot': slotColor(e.ownerSlot) } as CSSProperties}
      animate={state === 'winner' ? { scale: [1, 1.03, 1] } : { scale: 1 }}
      transition={{ duration: 0.35 }}
    >
      {bg && <div className="bg" style={{ backgroundImage: `url(${bg})` }} />}
      <button
        type="button"
        className="inner"
        style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: disabled ? 'default' : 'pointer', padding: 14 }}
        onClick={onPick}
        disabled={disabled}
        aria-pressed={state === 'winner'}
        aria-label={`Advance ${e.song.title} by ${e.song.artist}, seed ${e.seed}`}
      >
        <div className="art" style={{ width: 88, height: 88, borderRadius: 12 }}>
          {bg && <img src={bg} alt="" width={88} height={88} />}
        </div>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6 }}>
            <Seed n={e.seed} slot={e.ownerSlot} lg />
            <SongTags song={e.song} limit={2} />
          </div>
          <div className="t" style={{ marginTop: 8 }}>
            {e.song.title}
          </div>
          <div className="small muted trunc" style={{ marginTop: 3 }}>
            {e.song.artist} · {e.song.year ?? ''}
          </div>
          <div style={{ marginTop: 4 }}>
            <PopLabel pop={e.pop} />
          </div>
        </div>
      </button>
      <div className="row" style={{ position: 'absolute', right: 12, top: 12, gap: 6 }}>
        <PreviewButton song={e.song} size="sm" />
        <AppleLink song={e.song} label={false} />
      </div>
      <AnimatePresence>
        {state === 'winner' && upset && (
          <motion.div style={{ position: 'absolute', right: 14, bottom: 14 }} initial={{ scale: 2.4, opacity: 0, rotate: -20 }} animate={{ scale: 1, opacity: 1, rotate: -8 }} transition={{ type: 'spring', damping: 12 }}>
            <UpsetStamp />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export function Picks({ v }: { v: View }) {
  const s = v.s;
  const audio = useAudio();
  const { run, busy } = useAction();
  const [open, setOpen] = useState<Game | null>(null);
  const half = v.pickHalf;
  const owner = half ? v.halfOwner(half) : undefined;
  const all = useMemo(() => (half ? pickableGames(s.size, v.games, half) : []), [half, s.size, v.games]);
  const round = half ? currentPickRound(s.size, v.games, half) : null;
  const viewRound = round ?? halfFinalRound(s.size);
  const roundGames = all.filter((g) => g.round === viewRound);
  const [idx, setIdx] = useState(0);
  const [take, setTake] = useState('');
  const g = roundGames[Math.min(idx, roundGames.length - 1)];
  const pick = g ? s.picks.find((p) => p.round === g.round && p.slot === g.slot) : undefined;

  // Jump to the first open matchup when the round changes.
  useEffect(() => {
    const first = roundGames.findIndex((x) => !x.winner);
    setIdx(first >= 0 ? first : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewRound]);
  useEffect(() => {
    setTake(pick?.hotTake ?? '');
  }, [g?.key, pick?.hotTake]);

  if (!v.me || !half) return <div className="empty-state">The players are making their picks.</div>;
  const finalized = !!v.me.picksFinalAt;
  const done = all.filter((x) => x.winner).length;
  const ea = g?.a ? v.byId.get(g.a) : undefined;
  const eb = g?.b ? v.byId.get(g.b) : undefined;

  const choose = (e: Entry) => {
    if (!g || finalized) return;
    void run(async () => {
      await api.post(`/api/brackets/${s.id}/picks`, { round: g.round, slot: g.slot, winnerId: e.id });
    });
  };
  const nextOpen = () => {
    const after = roundGames.findIndex((x, i) => i > idx && !x.winner);
    if (after >= 0) setIdx(after);
    else if (idx < roundGames.length - 1) setIdx(idx + 1);
  };

  const myHalfGames = v.myHalf ? pickableGames(s.size, v.games, v.myHalf).filter((x) => x.winner) : [];
  const recentOnMine = [...s.picks]
    .filter((p) => myHalfGames.some((x) => x.round === p.round && x.slot === p.slot))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6)
    .map((p) => v.games[p.round - 1][p.slot]);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between">
        <div>
          <div className="kicker" style={{ color: slotColor(owner?.slot) }}>Picking {owner?.name}’s half</div>
          <h2 className="display" style={{ fontSize: 30 }}>
            {round ? roundName(s.size, round) : 'All picked'}
          </h2>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="display" style={{ fontSize: 26 }}>
            {done}/{all.length}
          </div>
          <div className="tiny muted">matchups</div>
        </div>
      </div>
      <div className="progress-bar" style={{ '--slot': slotColor(v.me.slot) } as CSSProperties}>
        <i style={{ width: `${(100 * done) / Math.max(1, all.length)}%` }} />
      </div>

      {finalized ? (
        <div className="panel center stack">
          <CheckCircle2 size={26} style={{ margin: '0 auto', color: 'var(--ok)' }} />
          <h3 className="display">Picks finalized</h3>
          <p className="small muted">{v.them?.picksFinalAt ? 'Both done.' : `Waiting on ${v.them?.name} to finish your half.`}</p>
        </div>
      ) : round === null ? (
        <div className="panel center stack">
          <Flag size={24} style={{ margin: '0 auto' }} />
          <h3 className="display">Every matchup picked</h3>
          <p className="small muted">Look it over on the Bracket tab. Once you finalize, your picks are locked in.</p>
          <button
            className="btn hot lg block"
            disabled={busy}
            onClick={() => {
              if (confirm('Finalize your picks? You won’t be able to change them.')) void run(() => api.post(`/api/brackets/${s.id}/finalize`), 'Picks finalized');
            }}
          >
            Finalize my picks
          </button>
        </div>
      ) : (
        g &&
        ea &&
        eb && (
          <>
            <div className="row between">
              <button className="icon-btn" disabled={idx === 0} onClick={() => setIdx(idx - 1)} aria-label="Previous matchup">
                <ChevronLeft size={18} />
              </button>
              <div className="center">
                <div className="small muted">
                  {g.region !== null ? s.regions[g.region].name : 'Final Four'} · Matchup {idx + 1} of {roundGames.length}
                </div>
                <div className="row" style={{ justifyContent: 'center', gap: 4, marginTop: 6 }}>
                  {roundGames.map((x, i) => (
                    <button
                      key={x.key}
                      onClick={() => setIdx(i)}
                      aria-label={`Matchup ${i + 1}${x.winner ? ', picked' : ''}`}
                      style={{ width: i === idx ? 18 : 8, height: 8, borderRadius: 4, border: 'none', padding: 0, cursor: 'pointer', background: x.winner ? 'var(--text)' : 'var(--surface-3)', transition: 'width .2s' }}
                    />
                  ))}
                </div>
              </div>
              <button className="icon-btn" disabled={idx >= roundGames.length - 1} onClick={() => setIdx(idx + 1)} aria-label="Next matchup">
                <ChevronRight size={18} />
              </button>
            </div>

            <PickCard e={ea} state={g.winner ? (g.winner === ea.id ? 'winner' : 'loser') : null} onPick={() => choose(ea)} upset={v.isUpset(g)} disabled={busy} />
            <div className="row" style={{ justifyContent: 'center', gap: 12 }}>
              <span className="display" style={{ fontSize: 22, color: 'var(--faint)' }}>
                VS
              </span>
              <button className="btn sm" onClick={() => audio.startListenOff(ea.song, eb.song)} disabled={!ea.song.previewUrl && !eb.song.previewUrl}>
                <Headphones size={15} /> Listen-off
              </button>
            </div>
            <PickCard e={eb} state={g.winner ? (g.winner === eb.id ? 'winner' : 'loser') : null} onPick={() => choose(eb)} upset={v.isUpset(g)} disabled={busy} />
            <p className="small faint center">Tap a song to send it through. You can change picks until you finalize.</p>

            {g.winner && (
              <form
                className="stack tight"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    if ((take || null) !== (pick?.hotTake ?? null)) await api.post(`/api/brackets/${s.id}/picks/hot-take`, { round: g.round, slot: g.slot, hotTake: take || null });
                    nextOpen();
                  });
                }}
              >
                <input className="input marker" style={{ color: 'var(--acid)' }} placeholder="Hot take? (optional, one line)" value={take} maxLength={140} onChange={(e) => setTake(e.target.value)} aria-label="Hot take" />
                <button className="btn primary block" disabled={busy}>
                  {take && take !== (pick?.hotTake ?? '') ? 'Save take & next' : 'Next matchup'}
                </button>
              </form>
            )}
          </>
        )
      )}

      {s.rules.pickVisibility === 'live' && recentOnMine.length > 0 && (
        <section>
          <h3 className="display" style={{ marginBottom: 8 }}>
            {v.them?.name}’s latest calls on your songs
          </h3>
          <div className="list">
            {recentOnMine.map((x) => (
              <MatchupCard key={x.key} v={v} g={x} onOpen={setOpen} />
            ))}
          </div>
          <p className="small faint" style={{ marginTop: 6 }}>Tap one to react or cry robbery.</p>
        </section>
      )}
      {s.rules.pickVisibility === 'sealed' && (
        <p className="small faint center">Sealed picks: you’ll see {v.them?.name}’s calls when you’re both done.</p>
      )}
      <MatchupSheet v={v} game={open} onClose={() => setOpen(null)} />
    </div>
  );
}
