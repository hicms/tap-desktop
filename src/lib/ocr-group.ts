export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrLine {
  text: string;
  bbox: Box;
  confidence: number;
}

export interface TextBlock extends OcrLine {
  lineCount: number;
}

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff]/;
const CJK_GAP_RE = /([\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff])[ \t]+(?=[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af\u3040-\u30ff])/g;

const CJK_CLASS = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f\\uac00-\\ud7af\\u3040-\\u30ff';
const CJK_BEFORE_PUNCT_RE = new RegExp(`([${CJK_CLASS}])\\s+(?=[^\\p{L}\\p{N}\\s])`, 'gu');
const PUNCT_BEFORE_CJK_RE = new RegExp(`([^\\p{L}\\p{N}\\s])\\s+(?=[${CJK_CLASS}])`, 'gu');

export const cleanLineText = (t: string) =>
  t.replace(/\s+/g, ' ').trim().replace(CJK_GAP_RE, '$1').replace(CJK_BEFORE_PUNCT_RE, '$1').replace(PUNCT_BEFORE_CJK_RE, '$1');

export const meaningfulCount = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

function joinText(a: string, b: string) {
  if (/[a-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  const l = a.slice(-1);
  const r = b[0];
  if (CJK_RE.test(l) || CJK_RE.test(r)) return a + b;
  return a + ' ' + b;
}

interface Group {
  lines: OcrLine[];
  bbox: Box;
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y};
};

/** Joins lines stacked on top of each other with similar height and alignment into one block. */
export function groupLines(input: OcrLine[], opts: {minConfidence?: number} = {}): TextBlock[] {
  const minConf = opts.minConfidence ?? 50;
  const lines = input
    .map((l) => ({...l, text: cleanLineText(l.text)}))
    .filter((l) => l.confidence >= minConf && meaningfulCount(l.text) >= 1 && l.bbox.w > 0 && l.bbox.h > 0)
    .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);

  const groups: Group[] = [];
  for (const line of lines) {
    const b = line.bbox;
    let best: Group | null = null;
    let bestGap = Infinity;
    for (const g of groups) {
      const last = g.lines[g.lines.length - 1].bbox;
      const hMin = Math.min(last.h, b.h);
      const hMax = Math.max(last.h, b.h);
      if (hMin / hMax < 0.62) continue;
      const gap = b.y - (last.y + last.h);
      if (gap < -0.25 * hMax || gap > 0.9 * hMax) continue;
      if (b.y + b.h / 2 <= last.y + last.h) continue;
      const overlap = Math.min(last.x + last.w, b.x + b.w) - Math.max(last.x, b.x);
      if (overlap < 0.3 * Math.min(last.w, b.w)) continue;
      const leftOk = Math.abs(b.x - last.x) <= 2 * hMax;
      const centerOk = Math.abs(b.x + b.w / 2 - (last.x + last.w / 2)) <= 1.2 * hMax;
      if (!leftOk && !centerOk) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = g;
      }
    }
    if (best) {
      best.lines.push(line);
      best.bbox = union(best.bbox, b);
    } else groups.push({lines: [line], bbox: {...b}});
  }

  return groups
    .map((g): TextBlock => {
      const text = g.lines.map((l) => l.text).reduce((acc, t) => joinText(acc, t));
      const weight = g.lines.reduce((s, l) => s + Math.max(1, l.text.length), 0);
      const confidence = g.lines.reduce((s, l) => s + l.confidence * Math.max(1, l.text.length), 0) / weight;
      return {text, bbox: g.bbox, confidence, lineCount: g.lines.length};
    })
    .filter((b) => meaningfulCount(b.text) >= 2)
    .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);
}
