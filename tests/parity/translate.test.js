import {describe, it} from 'node:test';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, addEngine, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('translate', () => {
  it('translates (json), preserves blank lines, uses the right prompts', async () => {
    const {token} = await newUser();
    upstreamCalls.length = 0;
    let r = await call('POST', '/api/translate', {token, body: {text: 'Hello world\n\nSecond line', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 200);
    assert.equal(r.json.translation, '[译]Hello world\n\n[译]Second line');
    assert.equal(r.json.from, 'en');
    assert.equal(r.json.model, 'hy-mt3');
    assert.ok(r.json.historyId);
    assert.equal(upstreamCalls.length, 2);
    assert.equal(upstreamCalls[0].auth, 'Bearer test-key');
    assert.equal(upstreamCalls[0].body.temperature, 0);
    // The two lines are translated concurrently, so the order they reach the engine is not fixed.
    const sent = upstreamCalls.map((c) => c.body.messages.at(-1).content).sort();
    assert.deepEqual(sent, ['把下面的文本翻译成中文，不要额外解释。\n\nHello world', '把下面的文本翻译成中文，不要额外解释。\n\nSecond line']);

    upstreamCalls.length = 0;
    r = await call('POST', '/api/translate', {token, body: {text: 'Hello', from: 'en', to: 'fr'}});
    assert.equal(upstreamCalls[0].body.messages.at(-1).content, 'Translate the following segment into French, without additional explanation.\n\nHello');
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: '你好', from: 'zh', to: 'ja'}});
    assert.equal(upstreamCalls[0].body.messages.at(-1).content, '把下面的文本翻译成日语，不要额外解释。\n\n你好');
  });

  it('keeps same-script text unchanged and symbol-only lines as is', async () => {
    const {token} = await newUser();
    upstreamCalls.length = 0;
    const r = await call('POST', '/api/translate', {token, body: {text: '你好\n---\n123', from: 'auto', to: 'zh'}});
    assert.equal(r.json.translation, '你好\n---\n123');
    assert.equal(upstreamCalls.length, 0);
  });

  it('validates input and models', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/translate', {token, body: {text: '  ', to: 'zh'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/translate', {token, body: {text: 'x', to: 'xx'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/translate', {token, body: {text: 'x', to: 'zh', model: 'nope'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/translate', {token, body: {text: 'x', to: 'zh', model: 'hy-mt3-fluent'}});
    assert.equal(r.status, 200);
  });

  it('streams SSE deltas and a final done event, saves history for users', async () => {
    const {token} = await newUser();
    const r = await call('POST', '/api/translate', {token, body: {text: 'Good morning\nSee you', from: 'auto', to: 'zh', stream: true}});
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const events = r.text.split('\n\n').filter(Boolean).map((c) => JSON.parse(c.replace(/^data:\s*/, '')));
    const deltas = events.filter((e) => e.delta).map((e) => e.delta).join('');
    assert.equal(deltas, '[译]Good morning\n[译]See you');
    const done = events.at(-1);
    assert.equal(done.done, true);
    assert.equal(done.from, 'en');
    assert.ok(done.historyId);
    const h = await call('GET', '/api/history?type=text', {token});
    assert.equal(h.json.total, 1);
    assert.equal(h.json.items[0].src, 'Good morning\nSee you');
    assert.equal(h.json.items[0].dst, deltas);
    assert.equal(h.json.items[0].id, done.historyId);
  });

  it('reports upstream failure as stream error / 502 after retry', async () => {
    const {token} = await newUser();
    upstreamCalls.length = 0;
    let r = await call('POST', '/api/translate', {token, body: {text: 'BOOM please', from: 'en', to: 'zh'}});
    assert.equal(r.status, 502);
    assert.equal(r.json.error.code, 'engine_error');
    assert.equal(upstreamCalls.length, 2, 'retried once');
    r = await call('POST', '/api/translate', {token, body: {text: 'BOOM please', from: 'en', to: 'zh', stream: true}});
    assert.equal(r.status, 200);
    assert.match(r.text, /"error"/);
  });

  it('translates long text without any limit', async () => {
    const long = 'word '.repeat(1500);
    assert.ok(long.length > 5000);
    const {token} = await newUser();
    for (let i = 0; i < 2; i++) {
      const r = await call('POST', '/api/translate', {token, body: {text: long, from: 'en', to: 'zh'}});
      assert.equal(r.status, 200);
      assert.ok(r.json.translation.startsWith('[译]word'));
    }
  });

  it('requires login and an engine', async () => {
    for (const [url, body] of [['/api/translate', {text: 'x', to: 'zh'}], ['/api/explain', {text: 'x', to: 'zh'}], ['/api/translate/batch', {texts: ['x'], to: 'zh'}]]) {
      let r = await call('POST', url, {body});
      assert.equal(r.status, 401, url);
      const {token} = await newUser({engine: false});
      r = await call('POST', url, {token, body});
      assert.equal(r.status, 400, url);
      assert.equal(r.json.error.code, 'no_engine', url);
    }
  });

  it('uses the requested engine and falls back to the default', async () => {
    const {token} = await newUser();
    const second = await addEngine(token, {name: 'second', apiKey: 'other-key'});
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'Hello', from: 'en', to: 'zh'}});
    assert.equal(upstreamCalls[0].auth, 'Bearer test-key');
    upstreamCalls.length = 0;
    await call('POST', '/api/translate', {token, body: {text: 'Hello', from: 'en', to: 'zh', engineId: second.id}});
    assert.equal(upstreamCalls[0].auth, 'Bearer other-key');
  });

  it('detects languages', async () => {
    const cases = {'こんにちは世界': 'ja', '안녕하세요': 'ko', 'Привет мир': 'ru', 'مرحبا بالعالم': 'ar', 'สวัสดีครับ': 'th', '這個問題對我們來說很關鍵': 'zh-Hant', '今天天气很好': 'zh', 'Bonjour, je suis très content': 'fr', 'Das ist ein schöner Tag und ich bin nicht müde': 'de'};
    for (const [text, lang] of Object.entries(cases)) {
      const r = await call('POST', '/api/detect', {body: {text}});
      assert.equal(r.json.lang, lang, text);
    }
  });

  it('explain composes markdown without a cap', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/explain', {token, body: {text: 'serendipity', to: 'zh'}});
    assert.equal(r.status, 200);
    assert.match(r.json.markdown, /serendipity/);
    assert.match(r.json.markdown, /译文/);
    assert.match(r.json.markdown, /造句示例/);
    for (const t of ['a', 'b', 'c']) r = await call('POST', '/api/explain', {token, body: {text: t, to: 'zh'}});
    assert.equal(r.status, 200);
  });

  it('batch translates (login required)', async () => {
    let r = await call('POST', '/api/translate/batch', {body: {texts: ['a'], from: 'en', to: 'zh'}});
    assert.equal(r.status, 401);
    const {token} = await newUser();
    r = await call('POST', '/api/translate/batch', {token, body: {texts: ['Hello', '', 'World'], from: 'en', to: 'zh'}});
    assert.deepEqual(r.json.translations, ['[译]Hello', '', '[译]World']);
  });
});
