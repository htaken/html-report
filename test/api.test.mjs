import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler } from '../functions/api/handler.mjs';

const NOW = Date.UTC(2026, 10, 26, 0, 0, 0);

/** DynamoDB の代わりに Map で持つ偽の置き場。 */
function memoryStore() {
  const items = new Map();
  return {
    items,
    async list(pk) {
      return [...items.entries()].filter(([key]) => key.startsWith(`${pk}|`)).map(([key, value]) => ({ sk: key.split('|')[1], ...value }));
    },
    async put(pk, sk, attributes) { items.set(`${pk}|${sk}`, attributes); },
    async remove(pk, sk) { items.delete(`${pk}|${sk}`); },
  };
}

function setup() {
  const store = memoryStore();
  const logs = [];
  const handler = createHandler({ store, now: () => NOW, log: (entry) => logs.push(entry) });
  const call = async (method, path, body, headers = { 'content-type': 'application/json' }) => {
    const response = await handler({
      rawPath: path,
      requestContext: { http: { method, path } },
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.statusCode, body: JSON.parse(response.body), headers: response.headers };
  };
  return { store, call, logs, handler };
}

const PAGE = 'pages/html-report/2026-11-26-stage1-report.html';

test('最初は既読もピンもない', async () => {
  const { call } = setup();
  const { status, body, headers } = await call('GET', '/api/state');
  assert.equal(status, 200);
  assert.deepEqual(body, { read: {}, pins: [] });
  assert.equal(headers['cache-control'], 'no-store');
});

test('既読にして、未読に戻せる', async () => {
  const { call } = setup();
  assert.deepEqual((await call('POST', '/api/read', { path: PAGE })).body, { path: PAGE, read: true });
  assert.deepEqual((await call('GET', '/api/state')).body.read, { [PAGE]: '2026-11-26T00:00:00.000Z' });
  assert.deepEqual((await call('POST', '/api/read', { path: PAGE, read: false })).body, { path: PAGE, read: false });
  assert.deepEqual((await call('GET', '/api/state')).body.read, {});
});

test('ピンを付け外しでき、案件名の順に返る', async () => {
  const { call } = setup();
  await call('POST', '/api/pin', { project: 'zeta' });
  await call('POST', '/api/pin', { project: 'alpha' });
  assert.deepEqual((await call('GET', '/api/state')).body.pins, ['alpha', 'zeta']);
  await call('POST', '/api/pin', { project: 'zeta', pinned: false });
  assert.deepEqual((await call('GET', '/api/state')).body.pins, ['alpha']);
});

test('形の違うパスと案件名は 400 で断り、保存しない', async () => {
  const { call, store } = setup();
  for (const path of ['../secret', 'pages/a/b.txt', 'pages/A/b.html', 'pages/a/b/c.html', 42, undefined]) {
    assert.equal((await call('POST', '/api/read', { path })).status, 400, String(path));
  }
  for (const project of ['Has Space', '../x', '', 7]) {
    assert.equal((await call('POST', '/api/pin', { project })).status, 400, String(project));
  }
  assert.equal(store.items.size, 0);
});

test('JSON でない本文、content-type の違い、大きすぎる本文は 400', async () => {
  const { call, handler } = setup();
  assert.equal((await call('POST', '/api/read', { path: PAGE }, { 'content-type': 'text/plain' })).status, 400);
  assert.equal((await call('POST', '/api/read', [PAGE])).status, 400);
  const broken = await handler({ rawPath: '/api/read', requestContext: { http: { method: 'POST' } }, headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(broken.statusCode, 400);
  assert.equal((await call('POST', '/api/read', { path: PAGE, pad: 'x'.repeat(3000) })).status, 400);
});

test('base64 で届いた本文も読める', async () => {
  const { handler, store } = setup();
  const response = await handler({
    rawPath: '/api/read',
    requestContext: { http: { method: 'POST' } },
    headers: { 'content-type': 'application/json' },
    isBase64Encoded: true,
    body: Buffer.from(JSON.stringify({ path: PAGE })).toString('base64'),
  });
  assert.equal(response.statusCode, 200);
  assert.equal(store.items.size, 1);
});

test('知らないパスとメソッドは 404、置き場の失敗は 500', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/api/unknown')).status, 404);
  assert.equal((await call('DELETE', '/api/state')).status, 404);
  const logs = [];
  const failing = createHandler({ store: { list: async () => { throw new Error('throttled'); } }, log: (entry) => logs.push(entry) });
  const response = await failing({ rawPath: '/api/state', requestContext: { http: { method: 'GET' } } });
  assert.equal(response.statusCode, 500);
  assert.equal(JSON.parse(response.body).error, 'internal error');
  assert.equal(logs[0].message, 'throttled');
});

test('返事を置くと、取り込み待ちとして新しい順に返る', async () => {
  const store = memoryStore();
  let clock = NOW;
  let n = 0;
  const handler = createHandler({ store, now: () => clock, randomId: () => `0000000${++n}` });
  const call = async (method, path, body) => {
    const response = await handler({ rawPath: path, requestContext: { http: { method, path } }, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: response.statusCode, body: JSON.parse(response.body) };
  };
  const first = await call('POST', '/api/inbox', { text: ' D1 は、推奨のとおりで進めてください。 ', page: PAGE });
  assert.deepEqual(first.body, { id: '20261126T000000Z-00000001', at: '2026-11-26T00:00:00.000Z' });
  clock += 61_000;
  await call('POST', '/api/inbox', { text: 'D2 キャッシュの置き場: Redis', page: PAGE });
  const { items } = (await call('GET', '/api/inbox')).body;
  assert.deepEqual(items.map((item) => item.id), ['20261126T000101Z-00000002', '20261126T000000Z-00000001']);
  assert.deepEqual(items[1], {
    id: '20261126T000000Z-00000001',
    text: 'D1 は、推奨のとおりで進めてください。',
    page: PAGE,
    project: '',
    at: '2026-11-26T00:00:00.000Z',
    status: 'open',
    doneAt: '',
  });
  // 既読とピンの一覧には混ざらない。
  assert.deepEqual((await call('GET', '/api/state')).body, { read: {}, pins: [] });
});

test('返事を取り込み済みにして、取り込み待ちに戻せる', async () => {
  const { call } = setup();
  const { id } = (await call('POST', '/api/inbox', { text: '返事', page: PAGE })).body;
  assert.deepEqual((await call('POST', '/api/inbox/done', { id })).body, { id, done: true });
  let [item] = (await call('GET', '/api/inbox')).body.items;
  assert.equal(item.status, 'done');
  assert.equal(item.doneAt, '2026-11-26T00:00:00.000Z');
  assert.equal(item.text, '返事', '本文は残る');
  await call('POST', '/api/inbox/done', { id, done: false });
  [item] = (await call('GET', '/api/inbox')).body.items;
  assert.deepEqual([item.status, item.doneAt], ['open', '']);
  assert.equal((await call('POST', '/api/inbox/done', { id: '20261126T000000Z-ffffffff' })).status, 404);
});

test('形の違う返事は 400 で断り、保存しない', async () => {
  const { call, store } = setup();
  assert.equal((await call('POST', '/api/inbox', { text: '', page: PAGE })).status, 400);
  assert.equal((await call('POST', '/api/inbox', { text: '   ', page: PAGE })).status, 400);
  assert.equal((await call('POST', '/api/inbox', { text: 'あ'.repeat(4001), page: PAGE })).status, 400);
  assert.equal((await call('POST', '/api/inbox', { text: '返事', page: '../secret' })).status, 400);
  assert.equal((await call('POST', '/api/inbox', { text: '依頼', project: 'Bad Name' })).status, 400);
  assert.equal((await call('POST', '/api/inbox', { text: '返事', page: PAGE, project: 'html-report' })).status, 400);
  assert.equal((await call('POST', '/api/inbox/done', { id: 'READ#x' })).status, 400);
  assert.equal(store.items.size, 0);
  // 4000 字の日本語は、本文の上限に収まる。
  assert.equal((await call('POST', '/api/inbox', { text: 'あ'.repeat(4000), page: PAGE })).status, 200);
});

test('ページを付けない依頼を置ける。宛先の案件は省略できる', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/api/inbox', { text: 'README の手順を見直して', project: 'html-report' })).status, 200);
  const [item] = (await call('GET', '/api/inbox')).body.items;
  assert.deepEqual([item.text, item.page, item.project, item.status], ['README の手順を見直して', '', 'html-report', 'open']);
});

test('宛先のない依頼も置ける', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/api/inbox', { text: '来週の予定を整理して' })).status, 200);
  assert.equal((await call('POST', '/api/inbox', { text: '宛先は空文字', project: '' })).status, 200);
  const { items } = (await call('GET', '/api/inbox')).body;
  assert.deepEqual(items.map((item) => [item.page, item.project]), [['', ''], ['', '']]);
});
