import {useEffect, useState} from 'react';
import {getCurrentWindow} from '@tauri-apps/api/window';

/** True inside the desktop shell, whose window has no system title bar. In a browser the page has nothing to draw. */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const icon = {width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none', stroke: 'currentColor', strokeWidth: 1, 'aria-hidden': true} as const;

/** Stand-in for the system title bar: an empty drag strip with the three window buttons at the right edge. */
export function TitleBar() {
  const [isMaximized, setMaximized] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    const sync = () => void win.isMaximized().then(setMaximized);
    sync();
    const unlisten = win.onResized(sync);
    return () => void unlisten.then((off) => off());
  }, []);
  const win = getCurrentWindow();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <button type="button" className="titlebar-btn" aria-label="最小化" onClick={() => void win.minimize()}>
        <svg {...icon}><path d="M0 5.5h10" /></svg>
      </button>
      <button type="button" className="titlebar-btn" aria-label={isMaximized ? '还原' : '最大化'} onClick={() => void win.toggleMaximize()}>
        {isMaximized ? (
          <svg {...icon}><path d="M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z" /></svg>
        ) : (
          <svg {...icon}><path d="M.5.5h9v9h-9z" /></svg>
        )}
      </button>
      <button type="button" className="titlebar-btn titlebar-close" aria-label="关闭" onClick={() => void win.close()}>
        <svg {...icon}><path d="M0 0l10 10M10 0L0 10" /></svg>
      </button>
    </header>
  );
}
