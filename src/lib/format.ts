import {ApiError} from '../api';

export function excerpt(s: string, max = 160): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API is unavailable on insecure origins; fall back to execCommand.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {}
    ta.remove();
    return ok;
  }
}

export const isUrlText = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

export const isAbortError = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function errorMessage(e: unknown, fallback = '请求失败,请稍后重试'): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

/** Cheap script-based guess of the language of a text; null when it has no letters. */
export function guessLang(text: string): string | null {
  const sample = text.slice(0, 400);
  let han = 0;
  let kana = 0;
  let hangul = 0;
  let cyrillic = 0;
  let arabic = 0;
  let thai = 0;
  let latin = 0;
  for (const ch of sample) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) han++;
    else if (c >= 0x3040 && c <= 0x30ff) kana++;
    else if (c >= 0xac00 && c <= 0xd7af) hangul++;
    else if (c >= 0x0400 && c <= 0x04ff) cyrillic++;
    else if (c >= 0x0600 && c <= 0x06ff) arabic++;
    else if (c >= 0x0e00 && c <= 0x0e7f) thai++;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f)) latin++;
  }
  const best = Math.max(han + kana, hangul, cyrillic, arabic, thai, latin);
  if (best === 0) return null;
  if (best === han + kana) return kana > 0 ? 'ja' : 'zh';
  if (best === hangul) return 'ko';
  if (best === cyrillic) return 'ru';
  if (best === arabic) return 'ar';
  if (best === thai) return 'th';
  return 'en';
}
