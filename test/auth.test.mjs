import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { cloudFrontBase64, cookieHeaders, signedCookies } from '../functions/auth/cookies.mjs';
import { SESSION_SECONDS, cognitoApiEndpoint, createHandler } from '../functions/auth/handler.mjs';
import { FLOW_SECONDS, StateError, createState, decodeNext, safeNext, verifyState } from '../functions/auth/state.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const SITE = 'https://d111111abcdef8.cloudfront.net';
const COGNITO = 'https://html-report-test.auth.ap-northeast-1.amazoncognito.com';
const NOW = Date.UTC(2026, 10, 26, 0, 0, 0);

const decode = (value) => Buffer.from(value.replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/'), 'base64');

/** Cognito の応答を返す偽の fetch。呼ばれた URL を calls に残す。 */
function fakeFetch({ email = 'owner@example.com', verified = true, passkeys = 1, tokenStatus = 200 } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, init });
    const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (href.endsWith('/oauth2/token')) return json(tokenStatus, { access_token: 'access-token' });
    if (href.endsWith('/oauth2/userInfo')) return json(200, { email, email_verified: verified ? 'true' : 'false' });
    if (href.startsWith('https://cognito-idp.')) return json(200, { Credentials: Array.from({ length: passkeys }, () => ({})) });
    throw new Error(`想定していない fetch: ${href}`);
  };
  fn.calls = calls;
  return fn;
}

function handlerWith(options = {}, env = {}) {
  const fetchImpl = fakeFetch(options);
  const logs = [];
  const handler = createHandler({
    loadSecrets: async () => ({ privateKeyPem: privateKey, siteOrigin: SITE, clientId: 'client-123' }),
    env: { ownerEmail: 'Owner@Example.com', keyPairId: 'K2JCJMDEHXQW5F', cognitoOrigin: COGNITO, passkeyEnabled: false, ...env },
    fetch: fetchImpl,
    now: () => NOW,
    log: (entry) => logs.push(entry),
  });
  return { handler, fetchImpl, logs };
}

const callbackEvent = (state, extra = {}) => ({
  rawPath: '/auth/callback',
  queryStringParameters: { code: 'auth-code', state, ...extra.query },
  cookies: extra.cookies ?? ['html_report_pkce=verifier-value'],
});

test('署名付き Cookie は、公開鍵で検証できる', () => {
  const expiresAt = Math.floor(NOW / 1000) + SESSION_SECONDS;
  const cookies = signedCookies({ resource: `${SITE}/*`, expiresAt, keyPairId: 'K2JCJMDEHXQW5F', privateKeyPem: privateKey });
  const policy = decode(cookies['CloudFront-Policy']).toString('utf8');
  assert.deepEqual(JSON.parse(policy), {
    Statement: [{ Resource: `${SITE}/*`, Condition: { DateLessThan: { 'AWS:EpochTime': expiresAt } } }],
  });
  assert.ok(!/\s/.test(policy), 'ポリシーに空白を入れない');
  assert.ok(createVerify('RSA-SHA1').update(policy).verify(publicKey, decode(cookies['CloudFront-Signature'])));
  assert.equal(cookies['CloudFront-Key-Pair-Id'], 'K2JCJMDEHXQW5F');
  for (const value of Object.values(cookies)) assert.ok(!/[+=/]/.test(value), 'Cookie に使えない文字を含まない');
});

test('cloudFrontBase64 は + = / を置き換える', () => {
  assert.equal(cloudFrontBase64(Buffer.from([0xfb, 0xff, 0xfe])), '-~~-');
  assert.equal(cloudFrontBase64(Buffer.from('a')), 'YQ__');
});

test('cookieHeaders は HttpOnly と Secure を付け、maxAge 0 で値を消す', () => {
  const [set] = cookieHeaders({ 'CloudFront-Policy': 'abc' }, 60);
  assert.equal(set, 'CloudFront-Policy=abc; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=60');
  const [cleared] = cookieHeaders({ 'CloudFront-Policy': 'abc' }, 0);
  assert.equal(cleared, 'CloudFront-Policy=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
});

test('state は署名、期限、戻る先を確かめる', () => {
  const state = createState(privateKey, { next: '/#/proj/page', now: NOW });
  assert.equal(verifyState(state, privateKey, NOW).next, '/#/proj/page');
  assert.throws(() => verifyState(state, 'another-secret', NOW), StateError);
  assert.throws(() => verifyState(state, privateKey, NOW + (FLOW_SECONDS + 1) * 1000), StateError);
  assert.throws(() => verifyState(`${state}x`, privateKey, NOW), StateError);
  assert.throws(() => verifyState('', privateKey, NOW), StateError);
  assert.throws(() => verifyState(`.${'a'.repeat(64)}`, privateKey, NOW), StateError);
});

test('戻る先は、このサイトの中のパスだけ受け付ける', () => {
  assert.equal(safeNext('/#/proj/page'), '/#/proj/page');
  assert.equal(safeNext('https://evil.example/'), '/');
  assert.equal(safeNext('//evil.example/'), '/');
  assert.equal(safeNext('/\\evil.example'), '/');
  assert.equal(safeNext(undefined), '/');
  assert.equal(safeNext(`/${'a'.repeat(2000)}`), '/');
});

test('クエリの next は base64url でも、そのままのパスでも読める', () => {
  const encoded = Buffer.from('/#/proj/page').toString('base64url');
  assert.match(encoded, /^[A-Za-z0-9_-]+$/, '% で符号化が要る文字を含まない');
  assert.equal(decodeNext(encoded), '/#/proj/page');
  assert.equal(decodeNext('/#/proj/page'), '/#/proj/page');
  assert.equal(decodeNext(Buffer.from('https://evil.example/').toString('base64url')), '/');
  assert.equal(decodeNext('not-a-path'), '/');
  assert.equal(decodeNext(undefined), '/');
});

test('/auth/login は PKCE と state を付けて Cognito へ送る', async () => {
  const { handler } = handlerWith();
  const response = await handler({ rawPath: '/auth/login', queryStringParameters: { next: Buffer.from('/#/proj/page').toString('base64url') } });
  assert.equal(response.statusCode, 302);
  const url = new URL(response.headers.location);
  assert.equal(url.origin + url.pathname, `${COGNITO}/oauth2/authorize`);
  assert.equal(url.searchParams.get('client_id'), 'client-123');
  assert.equal(url.searchParams.get('redirect_uri'), `${SITE}/auth/callback`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(verifyState(url.searchParams.get('state'), privateKey, NOW).next, '/#/proj/page');
  assert.match(response.cookies[0], /^html_report_pkce=[A-Za-z0-9_-]{64}; Path=\/auth\/; Secure; HttpOnly; SameSite=Lax; Max-Age=1800$/);
});

test('/auth/callback は、本人なら Cookie を 3 つ発行して戻る先へ送る', async () => {
  const { handler, fetchImpl } = handlerWith();
  const state = createState(privateKey, { next: '/#/proj/page', now: NOW });
  const response = await handler(callbackEvent(state));
  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.location, '/#/proj/page');
  assert.equal(response.headers['cache-control'], 'no-store');
  const names = response.cookies.map((c) => c.split('=')[0]);
  assert.deepEqual(names, ['CloudFront-Policy', 'CloudFront-Signature', 'CloudFront-Key-Pair-Id', 'html_report_pkce']);
  assert.match(response.cookies[0], new RegExp(`Max-Age=${SESSION_SECONDS}$`));
  assert.match(response.cookies[3], /^html_report_pkce=; .*Max-Age=0$/);
  // トークンへの交換には、Cookie の verifier と同じ redirect_uri を渡す。
  const token = fetchImpl.calls.find((c) => c.href.endsWith('/oauth2/token'));
  assert.equal(token.init.body.get('code_verifier'), 'verifier-value');
  assert.equal(token.init.body.get('redirect_uri'), `${SITE}/auth/callback`);
});

test('/auth/callback は、別のメールアドレスと未確認のメールアドレスを 401 で断る', async () => {
  const state = createState(privateKey, { now: NOW });
  for (const options of [{ email: 'someone@example.com' }, { verified: false }]) {
    const { handler } = handlerWith(options);
    const response = await handler(callbackEvent(state));
    // 403 は CloudFront がログイン案内に差し替えるので使わない。
    assert.equal(response.statusCode, 401);
    assert.equal(response.cookies, undefined);
  }
});

test('/auth/callback は、state が合わなければ 400、Cognito が失敗すれば 500 を返す', async () => {
  const good = createState(privateKey, { now: NOW });
  assert.equal((await handlerWith().handler(callbackEvent('broken.state'))).statusCode, 400);
  assert.equal((await handlerWith().handler(callbackEvent(good, { cookies: [] }))).statusCode, 400);
  const failing = handlerWith({ tokenStatus: 400 });
  assert.equal((await failing.handler(callbackEvent(good))).statusCode, 500);
  assert.equal(failing.logs[0].level, 'error');
});

test('パスキーが有効で 0 件なら、ログイン直後に登録ページへ送る', async () => {
  const state = createState(privateKey, { next: '/#/proj/page', now: NOW });
  const none = await handlerWith({ passkeys: 0 }, { passkeyEnabled: true }).handler(callbackEvent(state));
  const url = new URL(none.headers.location);
  assert.equal(url.origin + url.pathname, `${COGNITO}/passkeys/add`);
  assert.equal(url.searchParams.get('redirect_uri'), `${SITE}/auth/callback`);
  assert.equal(none.cookies.length, 4, 'Cookie は登録の前に発行しておく');
  const some = await handlerWith({ passkeys: 2 }, { passkeyEnabled: true }).handler(callbackEvent(state));
  assert.equal(some.headers.location, '/#/proj/page');
  // 登録ページから戻ったとき（code なし）は、発行済みの Cookie で一覧へ入る。
  const back = await handlerWith().handler({ rawPath: '/auth/callback', queryStringParameters: { result: 'success' }, cookies: ['CloudFront-Policy=abc'] });
  assert.equal(back.headers.location, '/');
});

test('/auth/logout は Cookie を消して Cognito のログアウトへ送る', async () => {
  const response = await handlerWith().handler({ rawPath: '/auth/logout' });
  const url = new URL(response.headers.location);
  assert.equal(url.origin + url.pathname, `${COGNITO}/logout`);
  assert.equal(url.searchParams.get('logout_uri'), `${SITE}/public/logged-out.html`);
  assert.equal(response.cookies.length, 3);
  for (const cookie of response.cookies) assert.match(cookie, /=; .*Max-Age=0$/);
});

test('エラーの画面は、CSP で止められる style 属性と <style> を使わない', async () => {
  const response = await handlerWith().handler({ rawPath: '/auth/unknown' });
  assert.ok(!/style=|<style/.test(response.body));
  assert.ok(response.body.includes('<link rel="stylesheet" href="/public/plain.css">'));
});

test('知らないパスは 404、Cognito の API の入口はドメインから作る', async () => {
  assert.equal((await handlerWith().handler({ rawPath: '/auth/unknown' })).statusCode, 404);
  assert.equal(cognitoApiEndpoint(COGNITO), 'https://cognito-idp.ap-northeast-1.amazonaws.com/');
});
