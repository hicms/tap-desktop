import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {api} from './api';
import {useAuth} from './auth';
import type {EngineItem} from './types';

interface EnginesState {
  engines: EngineItem[];
  /** False until the first list for the current account has arrived. */
  loaded: boolean;
  reload: () => Promise<void>;
}

const Ctx = createContext<EnginesState | null>(null);

export function EnginesProvider({children}: {children: ReactNode}) {
  const {user} = useAuth();
  const userId = user?.id;
  const [engines, setEngines] = useState<EngineItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    if (!userId) return;
    setEngines((await api.engines()).items);
    setLoaded(true);
  }, [userId]);

  useEffect(() => {
    setEngines([]);
    setLoaded(false);
    if (!userId) return;
    let alive = true;
    api.engines().then(
      (r) => {
        if (!alive) return;
        setEngines(r.items);
        setLoaded(true);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [userId]);

  const value = useMemo(() => ({engines, loaded, reload}), [engines, loaded, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useEngines(): EnginesState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useEngines outside provider');
  return c;
}

/** The id when that engine still exists, otherwise '' (= the account's default engine). */
export function useValidEngineId(id: string | null | undefined): string {
  const {engines} = useEngines();
  return id && engines.some((e) => e.id === id) ? id : '';
}
