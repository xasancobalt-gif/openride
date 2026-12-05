import React, { Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import './styles/app.css';

import Landing from './pages/Landing';
import { JoinPage, LoginPage, SignupPage } from './pages/auth';
import RiderDashboard from './pages/RiderDashboard';
import CustomerDashboard from './pages/CustomerDashboard';
import Chat from './pages/Chat';
import Favourites from './pages/Favourites';
import Notifications from './pages/Notifications';
import Settings from './pages/Settings';
import Admin from './pages/Admin';
import Safety from './pages/Safety';
import Verify from './pages/Verify';
import { CustomerProfilePage, RiderProfilePage } from './pages/Profile';
import { PrivacyPage, SafetyPage, TermsPage } from './pages/Legal';
import { AppShell } from './components/AppShell';
import { Logo } from './components/icons';
import { Button } from './components/ui';
import { AuthProvider, NotificationsProvider, RealtimeProvider, ThemeProvider, ToastProvider, useAuth, useTheme } from './lib/store';

function homeFor(role: string) {
  if (role === 'rider') return '/app/rider';
  if (role === 'customer') return '/app/customer';
  return '/admin';
}

function FullScreenLoader() {
  return (
    <div className="grid min-h-full place-items-center" style={{ background: 'var(--bg)' }}>
      <div className="flex flex-col items-center gap-3">
        <div className="animate-pulse"><Logo size={40} withText={false} /></div>
        <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Loading OpenRide…</p>
      </div>
    </div>
  );
}

function RequireAuth({ children, role }: { children: React.ReactNode; role?: 'rider' | 'customer' | 'admin' }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (role && me.user.role !== role) return <Navigate to={homeFor(me.user.role)} replace />;
  return <>{children}</>;
}

function Shell({ children, fullBleed = false }: { children: React.ReactNode; fullBleed?: boolean }) {
  return <AppShell fullBleed={fullBleed}>{children}</AppShell>;
}

function RoleHome() {
  const { me, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!me) return <Navigate to="/login" replace />;
  return <Navigate to={homeFor(me.user.role)} replace />;
}

/** Applies the theme stored on the account when it differs from this device. */
function ThemeSync() {
  const { me } = useAuth();
  const { mode, setMode } = useTheme();
  useEffect(() => {
    const remote = me?.preferences?.theme;
    if (remote && remote !== mode) setMode(remote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.preferences?.theme]);
  return null;
}

function NotFound() {
  return (
    <div className="grid min-h-full place-items-center px-6 text-center" style={{ background: 'var(--bg)' }}>
      <div>
        <Logo size={40} />
        <h1 className="mt-6 text-3xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>Page not found</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--ink-2)' }}>That link does not lead anywhere on OpenRide.</p>
        <Button className="mt-5" onClick={() => (window.location.href = '/')}>Back to the start</Button>
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-full place-items-center px-6 text-center" style={{ background: 'var(--bg)' }}>
          <div className="max-w-md">
            <h1 className="text-xl font-semibold" style={{ color: 'var(--ink)' }}>Something broke on this screen</h1>
            <p className="mt-2 text-sm" style={{ color: 'var(--ink-2)' }}>
              {this.state.error.message || 'An unexpected error occurred.'}
            </p>
            <button className="btn btn-primary mt-4" onClick={() => window.location.reload()}>Reload</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Keeps the session alive and refreshes user state when the tab regains focus. */
function SessionKeeper() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    if (!me) return;
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const id = window.setInterval(() => refresh(), 10 * 60 * 1000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.user.id]);
  void navigate;
  return null;
}

function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <ThemeSync />
          <RealtimeProvider>
            <NotificationsProvider>
              <SessionKeeper />
              <Suspense fallback={<FullScreenLoader />}>
                <Routes>
                  <Route path="/" element={<Landing />} />
                  <Route path="/join" element={<JoinPage />} />
                  <Route path="/signup/:role" element={<SignupPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/legal/terms" element={<TermsPage />} />
                  <Route path="/legal/privacy" element={<PrivacyPage />} />
                  <Route path="/legal/safety" element={<SafetyPage />} />

                  <Route path="/app" element={<RoleHome />} />
                  <Route
                    path="/app/rider"
                    element={
                      <RequireAuth role="rider">
                        <Shell><RiderDashboard /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/customer"
                    element={
                      <RequireAuth role="customer">
                        <Shell><CustomerDashboard /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/chat"
                    element={
                      <RequireAuth>
                        <Shell><Chat /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/chat/:id"
                    element={
                      <RequireAuth>
                        <Shell><Chat /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/favourites"
                    element={
                      <RequireAuth>
                        <Shell><Favourites /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/notifications"
                    element={
                      <RequireAuth>
                        <Shell><Notifications /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/safety"
                    element={
                      <RequireAuth>
                        <Shell><Safety /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/verify"
                    element={
                      <RequireAuth>
                        <Shell><Verify /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/app/settings"
                    element={
                      <RequireAuth>
                        <Shell><Settings /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/r/:id"
                    element={
                      <RequireAuth>
                        <Shell><RiderProfilePage /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/u/:id"
                    element={
                      <RequireAuth>
                        <Shell><CustomerProfilePage /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/admin"
                    element={
                      <RequireAuth role="admin">
                        <Shell><Admin /></Shell>
                      </RequireAuth>
                    }
                  />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </NotificationsProvider>
          </RealtimeProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
