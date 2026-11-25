// CloudFront の署名付き Cookie を作る。
//
// CloudFront は、キーグループに登録した公開鍵で次の 3 つの Cookie を検証する。
//   CloudFront-Policy       どの URL を、いつまで開けるかを書いた JSON（カスタムポリシー）
//   CloudFront-Signature    その JSON に対する RSA-SHA1 の署名
//   CloudFront-Key-Pair-Id  署名に使った鍵の ID（aws_cloudfront_public_key の id）
// 参考: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-setting-signed-cookie-custom-policy.html
//
// AWS SDK の @aws-sdk/cloudfront-signer と同じ処理を node:crypto だけで書いている。
// Lambda の実行環境に入っている保証のないパッケージに頼らず、zip にコードだけを入れて済ませるため。
import { createSign } from 'node:crypto';

/** CloudFront が求める base64 の変種。URL と Cookie で使えない 3 文字を置き換える。 */
export function cloudFrontBase64(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/=/g, '_').replace(/\//g, '~');
}

/** resource（例: https://d111.cloudfront.net/*）を expiresAt（UNIX 秒）まで開けるポリシー。空白を入れない。 */
export function customPolicy(resource, expiresAt) {
  return JSON.stringify({
    Statement: [{ Resource: resource, Condition: { DateLessThan: { 'AWS:EpochTime': expiresAt } } }],
  });
}

export function signedCookies({ resource, expiresAt, keyPairId, privateKeyPem }) {
  const policy = customPolicy(resource, expiresAt);
  const signature = createSign('RSA-SHA1').update(policy).sign(privateKeyPem);
  return {
    'CloudFront-Policy': cloudFrontBase64(Buffer.from(policy, 'utf8')),
    'CloudFront-Signature': cloudFrontBase64(signature),
    'CloudFront-Key-Pair-Id': keyPairId,
  };
}

// HttpOnly: ページ内のスクリプトから読めない。SameSite=Lax: 他サイトからの POST には付かない。
const attributes = (maxAge) => `Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

/** Lambda の応答の cookies に入れる文字列。maxAge に 0 を渡すと、同じ名前の Cookie を消す。 */
export function cookieHeaders(values, maxAge) {
  return Object.entries(values).map(([name, value]) => `${name}=${maxAge > 0 ? value : ''}; ${attributes(maxAge)}`);
}

export const COOKIE_NAMES = ['CloudFront-Policy', 'CloudFront-Signature', 'CloudFront-Key-Pair-Id'];
