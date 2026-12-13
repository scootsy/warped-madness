import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Gamepad2, Network, MessagesSquare, MoreHorizontal, Tv, Share2, Eye, Gavel, ImageDown, FileDown, Undo2, Unlock, Crown, Trash2, Archive, ArchiveRestore, Repeat } from 'lucide-react';
import { Loading, PhaseStepper, Seed } from '../components/ui';
import { NotifyPrompt, NudgeButton } from '../components/Notify';
import { FullBracket, RegionView } from '../components/Bracket';
import { MatchupSheet } from '../components/MatchupSheet';
import { Lobby, RulesSummary } from '../phases/Lobby';
import { Draft } from '../phases/Draft';
import { Reveal } from '../phases/Reveal';
import { Picks } from '../phases/Picks';
import { Debate, Thread } from '../phases/Debate';
import { Wrapup } from '../phases/Wrapup';
import { absoluteUrl, api, shareOrCopy } from '../lib/api';
import { useBracket } from '../lib/useBracket';
import { useAction, useToast } from '../lib/toast';
import { shareBracketImage } from '../lib/exportImage';
import { slotColor, statusText, useView, type View } from '../lib/view';
import type { Game } from '../../shared/bracket';

type Tab = 'play' | 'bracket' | 'feed' | 'more';

export function BracketPage() {
  const { id } = useParams();
  const { state, error, live } = useBracket(`/api/brackets/${id}`, `/api/brackets/${id}/events`);
  const v = useView(state);
  const [tab, setTab] = useState<Tab>('play');
  const [seenActivity, setSeenActivity] = useState(() => Number(localStorage.getItem(`seen:${id}`) ?? 0));
  const latest = state?.activity[0]?.id ?? 0;

  useEffect(() => {
    if (tab === 'feed' && latest) {
      localStorage.setItem(`seen:${id}`, String(latest));
      setSeenActivity(latest);
    }
  }, [tab, latest, id]);
  const phase = state?.phase;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, phase]);

  if (error)
    return (
      <div className="page">
        <div className="empty-state">
          {error.message}
          <div className="spacer" />
          <Link className="btn" to="/">
            Back home
          </Link>
        </div>
      </div>
    );
  if (!v) return <Loading />;

  return (
    <div className="with-tabbar">
      <div className="topbar">
        <Link to="/" className="icon-btn" aria-label="All brackets">
          <ArrowLeft size={18} />
        </Link>
        <div className="grow">
          <div className="title trunc">{v.s.title}</div>
          <div className="tiny muted row" style={{ gap: 6 }}>
            <span className="dot" style={{ background: live ? 'var(--ok)' : 'var(--faint)' }} aria-hidden="true" />
            {live ? 'Live' : 'Connecting…'}
            {v.s.archivedAt && <span className="chip" style={{ height: 18 }}>Archived</span>}
          </div>
        </div>
      </div>
      <div className="page bracket-page with-tabs" style={{ paddingTop: 0 }}>
        <PhaseStepper v={v} />
        <div className="status-line">
          <span className="dot" style={{ background: v.waitingOn.includes(v.me?.slot ?? ('-' as never)) ? 'var(--acid)' : 'var(--line-2)' }} />
          <span>{statusText(v)}</span>
          <NudgeButton v={v} />
        </div>
        <div className="spacer" />
        {v.me && v.s.phase !== 'complete' && <NotifyPrompt />}
        {tab === 'play' && <PlayTab v={v} goBracket={() => setTab('bracket')} />}
        {tab === 'bracket' && <BracketTab v={v} />}
        {tab === 'feed' && <FeedTab v={v} />}
        {tab === 'more' && <MoreTab v={v} />}
      </div>
      <nav className="tabbar" aria-label="Bracket sections">
        <div className="tabs">
          {(
            [
              ['play', 'Play', Gamepad2],
              ['bracket', 'Bracket', Network],
              ['feed', 'Feed', MessagesSquare],
              ['more', 'More', MoreHorizontal],
            ] as const
          ).map(([key, label, Icon]) => (
            <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
              <Icon size={22} />
              {label}
              {key === 'feed' && latest > seenActivity && tab !== 'feed' && <span className="badge" aria-label="New activity" />}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function PlayTab({ v, goBracket }: { v: View; goBracket: () => void }) {
  const wide = useWide();
  const screen = (() => {
    switch (v.s.phase) {
      case 'setup':
        return <Lobby v={v} />;
      case 'draft':
        return <Draft v={v} />;
      case 'reveal':
        return <Reveal v={v} />;
      case 'picks':
        return <Picks v={v} />;
      case 'championship':
        return <Debate v={v} />;
      case 'complete':
        return <Wrapup v={v} />;
    }
  })();
  // On a big screen, keep the whole bracket in view next to the action.
  if (wide && v.s.phase !== 'setup')
    return (
      <div className="desktop-split">
        <div>{screen}</div>
        <div style={{ position: 'sticky', top: 90 }}>
          <BracketTab v={v} forceFull />
        </div>
      </div>
    );
  return (
    <>
      {screen}
      {v.s.phase !== 'setup' && (
        <button className="btn ghost block" style={{ marginTop: 20 }} onClick={goBracket}>
          <Network size={16} /> View the bracket
        </button>
      )}
    </>
  );
}

function useWide() {
  const q = '(min-width: 1100px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export function BracketTab({ v, forceFull }: { v: View; forceFull?: boolean }) {
  const wide = useWide();
  const [mode, setMode] = useState<'regions' | 'full'>(wide ? 'full' : 'regions');
  const [open, setOpen] = useState<Game | null>(null);
  const hidden = v.s.rules.blindDraft && (v.s.phase === 'setup' || v.s.phase === 'draft');
  const m = forceFull ? 'full' : mode;
  return (
    <div className="stack">
      {!forceFull && (
        <div className="seg" role="group" aria-label="Bracket view">
          <button aria-pressed={mode === 'regions'} onClick={() => setMode('regions')}>
            Regions
          </button>
          <button aria-pressed={mode === 'full'} onClick={() => setMode('full')}>
            Full bracket
          </button>
        </div>
      )}
      {hidden && <div className="banner">Blind Draft: the other half stays hidden until both players lock.</div>}
      {v.s.picksHidden && <div className="banner">Sealed picks: the other player’s calls are hidden until you’re both done.</div>}
      {m === 'regions' ? <RegionView v={v} onOpen={setOpen} focusHalf={v.s.phase === 'picks' ? v.pickHalf : null} /> : <FullBracket v={v} onOpen={setOpen} />}
      <MatchupSheet v={v} game={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function FeedTab({ v }: { v: View }) {
  const s = v.s;
  const debate = s.phase === 'championship' || s.phase === 'complete';
  return (
    <div className="stack" style={{ gap: 20 }}>
      {debate && (
        <section>
          <h2 className="display" style={{ marginBottom: 10 }}>
            Debate Room
          </h2>
          <Thread v={v} />
        </section>
      )}
      <section>
        <h2 className="display" style={{ marginBottom: 6 }}>
          Activity
        </h2>
        {s.activity.length === 0 && <div className="small faint">Nothing yet.</div>}
        {s.activity.map((a) => {
          const p = s.players.find((x) => x.name === a.who);
          return (
            <div key={a.id} className="activity-item">
              <span className="dot" style={{ marginTop: 7, background: p ? slotColor(p.slot) : 'var(--gold)' }} />
              <div className="grow">
                <strong>{a.who}</strong> {a.action}
                {a.detail && <div className={a.detail.startsWith('“') || a.detail.includes(' — “') ? 'hot-take' : 'small muted'}>{a.detail}</div>}
              </div>
              <span className="tiny faint" style={{ whiteSpace: 'nowrap' }}>
                {timeAgo(a.at)}
              </span>
            </div>
          );
        })}
      </section>
    </div>
  );
}

function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function MoreTab({ v }: { v: View }) {
  const s = v.s;
  const nav = useNavigate();
  const toast = useToast();
  const { run, busy } = useAction();
  const share = async (title: string, path: string) => {
    const r = await shareOrCopy(title, absoluteUrl(path));
    if (r === 'copied') toast('Link copied');
    if (r === 'failed') toast(absoluteUrl(path));
  };
  const finalists = useMemo(() => [v.finalGame.a, v.finalGame.b].map((x) => (x ? v.byId.get(x) : undefined)), [v]);
  const admin = s.viewer.isOwner;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="stack tight">
        <h2 className="display">Links</h2>
        {s.links.invite && (
          <button className="btn block" onClick={() => share(`Join my bracket: ${s.title}`, s.links.invite!)}>
            <Share2 size={16} /> Invite link
          </button>
        )}
        {s.links.spectate && (
          <button className="btn block" onClick={() => share(`Watch our bracket: ${s.title}`, s.links.spectate!)}>
            <Eye size={16} /> Spectator link (read-only)
          </button>
        )}
        {s.links.judge && (
          <button className="btn block" onClick={() => share(`Judge our final: ${s.title}`, s.links.judge!)}>
            <Gavel size={16} /> Guest judge link
          </button>
        )}
        <Link className="btn block" to={`/b/${s.id}/tv`}>
          <Tv size={16} /> Broadcast mode (for the TV)
        </Link>
      </section>

      <section className="stack tight">
        <h2 className="display">Export</h2>
        <button className="btn block" disabled={busy || !s.entries.length} onClick={() => run(async () => toast((await shareBracketImage(v)) === 'downloaded' ? 'Image saved' : 'Shared'))}>
          <ImageDown size={16} /> Bracket image
        </button>
        <a className="btn block" href={`/api/brackets/${s.id}/export`} download>
          <FileDown size={16} /> Bracket file (backup)
        </a>
      </section>

      <RulesSummary s={s} />

      {v.me && (
        <section className="stack tight">
          <h2 className="display">Bracket</h2>
          <button className="btn block" disabled={busy} onClick={() => run(async () => nav(`/b/${(await api.post<{ id: string }>(`/api/brackets/${s.id}/rematch`)).id}`))}>
            <Repeat size={16} /> Start a rematch
          </button>
          {(s.phase === 'complete' || admin) && (
            <button className="btn block" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/archive`, { archived: !s.archivedAt }), s.archivedAt ? 'Restored' : 'Archived')}>
              {s.archivedAt ? <ArchiveRestore size={16} /> : <Archive size={16} />} {s.archivedAt ? 'Restore from archive' : 'Archive'}
            </button>
          )}
        </section>
      )}

      {admin && (
        <section className="panel stack" style={{ borderColor: 'var(--gold)' }}>
          <div className="row">
            <Crown size={18} color="var(--gold)" />
            <h2 className="display">Owner tools</h2>
          </div>
          <p className="small muted">For fixing mistakes. Everything you do here shows in the activity feed.</p>
          <button
            className="btn block"
            disabled={busy || s.phase === 'setup'}
            onClick={() => confirm(rollbackWarning(s.phase)) && run(() => api.post(`/api/brackets/${s.id}/admin/rollback`), 'Rolled back one phase')}
          >
            <Undo2 size={16} /> Roll back one phase
          </button>
          {(s.phase === 'draft' || s.phase === 'reveal') &&
            s.players
              .filter((p) => p.lockedAt)
              .map((p) => (
                <button key={p.slot} className="btn block" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/admin/unlock`, { slot: p.slot }), `Reopened ${p.name}’s half`)}>
                  <Unlock size={16} /> Reopen {p.name}’s half
                </button>
              ))}
          {(s.phase === 'picks' || s.phase === 'championship') &&
            s.players
              .filter((p) => p.picksFinalAt)
              .map((p) => (
                <button key={p.slot} className="btn block" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/admin/reopen-picks`, { slot: p.slot }), `Reopened ${p.name}’s picks`)}>
                  <Unlock size={16} /> Reopen {p.name}’s picks
                </button>
              ))}
          {s.phase === 'championship' &&
            finalists.map(
              (e) =>
                e && (
                  <button key={e.id} className="btn block" disabled={busy} onClick={() => confirm(`Crown “${e.song.title}” as champion?`) && run(() => api.post(`/api/brackets/${s.id}/admin/crown`, { entryId: e.id }))}>
                    <Seed n={e.seed} slot={e.ownerSlot} /> Crown {e.song.title}
                  </button>
                ),
            )}
          <button
            className="btn danger block"
            disabled={busy}
            onClick={() => confirm('Delete this bracket for good? This can’t be undone. (Export a backup file first if you want one.)') && run(async () => (await api.del(`/api/brackets/${s.id}`), nav('/')))}
          >
            <Trash2 size={16} /> Delete bracket
          </button>
        </section>
      )}
    </div>
  );
}

function rollbackWarning(phase: string) {
  switch (phase) {
    case 'complete':
      return 'Roll back to the Debate Room? The champion is cleared.';
    case 'championship':
      return 'Roll back to picks? Both players’ picks reopen.';
    case 'picks':
      return 'Roll back to the reveal? This erases every pick, hot take and reaction.';
    case 'reveal':
      return 'Roll back to the draft? Both halves unlock.';
    default:
      return 'Roll back to setup?';
  }
}
