// draw.io と Figma で作った図を、図表ファイル（または本文ファイル）の中に SVG として埋め込む。
// AWS の構成図で使う（references/aws-figures.md）。公開されるのは HTML 1 枚なので、図形も SVG の中に入れる。
//
// 目印の形:
//   <!-- embed: fig-wide aws-wide.drawio | 図の説明 -->
// 実行すると目印の後ろに SVG と <!-- /embed --> が入る。もう一度実行すると、SVG だけを入れ替える。
//
// .drawio と .drawio.svg は、draw.io の表示用スクリプトを手元の Chrome で動かして SVG に書き出す。
// 図形のデータはリポジトリに置かず、初回に版を固定して GitHub から取り、キャッシュに置く。
// .svg（Figma の書き出し）は、大きさと id だけを整えてそのまま入れる。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DRAWIO_VERSION = 'v33.0.9';
const DRAWIO_BASE = `https://raw.githubusercontent.com/jgraph/drawio/${DRAWIO_VERSION}/src/main/webapp/js`;
const DRAWIO_FILES = {
  'viewer-static.min.js': '95adb0d2a349bcaae8faf160ee09e70c3caf8bb0e1df7f620c888545bb152e0d',
  'stencils.min.js': 'd36f8cd1c7e59f884446fa1d9f65b684b705b926e96210d4555b628c03c6b376',
};
/** viewBox の幅の目安と上限。上限は check-report.mjs の図の大きさの検査と同じ。 */
const WIDTHS = { 'fig-wide': [860, 900], 'fig-tall': [340, 360] };

const MARK = /<!--\s*embed:\s*(fig-wide|fig-tall)\s+([^|]+?)\s*\|\s*([^\n]*?)\s*-->(?:\s*<svg\b(?:(?!<!--\s*embed:)[\s\S])*?<!--\s*\/embed\s*-->)?/g;
const ANY_MARK = /<!--\s*embed:[^\n]*?-->/g;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(?:xa|10);/gi, '&#10;').replace(/&amp;/g, '&');

/** .drawio.svg は、content 属性に draw.io のデータを持っている。 */
export function drawioXml(text) {
  if (!/^\s*(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg\b/i.test(text)) return text;
  const content = text.match(/<svg\b[^>]*?\scontent="([^"]*)"/i)?.[1];
  return content ? unesc(content) : null;
}

/** 書き出した SVG を、ページの図の規則（幅、クラス、説明）に合わせる。 */
export function fitSvg(svg, { kind, label, name, prefix = '' }) {
  const open = svg.match(/<svg\b[^>]*>/i)?.[0];
  const box = open?.match(/\bviewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i)?.slice(1).map(Number);
  if (!box) throw new Error(`${name}: viewBox のある SVG ではない`);
  const [x, y, w, h] = box;
  const [target, max] = WIDTHS[kind];
  if (w > max) throw new Error(`${name}: 図の幅が ${Math.ceil(w)}。${kind} は ${target} 以下に並べ直す（縮めると文字が読めなくなる）`);
  const width = Math.max(target, Math.ceil(w));
  let inner = svg.slice(svg.indexOf(open) + open.length, svg.lastIndexOf('</svg>'));
  if (/<(?:image|img)\b[^>]*?(?:href|src)\s*=\s*["']\s*(?:https?:)?\/\//i.test(inner)) throw new Error(`${name}: 外部の画像を読み込んでいる。公開されるのは HTML 1 枚だけなので、図形に置き換えるか埋め込む`);
  inner = inner
    .replace(/<(script|title|desc)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/<defs>\s*<\/defs>|<defs\s*\/>/gi, '')
    // ページは明るい配色だけなので、暗い配色の指定は要らない。色は fill と stroke の属性にもある。
    .replace(/\sstyle="[^"]*light-dark\([^"]*"/gi, '')
    .replace(/\s(?:data-cell-id|pointer-events|stroke-miterlimit|font-family)="[^"]*"/gi, '')
    // 小数点以下 1 桁で、見た目を変えずにページを軽くする。
    .replace(/(\sd=")([^"]*)"/gi, (_, a, d) => `${a}${d.replace(/-?\d+\.\d{2,}/g, (n) => String(Math.round(Number(n) * 10) / 10))}"`);
  // 横長と縦長の図が同じ id を持つと、片方の切り抜きやグラデーションがもう片方を指す。
  if (prefix) {
    inner = inner.replace(/\sid="([^"]+)"/g, ` id="${prefix}$1"`).replace(/url\((["']?)#([^)"']+)\1\)/g, `url(#${prefix}$2)`)
      .replace(/((?:xlink:)?href)="#([^"]+)"/g, `$1="#${prefix}$2"`);
  }
  const dx = Math.round((width - w) / 2 - x);
  const fixed = `<g transform="translate(${dx},${Math.round(-y)})">${inner.trim()}</g>`;
  return `<svg class="${kind} fig-aws" viewBox="0 0 ${width} ${Math.ceil(h)}" role="img" aria-label="${esc(label)}">${fixed}</svg>`;
}

/** draw.io の表示用スクリプトを用意し、置き場所を返す。中身が固定した版と違えば使わない。 */
function drawioFiles() {
  const dir = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'html-report', `drawio-${DRAWIO_VERSION}`);
  mkdirSync(dir, { recursive: true });
  const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  for (const [name, sha] of Object.entries(DRAWIO_FILES)) {
    const file = path.join(dir, name);
    if (existsSync(file) && digest(file) === sha) continue;
    const part = `${file}.${process.pid}.part`;
    try {
      execFileSync('curl', ['-fsSL', '--retry', '2', '--max-time', '120', '-o', part, `${DRAWIO_BASE}/${name}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      throw new Error(`draw.io の図形を取得できない（${DRAWIO_BASE}/${name}）: ${String(error.stderr ?? error.message).trim()}`);
    }
    if (digest(part) !== sha) {
      rmSync(part, { force: true });
      throw new Error(`draw.io の ${name} の中身が、固定した版（${DRAWIO_VERSION}）と違う`);
    }
    renameSync(part, file);
  }
  return dir;
}

function findChrome() {
  const found = [
    process.env.HTML_REPORT_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find((p) => p && existsSync(p));
  if (!found) throw new Error('Chrome が見つからない。環境変数 HTML_REPORT_CHROME に実行ファイルの場所を書く');
  return found;
}

/** ページの中で動く。関数の中身だけを文字列にして渡すので、外の変数は使えない。 */
function renderInPage(xml) {
  const doc = mxUtils.parseXml(xml);
  let model = doc.getElementsByTagName('mxGraphModel')[0];
  if (!model) {
    // 圧縮して保存されたファイルは、diagram の中身を展開する。
    const packed = doc.getElementsByTagName('diagram')[0];
    if (!packed) throw new Error('mxGraphModel も diagram もない');
    model = mxUtils.parseXml(Graph.decompress(mxUtils.getTextContent(packed))).documentElement;
  }
  const holder = document.body.appendChild(document.createElement('div'));
  const graph = new Graph(holder);
  new mxCodec(model.ownerDocument).decode(model, graph.getModel());

  // html=1 のラベルは foreignObject になり、文字の大きさを検査できない。文字だけを取り出して <text> にする。
  const cells = Object.values(graph.getModel().cells);
  for (const cell of cells) {
    if (!/(?:^|;)html=1/.test(cell.style ?? '')) continue;
    const box = document.createElement('div');
    box.innerHTML = String(graph.convertValueToString(cell) ?? '').replace(/<br\s*\/?>|<\/(?:div|p)>(?=.)/gi, '\n');
    graph.getModel().setValue(cell, box.textContent.trim());
    graph.getModel().setStyle(cell, cell.style.replace(/(^|;)html=1/, '$1html=0'));
  }

  // 名前を間違えた図形は、エラーにならずに空の四角になる。
  mxStencilRegistry.getStencil('mxgraph.aws4.lambda');
  const names = Object.keys(mxStencilRegistry.stencils).filter((n) => n.startsWith('mxgraph.aws4.'));
  const used = new Set(cells.flatMap((c) => (c.style ?? '').match(/mxgraph\.[a-z0-9_.]+/gi) ?? []));
  const missing = [...used].filter((n) => !mxStencilRegistry.getStencil(n) && !mxCellRenderer.defaultShapes[n]).map((n) => {
    const words = n.split('.').pop().split('_').filter((w) => w.length > 1);
    const near = names.map((x) => x.split('.').pop()).filter((x) => words.some((w) => x.split('_').includes(w)));
    return { name: n, near: near.sort((a, b) => a.length - b.length).slice(0, 8) };
  });
  if (missing.length) return { missing };
  graph.refresh();
  return { svg: new XMLSerializer().serializeToString(graph.getSvg(null, 1, 0, false, null, true)) };
}

/** draw.io のデータを SVG に書き出す。 */
export function renderDrawio(xml, name) {
  const files = drawioFiles();
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'html-report-drawio-'));
  try {
    const page = path.join(tmp, 'render.html');
    const data = JSON.stringify(xml).replace(/</g, '\\u003c');
    const scripts = Object.keys(DRAWIO_FILES).map((f) => `<script src="${pathToFileURL(path.join(files, f)).href}"></script>`).join('');
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><body>${scripts}<script>
let out; try { out = (${renderInPage})(${data}); } catch (e) { out = { error: String(e && e.message || e) }; }
document.body.textContent = ''; document.body.appendChild(document.createElement('pre')).textContent = 'RESULT' + btoa(unescape(encodeURIComponent(JSON.stringify(out)))) + 'END';
</script>`);
    const flags = ['--headless', '--disable-gpu', '--no-first-run', `--user-data-dir=${path.join(tmp, 'profile')}`, '--virtual-time-budget=10000', '--dump-dom'];
    // コンテナの中で root のまま動かすと、Chrome はサンドボックスを作れずに終了する。
    if (process.getuid?.() === 0) flags.push('--no-sandbox');
    const dom = execFileSync(findChrome(), [...flags, pathToFileURL(page).href], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, timeout: 60000 });
    const packed = dom.match(/RESULT([A-Za-z0-9+/=]+)END/)?.[1];
    if (!packed) throw new Error(`${name}: Chrome から結果が返らない`);
    const result = JSON.parse(Buffer.from(packed, 'base64').toString('utf8'));
    if (result.error) throw new Error(`${name}: draw.io のデータを読めない（${result.error}）`);
    if (result.missing) throw new Error(`${name}: draw.io にない図形がある。${result.missing.map((m) => `${m.name}${m.near.length ? `（近い名前: ${m.near.join('、')}）` : ''}`).join('、')}`);
    return result.svg;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** 目印ごとに図を埋め込んだ文書を返す。 */
export function embedFigures(source, { baseDir, render = renderDrawio } = {}) {
  let count = 0;
  const html = source.replace(MARK, (_, kind, file, label) => {
    const target = path.resolve(baseDir, file);
    if (!existsSync(target)) throw new Error(`図のファイルがない（${file}）`);
    if (!label) throw new Error(`${file}: 図の説明がない。「| 説明」を書く`);
    count += 1;
    const text = readFileSync(target, 'utf8');
    const xml = /\.svg$/i.test(file) ? drawioXml(text) : text;
    // draw.io のデータを持たない SVG は、Figma などから書き出したものとして、そのまま使う。
    // draw.io が足す <style> は、暗い配色の切り替えだけに使われる。残すとページ全体に当たる。
    const svg = xml === null ? text : render(xml, file).replace(/<style\b[\s\S]*?<\/style>/gi, '');
    return `<!-- embed: ${kind} ${file} | ${label} -->\n${fitSvg(svg, { kind, label, name: file, prefix: `aws${count}-` })}\n<!-- /embed -->`;
  });
  const marks = source.match(ANY_MARK) ?? [];
  if (marks.length !== count) throw new Error(`読めない目印がある（${marks.length} 個のうち ${marks.length - count} 個）。<!-- embed: fig-wide ファイル | 図の説明 --> の形で書く`);
  if (!count) throw new Error('埋め込む図の目印（<!-- embed: … -->）がない');
  return { html, count };
}

export function embedCommand(argv) {
  const [input, ...rest] = argv;
  if (!input || rest.length) {
    console.error('usage: html-report embed <図表.html>');
    return 2;
  }
  const { html, count } = embedFigures(readFileSync(input, 'utf8'), { baseDir: path.dirname(path.resolve(input)) });
  writeFileSync(input, html);
  console.log(`embedded ${count} figure(s) into ${path.resolve(input)}`);
  return 0;
}
