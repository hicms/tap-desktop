import {describe, it} from 'node:test';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('history and favorites', () => {
  it('lists, searches, deletes and clears', async () => {
    const {token} = await newUser();
    for (const t of ['apple pie', 'banana split', 'cherry tart']) await call('POST', '/api/translate', {token, body: {text: t, from: 'en', to: 'zh'}});
    let r = await call('GET', '/api/history', {token});
    assert.equal(r.json.total, 3);
    assert.equal(r.json.items[0].src, 'cherry tart');
    r = await call('GET', '/api/history?q=banana', {token});
    assert.equal(r.json.total, 1);
    r = await call('GET', '/api/history?pageSize=2&page=2', {token});
    assert.equal(r.json.items.length, 1);
    assert.equal(r.json.total, 3);
    r = await call('DELETE', `/api/history/${r.json.items[0].id}`, {token});
    assert.equal(r.json.ok, true);
    r = await call('DELETE', '/api/history', {token});
    r = await call('GET', '/api/history', {token});
    assert.equal(r.json.total, 0);
    assert.equal((await call('GET', '/api/history')).status, 401);
  });

  it('manages favorites', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/favorites', {token, body: {src: 'hi', dst: '你好', from: 'en', to: 'zh'}});
    const id = r.json.favorite.id;
    r = await call('POST', '/api/favorites', {token, body: {src: 'hi', dst: '你好', from: 'en', to: 'zh'}});
    assert.equal(r.json.favorite.id, id, 'deduplicated');
    r = await call('GET', '/api/favorites?q=你', {token});
    assert.equal(r.json.total, 1);
    assert.equal(r.json.items[0].dst, '你好');
    r = await call('DELETE', `/api/favorites/${id}`, {token});
    assert.equal(r.json.ok, true);
    r = await call('DELETE', `/api/favorites/${id}`, {token});
    assert.equal(r.status, 404);
  });
});

describe('styles', () => {
  it('has builtin + custom styles, protects builtin, applies prompt as system message', async () => {
    const {token} = await newUser();
    let r = await call('GET', '/api/styles');
    assert.equal(r.json.items.length, 7);
    r = await call('POST', '/api/styles', {token, body: {name: '海盗', emoji: '🏴‍☠️', prompt: '像海盗一样说话'}});
    const s = r.json.item;
    assert.ok(s.id.startsWith('u:'));
    assert.equal(s.builtin, false);
    r = await call('PUT', `/api/styles/${s.id}`, {token, body: {name: '海盗2', emoji: '🦜', prompt: '像海盗一样说话！'}});
    assert.equal(r.json.item.name, '海盗2');
    r = await call('GET', '/api/styles', {token});
    assert.equal(r.json.items.length, 8);
    r = await call('PUT', '/api/styles/builtin:formal', {token, body: {name: 'x', emoji: 'x', prompt: 'x'}});
    assert.equal(r.status, 403);
    r = await call('DELETE', '/api/styles/builtin:formal', {token});
    assert.equal(r.status, 403);

    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'Hello', from: 'en', to: 'zh', styleId: s.id}});
    assert.deepEqual(upstreamCalls[0].body.messages[0], {role: 'system', content: '翻译风格要求：像海盗一样说话！'});
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'Hello', from: 'en', to: 'zh', styleId: 'builtin:default'}});
    assert.equal(upstreamCalls[0].body.messages.length, 1);

    r = await call('DELETE', `/api/styles/${s.id}`, {token});
    assert.equal(r.json.ok, true);
    for (let i = 0; i < 20; i++) await call('POST', '/api/styles', {token, body: {name: `s${i}`, emoji: '⭐', prompt: 'p'}});
    r = await call('POST', '/api/styles', {token, body: {name: 'overflow', emoji: '⭐', prompt: 'p'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/styles', {body: {name: 'x', emoji: 'x', prompt: 'x'}});
    assert.equal(r.status, 401);
  });
});

describe('glossaries', () => {
  it('CRUD, duplicates, import/export, share/redeem and prompt injection', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/glossaries', {token, body: {name: '技术词', from: 'en', to: 'zh', description: 'd'}});
    const g = r.json.item;
    assert.equal(g.entryCount, 0);
    r = await call('POST', '/api/glossaries', {token, body: {name: 'bad', from: 'xx', to: 'zh'}});
    assert.equal(r.status, 400);

    r = await call('POST', `/api/glossaries/${g.id}/entries`, {token, body: {src: 'Smart Contract', dst: '智能合约'}});
    const e = r.json.item;
    assert.equal(e.glossaryId, g.id);
    r = await call('POST', `/api/glossaries/${g.id}/entries`, {token, body: {src: 'smart contract', dst: 'x'}});
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /已存在/);
    r = await call('PUT', `/api/glossaries/${g.id}/entries/${e.id}`, {token, body: {src: 'Smart Contract', dst: '智能合约(新)'}});
    assert.equal(r.json.item.dst, '智能合约(新)');

    const csv = '\uFEFF原文,译文\r\nblockchain,区块链\r\ngas fee,"燃料费, ""Gas"""\r\nsmart contract,重复\r\n,空\r\n';
    r = await call('POST', `/api/glossaries/${g.id}/import`, {token, body: {csv}});
    assert.equal(r.json.imported, 2);
    r = await call('GET', `/api/glossaries/${g.id}/entries?q=chain`, {token});
    assert.equal(r.json.total, 1);
    r = await call('GET', '/api/glossaries', {token});
    assert.equal(r.json.items[0].entryCount, 3);

    const tooMany = Array.from({length: 5001}, (_, i) => `k${i},v${i}`).join('\n');
    r = await call('POST', `/api/glossaries/${g.id}/import`, {token, body: {csv: tooMany}});
    assert.equal(r.status, 400);

    const exp = await call('GET', `/api/glossaries/${g.id}/export?token=${token}`);
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get('content-type'), /text\/csv/);
    assert.match(exp.headers.get('content-disposition'), /filename\*=UTF-8''/);
    assert.ok(exp.text.startsWith('\uFEFF'));
    assert.match(exp.text, /gas fee,"燃料费, ""Gas"""/);
    assert.equal((await call('GET', `/api/glossaries/${g.id}/export`)).status, 401);

    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'A SMART CONTRACT charges a gas fee on the blockchain. Unrelated cat.', from: 'en', to: 'zh', glossaryId: g.id}});
    const prompt = upstreamCalls[0].body.messages.at(-1).content;
    assert.ok(prompt.startsWith('参考下面的翻译：\n'));
    assert.match(prompt, /gas fee 翻译成 燃料费, "Gas"/);
    assert.match(prompt, /Smart Contract 翻译成 智能合约\(新\)/);
    assert.match(prompt, /blockchain 翻译成 区块链/);
    assert.ok(prompt.indexOf('\n\n把下面的文本翻译成中文，不要额外解释。\n\n') > 0);
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'Nothing relevant here', from: 'en', to: 'zh', glossaryId: g.id}});
    assert.ok(!upstreamCalls[0].body.messages.at(-1).content.includes('参考下面的翻译'));

    r = await call('POST', '/api/translate', {token, body: {text: 'x', from: 'en', to: 'zh', glossaryId: 'g_unknown'}});
    assert.equal(r.status, 400);

    r = await call('POST', `/api/glossaries/${g.id}/share`, {token});
    const code = r.json.code;
    assert.match(code, /^[A-Z0-9]{8}$/);
    assert.equal((await call('POST', `/api/glossaries/${g.id}/share`, {token})).json.code, code);
    const other = await newUser();
    r = await call('POST', '/api/glossaries/redeem', {token: other.token, body: {code: code.toLowerCase()}});
    assert.equal(r.json.item.name, '技术词(分享)');
    assert.equal(r.json.item.entryCount, 3);
    r = await call('POST', '/api/glossaries/redeem', {token: other.token, body: {code: 'ZZZZZZZZ'}});
    assert.equal(r.status, 400);
    r = await call('GET', `/api/glossaries/${g.id}/entries`, {token: other.token});
    assert.equal(r.status, 404, 'cannot read other users glossary');

    r = await call('PUT', `/api/glossaries/${g.id}`, {token, body: {name: '改名'}});
    assert.equal(r.json.item.name, '改名');
    r = await call('DELETE', `/api/glossaries/${g.id}`, {token});
    assert.equal(r.json.ok, true);
  });

  it('serves and applies common glossaries', async () => {
    const {token} = await newUser();
    let r = await call('GET', '/api/glossaries/common');
    assert.ok(r.json.items.length >= 11);
    assert.ok(r.json.items.every((c) => c.id.startsWith('common:') && c.entryCount >= 8));
    const med = r.json.items.find((c) => c.id === 'common:medicine');
    assert.equal(med.nameZh, '医学');
    assert.ok(med.entryCount >= 12);
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'The patient has hypertension.', from: 'en', to: 'zh', glossaryId: 'common:medicine'}});
    assert.match(upstreamCalls[0].body.messages.at(-1).content, /hypertension 翻译成 高血压/);
    r = await call('POST', `/api/glossaries/common/${encodeURIComponent('common:law')}/add`, {token});
    assert.equal(r.json.item.name, '法学');
    assert.ok(r.json.item.entryCount >= 12);
  });
});
