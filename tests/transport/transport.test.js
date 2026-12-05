import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createTransport, decodeFrame, filenameFromDisposition} from '../../src/lib/transport.ts';

const vectors = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'ipc-frames.json'), 'utf8'));
const hex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
const frame = (status, headers = [], body = '') => {
  const head = Buffer.from(JSON.stringify({status, headers}));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length);
  return new Uint8Array(Buffer.concat([len, head, Buffer.from(body)]));
};

/** A transport wired to recording fakes. `desktop` selects the IPC path. */
function setup({desktop = true, reply = () => frame(200, [['content-type', 'application/json']], '{"ok":true}')} = {}) {
  const calls = [];
  const channels = [];
  let seq = 0;
  const deps = {
    isDesktop: () => desktop,
    invoke: async (cmd, args, options) => {
      calls.push({cmd, args, options});
      return reply(cmd, args, options);
    },
    newChannel: (onMessage) => {
      const ch = {onMessage};
      channels.push(ch);
      return ch;
    },
    convertFileSrc: (p, protocol) => `http://${protocol}.localhost/${encodeURIComponent(p)}`,
    fetch: async (input, init) => {
      calls.push({cmd: 'fetch', args: input, options: init});
      return new Response('plain', {status: 200});
    },
    newId: () => `id-${++seq}`,
    saveInBrowser: (blob, filename) => calls.push({cmd: 'saveInBrowser', args: filename, options: blob}),
  };
  return {t: createTransport(deps), calls, channels};
}

const find = (calls, cmd) => calls.filter((c) => c.cmd === cmd);

describe('ipc frames', () => {
  for (const v of vectors) {
    it(`decodes the shared vector "${v.name}"`, () => {
      const f = decodeFrame(hex(v.frameHex));
      assert.equal(f.status, v.status);
      assert.deepEqual(f.headers, v.headers);
      assert.equal(Buffer.from(f.body).toString('hex'), v.bodyHex);
    });
  }

  it('accepts an ArrayBuffer and rejects truncated frames', () => {
    const bytes = hex(vectors[0].frameHex);
    assert.equal(decodeFrame(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).status, 200);
    assert.throws(() => decodeFrame(new Uint8Array([0, 0])), /bad ipc frame/);
    assert.throws(() => decodeFrame(new Uint8Array([0, 0, 0, 50, 1, 2])), /bad ipc frame/);
  });
});

describe('apiFetch in a browser', () => {
  it('is plain fetch and drops the stream flag', async () => {
    const {t, calls} = setup({desktop: false});
    const res = await t.apiFetch('/api/config', {method: 'GET', stream: true});
    assert.equal(await res.text(), 'plain');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, 'fetch');
    assert.equal(calls[0].args, '/api/config');
    assert.equal('stream' in calls[0].options, false);
    assert.equal(t.fileUrl('/files/a/b.png'), '/files/a/b.png');
    await t.saveBlob(new Blob(['x']), 'a.txt');
    assert.equal(find(calls, 'saveInBrowser')[0].args, 'a.txt');
  });
});

describe('apiFetch on the desktop', () => {
  it('sends the request as raw bytes with routing headers and rebuilds the Response', async () => {
    const {t, calls} = setup();
    const res = await t.apiFetch('/api/favorites?q=中文 x', {
      method: 'POST',
      headers: {Authorization: 'Bearer tok', 'Content-Type': 'application/json'},
      body: JSON.stringify({src: '你好'}),
    });
    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
    assert.deepEqual(await res.json(), {ok: true});
    assert.equal(res.headers.get('content-type'), 'application/json');
    const [call] = find(calls, 'api_call');
    assert.ok(call.args instanceof Uint8Array);
    assert.equal(Buffer.from(call.args).toString('utf8'), '{"src":"你好"}');
    const h = call.options.headers;
    assert.equal(h['x-yunyi-method'], 'POST');
    assert.equal(h['x-yunyi-path'], '/api/favorites?q=%E4%B8%AD%E6%96%87%20x');
    assert.equal(h['x-yunyi-id'], 'id-1');
    assert.deepEqual(JSON.parse(h['x-yunyi-headers']), {authorization: 'Bearer tok', 'content-type': 'application/json'});
    for (const v of Object.values(h)) assert.match(v, /^[\x20-\x7e]*$/, 'header values stay ASCII');
  });

  it('keeps non-ASCII header values ASCII-safe', async () => {
    const {t, calls} = setup();
    await t.apiFetch('/api/x', {method: 'POST', headers: {'x-note': encodeURIComponent('a') + '\u00e9'.normalize()}, body: '{}'}).catch(() => {});
    const raw = find(calls, 'api_call')[0]?.options.headers['x-yunyi-headers'] ?? '{}';
    assert.match(raw, /^[\x20-\x7e]*$/);
  });

  it('serializes FormData with its multipart boundary', async () => {
    const {t, calls} = setup();
    const fd = new FormData();
    fd.set('file', new Blob(['hello bytes'], {type: 'text/plain'}), '会议.txt');
    fd.set('to', 'zh');
    await t.apiFetch('/api/docs', {method: 'POST', headers: {Authorization: 'Bearer tok'}, body: fd});
    const {args, options} = find(calls, 'api_call')[0];
    const ct = JSON.parse(options.headers['x-yunyi-headers'])['content-type'];
    assert.match(ct, /^multipart\/form-data; boundary=/);
    const boundary = ct.split('boundary=')[1];
    const text = Buffer.from(args).toString('utf8');
    assert.ok(text.includes(`--${boundary}`));
    assert.ok(text.includes('hello bytes'));
    assert.ok(text.includes('name="to"'));
    assert.ok(text.includes('会议.txt'));
  });

  it('uses GET with an empty body when none is given and supports binary bodies', async () => {
    const {t, calls} = setup();
    await t.apiFetch('/api/me');
    await t.apiFetch('/api/x', {method: 'PUT', body: new Uint8Array([1, 2, 3])});
    const [a, b] = find(calls, 'api_call');
    assert.equal(a.options.headers['x-yunyi-method'], 'GET');
    assert.equal(a.args.length, 0);
    assert.deepEqual([...b.args], [1, 2, 3]);
  });

  it('turns bodiless statuses into valid Responses', async () => {
    for (const v of vectors.filter((x) => x.status === 304 || x.status === 404)) {
      const {t} = setup({reply: () => hex(v.frameHex)});
      const res = await t.apiFetch('/api/x');
      assert.equal(res.status, v.status);
      assert.equal(res.ok, false);
    }
    const {t} = setup({reply: () => frame(204)});
    assert.equal((await t.apiFetch('/api/x', {method: 'DELETE'})).status, 204);
  });

  it('passes a binary download through untouched', async () => {
    const vector = vectors.find((v) => v.name.startsWith('attachment'));
    const {t} = setup({reply: () => hex(vector.frameHex)});
    const res = await t.apiFetch('/api/docs/1/download');
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [0, 255, 16, 128]);
    assert.equal(filenameFromDisposition(res.headers.get('content-disposition')), '中.bin');
  });

  it('rejects when the command fails', async () => {
    const {t} = setup({reply: () => Promise.reject(new Error('boom'))});
    await assert.rejects(t.apiFetch('/api/x'), /boom/);
  });

  it('cancels through AbortSignal', async () => {
    const pendingForever = new Promise(() => {});
    const {t, calls} = setup({reply: (cmd) => (cmd === 'api_call' ? pendingForever : true)});
    const ac = new AbortController();
    const p = t.apiFetch('/api/slow', {signal: ac.signal});
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await assert.rejects(p, (e) => e.name === 'AbortError');
    const cancel = find(calls, 'api_cancel')[0];
    assert.deepEqual(cancel.args, {id: 'id-1'});

    const pre = new AbortController();
    pre.abort();
    const before = calls.length;
    await assert.rejects(t.apiFetch('/api/slow', {signal: pre.signal}), (e) => e.name === 'AbortError');
    assert.equal(calls.length, before, 'no command is issued for an already aborted signal');
  });
});

describe('streaming on the desktop', () => {
  const sse = (s) => new TextEncoder().encode(s);
  const read = async (res) => {
    const reader = res.body.getReader();
    const chunks = [];
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value).toString('utf8'));
    }
    return chunks;
  };

  it('delivers chunks as they arrive, including events split across chunks', async () => {
    const {t, calls, channels} = setup({reply: () => new Promise(() => {})});
    const p = t.apiFetch('/api/translate', {method: 'POST', headers: {Authorization: 'Bearer t'}, body: '{"stream":true}', stream: true});
    const [{args}] = find(calls, 'api_stream');
    assert.equal(args.method, 'POST');
    assert.equal(args.path, '/api/translate');
    assert.equal(args.body, '{"stream":true}');
    assert.deepEqual(args.headers, {authorization: 'Bearer t'});
    assert.equal(args.id, 'id-1');
    assert.equal(args.onEvent, channels[0]);
    const send = channels[0].onMessage;
    send(frame(200, [['content-type', 'text/event-stream']]));
    const res = await p;
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const done = read(res);
    send(sse('data: {"del'));
    send(sse('ta":"你"}\n\ndata: {"delta":"好"}\n\n').buffer);
    send([...sse('data: {"done":true}\n\n')]);
    send(new Uint8Array(0));
    const chunks = await done;
    assert.equal(chunks.join(''), 'data: {"delta":"你"}\n\ndata: {"delta":"好"}\n\ndata: {"done":true}\n\n');
  });

  it('keeps bytes that arrive inside the header frame', async () => {
    const {t, channels} = setup({reply: () => new Promise(() => {})});
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true});
    channels[0].onMessage(frame(200, [], 'data: first\n\n'));
    const res = await p;
    channels[0].onMessage(sse('data: second\n\n'));
    channels[0].onMessage(new Uint8Array(0));
    assert.equal((await read(res)).join(''), 'data: first\n\ndata: second\n\n');
  });

  it('returns an error response as a normal Response', async () => {
    const {t, channels} = setup({reply: () => new Promise(() => {})});
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true});
    channels[0].onMessage(frame(400, [['content-type', 'application/json']], '{"error":{"code":"bad_request","message":"请输入要翻译的内容"}}'));
    const res = await p;
    channels[0].onMessage(new Uint8Array(0));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.message, '请输入要翻译的内容');
  });

  it('rejects when the command fails before any frame', async () => {
    const {t} = setup({reply: () => Promise.reject(new Error('no backend'))});
    await assert.rejects(t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true}), /no backend/);
  });

  it('errors the body when the command fails mid-stream', async () => {
    let fail;
    const {t, channels} = setup({reply: () => new Promise((_, reject) => (fail = reject))});
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true});
    channels[0].onMessage(frame(200));
    const res = await p;
    fail(new Error('connection lost'));
    await assert.rejects(read(res), /connection lost/);
  });

  it('aborts mid-stream: cancels the command and errors the reader', async () => {
    const {t, calls, channels} = setup({reply: (cmd) => (cmd === 'api_stream' ? new Promise(() => {}) : true)});
    const ac = new AbortController();
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true, signal: ac.signal});
    channels[0].onMessage(frame(200));
    const res = await p;
    const reading = read(res);
    channels[0].onMessage(sse('data: partial'));
    ac.abort();
    await assert.rejects(reading, (e) => e.name === 'AbortError');
    assert.deepEqual(find(calls, 'api_cancel')[0].args, {id: 'id-1'});
  });

  it('aborts before the first frame by rejecting apiFetch', async () => {
    const {t, calls} = setup({reply: (cmd) => (cmd === 'api_stream' ? new Promise(() => {}) : true)});
    const ac = new AbortController();
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true, signal: ac.signal});
    ac.abort();
    await assert.rejects(p, (e) => e.name === 'AbortError');
    assert.equal(find(calls, 'api_cancel').length, 1);
  });

  it('cancelling the reader cancels the command', async () => {
    const {t, calls, channels} = setup({reply: (cmd) => (cmd === 'api_stream' ? new Promise(() => {}) : true)});
    const p = t.apiFetch('/api/translate', {method: 'POST', body: '{}', stream: true});
    channels[0].onMessage(frame(200));
    const res = await p;
    await res.body.cancel();
    assert.equal(find(calls, 'api_cancel').length, 1);
    channels[0].onMessage(sse('late chunk after cancel'));
  });
});

describe('files and downloads on the desktop', () => {
  it('maps server file paths onto the yunyi protocol', () => {
    const {t} = setup();
    assert.equal(t.fileUrl('/files/graphics/p1/a.png'), 'http://yunyi.localhost/%2Ffiles%2Fgraphics%2Fp1%2Fa.png');
  });

  it('saves through the native dialog and reports cancellation', async () => {
    const answers = [true, false];
    const {t, calls} = setup({reply: () => answers.shift()});
    assert.equal(await t.saveBlob(new Blob([new Uint8Array([9, 8, 7])]), '译文 1.txt'), true);
    assert.equal(await t.saveBlob(new Blob(['x']), 'b.txt'), false);
    const [first] = find(calls, 'save_download');
    assert.deepEqual([...first.args], [9, 8, 7]);
    assert.equal(first.options.headers['x-yunyi-filename'], encodeURIComponent('译文 1.txt'));
  });
});

describe('filenameFromDisposition', () => {
  it('prefers filename* and decodes it', () => {
    assert.equal(filenameFromDisposition(`attachment; filename="_.txt"; filename*=UTF-8''%E8%AF%91%E6%96%87.txt`), '译文.txt');
  });
  it('falls back to the quoted and bare forms', () => {
    assert.equal(filenameFromDisposition('attachment; filename="a b.csv"'), 'a b.csv');
    assert.equal(filenameFromDisposition('attachment; filename=plain.csv'), 'plain.csv');
  });
  it('is null when absent or malformed', () => {
    assert.equal(filenameFromDisposition(null), null);
    assert.equal(filenameFromDisposition('attachment'), null);
    assert.equal(filenameFromDisposition("attachment; filename*=UTF-8''%E0%A4%A"), null);
  });
});
