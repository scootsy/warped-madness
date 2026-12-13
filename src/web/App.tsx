import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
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
