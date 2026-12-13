import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Loading } from '../components/ui';

export function Brand({ small }: { small?: boolean }) {
  return (
    <div className="hero">
      <div className="kicker" style={{ color: 'var(--acid)' }}>Two players · 64 songs · one champion</div>
      <h1 className="display" style={{ fontSize: small ? 40 : undefined, marginTop: 6 }}>
        Warped
        <br />
        <span style={{ color: 'var(--a)' }}>Mad</span>
        <span style={{ color: 'var(--b)' }}>ness</span>
      </h1>
    </div>
  );
}

export function Login() {
  const { user, setupNeeded, refresh, loading } = useSession();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [mode, setMode] = useState<'pin' | 'code'>('pin');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = params.get('next') || '/';
  if (loading) return <Loading />;
  if (setupNeeded) return <Navigate to="/setup" replace />;
  if (user) return <Navigate to={next} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'pin') await api.post('/api/login', { name, pin });
      else await api.post('/api/login/code', { code });
      await refresh();
      nav(next, { replace: true });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 460 }}>
      <Brand />
      <form className="stack" onSubmit={submit} style={{ marginTop: 24 }}>
        <div className="seg" role="group" aria-label="Sign-in method">
          <button type="button" aria-pressed={mode === 'pin'} onClick={() => setMode('pin')}>
            Name + PIN
          </button>
          <button type="button" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>
            I have a code
          </button>
        </div>
        {mode === 'pin' ? (
          <>
            <div className="field">
              <label htmlFor="name">Name</label>
              <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="words" required />
            </div>
            <div className="field">
              <label htmlFor="pin">PIN</label>
              <input id="pin" className="input pin-input" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="current-password" maxLength={8} required />
            </div>
          </>
        ) : (
          <div className="field">
            <label htmlFor="code">Sign-in code</label>
            <input id="code" className="input pin-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="one-time-code" maxLength={40} required />
            <span className="small faint">On a device where you’re already signed in, open your profile and tap “Sign in another device.”</span>
          </div>
        )}
        {err && <div className="error-text">{err}</div>}
        <button className="btn primary lg block" disabled={busy}>
          Sign in
        </button>
        <p className="small faint center">New here? Ask for an invite link to a bracket.</p>
      </form>
    </div>
  );
}

/** One-tap sign in from a link (device link or the owner's recovery link). */
export function SignInWithCode() {
  const { code } = useParams();
  const { refresh } = useSession();
  const nav = useNavigate();
  const [err, setErr] = useState<string | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api
      .post('/api/login/code', { code })
      .then(async () => {
        await refresh();
        nav('/me?welcome=1', { replace: true });
      })
      .catch((e) => setErr((e as Error).message));
  }, [code, nav, refresh]);
  return (
    <div className="page" style={{ maxWidth: 460 }}>
      <Brand small />
      {err ? (
        <div className="stack">
          <div className="error-text">{err}</div>
          <a className="btn block" href="/login">
            Go to sign in
          </a>
        </div>
      ) : (
        <Loading label="Signing you in…" />
      )}
    </div>
  );
}
