import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Song } from '../../shared/types';

interface AudioCtx {
  current: Song | null;
  playing: boolean;
  progress: number; // 0..1
  listenOff: { a: Song; b: Song; step: 0 | 1 } | null;
  toggle: (song: Song) => void;
  stop: () => void;
  startListenOff: (a: Song, b: Song, seconds?: number) => void;
}

const Ctx = createContext<AudioCtx | null>(null);

/**
 * One preview at a time, always started from a tap (iOS requires it). A single <audio>
 * element is reused so the listen-off can move to the second song without another tap.
 */
export function AudioProvider({ children }: { children: ReactNode }) {
  const el = useRef<HTMLAudioElement | null>(null);
  const [current, setCurrent] = useState<Song | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [listenOff, setListenOff] = useState<AudioCtx['listenOff']>(null);
  const loRef = useRef<{ a: Song; b: Song; step: 0 | 1; seconds: number } | null>(null);

  if (!el.current && typeof Audio !== 'undefined') {
    el.current = new Audio();
    el.current.preload = 'none';
  }

  const playSong = useCallback((song: Song) => {
    const a = el.current;
    if (!a || !song.previewUrl) return;
    if (a.src !== song.previewUrl) a.src = song.previewUrl;
    a.currentTime = 0;
    setCurrent(song);
    setProgress(0);
    void a.play().catch(() => setPlaying(false));
  }, []);

  const stop = useCallback(() => {
    el.current?.pause();
    loRef.current = null;
    setListenOff(null);
    setPlaying(false);
    setCurrent(null);
    setProgress(0);
  }, []);

  const toggle = useCallback(
    (song: Song) => {
      const a = el.current;
      if (!a) return;
      loRef.current = null;
      setListenOff(null);
      if (current?.appleId === song.appleId) {
        if (a.paused) void a.play();
        else a.pause();
        return;
      }
      playSong(song);
    },
    [current, playSong],
  );

  const startListenOff = useCallback(
    (a: Song, b: Song, seconds = 12) => {
      loRef.current = { a, b, step: 0, seconds };
      setListenOff({ a, b, step: 0 });
      playSong(a);
    },
    [playSong],
  );

  useEffect(() => {
    const a = el.current;
    if (!a) return;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const next = () => {
      const lo = loRef.current;
      if (lo && lo.step === 0) {
        lo.step = 1;
        setListenOff({ a: lo.a, b: lo.b, step: 1 });
        playSong(lo.b);
        return true;
      }
      if (lo) {
        loRef.current = null;
        setListenOff(null);
        a.pause();
      }
      return false;
    };
    const onTime = () => {
      const lo = loRef.current;
      const limit = lo ? lo.seconds : a.duration || 30;
      setProgress(Math.min(1, a.currentTime / limit));
      if (lo && a.currentTime >= lo.seconds) next();
    };
    const onEnded = () => {
      if (!next()) {
        setPlaying(false);
        setProgress(1);
      }
    };
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('ended', onEnded);
    return () => {
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('ended', onEnded);
    };
  }, [playSong]);

  return <Ctx.Provider value={{ current, playing, progress, listenOff, toggle, stop, startListenOff }}>{children}</Ctx.Provider>;
}

export function useAudio() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AudioProvider missing');
  return c;
}
