import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, RESTRICTED, setBearerToken, type Me } from './api';
import { readLocal, writeLocal } from './storage';

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeCtx {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (m: ThemeMode) => void;
  toggle: () => void;
}
const ThemeContext = createContext<ThemeCtx | null>(null);

function systemPref(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => (readLocal('openride-theme') as ThemeMode) || 'system');
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => (mode === 'system' ? systemPref() : mode));

  useEffect(() => {
    const apply = () => {
      const next = mode === 'system' ? systemPref() : mode;
      setResolved(next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      document.documentElement.style.colorScheme = next;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', next === 'dark' ? '#08090b' : '#f4f4f1');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => {
    writeLocal('openride-theme', m);
    setModeState(m);
  }, []);

  const value = useMemo<ThemeCtx>(
    () => ({ mode, resolved, setMode, toggle: () => setMode(resolved === 'dark' ? 'light' : 'dark') }),
    [mode, resolved, setMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

export interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info';
}
interface ToastCtx {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
}
const ToastContext = createContext<ToastCtx | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<Toast, 'id'>) => {
      const id = ++seq.current;
      setToasts((prev) => [...prev.slice(-2), { ...t, id }]);
      setTimeout(() => dismiss(id), 4200);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ toasts, push, dismiss }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[1200] flex flex-col items-center gap-2 px-4 sm:bottom-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-sm animate-fadeUp items-start gap-3 rounded-xl border px-4 py-3 shadow-float"
            style={{
              background: 'var(--surface)',
              borderColor: 'var(--border)',
              color: 'var(--ink)',
            }}
          >
            <span
              className="mt-0.5 h-2 w-2 shrink-0 rounded-full"
              style={{
                background: t.tone === 'error' ? 'var(--danger)' : t.tone === 'success' ? 'var(--ok)' : 'var(--accent)',
              }}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t.title}</p>
              {t.description && (
                <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-2)' }}>
                  {t.description}
                </p>
              )}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-xs" style={{ color: 'var(--ink-3)' }} aria-label="Dismiss">
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<Me | null>;
  setMe: (me: Me | null) => void;
  logout: () => Promise<void>;
  /** Stores an in-memory bearer token when the environment blocks cookies. */
  adoptSession: (payload: Me & { sessionToken?: string }) => void;
}
const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const adoptSession = useCallback((payload: Me & { sessionToken?: string }) => {
    if (RESTRICTED && payload.sessionToken) setBearerToken(payload.sessionToken);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.get<Me>('/auth/me');
      setMe(next);
      return next;
    } catch {
      setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setBearerToken(null);
      setMe(null);
    }
  }, []);

  const value = useMemo<AuthCtx>(
    () => ({ me, loading, refresh, setMe, logout, adoptSession }),
    [me, loading, refresh, logout, adoptSession],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Realtime (SSE)                                                      */
/* ------------------------------------------------------------------ */

type Handler = (data: any) => void;
interface RealtimeCtx {
  connected: boolean;
  on: (event: string, handler: Handler) => () => void;
}
const RealtimeContext = createContext<RealtimeCtx | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const handlers = useRef<Map<string, Set<Handler>>>(new Map());
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    // Sandboxed/embedded contexts cannot open an authenticated stream: rely on polling.
    if (!me || RESTRICTED) {
      setConnected(false);
      return;
    }
    let source: EventSource | null = null;
    let closed = false;
    let retry = 0;

    const connect = () => {
      if (closed) return;
      source = new EventSource('/api/realtime');
      source.addEventListener('hello', () => {
        retry = 0;
        setConnected(true);
      });
      const forward = (name: string) => (ev: MessageEvent) => {
        let payload: any = null;
        try {
          payload = JSON.parse(ev.data);
        } catch {
          payload = ev.data;
        }
        handlers.current.get(name)?.forEach((fn) => fn(payload));
      };
      for (const name of ['message:new', 'message:read', 'notification', 'discovery:dirty', 'presence:peer']) {
        source.addEventListener(name, forward(name) as EventListener);
      }
      source.onerror = () => {
        setConnected(false);
        source?.close();
        retry = Math.min(retry + 1, 6);
        setTimeout(connect, 1000 * retry);
      };
    };
    connect();
    return () => {
      closed = true;
      source?.close();
      setConnected(false);
    };
  }, [me?.user.id]);

  const on = useCallback((event: string, handler: Handler) => {
    if (!handlers.current.has(event)) handlers.current.set(event, new Set());
    handlers.current.get(event)!.add(handler);
    return () => {
      handlers.current.get(event)?.delete(handler);
    };
  }, []);

  const value = useMemo<RealtimeCtx>(() => ({ connected, on }), [connected, on]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime must be used inside RealtimeProvider');
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Notifications badge (unread count, shared across the shell)         */
/* ------------------------------------------------------------------ */

interface NotifCtx {
  unread: number;
  refresh: () => Promise<void>;
  setUnread: (n: number) => void;
}
const NotifContext = createContext<NotifCtx | null>(null);

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    if (!me) {
      setUnread(0);
      return;
    }
    try {
      const res = await api.get<{ unreadCount: number }>('/notifications');
      setUnread(res.unreadCount);
    } catch {
      /* offline: keep last value */
    }
  }, [me?.user.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return <NotifContext.Provider value={{ unread, refresh, setUnread }}>{children}</NotifContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotifContext);
  if (!ctx) throw new Error('useNotifications must be used inside NotificationsProvider');
  return ctx;
}
