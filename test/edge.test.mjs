import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PAGE_CSP, SHELL_CSP } from '../scripts/dev-server.mjs';

// CloudFront Functions のコードは export を持たないので、ファイルを読んで handler を取り出す。
const source = readFileSync(new URL('../infra/edge/page-redirect.js', import.meta.url), 'utf8');
const handler = new Function(`${source}; return handler;`)();

const request = (uri, dest) => ({ request: { uri, headers: dest === undefined ? {} : { 'sec-fetch-dest': { value: dest } } } });

test('タブで直接開いたページは、閲覧画面へ送る', () => {
  const response = handler(request('/pages/html-report/2026-11-26-stage1-report.html', 'document'));
  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.location.value, '/#/html-report/2026-11-26-stage1-report');
  assert.equal(response.headers['cache-control'].value, 'no-store');
});

test('枠の中の表示と fetch は、そのまま通す', () => {
  for (const dest of ['iframe', 'empty', undefined]) {
    const event = request('/pages/html-report/2026-11-26-stage1-report.html', dest);
    assert.equal(handler(event), event.request, String(dest));
  }
});

test('ページの形でないパスは、送り先を作らずに通す', () => {
  for (const uri of ['/pages/', '/pages/a/b/c.html', '/pages/a/b.txt', '/pages/A/b.html', '/pages/a/../../index.html']) {
    const event = request(uri, 'document');
    assert.equal(handler(event), event.request, uri);
  }
});

test('手元のサーバーの CSP は、Terraform の設定と同じ', () => {
  const tf = readFileSync(new URL('../infra/cdn.tf', import.meta.url), 'utf8');
  const value = (name) => tf.match(new RegExp(`${name}\\s*=\\s*"([^"]+)"`))[1];
  assert.equal(value('page_csp'), PAGE_CSP);
  assert.equal(value('shell_csp'), SHELL_CSP);
});
