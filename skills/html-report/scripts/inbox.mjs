// インボックス。サイトの上で送られた「判断の返事」と「依頼」を、Mac から読む。
//
//   html-report inbox [--all] [--json]   取り込み待ちの返事と依頼を表示する。--all は取り込み済みも含める
//   html-report inbox done <id>          返事か依頼を取り込み済みにする
//   html-report wait-reply <ページ> [--timeout 12h] [--interval 15]
//                                        そのページへの返事が届くまで待ち、届いたら表示して終了する
//
// wait-reply は、報告を公開したセッションが背景で動かす。Claude Code は、背景のコマンドが終了すると
// セッションを再び呼び出すので、返事が届いた時点で同じセッションが続きを進められる。
// 返事は閲覧画面の帯の「送る」で、依頼は一覧の画面の入力欄で、DynamoDB に保存される
// （functions/api/handler.mjs の /api/inbox）。
//   pk = "INBOX", sk = "<時刻>-<乱数>"   属性 at、text、status（open か done）、doneAt、
//                                         page（返事のとき）、project（依頼で宛先を指定したとき）
// ここからは AWS CLI でテーブルを直接読み書きする。公開（publish.mjs）と同じプロファイルを使う。
import { awsFlags, loadConfig, runAws } from './publish.mjs';

const PK = 'INBOX';
const ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

function requireTable(config) {
  if (config.target !== 's3') throw new Error('公開先がローカルのときは、インボックスを使えない（html-report where で確認）');
  if (!config.table) {
    throw new Error(`設定に table がない。infra で terraform output -raw html_report_config を書き出し直す: ${config.configPath}`);
  }
}

const fromItem = (item) => ({
  id: item.sk?.S ?? '',
  at: item.at?.S ?? '',
  text: item.text?.S ?? '',
  page: item.page?.S ?? '',
  project: item.project?.S ?? '',
  status: item.status?.S === 'done' ? 'done' : 'open',
  doneAt: item.doneAt?.S ?? '',
});

/**
 * インボックスの行を古い順に返す。since を渡すと、その名前より後に置かれた行だけを読む。
 * 1 回の Query で返るのは 1 MB までなので、続きがある間は繰り返す。
 */
export function listInbox({ config = loadConfig(), run = runAws, since } = {}) {
  requireTable(config);
  const items = [];
  let start;
  do {
    const args = [
      'dynamodb', 'query', '--table-name', config.table,
      '--key-condition-expression', since ? 'pk = :pk AND sk > :since' : 'pk = :pk',
      '--expression-attribute-values', JSON.stringify({ ':pk': { S: PK }, ...(since ? { ':since': { S: since } } : {}) }),
      '--consistent-read', '--no-paginate', '--output', 'json',
      ...(start ? ['--exclusive-start-key', JSON.stringify(start)] : []),
      ...awsFlags(config),
    ];
    const page = JSON.parse(run(args));
    for (const item of page.Items ?? []) items.push(fromItem(item));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

/**
 * 返事を取り込み済みにする。既に取り込み済みなら false を返す。
 * 「取り込み待ちのときだけ書く」という条件を付けるので、2 つのセッションが同じ返事を同時に取り込むことはない。
 */
export function markDone(id, { config = loadConfig(), run = runAws, now = new Date() } = {}) {
  requireTable(config);
  if (!ID.test(id)) throw new Error(`id の形が違う: ${id}`);
  try {
    run([
      'dynamodb', 'update-item', '--table-name', config.table,
      '--key', JSON.stringify({ pk: { S: PK }, sk: { S: id } }),
      '--update-expression', 'SET #status = :done, doneAt = :at',
      '--condition-expression', '#status = :open',
      '--expression-attribute-names', JSON.stringify({ '#status': 'status' }),
      '--expression-attribute-values', JSON.stringify({ ':done': { S: 'done' }, ':open': { S: 'open' }, ':at': { S: now.toISOString() } }),
      ...awsFlags(config),
    ]);
    return true;
  } catch (error) {
    if (/ConditionalCheckFailed/.test(error.message)) return false;
    throw error;
  }
}

/** pages/<案件>/<名前>.html を、閲覧画面の URL にする。 */
export function pageUrl(config, page) {
  const match = page.match(/^pages\/([a-z0-9-]+)\/([a-z0-9-]+)\.html$/);
  return match ? `${config.siteUrl}/#/${match[1]}/${match[2]}` : page;
}

/** 1 件の返事か依頼を、エージェントが読む形の文字列にする。 */
export function formatItem(config, item) {
  // page があれば、そのページへの返事。なければ依頼で、宛先の案件が付いている場合がある。
  const target = item.page ? `返事  ${pageUrl(config, item.page)}` : `依頼  宛先の案件: ${item.project || '指定なし'}`;
  const head = `[${item.id}] ${item.status === 'done' ? '取り込み済み' : '取り込み待ち'}  ${target}`;
  return `${head}\n${item.text.split('\n').map((line) => `  ${line}`).join('\n')}`;
}

export function inbox(argv) {
  const config = loadConfig();
  if (argv[0] === 'done') {
    const id = argv[1];
    if (!id) throw new Error('usage: html-report inbox done <id>');
    console.log(markDone(id, { config }) ? `DONE ${id}` : `SKIP ${id} は既に取り込み済み、または存在しない`);
    return 0;
  }
  const all = argv.includes('--all');
  const items = listInbox({ config }).filter((item) => all || item.status === 'open');
  if (argv.includes('--json')) {
    console.log(JSON.stringify(items, null, 2));
    return 0;
  }
  if (!items.length) {
    console.log(all ? 'インボックスは空です。' : '取り込み待ちの返事と依頼はありません。');
    return 0;
  }
  for (const item of items) console.log(`${formatItem(config, item)}\n`);
  console.log(`${items.length} 件。対応を始めたものは html-report inbox done <id> で取り込み済みにする。`);
  return 0;
}

// ── 返事を待つ ──

const PAGE = /^pages\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.html$/;
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
// 再ログインしないと直らない失敗。待ち続けても届かないので、すぐに終了して知らせる。
const NEEDS_LOGIN = /expired|reauthenticate|aws login|Unable to locate credentials|InvalidClientTokenId|UnrecognizedClient/i;

/** ページのパス（pages/<案件>/<名前>.html）か、閲覧画面の URL（.../#/<案件>/<名前>）を、パスにそろえる。 */
export function toPagePath(value) {
  const text = String(value ?? '');
  const hash = text.match(/#\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,120})$/);
  const pagePath = hash ? `pages/${hash[1]}/${hash[2]}.html` : text.replace(/^\/+/, '');
  if (!PAGE.test(pagePath)) throw new Error(`ページの指定が違う（pages/<案件>/<名前>.html か、閲覧画面の URL を渡す）: ${text}`);
  return pagePath;
}

/** "90m"、"12h"、"45s"、秒数だけ、のどれかをミリ秒にする。 */
export function parseDuration(value, fallbackMs) {
  if (value === undefined) return fallbackMs;
  const match = String(value).match(/^(\d+(?:\.\d+)?)(s|m|h)?$/);
  if (!match) throw new Error(`時間の指定が違う（例: 45s、90m、12h）: ${value}`);
  return Number(match[1]) * { s: 1000, m: 60_000, h: 3_600_000 }[match[2] ?? 's'];
}

/** 時刻を、インボックスの行の名前と同じ形（20261126T051233Z）にする。 */
const idPrefix = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;

/**
 * ページへの返事が届くまで待つ。
 * 届いた返事は、取り込み済みにしてから返す。取り込み済みにできなかった返事（別のセッションが先に取った）は返さない。
 *
 * @returns { status: 'reply', replies } | { status: 'timeout' } | { status: 'error', message, needsLogin }
 */
export function waitReply(page, {
  config = loadConfig(), run = runAws, now = Date.now, sleep = sleepSync,
  timeoutMs = 12 * 3_600_000, intervalMs = 15_000, lookbackMs = 30 * 24 * 3_600_000, maxFailures = 5,
} = {}) {
  requireTable(config);
  const pagePath = toPagePath(page);
  const deadline = now() + timeoutMs;
  // 待ち始める前に送られていた返事も拾う。読む範囲は、直近 30 日に置かれた行に限る。
  const since = `${idPrefix(now() - lookbackMs)}-00000000`;
  let failures = 0;
  for (;;) {
    try {
      const open = listInbox({ config, run, since }).filter((item) => item.page === pagePath && item.status === 'open');
      const replies = open.filter((item) => markDone(item.id, { config, run, now: new Date(now()) }));
      if (replies.length) return { status: 'reply', replies };
      failures = 0;
    } catch (error) {
      const needsLogin = NEEDS_LOGIN.test(error.message);
      failures += 1;
      // 通信の一時的な失敗は、続けて maxFailures 回になるまで待ち直す。
      if (needsLogin || failures >= maxFailures) return { status: 'error', message: error.message, needsLogin };
    }
    if (now() + intervalMs > deadline) return { status: 'timeout' };
    sleep(intervalMs);
  }
}

export function waitReplyCommand(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const page = argv.find((arg, index) => !arg.startsWith('--') && !['--timeout', '--interval'].includes(argv[index - 1]));
  if (!page) throw new Error('usage: html-report wait-reply <pages/案件/名前.html か閲覧画面の URL> [--timeout 12h] [--interval 15]');
  const config = loadConfig();
  const pagePath = toPagePath(page);
  const timeoutMs = parseDuration(flag('--timeout'), 12 * 3_600_000);
  const intervalMs = Math.max(parseDuration(flag('--interval'), 15_000), 5_000);
  const result = waitReply(pagePath, { config, timeoutMs, intervalMs });
  const url = pageUrl(config, pagePath);
  if (result.status === 'reply') {
    for (const reply of result.replies) {
      console.log(`REPLY ${reply.id} ${url}`);
      console.log(reply.text);
      console.log('');
    }
    console.log('上は、ログインした本人がサイトの「送る」で送った判断の返事。取り込み済みにしてある。');
    return 0;
  }
  if (result.status === 'timeout') {
    console.log(`TIMEOUT ${url} への返事は、待った時間の中では届かなかった。あとから届いた返事は html-report inbox で読める。`);
    return 0;
  }
  console.log(`ERROR 返事の確認に失敗した: ${result.message}`);
  if (result.needsLogin) console.log('AWS の認証が切れている。ユーザーに再ログインを頼み、そのあと html-report inbox で返事を読む。');
  return 1;
}
