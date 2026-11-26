import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bodySkeleton } from '../skills/html-report/scripts/new-page.mjs';
import { decodeEntities, mergeList, publishFile, slugify, syncToS3, withLock } from '../skills/html-report/scripts/publish.mjs';

// テストは利用者の設定（~/.config/html-report/config.json）を読まない。読むと、公開先が S3 のときに本番のサイトへページを置く。
process.env.HTML_REPORT_CONFIG = path.join(os.tmpdir(), 'html-report-test-no-such-config.json');

const fragment = bodySkeleton({ title: 'S3 のテスト', date: new Date(2026, 10, 26) }).replaceAll('【見本】', '');
const NOW = new Date(2026, 10, 26, 9, 0);

function workspace() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'html-report-s3-'));
  const page = path.join(dir, 'cache-design.html');
  writeFileSync(page, fragment);
  const config = { target: 's3', bucket: 'my-bucket', siteUrl: 'https://d111.cloudfront.net', profile: 'study', region: 'ap-northeast-1', localDir: path.join(dir, 'local') };
  return { dir, page, config };
}

/** AWS CLI の代わり。バケットの中身を Map で持ち、呼ばれた引数を calls に残す。 */
function fakeAws({ failWith } = {}) {
  const objects = new Map();
  const calls = [];
  const run = (args, input) => {
    calls.push(args);
    if (failWith) throw new Error(failWith);
    const [, , from, to] = args;
    if (to === '-') {
      const key = from.replace('s3://my-bucket/', '');
      if (!objects.has(key)) throw new Error('fatal error: An error occurred (404) when calling the HeadObject operation: Key "data/list.json" does not exist');
      return objects.get(key).body;
    }
    objects.set(to.replace('s3://my-bucket/', ''), { body: input, contentType: args[args.indexOf('--content-type') + 1] });
    return '';
  };
  return { run, objects, calls };
}

test('S3 への公開は、ページと一覧を置き、閲覧画面の URL を返す', () => {
  const { page, config } = workspace();
  const aws = fakeAws();
  const result = publishFile(page, { project: 'My Project', now: NOW, config, run: aws.run });
  assert.equal(result.target, 's3');
  assert.equal(result.url, 'https://d111.cloudfront.net/#/my-project/2026-11-26-cache-design');
  assert.equal(result.fallbackReason, undefined);
  const stored = aws.objects.get('pages/my-project/2026-11-26-cache-design.html');
  assert.ok(stored.body.startsWith('<!doctype html>'), '組み立て済みの HTML を置く');
  assert.equal(stored.contentType, 'text/html; charset=utf-8');
  const list = JSON.parse(aws.objects.get('data/list.json').body);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'S3 のテスト');
  // すべての呼び出しにプロファイルとリージョンを渡し、キャッシュさせない。
  for (const call of aws.calls) {
    assert.deepEqual(call.slice(-4), ['--profile', 'study', '--region', 'ap-northeast-1']);
  }
  assert.ok(aws.calls.filter((c) => c[3] !== '-').every((c) => c.includes('no-store')));
});

test('2 回目の公開は、S3 上の一覧に足す', () => {
  const { page, config } = workspace();
  const aws = fakeAws();
  publishFile(page, { project: 'a', slug: 'first', now: new Date(2026, 10, 25, 9, 0), config, run: aws.run });
  publishFile(page, { project: 'a', slug: 'second', now: NOW, config, run: aws.run });
  const list = JSON.parse(aws.objects.get('data/list.json').body);
  assert.deepEqual(list.map((e) => e.slug), ['second', 'first']);
});

test('S3 へ送れないときは、ローカルに置いて理由を返す', () => {
  const { page, config } = workspace();
  const aws = fakeAws({ failWith: 'Your session has expired. Please reauthenticate using \'aws login\'.' });
  const result = publishFile(page, { project: 'a', now: NOW, config, run: aws.run });
  assert.equal(result.target, 'local');
  assert.match(result.fallbackReason, /session has expired/);
  assert.ok(result.url.startsWith('file://'));
  assert.ok(existsSync(path.join(config.localDir, 'pages/a/2026-11-26-cache-design.html')));
  assert.equal(JSON.parse(readFileSync(path.join(config.localDir, 'list.json'), 'utf8')).length, 1);
});

test('sync は、ローカルにだけあるページを S3 へ送る', () => {
  const { page, config } = workspace();
  // 1 件目は S3 へ送れずローカルに残り、2 件目は S3 に直接置かれる。
  publishFile(page, { project: 'a', slug: 'offline', now: new Date(2026, 10, 25, 9, 0), config, run: fakeAws({ failWith: 'expired' }).run });
  const aws = fakeAws();
  publishFile(page, { project: 'a', slug: 'online', now: NOW, config, run: aws.run });
  const urls = syncToS3({ config, run: aws.run });
  assert.deepEqual(urls, ['https://d111.cloudfront.net/#/a/2026-11-25-offline']);
  assert.ok(aws.objects.has('pages/a/2026-11-25-offline.html'));
  assert.deepEqual(JSON.parse(aws.objects.get('data/list.json').body).map((e) => e.slug), ['online', 'offline']);
  assert.deepEqual(syncToS3({ config, run: aws.run }), [], '2 回目は送るものがない');
});

test('sync は、S3 へ送れない間に公開し直したページも送る', () => {
  const { page, config } = workspace();
  const aws = fakeAws();
  // 午前に S3 へ公開し、午後に S3 へ送れない状態で同じ名前を公開し直す。
  publishFile(page, { project: 'a', slug: 'report', now: new Date(2026, 10, 26, 9, 0), config, run: aws.run });
  const before = aws.objects.get('pages/a/2026-11-26-report.html').body;
  writeFileSync(page, fragment.replace('結論を一文で書く。', '午後に書き直した結論です。'));
  const offline = publishFile(page, { project: 'a', slug: 'report', now: new Date(2026, 10, 26, 15, 0), config, run: fakeAws({ failWith: 'expired' }).run });
  assert.equal(offline.target, 'local');
  assert.equal(aws.objects.get('pages/a/2026-11-26-report.html').body, before, 'S3 には午前の内容が残っている');
  assert.deepEqual(syncToS3({ config, run: aws.run }), ['https://d111.cloudfront.net/#/a/2026-11-26-report']);
  assert.ok(aws.objects.get('pages/a/2026-11-26-report.html').body.includes('午後に書き直した結論です。'));
  assert.deepEqual(syncToS3({ config, run: aws.run }), [], '送ったあとは対象がない');
});

test('題の文字参照は、一覧に入れる前に元の文字へ戻す', () => {
  const { dir, config } = workspace();
  const page = path.join(dir, 'compare.html');
  writeFileSync(page, fragment.replace('title: S3 のテスト', 'title: S3 & CloudFront の <比較>'));
  const aws = fakeAws();
  const result = publishFile(page, { project: 'a', now: NOW, config, run: aws.run });
  assert.equal(result.entry.title, 'S3 & CloudFront の <比較>');
  assert.ok(aws.objects.get(result.entry.path).body.includes('<title>S3 &amp; CloudFront の &lt;比較&gt;</title>'), 'HTML の中では文字参照にする');
  assert.equal(decodeEntities('&amp;lt;'), '&lt;', '1 回だけ戻す');
});

test('長い案件名とファイル名は、閲覧画面が受け付ける長さに切る', () => {
  const { dir, config } = workspace();
  const page = path.join(dir, `${'long-name-'.repeat(20)}.html`);
  writeFileSync(page, fragment);
  const result = publishFile(page, { project: 'p'.repeat(200), now: NOW, config, run: fakeAws().run });
  // web/app/app.js の ROUTE と functions/api/handler.mjs の PAGE_PATH と同じ形。
  assert.match(result.entry.path, /^pages\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.html$/);
  assert.equal(result.entry.project.length, 80);
  assert.equal(slugify('abc-def', 'x', 4), 'abc', '切ったあとの末尾のハイフンは除く');
});

test('mergeList は同じパスの行を置き換え、新しい順に並べる', () => {
  const list = mergeList([{ path: 'a', publishedAt: '2026-11-25T00:00:00Z', title: 'old' }, { path: 'b', publishedAt: '2026-11-24T00:00:00Z' }], { path: 'a', publishedAt: '2026-11-26T00:00:00Z', title: 'new' });
  assert.deepEqual(list.map((e) => `${e.path}:${e.title ?? ''}`), ['a:new', 'b:']);
  assert.deepEqual(mergeList('broken', { path: 'a', publishedAt: 'x' }).length, 1);
});

test('withLock は古い鍵を外し、処理のあとで鍵を消す', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'html-report-lock-'));
  const lock = path.join(dir, 'publish.lock');
  mkdirSync(lock);
  // 残っていた鍵を「古い」と判定させるため、期限を 0 にする。
  assert.equal(withLock(lock, () => 'done', { staleMs: -1 }), 'done');
  assert.equal(existsSync(lock), false);
  assert.throws(() => withLock(lock, () => { throw new Error('boom'); }), /boom/);
  assert.equal(existsSync(lock), false, '失敗しても鍵を残さない');
});

test('判断ブロックのあるページは hasDecisions が true になる', () => {
  const { dir, page, config } = workspace();
  // ひな形には判断ブロックが 1 つ入っている。
  assert.equal(publishFile(page, { project: 'a', now: NOW, config, run: fakeAws().run }).hasDecisions, true);
  const plain = path.join(dir, 'plain.html');
  writeFileSync(plain, fragment.replace(/<fieldset class="decide"[\s\S]*?<\/fieldset>/, '').replace(/<div class="block" id="reply">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/, ''));
  assert.equal(publishFile(plain, { project: 'a', now: NOW, config, run: fakeAws().run }).hasDecisions, false);
});
