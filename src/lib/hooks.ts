import {useCallback, useEffect, useLayoutEffect, useState, type RefObject} from 'react';

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Seconds-left counter that ticks down once per second; call the setter to start a countdown. */
export function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return [left, setLeft] as const;
}

/**
 * Rows for a textarea that exactly fills its pane's content area (`box`, whose height must not depend on the field). Longer text scrolls inside the field.
 * Re-measured whenever the box resizes, and when `remeasureOn` changes (for a field that is not always mounted).
 */
export function useFillRows(box: RefObject<HTMLElement | null>, ref: RefObject<HTMLTextAreaElement | null>, minRows: number, remeasureOn?: unknown) {
  const [rows, setRows] = useState(minRows);
  const measure = useCallback(() => {
    const area = box.current;
    const el = ref.current;
    const stack = area?.firstElementChild as HTMLElement | null;
    const field = stack?.lastElementChild as HTMLElement | null;
    if (!area || !el || !stack || !field) return;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 24;
    const spacing = getComputedStyle(stack);
    const available = area.clientHeight - parseFloat(spacing.paddingTop) - parseFloat(spacing.paddingBottom);
    const previous = el.rows;
    el.rows = 1;
    const oneRow = field.getBoundingClientRect().height;
    el.rows = previous;
    setRows(Math.max(minRows, Math.floor((available - oneRow) / lineHeight) + 1));
  }, [box, ref, minRows]);

  useLayoutEffect(measure, [measure, remeasureOn]);
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [box, measure]);
  return rows;
}
