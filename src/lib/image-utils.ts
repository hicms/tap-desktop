import {saveBlob} from './transport';

export interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const KEEP_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ALL_TYPES = [...KEEP_TYPES, 'image/gif'];

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const baseName = (name: string) => name.replace(/\.[^.\\/]+$/, '');

async function loadViaElement(url: string, revoke: boolean): Promise<LoadedImage> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch {
    throw new Error('图片无法解码,请换一张图片');
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {
      if (revoke) URL.revokeObjectURL(url);
    },
  };
}

/** Decodes a Blob or URL (first frame for animated images) honoring EXIF orientation. */
export async function loadImageSource(src: Blob | string): Promise<LoadedImage> {
  let blob: Blob;
  if (typeof src === 'string') {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`图片加载失败 (${res.status})`);
    blob = await res.blob();
  } else blob = src;
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return {source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close()};
    } catch {
      /* fall through to <img> decoding */
    }
  }
  return loadViaElement(URL.createObjectURL(blob), true);
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('生成图片失败,图片可能过大'))), type, quality);
  });
}

export interface PreparedImage {
  blob: Blob;
  name: string;
  width: number;
  height: number;
}

/** Validates an uploaded file; gif and other formats are flattened to a PNG of the first frame. */
export async function prepareImageFile(file: File): Promise<PreparedImage> {
  const type = file.type || '';
  if (!ALL_TYPES.includes(type)) throw new Error('仅支持 PNG、JPG、WebP、GIF 图片');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片不能超过 15MB');
  const img = await loadImageSource(file);
  try {
    if (KEEP_TYPES.includes(type)) return {blob: file, name: file.name || 'image.png', width: img.width, height: img.height};
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')!.drawImage(img.source, 0, 0);
    const blob = await canvasToBlob(canvas);
    return {blob, name: baseName(file.name || 'image') + '.png', width: img.width, height: img.height};
  } finally {
    img.close();
  }
}

export const imageFilesFrom = (list: ArrayLike<File> | null | undefined) =>
  Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));

export const downloadBlob = saveBlob;

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export const formatTime = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
