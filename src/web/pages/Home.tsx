import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, User as UserIcon, Crown } from 'lucide-react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Art, Loading } from '../components/ui';
import type { Phase, Song } from '../../shared/types';

interface Item {
  id: string;
  title: string;
  topic: string;
  size: number;
  phase: Phase;
  createdAt: string;
  archivedAt: string | null;
  players: { slot: 'A' | 'B'; name: string; joined: boolean }[];
  mySlot: 'A' | 'B' | null;
  waitingOnMe: boolean;
  champion: Song | null;
}

const PHASE_LABEL: Record<Phase, string> = {
  setup: 'Setup',
  draft: 'Draft',
  reveal: 'Reveal',
  picks: 'Picks',
  championship: 'Debate Room',
  complete: 'Complete',
};

export function Home() {
  const { user } = useSession();
  const [items, setItems] = useState<Item[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => {
    const load = () => api.get<Item[]>('/api/brackets').then(setItems).catch(() => setItems([]));
    void load();
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const active = items?.filter((i) => !i.archivedAt) ?? [];
  const archived = items?.filter((i) => i.archivedAt) ?? [];

  return (
    <div className="page">
      <div className="row between" style={{ marginTop: 4 }}>
        <div className="kicker">Hey, {user?.name}</div>
        <Link to="/me" className="icon-btn" aria-label="Your profile">
          <UserIcon size={18} />
        </Link>
      </div>
      <h1 className="display" style={{ marginTop: 10 }}>
        Warped <span style={{ color: 'var(--a)' }}>Mad</span>
        <span style={{ color: 'var(--b)' }}>ness</span>
      </h1>
      <div className="poster-rule" />
      <Link to="/new" className="btn primary lg block">
        <Plus size={18} /> New bracket
      </Link>

      <div className="section">
        <div className="section-head">
          <h2 className="display">Your brackets</h2>
        </div>
        {!items && <Loading />}
        {items && !active.length && <div className="empty-state">No brackets yet. Start one and send the invite.</div>}
        <div className="list">
          {active.map((b) => (
            <BracketCard key={b.id} b={b} />
          ))}
        </div>
      </div>

      {archived.length > 0 && (
        <div className="section">
          <button className="btn ghost sm" onClick={() => setShowArchived((x) => !x)}>
            {showArchived ? 'Hide' : 'Show'} archive ({archived.length})
          </button>
          {showArchived && (
            <div className="list" style={{ marginTop: 10 }}>
              {archived.map((b) => (
                <BracketCard key={b.id} b={b} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BracketCard({ b }: { b: Item }) {
  return (
    <Link to={`/b/${b.id}`} className="panel" style={{ textDecoration: 'none', display: 'flex', gap: 14, alignItems: 'center' }}>
      {b.champion ? <Art song={b.champion} size={64} /> : <div className="art placeholder display" style={{ width: 64, height: 64, display: 'grid', placeItems: 'center', fontSize: 22 }}>{b.size}</div>}
      <div className="grow">
        <div className="row" style={{ gap: 8 }}>
          <span className={`chip ${b.waitingOnMe ? 'warn' : ''}`}>{b.waitingOnMe ? 'Your move' : PHASE_LABEL[b.phase]}</span>
          {b.champion && <Crown size={16} color="var(--gold)" />}
        </div>
        <div className="display trunc" style={{ fontSize: 22, marginTop: 6 }}>
          {b.title}
        </div>
        <div className="small muted trunc">
          <span style={{ color: 'var(--a)' }}>{b.players.find((p) => p.slot === 'A')?.name}</span> vs{' '}
          <span style={{ color: 'var(--b)' }}>{b.players.find((p) => p.slot === 'B')?.name}</span>
          {b.champion ? ` · 🏆 ${b.champion.title}` : ''}
        </div>
      </div>
    </Link>
  );
}
