// 検査を通った HTML を公開先へ送る。検査は必ずここで実行するので、検査を省いて公開する経路はない。
// 段階 1 の公開先はローカルのフォルダ（既定は ~/html-report-pages）。段階 2 で S3 を足す。
//   html-report publish <file.html> [--project 案件] [--slug 名前] [--open]
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkFile, report, toPage } from './check.mjs';

const CONFIG_PATH = path.join(os.homedir(), '.config', 'html-report', 'config.json');
const expandHome = (p) => (p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

/** 設定の優先順: 環境変数 HTML_REPORT_DIR、~/.config/html-report/config.json の localDir、既定値。 */
export function loadConfig() {
  let file = {};
  if (existsSync(CONFIG_PATH)) {
    try { file = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { throw new Error(`設定を読めない: ${CONFIG_PATH}: ${e.message}`); }
  }
  const localDir = path.resolve(expandHome(process.env.HTML_REPORT_DIR || file.localDir || '~/html-report-pages'));
  return { target: 'local', localDir, configPath: CONFIG_PATH };
}

/** URL とファイル名に使う名前。英小文字、数字、ハイフンだけにする。 */
export function slugify(text, fallback) {
  const s = text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}

/** 案件の名前。指定がなければ、作業中の git リポジトリ名、それもなければ作業フォルダ名。 */
export function detectProject(cwd = process.cwd()) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (top) return path.basename(top);
  } catch { /* git の外 */ }
  return path.basename(cwd);
}

function detectAgent() {
  if (process.env.CLAUDECODE) return 'claude-code';
  if (Object.keys(process.env).some((k) => k.startsWith('CODEX_'))) return 'codex';
  return 'unknown';
}

const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 段階 1 の一覧。list.json から作り直す静的なページで、案件ごとに新しい順に並べる。 */
function indexHtml(entries) {
  const byProject = new Map();
  for (const e of entries) byProject.set(e.project, [...(byProject.get(e.project) ?? []), e]);
  const sections = [...byProject.entries()].map(([project, items]) => `<h2>${esc(project)}</h2>\n<ul>\n${items
    .map((e) => `<li><a href="${esc(encodeURI(e.path))}">${esc(e.title)}</a> <span>${esc(e.date)} ・ ${esc(e.agent)}</span></li>`).join('\n')}\n</ul>`).join('\n');
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>HTML 報告の一覧</title>
<style>body{font-family:-apple-system,"Hiragino Sans",sans-serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.8;color:#24343e;background:#f1fafc}
h1{font-size:22px}h2{font-size:16px;margin:28px 0 6px}ul{padding-left:1.2em;margin:0}a{color:#0284c7}span{color:#647b88;font-size:13px;margin-left:8px}</style></head>
<body><h1>HTML 報告の一覧</h1>
${sections || '<p>まだ公開されたページがありません。</p>'}
</body></html>
`;
}

export function publishFile(file, { project, slug, now = new Date(), cwd = process.cwd() } = {}) {
  const config = loadConfig();
  // 本文ファイルは、スタイルとスクリプトを付けた 1 枚の HTML に組み立ててから置く。
  const source = toPage(readFileSync(file, 'utf8'));
  const title = (source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const proj = slugify(project ?? detectProject(cwd), 'misc');
  const base = path.basename(file).replace(/\.html?$/i, '').replace(/^\d{4}-\d{2}-\d{2}-?/, '');
  const name = slugify(slug ?? base, 'page');
  const date = localDate(now);
  const rel = path.posix.join('pages', proj, `${date}-${name}.html`);
  const dest = path.join(config.localDir, rel);
  const existed = existsSync(dest);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, source);

  const listPath = path.join(config.localDir, 'list.json');
  let list = [];
  if (existsSync(listPath)) {
    try { list = JSON.parse(readFileSync(listPath, 'utf8')); } catch { list = []; }
  }
  const entry = { path: rel, project: proj, slug: name, title, date, publishedAt: now.toISOString(), agent: detectAgent() };
  list = [entry, ...list.filter((e) => e.path !== rel)].sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`);
  writeFileSync(path.join(config.localDir, 'index.html'), indexHtml(list));
  return { dest, url: pathToFileURL(dest).href, existed, entry, config };
}

export function publish(argv) {
  const args = [...argv];
  const take = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const [, value] = args.splice(i, 2);
    return value;
  };
  const open = args.includes('--open');
  if (open) args.splice(args.indexOf('--open'), 1);
  const project = take('--project');
  const slug = take('--slug');
  const file = args[0];
  if (!file || args.length !== 1) {
    console.error('usage: html-report publish <file.html> [--project 案件] [--slug 名前] [--open]');
    return 2;
  }
  if (!existsSync(file)) {
    console.error(`not found: ${file}`);
    return 2;
  }
  if (!report(file, checkFile(file))) {
    console.log('NOT PUBLISHED: NG の行を直してから、もう一度 publish を実行する');
    return 1;
  }
  const result = publishFile(path.resolve(file), { project, slug });
  console.log(`${result.existed ? 'UPDATED  ' : 'PUBLISHED'} ${result.dest}`);
  console.log(`URL       ${result.url}`);
  console.log(`INDEX     ${pathToFileURL(path.join(result.config.localDir, 'index.html')).href}`);
  if (open && process.platform === 'darwin') spawn('open', [result.dest], { stdio: 'ignore', detached: true }).unref();
  return 0;
}

export function where() {
  const c = loadConfig();
  console.log(`target    ${c.target}`);
  console.log(`localDir  ${c.localDir}`);
  console.log(`config    ${c.configPath}${existsSync(c.configPath) ? '' : '（未作成。既定値を使用）'}`);
  return 0;
}
