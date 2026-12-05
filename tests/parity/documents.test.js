import {describe, it} from 'node:test';
import {
  assert, fs, os, path, JSZip, PNG, PAGE_HTML, base, stubUrl, upstreamCalls,
  call, newUser, fileForm, waitDoc, makePdf, queryDb, startBackend, useBackend, mainBackend,
} from './helpers.js';

useBackend();

describe('documents', () => {
  it('translates txt, edits paragraph, downloads formats, deletes', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/docs', {token, form: fileForm('notes.txt', 'First paragraph.\n\nSecond paragraph\nwith two lines.\n\nThird.', 'text/plain')});
    assert.equal(r.status, 200);
    assert.equal(r.json.doc.kind, 'doc');
    assert.equal(r.json.doc.title, 'notes');
    assert.equal(r.json.doc.total, 3);
    assert.equal(r.json.doc.from, 'en');
    const id = r.json.doc.id;
    const done = await waitDoc(token, id);
    assert.equal(done.doc.status, 'done');
    assert.equal(done.doc.done, 3);
    assert.equal(done.paragraphs[1].dst, '[译]Second paragraph\n[译]with two lines.');

    r = await call('PUT', `/api/docs/${id}/paragraphs/2`, {token, body: {dst: '第三段（已编辑）'}});
    assert.equal(r.json.ok, true);

    r = await call('GET', `/api/docs/${id}/download?mode=translated&token=${token}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /filename\*=UTF-8''notes-%E8%AF%91%E6%96%87\.txt/);
    assert.equal(r.text, '[译]First paragraph.\n\n[译]Second paragraph\n[译]with two lines.\n\n第三段（已编辑）\n');
    r = await call('GET', `/api/docs/${id}/download?mode=bilingual&format=md`, {token});
    assert.match(r.text, /^First paragraph\.\n\n\[译\]First paragraph\./);
    r = await call('GET', `/api/docs/${id}/download?mode=bilingual&format=html`, {token});
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.text, /class="src"/);
    r = await call('GET', `/api/docs/${id}/download?format=srt`, {token});
    assert.equal(r.status, 400);

    const h = await call('GET', '/api/history?type=doc', {token});
    assert.equal(h.json.total, 1);
    assert.equal(h.json.items[0].refId, id);

    const list = await call('GET', '/api/docs?kind=doc&q=notes', {token});
    assert.equal(list.json.total, 1);

    r = await call('POST', `/api/docs/${id}/retranslate`, {token, body: {to: 'ja'}});
    assert.equal(r.json.doc.to, 'ja');
    const again = await waitDoc(token, id);
    assert.equal(again.doc.status, 'done');
    assert.equal(again.doc.to, 'ja');
    assert.equal(again.paragraphs[2].dst, '[译]Third.');

    r = await call('DELETE', `/api/docs/${id}`, {token});
    assert.equal(r.json.ok, true);
    assert.equal((await call('GET', `/api/docs/${id}`, {token})).status, 404);
    assert.equal((await call('GET', '/api/history?type=doc', {token})).json.total, 0);
  });

  it('handles srt: timestamps kept, bilingual rebuild is valid', async () => {
    const {token} = await newUser();
    const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello there\n\n2\n00:00:04,000 --> 00:00:06,500\nHow are you?\nI am fine.\n\n';
    let r = await call('POST', '/api/docs', {token, form: fileForm('movie.srt', srt, 'application/x-subrip')});
    assert.equal(r.json.doc.total, 2);
    const id = r.json.doc.id;
    const done = await waitDoc(token, id);
    assert.equal(done.paragraphs[0].meta.time, '00:00:01,000 --> 00:00:03,000');
    r = await call('GET', `/api/docs/${id}/download?mode=translated`, {token});
    assert.match(r.headers.get('content-disposition'), /\.srt/);
    assert.equal(r.text, '1\n00:00:01,000 --> 00:00:03,000\n[译]Hello there\n\n2\n00:00:04,000 --> 00:00:06,500\n[译]How are you?\n[译]I am fine.\n');
    r = await call('GET', `/api/docs/${id}/download?mode=bilingual&format=srt`, {token});
    assert.match(r.text, /^1\n00:00:01,000 --> 00:00:03,000\nHello there\n\[译\]Hello there\n\n2\n/);
    r = await call('GET', `/api/docs/${id}/download?mode=bilingual&format=vtt`, {token});
    assert.match(r.text, /^WEBVTT\n\n00:00:01\.000 --> 00:00:03\.000\n/);
  });

  it('handles vtt and md and html uploads', async () => {
    const {token} = await newUser();
    const vtt = 'WEBVTT\n\nNOTE comment\n\n00:01.000 --> 00:03.000\nHello vtt\n\ncue-2\n00:04.000 --> 00:05.000 align:start\nSecond cue\n';
    let r = await call('POST', '/api/docs', {token, form: fileForm('a.vtt', vtt, 'text/vtt')});
    assert.equal(r.json.doc.total, 2);
    let d = await waitDoc(token, r.json.doc.id);
    assert.equal(d.paragraphs[1].meta.id, 'cue-2');
    r = await call('GET', `/api/docs/${r.json.doc.id}/download?format=srt`, {token});
    assert.match(r.text, /^1\n00:00:01,000 --> 00:00:03,000\n/);

    r = await call('POST', '/api/docs', {token, form: fileForm('readme.md', '# Title here\n\n- first item\n- second item\n\n```js\nconst a = 1;\n```\n', 'text/markdown')});
    assert.equal(r.json.doc.total, 3);
    d = await waitDoc(token, r.json.doc.id);
    assert.equal(d.paragraphs[0].dst, '# [译]Title here');
    assert.equal(d.paragraphs[1].dst, '- [译]first item\n- [译]second item');
    assert.equal(d.paragraphs[2].dst, d.paragraphs[2].src, 'code fences untouched');

    const html = '<html><head><title>My Page</title><style>p{}</style></head><body><h1>Heading One</h1><script>alert(1)</script><p>Para <b>bold</b> text</p><ul><li>Item A</li></ul><table><tr><td>Cell</td></tr></table></body></html>';
    r = await call('POST', '/api/docs', {token, form: fileForm('page.htm', html, 'text/html')});
    assert.equal(r.json.doc.title, 'My Page');
    assert.equal(r.json.doc.ext, 'html');
    d = await waitDoc(token, r.json.doc.id);
    assert.deepEqual(d.paragraphs.map((p) => p.src), ['Heading One', 'Para bold text', 'Item A', 'Cell']);
  });

  it('handles docx upload and builds a valid docx download', async () => {
    const {token} = await newUser();
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    zip.file(
      'word/document.xml',
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Hello </w:t></w:r><w:r><w:t xml:space="preserve">&amp; welcome</w:t></w:r></w:p>' +
        '<w:p/><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>',
    );
    const buf = await zip.generateAsync({type: 'nodebuffer'});
    let r = await call('POST', '/api/docs', {token, form: fileForm('report.docx', buf, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')});
    assert.equal(r.status, 200);
    assert.equal(r.json.doc.total, 2);
    const id = r.json.doc.id;
    const d = await waitDoc(token, id);
    assert.equal(d.paragraphs[0].src, 'Hello & welcome');

    r = await call('GET', `/api/docs/${id}/download?mode=bilingual`, {token, raw: true});
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /wordprocessingml/);
    const out = await JSZip.loadAsync(r.buf);
    assert.deepEqual(Object.keys(out.files).sort(), ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    const xml = await out.file('word/document.xml').async('string');
    assert.equal((xml.match(/<w:p>/g) ?? []).length, 4);
    assert.match(xml, /Hello &amp; welcome/);
    assert.match(xml, /<w:i\/><w:color w:val="7F7F7F"\/>/);
    assert.match(xml, /\[译\]Hello &amp; welcome/);
    r = await call('GET', `/api/docs/${id}/download?format=docx`, {token, raw: true});
    const plain = await (await JSZip.loadAsync(r.buf)).file('word/document.xml').async('string');
    assert.equal((plain.match(/<w:p>/g) ?? []).length, 2);
  });

  it('handles pdf upload and pdf url', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/docs', {token, form: fileForm('paper.pdf', makePdf(['Hello PDF world.', 'This is the second sentence.']), 'application/pdf')});
    assert.equal(r.status, 200);
    let d = await waitDoc(token, r.json.doc.id);
    assert.equal(d.doc.status, 'done');
    assert.ok(d.paragraphs.length >= 1);
    assert.match(d.paragraphs.map((p) => p.src).join(' '), /Hello PDF world\. This is the second sentence\./);

    r = await call('POST', '/api/docs/url', {token, body: {url: `${stubUrl}/doc.pdf`, kind: 'pdf', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 200);
    assert.equal(r.json.doc.kind, 'pdf');
    assert.equal(r.json.doc.title, 'doc');
    d = await waitDoc(token, r.json.doc.id);
    assert.equal(d.doc.status, 'done');
    r = await call('POST', '/api/docs/url', {token, body: {url: `${stubUrl}/page.html`, kind: 'pdf', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 400);
  });

  it('translates web pages (article extraction) and blocks private hosts when guard is on', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/docs/url', {token, body: {url: `${stubUrl}/page.html`, kind: 'web', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 200);
    assert.equal(r.json.doc.kind, 'web');
    assert.equal(r.json.doc.title, 'Test Page Title');
    const d = await waitDoc(token, r.json.doc.id);
    const srcs = d.paragraphs.map((p) => p.src).join('|');
    assert.match(srcs, /Big headline here/);
    assert.doesNotMatch(srcs, /Copyright|navigation|evil/);
    const h = await call('GET', '/api/history?type=web', {token});
    assert.equal(h.json.total, 1);

    r = await call('POST', '/api/docs/url', {token, body: {url: 'ftp://example.com/x', kind: 'web', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/docs/url', {token, body: {url: 'nope', kind: 'web', from: 'auto', to: 'zh'}});
    assert.equal(r.status, 400);

    const guard = await startBackend({env: {ALLOW_PRIVATE_FETCH: '0'}});
    try {
      const guarded = await guard.newUser();
      for (const u of [`${stubUrl}/page.html`, 'http://localhost:1/x', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://10.0.0.1/', 'http://[::ffff:7f00:1]/']) {
        r = await guard.call('POST', '/api/docs/url', {token: guarded.token, body: {url: u, kind: 'web', from: 'auto', to: 'zh'}});
        assert.equal(r.status, 400, u);
        assert.match(r.json.error.message, /内网|本机/, u);
      }
    } finally {
      await guard.stop();
    }
  });

  it('rejects unsupported types, empty docs, wrong glossary and accepts many uploads', async () => {
    const {token} = await newUser();
    let r = await call('POST', '/api/docs', {token, form: fileForm('x.exe', 'abc', 'application/octet-stream')});
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /不支持/);
    r = await call('POST', '/api/docs', {token, form: fileForm('empty.txt', '   \n\n', 'text/plain')});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/docs', {token, form: fileForm('a.txt', 'abc', 'text/plain', {glossaryId: 'g_nope'})});
    assert.equal(r.status, 400);
    r = await call('POST', '/api/docs', {form: fileForm('a.txt', 'abc', 'text/plain')});
    assert.equal(r.status, 401);
    const long = Array.from({length: 2001}, (_, i) => `Line number ${i}`).join('\n\n');
    r = await call('POST', '/api/docs', {token, form: fileForm('long.txt', long, 'text/plain')});
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /文档过长/);
    for (let i = 0; i < 4; i++) {
      r = await call('POST', '/api/docs', {token, form: fileForm(`q${i}.txt`, 'upload test', 'text/plain')});
      assert.equal(r.status, 200);
    }
  });

  it('marks docs failed with an error message when the engine fails', async () => {
    const {token} = await newUser();
    const r = await call('POST', '/api/docs', {token, form: fileForm('bad.txt', 'BOOM goes the engine', 'text/plain')});
    const d = await waitDoc(token, r.json.doc.id);
    assert.equal(d.doc.status, 'failed');
    assert.match(d.doc.error, /翻译服务/);
  });
});

describe('documents without the pdf component', () => {
  it('reports a missing pdfium library as a server error and keeps other formats working', async () => {
    const b = await startBackend({env: {PDFIUM_LIB_PATH: path.join(os.tmpdir(), 'no-such-pdfium-dir')}});
    try {
      const {token} = await b.newUser();
      let r = await b.call('POST', '/api/docs', {token, form: fileForm('paper.pdf', makePdf(['Hello PDF world.']), 'application/pdf')});
      assert.equal(r.status, 500);
      assert.deepEqual(r.json, {error: {code: 'internal_error', message: 'PDF 解析组件缺失，无法处理 PDF 文件'}});
      r = await b.call('POST', '/api/docs', {token, form: fileForm('a.txt', 'Plain text still works.', 'text/plain')});
      assert.equal(r.status, 200);
    } finally {
      await b.stop();
    }
  });
});
