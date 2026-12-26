// 1 枚の HTML に、create-html の検査（vendor/check-html.mjs、無改変）と html-report の検査をまとめて当てる。
// 本文ファイルを渡されたときは、公開されるのと同じ形に組み立ててから検査する。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkHtml } from './vendor/check-html.mjs';
import { checkReport, dropSuperseded, maskForUpstream } from './check-report.mjs';
import { assemble, isFragment } from './new-page.mjs';

/** 本文ファイルなら組み立て、完成済みの HTML ならそのまま返す。 */
export function toPage(source) {
  return isFragment(source) ? assemble(source) : source;
}

export function checkSource(source, { baseDir, draft = false } = {}) {
  // 差し込み前の本文では、目印を空の図に見立てて、図の後ろの段落の量を検査する。
  const page = toPage(draft ? source.replace(/<!--\s*exhibit:[^>]*-->/g, '<figure class="fig"><p class="claim">図表はこの位置に入る</p><svg viewBox="0 0 1 1"></svg></figure>') : source);
  const ng = [];
  // 本文ファイルに style や script を書くと、公開時に付くものと二重になる。
  if (isFragment(source) && /<style\b|<script\b/i.test(source)) {
    ng.push('本文ファイルに <style> または <script> がある。スタイルとスクリプトは公開時に自動で付くので書かない');
  }
  // 図表の差し込み位置は HTML のコメントなので、残っていてもページには何も出ない。
  const left = [...source.matchAll(/<!--\s*exhibit:\s*([A-Za-z0-9_-]+)\s*-->/g)].map((m) => m[1]);
  if (left.length && !draft) ng.push(`図表の差し込み位置が残っている（${left.join('、')}）。html-report compose で図表を入れる`);
  // embed の目印だけで SVG がない図も、同じように何も出ない。
  const empty = [...source.matchAll(/<!--\s*embed:\s*([^\n]*?)-->(?!\s*<svg\b)/g)].map((m) => m[1].split('|')[0].trim());
  if (empty.length) ng.push(`図を埋め込んでいない目印がある（${empty.join('、')}）。html-report embed を実行する`);
  const upstream = checkHtml(maskForUpstream(page), { baseDir });
  const mine = checkReport(page);
  // 差し込み前は表の文字がまだないので、文章が少ないという WARN は当てはめない。
  const warn = dropSuperseded(upstream.warn).filter((line) => !(draft && line.includes('characters of prose')));
  return { ng: [...ng, ...dropSuperseded(upstream.ng), ...mine.ng], warn: [...warn, ...mine.warn] };
}

export function checkFile(file, { draft = false } = {}) {
  return checkSource(readFileSync(file, 'utf8'), { baseDir: path.dirname(path.resolve(file)), draft });
}

/** 結果を NG / WARN / OK の行で出す。NG が 1 件でもあれば false を返す。 */
export function report(file, { ng, warn }, log = console.log) {
  for (const line of ng) log(`NG   ${file}: ${line}`);
  for (const line of warn) log(`WARN ${file}: ${line}`);
  if (!ng.length) log(`OK   ${file}`);
  return ng.length === 0;
}

export function check(argv) {
  const draft = argv.includes('--draft');
  const files = argv.filter((a) => a !== '--draft');
  if (!files.length) {
    console.error('usage: html-report check [--draft] <file.html> [...]');
    return 2;
  }
  let ok = true;
  for (const file of files) ok = report(file, checkFile(file, { draft })) && ok;
  return ok ? 0 : 1;
}
