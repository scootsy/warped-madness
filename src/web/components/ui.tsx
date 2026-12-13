import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Pause, Play, X, Music2 } from 'lucide-react';
import { artSrc, directArt } from '../lib/api';
import { useAudio } from '../lib/audio';
import { useArtColor } from '../lib/color';
import { PHASES, slotClass, stepIndex, type View } from '../lib/view';
import type { Entry, PlayerInfo, PopValue, Song } from '../../shared/types';

export function Art({ song, size = 56, direct = false, radius, className = '' }: { song: Pick<Song, 'artworkUrl' | 'title'> | null; size?: number; direct?: boolean; radius?: number; className?: string }) {
  const px = Math.min(600, Math.max(100, Math.ceil((size * 2) / 100) * 100));
  const src = song?.artworkUrl ? (direct ? directArt(song.artworkUrl, px) : artSrc(song.artworkUrl, px)) : null;
  return (
    <div className={`art ${src ? '' : 'placeholder'} ${className}`} style={{ width: size, height: size, borderRadius: radius }}>
      {src ? <img src={src} alt="" loading="lazy" width={size} height={size} /> : <Music2 size={size / 2.5} />}
    </div>
  );
}

export function Seed({ n, slot, lg }: { n: number; slot?: 'A' | 'B' | null; lg?: boolean }) {
  return (
    <span className={`seed ${slotClass(slot)} ${lg ? 'lg' : ''}`} aria-label={`Seed ${n}`}>
      {n}
    </span>
  );
}

export function SongTags({ song, limit = 3 }: { song: Song; limit?: number }) {
  return (
    <>
      {song.explicit === 'explicit' && (
        <span className="tag e" title="Explicit" aria-label="Explicit">
          E
        </span>
      )}
      {song.tags
        .filter((t) => t !== 'Clean')
        .slice(0, limit)
        .map((t) => (
          <span className="tag" key={t}>
            {t}
          </span>
        ))}
      {song.explicit === 'clean' && <span className="tag clean">Clean</span>}
    </>
  );
}

export function PreviewButton({ song, size = 'md' }: { song: Song; size?: 'sm' | 'md' }) {
  const audio = useAudio();
  const active = audio.current?.appleId === song.appleId && audio.playing;
  if (!song.previewUrl)
    return (
      <span className={`icon-btn ${size === 'sm' ? 'sm' : ''}`} style={{ opacity: 0.35 }} title="No preview available" aria-label="No preview">
        <Play size={16} />
      </span>
    );
  return (
    <button
      type="button"
      className={`icon-btn ${size === 'sm' ? 'sm' : ''} ${active ? 'playing' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        audio.toggle(song);
      }}
      aria-label={active ? `Pause preview of ${song.title}` : `Play preview of ${song.title}`}
    >
      {active ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
    </button>
  );
}

export function AppleLink({ song, label = true }: { song: Song; label?: boolean }) {
  return (
    <a className={`am-link ${label ? '' : 'icon-only'}`} href={song.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label={`Open ${song.title} in Apple Music`}>
      <AppleMusicGlyph />
      {label && 'Open'}
    </a>
  );
}

export function AppleMusicGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M17.5 3.2v11.4a3.3 3.3 0 1 1-1.7-2.9V7.1L9.3 8.6v8.2a3.3 3.3 0 1 1-1.7-2.9V5.3c0-.6.4-1.1 1-1.2l7.8-1.8c.6-.1 1.1.3 1.1.9z" />
    </svg>
  );
}

export function PopLabel({ pop, onClick }: { pop: Entry['pop']; onClick?: () => void }) {
  const h = pop.headline;
  const text = h ? h.label : 'No number yet';
  return <span className="pop">{onClick ? <button type="button" onClick={(e) => (e.stopPropagation(), onClick())}>{text}</button> : text}</span>;
}

export function popSourceName(v: PopValue['source']) {
  return v === 'lastfm' ? 'Last.fm' : v === 'youtube' ? 'YouTube' : 'Deezer';
}

/** Compact song row with accent color from the album art. */
export function SongRow({
  song,
  seed,
  slot,
  right,
  below,
  onClick,
  className = '',
  direct,
  style,
  leading,
}: {
  song: Song;
  seed?: number;
  slot?: 'A' | 'B' | null;
  right?: ReactNode;
  below?: ReactNode;
  onClick?: () => void;
  className?: string;
  direct?: boolean;
  style?: CSSProperties;
  leading?: ReactNode;
}) {
  const color = useArtColor(direct ? null : artSrc(song.artworkUrl, 100));
  return (
    <div
      className={`song-row ${className}`}
      style={{ ...(color ? ({ '--card-accent': color } as CSSProperties) : {}), ...style }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={`${seed ? `Seed ${seed}, ` : ''}${song.title} by ${song.artist}`}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' ? onClick() : undefined) : undefined}
    >
      <span className="accent-bar" />
      {leading}
      {seed !== undefined && <Seed n={seed} slot={slot} />}
      <Art song={song} size={48} direct={direct} />
      <div className="meta">
        <div className="t trunc">{song.title}</div>
        <div className="s trunc">
          {song.artist}
          {song.album ? ` · ${song.album}` : ''}
          {song.year ? ` · ${song.year}` : ''}
        </div>
        <div className="tags">
          <SongTags song={song} />
          {below}
        </div>
      </div>
      {right}
    </div>
  );
}

export function Sheet({ open, onClose, title, children, full, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; full?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            className={`sheet ${full ? 'full' : ''}`}
            role="dialog"
            aria-modal="true"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 340 }}
          >
            {!full && <div className="grabber" />}
            <div className="sheet-head">
              <div className="grow">{typeof title === 'string' ? <h2 className="display" style={{ fontSize: 24 }}>{title}</h2> : title}</div>
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="sheet-body">{children}</div>
            {footer && <div style={{ padding: '10px 16px 14px', borderTop: '1px solid var(--line)' }}>{footer}</div>}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function PlayerPass({ p, you, sub, right }: { p: PlayerInfo; you?: boolean; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className={`pass ${slotClass(p.slot)}`}>
      <span className="stripe" />
      <div className="grow">
        <div className="kicker">{you ? 'You' : p.slot === 'A' ? 'Player 1' : 'Player 2'}</div>
        <div className="name trunc">{p.name}</div>
        {sub && <div className="small muted" style={{ marginTop: 3 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

export function PhaseStepper({ v }: { v: View }) {
  const idx = stepIndex(v);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Keep the current step in view without scrolling the page itself.
    const box = ref.current;
    const now = box?.querySelector<HTMLElement>('.step.now');
    if (box && now) box.scrollLeft = Math.max(0, now.offsetLeft - box.offsetLeft - (box.clientWidth - now.offsetWidth) / 2);
  }, [idx]);
  return (
    <div className="stepper" aria-label="Bracket phases" ref={ref}>
      {PHASES.map((p, i) => (
        <span key={p.id} className={`step ${i < idx ? 'done' : i === idx ? 'now' : ''}`} aria-current={i === idx ? 'step' : undefined}>
          {i < idx ? '✓' : i + 1} {p.label}
        </span>
      ))}
    </div>
  );
}

export function MiniPlayer() {
  const audio = useAudio();
  const s = audio.current;
  return (
    <AnimatePresence>
      {s && (
        <motion.div className="mini-player" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}>
          <Art song={s} size={40} />
          <div className="grow">
            <div className="trunc" style={{ fontWeight: 700, fontSize: 14 }}>
              {audio.listenOff ? `Listen-off ${audio.listenOff.step + 1}/2 · ` : ''}
              {s.title}
            </div>
            <div className="trunc small muted">{s.artist}</div>
          </div>
          {audio.playing && (
            <span className="eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          <button className={`icon-btn sm ${audio.playing ? 'playing' : ''}`} onClick={() => audio.toggle(s)} aria-label={audio.playing ? 'Pause' : 'Play'}>
            {audio.playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
          <button className="icon-btn sm plain" onClick={audio.stop} aria-label="Stop preview">
            <X size={16} />
          </button>
          <span className="progress" style={{ width: `${audio.progress * 100}%` }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Loading" />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="empty-state">
      <div style={{ display: 'grid', placeItems: 'center', marginBottom: 12 }}>
        <Spinner />
      </div>
      {label}
    </div>
  );
}

export function UpsetStamp({ small }: { small?: boolean }) {
  return <span className={`stamp ${small ? 'sm' : ''}`}>Upset</span>;
}
