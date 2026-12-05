export type Measure = (text: string, fontSize: number) => number;

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff]/;
const RTL_RE = /[\u0590-\u08ff]/;
const NO_LINE_START = '，。、；：！？）】」』》〉”’,.;:!?)]}%…—';
const NO_LINE_END = '（【「『《〈“‘([{';

export const isCjk = (ch: string) => CJK_RE.test(ch);
export const isRtlText = (s: string) => {
  let rtl = 0;
  let letters = 0;
  for (const ch of s) {
    if (RTL_RE.test(ch)) rtl++;
    if (/\p{L}/u.test(ch)) letters++;
  }
  return letters > 0 && rtl / letters > 0.5;
};

const TOKEN_RE = /\s+|[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff]|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff]+/g;

/** Greedy word-wrap that breaks between CJK characters, keeps closing punctuation off line starts and splits over-long words. */
export function wrapText(text: string, maxWidth: number, fontSize: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const tokens = para.match(TOKEN_RE) ?? [];
    let line = '';
    const push = () => {
      out.push(line.trimEnd());
      line = '';
    };
    for (const tok of tokens) {
      if (/^\s+$/.test(tok)) {
        if (line) line += ' ';
        continue;
      }
      const fits = (s: string) => measure(s.trimEnd(), fontSize) <= maxWidth;
      if (fits(line + tok)) {
        line += tok;
        continue;
      }
      if (line && NO_LINE_START.includes(tok[0]) && tok.length === 1) {
        line += tok;
        continue;
      }
      if (line.trim()) {
        let carry = '';
        const last = line.trimEnd().slice(-1);
        if (NO_LINE_END.includes(last) && line.trimEnd().length > 1) {
          line = line.trimEnd().slice(0, -1);
          carry = last;
        }
        push();
        line = carry;
      }
      if (fits(line + tok)) {
        line += tok;
        continue;
      }
      for (const ch of tok) {
        if (line && !fits(line + ch)) push();
        line += ch;
      }
    }
    if (line.trim() || out.length === 0 || tokens.length === 0) push();
  }
  return out.length ? out : [''];
}

export interface FitResult {
  fontSize: number;
  lines: string[];
  lineHeight: number;
  /** Total height needed by the lines when even the minimum font size does not fit. */
  neededHeight: number;
  overflow: boolean;
}

export function fitText(opts: {
  text: string;
  boxW: number;
  boxH: number;
  measure: Measure;
  minFont?: number;
  maxFont?: number;
  lineHeight?: number;
}): FitResult {
  const {text, boxW, boxH, measure} = opts;
  const lineHeight = opts.lineHeight ?? 1.25;
  const minFont = Math.max(4, Math.floor(opts.minFont ?? 8));
  const maxFont = Math.max(minFont, Math.floor(opts.maxFont ?? boxH));
  const attempt = (fs: number) => {
    const lines = wrapText(text, boxW, fs, measure);
    const widest = Math.max(...lines.map((l) => measure(l, fs)));
    const height = lines.length * fs * lineHeight;
    return {lines, height, ok: height <= boxH && widest <= boxW + 0.5};
  };
  let lo = minFont;
  let hi = maxFont;
  let best = null as null | {fs: number; lines: string[]; height: number};
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = attempt(mid);
    if (r.ok) {
      best = {fs: mid, lines: r.lines, height: r.height};
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best) return {fontSize: best.fs, lines: best.lines, lineHeight, neededHeight: best.height, overflow: false};
  const r = attempt(minFont);
  return {fontSize: minFont, lines: r.lines, lineHeight, neededHeight: r.height, overflow: true};
}

/** Guess the original font size from the amount of source text that filled the box. */
export function estimateSourceFontSize(src: string, w: number, h: number): number {
  let em = 0;
  for (const ch of src) em += isCjk(ch) ? 1 : /\s/.test(ch) ? 0.3 : 0.55;
  if (em <= 0) return h;
  return Math.sqrt((0.85 * w * h) / (em * 1.2));
}
