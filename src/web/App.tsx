import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { SessionProvider, useSession } from './lib/session';
import { AudioProvider } from './lib/audio';
import { ToastProvider } from './lib/toast';
import { Loading, MiniPlayer } from './components/ui';
import { Home } from './pages/Home';
import { Login, SignInWithCode } from './pages/Login';
import { FirstRun } from './pages/FirstRun';
import { Join } from './pages/Join';
import { NewBracket } from './pages/NewBracket';
import { Me } from './pages/Me';
import { BracketPage } from './pages/BracketPage';
import { GuestPage } from './pages/GuestPage';
import { Broadcast } from './pages/Broadcast';
import { clearBadge, syncPush } from './lib/push';

/** Notification plumbing: open the right page from a tap, clear the badge, keep the device signed up. */
function PushBridge() {
  const nav = useNavigate();
  const { user } = useSession();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type === 'open' && d.url) {
        const u = new URL(d.url, window.location.origin);
        if (u.origin === window.location.origin) nav(u.pathname + u.search);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [nav]);
  useEffect(() => {
    clearBadge();
    const onVis = () => {
      if (document.visibilityState === 'visible') clearBadge();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  useEffect(() => {
    if (user) void syncPush();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function Gate({ children }: { children: React.ReactNode }) {
  const { user, loading, setupNeeded } = useSession();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (setupNeeded) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

function InsecureBanner() {
  const { publicUrl } = useSession();
  if (window.isSecureContext || !publicUrl) return null;
  return (
    <div className="banner warn" style={{ margin: 'calc(var(--safe-top) + 8px) 12px 0', fontSize: 13 }}>
      You’re on the plain local address. To install on your home screen, open{' '}
      <a href={publicUrl + window.location.pathname}>{publicUrl.replace(/^https?:\/\//, '')}</a>.
    </div>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <SessionProvider>
          <ToastProvider>
            <AudioProvider>
              <InsecureBanner />
              <PushBridge />
              <Routes>
                <Route path="/setup" element={<FirstRun />} />
                <Route path="/login" element={<Login />} />
                <Route path="/signin/:code" element={<SignInWithCode />} />
                <Route path="/join/:token" element={<Join />} />
                <Route path="/watch/:token" element={<GuestPage kind="watch" />} />
                <Route path="/judge/:token" element={<GuestPage kind="judge" />} />
                <Route path="/watch/:token/tv" element={<Broadcast guest="watch" />} />
                <Route path="/" element={<Gate><Home /></Gate>} />
                <Route path="/new" element={<Gate><NewBracket /></Gate>} />
                <Route path="/me" element={<Gate><Me /></Gate>} />
                <Route path="/b/:id/tv" element={<Gate><Broadcast /></Gate>} />
                <Route path="/b/:id/*" element={<Gate><BracketPage /></Gate>} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              <MiniPlayer />
            </AudioProvider>
          </ToastProvider>
        </SessionProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}
