import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { PopSource } from '../../shared/types';

export interface SessionUser {
  id: string;
  name: string;
  isOwner: boolean;
}
interface SessionInfo {
  setupNeeded: boolean;
  user: SessionUser | null;
  publicUrl: string | null;
  sources: PopSource[];
}
interface SessionCtx extends SessionInfo {
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionCtx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo>({ setupNeeded: false, user: null, publicUrl: null, sources: ['deezer'] });
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      setInfo(await api.get<SessionInfo>('/api/session'));
    } finally {
      setLoading(false);
    }
  }, []);
  const logout = useCallback(async () => {
    await api.post('/api/logout');
    await refresh();
  }, [refresh]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return <Ctx.Provider value={{ ...info, loading, refresh, logout }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error('SessionProvider missing');
  return c;
}
