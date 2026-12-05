import type {DocKind, DocRecord, DocStatus} from '../../types';

export const isActive = (s: DocStatus) => s === 'queued' || s === 'processing';

export const STATUS_LABEL: Record<DocStatus, string> = {
  queued: '排队中',
  processing: '翻译中',
  done: '已完成',
  failed: '失败',
};

export const STATUS_VARIANT: Record<DocStatus, 'neutral' | 'info' | 'success' | 'error'> = {
  queued: 'neutral',
  processing: 'info',
  done: 'success',
  failed: 'error',
};

export const KIND_LABEL: Record<DocKind, string> = {doc: '文档', pdf: 'PDF 链接', web: '网页'};

export const DOC_EXTS = ['txt', 'md', 'srt', 'vtt', 'html', 'htm', 'docx', 'pdf'];
export const SUBTITLE_EXTS = ['srt', 'vtt'];
export const MAX_DOC_BYTES = 20 * 1024 * 1024;
export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

export const NONE = 'none';

export const extOf = (name: string) => {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
};

export const isSubtitleExt = (ext: string) => SUBTITLE_EXTS.includes(ext.replace(/^\./, '').toLowerCase());

export const docTitle = (d: Pick<DocRecord, 'title' | 'sourceName' | 'sourceUrl'>) =>
  d.title || d.sourceName || d.sourceUrl || '未命名文档';

export const formatTime = (ts: number) =>
  new Date(ts).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false});

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : '操作失败,请稍后重试');

export function validateFile(file: File, exts: string[], maxBytes: number): string | null {
  const ext = extOf(file.name);
  if (!exts.includes(ext)) {
    return `不支持的文件格式${ext ? '「.' + ext + '」' : ''},请上传 ${exts.map((e) => '.' + e).join('、')} 文件`;
  }
  if (file.size === 0) return '文件内容为空,请重新选择';
  if (file.size > maxBytes) return `文件大小超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制`;
  return null;
}

export function validateHttpUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return '请输入链接地址';
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return '链接格式不正确,请以 http:// 或 https:// 开头';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '仅支持 http:// 或 https:// 开头的链接';
  return null;
}

export function speechLang(code: string): string | undefined {
  if (!code || code === 'auto') return undefined;
  if (code === 'zh') return 'zh-CN';
  if (code === 'zh-Hant') return 'zh-TW';
  return code;
}
