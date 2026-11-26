// Lambda の入口。本物の DynamoDB を handler.mjs に渡す。
//
// 環境変数（infra/functions.tf が設定する）:
//   TABLE_NAME  既読、ピン、インボックスを保存するテーブルの名前
import { DeleteItemCommand, DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { createHandler } from './handler.mjs';

const table = process.env.TABLE_NAME;
if (!table) throw new Error('環境変数 TABLE_NAME がない');
const client = new DynamoDBClient({});

// 属性はすべて文字列（S）で持つ。pk 以外の文字列の属性を、そのままオブジェクトに写す。
function fromItem(item) {
  const result = {};
  for (const [name, value] of Object.entries(item)) {
    if (name !== 'pk' && typeof value.S === 'string') result[name] = value.S;
  }
  return result;
}

function toAttributes(attributes) {
  const result = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === 'string' && value !== '') result[name] = { S: value };
  }
  return result;
}

const store = {
  // 1 回の Query で返るのは 1 MB までなので、LastEvaluatedKey がなくなるまで繰り返す。
  async list(pk) {
    const items = [];
    let start;
    do {
      const page = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': { S: pk } },
        ExclusiveStartKey: start,
      }));
      for (const item of page.Items ?? []) items.push(fromItem(item));
      start = page.LastEvaluatedKey;
    } while (start);
    return items;
  },
  async put(pk, sk, attributes) {
    await client.send(new PutItemCommand({
      TableName: table,
      Item: { pk: { S: pk }, sk: { S: sk }, ...toAttributes(attributes) },
    }));
  },
  async remove(pk, sk) {
    await client.send(new DeleteItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } } }));
  },
};

export const handler = createHandler({ store });
