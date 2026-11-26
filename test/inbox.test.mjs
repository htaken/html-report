import assert from 'node:assert/strict';
import test from 'node:test';
import { formatItem, listInbox, markDone, pageUrl } from '../skills/html-report/scripts/inbox.mjs';

const config = { target: 's3', table: 'html-report', siteUrl: 'https://d111.cloudfront.net', profile: 'study', region: 'ap-northeast-1', configPath: '/tmp/config.json' };
const PAGE = 'pages/html-report/2026-11-26-inbox-design.html';
const row = (id, status, text = '返事') => ({ pk: { S: 'INBOX' }, sk: { S: id }, at: { S: '2026-11-26T05:12:33.000Z' }, text: { S: text }, page: { S: PAGE }, status: { S: status } });
const value = (args, flag) => args[args.indexOf(flag) + 1];

/** AWS CLI の代わり。呼ばれた引数を calls に残し、順番に用意した応答を返す。 */
function fakeAws(responses) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return JSON.stringify(next ?? {});
  };
  return { run, calls };
}

test('listInbox は、続きがある間は読み続け、行をオブジェクトにして返す', () => {
  const aws = fakeAws([
    { Items: [row('20261126T051233Z-00000001', 'done')], LastEvaluatedKey: { pk: { S: 'INBOX' }, sk: { S: '20261126T051233Z-00000001' } } },
    { Items: [row('20261126T060000Z-00000002', 'open', 'D1 は推奨のとおり')] },
  ]);
  const items = listInbox({ config, run: aws.run });
  assert.deepEqual(items.map((item) => [item.id, item.status]), [['20261126T051233Z-00000001', 'done'], ['20261126T060000Z-00000002', 'open']]);
  assert.equal(items[1].text, 'D1 は推奨のとおり');
  assert.equal(items[1].page, PAGE);
  assert.equal(aws.calls.length, 2);
  assert.equal(value(aws.calls[0], '--table-name'), 'html-report');
  assert.equal(value(aws.calls[0], '--key-condition-expression'), 'pk = :pk');
  assert.ok(!aws.calls[0].includes('--exclusive-start-key'));
  assert.deepEqual(JSON.parse(value(aws.calls[1], '--exclusive-start-key')).sk, { S: '20261126T051233Z-00000001' });
  for (const call of aws.calls) assert.deepEqual(call.slice(-4), ['--profile', 'study', '--region', 'ap-northeast-1']);
});

test('listInbox に since を渡すと、その名前より後の行だけを問い合わせる', () => {
  const aws = fakeAws([{ Items: [] }]);
  listInbox({ config, run: aws.run, since: '20261126T050000Z-00000000' });
  assert.equal(value(aws.calls[0], '--key-condition-expression'), 'pk = :pk AND sk > :since');
  assert.deepEqual(JSON.parse(value(aws.calls[0], '--expression-attribute-values')), { ':pk': { S: 'INBOX' }, ':since': { S: '20261126T050000Z-00000000' } });
});

test('markDone は、取り込み待ちのときだけ書き、既に取り込み済みなら false を返す', () => {
  const aws = fakeAws([{}, new Error('An error occurred (ConditionalCheckFailedException) when calling the UpdateItem operation: The conditional request failed')]);
  const now = new Date(Date.UTC(2026, 10, 26, 6, 0, 0));
  assert.equal(markDone('20261126T051233Z-00000001', { config, run: aws.run, now }), true);
  assert.equal(value(aws.calls[0], '--condition-expression'), '#status = :open');
  assert.deepEqual(JSON.parse(value(aws.calls[0], '--key')), { pk: { S: 'INBOX' }, sk: { S: '20261126T051233Z-00000001' } });
  assert.equal(JSON.parse(value(aws.calls[0], '--expression-attribute-values'))[':at'].S, '2026-11-26T06:00:00.000Z');
  assert.equal(markDone('20261126T051233Z-00000001', { config, run: aws.run, now }), false);
});

test('markDone は、形の違う id と、条件以外の失敗を投げる', () => {
  assert.throws(() => markDone('READ#x', { config, run: fakeAws([]).run }), /id の形が違う/);
  const expired = fakeAws([new Error("Your session has expired. Please reauthenticate using 'aws login'.")]);
  assert.throws(() => markDone('20261126T051233Z-00000001', { config, run: expired.run }), /session has expired/);
});

test('設定に table がない、または公開先がローカルなら、理由を付けて断る', () => {
  assert.throws(() => listInbox({ config: { ...config, table: undefined }, run: fakeAws([]).run }), /table がない/);
  assert.throws(() => listInbox({ config: { ...config, target: 'local' }, run: fakeAws([]).run }), /ローカル/);
});

test('返事は、閲覧画面の URL を付けて表示する', () => {
  assert.equal(pageUrl(config, PAGE), 'https://d111.cloudfront.net/#/html-report/2026-11-26-inbox-design');
  const text = formatItem(config, { id: '20261126T051233Z-00000001', status: 'open', page: PAGE, text: 'D2 範囲: 自由な依頼も\nほかは推奨のとおり' });
  assert.equal(text, '[20261126T051233Z-00000001] 取り込み待ち  https://d111.cloudfront.net/#/html-report/2026-11-26-inbox-design\n  D2 範囲: 自由な依頼も\n  ほかは推奨のとおり');
});
