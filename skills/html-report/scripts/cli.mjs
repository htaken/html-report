#!/usr/bin/env node
// html-report の入口。Claude Code と Codex の両方から同じコマンドで呼ぶ。
//   html-report new-page <本文.html> --title "題" [--force]   本文だけのひな形を作る
//   html-report check [--draft] <本文.html> [...]              公開される形に組み立てて検査する。--draft は図表の差し込み前
//   html-report publish <本文.html> [--project 案件] [--slug 名前] [--open]
//   html-report build <本文.html> <out.html> [--force]         公開せずに 1 枚の HTML に書き出す
//   html-report exhibits <図表.html> <out.html> [--force]     図表ファイルを検査し、見た目を確かめるページを書き出す
//   html-report embed <図表.html>                             draw.io と Figma の図を、目印の位置に SVG で埋め込む
//   html-report compose <本文.html> <図表.html> <out.html> [--force]   本文の差し込み位置に図表を入れる
//   html-report reader-page <本文.html> <out.html> [--force]   読者テスト用に、図と表だけのページを書き出す
//   html-report sync                                           ローカルにだけあるページを S3 へ送る
//   html-report where                                          公開先を表示する
//   html-report inbox [--all] [--json] | inbox done <id>       サイトで送られた判断の返事を読む、取り込み済みにする
//   html-report wait-reply <ページ> [--timeout 12h]            そのページへの返事が届くまで待つ（背景で動かす）
import { check } from './check.mjs';
import { embedCommand } from './embed.mjs';
import { inbox, waitReplyCommand } from './inbox.mjs';
import { build, composeCommand, exhibitsCommand, newPage, readerPageCommand } from './new-page.mjs';
import { publish, sync, where } from './publish.mjs';

const commands = { 'new-page': newPage, check, publish, build, compose: composeCommand, exhibits: exhibitsCommand, embed: embedCommand, 'reader-page': readerPageCommand, sync, where, inbox, 'wait-reply': waitReplyCommand };
const [name, ...rest] = process.argv.slice(2);
const command = commands[name];
if (!command) {
  console.error(`usage: html-report <${Object.keys(commands).join('|')}> ...`);
  process.exit(2);
}
try {
  process.exit(command(rest));
} catch (error) {
  console.error(`html-report ${name}: ${error.message}`);
  process.exit(1);
}
