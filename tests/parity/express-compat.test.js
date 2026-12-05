import {describe, it} from 'node:test';
import crypto from 'node:crypto';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {
  assert, fs, os, path, PNG, base,
  call, newUser, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

const json = (body, extra = {}) => ({method: 'POST', headers: {'content-type': 'application/json'}, body, ...extra});
const form = (fn) => {
  const fd = new FormData();
  fn(fd);
  return fd;
};

describe('express compatibility: requests', () => {
  it('parses JSON bodies before authentication, like express.json mounted on /api', async () => {
    for (const body of ['{bad', '"just a string"', '123', 'null', '{"a":1']) {
      const res = await fetch(base + '/api/favorites', json(body));
      assert.equal(res.status, 400, body);
      const e = (await res.json()).error;
      assert.equal(e.code, 'bad_request');
      assert.equal(e.message, '请求格式不正确');
    }
    for (const body of ['', '{}', '[]']) {
      assert.equal((await fetch(base + '/api/favorites', json(body))).status, 401, JSON.stringify(body));
    }
  });

  it('rejects JSON bodies over 2 MB with 413 before authentication', async () => {
    const big = JSON.stringify({text: 'x'.repeat(2 * 1024 * 1024 + 16)});
    const res = await fetch(base + '/api/favorites', json(big));
    assert.equal(res.status, 413);
    const e = (await res.json()).error;
    assert.equal(e.code, 'bad_request');
    assert.equal(e.message, '请求内容过大');
    const ok = JSON.stringify({text: 'x'.repeat(2 * 1024 * 1024 - 1024)});
    assert.equal((await fetch(base + '/api/favorites', json(ok))).status, 401);
  });

  it('answers unknown routes and wrong methods under /api with the JSON 404', async () => {
    for (const [method, url] of [['PATCH', '/api/history'], ['GET', '/api/auth/login'], ['DELETE', '/api/config'], ['PUT', '/api/translate'], ['GET', '/api/nope/deeper'], ['GET', '/api']]) {
      const r = await call(method, url);
      assert.equal(r.status, 404, `${method} ${url}`);
      assert.deepEqual(r.json, {error: {code: 'not_found', message: '接口不存在'}}, `${method} ${url}`);
    }
  });

  it('ignores a trailing slash', async () => {
    const {token} = await newUser();
    assert.equal((await call('GET', '/api/config/')).status, 200);
    const r = await call('GET', '/api/history/?pageSize=1', {token});
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 0);
    assert.equal((await call('GET', '/api/me/', {token})).status, 200);
  });

  it('pages like parseInt() || default, clamped to 1..100', async () => {
    const {token} = await newUser();
    for (let i = 0; i < 3; i++) await call('POST', '/api/favorites', {token, body: {src: `s${i}`, dst: `d${i}`, from: 'en', to: 'zh'}});
    const list = async (q) => (await call('GET', `/api/favorites?${q}`, {token})).json;
    assert.equal((await list('page=0&pageSize=0')).items.length, 3);
    assert.equal((await list('pageSize=-5')).items.length, 1);
    assert.equal((await list('page=-3')).items.length, 3);
    assert.equal((await list('page=abc&pageSize=xyz')).items.length, 3);
    assert.equal((await list('pageSize=2')).items.length, 2);
    assert.equal((await list('page=2&pageSize=2')).items.length, 1);
    assert.equal((await list('page=3&pageSize=2')).items.length, 0);
    assert.equal((await list('pageSize=2abc')).items.length, 2);
    assert.equal((await list('pageSize=1000')).total, 3);
  });

  it('measures string limits in UTF-16 code units', async () => {
    const {token} = await newUser();
    const fav = (n) => call('POST', '/api/favorites', {token, body: {src: '😀'.repeat(n), dst: 'x', from: 'en', to: 'zh'}});
    assert.equal((await fav(10000)).status, 200);
    const r = await fav(10001);
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /20000/);
    const style = (n) => call('POST', '/api/styles', {token, body: {name: '😀'.repeat(n), prompt: 'p'}});
    assert.equal((await style(10)).status, 200);
    assert.equal((await style(11)).status, 400);
  });
});

describe('express compatibility: uploads', () => {
  const docForm = (fn) => form((fd) => {
    fd.set('to', 'zh');
    fn(fd);
  });

  it('checks the file before anything else and reports multer-style errors', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/docs', {token, form: docForm(() => {})});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '请选择要翻译的文件');
    r = await call('POST', '/api/docs', {token, body: {to: 'zh'}});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '请选择要翻译的文件');

    r = await call('POST', '/api/docs', {token, form: docForm((fd) => fd.set('file', new Blob([Buffer.alloc(21 * 1024 * 1024, 97)]), 'big.txt'))});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '文件过大，超出大小限制');

    r = await call('POST', '/api/docs', {
      token,
      form: docForm((fd) => {
        fd.append('file', new Blob(['one']), 'a.txt');
        fd.append('file', new Blob(['two']), 'b.txt');
      }),
    });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '文件上传失败');

    r = await call('POST', '/api/docs', {token, form: docForm((fd) => fd.set('document', new Blob(['one']), 'a.txt'))});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '文件上传失败');
  });

  it('authenticates before reading an upload, even a large one', async () => {
    const r = await call('POST', '/api/docs', {form: docForm((fd) => fd.set('file', new Blob([Buffer.alloc(8 * 1024 * 1024, 97)]), 'big.txt'))});
    assert.equal(r.status, 401);
  });

  it('keeps a UTF-8 file name and uses the field values of the form', async () => {
    const {token} = await newUser();
    const r = await call('POST', '/api/docs', {token, form: docForm((fd) => fd.set('file', new Blob(['Hello there.']), '会议记录 😀.txt'))});
    assert.equal(r.status, 200);
    assert.equal(r.json.doc.sourceName, '会议记录 😀.txt');
    assert.equal(r.json.doc.title, '会议记录 😀');
    assert.equal(r.json.doc.to, 'zh');
  });

  it('applies the same rules to graphic page uploads', async () => {
    const {token} = await newUser();
    const p = (await call('POST', '/api/graphics', {token, body: {title: 'g', from: 'auto', to: 'zh'}})).json.item;
    let r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form((fd) => fd.set('width', '1'))});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '请上传图片');
    r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form((fd) => fd.set('image', new Blob([Buffer.alloc(16 * 1024 * 1024, 1)]), 'x.png'))});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.message, '文件过大，超出大小限制');
    r = await call('POST', `/api/graphics/nope/pages`, {token, form: form((fd) => fd.set('image', new Blob([PNG]), 'x.png'))});
    assert.equal(r.status, 404);
    r = await call('POST', `/api/graphics/${p.id}/pages`, {form: form((fd) => fd.set('image', new Blob([PNG]), 'x.png'))});
    assert.equal(r.status, 401);
    r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form((fd) => {
      fd.set('image', new Blob([PNG]), 'x.png');
      fd.set('width', '10.6');
      fd.set('height', '3');
    })});
    assert.equal(r.status, 200);
    assert.equal(r.json.page.width, 11);
  });

  it('answers a broken multipart body with 400', async () => {
    const {token} = await newUser();
    const res = await fetch(base + '/api/docs', {
      method: 'POST',
      headers: {authorization: `Bearer ${token}`, 'content-type': 'multipart/form-data; boundary=XYZ'},
      body: '--XYZ\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\ntruncated',
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'bad_request');
  });
});

describe('express compatibility: /files', () => {
  it('serves uploads with caching headers, 404s for dotfiles and missing files', async () => {
    const {token} = await newUser();
    const p = (await call('POST', '/api/graphics', {token, body: {title: 'g', from: 'auto', to: 'zh'}})).json.item;
    const page = (await call('POST', `/api/graphics/${p.id}/pages`, {
      token,
      form: form((fd) => {
        fd.set('image', new Blob([PNG]), 'x.png');
        fd.set('width', '1');
        fd.set('height', '1');
      }),
    })).json.page;
    const r = await call('GET', page.url, {raw: true});
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
    assert.ok(r.headers.get('etag'));
    assert.ok(r.headers.get('last-modified'));
    assert.equal(Number(r.headers.get('content-length')), PNG.length);

    // fetch() adds Cache-Control: no-cache to conditional requests, which makes servers skip the 304.
    const conditional = (headers) =>
      new Promise((resolve, reject) => {
        http.get(base + page.url, {headers}, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }).on('error', reject);
      });
    assert.equal(await conditional({'if-none-match': r.headers.get('etag')}), 304);
    assert.equal(await conditional({'if-modified-since': r.headers.get('last-modified')}), 304);
    assert.equal(await conditional({'if-none-match': r.headers.get('etag'), 'cache-control': 'no-cache'}), 200);
    assert.equal(await conditional({'if-none-match': 'W/"other"'}), 200);
    const head = await fetch(base + page.url, {method: 'HEAD'});
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), PNG.length);

    const dir = path.join(mainBackend().dir, 'uploads', 'graphics', p.id);
    fs.writeFileSync(path.join(dir, '.secret'), 'hidden');
    assert.equal((await fetch(`${base}/files/graphics/${p.id}/.secret`)).status, 404);
    assert.equal((await fetch(`${base}/files/graphics/${p.id}/missing.png`)).status, 404);
    assert.equal((await fetch(`${base}/files/graphics/${p.id}/%2e%2e/%2e%2e/app.db`)).status, 404);
    assert.equal((await fetch(`${base}/files/graphics/${p.id}/..%2f..%2fapp.db`)).status, 404);
  });
});

describe('express compatibility: built front-end', () => {
  it('serves dist with an SPA fallback only when it exists', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yy-dist-'));
    fs.mkdirSync(path.join(dir, 'dist', 'assets'), {recursive: true});
    fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>spa-marker</title>');
    fs.writeFileSync(path.join(dir, 'dist', 'assets', 'app.js'), 'console.log(1)');
    const withDist = await startBackend({cwd: dir});
    try {
      let r = await withDist.call('GET', '/');
      assert.equal(r.status, 200);
      assert.match(r.text, /spa-marker/);
      assert.match(r.headers.get('content-type'), /text\/html/);
      r = await withDist.call('GET', '/library/anything');
      assert.match(r.text, /spa-marker/);
      r = await withDist.call('GET', '/assets/app.js');
      assert.match(r.headers.get('content-type'), /javascript/);
      assert.equal(r.text, 'console.log(1)');
      r = await withDist.call('GET', '/files/graphics/none/none.png');
      assert.equal(r.status, 404);
      assert.doesNotMatch(r.text, /spa-marker/);
      r = await withDist.call('GET', '/api/unknown');
      assert.equal(r.json.error.message, '接口不存在');
      r = await withDist.call('POST', '/library');
      assert.equal(r.status, 404);
    } finally {
      await withDist.stop();
    }
    fs.rmSync(path.join(dir, 'dist'), {recursive: true, force: true});
    const without = await startBackend({cwd: dir});
    try {
      assert.equal((await without.call('GET', '/')).status, 404);
      assert.equal((await without.call('GET', '/api/config')).status, 200);
    } finally {
      await without.stop();
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe('express compatibility: databases written by the old backend', () => {
  it('accepts scryptSync password hashes and existing sessions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yy-old2-'));
    const file = path.join(dir, 'old.db');
    const salt = crypto.randomBytes(16);
    const password = 'pässwörd-中文-1';
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY, nickname TEXT NOT NULL, phone TEXT UNIQUE, email TEXT UNIQUE,
        pass_salt TEXT, pass_hash TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    `);
    old.prepare('INSERT INTO users(id,nickname,phone,pass_salt,pass_hash,created_at) VALUES(?,?,?,?,?,?)').run('u1', '老用户', '13900007777', salt.toString('hex'), hash, 1);
    old.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)').run('live-token', 'u1', Date.now() + 86400000);
    old.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)').run('dead-token', 'u1', Date.now() - 1000);
    old.close();
    const b = await startBackend({dbPath: file});
    try {
      let r = await b.call('POST', '/api/auth/login', {body: {channel: 'password', account: '13900007777', password}});
      assert.equal(r.status, 200);
      assert.equal(r.json.user.id, 'u1');
      r = await b.call('POST', '/api/auth/login', {body: {channel: 'password', account: '13900007777', password: 'wrong-password'}});
      assert.equal(r.status, 400);
      assert.equal(r.json.error.message, '账号或密码错误');
      r = await b.call('GET', '/api/me', {token: 'live-token'});
      assert.equal(r.status, 200);
      assert.equal(r.json.user.id, 'u1');
      r = await b.call('GET', '/api/me', {token: 'dead-token'});
      assert.equal(r.status, 401);
      // A password written by this backend must be readable by scryptSync as well (the Node target does it natively).
      r = await b.call('POST', '/api/me/password', {token: 'live-token', body: {oldPassword: password, password: 'brand-new-1'}});
      assert.equal(r.status, 200);
    } finally {
      await b.stop();
    }
    const reader = new DatabaseSync(file, {readOnly: true});
    const row = reader.prepare('SELECT pass_salt, pass_hash FROM users WHERE id = ?').get('u1');
    reader.close();
    assert.equal(crypto.scryptSync('brand-new-1', Buffer.from(row.pass_salt, 'hex'), 64).toString('hex'), row.pass_hash);
    fs.rmSync(dir, {recursive: true, force: true});
  });
});
