import {useCallback, useEffect, useRef, useState} from 'react';
import {api, ApiError, translateStream} from '../../api';
import {useAuth} from '../../auth';
import type {ModelOption} from '../../types';
import {errorMessage, guessLang, isAbortError, isUrlText} from '../../lib/format';
import type {ModelResult} from './MultiModelResults';

export interface Out {
  phase: 'idle' | 'loading' | 'done' | 'error';
  text: string;
  src: string;
  from: string;
  to: string;
  detected: string | null;
  edited: boolean;
}

const IDLE: Out = {phase: 'idle', text: '', src: '', from: 'auto', to: 'en', detected: null, edited: false};

interface Options {
  text: string;
  from: string;
  to: string;
  model: string;
  engineId: string;
  styleId: string;
  glossaryId: string;
  multi: boolean;
  models: ModelOption[];
  setTo: (code: string) => void;
  setDetected: (code: string | null) => void;
}

/** Debounced auto-translation plus explicit runs, for one model (streamed) or every model at once. */
export function useTextTranslation(opts: Options) {
  const {text, from, to, model, engineId, styleId, glossaryId, multi, models, setTo, setDetected} = opts;
  const {ready, requireLogin} = useAuth();
  const [out, setOut] = useState<Out>(IDLE);
  const [multiRes, setMultiRes] = useState<Record<string, ModelResult | undefined>>({});
  const [banner, setBanner] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const lastTextRef = useRef(text);
  const latest = useRef(opts);
  latest.current = opts;
  const requireLoginRef = useRef(requireLogin);
  requireLoginRef.current = requireLogin;

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current++;
  }, []);

  const reset = useCallback(() => {
    cancel();
    setOut(IDLE);
    setMultiRes({});
    setBanner(null);
  }, [cancel]);

  const handleFailure = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) requireLoginRef.current();
    setBanner(errorMessage(e, '翻译失败,请稍后重试'));
  }, []);

  const runSingle = useCallback(
    async (p: Options, src: string) => {
      cancel();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const id = runIdRef.current;
      let acc = '';
      setBanner(null);
      setMultiRes({});
      setOut({phase: 'loading', text: '', src, from: p.from, to: p.to, detected: null, edited: false});
      try {
        const meta = await translateStream(
          {text: src, from: p.from, to: p.to, model: p.model || undefined, engineId: p.engineId || undefined, styleId: p.styleId || undefined, glossaryId: p.glossaryId || undefined},
          (d) => {
            if (runIdRef.current !== id) return;
            acc += d;
            const snapshot = acc;
            setOut((o) => ({...o, text: snapshot}));
          },
          ctrl.signal,
        );
        if (runIdRef.current !== id) return;
        const det = p.from === 'auto' && meta.from && meta.from !== 'auto' ? meta.from : null;
        setOut((o) => ({...o, phase: 'done', text: acc, detected: det}));
        if (det) {
          setDetected(det);
          if (det === latest.current.to) setTo(det === 'zh' ? 'en' : 'zh');
        }
      } catch (e) {
        if (runIdRef.current !== id || isAbortError(e)) return;
        setOut((o) => ({...o, phase: 'error'}));
        handleFailure(e);
      }
    },
    [cancel, handleFailure, setDetected, setTo],
  );

  const runMulti = useCallback(
    async (p: Options, src: string) => {
      cancel();
      const id = runIdRef.current;
      setBanner(null);
      setOut(IDLE);
      setMultiRes(Object.fromEntries(p.models.map((m) => [m.id, {phase: 'loading', text: ''} as ModelResult])));
      let firstError: unknown = null;
      await Promise.all(
        p.models.map(async (m) => {
          try {
            const r = await api.translate({text: src, from: p.from, to: p.to, model: m.id, engineId: p.engineId || undefined, styleId: p.styleId || undefined, glossaryId: p.glossaryId || undefined});
            if (runIdRef.current !== id) return;
            setMultiRes((prev) => ({...prev, [m.id]: {phase: 'done', text: r.translation}}));
            if (p.from === 'auto' && r.from && r.from !== 'auto') setDetected(r.from);
          } catch (e) {
            if (runIdRef.current !== id) return;
            firstError ??= e;
            setMultiRes((prev) => ({...prev, [m.id]: {phase: 'error', text: '', error: errorMessage(e, '翻译失败')}}));
          }
        }),
      );
      if (runIdRef.current === id && firstError) handleFailure(firstError);
    },
    [cancel, handleFailure, setDetected],
  );

  const start = useCallback(() => {
    const p = latest.current;
    const src = p.text;
    if (!src.trim()) return;
    if (p.from === 'auto') {
      const g = guessLang(src);
      if (g && g !== 'en' && g === p.to) {
        setTo(p.to === 'zh' ? 'en' : 'zh');
        return;
      }
    }
    void (p.multi ? runMulti(p, src) : runSingle(p, src));
  }, [runMulti, runSingle, setTo]);

  useEffect(() => {
    if (!ready) return;
    const t = text.trim();
    if (!t || isUrlText(t)) {
      reset();
      if (!t) setDetected(null);
      lastTextRef.current = text;
      return;
    }
    const delay = lastTextRef.current === text ? 40 : 600;
    lastTextRef.current = text;
    timerRef.current = window.setTimeout(start, delay);
    return () => {
      window.clearTimeout(timerRef.current);
      cancel();
    };
  }, [ready, text, from, to, model, engineId, styleId, glossaryId, multi, models, start, cancel, reset, setDetected]);

  const translateNow = useCallback(() => {
    if (!latest.current.text.trim()) return;
    window.clearTimeout(timerRef.current);
    start();
  }, [start]);

  useEffect(
    () => () => {
      cancel();
      window.clearTimeout(timerRef.current);
    },
    [cancel],
  );

  const applyEdit = useCallback((value: string) => setOut((o) => ({...o, text: value, edited: value !== o.text || o.edited})), []);

  return {out, multiRes, banner, setBanner, translateNow, reset, applyEdit};
}
