import {describe, it} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('removed membership system', () => {
  it('answers 404 for every former commerce route', async () => {
    const {token} = await newUser();
    const routes = [
      ['GET', '/api/vip'], ['GET', '/api/orders'], ['POST', '/api/orders'], ['GET', '/api/orders/x'], ['POST', '/api/orders/x/pay'],
      ['GET', '/api/coupons'], ['POST', '/api/coupons/claim'], ['POST', '/api/exchange'], ['POST', '/api/points/checkin'],
    ];
    for (const [method, url] of routes) assert.equal((await call(method, url, {token, body: method === 'GET' ? undefined : {}})).status, 404, `${method} ${url}`);
  });

  it('opens a database created with the old schema and keeps login working', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yy-old-'));
    const file = path.join(dir, 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY, nickname TEXT NOT NULL, phone TEXT UNIQUE, email TEXT UNIQUE,
        pass_salt TEXT, pass_hash TEXT, plan TEXT NOT NULL DEFAULT 'free', plan_expires_at INTEGER,
        points INTEGER NOT NULL DEFAULT 0, last_checkin TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE orders(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE coupons(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, code TEXT NOT NULL, title TEXT NOT NULL, discount REAL NOT NULL,
        min_amount REAL NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      INSERT INTO users(id,nickname,phone,plan,plan_expires_at,points,created_at) VALUES('u1','老用户','13900009999','vip',1,50,1);
    `);
    old.close();
    const b = await startBackend({dbPath: file});
    try {
      const login = async (account) => (await b.call('POST', '/api/auth/login', {body: {channel: 'sms', account, code: '000000'}})).json;
      const existing = await login('13900009999');
      assert.equal(existing.user.id, 'u1');
      assert.equal('plan' in existing.user, false);
      const fresh = await login('13900008888');
      assert.equal(fresh.user.nickname, '用户8888');
    } finally {
      await b.stop();
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe('misc', () => {
  it('stores feedback', async () => {
    let r = await call('POST', '/api/feedback', {body: {content: '很好用', contact: 'a@b.c'}});
    assert.equal(r.json.ok, true);
    r = await call('POST', '/api/feedback', {body: {content: ''}});
    assert.equal(r.status, 400);
    const row = queryDb('SELECT * FROM feedback')[0];
    assert.equal(row.content, '很好用');
    assert.equal(row.contact, 'a@b.c');
  });

  it('rejects malformed JSON with a JSON error', async () => {
    const res = await fetch(base + '/api/translate', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{bad'});
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'bad_request');
  });
});
