import { useEffect, useState } from 'react';
import { RefreshCw, ExternalLink } from 'lucide-react';
import { Sheet, Spinner, popSourceName } from './ui';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { useAction } from '../lib/toast';
import type { View } from '../lib/view';
import type { Entry, PopSource } from '../../shared/types';

interface Candidate {
  source: PopSource;
  id: string;
  title: string;
  subtitle: string;
  value: number | null;
  label: string;
  url: string | null;
  score: number;
}

/** Shows where a song's popularity number came from, and lets the player fix a wrong match. */
export function PopularitySheet({ v, entry, onClose }: { v: View; entry: Entry | null; onClose: () => void }) {
  const { sources } = useSession();
  const { run, busy } = useAction();
  const [source, setSource] = useState<PopSource>('deezer');
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const e = entry ? v.byId.get(entry.id) ?? entry : null;
  const mine = e?.ownerSlot === v.me?.slot && v.s.phase === 'draft' && !v.me?.lockedAt;

  useEffect(() => {
    if (entry) setSource(entry.pop.headline?.source ?? sources[0] ?? 'deezer');
    setCands(null);
    setErr(null);
    setPaste('');
  }, [entry, sources]);

  const loadCands = async () => {
    if (!e) return;
    setLoading(true);
    setErr(null);
    try {
      const r = await api.get<{ candidates: Candidate[] }>(`/api/brackets/${v.s.id}/entries/${e.id}/popularity/candidates?source=${source}`);
      setCands(r.candidates);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const select = (body: Record<string, unknown>) =>
    run(async () => {
      await api.post(`/api/brackets/${v.s.id}/entries/${e!.id}/popularity/select`, { source, ...body });
      setCands(null);
      setPaste('');
    }, 'Match updated');

  const current = e?.pop.values.find((x) => x.source === source);
  return (
    <Sheet open={!!e} onClose={onClose} title="Popularity">
      {e && (
        <div className="stack">
          <div>
            <div style={{ fontWeight: 750 }}>{e.song.title}</div>
            <div className="small muted">{e.song.artist}</div>
          </div>
          <div className="list">
            {e.pop.values.length === 0 && <div className="small faint">No numbers yet. They usually arrive a few seconds after a song is added.</div>}
            {e.pop.values.map((pv) => (
              <div key={pv.source} className="panel tight">
                <div className="row between">
                  <strong>{pv.label}</strong>
                  <span className="chip">{pv.manual ? 'picked by hand' : 'auto match'}</span>
                </div>
                <div className="small muted trunc" style={{ marginTop: 4 }}>
                  Matched: {pv.matchTitle}
                </div>
                <div className="row between tiny faint" style={{ marginTop: 4 }}>
                  <span>Fetched {new Date(pv.fetchedAt).toLocaleDateString()}</span>
                  {pv.matchUrl && (
                    <a href={pv.matchUrl} target="_blank" rel="noopener noreferrer" className="row" style={{ gap: 4 }}>
                      Check it <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              </div>
            ))}
            {e.pop.score !== null && <div className="small muted">Seeding score: {e.pop.score} of 100 (ranked within your half{v.s.rules.popMode === 'blend' ? ', blending every source' : ''}).</div>}
          </div>

          {mine && (
            <>
              <button className="btn" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${v.s.id}/entries/${e.id}/popularity/refresh`), 'Numbers refreshed')}>
                <RefreshCw size={15} /> Refresh numbers
              </button>
              <div className="poster-rule" style={{ margin: '4px 0' }} />
              <h3 className="display">Wrong match?</h3>
              <div className="seg">
                {sources.map((s) => (
                  <button key={s} aria-pressed={s === source} onClick={() => (setSource(s), setCands(null))}>
                    {popSourceName(s)}
                  </button>
                ))}
              </div>
              {current && <div className="small muted">Now: {current.matchTitle}</div>}
              <button className="btn" onClick={loadCands} disabled={loading}>
                {loading ? <Spinner /> : `Show ${popSourceName(source)} matches`}
              </button>
              {err && <div className="error-text">{err}</div>}
              {cands && (
                <div className="list">
                  {cands.length === 0 && <div className="small faint">Nothing found.</div>}
                  {cands.map((c) => (
                    <button key={c.id} className="panel tight" style={{ textAlign: 'left', cursor: 'pointer', borderColor: current?.matchId === c.id ? 'var(--text)' : undefined }} onClick={() => select({ matchId: c.id })}>
                      <div className="row between">
                        <strong className="trunc">{c.title}</strong>
                        <span className="small muted">{c.label}</span>
                      </div>
                      <div className="small muted trunc">{c.subtitle}</div>
                    </button>
                  ))}
                </div>
              )}
              <form
                className="row"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (paste.trim()) void select({ url: paste.trim() });
                }}
              >
                <input className="input" placeholder={`Or paste a ${popSourceName(source)} link`} value={paste} onChange={(ev) => setPaste(ev.target.value)} />
                <button className="btn" disabled={busy || !paste.trim()}>
                  Use
                </button>
              </form>
              {current && (
                <button className="btn ghost sm" onClick={() => select({ clear: true })}>
                  Remove the {popSourceName(source)} number
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
