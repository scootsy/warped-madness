import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Brand } from './Login';

export function FirstRun() {
  const { setupNeeded, loading, refresh } = useSession();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (done && !setupNeeded) return <Navigate to="/new" replace />;
  if (!loading && !setupNeeded) return <Navigate to="/" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/setup', { name, pin, adminCode: code });
      setDone(true);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 460 }}>
      <Brand />
      <form className="stack" onSubmit={submit} style={{ marginTop: 28 }}>
        <p className="muted">First time here. Set up your owner account — you’ll use your name and PIN to sign in on any device.</p>
        <div className="field">
          <label htmlFor="name">Your name</label>
          <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" maxLength={24} required />
        </div>
        <div className="field">
          <label htmlFor="pin">Choose a PIN (4–8 digits)</label>
          <input id="pin" className="input pin-input" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="new-password" maxLength={8} required />
        </div>
        <div className="field">
          <label htmlFor="code">Setup code</label>
          <input id="code" className="input" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" required />
          <span className="small faint">The ADMIN_CODE from your compose file. If you left it blank, it’s printed in the container’s log.</span>
        </div>
        {err && <div className="error-text">{err}</div>}
        <button className="btn primary lg block" disabled={busy || !name || pin.length < 4 || !code}>
          Create owner account
        </button>
      </form>
    </div>
  );
}
