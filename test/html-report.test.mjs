import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkSource } from '../skills/html-report/scripts/check.mjs';
import { SUPERSEDED, checkReport, isTopicOnly } from '../skills/html-report/scripts/check-report.mjs';
import { assemble, bodySkeleton, dateWithWeekday, isFragment, readerPage, reportSkeleton, sizeFigures } from '../skills/html-report/scripts/new-page.mjs';
import { loadConfig, publishFile, slugify } from '../skills/html-report/scripts/publish.mjs';

// テストは利用者の設定（~/.config/html-report/config.json）を読まない。読むと、公開先が S3 のときに本番のサイトへページを置く。
process.env.HTML_REPORT_CONFIG = path.join(os.tmpdir(), 'html-report-test-no-such-config.json');

const fragment = bodySkeleton({ title: 'テストの報告', date: new Date(2026, 10, 26) });
const skeleton = reportSkeleton({ title: 'テストの報告', date: new Date(2026, 10, 26) });
// 見本の目印だけを取り除いた、検査を通るはずのページ。
const clean = skeleton.replaceAll('【見本】', '');
const cleanFragment = fragment.replaceAll('【見本】', '');
const has = (lines, part) => lines.some((l) => l.includes(part));

test('本文ファイルは、スタイルとスクリプトを付けた 1 枚の HTML に組み立てられる', () => {
  assert.equal(isFragment(fragment), true);
  assert.equal(isFragment(skeleton), false);
  assert.ok(!/<style\b|<script\b/.test(fragment));
  const page = assemble(fragment);
  assert.ok(page.startsWith('<!doctype html>'));
  assert.ok(page.includes('<title>テストの報告</title>'));
  assert.ok(page.includes('<script data-html-report="reply">'));
  assert.ok(page.includes(':root[data-brief="light"]'));
  assert.ok(!page.includes('<!-- html-report'));
});

test('本文ファイルのまま検査でき、style を書くと NG になる', () => {
  assert.deepEqual(checkSource(cleanFragment), { ng: [], warn: [] });
  assert.ok(has(checkSource(cleanFragment.replace('<div class="wrap">', '<style>p{color:red}</style><div class="wrap">')).ng, '本文ファイルに <style>'));
});

test('図のない報告も公開できる。節の数が増えても、図を求めない', () => {
  const noFigure = cleanFragment.replace(/<figure[\s\S]*?<\/figure>/, '');
  const threeSections = noFigure.replace('<section id="s2">', '<section id="s3"><h2>三つ目</h2><p>本文</p></section>\n<section id="s2">');
  assert.ok(!/<svg/.test(noFigure));
  assert.deepEqual(checkSource(noFigure), { ng: [], warn: [] });
  assert.deepEqual(checkSource(threeSections), { ng: [], warn: [] });
  // 前の版で作った本文ファイルに残っている設定は、読み飛ばす。
  assert.deepEqual(checkSource(noFigure.replace('triage: required', 'triage: required\nfigures: required')).ng, []);
});

test('採らない検査の目印は、vendor の検査に今もある', () => {
  // vendor を更新して文面が変わると、採らないはずの検査が黙って戻る。
  const vendor = readFileSync(new URL('../skills/html-report/scripts/vendor/check-html.mjs', import.meta.url), 'utf8');
  for (const part of SUPERSEDED) assert.ok(vendor.includes(part), part);
});

test('ひな形は、見本が残っている間は公開できない', () => {
  const { ng } = checkSource(skeleton);
  assert.equal(ng.length, 1, ng.join('\n'));
  assert.ok(has(ng, '【見本】'));
});

test('見本を置き換えたひな形は、NG も WARN もない', () => {
  const { ng, warn } = checkSource(clean);
  assert.deepEqual(ng, []);
  assert.deepEqual(warn, []);
});

test('作成日に曜日を計算して付ける', () => {
  assert.equal(dateWithWeekday(new Date(2026, 10, 26)), '2026-11-26（木）');
  assert.ok(skeleton.includes('作成：2026-11-26（木）'));
});

test('外部のスクリプト、スタイルシート、画像は NG', () => {
  assert.ok(has(checkReport(clean.replace('</body>', '<script src="https://example.com/a.js"></script></body>')).ng, '外部スクリプト'));
  assert.ok(has(checkReport(clean.replace('</head>', '<link rel="stylesheet" href="a.css"></head>')).ng, '外部スタイルシート'));
  assert.ok(has(checkReport(clean.replace('<footer>', '<img src="https://example.com/a.png" alt=""><footer>')).ng, '外部の画像'));
  assert.ok(has(checkReport(clean.replace('<footer>', '<img src="shot.png" alt=""><footer>')).ng, '相対パスの画像'));
  assert.ok(!has(checkReport(clean.replace('<footer>', '<img src="data:image/png;base64,AAAA" alt=""><footer>')).ng, '画像'));
});

test('絵文字と em dash は NG。コードの中は対象外', () => {
  assert.ok(has(checkReport(clean.replace('結論を一文で書く。', '結論です ✅')).ng, '絵文字'));
  assert.ok(has(checkReport(clean.replace('結論を一文で書く。', '結論 — です。')).ng, 'em dash'));
  assert.deepEqual(checkReport(clean.replace('<code>src/app.ts:12</code>', '<code>a — b ✅</code>')).ng, []);
});

test('判断ブロックは、推奨がちょうど 1 個で、選んだ状態になっている', () => {
  assert.ok(has(checkReport(clean.replace(' data-rec', '')).ng, '推奨（data-rec）が 0 個'));
  assert.ok(has(checkReport(clean.replace('data-rec data-label="選択肢A" checked', 'data-rec data-label="選択肢A"')).ng, 'checked がない'));
  assert.ok(has(checkReport(clean.replace(' data-id="D1"', '')).ng, 'data-id がない'));
  assert.ok(has(checkReport(clean.replace(/<label class="opt" for="d1-b">[\s\S]*?<\/label>/, '')).ng, '選択肢が 1 個'));
});

test('判断ブロックと返事欄は対で置く', () => {
  const noDecide = clean.replace(/<fieldset[\s\S]*?<\/fieldset>/, '');
  assert.ok(has(checkReport(noDecide).ng, '判断ブロックがないのに返事欄がある'));
  const noReply = clean.replace(/<div class="block" id="reply">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/, '');
  assert.ok(has(checkReport(noReply).ng, '返事欄'));
});

test('3 区分は required のとき必須。none にすれば省ける', () => {
  const noTriage = clean.replace(/<div class="block" id="triage">[\s\S]*?<div class="block" id="reply">/, '<div class="block" id="reply">');
  assert.ok(has(checkReport(noTriage).ng, '3 区分'));
  assert.deepEqual(checkReport(noTriage.replace('content="required"', 'content="none"')).ng, []);
  assert.ok(has(checkReport(clean.replace(/<meta name="report-triage"[^>]*>/, '')).ng, 'report-triage'));
});

test('効果の表現、否定対比、前置きは WARN', () => {
  const { ng, warn } = checkReport(clean.replace('結論を一文で書く。', '重要なのは、辞書を渡すと効くことです。速さではなく精度が改善します。'));
  assert.deepEqual(ng, []);
  assert.ok(has(warn, '効果の表現'));
  assert.ok(has(warn, '否定対比'));
  assert.ok(has(warn, '前置き'));
});

test('炎と雪の記号は、機械学習の図（fig-arch）の中だけで使える', () => {
  const withIcon = (cls, legend) => clean.replace('<figcaption>', `<svg class="fig-wide${cls}" viewBox="0 0 860 60"><text x="20" y="30" font-size="14">🔥</text><text x="60" y="30" font-size="14">❄️</text>${legend}</svg><figcaption>`);
  assert.ok(has(checkReport(withIcon('', '')).ng, '絵文字'));
  const arch = checkReport(withIcon(' fig-arch', '<g class="fig-legend"><text x="20" y="50" font-size="12">🔥 学習する部品</text></g>'));
  assert.deepEqual(arch.ng, []);
  assert.ok(!has(arch.warn, '凡例'));
  assert.ok(has(checkReport(withIcon(' fig-arch', '')).warn, '凡例のない図'));
});

// 図の 1 枚目の SVG の中身だけを差し替えたページ。
const withFigure = (inner) => clean.replace(/(<svg width="1118" class="fig-wide"[^>]*>)[\s\S]*?<\/svg>/, `$1${inner}</svg>`);
const box = (x, y, cls = 's-tile', w = 100) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="30"/><text class="on-light" x="${x + 50}" y="${y + 20}" font-size="12">項目</text>`;
const grid = (cls) => [10, 120, 230, 340].map((x) => box(x, 10, cls)).join('') + [10, 120, 230, 340].map((x) => box(x, 60)).join('');

test('濃い面がない図は WARN にならず、文字の入った濃い箱が 2 個以上あると WARN', () => {
  const arrow = '<path class="s-arrow" d="M112,20 L118,25 L112,30 Z"/>';
  assert.deepEqual(checkSource(withFigure(box(10, 10) + arrow + box(120, 10) + box(230, 10))).warn, []);
  assert.deepEqual(checkSource(withFigure(box(10, 10) + arrow + box(120, 10, 's-deep'))).warn, []);
  assert.ok(has(checkSource(withFigure(box(10, 10, 's-deep') + arrow + box(120, 10, 's-deep'))).warn, '濃い箱（s-deep）が 2 個以上'));
  // 強調した系列の棒は、文字の入った箱ではないので数えない。
  const bars = [10, 60, 110, 160].map((x, i) => `<rect class="s-deep" x="${x}" y="${20 + i * 10}" width="30" height="${100 - i * 10}"/>`).join('');
  assert.ok(!has(checkSource(withFigure(bars)).warn, '濃い箱'));
});

test('同じ大きさの箱に文字を並べただけの図は WARN。矢印があるか、長さに差があれば出ない', () => {
  const message = '同じ大きさの箱に文字を並べただけの図';
  assert.ok(has(checkSource(withFigure(grid())).warn, message));
  assert.ok(!has(checkSource(withFigure(`${grid()}<line class="s-line" x1="112" y1="25" x2="118" y2="25"/>`)).warn, message));
  const lengths = [100, 180, 260, 340].map((w, i) => box(10, 5 + i * 32, 's-tile', w).replace('height="30"', 'height="28"')).join('');
  assert.ok(!has(checkSource(withFigure(lengths)).warn, message));
});

test('結論の一文がない図と表は WARN', () => {
  const claims = [...clean.matchAll(/<p class="claim">[^<]*<\/p>/g)].map((m) => m[0]);
  assert.equal(claims.length, 2);
  assert.ok(has(checkReport(clean.replace(claims[0], '')).warn, '結論の一文がない図か表が 1 個ある（図「'));
  assert.ok(has(checkReport(clean.replace(claims[1], '')).warn, '結論の一文がない図か表が 1 個ある（表「'));
  // 離れた所にある結論は、その表の題にならない。
  assert.ok(has(checkReport(clean.replace(claims[1], `${claims[1]}<p>別の段落</p>`)).warn, '結論の一文がない'));
});

test('話題の名前で終わる題は WARN。結論の文は通る', () => {
  for (const topic of ['1 件の録音の状態', '呼び出しごとの全体の時間（秒）', '1 つの要求が通る経路の図', '保存から削除まで', '段階と、段階ごとに失うもの', '推奨する処理の流れ', '方式ごとの容量の大きさ']) assert.ok(isTopicOnly(topic), topic);
  for (const claim of ['録音は、コピーして 7 日たつと消える', '一様を上回ったのは 12 設定中 4 つ', '先に直すのは色の違い', '再起動でキャッシュが消える', '変える所を 4 か所に絞る', '用途は録音の前に選ぶ。同意が先に要るため']) assert.ok(!isTopicOnly(claim), claim);
  assert.ok(has(checkReport(clean.replace(/<p class="claim">[^<]*<\/p>/, '<p class="claim">1 件の録音の状態</p>')).warn, '話題の名前で終わっている'));
});

test('文章の表は WARN にならず、値を詰め込んだセルと長い表は WARN', () => {
  const textTable = clean.replace('<td>42</td>', '<td>速い</td>').replace('<td>24</td>', '<td>遅い</td>').replace('<td><code>src/app.ts:12</code></td>', '<td>計測なし</td>');
  assert.deepEqual(checkSource(textTable).warn, []);
  const cell = (text) => checkSource(clean.replace('<td>42</td>', `<td>${text}</td>`)).warn;
  assert.ok(has(cell('A 45.9→47.3、B 46.3→46.6'), '数値の組が 2 つ以上'));
  assert.ok(has(cell('0.57 / 0.60 / 0.61'), '数値の組が 2 つ以上'));
  for (const ok of ['45.9→47.3', '42 / 100', '2026/12/26', '<code>a/1/2/3</code>']) assert.deepEqual(cell(ok), [], ok);
  const rows = (n) => checkSource(clean.replace('<tbody>', `<tbody>${'<tr><td>案</td><td>1</td><td>x</td></tr>'.repeat(n - 2)}`)).warn;
  assert.deepEqual(rows(9), []);
  // 図への描き直しを勧める vendor の文面は出さず、行を減らす案内だけを出す。
  assert.equal(rows(10).length, 1);
  assert.ok(has(rows(10), '10 行の表がある'));
});

test('読者テストのページは、図の結論と本文を隠し、表の結論は残す', () => {
  const secret = cleanFragment
    .replace(/<p class="claim">[^<]*<\/p>/, '<p class="claim">図の答えはこれ</p>')
    .replace(/(<p class="claim">)[^<]*(<\/p>\s*<div class="table-wrap">)/, '$1表の題 &lt;A&gt;$2')
    .replace(/aria-label="[^"]*"/g, 'aria-label="答えの説明"')
    .replace('この節で言いたいことを一文で書く。', '本文の答え');
  const { html, claims } = readerPage(secret);
  assert.equal(claims[0], '図の答えはこれ');
  assert.ok(html.includes('<p class="claim">表の題 &lt;A&gt;</p>'));
  assert.ok(!html.includes('答え'));
  assert.ok(html.includes('結論だけ濃い面'));
  assert.ok(html.includes('<td>42</td>'));
  assert.ok(html.includes('<h2>2</h2>'));
});

test('横長の図だけでスマホ用の図がないと WARN', () => {
  // brief.css のコメントにも <svg class="fig-tall" という文字列があるので、viewBox まで含めて本文の図だけを指す。
  const wideOnly = clean.replace(/<svg width="442" class="fig-tall" viewBox="0 0 340 248"[\s\S]*?<\/svg>/, '').replaceAll('font-size="16"', 'font-size="12"');
  assert.ok(!wideOnly.includes('viewBox="0 0 340 248"'));
  assert.ok(has(checkReport(wideOnly).warn, 'スマホの幅で文字が 9 px 未満'));
  assert.ok(!has(checkReport(clean).warn, 'スマホの幅'));
});

test('組み立てると、図の SVG に viewBox の 1.3 倍の width 属性が付く', () => {
  const page = assemble(fragment);
  assert.ok(page.includes('<svg width="1118" class="fig-wide" viewBox="0 0 860 132"'));
  assert.ok(page.includes('<svg width="442" class="fig-tall" viewBox="0 0 340 248"'));
  // 図の外の SVG（図の部品の定義）と、書き手が width を付けた SVG には付けない。
  assert.ok(page.includes('<svg class="brief-defs"'));
  assert.ok(sizeFigures('<figure><svg width="500" viewBox="0 0 860 132"></svg></figure>').includes('<svg width="500" viewBox'));
});

test('横長の図の viewBox が 860 前後でないと NG、小さい文字も NG', () => {
  const narrow = cleanFragment.replace('viewBox="0 0 860 132"', 'viewBox="0 0 640 132"');
  assert.ok(has(checkSource(narrow).ng, 'fig-wide の viewBox の幅が 640'));
  const tallWide = cleanFragment.replace('viewBox="0 0 340 248"', 'viewBox="0 0 400 248"');
  assert.ok(has(checkSource(tallWide).ng, 'fig-tall の viewBox の幅が 400'));
  const tiny = cleanFragment.replace('font-size="16"', 'font-size="11"');
  assert.ok(has(checkSource(tiny).ng, 'fig-wide に 11 px の文字がある'));
});

test('slugify は英小文字、数字、ハイフンだけにする', () => {
  assert.equal(slugify('My Report_v2', 'page'), 'my-report-v2');
  assert.equal(slugify('調査結果', 'page'), 'page');
});

test('publish はローカルの公開先にページ、一覧、list.json を書く', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'html-report-test-'));
  // ファイル名の先頭に日付があっても、公開先の名前で日付が二重にならない。
  const page = path.join(dir, '2026-11-25-Cache_Design.html');
  writeFileSync(page, cleanFragment);
  process.env.HTML_REPORT_DIR = path.join(dir, 'out');
  try {
    const result = publishFile(page, { project: 'My Project', now: new Date(2026, 10, 26, 9, 0) });
    assert.equal(result.entry.path, 'pages/my-project/2026-11-26-cache-design.html');
    assert.equal(result.entry.title, 'テストの報告');
    assert.ok(existsSync(result.dest));
    // 本文ファイルを渡しても、公開先に置かれるのは組み立て済みの 1 枚の HTML。
    assert.ok(readFileSync(result.dest, 'utf8').startsWith('<!doctype html>'));
    assert.ok(result.url.startsWith('file://'));
    const list = JSON.parse(readFileSync(path.join(dir, 'out', 'list.json'), 'utf8'));
    assert.equal(list.length, 1);
    assert.ok(readFileSync(path.join(dir, 'out', 'index.html'), 'utf8').includes('テストの報告'));
    // 同じ日に同じ名前で公開し直すと、行を増やさずに置き換える。
    const again = publishFile(page, { project: 'My Project', slug: 'cache-design', now: new Date(2026, 10, 26, 10, 0) });
    assert.equal(again.existed, true);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'out', 'list.json'), 'utf8')).length, 1);
  } finally {
    delete process.env.HTML_REPORT_DIR;
  }
});

test('テストの中では、利用者の設定を読まずにローカルへ公開する', () => {
  const config = loadConfig();
  assert.equal(config.target, 'local');
  assert.equal(config.bucket, undefined);
});
