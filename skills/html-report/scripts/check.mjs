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

export function checkSource(source, { baseDir } = {}) {
  const page = toPage(source);
  const ng = [];
  // 本文ファイルに style や script を書くと、公開時に付くものと二重になる。
  if (isFragment(source) && /<style\b|<script\b/i.test(source)) {
    ng.push('本文ファイルに <style> または <script> がある。スタイルとスクリプトは公開時に自動で付くので書かない');
  }
  const upstream = checkHtml(maskForUpstream(page), { baseDir });
  const mine = checkReport(page);
  return { ng: [...ng, ...dropSuperseded(upstream.ng), ...mine.ng], warn: [...dropSuperseded(upstream.warn), ...mine.warn] };
}

export function checkFile(file) {
  return checkSource(readFileSync(file, 'utf8'), { baseDir: path.dirname(path.resolve(file)) });
}

/** 結果を NG / WARN / OK の行で出す。NG が 1 件でもあれば false を返す。 */
export function report(file, { ng, warn }, log = console.log) {
  for (const line of ng) log(`NG   ${file}: ${line}`);
  for (const line of warn) log(`WARN ${file}: ${line}`);
  if (!ng.length) log(`OK   ${file}`);
  return ng.length === 0;
}

export function check(argv) {
  if (!argv.length) {
    console.error('usage: html-report check <file.html> [...]');
    return 2;
  }
  let ok = true;
  for (const file of argv) ok = report(file, checkFile(file)) && ok;
  return ok ? 0 : 1;
}
