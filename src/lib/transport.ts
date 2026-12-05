import {Channel, convertFileSrc, invoke} from '@tauri-apps/api/core';

/**
 * How the front-end reaches the backend. In a browser everything is plain `fetch`. In the desktop
 * app there is no HTTP server: requests go through Tauri commands and the answer is rebuilt into a
 * standard `Response`, so callers do not care which one they run on.
 *
 * Frame sent back by the commands: [u32 big-endian header length][header JSON {status, headers}][body].
 * The format is defined by `yunyi_core::ipc` and pinned by tests/fixtures/ipc-frames.json.
 */

export interface ApiInit extends RequestInit {
  /** The response is a long-lived event stream (SSE): body chunks are delivered as they arrive. */
  stream?: boolean;
}

export interface Frame {
  status: number;
  headers: [string, string][];
  body: Uint8Array;
}

export interface Deps {
  isDesktop: () => boolean;
  invoke: (cmd: string, args?: unknown, options?: {headers?: Record<string, string>}) => Promise<unknown>;
  newChannel: (onMessage: (data: unknown) => void) => unknown;
  convertFileSrc: (path: string, protocol: string) => string;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  newId: () => string;
  saveInBrowser: (blob: Blob, filename: string) => void;
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const FILE_PROTOCOL = 'yunyi';

export function decodeFrame(data: ArrayBuffer | ArrayBufferView): Frame {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.length < 4) throw new Error('bad ipc frame');
  const headLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  if (bytes.length < 4 + headLen) throw new Error('bad ipc frame');
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLen)));
  return {status: head.status, headers: head.headers ?? [], body: bytes.subarray(4 + headLen)};
}

/** JSON that survives being placed in an HTTP header value (ASCII only). */
function headerJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

function frameToResponse(frame: Frame, body: BodyInit | null): Response {
  const headers = new Headers();
  for (const [k, v] of frame.headers) headers.append(k, v);
  return new Response(NULL_BODY_STATUS.has(frame.status) ? null : body, {status: frame.status, headers});
}

function toBytes(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new Error('unexpected ipc payload');
}

async function encodeBody(body: BodyInit | null | undefined): Promise<{bytes: Uint8Array; contentType?: string}> {
  if (body === undefined || body === null) return {bytes: new Uint8Array(0)};
  if (typeof body === 'string') return {bytes: new TextEncoder().encode(body)};
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return {bytes: toBytes(body)};
  // FormData, Blob and URLSearchParams: let the platform serialize them (this also yields the multipart boundary).
  const probe = new Request('http://yunyi.invalid/', {method: 'POST', body});
  return {bytes: new Uint8Array(await probe.arrayBuffer()), contentType: probe.headers.get('content-type') ?? undefined};
}

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function normalizePath(path: string): string {
  const u = new URL(path, 'http://yunyi.invalid');
  return u.pathname + u.search;
}

/** Filename from a Content-Disposition value (`filename*` wins over `filename`). */
export function filenameFromDisposition(value: string | null | undefined): string | null {
  if (!value) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(value);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through to the plain form */
    }
  }
  const plain = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(value) ?? /filename\s*=\s*([^;]+)/.exec(value);
  return plain ? plain[1].trim() : null;
}

/** Starts a browser download of a URL (the server answers with Content-Disposition). */
export function startDownload(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function anchorDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function createTransport(deps: Deps) {
  async function callCommand(path: string, init: ApiInit): Promise<Response> {
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw abortError();
    const id = deps.newId();
    const headers = new Headers(init.headers);
    const {bytes, contentType} = await encodeBody(init.body);
    if (contentType && !headers.has('content-type')) headers.set('content-type', contentType);
    const plain: Record<string, string> = {};
    headers.forEach((v, k) => (plain[k] = v));
    const pending = deps.invoke('api_call', bytes, {
      headers: {
        'x-yunyi-method': init.method ?? 'GET',
        'x-yunyi-path': normalizePath(path),
        'x-yunyi-id': id,
        'x-yunyi-headers': headerJson(plain),
      },
    });
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => {
        void deps.invoke('api_cancel', {id}).catch(() => {});
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, {once: true});
    });
    try {
      const raw = await Promise.race([pending, aborted]);
      const frame = decodeFrame(raw as ArrayBuffer);
      return frameToResponse(frame, frame.body as BodyInit);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      void aborted.catch(() => {});
    }
  }

  function streamCommand(path: string, init: ApiInit): Promise<Response> {
    const signal = init.signal ?? undefined;
    if (signal?.aborted) return Promise.reject(abortError());
    const id = deps.newId();
    const headers = new Headers(init.headers);
    const plain: Record<string, string> = {};
    headers.forEach((v, k) => (plain[k] = v));
    const body = typeof init.body === 'string' ? init.body : '';
    return new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      let settled = false;
      let closed = false;
      const body$ = new ReadableStream<Uint8Array>({
        start: (c) => void (controller = c),
        cancel: () => {
          closed = true;
          void deps.invoke('api_cancel', {id}).catch(() => {});
        },
      });
      const fail = (e: unknown) => {
        if (closed) return;
        closed = true;
        if (!settled) {
          settled = true;
          reject(e);
        } else controller?.error(e);
      };
      const onAbort = () => {
        void deps.invoke('api_cancel', {id}).catch(() => {});
        fail(abortError());
      };
      signal?.addEventListener('abort', onAbort, {once: true});
      const channel = deps.newChannel((data) => {
        if (closed) return;
        const bytes = toBytes(data);
        if (!settled) {
          settled = true;
          const frame = decodeFrame(bytes);
          if (frame.body.length) controller?.enqueue(frame.body);
          resolve(frameToResponse(frame, body$));
          return;
        }
        if (bytes.length === 0) {
          closed = true;
          signal?.removeEventListener('abort', onAbort);
          controller?.close();
        } else controller?.enqueue(bytes);
      });
      deps
        .invoke('api_stream', {id, method: init.method ?? 'POST', path: normalizePath(path), headers: plain, body, onEvent: channel})
        .catch((e) => fail(e instanceof Error ? e : new Error(String(e))));
    });
  }

  /** `fetch` for `/api/...`. */
  function apiFetch(path: string, init: ApiInit = {}): Promise<Response> {
    if (!deps.isDesktop()) {
      const {stream: _stream, ...rest} = init;
      return deps.fetch(path, rest);
    }
    return init.stream ? streamCommand(path, init) : callCommand(path, init);
  }

  /** URL usable in `<img src>` / `fetch` for a server path such as `/files/graphics/x/y.png`. */
  function fileUrl(path: string): string {
    return deps.isDesktop() ? deps.convertFileSrc(path, FILE_PROTOCOL) : path;
  }

  /** Saves a blob: a download in the browser, a save dialog in the desktop app. Resolves false when the user cancels. */
  async function saveBlob(blob: Blob, filename: string): Promise<boolean> {
    if (!deps.isDesktop()) {
      deps.saveInBrowser(blob, filename);
      return true;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const saved = await deps.invoke('save_download', bytes, {headers: {'x-yunyi-filename': encodeURIComponent(filename)}});
    return saved === true;
  }

  return {apiFetch, fileUrl, saveBlob, isDesktop: deps.isDesktop};
}

const browser = typeof window !== 'undefined';

export const transport = createTransport({
  isDesktop: () => browser && '__TAURI_INTERNALS__' in window,
  invoke: (cmd, args, options) => invoke(cmd, args as never, options as never),
  newChannel: (onMessage) => new Channel<unknown>(onMessage),
  convertFileSrc,
  fetch: (input, init) => fetch(input, init),
  newId: () => crypto.randomUUID(),
  saveInBrowser: anchorDownload,
});

export const {apiFetch, fileUrl, saveBlob, isDesktop} = transport;
