import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Gavel, Tv } from 'lucide-react';
import { Loading, PhaseStepper } from '../components/ui';
import { FullBracket, RegionView } from '../components/Bracket';
import { MatchupSheet } from '../components/MatchupSheet';
import { FinalistCard, Thread } from '../phases/Debate';
import { ChampionHero, StatsPanel } from '../phases/Wrapup';
import { api } from '../lib/api';
import { useBracket } from '../lib/useBracket';
import { useAction } from '../lib/toast';
import { statusText, useView } from '../lib/view';
import type { Game } from '../../shared/bracket';

/** Read-only spectator view, and the guest judge's view (which can vote once in the final). */
export function GuestPage({ kind }: { kind: 'watch' | 'judge' }) {
  const { token } = useParams();
  const base = `/api/${kind}/${token}`;
  const { state, error } = useBracket(base, `${base}/events`);
  const v = useView(state);
  const [mode, setMode] = useState<'regions' | 'full'>(window.innerWidth >= 1100 ? 'full' : 'regions');
  const [open, setOpen] = useState<Game | null>(null);
  const [judgeName, setJudgeName] = useState(() => localStorage.getItem('judge-name') ?? '');
  const { run, busy } = useAction();
  if (error) return <div className="page empty-state">{error.message}</div>;
  if (!v) return <Loading />;
  const s = v.s;
  const a = v.finalGame.a ? v.byId.get(v.finalGame.a) : undefined;
  const b = v.finalGame.b ? v.byId.get(v.finalGame.b) : undefined;
  const judging = kind === 'judge' && s.phase === 'championship' && s.rules.champMethod === 'judge' && !s.judgeVote;

  return (
    <div className="page">
      <div className="kicker" style={{ color: kind === 'judge' ? 'var(--gold)' : 'var(--acid)' }}>
        {kind === 'judge' ? 'You’re the guest judge' : 'Spectating'}
      </div>
      <h1 className="display" style={{ fontSize: 40, marginTop: 4 }}>
        {s.title}
      </h1>
      <div className="small muted" style={{ marginBottom: 12 }}>
        <span style={{ color: 'var(--a)' }}>{v.player('A')?.name}</span> vs <span style={{ color: 'var(--b)' }}>{v.player('B')?.name}</span>
      </div>
      <PhaseStepper v={v} />
      <div className="status-line">{statusText(v)}</div>
      <div className="spacer" />

      {s.phase === 'complete' && (
        <>
          <ChampionHero v={v} />
          <div className="spacer" />
          <StatsPanel v={v} />
        </>
      )}

      {(s.phase === 'championship' || s.phase === 'complete') && a && b && (
        <section className="section stack">
          {s.phase === 'championship' && (
            <div className="grid-2" style={{ alignItems: 'start' }}>
              <FinalistCard v={v} e={a.region < 2 ? a : b} />
              <FinalistCard v={v} e={a.region < 2 ? b : a} />
            </div>
          )}
          {judging && (
            <div className="panel stack" style={{ borderColor: 'var(--gold)' }}>
              <div className="row">
                <Gavel size={18} color="var(--gold)" />
                <h3 className="display">Cast the deciding vote</h3>
              </div>
              <p className="small muted">Read the arguments, play the previews, then pick the champion. You get one vote.</p>
              <input className="input" placeholder="Your name" value={judgeName} maxLength={24} onChange={(e) => (setJudgeName(e.target.value), localStorage.setItem('judge-name', e.target.value))} />
              {[a, b].map((e) => (
                <button key={e.id} className="btn block acid" disabled={busy || !judgeName.trim()} onClick={() => confirm(`Crown “${e.song.title}”?`) && run(() => api.post(`/api/judge/${token}/vote`, { entryId: e.id, name: judgeName }))}>
                  Crown “{e.song.title}”
                </button>
              ))}
            </div>
          )}
          <h2 className="display">Debate Room</h2>
          <Thread v={v} judgeToken={kind === 'judge' ? token : undefined} judgeName={judgeName} />
        </section>
      )}

      <section className="section stack">
        <div className="row between">
          <h2 className="display">Bracket</h2>
          {kind === 'watch' && (
            <a className="btn sm ghost" href={`/watch/${token}/tv`}>
              <Tv size={14} /> TV
            </a>
          )}
        </div>
        <div className="seg">
          <button aria-pressed={mode === 'regions'} onClick={() => setMode('regions')}>
            Regions
          </button>
          <button aria-pressed={mode === 'full'} onClick={() => setMode('full')}>
            Full bracket
          </button>
        </div>
        {mode === 'regions' ? <RegionView v={v} onOpen={setOpen} /> : <FullBracket v={v} onOpen={setOpen} />}
      </section>
      <MatchupSheet v={v} game={open} onClose={() => setOpen(null)} />
    </div>
  );
}
