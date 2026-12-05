import {api} from '../api';
import type {Region} from '../types';
import type {OcrProgress} from './ocr';
import {recognizeBlocks} from './ocr-engine';

export interface TranslateOpts {
  from: string;
  to: string;
  model?: string;
  engineId?: string;
  glossaryId?: string;
  styleId?: string;
}

export const BATCH_SIZE = 40;

export async function translateTexts(texts: string[], opts: TranslateOpts, onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const out: string[] = [];
  onProgress?.(0, texts.length);
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const chunk = texts.slice(i, i + BATCH_SIZE);
    const r = await api.translateBatch({
      texts: chunk,
      from: opts.from,
      to: opts.to,
      model: opts.model || undefined,
      engineId: opts.engineId || undefined,
      glossaryId: opts.glossaryId || undefined,
      styleId: opts.styleId || undefined,
    });
    chunk.forEach((_, j) => out.push(r.translations[j] ?? ''));
    onProgress?.(Math.min(texts.length, i + chunk.length), texts.length);
  }
  return out;
}

/** OCR an image and return empty-translation regions. */
export async function ocrRegions(
  image: Blob | string,
  from: string,
  onProgress?: (p: OcrProgress) => void,
  onNotice?: (message: string) => void,
): Promise<Region[]> {
  const {blocks, notice} = await recognizeBlocks(image, from, onProgress);
  if (notice) onNotice?.(notice);
  return blocks.map((b) => ({x: b.bbox.x, y: b.bbox.y, w: b.bbox.w, h: b.bbox.h, src: b.text, dst: ''}));
}

/** Translates the regions at the given indices (all by default) and returns a new array. */
export async function translateRegions(
  regions: Region[],
  opts: TranslateOpts,
  indices?: number[],
  onProgress?: (done: number, total: number) => void,
): Promise<Region[]> {
  const idx = (indices ?? regions.map((_, i) => i)).filter((i) => regions[i]?.src.trim());
  if (!idx.length) return regions;
  const dst = await translateTexts(
    idx.map((i) => regions[i].src),
    opts,
    onProgress,
  );
  const next = regions.slice();
  idx.forEach((i, k) => (next[i] = {...next[i], dst: dst[k]}));
  return next;
}
