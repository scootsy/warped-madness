import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Swords, Play as PlayIcon, SkipForward } from 'lucide-react';
import { Art, SongRow } from '../components/ui';
import { SearchSheet, type SearchMode } from '../components/SearchSheet';
import { Coin } from './Lobby';
import { api, reducedMotion } from '../lib/api';
import { useAction } from '../lib/toast';
import { slotColor, type View } from '../lib/view';

/** Region-by-region reveal of the full bracket. Plays once per device; can be replayed. */
export function RevealShow({ v, onDone }: { v: View; onDone: () => void }) {
  const [region, setRegion] = useState(0);
  const [shown, setShown] = useState(0);
  const r = v.s.regions[region];
  const entries = v.s.entries.filter((e) => e.region === region).sort((a, b) => a.seed - b.seed);
  const owner = v.player(r.ownerSlot);

  useEffect(() => {
    if (reducedMotion()) {
      setShown(entries.length);
      return;
    }
    setShown(0);
    const timer = setInterval(() => setShown((n) => (n >= entries.length ? n : n + 1)), 140);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region]);

  const next = () => (region < 3 ? setRegion(region + 1) : onDone());
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between">
        <div>
          <div className="kicker" style={{ color: slotColor(r.ownerSlot) }}>
            Region {region + 1} of 4 · {owner?.name}’s half
          </div>
          <motion.h1 key={region} className="display" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} style={{ fontSize: 40 }}>
            {r.name}
          </motion.h1>
        </div>
        <button className="btn sm ghost" onClick={onDone}>
          <SkipForward size={14} /> Skip
        </button>
      </div>
      <div className="list">
        <AnimatePresence>
          {entries.slice(0, shown).map((e) => (
            <motion.div key={e.id} initial={{ opacity: 0, rotateX: -80, y: 10 }} animate={{ opacity: 1, rotateX: 0, y: 0 }} transition={{ type: 'spring', damping: 20, stiffness: 260 }}>
              <SongRow song={e.song} seed={e.seed} slot={e.ownerSlot} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <button className="btn primary lg block" onClick={next} disabled={shown < entries.length}>
        {region < 3 ? `Next: ${v.s.regions[region + 1].name}` : 'See the whole bracket'}
      </button>
    </div>
  );
}

export function Reveal({ v }: { v: View }) {
  const s = v.s;
  const { run, busy } = useAction();
  const key = `reveal:${s.id}:${s.players.map((p) => p.lockedAt).join()}`;
  const [showing, setShowing] = useState(() => !localStorage.getItem(key));
  const [replace, setReplace] = useState<SearchMode | null>(null);
  const open = s.duplicates.filter((d) => d.status !== 'resolved');

  if (showing)
    return (
      <RevealShow
        v={v}
        onDone={() => {
          localStorage.setItem(key, '1');
          setShowing(false);
        }}
      />
    );

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="panel center stack">
        <div className="kicker" style={{ color: 'var(--acid)' }}>Both halves locked</div>
        <h2 className="display">The bracket is set</h2>
        <p className="small muted">{s.entries.length} songs across four regions. Check it out on the Bracket tab.</p>
        <button className="btn sm ghost" onClick={() => setShowing(true)} style={{ alignSelf: 'center' }}>
          <PlayIcon size={14} /> Replay the reveal
        </button>
      </div>

      {s.duplicates.length > 0 && (
        <div className="stack">
          <h2 className="display">Duplicates</h2>
          <p className="small muted">{s.rules.dupRule === 'first' ? 'You both picked the same song. The first one entered keeps it; the other player picks a replacement.' : 'You both picked the same song. Flip for it — the loser picks a replacement.'}</p>
          {s.duplicates.map((d) => {
            const [a, b] = d.entryIds.map((id) => v.byId.get(id));
            const loser = d.keepEntryId ? (d.keepEntryId === a?.id ? b : a) : null;
            const iLost = loser && loser.ownerSlot === v.me?.slot;
            return (
              <div key={d.id} className="panel stack">
                <div className="row">
                  <Swords size={18} />
                  <strong className="grow trunc">{d.title}</strong>
                  <span className={`chip ${d.status === 'resolved' ? '' : 'warn'}`}>{d.status === 'resolved' ? 'Settled' : d.status === 'pending-flip' ? 'Needs a flip' : 'Needs a replacement'}</span>
                </div>
                <div className="grid-2">
                  {[a, b].map(
                    (e) =>
                      e && (
                        <div key={e.id} className="row" style={{ gap: 8, opacity: d.keepEntryId && d.keepEntryId !== e.id ? 0.45 : 1 }}>
                          <Art song={e.song} size={44} />
                          <div className="grow">
                            <div className="small trunc" style={{ fontWeight: 700 }}>
                              {e.song.title}
                            </div>
                            <div className="tiny muted trunc">
                              <span style={{ color: slotColor(e.ownerSlot) }}>{v.player(e.ownerSlot)?.name}</span> · #{e.seed} seed
                            </div>
                          </div>
                        </div>
                      ),
                  )}
                </div>
                {d.coin && <Coin result={d.coin} flipKey={`dup:${d.id}`} />}
                {d.status === 'pending-flip' && (
                  <button className="btn acid block" disabled={busy || !v.me} onClick={() => run(() => api.post(`/api/brackets/${s.id}/duplicates/${d.id}/flip`))}>
                    Flip for it (heads: left half keeps it)
                  </button>
                )}
                {d.status === 'pending-replacement' && loser && (
                  <>
                    <div className="small muted">
                      {v.player(loser.ownerSlot)?.name} needs a new song for seed {loser.seed} in {s.regions[loser.region].name}.
                    </div>
                    {iLost && (
                      <button className="btn hot block" onClick={() => setReplace({ kind: 'replace', entryId: loser.id, title: loser.song.title })}>
                        Pick a replacement
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button className="btn primary lg block" disabled={busy || open.length > 0 || !v.me} onClick={() => run(() => api.post(`/api/brackets/${s.id}/start-picks`))}>
        {open.length ? 'Settle duplicates first' : 'Start the picks'}
      </button>
      <SearchSheet v={v} mode={replace} onClose={() => setReplace(null)} />
    </div>
  );
}
