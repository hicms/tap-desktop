import {describe, it} from 'node:test';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('graphics', () => {
  it('stores pages, regions, files, history and enforces image validation', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/graphics', {token, body: {title: '单图:cat.png', from: 'auto', to: 'zh'}});
    const p = r.json.item;
    assert.equal(p.pageCount, 0);
    assert.equal(p.coverUrl, null);

    const form = (blob, w = 1, h = 1) => {
      const fd = new FormData();
      fd.set('image', blob, 'page.png');
      fd.set('width', String(w));
      fd.set('height', String(h));
      return fd;
    };
    r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form(new Blob([Buffer.from('not an image at all, just text')]))});
    assert.equal(r.status, 400);
    r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form(new Blob([PNG]), 0, 0)});
    assert.equal(r.status, 400);
    r = await call('POST', `/api/graphics/${p.id}/pages`, {token, form: form(new Blob([PNG]), 800, 600)});
    assert.equal(r.status, 200);
    const page = r.json.page;
    assert.equal(page.index, 0);
    assert.equal(page.status, 'pending');
    assert.equal(page.width, 800);
    assert.match(page.url, new RegExp(`^/files/graphics/${p.id}/${page.id}\\.png$`));
    const file = await call('GET', page.url, {raw: true});
    assert.equal(file.status, 200);
    assert.deepEqual(file.buf, PNG);

    r = await call('PUT', `/api/graphics/${p.id}/pages/${page.id}`, {token, body: {status: 'done', regions: [{x: 1, y: 2, w: 3, h: 4, src: 'Hello', dst: '你好'}, {x: 0, y: 0, w: 1, h: 1, src: 'World', dst: '世界'}]}});
    assert.equal(r.json.page.status, 'done');
    assert.equal(r.json.page.regions.length, 2);
    r = await call('PUT', `/api/graphics/${p.id}/pages/${page.id}`, {token, body: {status: 'weird', regions: []}});
    assert.equal(r.status, 400);

    r = await call('GET', '/api/graphics', {token});
    assert.equal(r.json.items[0].pageCount, 1);
    assert.equal(r.json.items[0].coverUrl, page.url);
    r = await call('GET', `/api/graphics/${p.id}`, {token});
    assert.equal(r.json.pages[0].regions[0].dst, '你好');

    let h = await call('GET', '/api/history?type=image', {token});
    assert.equal(h.json.total, 1);
    assert.equal(h.json.items[0].src, 'Hello World');
    assert.equal(h.json.items[0].dst, '你好 世界');
    assert.equal(h.json.items[0].refId, p.id);
    await call('PUT', `/api/graphics/${p.id}/pages/${page.id}`, {token, body: {status: 'done', regions: [{x: 1, y: 2, w: 3, h: 4, src: 'Hello', dst: '你好'}]}});
    h = await call('GET', '/api/history?type=image', {token});
    assert.equal(h.json.total, 1, 'history entry refreshed, not duplicated');

    r = await call('PUT', `/api/graphics/${p.id}`, {token, body: {title: '单图:dog.png'}});
    assert.equal(r.json.item.title, '单图:dog.png');

    r = await call('POST', '/api/graphics', {token, body: {title: '多页项目', from: 'en', to: 'zh'}});
    const multi = r.json.item;
    const pg = [];
    for (let i = 0; i < 2; i++) pg.push((await call('POST', `/api/graphics/${multi.id}/pages`, {token, form: form(new Blob([PNG]))})).json.page);
    await call('PUT', `/api/graphics/${multi.id}/pages/${pg[0].id}`, {token, body: {status: 'done', regions: [{x: 0, y: 0, w: 1, h: 1, src: 'A', dst: 'B'}]}});
    assert.equal((await call('GET', '/api/history?type=graphic', {token})).json.total, 1);
    r = await call('DELETE', `/api/graphics/${multi.id}/pages/${pg[0].id}`, {token});
    assert.equal(r.json.ok, true);
    r = await call('GET', `/api/graphics/${multi.id}`, {token});
    assert.equal(r.json.pages.length, 1);
    assert.equal(r.json.pages[0].index, 0);
    assert.equal((await call('GET', pg[0].url, {raw: true})).status, 404);

    r = await call('DELETE', `/api/graphics/${p.id}`, {token});
    assert.equal(r.json.ok, true);
    assert.equal((await call('GET', page.url, {raw: true})).status, 404);
    assert.equal((await call('GET', '/api/history?type=image', {token})).json.total, 0);
  });
});
