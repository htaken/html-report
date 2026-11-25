// Lambda の入口。本物の Parameter Store と環境変数を handler.mjs に渡す。
//
// 環境変数（infra/functions.tf が設定する）:
//   PRIVATE_KEY_PARAMETER  CloudFront の署名用秘密鍵（SecureString）のパラメータ名
//   CONFIG_PARAMETER       {"siteOrigin": "...", "clientId": "..."} を入れたパラメータ名
//   OWNER_EMAIL            このサイトを開ける本人のメールアドレス
//   KEY_PAIR_ID            CloudFront の公開鍵の ID
//   COGNITO_ORIGIN         https://<prefix>.auth.<region>.amazoncognito.com
//   PASSKEY_ENABLED        "true" のとき、パスキーが 0 件ならログイン直後に登録ページへ送る
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { createHandler } from './handler.mjs';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} がない`);
  return value;
}

const ssm = new SSMClient({});
let secrets;

async function parameter(name) {
  const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  if (!result.Parameter?.Value) throw new Error(`パラメータ ${name} が空`);
  return result.Parameter.Value;
}

// 実行環境が使い回される間は、読んだ値を保持する。失敗したときは次の呼び出しで読み直す。
function loadSecrets() {
  secrets ??= Promise.all([parameter(required('PRIVATE_KEY_PARAMETER')), parameter(required('CONFIG_PARAMETER'))])
    .then(([privateKeyPem, config]) => ({ privateKeyPem, ...JSON.parse(config) }))
    .catch((error) => {
      secrets = undefined;
      throw error;
    });
  return secrets;
}

export const handler = createHandler({
  loadSecrets,
  env: {
    ownerEmail: required('OWNER_EMAIL'),
    keyPairId: required('KEY_PAIR_ID'),
    cognitoOrigin: required('COGNITO_ORIGIN'),
    passkeyEnabled: process.env.PASSKEY_ENABLED === 'true',
  },
});
