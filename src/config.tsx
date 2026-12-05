import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {useNotify} from './lib/notice';
import {api} from './api';

type Config = Awaited<ReturnType<typeof api.config>>;

const Ctx = createContext<Config | null>(null);

export function ConfigProvider({children}: {children: ReactNode}) {
  const [config, setConfig] = useState<Config | null>(null);
  const notify = useNotify();
  useEffect(() => {
    api.config().then(setConfig, (e) => notify.error(`无法连接本地服务:${e.message}。请确认后端已启动(pnpm dev)。`));
  }, [notify]);
  if (!config) return null;
  return <Ctx.Provider value={config}>{children}</Ctx.Provider>;
}

export function useConfig(): Config {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfig outside provider');
  return c;
}

export function langName(languages: {code: string; nameZh: string}[], code: string) {
  if (code === 'auto') return '自动识别';
  return languages.find((l) => l.code === code)?.nameZh ?? code;
}
