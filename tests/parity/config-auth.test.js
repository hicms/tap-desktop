import {describe, it} from 'node:test';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('config', () => {
  it('exposes languages, models, styles, categories', async () => {
    const r = await call('GET', '/api/config');
    assert.equal(r.status, 200);
    const c = r.json;
    assert.ok(c.languages.length >= 30);
    assert.ok(c.languages.every((l) => l.code && l.name && l.nameZh));
    assert.deepEqual(c.models.map((m) => Object.keys(m).sort()), Array(3).fill(['description', 'id', 'name']));
    assert.deepEqual(c.models.map((m) => m.id), ['hy-mt3', 'hy-mt3-literal', 'hy-mt3-fluent']);
    assert.equal(c.builtinStyles.length, 7);
    assert.ok(c.builtinStyles.every((s) => s.builtin && s.id.startsWith('builtin:')));
    assert.ok(c.glossaryCategories.length >= 11);
    assert.equal(c.glossaryCategories[0].id, 'common:medicine');
    assert.equal('plans' in c || 'addons' in c || 'addonPacks' in c, false);
    assert.equal('engine' in c, false);
  });

  it('returns JSON 404 for unknown api routes', async () => {
    const r = await call('GET', '/api/nope');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'not_found');
  });
});

describe('auth', () => {
  it('validates input, logs in with code, password flows, logout', async () => {
    let r = await call('POST', '/api/auth/send-code', {body: {target: '123', channel: 'sms'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/auth/send-code', {body: {target: '13800001111', channel: 'sms'}});
    assert.equal(r.json.ok, true);
    assert.match(r.json.hint, /000000/);
    r = await call('POST', '/api/auth/send-code', {body: {target: 'bad-email', channel: 'email'}});
    assert.equal(r.status, 400);

    r = await call('POST', '/api/auth/login', {body: {channel: 'sms', account: '13800001111', code: '111111'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/auth/login', {body: {channel: 'sms', account: '13800001111', code: '000000'}});
    assert.equal(r.status, 200);
    assert.equal(r.json.token.length, 64);
    assert.equal(r.json.user.nickname, '用户1111');
    assert.equal(r.json.user.phone, '13800001111');
    assert.equal(r.json.user.hasPassword, false);
    const token = r.json.token;

    r = await call('GET', '/api/me', {token});
    assert.equal(r.json.user.account, '13800001111');
    assert.deepEqual(Object.keys(r.json), ['user']);
    for (const k of ['plan', 'planExpiresAt', 'points']) assert.equal(k in r.json.user, false, k);

    r = await call('POST', '/api/auth/login', {body: {channel: 'password', account: '13800001111', password: 'secret1'}});
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /尚未设置密码/);

    r = await call('POST', '/api/me/password', {token, body: {password: '123'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/me/password', {token, body: {password: 'secret1'}});
    assert.equal(r.json.ok, true);
    r = await call('POST', '/api/me/password', {token, body: {oldPassword: 'wrong', password: 'secret2'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/me/password', {token, body: {oldPassword: 'secret1', password: 'secret2'}});
    assert.equal(r.status, 200);

    r = await call('POST', '/api/auth/login', {body: {channel: 'password', account: '13800001111', password: 'secret1'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/auth/login', {body: {channel: 'password', account: '13800001111', password: 'secret2'}});
    assert.equal(r.status, 200);

    r = await call('PATCH', '/api/me', {token, body: {nickname: '小明'}});
    assert.equal(r.json.user.nickname, '小明');

    r = await call('POST', '/api/auth/reset-password', {body: {account: '13800001111', code: '000000', password: 'newpass1'}});
    assert.equal(r.json.ok, true);
    r = await call('GET', '/api/me', {token});
    assert.equal(r.status, 401, 'reset invalidates sessions');
    assert.equal(r.json.error.code, 'unauthorized');
    r = await call('POST', '/api/auth/login', {body: {channel: 'password', account: '13800001111', password: 'newpass1'}});
    const t2 = r.json.token;
    r = await call('POST', '/api/auth/logout', {token: t2});
    assert.equal(r.json.ok, true);
    r = await call('GET', '/api/me', {token: t2});
    assert.equal(r.status, 401);
  });

  it('registers by email and deletes account with data', async () => {
    let r = await call('POST', '/api/auth/login', {body: {channel: 'email', account: 'Alice@Example.com', code: '000000'}});
    assert.equal(r.json.user.nickname, 'alice');
    assert.equal(r.json.user.email, 'alice@example.com');
    const token = r.json.token;
    await call('POST', '/api/favorites', {token, body: {src: 'a', dst: 'b', from: 'en', to: 'zh'}});
    r = await call('DELETE', '/api/me', {token});
    assert.equal(r.json.ok, true);
    r = await call('GET', '/api/me', {token});
    assert.equal(r.status, 401);
    r = await call('POST', '/api/auth/login', {body: {channel: 'email', account: 'alice@example.com', code: '000000'}});
    const again = await call('GET', '/api/favorites', {token: r.json.token});
    assert.equal(again.json.total, 0);
  });
});
