import {groupLines, meaningfulCount, cleanLineText, type Box, type OcrLine, type TextBlock} from './ocr-group';
import {loadImageSource} from './image-utils';

export type {Box, OcrLine, TextBlock};
export {groupLines};

export interface OcrProgress {
  stage: 'loading' | 'recognizing';
  /** 0..1 */
  progress: number;
  message: string;
}

const LANG_MAP: Record<string, string> = {
  en: 'eng',
  zh: 'chi_sim',
  'zh-Hant': 'chi_tra',
  'zh-TW': 'chi_tra',
  ja: 'jpn',
  ko: 'kor',
  fr: 'fra',
  de: 'deu',
  es: 'spa',
  ru: 'rus',
  it: 'ita',
  pt: 'por',
  ar: 'ara',
  th: 'tha',
  vi: 'vie',
  id: 'ind',
  ms: 'msa',
  tr: 'tur',
  pl: 'pol',
  nl: 'nld',
  uk: 'ukr',
  cs: 'ces',
  hi: 'hin',
  he: 'heb',
  el: 'ell',
  sv: 'swe',
  da: 'dan',
  fi: 'fin',
  hu: 'hun',
  ro: 'ron',
  bg: 'bul',
  fa: 'fas',
  bn: 'ben',
  km: 'khm',
  my: 'mya',
  ta: 'tam',
  te: 'tel',
  ur: 'urd',
  kk: 'kaz',
  mn: 'mon',
  ug: 'uig',
};

export const MAX_OCR_SIDE = 2400;
const MIN_OCR_SIDE = 900;

/** Maps our language codes to a tesseract language string such as "eng+chi_sim". */
export function toTesseractLangs(langs: string[]): string {
  const out: string[] = [];
  const add = (c: string) => out.includes(c) || out.push(c);
  for (const l of langs.length ? langs : ['auto']) {
    if (l === 'auto') {
      add('eng');
      add('chi_sim');
    } else if (LANG_MAP[l]) add(LANG_MAP[l]);
  }
  if (!out.length) add('eng');
  if (out.length === 1 && out[0] !== 'eng') add('eng');
  return out.join('+');
}

const LOAD_FAIL = '识别模型加载失败:首次使用需要联网下载语言数据,请检查网络连接后重试';

type TWorker = {
  recognize: (img: unknown, opts?: object, out?: object) => Promise<{data: {blocks: any[] | null}}>;
  reinitialize: (langs: string) => Promise<unknown>;
  terminate: () => Promise<unknown>;
};

let worker: TWorker | null = null;
let workerLangs = '';
let creating: Promise<TWorker> | null = null;
let emit: ((p: OcrProgress) => void) | null = null;
let chain: Promise<unknown> = Promise.resolve();
let holders = 0;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

function logger(m: {status?: string; progress?: number}) {
  if (!emit) return;
  const status = m.status ?? '';
  const progress = Math.max(0, Math.min(1, m.progress ?? 0));
  if (status === 'recognizing text') emit({stage: 'recognizing', progress, message: '正在识别文字…'});
  else if (status.includes('loading language')) emit({stage: 'loading', progress, message: `正在加载识别模型… ${Math.round(progress * 100)}%`});
  else emit({stage: 'loading', progress: 0, message: '正在加载识别模型…'});
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function resetWorker() {
  const w = worker;
  worker = null;
  workerLangs = '';
  creating = null;
  try {
    await w?.terminate();
  } catch {
    /* already gone */
  }
}

async function getWorker(langs: string): Promise<TWorker> {
  if (creating) await creating.catch(() => {});
  if (worker && workerLangs === langs) return worker;
  try {
    if (worker) {
      await withTimeout(worker.reinitialize(langs), 240_000);
      workerLangs = langs;
      return worker;
    }
    const mod: any = await import('tesseract.js');
    const createWorker = mod.createWorker ?? mod.default?.createWorker;
    creating = withTimeout(createWorker(langs, 1, {logger, errorHandler: () => {}}) as Promise<TWorker>, 240_000);
    const w = await creating;
    worker = w;
    workerLangs = langs;
    creating = null;
    return w;
  } catch (e) {
    await resetWorker();
    throw new Error(LOAD_FAIL);
  }
}

/** Keep the OCR worker alive while a page is mounted; the worker is terminated shortly after the last holder leaves. */
export function acquireOcr(): () => void {
  holders++;
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders--;
    if (holders <= 0) {
      releaseTimer = setTimeout(() => {
        if (holders <= 0) void resetWorker();
      }, 1500);
    }
  };
}

interface Prepared {
  canvas: HTMLCanvasElement;
  scale: number;
  origW: number;
  origH: number;
}

async function prepare(image: Blob | HTMLCanvasElement | string): Promise<Prepared> {
  let source: CanvasImageSource;
  let w: number;
  let h: number;
  let close = () => {};
  if (image instanceof HTMLCanvasElement) {
    source = image;
    w = image.width;
    h = image.height;
  } else {
    const img = await loadImageSource(image);
    source = img.source;
    w = img.width;
    h = img.height;
    close = img.close;
  }
  const maxSide = Math.max(w, h);
  let scale = 1;
  if (maxSide > MAX_OCR_SIDE) scale = MAX_OCR_SIDE / maxSide;
  else if (maxSide < MIN_OCR_SIDE) scale = Math.min(2, MIN_OCR_SIDE / maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  close();
  return {canvas, scale, origW: w, origH: h};
}

/** Runs OCR and returns merged text blocks in the coordinates of the original image. */
export async function recognize(
  image: Blob | HTMLCanvasElement | string,
  langs: string[],
  onProgress?: (p: OcrProgress) => void,
): Promise<TextBlock[]> {
  const run = async (): Promise<TextBlock[]> => {
    const tl = toTesseractLangs(langs);
    emit = onProgress ?? null;
    onProgress?.({stage: 'loading', progress: 0, message: '正在加载识别模型…'});
    try {
      const prepared = await prepare(image);
      const w = await getWorker(tl);
      const res = await w.recognize(prepared.canvas, {}, {blocks: true, text: true});
      const lines: OcrLine[] = [];
      for (const block of res.data.blocks ?? [])
        for (const para of block.paragraphs ?? [])
          for (const line of para.lines ?? []) {
            const text = cleanLineText(line.text ?? '');
            if (meaningfulCount(text) < 1) continue;
            const b = line.bbox;
            const s = prepared.scale;
            lines.push({
              text,
              confidence: line.confidence ?? 0,
              bbox: {x: b.x0 / s, y: b.y0 / s, w: (b.x1 - b.x0) / s, h: (b.y1 - b.y0) / s},
            });
          }
      const blocks = groupLines(lines);
      return blocks.map((b) => ({
        ...b,
        bbox: {
          x: Math.max(0, Math.round(b.bbox.x)),
          y: Math.max(0, Math.round(b.bbox.y)),
          w: Math.min(prepared.origW, Math.round(b.bbox.w)),
          h: Math.min(prepared.origH, Math.round(b.bbox.h)),
        },
      }));
    } finally {
      emit = null;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
