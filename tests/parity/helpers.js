import {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import JSZip from 'jszip';

export {assert, fs, os, path, DatabaseSync, JSZip};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.platform === 'win32' ? '.exe' : '';
const RUST_BIN = process.env.PARITY_BIN || path.join(root, 'target', 'debug', 'yunyi-server' + exe);
export const PDFIUM_DIR = path.join(root, 'vendor', 'pdfium', 'bin');

export const PAGE_HTML = `<!doctype html><html><head><title>Test Page Title</title><style>.x{}</style></head><body>
<nav><p>Home About Contact navigation</p></nav>
<article><h1>Big headline here</h1><p>First paragraph of the article text goes here and is reasonably long to count.</p>
<p>Second paragraph of the article with more words so the extractor prefers it. ${'More text. '.repeat(30)}</p></article>
<footer><p>Copyright footer</p></footer><script>var evil = 1;</script></body></html>`;

export function makePdf(lines) {
  const stream = `BT /F1 12 Tf 72 720 Td 16 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Calls the stub engine received, newest last (tests clear it with .length = 0). */
export const upstreamCalls = [];
let stub;
export let stubUrl;

function startStub() {
  return new Promise((resolve) => {
    stub = http.createServer((req, res) => {
      if (req.url === '/page.html') {
        res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
        return res.end(PAGE_HTML);
      }
      if (req.url === '/doc.pdf') {
        res.writeHead(200, {'content-type': 'application/pdf'});
        return res.end(makePdf(['Hello PDF world.', 'This is the second sentence.']));
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const j = JSON.parse(body);
        upstreamCalls.push({auth: req.headers.authorization, body: j});
        const user = j.messages.at(-1).content;
        const text = user.match(/(?:不要额外解释。|without additional explanation\.)\n\n([\s\S]*)$/)?.[1] ?? user;
        if (text.includes('BOOM')) {
          res.writeHead(500);
          return res.end('boom');
        }
        const out = `[译]${text}`;
        if (j.stream) {
          res.writeHead(200, {'content-type': 'text/event-stream'});
          res.write(`data: ${JSON.stringify({choices: [{delta: {role: 'assistant', content: null}}]})}\n\n`);
          for (const part of [out.slice(0, 3), out.slice(3)]) res.write(`data: ${JSON.stringify({choices: [{delta: {content: part}}]})}\n\n`);
          return res.end('data: [DONE]\n\n');
        }
        res.writeHead(200, {'content-type': 'application/json'});
        res.end(JSON.stringify({choices: [{message: {role: 'assistant', content: out}}]}));
      });
    });
    stub.listen(0, '127.0.0.1', () => resolve(stub.address().port));
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const {port} = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** A running backend (the Rust binary) with its own data directory. */
export class Backend {
  constructor() {
    this.phoneSeq = 0;
  }

  /**
   * @param {{env?: object, dir?: string, dbPath?: string, cwd?: string, port?: number}} opts
   *  env overrides replace the defaults (undefined removes a variable); dir is the data directory
   *  (a temp directory by default).
   */
  static async start(opts = {}) {
    const b = new Backend();
    b.ownsDir = !opts.dir;
    b.dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'yy-test-'));
    b.dbPath = opts.dbPath ?? path.join(b.dir, 'test.db');
    const port = opts.port ?? (await freePort());
    const env = {
      ...process.env,
      DATA_DIR: b.dir,
      DB_PATH: b.dbPath,
      ALLOW_PRIVATE_FETCH: '1',
      PDFIUM_LIB_PATH: PDFIUM_DIR,
      PORT: String(port),
      ...opts.env,
    };
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
    const cwd = opts.cwd ?? b.dir;
    b.child = spawn(RUST_BIN, [], {cwd, env, stdio: ['ignore', 'pipe', 'pipe']});
    b.log = '';
    b.child.stderr.on('data', (d) => (b.log += d));
    b.exited = new Promise((resolve) => b.child.once('exit', resolve));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('backend did not start: ' + b.log)), 30000);
      let out = '';
      b.child.stdout.on('data', (d) => {
        out += d;
        b.log += d;
        const m = out.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/);
        if (m) {
          clearTimeout(timer);
          b.port = Number(m[1]);
          resolve();
        }
      });
      b.child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`backend exited (${code}): ${b.log}`));
      });
    });
    b.base = `http://127.0.0.1:${b.port}`;
    return b;
  }

  async stop() {
    if (this.child.exitCode === null) this.child.kill();
    await this.exited;
    if (this.ownsDir) fs.rmSync(this.dir, {recursive: true, force: true});
  }

  async call(method, url, {token, body, form, raw, headers: extra, rawBody} = {}) {
    const headers = {...extra};
    if (token) headers.authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (rawBody !== undefined) payload = rawBody;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(this.base + url, {method, headers, body: payload});
    const buf = Buffer.from(await res.arrayBuffer());
    if (raw) return {status: res.status, headers: res.headers, buf};
    const text = buf.toString('utf8');
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {status: res.status, headers: res.headers, json, text, buf};
  }

  /** Adds a translation engine pointing at the stub; the first one an account adds becomes its default. */
  async addEngine(token, opts = {}) {
    const r = await this.call('POST', '/api/engines', {token, body: {name: 'stub', baseUrl: `${stubUrl}/v1`, model: 'stub', apiKey: 'test-key', ...opts}});
    assert.equal(r.status, 200);
    return r.json.item;
  }

  /** Logs in a fresh user; unless engine is false the user also gets a default stub engine. */
  async newUser({engine = true} = {}) {
    const phone = `1390000${String(1000 + this.phoneSeq++)}`;
    const r = await this.call('POST', '/api/auth/login', {body: {channel: 'sms', account: phone, code: '000000'}});
    assert.equal(r.status, 200);
    if (engine) await this.addEngine(r.json.token);
    return {token: r.json.token, user: r.json.user, phone};
  }

  /** Read-only look at this backend's database. */
  query(sql, ...args) {
    const db = new DatabaseSync(this.dbPath, {readOnly: true});
    try {
      return db.prepare(sql).all(...args);
    } finally {
      db.close();
    }
  }
}

let main;
export let base;

/** Registers hooks that start the stub engine and the main backend for the test file. */
export function useBackend(opts = {}) {
  before(async () => {
    stubUrl = `http://127.0.0.1:${await startStub()}`;
    main = await Backend.start(opts);
    base = main.base;
  });
  after(async () => {
    await main?.stop();
    await new Promise((r) => stub.close(r));
  });
}

export const startBackend = (opts) => Backend.start(opts);
export const mainBackend = () => main;
export const call = (...a) => main.call(...a);
export const newUser = (opts) => main.newUser(opts);
export const addEngine = (...a) => main.addEngine(...a);
export const queryDb = (...a) => main.query(...a);

export const fileForm = (name, content, type, fields = {}) => {
  const fd = new FormData();
  fd.set('file', new Blob([content], {type}), name);
  fd.set('from', fields.from ?? 'auto');
  fd.set('to', fields.to ?? 'zh');
  for (const [k, v] of Object.entries(fields)) if (k !== 'from' && k !== 'to') fd.set(k, v);
  return fd;
};

export async function waitDoc(token, id) {
  for (let i = 0; i < 100; i++) {
    const r = await call('GET', `/api/docs/${id}`, {token});
    if (r.json.doc.status === 'done' || r.json.doc.status === 'failed') return r.json;
    await new Promise((r2) => setTimeout(r2, 100));
  }
  throw new Error('doc did not finish');
}
