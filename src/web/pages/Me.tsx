import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Smartphone, KeyRound, LogOut, LifeBuoy } from 'lucide-react';
import { absoluteUrl, api, copyText } from '../lib/api';
import { useSession } from '../lib/session';
import { NotifySettings } from '../components/Notify';
import { useAction, useToast } from '../lib/toast';

export function Me() {
  const { user, logout, refresh } = useSession();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { run, busy } = useAction();
  const [device, setDevice] = useState<{ code: string; link: string; expiresAt: string } | null>(null);
  const [name, setName] = useState(user?.name ?? '');
  const [cur, setCur] = useState('');
  const [pin, setPin] = useState('');
  const [users, setUsers] = useState<{ id: string; name: string; isOwner: number }[]>([]);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone);

  useEffect(() => {
    if (user?.isOwner) void api.get<typeof users>('/api/admin/users').then(setUsers);
  }, [user]);

  return (
    <div className="page" style={{ maxWidth: 560 }}>
      <div className="row" style={{ marginBottom: 14 }}>
        <Link to="/" className="icon-btn" aria-label="Back">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="display" style={{ fontSize: 34 }}>
          {user?.name}
        </h1>
      </div>
      {params.get('welcome') && <div className="banner acid">You’re signed in on this device.</div>}

      {!standalone && (
        <div className="panel section">
          <h3 className="display">Put it on your home screen</h3>
          <p className="small muted">
            In Safari, tap the Share button, then <strong>Add to Home Screen</strong>. The home-screen app keeps its own sign-in, so sign in there once with your name and PIN (or a code from here).
          </p>
        </div>
      )}

      <NotifySettings />

      <div className="panel section stack">
        <div className="row">
          <Smartphone size={18} />
          <h3 className="display">Sign in another device</h3>
        </div>
        <p className="small muted">Get a one-time code (good for 15 minutes) to type on your other phone, or into the home-screen app.</p>
        {device ? (
          <div className="stack tight center">
            <div className="display" style={{ fontSize: 44, letterSpacing: '0.12em' }}>
              {device.code}
            </div>
            <button className="btn sm" onClick={async () => toast((await copyText(absoluteUrl(device.link))) ? 'Sign-in link copied' : 'Couldn’t copy')}>
              Copy one-tap link instead
            </button>
          </div>
        ) : (
          <button className="btn" disabled={busy} onClick={() => run(async () => setDevice(await api.post('/api/me/device-code')))}>
            Get a code
          </button>
        )}
      </div>

      <form
        className="panel section stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.post('/api/me', { name: name !== user?.name ? name : undefined, pin: pin || undefined, currentPin: cur || undefined });
            setPin('');
            setCur('');
            await refresh();
          }, 'Saved');
        }}
      >
        <div className="row">
          <KeyRound size={18} />
          <h3 className="display">Name & PIN</h3>
        </div>
        <div className="field">
          <label htmlFor="nm">Name</label>
          <input id="nm" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="cur">Current PIN</label>
            <input id="cur" className="input pin-input" type="password" inputMode="numeric" value={cur} onChange={(e) => setCur(e.target.value.replace(/\D/g, ''))} maxLength={8} />
          </div>
          <div className="field">
            <label htmlFor="np">New PIN</label>
            <input id="np" className="input pin-input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} maxLength={8} />
          </div>
        </div>
        <button className="btn" disabled={busy}>
          Save
        </button>
      </form>

      {user?.isOwner && (
        <div className="panel section stack">
          <div className="row">
            <LifeBuoy size={18} />
            <h3 className="display">Players (owner)</h3>
          </div>
          <p className="small muted">If someone forgets their PIN, send them a one-time sign-in link (valid 24 hours). They can set a new PIN after signing in.</p>
          {users.map((u) => (
            <div key={u.id} className="row between">
              <span>
                {u.name} {u.isOwner ? <span className="chip">owner</span> : null}
              </span>
              <button
                className="btn sm"
                onClick={() =>
                  run(async () => {
                    const r = await api.post<{ link: string }>(`/api/admin/users/${u.id}/recovery`);
                    toast((await copyText(absoluteUrl(r.link))) ? `Sign-in link for ${u.name} copied` : absoluteUrl(r.link));
                  })
                }
              >
                Sign-in link
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        className="btn danger block section"
        onClick={async () => {
          await logout();
          nav('/login');
        }}
      >
        <LogOut size={16} /> Sign out
      </button>
    </div>
  );
}
