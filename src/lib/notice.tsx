import {useMemo, useRef, type ReactNode} from 'react';
import {useToast} from '@astryxdesign/core/Toast';

interface NoticeOptions {
  /** Trailing action such as a retry button; the toast then stays until it is dismissed. */
  action?: ReactNode;
}

/**
 * The one way the app tells the user something: every error, success and hint is a Toast, never markup in the page.
 * Errors stay until dismissed, infos hide on their own; the same message shown twice is merged into one toast.
 * The returned object is stable, so it is safe in effect dependency lists.
 */
export function useNotify() {
  const showToast = useToast();
  const ref = useRef(showToast);
  ref.current = showToast;
  return useMemo(() => {
    const send = (type: 'info' | 'error', body: string, o?: NoticeOptions) =>
      ref.current({body, type, uniqueID: `${type}:${body}`, endContent: o?.action, ...(o?.action ? {isAutoHide: false} : {})});
    return {
      error: (body: string, o?: NoticeOptions) => send('error', body, o),
      info: (body: string, o?: NoticeOptions) => send('info', body, o),
    };
  }, []);
}
