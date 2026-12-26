#!/usr/bin/env node
// 報告の本文ファイル（ひな形）を書き出し、本文ファイルから公開用の 1 枚の HTML を組み立てる。
//
// エージェントが読み書きするのは本文ファイルだけにする。brief.css（v2）、report.css、返事欄のスクリプトは
// assemble() が検査と公開の時点で付けるので、17 KB の CSS が毎回モデルの入力を通ることがない。
//
// 本文ファイルの形:
//   <!-- html-report
//   title: 一覧に出す題
//   colors: red=意味, blue=意味   図と表で使う色の意味。色を使わなければ書かない
//   triage: required        調査・原因分析・計測の報告は required。3 区分が要らないページは none
//   -->
//   <div class="hero">…</div>
//   <div class="wrap">…</div>
//
// この実装は minorun365/html-share の skills/create-html/scripts/new-page.mjs（Apache-2.0）を基に変更した。
// 変更点: 本文ファイルと組み立ての分離、report.css と report.js の埋め込み、ひな形の本文（前提の行、
// 判断ブロック、3 区分、返事欄、出典）、作成日の自動記入、テーマを light に固定。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSource, report } from './check.mjs';
import { exhibits } from './check-report.mjs';
import { colorKey, parseColors } from './colors.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const asset = (name) => readFileSync(path.join(here, '..', 'assets', name), 'utf8');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 図の部品（.s-deep のグラデーションとタイルの影）が参照する定義。create-html と同じ内容。 */
export const BRIEF_DEFS = '<svg class="brief-defs" aria-hidden="true" focusable="false"><defs>'
  + '<linearGradient id="brief-deep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" style="stop-color:var(--fig-deep-a)"/><stop offset=".5" style="stop-color:var(--fig-deep-b)"/><stop offset="1" style="stop-color:var(--fig-deep-c)"/></linearGradient>'
  + '<filter id="brief-sh" x="-10%" y="-25%" width="120%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="5" style="flood-color:var(--fig-shadow)" flood-opacity=".2"/></filter>'
  + '</defs></svg>';

/** 機械学習の図（svg.fig-arch）の細い矢印が参照する矢じり。report.css の .m-flow と .m-flow-same が使う。 */
export const REPORT_DEFS = '<svg class="brief-defs" aria-hidden="true" focusable="false"><defs>'
  + '<marker id="report-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L10,5 L0,9 z" fill="#24343e"/></marker>'
  + '<marker id="report-arrow-same" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L10,5 L0,9 z" fill="#c9d2d7"/></marker>'
  + '</defs></svg>';

const FRONT = /^\s*<!--\s*html-report\s*\n([\s\S]*?)-->\s*/;

/** 2026-11-26（木）の形。曜日は手で書かず、ここで計算する。 */
export function dateWithWeekday(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}（${'日月火水木金土'[date.getDay()]}）`;
}

/** 本文ファイルかどうか。<!doctype で始まる完成済みの HTML は本文ファイルとして扱わない。 */
export function isFragment(source) {
  return !/^\s*<!doctype/i.test(source) && FRONT.test(source);
}

/** 本文ファイルの冒頭のコメントから、題と設定を読む。 */
export function parseFragment(source) {
  const m = source.match(FRONT);
  if (!m) throw new Error('本文ファイルの冒頭に <!-- html-report … --> のコメントがない。html-report new-page で作り直す');
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^\s*([a-z]+)\s*:\s*(.*?)\s*$/);
    if (kv) meta[kv[1]] = kv[2];
  }
  return { title: meta.title ?? '', triage: (meta.triage ?? 'required').toLowerCase(), colors: meta.colors ?? '', body: source.slice(m[0].length) };
}

/** 図を拡大してよい上限の倍率。report.css の「図の大きさ」と対になる。 */
export const FIG_MAX_SCALE = 1.3;

/**
 * figure の中の SVG に、viewBox の幅の FIG_MAX_SCALE 倍の width 属性を付ける。
 * report.css が .fig svg を width:auto; max-width:100% にするので、図は枠に合わせて縮み、拡大は上限で止まる。
 * width 属性を書き手が付けた SVG はそのままにする。
 */
export function sizeFigures(body) {
  return body.replace(/<figure\b[\s\S]*?<\/figure>/gi, (fig) => fig.replace(/<svg\b([^>]*)>/gi, (tag, attrs) => {
    if (/\swidth\s*=/i.test(attrs)) return tag;
    const vb = attrs.match(/\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+[\d.]+\s*["']/i);
    if (!vb) return tag;
    return `<svg width="${Math.round(Number(vb[1]) * FIG_MAX_SCALE)}"${attrs}>`;
  }));
}

/** 色を使った図と表の、結論の一文の直後に、宣言から作った凡例を置く。 */
export function addColorKeys(body, colors) {
  const { meanings } = parseColors(colors);
  let out = '';
  let at = 0;
  for (const { kind, html, index } of exhibits(body)) {
    const key = colorKey(html, meanings);
    if (!key) continue;
    // 図は figure の中の結論の後ろ、表は table-wrap の手前に置く。
    const open = html.match(/^<figure\b[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*(?:<p\b[^>]*\bclaim\b[^>]*>[\s\S]*?<\/p>)?/i)?.[0].length ?? 0;
    const wrap = body.slice(0, index).match(/<div\b[^>]*\btable-wrap\b[^>]*>\s*$/i)?.[0].length ?? 0;
    const pos = kind === '図' ? index + open : index - wrap;
    out += body.slice(at, pos) + key;
    at = pos;
  }
  return out + body.slice(at);
}

/** 本文ファイルから、スタイルとスクリプトを埋め込んだ公開用の HTML を組み立てる。 */
export function assemble(source) {
  const { title, triage, colors, body: raw } = parseFragment(source);
  const body = sizeFigures(addColorKeys(raw, colors));
  // </script> がスクリプトの途中に現れると、そこで要素が閉じてしまう。
  const script = asset('report.js').trim().replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="ja" data-brief="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="report-triage" content="${esc(triage)}">
<meta name="report-colors" content="${esc(colors)}">
<title>${esc(title)}</title>
<style>
${asset('brief.css').trim()}
${asset('report.css').trim()}
</style>
</head>
<body>
${BRIEF_DEFS}
${REPORT_DEFS}
${body.trim()}
<script data-html-report="reply">
${script}
</script>
</body>
</html>
`;
}

/** 本文ファイルのひな形。【見本】で始まる文は、実際の内容に置き換えるか、その部品ごと消す。 */
export function bodySkeleton({ title, date = new Date() }) {
  const t = esc(title);
  return `<!-- html-report
title: ${title.replace(/--+/g, '-').replace(/\s*\n\s*/g, ' ')}
triage: required
colors: blue=【見本】この色が表すもの
-->
<div class="hero">
  <div class="hero-in">
    <span class="kicker">【見本】案件名 ／ 報告の種類</span>
    <h1>${t}</h1>
    <p class="sub">【見本】結論を一文で書く。</p>
    <div class="meta">作成：${dateWithWeekday(date)}</div>
    <p class="premise">前提にした知識: 【見本】定義せずに使った用語を並べる。なければこの行を消す。</p>
  </div>
</div>

<div class="wrap">
  <section id="s1">
    <span class="eyebrow">01</span>
    <h2>【見本】節の見出し</h2>
    <p class="lead">【見本】この節で言いたいことを一文で書く。</p>
    <figure class="fig">
      <p class="claim">【見本】この図の結論は、「何がどうだ」の一文で書く</p>
      <!-- 横長の図（fig-wide）は PC 用。スマホでは同じ内容の縦長の図（fig-tall）に切り替わる。 -->
      <svg class="fig-wide" viewBox="0 0 860 132" role="img" aria-label="【見本】図が示す内容を一文で書く">
        <rect class="s-tile" x="10" y="20" width="246" height="92" rx="12"/>
        <text class="on-light" x="133" y="72" font-size="16" font-weight="700" text-anchor="middle">脇役は白いタイル</text>
        <path class="s-arrow" d="M274,58 L288,66 L274,74 Z"/>
        <rect class="s-blue" x="306" y="20" width="246" height="92" rx="12"/>
        <text class="on-light" x="429" y="72" font-size="16" font-weight="700" text-anchor="middle">分類は赤・緑・青</text>
        <path class="s-arrow" d="M570,58 L584,66 L570,74 Z"/>
        <rect class="s-blue-deep" x="602" y="20" width="248" height="92" rx="12"/>
        <text class="on-deep" x="726" y="72" font-size="16" font-weight="700" text-anchor="middle">結論だけ濃い面</text>
      </svg>
      <svg class="fig-tall" viewBox="0 0 340 248" role="img" aria-label="【見本】図が示す内容を一文で書く">
        <rect class="s-tile" x="40" y="8" width="260" height="60" rx="12"/>
        <text class="on-light" x="170" y="44" font-size="15" font-weight="700" text-anchor="middle">脇役は白いタイル</text>
        <path class="s-arrow" d="M162,72 L178,72 L170,84 Z"/>
        <rect class="s-blue" x="40" y="90" width="260" height="60" rx="12"/>
        <text class="on-light" x="170" y="126" font-size="15" font-weight="700" text-anchor="middle">分類は赤・緑・青</text>
        <path class="s-arrow" d="M162,154 L178,154 L170,166 Z"/>
        <rect class="s-blue-deep" x="40" y="172" width="260" height="60" rx="12"/>
        <text class="on-deep" x="170" y="208" font-size="15" font-weight="700" text-anchor="middle">結論だけ濃い面</text>
      </svg>
      <figcaption>【見本】出典、条件、用語の説明。なければこの行を消す</figcaption>
    </figure>
    <p><span class="sent">【見本】図が何を示し、そこから何が言えるかを二、三文で書く。</span><span class="sent">結論が指す 1 か所だけを濃く塗り、読み手がどこを見ればよいかを一目で分かるようにする。</span><span class="sent">図を置いたあとも文章は消さず、図から言えることをこの段落に書く。</span><span class="sent">一文ごとに span.sent で区切る。</span></p>
    <p class="claim">【見本】この表の結論は、「何がどうだ」の一文で書く</p>
    <div class="table-wrap"><table>
      <thead><tr><th>項目</th><th>内容</th><th>根拠</th></tr></thead>
      <tbody>
        <tr><td>【見本】案A</td><td>42</td><td><code>src/app.ts:12</code></td></tr>
        <tr><td>【見本】案B</td><td>24</td><td><span class="tag t-unverified">未検証</span> 何が分かれば決着するかを書く</td></tr>
      </tbody>
    </table></div>
  </section>

  <section id="s2">
    <span class="eyebrow">02</span>
    <h2>【見本】判断が要る節</h2>
    <p class="lead">【見本】判断の材料になる事実を先に書く。</p>
    <h3>【見本】判断の対象 <span class="h-judge">判断 D1</span></h3>
    <fieldset class="decide" data-id="D1" data-title="【見本】短い題">
      <legend>判断 D1</legend>
      <p class="q">【見本】何を決めてほしいかを書きますか？</p>
      <div class="opts">
        <label class="opt" for="d1-a"><input type="radio" name="d1" id="d1-a" data-rec data-label="【見本】選択肢A" checked>
          <span class="opt-body"><span class="opt-title">【見本】選択肢A <span class="tag t-rec">推奨</span></span><span class="opt-why">【見本】この選択肢を選ぶと何が起きるかを一文で書く。</span></span></label>
        <label class="opt" for="d1-b"><input type="radio" name="d1" id="d1-b" data-label="【見本】選択肢B">
          <span class="opt-body"><span class="opt-title">【見本】選択肢B</span><span class="opt-why">【見本】この選択肢を選ぶと何が起きるかを一文で書く。</span></span></label>
      </div>
      <label class="c-label" for="d1-comment">コメント（任意）</label>
      <textarea id="d1-comment" rows="2"></textarea>
    </fieldset>
  </section>

  <div class="block" id="triage">
    <h2>確定 / 暫定 / 未検証</h2>
    <div class="triage">
      <div class="tri tri-ok"><h4>確定</h4><ul class="triage-list"><li>【見本】根拠を確認した事実を書く。</li></ul></div>
      <div class="tri tri-tentative"><h4>暫定</h4><ul class="triage-list"><li>【見本】n や条件が少ない結果と、次に測るものを書く。</li></ul></div>
      <div class="tri tri-unverified"><h4>未検証</h4><ul class="triage-list"><li>【見本】確認していないことと、何が分かれば決着するかを書く。</li></ul></div>
    </div>
  </div>

  <div class="block" id="reply">
    <h2>判断の返事</h2>
    <div class="reply">
      <label class="c-label" for="reply-text">チャットに貼る文面</label>
      <textarea id="reply-text" rows="4" maxlength="4000"></textarea>
      <div class="reply-row">
        <button type="button" id="reply-copy">返事をコピー</button>
        <span class="reply-status" id="reply-status" role="status"></span>
      </div>
    </div>
  </div>

  <footer>
    <p>出典</p>
    <ul class="src-list">
      <li>【見本】<a href="https://example.com/" target="_blank" rel="noopener">出典の名前</a></li>
    </ul>
  </footer>
</div>
`;
}

/** ひな形を組み立てた完成形。テストと確認用。 */
export function reportSkeleton({ title, date = new Date() }) {
  return assemble(bodySkeleton({ title, date }));
}

function parseArgs(argv, flags = []) {
  const args = [...argv];
  const opts = {};
  for (const name of flags) {
    const i = args.indexOf(name);
    if (i >= 0) {
      const [, value] = args.splice(i, 2);
      opts[name] = value ?? null;
    }
  }
  const force = args.includes('--force');
  if (force) args.splice(args.indexOf('--force'), 1);
  return { args, opts, force };
}

export function newPage(argv) {
  const { args, opts, force } = parseArgs(argv, ['--title']);
  const [out] = args;
  const title = opts['--title'];
  if (!out || !title) {
    console.error('usage: html-report new-page <out.html> --title "題" [--force]');
    return 2;
  }
  const target = path.resolve(out);
  if (existsSync(target) && !force) {
    console.error(`already exists (pass --force to overwrite): ${target}`);
    return 1;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bodySkeleton({ title }));
  console.log(`wrote ${target}`);
  console.log('本文だけのファイルです。スタイルとスクリプトは check と publish の時点で自動で付きます。');
  return 0;
}

/**
 * 読者テスト用のページを組み立てる。図と表だけを番号付きで並べ、本文を取り除く。
 * 図は結論の一文も隠し、読み手が読み取った結論を claims と比べる。
 * 表は結論の一文を残し、そのとおりだと表から読み取れるかを尋ねる（表の結論は、隠すと推測するしかない）。
 */
export function readerPage(source) {
  const { title, colors, body } = parseFragment(source);
  const shown = exhibits(body);
  const items = shown.map(({ kind, html, claim }, i) => {
    const bare = html.replace(/<p\b[^>]*\bclass\s*=\s*["'][^"']*\bclaim\b[\s\S]*?<\/p>/gi, '').replace(/\saria-label\s*=\s*("[^"]*"|'[^']*')/gi, '');
    return `<section><h2>${i + 1}</h2>${kind === '表' ? `<p class="claim">${claim}</p><div class="table-wrap">${bare}</div>` : bare}</section>`;
  });
  const html = assemble(`<!-- html-report\ntitle: 読者テスト\ntriage: none\ncolors: ${colors}\n-->\n<div class="wrap">\n${items.join('\n')}\n</div>\n`);
  return { title, html, claims: shown.map((e) => e.claim) };
}

/** 読者テスト用のページを書き出し、突き合わせる結論の一覧を表示する。 */
export function readerPageCommand(argv) {
  const { args, force } = parseArgs(argv);
  const [input, out] = args;
  if (!input || !out) {
    console.error('usage: html-report reader-page <本文.html> <out.html> [--force]');
    return 2;
  }
  const target = path.resolve(out);
  if (existsSync(target) && !force) {
    console.error(`already exists (pass --force to overwrite): ${target}`);
    return 1;
  }
  const { html, claims } = readerPage(readFileSync(input, 'utf8'));
  if (!claims.length) {
    console.log('図と表がないので、読者テストは要らない');
    return 0;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, html);
  console.log(`wrote ${target}`);
  console.log('突き合わせる結論（読み手には見せない）:');
  claims.forEach((claim, i) => console.log(`  ${i + 1}: ${claim || '（結論の一文がない）'}`));
  return 0;
}

const MARK = /<!--\s*exhibit:\s*([A-Za-z0-9_-]+)\s*-->/g;

/** 図表ファイルを読む。冒頭のコメントに colors、続けて <!-- exhibit: E1 --> ごとに図か表を 1 つずつ書く。 */
export function parseExhibits(source) {
  const { colors, body } = parseFragment(source);
  const marks = [...body.matchAll(MARK)];
  const items = new Map();
  marks.forEach((m, i) => {
    if (items.has(m[1])) throw new Error(`図表ファイルに ${m[1]} が 2 回ある`);
    items.set(m[1], body.slice(m.index + m[0].length, marks[i + 1]?.index ?? body.length).trim());
  });
  if (!items.size) throw new Error('図表ファイルに <!-- exhibit: E1 --> の目印がない');
  return { colors, items };
}

/** 本文ファイルの差し込み位置に、図表ファイルの図と表を入れ、色の宣言を移す。 */
export function compose(bodySource, exhibitsSource) {
  const { colors, items } = parseExhibits(exhibitsSource);
  const own = parseFragment(bodySource).colors;
  if (own && own !== colors) throw new Error('本文ファイルに colors がある。色の宣言は図表ファイルにだけ書く');
  const placed = [...bodySource.matchAll(MARK)].map((m) => m[1]);
  const missing = placed.filter((id) => !items.has(id));
  const unused = [...items.keys()].filter((id) => !placed.includes(id));
  const twice = placed.filter((id, i) => placed.indexOf(id) !== i);
  if (missing.length) throw new Error(`図表ファイルにない差し込み位置がある（${missing.join('、')}）`);
  if (unused.length) throw new Error(`本文に差し込み位置のない図表がある（${unused.join('、')}）`);
  if (twice.length) throw new Error(`同じ図表を 2 か所に差し込んでいる（${twice.join('、')}）`);
  const merged = bodySource.replace(MARK, (_, id) => items.get(id));
  return own || !colors ? merged : merged.replace(FRONT, (front) => front.replace(/-->\s*$/, `colors: ${colors}\n-->\n`));
}

/** 図表ファイルだけを、検査と見た目の確認ができる本文ファイルの形にする。 */
export function exhibitsFragment(source) {
  const { colors, items } = parseExhibits(source);
  const sections = [...items].map(([id, html]) => `<section><h2>${id}</h2>${html}</section>`);
  return `<!-- html-report\ntitle: 図表の確認\ntriage: none\n${colors ? `colors: ${colors}\n` : ''}-->\n<div class="wrap">\n${sections.join('\n')}\n</div>\n`;
}

function writeOut(out, force, text) {
  const target = path.resolve(out);
  if (existsSync(target) && !force) {
    console.error(`already exists (pass --force to overwrite): ${target}`);
    return false;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
  console.log(`wrote ${target}`);
  return true;
}

export function composeCommand(argv) {
  const { args, force } = parseArgs(argv);
  const [body, exhibitsFile, out] = args;
  if (!body || !exhibitsFile || !out) {
    console.error('usage: html-report compose <本文.html> <図表.html> <out.html> [--force]');
    return 2;
  }
  return writeOut(out, force, compose(readFileSync(body, 'utf8'), readFileSync(exhibitsFile, 'utf8'))) ? 0 : 1;
}

/** 図表ファイルを検査し、ブラウザで開けるページに書き出す。 */
export function exhibitsCommand(argv) {
  const { args, force } = parseArgs(argv);
  const [input, out] = args;
  if (!input || !out) {
    console.error('usage: html-report exhibits <図表.html> <out.html> [--force]');
    return 2;
  }
  const fragment = exhibitsFragment(readFileSync(input, 'utf8'));
  if (!writeOut(out, force, assemble(fragment))) return 1;
  const result = checkSource(fragment);
  // 本文がないので、段落の量の検査は当てはめない。
  result.warn = result.warn.filter((line) => !line.includes('characters of prose'));
  return report(input, result) ? 0 : 1;
}

/** 本文ファイルを、ブラウザで開ける 1 枚の HTML に書き出す。公開はしない。見た目の確認用。 */
export function build(argv) {
  const { args, force } = parseArgs(argv);
  const [input, out] = args;
  if (!input || !out) {
    console.error('usage: html-report build <本文.html> <out.html> [--force]');
    return 2;
  }
  const target = path.resolve(out);
  if (existsSync(target) && !force) {
    console.error(`already exists (pass --force to overwrite): ${target}`);
    return 1;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, assemble(readFileSync(input, 'utf8')));
  console.log(`wrote ${target}`);
  return 0;
}
