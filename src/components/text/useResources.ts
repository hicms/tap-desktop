import {useCallback, useEffect, useMemo, useState} from 'react';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {useConfig} from '../../config';
import type {Glossary, StyleItem} from '../../types';

type CommonGlossary = Awaited<ReturnType<typeof api.commonGlossaries>>['items'][number];

/** Styles and glossaries available to the current user (guests only get the built-in styles). */
export function useTranslateResources() {
  const {user} = useAuth();
  const {builtinStyles} = useConfig();
  const [userStyles, setUserStyles] = useState<StyleItem[]>([]);
  const [glossaries, setGlossaries] = useState<Glossary[]>([]);
  const [common, setCommon] = useState<CommonGlossary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const userId = user?.id ?? null;

  const reload = useCallback(async () => {
    if (!userId) return;
    const [s, g, c] = await Promise.allSettled([api.styles(), api.glossaries(), api.commonGlossaries()]);
    if (s.status === 'fulfilled') setUserStyles(s.value.items);
    if (g.status === 'fulfilled') setGlossaries(g.value.items);
    if (c.status === 'fulfilled') setCommon(c.value.items);
    setLoaded(true);
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setUserStyles([]);
      setGlossaries([]);
      setCommon([]);
      setLoaded(false);
      return;
    }
    void reload();
  }, [userId, reload]);

  const styles = useMemo(() => {
    const seen = new Set(builtinStyles.map((s) => s.id));
    return [...builtinStyles, ...userStyles.filter((s) => !seen.has(s.id))];
  }, [builtinStyles, userStyles]);

  return {styles, glossaries, common, loaded, reload};
}
