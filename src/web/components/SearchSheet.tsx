import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Link2, Plus, Check, Lightbulb } from 'lucide-react';
import { Sheet, SongRow, PreviewButton, AppleLink, Spinner } from './ui';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/toast';
import type { View } from '../lib/view';
import { halfRegions } from '../../shared/bracket';
import { primaryArtistKey, sameSong } from '../../shared/songs';
import type { SearchResult, Song } from '../../shared/types';

export type SearchMode = { kind: 'add'; region: number } | { kind: 'replace'; entryId: string; title: string };

const looksLikeLink = (q: string) => /(music|itunes)\.apple\.com\//i.test(q);

export function SearchSheet({ v, mode, onClose }: { v: View; mode: SearchMode | null; onClose: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [album, setAlbum] = useState<Song[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [region, setRegion] = useState<number>(mode?.kind === 'add' ? mode.region : 0);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<{ fromArtists: Song[]; classics: { title: string; artist: string }[] } | null>(null);
  const reqId = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode?.kind === 'add') setRegion(mode.region);
    if (mode) {
      setQ('');
      setResults(null);
      setAlbum(null);
      setErr(null);
      setAdded(new Set());
      setTimeout(() => input.current?.focus(), 250);
      void api.get<typeof ideas>(`/api/music/ideas?bracketId=${v.s.id}`).then(setIdeas).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Search as you type (debounced to respect Apple's rate limit).
  useEffect(() => {
    const term = q.trim();
    setErr(null);
    if (term.length < 2) {
      setResults(null);
      setAlbum(null);
      return;
    }
    const my = ++reqId.current;
    const t = setTimeout(
      async () => {
        setLoading(true);
        try {
          if (looksLikeLink(term)) {
            const r = await api.post<{ song: Song | null; album: Song[] }>('/api/music/resolve', { text: term });
            if (my !== reqId.current) return;
            setResults(r.song ? [r.song] : []);
            setAlbum(r.album.length ? r.album : null);
          } else {
            const r = await api.get<{ results: SearchResult[] }>(`/api/music/search?q=${encodeURIComponent(term)}`);
            if (my !== reqId.current) return;
            setResults(r.results);
            setAlbum(null);
          }
        } catch (e) {
          if (my === reqId.current) setErr((e as ApiError).message);
        } finally {
          if (my === reqId.current) setLoading(false);
        }
      },
      looksLikeLink(term) ? 50 : 450,
    );
    return () => clearTimeout(t);
  }, [q]);

  const mine = useMemo(() => v.s.entries.filter((e) => e.ownerSlot === v.me?.slot), [v]);
  const theirs = useMemo(() => v.s.entries.filter((e) => e.ownerSlot !== v.me?.slot), [v]);
  const ignore = mode?.kind === 'replace' ? mode.entryId : null;

  const verdict = (s: Song): { block?: string; warn?: string } => {
    const own = mine.filter((e) => e.id !== ignore);
    if (own.some((e) => e.song.appleId === s.appleId || sameSong(e.song, s))) return { block: 'Already on your half' };
    const cap = v.s.rules.artistCap;
    if (cap) {
      const n = own.filter((e) => primaryArtistKey(e.song.artist) === primaryArtistKey(s.artist)).length;
      if (n >= cap) return { block: `Cap reached: ${n} by this artist` };
      if (n === cap - 1 && cap > 1) return { warn: `Last one allowed by this artist` };
    }
    const clash = theirs.find((e) => sameSong(e.song, s));
    if (clash) {
      if (v.s.rules.dupRule === 'first') return { block: `${v.them?.name} already has it` };
      return { warn: `${v.them?.name} has it too — coin flip at the reveal` };
    }
    return {};
  };

  const myRegions = v.myHalf ? halfRegions(v.myHalf) : [0, 1];
  const regionCount = (r: number) => v.s.entries.filter((e) => e.region === r).length;

  const choose = async (s: Song) => {
    if (!mode) return;
    setBusyId(s.appleId);
    try {
      if (mode.kind === 'add') {
        let target = region;
        if (regionCount(target) >= v.per) target = myRegions.find((r) => regionCount(r) < v.per) ?? target;
        const r = await api.post<{ warning: string | null }>(`/api/brackets/${v.s.id}/entries`, { appleId: s.appleId, region: target });
        setAdded((a) => new Set(a).add(s.appleId));
        if (r.warning) toast(r.warning, 'warn');
        else toast(`Added to ${v.s.regions[target].name}`);
        if (regionCount(target) + 1 >= v.per && myRegions.every((x) => regionCount(x) + (x === target ? 1 : 0) >= v.per)) onClose();
      } else {
        const r = await api.post<{ warning: string | null }>(`/api/brackets/${v.s.id}/entries/${mode.entryId}/replace`, { appleId: s.appleId });
        if (r.warning) toast(r.warning, 'warn');
        else toast('Swapped');
        onClose();
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const renderList = (list: Song[]) => (
    <div className="list">
      {list.map((s) => {
        const vd = verdict(s);
        const done = added.has(s.appleId);
        return (
          <SongRow
            key={s.appleId}
            song={s}
            direct
            className={vd.block ? 'blocked' : ''}
            below={
              <>
                {(s as SearchResult).recovered && <span className="tag" title="Found through the artist’s catalog">Explicit version</span>}
                {vd.block && <span className="chip bad" style={{ height: 20 }}>{vd.block}</span>}
                {vd.warn && <span className="chip warn" style={{ height: 20 }}>{vd.warn}</span>}
              </>
            }
            right={
              <div className="row" style={{ gap: 6 }}>
                <PreviewButton song={s} size="sm" />
                <AppleLink song={s} label={false} />
                <button
                  className={`icon-btn sm ${done ? 'playing' : ''}`}
                  disabled={!!vd.block || done || busyId === s.appleId}
                  onClick={() => choose(s)}
                  aria-label={mode?.kind === 'replace' ? `Use ${s.title}` : `Add ${s.title}`}
                  style={{ opacity: vd.block ? 0.35 : 1 }}
                >
                  {busyId === s.appleId ? <Spinner /> : done ? <Check size={16} /> : <Plus size={16} />}
                </button>
              </div>
            }
          />
        );
      })}
    </div>
  );

  return (
    <Sheet
      open={!!mode}
      onClose={onClose}
      full
      title={mode?.kind === 'replace' ? `Replace “${mode.title}”` : 'Add songs'}
    >
      <div className="stack" style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg-2)', paddingBottom: 10 }}>
        <div className="row" style={{ position: 'relative' }}>
          <span style={{ position: 'absolute', left: 14, color: 'var(--faint)' }}>{looksLikeLink(q) ? <Link2 size={18} /> : <Search size={18} />}</span>
          <input
            ref={input}
            className="input"
            style={{ paddingLeft: 42 }}
            placeholder="Search Apple Music, or paste a share link"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            enterKeyHint="search"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Search Apple Music"
          />
          {loading && <span style={{ position: 'absolute', right: 12 }}><Spinner /></span>}
        </div>
        {mode?.kind === 'add' && (
          <div className="chips-scroll">
            {myRegions.map((r) => (
              <button key={r} className={`chip ${region === r ? 'active' : ''}`} onClick={() => setRegion(r)}>
                {v.s.regions[r].name} · {regionCount(r)}/{v.per}
              </button>
            ))}
          </div>
        )}
      </div>
      {err && <div className="banner warn">{err}</div>}
      {album && (
        <>
          <div className="kicker" style={{ margin: '6px 0 8px' }}>That’s an album link — pick the track</div>
          {renderList(album)}
        </>
      )}
      {results && !album && (results.length ? renderList(results) : <div className="empty-state">No matches. Try the artist and song name, or paste the song’s share link from Apple Music.</div>)}
      {!results && !album && (
        <div className="stack">
          <p className="small muted">Results show the album, year and version (live, remaster, single, clean). Explicit versions Apple’s search hides are pulled in from the artist’s catalog.</p>
          {ideas && ideas.fromArtists.length > 0 && (
            <>
              <div className="row kicker" style={{ marginTop: 8 }}>
                <Lightbulb size={14} /> More from your artists
              </div>
              {renderList(ideas.fromArtists.slice(0, 8))}
            </>
          )}
          {ideas && (
            <>
              <div className="row kicker" style={{ marginTop: 8 }}>
                <Lightbulb size={14} /> Song ideas from the scene
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {ideas.classics
                  .filter((c) => !v.s.entries.some((e) => sameSong(e.song, c)))
                  .slice(0, 40)
                  .map((c) => (
                    <button key={`${c.artist}-${c.title}`} className="chip" style={{ height: 'auto', padding: '6px 10px', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => setQ(`${c.title} ${c.artist}`)}>
                      {c.title} <span className="faint">· {c.artist}</span>
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
