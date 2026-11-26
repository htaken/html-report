// 既読、ピン、インボックスを保存する Lambda の本体。CloudFront の /api/* から、Lambda の Function URL 経由で呼ばれる。
//
//   GET  /api/state                         { read: { "<ページのパス>": "<既読にした時刻>" }, pins: ["<案件>"] }
//   POST /api/read  { path, read }          read が false なら未読に戻す
//   POST /api/pin   { project, pinned }     pinned が false ならピンを外す
//   GET  /api/inbox                         { items: [{ id, text, page, project, at, status, doneAt }] }  新しい順、50 件まで
//   POST /api/inbox { text, page }          判断の返事を置く。page は、返事の対象のページのパス
//   POST /api/inbox { text, project }       依頼を置く。page を付けない。project は宛先の案件で、省略できる
//   POST /api/inbox/done { id, done }       done が false なら、取り込み待ちに戻す
//
// 認証はここでは行わない。/api/* は CloudFront が署名付き Cookie を検証してから通す（infra/cdn.tf）。
// Function URL は IAM 認証で、呼べるのはこのサイトの CloudFront だけ（infra/functions.tf の権限）。
//
// テーブルは 1 つで、パーティションキー pk とソートキー sk を持つ。利用者は本人 1 人なので pk は固定。
//   pk = "STATE", sk = "READ#<ページのパス>"   属性 at（既読にした時刻）
//   pk = "STATE", sk = "PIN#<案件>"            属性 at（ピン留めした時刻）
//   pk = "INBOX", sk = "<時刻>-<乱数>"         属性 at（置いた時刻）、text、status（open か done）、doneAt、
//                                              page（返事のとき）、project（依頼で宛先を指定したとき）
//
// インボックスの行は、Mac の html-report コマンドも AWS CLI で直接読み書きする
// （skills/html-report/scripts/inbox.mjs）。属性の名前と値の形は、両方で合わせる。
//
// DynamoDB への操作は store で受け取る。テストでは Map を使った偽物を渡す。

import { randomBytes } from 'node:crypto';

const PK = 'STATE';
const INBOX = 'INBOX';
const INBOX_LIMIT = 50;
const TEXT_MAX = 4000;
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

// 公開コマンドが作るパスと案件名の形（skills/html-report/scripts/publish.mjs の slugify）に合わせる。
const PAGE_PATH = /^pages\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.html$/;
const PROJECT = /^[a-z0-9-]{1,80}$/;
// インボックスの行の名前。時刻（秒まで）と乱数で、名前の順が置いた順になる。
const INBOX_ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

class BadRequest extends Error {}

function parseBody(event, maxLength = 2048) {
  if (!String(event.headers?.['content-type'] ?? '').startsWith('application/json')) {
    throw new BadRequest('content-type は application/json にする');
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? '';
  if (raw.length > maxLength) throw new BadRequest('本文が大きすぎる');
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* 下で 400 にする */ }
  throw new BadRequest('本文は JSON のオブジェクトにする');
}

/**
 * @param deps.store     { list(pk), put(pk, sk, attributes), remove(pk, sk) }。属性の値はすべて文字列
 * @param deps.now       () => ミリ秒
 * @param deps.randomId  () => 16 進 8 桁。同じ秒に置かれた行の名前を分ける
 */
export function createHandler({
  store,
  now = Date.now,
  randomId = () => randomBytes(4).toString('hex'),
  log = (entry) => console.error(JSON.stringify(entry)),
}) {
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

  const inboxItem = (item) => ({
    id: item.sk,
    text: item.text ?? '',
    page: item.page ?? '',
    project: item.project ?? '',
    at: item.at ?? '',
    status: item.status === 'done' ? 'done' : 'open',
    doneAt: item.doneAt ?? '',
  });

  async function listInbox() {
    const items = (await store.list(INBOX)).map(inboxItem).sort((a, b) => (a.id < b.id ? 1 : -1));
    return json(200, { items: items.slice(0, INBOX_LIMIT) });
  }

  async function addInbox(event) {
    const { text, page, project } = parseBody(event, 16384);
    if (typeof text !== 'string' || !text.trim() || text.length > TEXT_MAX) throw new BadRequest(`text は 1 字以上 ${TEXT_MAX} 字以下にする`);
    // page があれば、そのページへの返事。なければ依頼で、宛先の案件（project）を付けられる。
    const target = {};
    if (page !== undefined) {
      if (typeof page !== 'string' || !PAGE_PATH.test(page)) throw new BadRequest('page の形が違う');
      if (project !== undefined) throw new BadRequest('page と project は同時に指定しない');
      target.page = page;
    } else if (project !== undefined && project !== '') {
      if (typeof project !== 'string' || !PROJECT.test(project)) throw new BadRequest('project の形が違う');
      target.project = project;
    }
    const at = new Date(now()).toISOString();
    // 2026-11-26T05:12:33.123Z → 20261126T051233Z
    const id = `${at.slice(0, 19).replace(/[-:]/g, '')}Z-${randomId()}`;
    await store.put(INBOX, id, { at, text: text.trim(), ...target, status: 'open' });
    return json(200, { id, at });
  }

  async function setInboxDone(event) {
    const { id, done = true } = parseBody(event);
    if (typeof id !== 'string' || !INBOX_ID.test(id)) throw new BadRequest('id の形が違う');
    const item = (await store.list(INBOX)).find((entry) => entry.sk === id);
    if (!item) return json(404, { error: 'not found' });
    const { sk, ...attributes } = item;
    if (done === false) {
      delete attributes.doneAt;
      await store.put(INBOX, id, { ...attributes, status: 'open' });
    } else {
      await store.put(INBOX, id, { ...attributes, status: 'done', doneAt: new Date(now()).toISOString() });
    }
    return json(200, { id, done: done !== false });
  }

  return async function handler(event) {
    try {
      const method = event.requestContext?.http?.method ?? '';
      const pathname = event.rawPath ?? event.requestContext?.http?.path ?? '';
      if (method === 'GET' && pathname === '/api/state') return await state();
      if (method === 'POST' && pathname === '/api/read') return await setRead(event);
      if (method === 'POST' && pathname === '/api/pin') return await setPin(event);
      if (method === 'GET' && pathname === '/api/inbox') return await listInbox();
      if (method === 'POST' && pathname === '/api/inbox') return await addInbox(event);
      if (method === 'POST' && pathname === '/api/inbox/done') return await setInboxDone(event);
      return json(404, { error: 'not found' });
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { error: error.message });
      log({ level: 'error', message: error instanceof Error ? error.message : '不明なエラー' });
      return json(500, { error: 'internal error' });
    }
  };
}
