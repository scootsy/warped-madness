import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { Art, Loading } from '../components/ui';
import { FullBracket } from '../components/Bracket';
import { ChampionHero } from '../phases/Wrapup';
import { useBracket } from '../lib/useBracket';
import { slotColor, statusText, useView } from '../lib/view';

/** Big-screen presentation for watching the reveal and the final together on a TV. */
export function Broadcast({ guest }: { guest?: 'watch' }) {
  const { id, token } = useParams();
  const base = guest ? `/api/watch/${token}` : `/api/brackets/${id}`;
  const { state } = useBracket(base, `${base}/events`);
  const v = useView(state);
  const [ticker, setTicker] = useState<string | null>(null);
  const latest = state?.activity[0];

  // Flash each new event across the bottom of the screen.
  useEffect(() => {
    if (!latest) return;
    setTicker(`${latest.who} ${latest.action}${latest.detail ? ` — ${latest.detail}` : ''}`);
    const t = setTimeout(() => setTicker(null), 7000);
    return () => clearTimeout(t);
  }, [latest?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);

  if (!v) return <Loading />;
  const s = v.s;
  const a = v.finalGame.a ? v.byId.get(v.finalGame.a) : undefined;
  const b = v.finalGame.b ? v.byId.get(v.finalGame.b) : undefined;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--bg)', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', top: 18, left: 28, right: 28, zIndex: 3, display: 'flex', alignItems: 'baseline', gap: 20 }}>
        <h1 className="display" style={{ fontSize: 46 }}>
          {s.title}
        </h1>
        <span className="display" style={{ fontSize: 26 }}>
          <span style={{ color: 'var(--a)' }}>{v.player('A')?.name}</span> <span className="faint">vs</span> <span style={{ color: 'var(--b)' }}>{v.player('B')?.name}</span>
        </span>
        <span className="grow" />
        <span className="muted" style={{ fontSize: 18 }}>
          {statusText(v)}
        </span>
        <Link to={guest ? `/watch/${token}` : `/b/${s.id}`} className="icon-btn" aria-label="Leave broadcast mode">
          <X size={18} />
        </Link>
      </div>

      {s.phase === 'complete' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', height: '100%', paddingTop: 90 }}>
          <div style={{ display: 'grid', placeItems: 'center' }}>
            <ChampionHero v={v} />
          </div>
          <FullBracket v={v} tv />
        </div>
      ) : s.phase === 'championship' && a && b ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', height: '100%', padding: '90px 60px 60px', gap: 40 }}>
          {[a.region < 2 ? a : b, a.region < 2 ? b : a].map((e, i) => (
            <motion.div key={e.id} initial={{ opacity: 0, x: i ? 60 : -60 }} animate={{ opacity: 1, x: 0 }} className="center stack" style={{ alignItems: 'center', order: i ? 3 : 1 }}>
              <div style={{ border: `4px solid ${slotColor(e.ownerSlot)}`, borderRadius: 20, overflow: 'hidden' }}>
                <Art song={e.song} size={380} radius={0} />
              </div>
              <div className="display" style={{ fontSize: 48 }}>
                {e.song.title}
              </div>
              <div className="muted" style={{ fontSize: 22 }}>
                {e.song.artist} · #{e.seed} seed · {v.player(e.ownerSlot)?.name}’s song
              </div>
            </motion.div>
          ))}
          <div className="display" style={{ fontSize: 90, color: 'var(--gold)', order: 2 }}>
            VS
          </div>
        </div>
      ) : (
        <div style={{ position: 'absolute', inset: '80px 0 0 0' }}>
          <FullBracket v={v} tv />
        </div>
      )}

      <AnimatePresence>
        {ticker && (
          <motion.div
            key={ticker}
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            style={{ position: 'absolute', left: 28, bottom: 24, zIndex: 4, background: 'var(--text)', color: '#0b0b0f', padding: '14px 22px', borderRadius: 14, fontSize: 22, fontWeight: 700, maxWidth: '70vw' }}
          >
            {ticker}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
