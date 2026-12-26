import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkSource } from '../skills/html-report/scripts/check.mjs';
import { drawioXml, embedFigures, fitSvg, renderDrawio } from '../skills/html-report/scripts/embed.mjs';

const has = (lines, part) => lines.some((l) => l.includes(part));
const doc = (figure) => `<!-- html-report\ntitle: 構成\ntriage: none\n-->\n<div class="hero"><h1>構成</h1></div><div class="wrap"><section><h2>構成</h2>${figure}</section></div>`;
// draw.io の書き出しに似せた SVG。色は属性に直接入っている。
const drawn = (w = 600) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 200"><defs></defs><style>:root{color:red}</style><g data-cell-id="a"><path d="M 1.234 5.678 L 20 30" fill="#ED7100" style="fill: light-dark(#ED7100, #fff);"></path><g font-size="13px"><text x="20" y="80">AWS Lambda</text></g></g></svg>`;

function workdir(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'html-report-embed-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}
const MARKS = '<!-- embed: fig-wide a.drawio | 横長の構成 -->\n<!-- embed: fig-tall b.drawio | 縦長の構成 -->';
const figure = (inner) => `<figure class="fig"><p class="claim">返事だけが Lambda を通る</p>\n${inner}\n</figure>`;

test('目印の位置に、横長と縦長の図が入り、検査を通る', () => {
  const baseDir = workdir({ 'a.drawio': 'A', 'b.drawio': 'B' });
  const seen = [];
  const render = (xml) => { seen.push(xml); return drawn(xml === 'A' ? 600 : 300); };
  const source = doc(figure(MARKS));
  assert.ok(has(checkSource(source).ng, '図を埋め込んでいない目印がある（fig-wide a.drawio、fig-tall b.drawio）'));

  const { html, count } = embedFigures(source, { baseDir, render });
  assert.equal(count, 2);
  assert.deepEqual(seen, ['A', 'B']);
  assert.ok(html.includes('<svg class="fig-wide fig-aws" viewBox="0 0 860 200" role="img" aria-label="横長の構成">'));
  assert.ok(html.includes('<svg class="fig-tall fig-aws" viewBox="0 0 340 200" role="img" aria-label="縦長の構成">'));
  assert.ok(html.includes('translate(130,0)'), '幅が余る分は、左右に同じだけ空ける');
  assert.deepEqual(checkSource(html), { ng: [], warn: [] });
});

test('もう一度埋め込むと、図が増えずに入れ替わる', () => {
  const baseDir = workdir({ 'a.drawio': 'A', 'b.drawio': 'B' });
  const first = embedFigures(doc(figure(MARKS)), { baseDir, render: () => drawn(300) }).html;
  const second = embedFigures(first, { baseDir, render: () => drawn(300).replace('AWS Lambda', 'Amazon S3') }).html;
  assert.equal(second.match(/<svg\b/g).length, 2);
  assert.ok(!second.includes('AWS Lambda'));
  assert.equal(embedFigures(second, { baseDir, render: () => drawn(300) }).html, first);
});

test('幅に収まらない図、外部の画像、ない図、読めない目印は止める', () => {
  const baseDir = workdir({ 'a.drawio': 'A' });
  const run = (mark, svg = drawn()) => () => embedFigures(mark, { baseDir, render: () => svg });
  assert.throws(run('<!-- embed: fig-wide a.drawio | 図 -->', drawn(1099)), /図の幅が 1099。fig-wide は 860 以下/);
  assert.throws(run('<!-- embed: fig-tall a.drawio | 図 -->', drawn(600)), /fig-tall は 340 以下/);
  assert.throws(run('<!-- embed: fig-wide a.drawio | 図 -->', drawn().replace('<path', '<image xlink:href="https://example.com/a.png"/><path')), /外部の画像/);
  assert.throws(run('<!-- embed: fig-wide none.drawio | 図 -->'), /図のファイルがない（none\.drawio）/);
  assert.throws(run('<!-- embed: fig-wide a.drawio | -->'), /図の説明がない/);
  assert.throws(run('<!-- embed: a.drawio -->'), /読めない目印がある/);
  assert.throws(run('<p>目印なし</p>'), /目印.*がない/);
});

test('draw.io のデータを持つ SVG は描き直し、持たない SVG（Figma）はそのまま使う', () => {
  assert.equal(drawioXml('<mxfile/>'), '<mxfile/>');
  assert.equal(drawioXml('<svg content="&lt;mxfile a=&quot;x&amp;#10;y&quot;/&gt;"></svg>'), '<mxfile a="x&#10;y"/>');
  assert.equal(drawioXml('<svg viewBox="0 0 1 1"></svg>'), null);

  const figma = '<svg width="800" viewBox="0 0 800 100"><g clip-path="url(#clip0)"><rect width="10" height="10" fill="url(#g)"/></g><defs><clipPath id="clip0"/><linearGradient id="g"/></defs></svg>';
  const baseDir = workdir({ 'w.svg': figma, 't.svg': figma.replaceAll('800', '330') });
  const { html } = embedFigures('<!-- embed: fig-wide w.svg | 横 -->\n<!-- embed: fig-tall t.svg | 縦 -->', { baseDir, render: () => assert.fail('draw.io で描き直さない') });
  // 2 つの図の id が重なると、片方の切り抜きがもう片方を指す。
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, 4);
  for (const [, id] of html.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(id), id);
});

test('埋め込む SVG から、スクリプトと、ページ全体に当たる指定を除く', () => {
  const svg = drawn().replace('<path', '<script>alert(1)</script><path onclick="alert(2)"');
  const out = fitSvg(svg, { kind: 'fig-wide', label: '"図" & <説明>', name: 'a' });
  assert.ok(!/script|onclick|light-dark|data-cell-id/.test(out), out);
  assert.ok(out.includes('fill="#ED7100"'));
  assert.ok(out.includes('d="M 1.2 5.7 L 20 30"'));
  assert.ok(out.includes('aria-label="&quot;図&quot; &amp; &lt;説明&gt;"'));
});

test('AWS のサービスを手書きの箱でつないだ図は WARN。埋め込んだ図と、2 種類までの図は対象にしない', () => {
  const box = (name, x) => `<rect class="s-tile" x="${x}" y="10" width="100" height="40"/><text class="on-light" x="${x + 50}" y="35" font-size="13">${name}</text>`;
  const hand = (names, cls = 'fig-wide') => doc(figure(`<svg class="${cls}" viewBox="0 0 860 60">${names.map((n, i) => box(n, 10 + i * 150)).join('')}<line class="s-line" x1="110" y1="30" x2="160" y2="30"/></svg><svg class="fig-tall" viewBox="0 0 340 10"></svg>`));
  const part = 'AWS のサービスを手書きの箱で描いた図';
  assert.ok(has(checkSource(hand(['CloudFront', 'AWS Lambda', 'Amazon S3'])).warn, part));
  assert.ok(!has(checkSource(hand(['CloudFront', 'AWS Lambda', 'Amazon S3'], 'fig-wide fig-aws')).warn, part));
  assert.ok(!has(checkSource(hand(['CloudFront', 'AWS Lambda', 'AWS Lambda'])).warn, part));
  // 色を直接書いた図の WARN は、埋め込んだ図だけを外す。
  const direct = hand(['API', 'DB']).replace('class="s-tile"', 'fill="#ED7100"');
  assert.ok(has(checkSource(direct).warn, '色を直接書いた図'));
  assert.ok(!has(checkSource(direct.replace('"fig-wide"', '"fig-wide fig-aws"')).warn, '色を直接書いた図'));
});

// Chrome と、draw.io の図形のデータ（初回は GitHub から約 9 MB）が要るので、頼まれたときだけ動かす。
test('文書の見本と図形の名前が、draw.io で描ける', { skip: !process.env.HTML_REPORT_DRAWIO_TEST && 'HTML_REPORT_DRAWIO_TEST=1 で動く' }, () => {
  const text = readFileSync(new URL('../skills/html-report/references/aws-figures.md', import.meta.url), 'utf8');
  const sample = renderDrawio(text.match(/```xml\n([\s\S]*?)```/)[1], '見本');
  for (const word of ['AWS Cloud', 'Amazon CloudFront', '署名を検証', 'GET ページ']) assert.ok(sample.includes(word), word);

  const table = text.slice(text.indexOf('## 図形の名前と色'));
  const names = [...table.matchAll(/^\|.*$/gm)].flatMap(([row]) => [...row.matchAll(/`([a-z][a-z0-9_]+)`/g)].map((m) => m[1]));
  assert.ok(names.length >= 40, String(names.length));
  const model = (list) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${list.map((n, i) => `<mxCell id="n${i}" value="&lt;b&gt;x&lt;/b&gt;" style="html=1;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.${n};" vertex="1" parent="1"><mxGeometry x="${i * 60}" width="56" height="56" as="geometry"/></mxCell>`).join('')}</root></mxGraphModel>`;
  // html=1 のラベルも <text> になり、文字の大きさの検査が当たる。
  assert.ok(!renderDrawio(model(names), '一覧').includes('foreignObject'));
  assert.throws(() => renderDrawio(model(['simple_s3']), '間違い'), /draw\.io にない図形がある。mxgraph\.aws4\.simple_s3（近い名前: s3/);
});
