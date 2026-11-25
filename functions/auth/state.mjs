// OAuth の state。ログインを始めたのがこのサイトであることを、戻ってきたときに確かめるための値。
//
// 中身（期限、乱数、ログイン後に戻る先）を base64url にし、HMAC-SHA256 の署名を付ける。
// サーバー側に保存しないので、DynamoDB などの置き場が要らない。
// HMAC の鍵は CloudFront の署名用秘密鍵から導出する。Lambda が既に持っている唯一の秘密だから。
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const FLOW_SECONDS = 30 * 60;

export class StateError extends Error {}

const deriveKey = (secret) => createHash('sha256').update(secret).update('html-report-state-v1').digest();
const sign = (key, payload) => createHmac('sha256', key).update(payload).digest('hex');

/**
 * ログイン後に戻る先として受け付けるのは、このサイトの中のパスだけ。
 * 外部の URL を受け付けると、ログイン直後の利用者を別のサイトへ送る踏み台になる。
 */
export function safeNext(next) {
  const value = String(next ?? '');
  const ok = value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') && value.length <= 1024
    && !/[\u0000-\u001f]/.test(value);
  return ok ? value : '/';
}

/**
 * クエリの next を読む。画面側は base64url で送る（web/app/app.js の encodeNext）。
 * 英数字と - _ だけの値は base64url として戻し、それ以外はそのままのパスとして扱う。どちらも safeNext を通す。
 */
export function decodeNext(value) {
  const text = String(value ?? '');
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return safeNext(text);
  return safeNext(Buffer.from(text, 'base64url').toString('utf8'));
}

export function createState(secret, { next = '/', now = Date.now() } = {}) {
  const payload = Buffer.from(JSON.stringify({
    expiresAt: Math.floor(now / 1000) + FLOW_SECONDS,
    nonce: randomBytes(16).toString('base64url'),
    next: safeNext(next),
  })).toString('base64url');
  return `${payload}.${sign(deriveKey(secret), payload)}`;
}

/** 署名と期限を確かめ、中身を返す。合わなければ StateError を投げる。 */
export function verifyState(value, secret, now = Date.now()) {
  const [payload, signature, extra] = String(value ?? '').split('.');
  // timingSafeEqual は長さが違うと例外を投げるので、形を確かめてから比べる。
  const same = Boolean(payload) && /^[a-f0-9]{64}$/.test(signature ?? '')
    && timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(deriveKey(secret), payload), 'hex'));
  if (extra !== undefined || !same) throw new StateError('state の署名が合わない');
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (!Number.isInteger(decoded.expiresAt) || decoded.expiresAt <= Math.floor(now / 1000)) {
    throw new StateError('state の期限が切れている');
  }
  return { ...decoded, next: safeNext(decoded.next) };
}
