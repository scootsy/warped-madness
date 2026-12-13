import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Minus, Plus, Maximize2, Flame, MessageSquareQuote } from 'lucide-react';
import { motion } from 'motion/react';
import { Art, Seed, UpsetStamp } from './ui';
import { BOX_H, BOX_W, LINE_GAP, LINE_H, layoutBracket } from '../lib/layout';
import { slotClass, type View } from '../lib/view';
import { halfFinalRound, regionRounds, roundName, type Game } from '../../shared/bracket';
import type { Entry } from '../../shared/types';

// ---------- One matchup, as a compact card ----------
export function MatchupCard({ v, g, onOpen, highlight }: { v: View; g: Game; onOpen?: (g: Game) => void; highlight?: boolean }) {
  const ea = g.a ? v.byId.get(g.a) : undefined;
  const eb = g.b ? v.byId.get(g.b) : undefined;
  const pick = v.s.picks.find((p) => p.round === g.round && p.slot === g.slot);
  const reactions = v.s.reactions.filter((r) => r.round === g.round && r.slot === g.slot);
  const upset = v.isUpset(g);
  const label = `${roundName(v.s.size, g.round)}: ${ea?.song.title ?? 'TBD'} versus ${eb?.song.title ?? 'TBD'}${g.winner ? `, winner ${v.byId.get(g.winner)?.song.title}` : ''}`;
  return (
    <motion.button layout="position" type="button" className={`matchup ${highlight ? 'mine-to-pick' : ''}`} onClick={() => onOpen?.(g)} aria-label={label}>
      <Line v={v} e={ea} g={g} />
      <Line v={v} e={eb} g={g} />
      <span className="corner">
        {upset && <UpsetStamp small />}
        {pick?.hotTake && <MessageSquareQuote size={16} color="var(--acid)" aria-label="Has a hot take" />}
        {reactions.map((r) => (
          <span key={r.userSlot} title={r.robbed ? 'Robbed!' : undefined}>
            {r.robbed ? <span className="stamp robbed sm">robbed</span> : r.emoji}
          </span>
        ))}
      </span>
    </motion.button>
  );
}

function Line({ v, e, g }: { v: View; e: Entry | undefined; g: Game }) {
  if (!e)
    return (
      <div className="line tbd">
        <span className="seed" style={{ opacity: 0.3 }}>
          ?
        </span>
        {g.round === 1 ? 'Empty seat' : 'Winner of the game before'}
      </div>
    );
  const state = g.winner ? (g.winner === e.id ? 'won' : 'lost') : '';
  return (
    <div className={`line ${state}`}>
      <Seed n={e.seed} slot={e.ownerSlot} />
      <Art song={e.song} size={32} radius={6} />
      <div className="grow" style={{ paddingRight: 70 }}>
        <div className="t trunc">{e.song.title}</div>
        <div className="s trunc">
          {e.song.artist}
          {v.cinderellaIds.has(e.id) && <span style={{ color: 'var(--gold)' }}> · Cinderella</span>}
        </div>
      </div>
    </div>
  );
}

// ---------- Region view: swipe between regions, rounds stacked ----------
export function RegionView({ v, onOpen, focusHalf }: { v: View; onOpen: (g: Game) => void; focusHalf?: 'left' | 'right' | null }) {
  const pager = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const panes = [...v.s.regions.map((r) => ({ key: `r${r.index}`, label: r.name, region: r.index as number | null })), { key: 'final', label: 'Final Four', region: null }];
  const rr = regionRounds(v.s.size);
  const pickHalf = v.pickHalf;

  useEffect(() => {
    if (!focusHalf || !pager.current) return;
    const idx = focusHalf === 'left' ? 0 : 2;
    pager.current.scrollTo({ left: idx * (pager.current.clientWidth + 16), behavior: 'auto' });
  }, [focusHalf]);

  const go = (i: number) => {
    const el = pager.current;
    if (el) el.scrollTo({ left: i * (el.clientWidth + 16), behavior: 'smooth' });
  };
  return (
    <div>
      <div className="chips-scroll" role="tablist" aria-label="Regions">
        {panes.map((p, i) => {
          const owner = p.region !== null ? v.s.regions[p.region].ownerSlot : null;
          return (
            <button key={p.key} role="tab" aria-selected={page === i} className={`chip ${page === i ? 'active' : slotClass(owner)}`} onClick={() => go(i)}>
              {p.label}
            </button>
          );
        })}
      </div>
      <div
        className="region-pager"
        ref={pager}
        onScroll={(e) => {
          const el = e.currentTarget;
          setPage(Math.round(el.scrollLeft / (el.clientWidth + 16)));
        }}
      >
        {panes.map((p) => (
          <div className="region-pane" key={p.key}>
            {p.region !== null ? (
              Array.from({ length: rr }, (_, i) => i + 1).map((r) => {
                const games = v.games[r - 1].filter((g) => g.region === p.region);
                return (
                  <section key={r}>
                    <div className="round-title">
                      {roundName(v.s.size, r)}
                      <span className="small muted" style={{ fontFamily: 'var(--body)', textTransform: 'none' }}>
                        {games.filter((g) => g.winner).length}/{games.length}
                      </span>
                    </div>
                    <div className="list">
                      {games.map((g) => (
                        <MatchupCard key={g.key} v={v} g={g} onOpen={onOpen} highlight={v.s.phase === 'picks' && g.half === pickHalf && !g.winner && !!g.a && !!g.b} />
                      ))}
                    </div>
                  </section>
                );
              })
            ) : (
              <>
                <div className="round-title">Final Four</div>
                <div className="list">
                  {v.games[halfFinalRound(v.s.size) - 1].map((g) => (
                    <MatchupCard key={g.key} v={v} g={g} onOpen={onOpen} />
                  ))}
                </div>
                <div className="round-title">Championship</div>
                <MatchupCard v={v} g={v.finalGame} onOpen={onOpen} />
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Full bracket with pan and pinch zoom ----------
export function FullBracket({ v, onOpen, tv }: { v: View; onOpen?: (g: Game) => void; tv?: boolean }) {
  const layout = useMemo(() => layoutBracket(v.s.size, v.s.regions.map((r) => r.name)), [v.s.size, v.s.regions]);
  const wrap = useRef<HTMLDivElement>(null);
  const [t, setT] = useState({ x: 0, y: 0, k: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; k: number; cx: number; cy: number; x: number; y: number } | null>(null);
  const moved = useRef(false);

  const fit = () => {
    const el = wrap.current;
    if (!el) return;
    const k = Math.min(el.clientWidth / layout.width, el.clientHeight / layout.height);
    setT({ k, x: (el.clientWidth - layout.width * k) / 2, y: (el.clientHeight - layout.height * k) / 2 });
  };
  // On a phone the whole bracket at once is too small to read: start zoomed in on the left
  // edge instead (the fit button shows everything).
  const start = () => {
    const el = wrap.current;
    if (!el) return;
    const k = Math.min(el.clientWidth / layout.width, el.clientHeight / layout.height);
    if (tv || el.clientWidth >= 700 || k >= 0.5) return fit();
    const kk = Math.min(0.75, el.clientHeight / layout.height);
    setT({ k: kk, x: 8, y: (el.clientHeight - layout.height * kk) / 2 });
  };
  useEffect(() => {
    start();
    const ro = new ResizeObserver(start);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const zoomAt = (factor: number, cx: number, cy: number) =>
    setT((cur) => {
      const k = Math.max(0.15, Math.min(3, cur.k * factor));
      const f = k / cur.k;
      return { k, x: cx - (cx - cur.x) * f, y: cy - (cy - cur.y) * f };
    });

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (pointers.current.size === 2) {
      const [p1, p2] = [...pointers.current.values()];
      const rect = wrap.current!.getBoundingClientRect();
      gesture.current = { dist: Math.hypot(p1.x - p2.x, p1.y - p2.y), k: t.k, cx: (p1.x + p2.x) / 2 - rect.left, cy: (p1.y + p2.y) / 2 - rect.top, x: t.x, y: t.y };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (pointers.current.size === 2 && gesture.current) {
      const [p1, p2] = [...pointers.current.values()];
      const g = gesture.current;
      const k = Math.max(0.15, Math.min(3, (g.k * Math.hypot(p1.x - p2.x, p1.y - p2.y)) / g.dist));
      const f = k / g.k;
      setT({ k, x: g.cx - (g.cx - g.x) * f, y: g.cy - (g.cy - g.y) * f });
      moved.current = true;
    } else if (pointers.current.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved.current = true;
      setT((s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) gesture.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    const rect = wrap.current!.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left, e.clientY - rect.top);
  };

  const byKey = new Map(v.games.flat().map((g) => [g.key, g]));
  const ownerColor = (r: number) => (v.s.regions[r]?.ownerSlot === 'A' ? 'var(--a)' : v.s.regions[r]?.ownerSlot === 'B' ? 'var(--b)' : 'var(--muted)');

  return (
    <div
      className={`zoom-wrap ${tv ? 'tv' : ''}`}
      ref={wrap}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      aria-label="Full bracket. Drag to move, pinch to zoom."
    >
      <div className="zoom-stage" style={{ width: layout.width, height: layout.height, transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})` }}>
        <svg className="fb-svg" width={layout.width} height={layout.height} aria-hidden="true">
          {layout.connectors.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="var(--line-2)" strokeWidth={1.5} />
          ))}
        </svg>
        {layout.labels.map((l, i) => (
          <div
            key={i}
            className="fb-label"
            style={{
              left: l.align === 'right' ? undefined : l.align === 'center' ? l.x - 100 : l.x,
              right: l.align === 'right' ? layout.width - l.x : undefined,
              width: l.align === 'center' ? 200 : undefined,
              textAlign: l.align,
              top: l.y - 16,
              color: l.region !== undefined ? ownerColor(l.region) : 'var(--gold)',
            }}
          >
            {l.text}
          </div>
        ))}
        {layout.boxes.map((b) => {
          const g = byKey.get(`${b.round}-${b.slot}`)!;
          return (
            <div
              key={`${b.round}-${b.slot}`}
              className="fb-game"
              style={{ left: b.x, top: b.y, width: BOX_W, height: BOX_H, gap: LINE_GAP }}
              onClick={() => {
                if (!moved.current) onOpen?.(g);
              }}
            >
              {[g.a, g.b].map((id, i) => {
                const e = id ? v.byId.get(id) : undefined;
                const champ = v.s.champion?.entryId === id && b.side === 'center';
                const cls = `fb-line ${g.winner ? (g.winner === id ? 'won' : 'lost') : ''} ${e ? `${slotClass(e.ownerSlot)}-own` : ''} ${champ ? 'champ' : ''}`;
                return (
                  <div key={i} className={cls} style={{ height: LINE_H } as CSSProperties}>
                    <span className="sd">{e?.seed ?? ''}</span>
                    {e && <Art song={e.song} size={20} radius={3} />}
                    <span className="trunc grow">{e ? e.song.title : ''}</span>
                    {g.winner === id && v.isUpset(g) && <Flame size={12} color="var(--acid)" />}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {!tv && (
        <div className="zoom-controls">
          <button className="icon-btn sm" onClick={() => zoomAt(1 / 1.3, wrap.current!.clientWidth / 2, wrap.current!.clientHeight / 2)} aria-label="Zoom out">
            <Minus size={16} />
          </button>
          <button className="icon-btn sm" onClick={() => zoomAt(1.3, wrap.current!.clientWidth / 2, wrap.current!.clientHeight / 2)} aria-label="Zoom in">
            <Plus size={16} />
          </button>
          <button className="icon-btn sm" onClick={fit} aria-label="Fit whole bracket">
            <Maximize2 size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
