import {api, ApiError} from '../api';
import {canvasToBlob, loadImageSource} from './image-utils';
import {groupLines, recognize, type OcrLine, type OcrProgress, type TextBlock} from './ocr';

export type OcrEngine = 'paddle' | 'tesseract';

export const OCR_ENGINE_KEY = 'yiyi.pref.ocrEngine';
export const DEFAULT_OCR_ENGINE: OcrEngine = 'paddle';

export const getOcrEngine = (): OcrEngine => (localStorage.getItem(OCR_ENGINE_KEY) === 'tesseract' ? 'tesseract' : DEFAULT_OCR_ENGINE);

/**
 * PP-OCRv6 reads Chinese, Japanese and Latin-script text. Its dictionary has no Vietnamese tone marks, Cyrillic,
 * Hangul, Arabic or Indic scripts, so those languages go to tesseract.
 */
const PADDLE_LANGS = new Set(['auto', 'zh', 'zh-Hant', 'zh-TW', 'yue', 'en', 'ja', 'fr', 'pt', 'es', 'tr', 'it', 'de', 'ms', 'id', 'tl', 'pl', 'cs', 'nl']);

const MAX_SIDE = 4096;
const MAX_UPLOAD = 14 * 1024 * 1024;
const MIN_CONFIDENCE = 30;

export interface RecognizeResult {
  blocks: TextBlock[];
  engine: OcrEngine;
  /** Why the preferred engine was not used. */
  notice?: string;
}

type Source = Blob | HTMLCanvasElement | string;

async function encodeForUpload(image: Source): Promise<{blob: Blob; sentWidth: number; origWidth: number; origHeight: number}> {
  let canvas: HTMLCanvasElement;
  let origWidth: number;
  let origHeight: number;
  if (image instanceof HTMLCanvasElement) {
    origWidth = image.width;
    origHeight = image.height;
    canvas = image;
  } else {
    const img = await loadImageSource(image);
    try {
      origWidth = img.width;
      origHeight = img.height;
      const scale = Math.min(1, MAX_SIDE / Math.max(origWidth, origHeight));
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(origWidth * scale));
      canvas.height = Math.max(1, Math.round(origHeight * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img.source, 0, 0, canvas.width, canvas.height);
    } finally {
      img.close();
    }
  }
  let blob = await canvasToBlob(canvas);
  if (blob.size > MAX_UPLOAD) blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
  return {blob, sentWidth: canvas.width, origWidth, origHeight};
}

async function recognizeWithPaddle(image: Source, onProgress?: (p: OcrProgress) => void): Promise<TextBlock[]> {
  onProgress?.({stage: 'recognizing', progress: 0, message: '正在识别文字…'});
  const {blob, sentWidth, origWidth, origHeight} = await encodeForUpload(image);
  const res = await api.ocr(blob);
  // The engine reports the size it saw; boxes are scaled from that to the original image.
  const k = origWidth / (res.width > 0 ? res.width : sentWidth);
  const lines: OcrLine[] = res.lines.map((l) => ({
    text: l.text,
    confidence: l.confidence,
    bbox: {x: l.x * k, y: l.y * k, w: l.w * k, h: l.h * k},
  }));
  return groupLines(lines, {minConfidence: MIN_CONFIDENCE}).map((b) => ({
    ...b,
    bbox: {
      x: Math.max(0, Math.round(b.bbox.x)),
      y: Math.max(0, Math.round(b.bbox.y)),
      w: Math.min(origWidth, Math.round(b.bbox.w)),
      h: Math.min(origHeight, Math.round(b.bbox.h)),
    },
  }));
}

/** OCR with the engine chosen in the settings; falls back to tesseract when PP-OCRv6 cannot be used. */
export async function recognizeBlocks(image: Source, from: string, onProgress?: (p: OcrProgress) => void): Promise<RecognizeResult> {
  let notice: string | undefined;
  if (getOcrEngine() === 'paddle') {
    if (!PADDLE_LANGS.has(from)) {
      notice = '默认识别引擎不支持这种语言,本次改用 Tesseract 识别';
    } else {
      try {
        return {blocks: await recognizeWithPaddle(image, onProgress), engine: 'paddle'};
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) throw e;
        notice = `默认识别引擎出错(${e instanceof Error ? e.message : String(e)}),已改用 Tesseract 识别`;
      }
    }
  }
  return {blocks: await recognize(image, [from], onProgress), engine: 'tesseract', notice};
}
