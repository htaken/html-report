// インボックス。サイトの上で送られた「判断の返事」を、Mac から読む。
//
//   html-report inbox [--all] [--json]   取り込み待ちの返事を表示する。--all は取り込み済みも含める
//   html-report inbox done <id>          返事を取り込み済みにする
//
// 返事は、閲覧画面の帯の「送る」で DynamoDB に保存される（functions/api/handler.mjs の /api/inbox）。
//   pk = "INBOX", sk = "<時刻>-<乱数>"   属性 at、text、page、status（open か done）、doneAt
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

/** 1 件の返事を、エージェントが読む形の文字列にする。 */
export function formatItem(config, item) {
  const head = `[${item.id}] ${item.status === 'done' ? '取り込み済み' : '取り込み待ち'}  ${pageUrl(config, item.page)}`;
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
    console.log(all ? 'インボックスは空です。' : '取り込み待ちの返事はありません。');
    return 0;
  }
  for (const item of items) console.log(`${formatItem(config, item)}\n`);
  console.log(`${items.length} 件。対応を始めた返事は html-report inbox done <id> で取り込み済みにする。`);
  return 0;
}
