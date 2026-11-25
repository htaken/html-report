// 認証用の Lambda の本体。CloudFront の /auth/* から、Lambda の Function URL 経由で呼ばれる。
//
//   GET /auth/login?next=/…  Cognito のログイン画面へ送る
//   GET /auth/callback       Cognito から戻る先。本人のメールアドレスを確かめ、署名付き Cookie を発行する
//   GET /auth/passkey        Cognito のパスキー登録ページへ送る
//   GET /auth/logout         Cookie を消し、Cognito からもログアウトする
//
// 流れは minorun365/html-share の functions/auth-handler.ts（Apache-2.0）に合わせている。
// 違う点: ログイン後に戻る先（next）を state に入れる、サイトの URL とクライアント ID を
// 環境変数の代わりに Parameter Store から読む（Terraform の依存の循環を避けるため。infra/README.md 参照）。
//
// 外部への依存（Parameter Store、fetch、時計）は deps で受け取る。テストでは偽物を渡す。
import { createHash, randomBytes } from 'node:crypto';
import { COOKIE_NAMES, cookieHeaders, signedCookies } from './cookies.mjs';
import { FLOW_SECONDS, StateError, createState, decodeNext, safeNext, verifyState } from './state.mjs';

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const PKCE_COOKIE = 'html_report_pkce';
// aws.cognito.signin.user.admin は、ログイン直後にパスキーの数を数える ListWebAuthnCredentials に要る。
export const LOGIN_SCOPE = 'openid email aws.cognito.signin.user.admin';

const noStore = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };

function redirect(location, cookies = []) {
  return { statusCode: 302, headers: { location, ...noStore }, cookies };
}

// 403 は返さない。CloudFront は 403 をログイン案内のページに差し替える設定なので（infra/cdn.tf）、
// ここで 403 を返すと、拒否の理由が案内のページに置き換わって再ログインの繰り返しになる。
function failure(statusCode, message) {
  // スタイルは /public/plain.css を読む。この応答には style-src 'self' の CSP が付くので（infra/cdn.tf の shell_csp）、
  // style 属性や <style> は適用されない。/public/* は Cookie がなくても読める。
  return {
    statusCode,
    headers: { 'content-type': 'text/html; charset=utf-8', ...noStore },
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ログインできませんでした</title><link rel="stylesheet" href="/public/plain.css"></head><body><main class="plain"><h1>ログインできませんでした</h1><p>${message}</p><p><a class="primary" href="/auth/login">もう一度ログインする</a></p></main></body></html>`,
  };
}

function cookieMap(event) {
  const result = {};
  for (const cookie of event.cookies ?? []) {
    const index = cookie.indexOf('=');
    if (index > 0) result[cookie.slice(0, index)] = cookie.slice(index + 1);
  }
  return result;
}

/** Managed Login のドメイン（<prefix>.auth.<region>.amazoncognito.com）から、ユーザープール API の入口を作る。 */
export function cognitoApiEndpoint(cognitoOrigin) {
  const match = new URL(cognitoOrigin).host.match(/\.auth\.([a-z0-9-]+)\.amazoncognito\.com$/);
  if (!match) throw new Error('COGNITO_ORIGIN からリージョンを読み取れない');
  return `https://cognito-idp.${match[1]}.amazonaws.com/`;
}

/**
 * @param deps.loadSecrets  () => Promise<{ privateKeyPem, siteOrigin, clientId }>
 * @param deps.env          { ownerEmail, keyPairId, cognitoOrigin, passkeyEnabled }
 * @param deps.fetch        fetch と同じ形の関数
 * @param deps.now          () => ミリ秒
 * @param deps.log          (object) => void
 */
export function createHandler({ loadSecrets, env, fetch: fetchImpl = fetch, now = Date.now, log = (entry) => console.error(JSON.stringify(entry)) }) {
  const cognitoUrl = (pathname) => new URL(pathname, env.cognitoOrigin);

  async function login(event, cognitoPath = '/oauth2/authorize') {
    const { privateKeyPem, siteOrigin, clientId } = await loadSecrets();
    // PKCE: verifier はブラウザの Cookie にだけ置き、Cognito には SHA-256 のハッシュ（challenge）を渡す。
    // 認可コードを横取りされても、verifier がなければトークンに交換できない。
    const verifier = randomBytes(48).toString('base64url');
    const authorize = cognitoUrl(cognitoPath);
    authorize.search = new URLSearchParams({
      client_id: clientId,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      redirect_uri: `${siteOrigin}/auth/callback`,
      response_type: 'code',
      scope: LOGIN_SCOPE,
      state: createState(privateKeyPem, { next: decodeNext(event.queryStringParameters?.next), now: now() }),
    }).toString();
    return redirect(authorize.toString(), [
      `${PKCE_COOKIE}=${verifier}; Path=/auth/; Secure; HttpOnly; SameSite=Lax; Max-Age=${FLOW_SECONDS}`,
    ]);
  }

  // ログインした本人のパスキーの数。数えられなかったときは null を返し、ログインは止めない。
  async function countPasskeys(accessToken) {
    try {
      const response = await fetchImpl(cognitoApiEndpoint(env.cognitoOrigin), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-amz-json-1.1',
          'x-amz-target': 'AWSCognitoIdentityProviderService.ListWebAuthnCredentials',
        },
        body: JSON.stringify({ AccessToken: accessToken, MaxResults: 20 }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`ListWebAuthnCredentials が失敗した: ${response.status}`);
      const body = await response.json();
      return Array.isArray(body.Credentials) ? body.Credentials.length : null;
    } catch (error) {
      log({ level: 'warn', message: error instanceof Error ? error.message : 'パスキーを数えられなかった' });
      return null;
    }
  }

  async function callback(event) {
    const { privateKeyPem, siteOrigin, clientId } = await loadSecrets();
    const query = event.queryStringParameters ?? {};
    const cookies = cookieMap(event);
    // パスキーの登録ページは、登録後に code を付けず ?result=success だけで戻す。
    // 既に Cookie を発行済みなら一覧へ、まだなら通常のログインへ流す（Cognito 側のセッションが残っているので画面は挟まらない）。
    if (!query.code && cookies['CloudFront-Policy']) return redirect('/');
    if (!query.code && query.result === 'success') return login(event);
    const verifier = cookies[PKCE_COOKIE];
    if (!query.code || !query.state || !verifier) return failure(400, 'ログインの情報がそろっていません。');
    const state = verifyState(query.state, privateKeyPem, now());

    const redirectUri = `${siteOrigin}/auth/callback`;
    const tokenResponse = await fetchImpl(cognitoUrl('/oauth2/token'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        code: query.code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!tokenResponse.ok) throw new Error(`トークンへの交換が失敗した: ${tokenResponse.status}`);
    const tokens = await tokenResponse.json();
    if (!tokens.access_token) throw new Error('アクセストークンがない');

    const userInfoResponse = await fetchImpl(cognitoUrl('/oauth2/userInfo'), {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!userInfoResponse.ok) throw new Error(`userInfo が失敗した: ${userInfoResponse.status}`);
    const userInfo = await userInfoResponse.json();
    // ユーザープールに登録されたのが本人だけでも、ここでメールアドレスを照合する。
    // プールに別のユーザーが足されても、このサイトを開けるのは本人だけにするため。
    const isOwner = String(userInfo.email ?? '').toLowerCase() === env.ownerEmail.toLowerCase()
      && String(userInfo.email_verified) === 'true';
    if (!isOwner) return failure(401, 'このアカウントでは開けません。');

    const signed = signedCookies({
      resource: `${siteOrigin}/*`,
      expiresAt: Math.floor(now() / 1000) + SESSION_SECONDS,
      keyPairId: env.keyPairId,
      privateKeyPem,
    });
    // Cognito は、管理者が作ったユーザーにパスキーの登録を勧めない。0 件ならここで登録ページへ回す。
    const passkeys = env.passkeyEnabled ? await countPasskeys(tokens.access_token) : null;
    const next = passkeys === 0
      ? `${cognitoUrl('/passkeys/add')}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri })}`
      : state.next;
    return redirect(next, [
      ...cookieHeaders(signed, SESSION_SECONDS),
      `${PKCE_COOKIE}=; Path=/auth/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`,
    ]);
  }

  async function logout() {
    const { siteOrigin, clientId } = await loadSecrets();
    const url = cognitoUrl('/logout');
    url.search = new URLSearchParams({ client_id: clientId, logout_uri: `${siteOrigin}/public/logged-out.html` }).toString();
    return redirect(url.toString(), cookieHeaders(Object.fromEntries(COOKIE_NAMES.map((name) => [name, ''])), 0));
  }

  return async function handler(event) {
    try {
      const pathname = event.rawPath ?? event.requestContext?.http?.path ?? '';
      if (pathname === '/auth/login') return await login(event);
      if (pathname === '/auth/passkey') return await login(event, '/passkeys/add');
      if (pathname === '/auth/callback') return await callback(event);
      if (pathname === '/auth/logout') return await logout();
      return failure(404, 'ページが見つかりません。');
    } catch (error) {
      if (error instanceof StateError) return failure(400, 'ログインの手続きが古くなりました。');
      log({ level: 'error', message: error instanceof Error ? error.message : '不明なエラー' });
      return failure(500, 'しばらくしてから、もう一度お試しください。');
    }
  };
}

export { safeNext };
