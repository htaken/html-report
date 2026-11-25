// 既読とピンを保存する Lambda の本体。CloudFront の /api/* から、Lambda の Function URL 経由で呼ばれる。
//
//   GET  /api/state                         { read: { "<ページのパス>": "<既読にした時刻>" }, pins: ["<案件>"] }
//   POST /api/read  { path, read }          read が false なら未読に戻す
//   POST /api/pin   { project, pinned }     pinned が false ならピンを外す
//
// 認証はここでは行わない。/api/* は CloudFront が署名付き Cookie を検証してから通す（infra/cdn.tf）。
// Function URL は IAM 認証で、呼べるのはこのサイトの CloudFront だけ（infra/functions.tf の権限）。
//
// テーブルは 1 つで、パーティションキー pk とソートキー sk を持つ。利用者は本人 1 人なので pk は固定。
//   pk = "STATE", sk = "READ#<ページのパス>"   属性 at（既読にした時刻）
//   pk = "STATE", sk = "PIN#<案件>"            属性 at（ピン留めした時刻）
//
// DynamoDB への操作は store で受け取る。テストでは Map を使った偽物を渡す。

const PK = 'STATE';
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

// 公開コマンドが作るパスと案件名の形（skills/html-report/scripts/publish.mjs の slugify）に合わせる。
const PAGE_PATH = /^pages\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.html$/;
const PROJECT = /^[a-z0-9-]{1,80}$/;

class BadRequest extends Error {}

function parseBody(event) {
  if (!String(event.headers?.['content-type'] ?? '').startsWith('application/json')) {
    throw new BadRequest('content-type は application/json にする');
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? '';
  if (raw.length > 2048) throw new BadRequest('本文が大きすぎる');
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* 下で 400 にする */ }
  throw new BadRequest('本文は JSON のオブジェクトにする');
}

/**
 * @param deps.store  { list(pk), put(pk, sk, attributes), remove(pk, sk) }
 * @param deps.now    () => ミリ秒
 */
export function createHandler({ store, now = Date.now, log = (entry) => console.error(JSON.stringify(entry)) }) {
  async function state() {
    const items = await store.list(PK);
    const read = {};
    const pins = [];
    for (const item of items) {
      if (item.sk.startsWith('READ#')) read[item.sk.slice(5)] = item.at;
      else if (item.sk.startsWith('PIN#')) pins.push(item.sk.slice(4));
    }
    return json(200, { read, pins: pins.sort() });
  }

  async function setRead(event) {
    const { path, read = true } = parseBody(event);
    if (typeof path !== 'string' || !PAGE_PATH.test(path)) throw new BadRequest('path の形が違う');
    if (read === false) await store.remove(PK, `READ#${path}`);
    else await store.put(PK, `READ#${path}`, { at: new Date(now()).toISOString() });
    return json(200, { path, read: read !== false });
  }

  async function setPin(event) {
    const { project, pinned = true } = parseBody(event);
    if (typeof project !== 'string' || !PROJECT.test(project)) throw new BadRequest('project の形が違う');
    if (pinned === false) await store.remove(PK, `PIN#${project}`);
    else await store.put(PK, `PIN#${project}`, { at: new Date(now()).toISOString() });
    return json(200, { project, pinned: pinned !== false });
  }

  return async function handler(event) {
    try {
      const method = event.requestContext?.http?.method ?? '';
      const pathname = event.rawPath ?? event.requestContext?.http?.path ?? '';
      if (method === 'GET' && pathname === '/api/state') return await state();
      if (method === 'POST' && pathname === '/api/read') return await setRead(event);
      if (method === 'POST' && pathname === '/api/pin') return await setPin(event);
      return json(404, { error: 'not found' });
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { error: error.message });
      log({ level: 'error', message: error instanceof Error ? error.message : '不明なエラー' });
      return json(500, { error: 'internal error' });
    }
  };
}
