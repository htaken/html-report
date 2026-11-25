// Lambda の入口。本物の DynamoDB を handler.mjs に渡す。
//
// 環境変数（infra/functions.tf が設定する）:
//   TABLE_NAME  既読とピンを保存するテーブルの名前
import { DeleteItemCommand, DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { createHandler } from './handler.mjs';

const table = process.env.TABLE_NAME;
if (!table) throw new Error('環境変数 TABLE_NAME がない');
const client = new DynamoDBClient({});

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
      for (const item of page.Items ?? []) items.push({ sk: item.sk.S, at: item.at?.S ?? '' });
      start = page.LastEvaluatedKey;
    } while (start);
    return items;
  },
  async put(pk, sk, attributes) {
    await client.send(new PutItemCommand({
      TableName: table,
      Item: { pk: { S: pk }, sk: { S: sk }, at: { S: attributes.at } },
    }));
  },
  async remove(pk, sk) {
    await client.send(new DeleteItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } } }));
  },
};

export const handler = createHandler({ store });
