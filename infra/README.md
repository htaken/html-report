# infra

html-report の置き場を AWS に作る Terraform。作るのは次のもの。

| ファイル | 作るもの |
|---|---|
| `storage.tf` | ページと画面を置く S3 バケット、バケットポリシー、`web/` のファイルの配置 |
| `signing.tf` | 署名付き Cookie の鍵（秘密鍵は Parameter Store、公開鍵は CloudFront のキーグループ） |
| `auth.tf` | Cognito のユーザープール、ログイン画面のドメイン、クライアント、本人のユーザー |
| `functions.tf` | Lambda 2 つ（`auth`、`api`）、IAM ロール、Function URL、DynamoDB のテーブル |
| `cdn.tf` | CloudFront のディストリビューション、キャッシュと応答ヘッダーのポリシー、CloudFront Functions |
| `publisher.tf` | `html-report publish` と `html-report inbox` が使う IAM ユーザーと権限 |
| `outputs.tf` | サイトの URL、公開コマンドの設定 |

全体の構成と、要求がどう流れるかは [`../docs/architecture.md`](../docs/architecture.md) にある。

## 作る手順

前提は、Terraform 1.10 以上、AWS CLI、state を置く S3 バケット。

state のバケットは、この Terraform の外で先に作る。今のバケット（`tfstate-<アカウントID>-ap-southeast-2`）は、次のコマンドで作った。バージョニング、公開の禁止、暗号化を有効にしている。

```sh
P=<管理用のプロファイル>; R=ap-southeast-2
B=tfstate-$(aws sts get-caller-identity --profile $P --query Account --output text)-$R
aws s3api create-bucket --bucket $B --region $R --create-bucket-configuration LocationConstraint=$R --profile $P
aws s3api put-bucket-versioning --bucket $B --versioning-configuration Status=Enabled --profile $P --region $R
aws s3api put-public-access-block --bucket $B --profile $P --region $R \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket $B --profile $P --region $R \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
```

1. AWS にログインし、アカウントを確かめる。
   ```sh
   aws login --profile <管理用のプロファイル>
   aws sts get-caller-identity --profile <管理用のプロファイル>
   ```
2. 設定の 2 ファイルを作る。どちらも git には入らない。
   ```sh
   cd infra
   cp backend.hcl.example backend.hcl            # バケット名のアカウント ID を直す
   cp terraform.tfvars.example terraform.tfvars  # owner_email を自分のメールアドレスに、profile と region を自分のものにする
   ```
3. 初期化して、作られるものを確かめてから作る。CloudFront の作成に数分かかる。
   ```sh
   terraform init -backend-config=backend.hcl
   terraform plan
   terraform apply
   ```
4. 公開コマンドの送り先を S3 に切り替える。設定の `profile` は `html-report` になるので、先に下の「公開用のアクセスキー」を済ませる。
   ```sh
   mkdir -p ~/.config/html-report
   terraform output -raw html_report_config > ~/.config/html-report/config.json
   html-report where
   html-report sync      # ローカルにだけあるページを S3 へ送る
   ```
5. `terraform output site_url` の URL を開き、メールに届くコードでログインする。
6. パスキーを有効にする。`terraform.tfvars` の `passkey_enabled` を `true` にして、もう一度 apply する。
   ```sh
   terraform apply
   ```
   次のログインのあと、パスキーの登録ページへ進む。

## 公開用のアクセスキー

`html-report publish` と `html-report inbox` は、`publisher.tf` が作る IAM ユーザー `html-report-publisher` のアクセスキーを、プロファイル `html-report`（`publish_profile`）で使う。
キーには期限がないので、公開のたびのログインは要らない。Terraform と、このファイルのほかのコマンドは、管理用のプロファイル（`terraform.tfvars` の `profile`）を使う。

このユーザーにできるのは、`pages/*` と `data/list.json` の読み書きと、インボックスの行（`pk` が `INBOX`）の読み取りと更新だけ。画面のファイルの上書き、ページの削除、既読とピンの行の読み取りはできない。

キーは Terraform で作らない。Terraform で作ると、state に秘密の値が残るため。

1. キーを作り、プロファイル `html-report` に入れる。
   ```sh
   aws iam create-access-key --user-name html-report-publisher --profile <管理用のプロファイル>
   aws configure set aws_access_key_id <AccessKeyId> --profile html-report
   aws configure set aws_secret_access_key <SecretAccessKey> --profile html-report
   aws configure set region <リージョン> --profile html-report
   ```
2. 確かめる。
   ```sh
   aws sts get-caller-identity --profile html-report   # Arn の末尾が user/html-report-publisher になる
   html-report where
   ```
3. キーを取り替えるとき、またはキーが漏れたときは、新しいキーで 1 をやり直してから、古いキーを消す。
   ```sh
   aws iam list-access-keys --user-name html-report-publisher --profile <管理用のプロファイル>
   aws iam delete-access-key --user-name html-report-publisher --access-key-id <古い AccessKeyId> --profile <管理用のプロファイル>
   ```

IAM ユーザーにパスワードを設定できるアカウントでは、`aws login` で入り、ログインが続く長さを 90 日まで延ばす方法も使える（[Update the sign-in duration for an IAM user](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_users_signin-duration.html)）。
今のアカウントは、組織のポリシーが `iam:CreateLoginProfile` を拒否するので、この方法を使えない。

## メールのコードが使えないとき

AWS のドキュメントには、メールのコードでのログインに Amazon SES の設定が要ると書かれている
（[Email settings](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html) の表の注: "Requires Essentials feature plan or higher and Amazon SES email configuration."）。
一方、この構成の元にした minorun365/html-share は SES を設定していない。どちらが実際の動きかは、apply していないので確かめられていない。

手順 3 の apply がメールの設定を理由に失敗する場合、または手順 5 でコードが届かない場合は、SES から送る設定に切り替える。

1. `terraform.tfvars` に、`owner_email` と同じアドレスを足す。
   ```hcl
   ses_from_email = "you@example.com"
   ```
2. 送信元アドレスの登録だけを先に作る。
   ```sh
   terraform apply -target=aws_sesv2_email_identity.cognito
   ```
3. AWS から届く確認のメールのリンクを開く。
4. 残りを作る。
   ```sh
   terraform apply
   ```

SES は、利用開始の申請をするまで、確認済みのアドレスにしか送れない。送信元と宛先を同じアドレスにしておけば、申請なしで届く。

## 2 回に分けて apply する理由

パスキーの RP ID（どのドメインのパスキーか）には、Cognito のログイン画面のドメインを指定する。
Cognito は、まだ存在しないドメインを RP ID として受け付けない。
ユーザープールを作る時点ではドメインがないので、1 回目はパスキーなしで作り、ドメインができたあとの 2 回目で設定する。

## 依存の循環を避けている箇所

認証用の Lambda は、サイトの URL（CloudFront のドメイン）と Cognito のクライアント ID を知る必要がある。
これらを Lambda の環境変数に書くと、次の循環ができて Terraform が順序を決められない。

```
CloudFront ──(オリジンに指定)──▶ Function URL ──▶ Lambda
    ▲                                              │
    └──────────(環境変数にドメインを書く)───────────┘
```

そこで、2 つの値は Parameter Store のパラメータ（`aws_ssm_parameter.config`）に書き出し、Lambda にはパラメータの名前だけを渡している。
パラメータの名前は変数から作る文字列なので、Lambda はどのリソースにも依存しない。

```
Lambda ──▶ Function URL ──▶ CloudFront ──▶ Cognito のクライアント ──▶ パラメータ
（Lambda は実行時に、名前でパラメータを読む）
```

## 消す手順

`protect_from_destroy` が `true` の間は、ページ、ユーザー、既読とピンを消せない。
すべて消すときは、`terraform.tfvars` に `protect_from_destroy = false` を足して apply してから destroy する。

```sh
terraform apply     # protect_from_destroy = false を反映する
terraform destroy
```

## うまく動かないとき

| 症状 | 確かめること |
|---|---|
| ログインしても、ログインの案内に戻る | `auth` の Lambda が 403 を返していないか。CloudFront は 403 をすべて案内のページに差し替える。`aws logs tail /aws/lambda/html-report-auth --profile <管理用のプロファイル>` でログを見る |
| ログインの画面で「redirect_mismatch」と出る | `aws_cognito_user_pool_client.site` の `callback_urls` と、`terraform output site_url` のドメインが一致しているか |
| メールのコードが届かない | 迷惑メールのフォルダを確かめる。届かなければ、上の「メールのコードが使えないとき」で SES に切り替える |
| ページが「見つかりません」になる | `aws s3 ls s3://$(terraform output -raw bucket)/pages/ --recursive --profile <管理用のプロファイル>` で、ページが置かれているか |
| 既読が端末間で同期されない | 一覧の上に注意書きが出ていれば、`/api/state` が失敗している。`aws logs tail /aws/lambda/html-report-api --profile <管理用のプロファイル>` でログを見る |

## 秘密鍵と state

`tls_private_key` で作った署名用の秘密鍵は、Terraform の state にも入る。
state を置くバケットを読める人は、この鍵でサイトを開ける Cookie を作れる。state のバケットは非公開にしておく。
