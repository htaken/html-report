// 検査を通った HTML を公開先へ送る。検査は必ずここで実行するので、検査を省いて公開する経路はない。
//   html-report publish <本文.html> [--project 案件] [--slug 名前] [--open]
//   html-report sync     ローカルにだけあるページを S3 へ送る
//   html-report where    公開先を表示する
//
// 公開先は ~/.config/html-report/config.json の target で決まる。
//   "local"（既定）  localDir（既定は ~/html-report-pages）に置く。URL は file://
//   "s3"             bucket に置く。URL は siteUrl（CloudFront）の閲覧画面
// S3 へ送れなかったとき（AWS のセッション切れなど）は、ローカルに置いて、その旨を知らせる。
// 夜間に動くエージェントの報告を、認証の期限切れで失わないため。
//
// S3 への操作は AWS CLI を呼ぶ。このリポジトリに npm の依存を持ち込まず、
// 認証は利用者が設定済みのプロファイルをそのまま使うため。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkFile, report, toPage } from './check.mjs';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'html-report');
// 環境変数 HTML_REPORT_CONFIG で、読む設定ファイルを変えられる。テストが本番の設定を読まないようにするために使う。
const configPath = () => process.env.HTML_REPORT_CONFIG || path.join(CONFIG_DIR, 'config.json');
const expandHome = (p) => (p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

/** 設定の優先順: 環境変数 HTML_REPORT_DIR（localDir だけ）、config.json、既定値。 */
export function loadConfig() {
  const CONFIG_PATH = configPath();
  let file = {};
  if (existsSync(CONFIG_PATH)) {
    try { file = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { throw new Error(`設定を読めない: ${CONFIG_PATH}: ${e.message}`); }
  }
  const config = {
    target: file.target === 's3' ? 's3' : 'local',
    localDir: path.resolve(expandHome(process.env.HTML_REPORT_DIR || file.localDir || '~/html-report-pages')),
    bucket: file.bucket,
    siteUrl: String(file.siteUrl ?? '').replace(/\/+$/, ''),
    profile: file.profile,
    region: file.region,
    table: file.table,
    configPath: CONFIG_PATH,
  };
  if (config.target === 's3' && !(config.bucket && config.siteUrl)) {
    throw new Error(`target が s3 のときは bucket と siteUrl が要る: ${CONFIG_PATH}`);
  }
  return config;
}

// 閲覧画面（web/app/app.js の ROUTE）と API（functions/api/handler.mjs の PAGE_PATH）が受け付ける長さ。
// ページ名は「日付（10 文字）-名前」で 120 文字までなので、名前は 109 文字まで。
const MAX_PROJECT = 80;
const MAX_NAME = 109;

/** URL とファイル名に使う名前。英小文字、数字、ハイフンだけにし、max 文字で切る。 */
export function slugify(text, fallback, max = MAX_PROJECT) {
  const s = text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, max).replace(/-+$/, '');
  return s || fallback;
}

/** <title> から取り出した題の文字参照を、元の文字に戻す。一覧は題を文字としてそのまま表示するため。 */
export function decodeEntities(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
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

/** 一覧に 1 件を足す。同じパスの行は置き換え、新しい順に並べる。 */
export function mergeList(list, entry) {
  return [entry, ...(Array.isArray(list) ? list : []).filter((e) => e.path !== entry.path)]
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
}

/**
 * 一覧の「読んで、足して、書く」を 1 つずつ実行するための鍵。Claude Code と Codex が同時に公開しても、
 * 片方の行が消えないようにする。mkdir は「なければ作る」が 1 回の操作で済むので、鍵に使える。
 */
export function withLock(lockDir, fn, { staleMs = 60_000, waitMs = 15_000 } = {}) {
  mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(lockDir);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // 異常終了で残った鍵は、古ければ外す。
      try { if (Date.now() - statSync(lockDir).mtimeMs > staleMs) rmSync(lockDir, { recursive: true, force: true }); } catch { /* 他の処理が先に外した */ }
      if (Date.now() > deadline) throw new Error(`他の公開が終わらない: ${lockDir}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

// ── ローカルの公開先 ──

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

function readLocalList(config) {
  const listPath = path.join(config.localDir, 'list.json');
  if (!existsSync(listPath)) return [];
  try { return JSON.parse(readFileSync(listPath, 'utf8')); } catch { return []; }
}

function putLocal(config, entry, source) {
  const dest = path.join(config.localDir, entry.path);
  const existed = existsSync(dest);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, source);
  withLock(path.join(config.localDir, '.publish.lock'), () => {
    const list = mergeList(readLocalList(config), entry);
    writeFileSync(path.join(config.localDir, 'list.json'), `${JSON.stringify(list, null, 2)}\n`);
    writeFileSync(path.join(config.localDir, 'index.html'), indexHtml(list));
  });
  return { target: 'local', dest, url: pathToFileURL(dest).href, existed };
}

// ── S3 の公開先 ──

/** AWS CLI を実行する。input を渡すと標準入力へ流す。失敗したら、CLI のメッセージを付けて投げる。 */
export function runAws(args, input) {
  try {
    return execFileSync('aws', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const detail = String(error.stderr || error.message).trim().split('\n').pop();
    throw new Error(error.code === 'ENOENT' ? 'aws コマンドが見つからない' : detail);
  }
}

export const awsFlags = (config) => [
  ...(config.profile ? ['--profile', config.profile] : []),
  ...(config.region ? ['--region', config.region] : []),
];

/** S3 上の一覧を読む。まだなければ空の一覧を返す。それ以外の失敗（認証切れなど）は投げる。 */
function readRemoteList(config, run) {
  try {
    return JSON.parse(run(['s3', 'cp', `s3://${config.bucket}/data/list.json`, '-', ...awsFlags(config)]));
  } catch (error) {
    if (/\(404\)|NoSuchKey|does not exist/i.test(error.message)) return [];
    throw error;
  }
}

function putObject(config, run, key, body, contentType) {
  // no-store: 公開し直したページを、古い内容のまま表示させない。
  run(['s3', 'cp', '-', `s3://${config.bucket}/${key}`, '--content-type', contentType, '--cache-control', 'no-store', '--only-show-errors', ...awsFlags(config)], body);
}

const viewerUrl = (config, entry) => `${config.siteUrl}/#/${entry.project}/${path.posix.basename(entry.path, '.html')}`;

function putS3(config, entry, source, run) {
  putObject(config, run, entry.path, source, 'text/html; charset=utf-8');
  // 鍵はローカルの公開先と同じ場所に置く。同じ Mac の上の Claude Code と Codex の同時公開を防ぐためのもの。
  withLock(path.join(config.localDir, '.publish.lock'), () => {
    const list = mergeList(readRemoteList(config, run), entry);
    putObject(config, run, 'data/list.json', `${JSON.stringify(list, null, 2)}\n`, 'application/json; charset=utf-8');
  });
  return { target: 's3', dest: `s3://${config.bucket}/${entry.path}`, url: viewerUrl(config, entry), existed: false };
}

// ── 公開 ──

export function publishFile(file, { project, slug, now = new Date(), cwd = process.cwd(), config = loadConfig(), run = runAws } = {}) {
  // 本文ファイルは、スタイルとスクリプトを付けた 1 枚の HTML に組み立ててから置く。
  const source = toPage(readFileSync(file, 'utf8'));
  const title = decodeEntities((source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim());
  const proj = slugify(project ?? detectProject(cwd), 'misc');
  const base = path.basename(file).replace(/\.html?$/i, '').replace(/^\d{4}-\d{2}-\d{2}-?/, '');
  const name = slugify(slug ?? base, 'page', MAX_NAME);
  const date = localDate(now);
  const entry = {
    path: path.posix.join('pages', proj, `${date}-${name}.html`),
    project: proj,
    slug: name,
    title,
    date,
    publishedAt: now.toISOString(),
    agent: detectAgent(),
  };
  // 判断ブロックがあるページは、サイトの上で返事を送れる。公開したセッションが返事を待てるように伝える。
  const hasDecisions = /<fieldset\b[^>]*class="[^"]*\bdecide\b/.test(source);
  if (config.target === 's3') {
    try {
      return { ...putS3(config, entry, source, run), entry, config, hasDecisions };
    } catch (error) {
      return { ...putLocal(config, entry, source), entry, config, hasDecisions, fallbackReason: error.message };
    }
  }
  return { ...putLocal(config, entry, source), entry, config, hasDecisions };
}

/**
 * ローカルにあって S3 にないページと、ローカルのほうが新しいページを S3 へ送る。送ったページの URL を返す。
 * 後者は、S3 に公開済みのページを、S3 へ送れない間に公開し直した場合。
 */
export function syncToS3({ config = loadConfig(), run = runAws } = {}) {
  if (config.target !== 's3') throw new Error('target が s3 のときだけ使える');
  const remote = new Map(readRemoteList(config, run).map((e) => [e.path, e.publishedAt ?? '']));
  const missing = readLocalList(config).filter((e) => (!remote.has(e.path) || remote.get(e.path) < e.publishedAt)
    && existsSync(path.join(config.localDir, e.path)));
  for (const entry of missing.reverse()) putS3(config, entry, readFileSync(path.join(config.localDir, entry.path), 'utf8'), run);
  return missing.map((entry) => viewerUrl(config, entry));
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
    console.error('usage: html-report publish <本文.html> [--project 案件] [--slug 名前] [--open]');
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
  if (result.fallbackReason) {
    console.log(`WARN      S3 へ送れなかったので、ローカルに置いた: ${result.fallbackReason}`);
    console.log('WARN      AWS の認証を直したあと、html-report sync で S3 へ送れる');
  }
  console.log(`${result.existed ? 'UPDATED  ' : 'PUBLISHED'} ${result.dest}`);
  console.log(`URL       ${result.url}`);
  // 返事を待てるのは、ページが共有サイトに載り、インボックスのテーブルが設定されているときだけ。
  if (result.hasDecisions && result.target === 's3' && result.config.table) {
    console.log(`WAIT      html-report wait-reply ${result.entry.path}`);
  }
  if (open && process.platform === 'darwin') spawn('open', [result.url], { stdio: 'ignore', detached: true }).unref();
  return 0;
}

export function sync() {
  const urls = syncToS3();
  for (const url of urls) console.log(`PUBLISHED ${url}`);
  console.log(`${urls.length} 件を S3 へ送った`);
  return 0;
}

export function where() {
  const c = loadConfig();
  console.log(`target    ${c.target}`);
  if (c.target === 's3') {
    console.log(`bucket    ${c.bucket}`);
    console.log(`siteUrl   ${c.siteUrl}`);
    console.log(`profile   ${c.profile ?? '（既定）'}`);
    console.log(`table     ${c.table ?? '（未設定。インボックスは使えない）'}`);
  }
  console.log(`localDir  ${c.localDir}`);
  console.log(`config    ${c.configPath}${existsSync(c.configPath) ? '' : '（未作成。既定値を使用）'}`);
  return 0;
}
