import {useCallback, useEffect, useRef, useState} from 'react';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {useConfig} from '../../config';
import {useEngines} from '../../engines';
import type {Glossary, StyleItem} from '../../types';
import {NONE} from './labels';

export interface DocOptionValues {
  from: string;
  to: string;
  model: string;
  /** '' = the account's default engine. */
  engine: string;
  glossary: string;
  style: string;
}

export interface CommonGlossary {
  id: string;
  name: string;
  nameZh: string;
  from: string;
  to: string;
  entryCount: number;
}

export const COMMON_PREFIX = 'common:';

export function useDocOptions(init?: Partial<DocOptionValues>) {
  const {models, builtinStyles} = useConfig();
  const {user} = useAuth();
  const {engines} = useEngines();
  const userId = user?.id;
  const [value, setValue] = useState<DocOptionValues>(() => ({
    from: init?.from ?? 'auto',
    to: init?.to ?? 'zh',
    model: init?.model && models.some((m) => m.id === init.model) ? init.model : (models[0]?.id ?? ''),
    engine: init?.engine ?? '',
    glossary: NONE,
    style: NONE,
  }));
  const [glossaries, setGlossaries] = useState<Glossary[]>([]);
  const [common, setCommon] = useState<CommonGlossary[]>([]);
  const [styles, setStyles] = useState<StyleItem[]>(builtinStyles);
  const glossariesRef = useRef(glossaries);
  glossariesRef.current = glossaries;

  useEffect(() => {
    if (!userId) {
      setGlossaries([]);
      setCommon([]);
      setStyles(builtinStyles);
      return;
    }
    let alive = true;
    api.glossaries().then((r) => alive && setGlossaries(r.items), () => {});
    api.commonGlossaries().then((r) => alive && setCommon(r.items), () => {});
    api.styles().then((r) => alive && setStyles(r.items), () => {});
    return () => {
      alive = false;
    };
  }, [userId, builtinStyles]);

  const patch = useCallback((p: Partial<DocOptionValues>) => setValue((v) => ({...v, ...p})), []);

  /** Turns the UI selection into API params; a common glossary is first copied into the user's own list. */
  const resolve = useCallback(async () => {
    let glossaryId: string | undefined;
    if (value.glossary.startsWith(COMMON_PREFIX)) {
      const id = value.glossary.slice(COMMON_PREFIX.length);
      const c = common.find((x) => x.id === id);
      const existing = c && glossariesRef.current.find((g) => g.name === c.name || g.name === c.nameZh);
      if (existing) glossaryId = existing.id;
      else {
        const r = await api.addCommonGlossary(id);
        glossaryId = r.item.id;
        setGlossaries((prev) => [...prev, r.item]);
      }
    } else if (value.glossary !== NONE) glossaryId = value.glossary;
    return {
      from: value.from,
      to: value.to,
      model: value.model || undefined,
      engineId: engines.some((e) => e.id === value.engine) ? value.engine : undefined,
      glossaryId,
      styleId: value.style !== NONE ? value.style : undefined,
    };
  }, [value, common, engines]);

  return {value, patch, glossaries, common, styles, resolve, isLoggedIn: !!userId};
}

export type DocOptionsState = ReturnType<typeof useDocOptions>;
