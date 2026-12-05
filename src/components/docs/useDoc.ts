import {useCallback, useEffect, useRef, useState} from 'react';
import {api, ApiError} from '../../api';
import type {DocRecord, Paragraph} from '../../types';
import {isActive} from './labels';

const POLL_MS = 1000;

function merge(prev: Paragraph[], next: Paragraph[], pending: Map<number, string>): Paragraph[] {
  let same = prev.length === next.length;
  const out = next.map((p, i) => {
    const override = pending.get(p.index);
    const q = override === undefined ? p : {...p, dst: override};
    const old = prev[i];
    if (old && old.index === q.index && old.src === q.src && old.dst === q.dst && old.meta?.time === q.meta?.time) return old;
    same = false;
    return q;
  });
  return same ? prev : out;
}

export function useDoc(id: string | null | undefined, enabled = true) {
  const [doc, setDoc] = useState<DocRecord | null>(null);
  const [paragraphs, setParagraphs] = useState<Paragraph[]>([]);
  const [loading, setLoading] = useState(!!id);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const pending = useRef(new Map<number, string>());
  const inflight = useRef(false);
  const gen = useRef(0);

  const load = useCallback(
    async (silent: boolean) => {
      if (!id || !enabled) return;
      if (inflight.current && silent) return;
      const my = gen.current;
      inflight.current = true;
      try {
        const r = await api.doc(id);
        if (my !== gen.current) return;
        setDoc(r.doc);
        setParagraphs((prev) => merge(prev, r.paragraphs, pending.current));
        setError(null);
      } catch (e) {
        if (my !== gen.current) return;
        if (!silent) setError(e instanceof Error ? e : new Error('加载失败'));
      } finally {
        if (my === gen.current) {
          inflight.current = false;
          if (!silent) setLoading(false);
        }
      }
    },
    [id, enabled],
  );

  useEffect(() => {
    gen.current++;
    inflight.current = false;
    pending.current.clear();
    setDoc(null);
    setParagraphs([]);
    setError(null);
    setLoading(!!id && enabled);
    void load(false);
    return () => {
      gen.current++;
    };
  }, [id, enabled, load]);

  const active = !!doc && isActive(doc.status);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(t);
  }, [active, load]);

  /** Optimistic: updates local state at once and restores the previous text when the request fails. */
  const editParagraph = useCallback(
    async (index: number, dst: string) => {
      if (!id) return;
      let prevDst = '';
      pending.current.set(index, dst);
      setParagraphs((list) =>
        list.map((p) => {
          if (p.index !== index) return p;
          prevDst = p.dst;
          return {...p, dst};
        }),
      );
      try {
        await api.editParagraph(id, index, dst);
      } catch (e) {
        setParagraphs((list) => list.map((p) => (p.index === index ? {...p, dst: prevDst} : p)));
        throw e;
      } finally {
        pending.current.delete(index);
      }
    },
    [id],
  );

  return {doc, setDoc, paragraphs, loading, error, reload: () => load(true), editParagraph};
}
