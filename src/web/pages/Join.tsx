import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Loading } from '../components/ui';
import { Brand } from './Login';

interface Invite {
  bracketId: string;
  title: string;
  topic: string;
  size: number;
  from: string;
  open: boolean;
  openName: string | null;
  alreadyIn: boolean;
}

export function Join() {
  const { token } = useParams();
  const { user, refresh, loading } = useSession();
  const nav = useNavigate();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<Invite>(`/api/invite/${token}`)
      .then((i) => {
        setInvite(i);
        if (i.openName && !/^player 2$/i.test(i.openName)) setName(i.openName);
        if (i.alreadyIn) nav(`/b/${i.bracketId}`, { replace: true });
      })
      .catch((e) => setErr((e as Error).message));
  }, [token, nav, user]);

  const join = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ bracketId: string }>(`/api/join/${token}`, user ? {} : { name, pin });
      await refresh();
      nav(`/b/${r.bracketId}`, { replace: true });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading || (!invite && !err)) return <Loading />;
  return (
    <div className="page" style={{ maxWidth: 460 }}>
      <Brand small />
      {invite && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="kicker">{invite.from} invited you to</div>
          <h2 className="display" style={{ marginTop: 6 }}>
            {invite.title}
          </h2>
          <div className="muted small" style={{ marginTop: 6 }}>
            {invite.size}-song bracket{invite.topic ? ` · ${invite.topic}` : ''}
          </div>
        </div>
      )}
      {invite && !invite.open && !invite.alreadyIn && <div className="banner" style={{ marginTop: 16 }}>This bracket already has two players.</div>}
      {invite?.open && user && (
        <div className="stack" style={{ marginTop: 20 }}>
          <p className="muted">
            You’re signed in as <strong style={{ color: 'var(--text)' }}>{user.name}</strong>.
          </p>
          {err && <div className="error-text">{err}</div>}
          <button className="btn hot lg block" disabled={busy} onClick={() => join()}>
            Join the bracket
          </button>
        </div>
      )}
      {invite?.open && !user && (
        <form className="stack" onSubmit={join} style={{ marginTop: 20 }}>
          <p className="muted">Pick a name and a PIN. You’ll use them to sign in on any phone or computer.</p>
          <div className="field">
            <label htmlFor="name">Your name</label>
            <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="nickname" required />
          </div>
          <div className="field">
            <label htmlFor="pin">Choose a PIN (4–8 digits)</label>
            <input id="pin" className="input pin-input" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="new-password" maxLength={8} required />
          </div>
          {err && <div className="error-text">{err}</div>}
          <button className="btn hot lg block" disabled={busy || !name || pin.length < 4}>
            Join the bracket
          </button>
          <p className="small faint center">
            Already have an account? <Link to={`/login?next=${encodeURIComponent(`/join/${token}`)}`}>Sign in</Link> first.
          </p>
        </form>
      )}
      {err && !invite && <div className="error-text" style={{ marginTop: 16 }}>{err}</div>}
    </div>
  );
}
