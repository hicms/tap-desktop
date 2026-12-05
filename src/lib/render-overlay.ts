import type {Region} from '../types';
import {estimateSourceFontSize, fitText, isRtlText} from './text-fit';
import {canvasToBlob, loadImageSource} from './image-utils';

export type ViewMode = 'original' | 'translated' | 'compare';

export const FONT_FAMILY = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Hiragino Sans GB","Noto Sans",system-ui,sans-serif';

type RGB = [number, number, number];

/** Most frequent colour (5-bit buckets) of a ring of pixels just outside the box; robust against outlines and gradients. */
function sampleBackground(ctx: CanvasRenderingContext2D, W: number, H: number, x: number, y: number, w: number, h: number): RGB {
  const t = 2;
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(W, Math.ceil(x + w));
  const y1 = Math.min(H, Math.ceil(y + h));
  const strips: [number, number, number, number][] = [
    [x0, y0 - t, x1 - x0, t],
    [x0, y1, x1 - x0, t],
    [x0 - t, y0, t, y1 - y0],
    [x1, y0, t, y1 - y0],
  ];
  const buckets = new Map<number, {n: number; r: number; g: number; b: number}>();
  let total = 0;
  for (const [sx, sy, sw, sh] of strips) {
    const cx = Math.max(0, sx);
    const cy = Math.max(0, sy);
    const cw = Math.min(W, sx + sw) - cx;
    const ch = Math.min(H, sy + sh) - cy;
    if (cw <= 0 || ch <= 0) continue;
    const d = ctx.getImageData(cx, cy, cw, ch).data;
    const step = Math.max(1, Math.floor(cw * ch / 400));
    for (let i = 0; i < cw * ch; i += step) {
      const o = i * 4;
      if (d[o + 3] < 8) continue;
      const key = ((d[o] >> 3) << 10) | ((d[o + 1] >> 3) << 5) | (d[o + 2] >> 3);
      const e = buckets.get(key);
      if (e) {
        e.n++;
        e.r += d[o];
        e.g += d[o + 1];
        e.b += d[o + 2];
      } else buckets.set(key, {n: 1, r: d[o], g: d[o + 1], b: d[o + 2]});
      total++;
    }
  }
  if (!total) {
    const d = ctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    return [d[0] ?? 255, d[1] ?? 255, d[2] ?? 255];
  }
  let best: {n: number; r: number; g: number; b: number} | null = null;
  for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
  return [Math.round(best!.r / best!.n), Math.round(best!.g / best!.n), Math.round(best!.b / best!.n)];
}

const luminance = ([r, g, b]: RGB) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** Draws the source image and paints every translated region over it. The canvas takes the image's natural size. */
export function drawOverlay(canvas: HTMLCanvasElement, source: CanvasImageSource, W: number, H: number, regions: Region[]) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', {willReadFrequently: true})!;
  ctx.drawImage(source, 0, 0, W, H);
  const todo = regions.filter((r) => r.dst.trim() && r.w > 0 && r.h > 0);
  const bgs = todo.map((r) => {
    const pad = Math.min(6, Math.max(2, r.h * 0.1));
    return sampleBackground(ctx, W, H, r.x - pad - 1, r.y - pad - 1, r.w + 2 * pad + 2, r.h + 2 * pad + 2);
  });
  todo.forEach((r, i) => {
    const bg = bgs[i];
    const dark = luminance(bg) < 0.55;
    const pad = Math.min(6, Math.max(2, r.h * 0.1));
    const boxX = r.x - pad;
    const boxW = r.w + 2 * pad;
    const innerW = Math.max(4, r.w);
    const innerH = Math.max(4, r.h);
    const measure = (t: string, fs: number) => {
      ctx.font = `500 ${fs}px ${FONT_FAMILY}`;
      return ctx.measureText(t).width;
    };
    const est = estimateSourceFontSize(r.src, innerW, innerH);
    const fit = fitText({
      text: r.dst,
      boxW: innerW,
      boxH: innerH,
      measure,
      minFont: 8,
      maxFont: Math.min(innerH, Math.max(10, est * 1.3), 120),
    });
    const textH = fit.lines.length * fit.fontSize * fit.lineHeight;
    let fillY = r.y - pad;
    let fillH = r.h + 2 * pad;
    if (fit.overflow && textH > innerH) {
      const grow = textH - innerH;
      fillY = Math.max(0, fillY - grow / 2);
      fillH = Math.min(H - fillY, fillH + grow);
    }
    ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    ctx.fillRect(boxX, fillY, boxW, fillH);
    ctx.fillStyle = dark ? '#ffffff' : '#141414';
    ctx.font = `500 ${fit.fontSize}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    const rtl = isRtlText(r.dst);
    const center = r.w < W * 0.45 || fit.lines.length === 1;
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = center ? 'center' : rtl ? 'right' : 'left';
    const lineH = fit.fontSize * fit.lineHeight;
    const top = fillY + (fillH - fit.lines.length * lineH) / 2;
    const tx = center ? r.x + r.w / 2 : rtl ? r.x + r.w : r.x;
    fit.lines.forEach((line, li) => ctx.fillText(line, tx, top + lineH * (li + 0.5), Math.max(innerW, boxW)));
  });
}

export function drawOriginal(canvas: HTMLCanvasElement, source: CanvasImageSource, W: number, H: number) {
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d')!.drawImage(source, 0, 0, W, H);
}

/** Renders the translated image as a PNG for download. */
export async function exportTranslatedBlob(src: Blob | string, W: number, H: number, regions: Region[]): Promise<Blob> {
  const img = await loadImageSource(src);
  try {
    const canvas = document.createElement('canvas');
    drawOverlay(canvas, img.source, W || img.width, H || img.height, regions);
    return await canvasToBlob(canvas);
  } finally {
    img.close();
  }
}
