import type * as T from './types';
import {apiFetch, fileUrl, filenameFromDisposition, isDesktop, saveBlob, startDownload} from './lib/transport';

const TOKEN_KEY = 'yiyi_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn);
  return () => void unauthorizedListeners.delete(fn);
};

const authHeaders = (): Record<string, string> => {
  const token = getToken();
  return token ? {Authorization: `Bearer ${token}`} : {};
};

async function failure(res: Response, fallback: string): Promise<ApiError> {
  let code = 'error';
  let message = `${fallback} (${res.status})`;
  try {
    const j = await res.json();
    code = j.error?.code ?? code;
    message = j.error?.message ?? message;
  } catch {}
  return new ApiError(res.status, code, message);
}

export async function request<R = any>(method: string, path: string, body?: unknown): Promise<R> {
  const headers = authHeaders();
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await apiFetch('/api' + path, {method, headers, body: payload});
  if (!res.ok) {
    if (res.status === 401) unauthorizedListeners.forEach((fn) => fn());
    throw await failure(res, '请求失败');
  }
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('application/json') ? res.json() : res.text()) as Promise<R>;
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? '?' + s : '';
};

export interface EngineInput {
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  isDefault?: boolean;
}

export interface TranslateParams {
  text: string;
  from: string;
  to: string;
  model?: string;
  engineId?: string;
  styleId?: string;
  glossaryId?: string;
}

/** Streams a translation via SSE. Resolves with the final metadata. */
export async function translateStream(
  params: TranslateParams,
  onDelta: (delta: string) => void,
  signal?: AbortSignal,
): Promise<{from: string; historyId?: string}> {
  const headers = {'Content-Type': 'application/json', ...authHeaders()};
  const res = await apiFetch('/api/translate', {method: 'POST', headers, body: JSON.stringify({...params, stream: true}), signal, stream: true});
  if (!res.ok || !res.body) throw await failure(res, '翻译失败');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let meta: {from: string; historyId?: string} = {from: params.from};
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    buf += dec.decode(value, {stream: true});
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i).trim();
      buf = buf.slice(i + 2);
      if (!chunk.startsWith('data:')) continue;
      const evt = JSON.parse(chunk.slice(5).trim());
      if (evt.error) throw new ApiError(500, 'engine_error', evt.error);
      if (evt.delta) onDelta(evt.delta);
      if (evt.done) meta = {from: evt.from ?? params.from, historyId: evt.historyId};
    }
  }
  return meta;
}

/** Saves a file the server builds (document exports, CSV): a plain download in the browser, a save dialog on the desktop. */
async function downloadFile(path: string, query: Record<string, string | undefined>): Promise<void> {
  if (!isDesktop()) return startDownload('/api' + path + qs({...query, token: getToken()}));
  const res = await apiFetch('/api' + path + qs(query), {headers: authHeaders()});
  if (!res.ok) throw await failure(res, '下载失败');
  const name = filenameFromDisposition(res.headers.get('content-disposition')) ?? 'download';
  await saveBlob(await res.blob(), name);
}

const withUrls = {
  project: <P extends {coverUrl: string | null}>(p: P): P => ({...p, coverUrl: p.coverUrl && fileUrl(p.coverUrl)}),
  page: <P extends {url: string}>(p: P): P => ({...p, url: fileUrl(p.url)}),
};

export const api = {
  config: () =>
    request<{
      languages: T.Language[];
      models: T.ModelOption[];
      builtinStyles: T.StyleItem[];
      glossaryCategories: T.GlossaryCategory[];
    }>('GET', '/config'),

  engines: () => request<{items: T.EngineItem[]}>('GET', '/engines'),
  /** `apiKey` left out or empty keeps the stored key on update. */
  createEngine: (b: EngineInput) => request<{item: T.EngineItem}>('POST', '/engines', b),
  updateEngine: (id: string, b: EngineInput) => request<{item: T.EngineItem}>('PUT', `/engines/${id}`, b),
  deleteEngine: (id: string) => request<{ok: true}>('DELETE', `/engines/${id}`),
  /** Tries the engine as typed in the form; `id` lets an empty key fall back to the stored one. */
  testEngine: (b: {id?: string; baseUrl: string; model: string; apiKey?: string}) => request<{ok: true; sample: string}>('POST', '/engines/test', b),

  sendCode: (target: string, channel: 'sms' | 'email', purpose: 'login' | 'reset' = 'login') =>
    request<{ok: true; hint: string}>('POST', '/auth/send-code', {target, channel, purpose}),
  login: (b: {channel: 'sms' | 'email' | 'password'; account: string; code?: string; password?: string}) =>
    request<{token: string; user: T.User}>('POST', '/auth/login', b),
  resetPassword: (b: {account: string; code: string; password: string}) => request<{ok: true}>('POST', '/auth/reset-password', b),
  logout: () => request<{ok: true}>('POST', '/auth/logout'),
  me: () => request<{user: T.User}>('GET', '/me'),
  updateMe: (b: {nickname?: string}) => request<{user: T.User}>('PATCH', '/me', b),
  setPassword: (b: {oldPassword?: string; password: string}) => request<{ok: true}>('POST', '/me/password', b),
  deleteMe: () => request<{ok: true}>('DELETE', '/me'),

  translate: (b: TranslateParams & {stream?: false}) => request<{translation: string; from: string; model: string; historyId?: string}>('POST', '/translate', b),
  translateBatch: (b: {texts: string[]; from: string; to: string; model?: string; engineId?: string; glossaryId?: string; styleId?: string}) =>
    request<{translations: string[]; from: string}>('POST', '/translate/batch', b),
  explain: (b: {text: string; to: string; engineId?: string}) => request<{markdown: string}>('POST', '/explain', b),
  detect: (text: string) => request<{lang: string}>('POST', '/detect', {text}),

  history: (q: {type?: string; q?: string; page?: number; pageSize?: number}) =>
    request<{items: T.HistoryItem[]; total: number}>('GET', '/history' + qs(q)),
  deleteHistory: (id: string) => request<{ok: true}>('DELETE', `/history/${id}`),
  clearHistory: () => request<{ok: true}>('DELETE', '/history'),
  favorites: (q: {q?: string; page?: number; pageSize?: number}) =>
    request<{items: T.Favorite[]; total: number}>('GET', '/favorites' + qs(q)),
  addFavorite: (b: {src: string; dst: string; from: string; to: string}) => request<{favorite: T.Favorite}>('POST', '/favorites', b),
  deleteFavorite: (id: string) => request<{ok: true}>('DELETE', `/favorites/${id}`),

  styles: () => request<{items: T.StyleItem[]}>('GET', '/styles'),
  createStyle: (b: {name: string; emoji: string; prompt: string}) => request<{item: T.StyleItem}>('POST', '/styles', b),
  updateStyle: (id: string, b: {name: string; emoji: string; prompt: string}) => request<{item: T.StyleItem}>('PUT', `/styles/${id}`, b),
  deleteStyle: (id: string) => request<{ok: true}>('DELETE', `/styles/${id}`),

  glossaries: () => request<{items: T.Glossary[]}>('GET', '/glossaries'),
  createGlossary: (b: {name: string; from: string; to: string; description?: string}) => request<{item: T.Glossary}>('POST', '/glossaries', b),
  updateGlossary: (id: string, b: Partial<{name: string; from: string; to: string; description: string}>) =>
    request<{item: T.Glossary}>('PUT', `/glossaries/${id}`, b),
  deleteGlossary: (id: string) => request<{ok: true}>('DELETE', `/glossaries/${id}`),
  glossaryEntries: (id: string, q: {q?: string; page?: number; pageSize?: number}) =>
    request<{items: T.GlossaryEntry[]; total: number}>('GET', `/glossaries/${id}/entries` + qs(q)),
  addGlossaryEntry: (id: string, b: {src: string; dst: string}) => request<{item: T.GlossaryEntry}>('POST', `/glossaries/${id}/entries`, b),
  updateGlossaryEntry: (id: string, eid: string, b: {src: string; dst: string}) =>
    request<{item: T.GlossaryEntry}>('PUT', `/glossaries/${id}/entries/${eid}`, b),
  deleteGlossaryEntry: (id: string, eid: string) => request<{ok: true}>('DELETE', `/glossaries/${id}/entries/${eid}`),
  importGlossary: (id: string, csv: string) => request<{imported: number}>('POST', `/glossaries/${id}/import`, {csv}),
  exportGlossary: (id: string) => downloadFile(`/glossaries/${id}/export`, {}),
  shareGlossary: (id: string) => request<{code: string}>('POST', `/glossaries/${id}/share`),
  redeemGlossary: (code: string) => request<{item: T.Glossary}>('POST', '/glossaries/redeem', {code}),
  commonGlossaries: () =>
    request<{items: {id: string; name: string; nameZh: string; from: string; to: string; entryCount: number}[]}>('GET', '/glossaries/common'),
  addCommonGlossary: (id: string) => request<{item: T.Glossary}>('POST', `/glossaries/common/${id}/add`),

  createDoc: (file: File, o: {from: string; to: string; model?: string; engineId?: string; glossaryId?: string; styleId?: string}) => {
    const fd = new FormData();
    fd.set('file', file);
    for (const [k, v] of Object.entries(o)) if (v) fd.set(k, v);
    return request<{doc: T.DocRecord}>('POST', '/docs', fd);
  },
  createDocFromUrl: (b: {url: string; kind: 'pdf' | 'web'; from: string; to: string; model?: string; engineId?: string; glossaryId?: string; styleId?: string}) =>
    request<{doc: T.DocRecord}>('POST', '/docs/url', b),
  docs: (q: {kind?: string; q?: string; page?: number; pageSize?: number}) =>
    request<{items: T.DocRecord[]; total: number}>('GET', '/docs' + qs(q)),
  doc: (id: string) => request<{doc: T.DocRecord; paragraphs: T.Paragraph[]}>('GET', `/docs/${id}`),
  retranslateDoc: (id: string, b: {model?: string; engineId?: string; glossaryId?: string; styleId?: string; to?: string}) =>
    request<{doc: T.DocRecord}>('POST', `/docs/${id}/retranslate`, b),
  editParagraph: (id: string, index: number, dst: string) => request<{ok: true}>('PUT', `/docs/${id}/paragraphs/${index}`, {dst}),
  deleteDoc: (id: string) => request<{ok: true}>('DELETE', `/docs/${id}`),
  downloadDoc: (id: string, mode: 'translated' | 'bilingual', format?: string) => downloadFile(`/docs/${id}/download`, {mode, format}),

  graphics: () => request<{items: T.GraphicProject[]}>('GET', '/graphics').then((r) => ({items: r.items.map(withUrls.project)})),
  createGraphic: (b: {title: string; from: string; to: string}) =>
    request<{item: T.GraphicProject}>('POST', '/graphics', b).then((r) => ({item: withUrls.project(r.item)})),
  graphic: (id: string) =>
    request<{item: T.GraphicProject; pages: T.GraphicPage[]}>('GET', `/graphics/${id}`).then((r) => ({item: withUrls.project(r.item), pages: r.pages.map(withUrls.page)})),
  renameGraphic: (id: string, title: string) =>
    request<{item: T.GraphicProject}>('PUT', `/graphics/${id}`, {title}).then((r) => ({item: withUrls.project(r.item)})),
  deleteGraphic: (id: string) => request<{ok: true}>('DELETE', `/graphics/${id}`),
  addGraphicPage: (id: string, image: Blob, width: number, height: number) => {
    const fd = new FormData();
    fd.set('image', image, 'page.png');
    fd.set('width', String(width));
    fd.set('height', String(height));
    return request<{page: T.GraphicPage}>('POST', `/graphics/${id}/pages`, fd).then((r) => ({page: withUrls.page(r.page)}));
  },
  saveGraphicPage: (id: string, pageId: string, b: {regions: T.Region[]; status: 'pending' | 'done' | 'failed'}) =>
    request<{page: T.GraphicPage}>('PUT', `/graphics/${id}/pages/${pageId}`, b).then((r) => ({page: withUrls.page(r.page)})),
  deleteGraphicPage: (id: string, pageId: string) => request<{ok: true}>('DELETE', `/graphics/${id}/pages/${pageId}`),

  ocr: (image: Blob) => {
    const fd = new FormData();
    fd.set('image', image, image.type === 'image/jpeg' ? 'page.jpg' : 'page.png');
    return request<T.OcrResult>('POST', '/ocr', fd);
  },

  feedback: (b: {content: string; contact?: string}) => request<{ok: true}>('POST', '/feedback', b),
};
