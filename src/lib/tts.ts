const LANG_MAP: Record<string, string> = {
  zh: 'zh-CN',
  'zh-Hans': 'zh-CN',
  'zh-Hant': 'zh-TW',
  en: 'en-US',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  ru: 'ru-RU',
  pt: 'pt-PT',
  it: 'it-IT',
  ar: 'ar-SA',
  th: 'th-TH',
  vi: 'vi-VN',
  id: 'id-ID',
  tr: 'tr-TR',
  pl: 'pl-PL',
  nl: 'nl-NL',
  hi: 'hi-IN',
  ms: 'ms-MY',
  uk: 'uk-UA',
  cs: 'cs-CZ',
  sv: 'sv-SE',
  el: 'el-GR',
  he: 'he-IL',
  fa: 'fa-IR',
  hu: 'hu-HU',
  ro: 'ro-RO',
  da: 'da-DK',
  fi: 'fi-FI',
  nb: 'nb-NO',
  no: 'nb-NO',
};

export const isTtsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

let token = 0;

export function stopSpeaking() {
  token++;
  if (isTtsSupported()) window.speechSynthesis.cancel();
}

function chunk(text: string, max = 180): string[] {
  const parts = text.match(/[^。！？；!?;\n.]+[。！？；!?;\n.]*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > max && cur) {
      out.push(cur);
      cur = '';
    }
    cur += p;
    while (cur.length > max) {
      out.push(cur.slice(0, max));
      cur = cur.slice(max);
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** Reads text aloud; returns a function that tells whether this playback is still the active one. */
export function speak(text: string, lang: string, onEnd: (error?: boolean) => void) {
  if (!isTtsSupported()) {
    onEnd(true);
    return;
  }
  stopSpeaking();
  const mine = token;
  const bcp = LANG_MAP[lang] ?? lang;
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(bcp.slice(0, 2).toLowerCase()));
  const pieces = chunk(text).filter((p) => p.trim());
  if (!pieces.length) {
    onEnd();
    return;
  }
  pieces.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = bcp;
    if (voice) u.voice = voice;
    if (i === pieces.length - 1) u.onend = () => token === mine && onEnd();
    u.onerror = (e) => {
      if (token !== mine) return;
      token++;
      onEnd(e.error !== 'canceled' && e.error !== 'interrupted');
    };
    window.speechSynthesis.speak(u);
  });
}
