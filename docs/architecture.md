# 構成

コードを読むための地図。何がどこにあり、要求がどう流れ、なぜその作りにしたかを書く。

## 全体

```
Mac（Claude Code / Codex）                         AWS
┌──────────────────────────┐
│ html-report publish      │── PUT（IAM 認証）───────────────┐
│  検査 → 組み立て → 送信  │                                 ▼
└──────────────────────────┘                      ┌──────────────────┐
                                                   │ S3（非公開）     │
Mac / スマホのブラウザ                             │  index.html app/ │
┌──────────────┐   HTTPS   ┌──────────────────┐    │  public/         │
│ 一覧と閲覧   │──────────▶│ CloudFront       │───▶│  data/list.json  │
│ （web/）     │           │  Cookie の署名を │ OAC│  pages/<案件>/   │
│  ┌────────┐  │           │  検証            │    └──────────────────┘
│  │ ページ │  │           │                  │───▶ Lambda auth ──▶ Cognito
│  │（枠）  │  │           │                  │ OAC    └─▶ Parameter Store（秘密鍵、設定）
│  └────────┘  │           │                  │───▶ Lambda api ───▶ DynamoDB
└──────────────┘           └──────────────────┘ OAC
```

## 読む順番

| 順 | 場所 | 内容 |
|---|---|---|
| 1 | `skills/html-report/SKILL.md` | エージェントが従う手順。この仕組みの入口 |
| 2 | `skills/html-report/scripts/` | `cli.mjs` から `new-page.mjs`（ひな形と組み立て）、`check.mjs` と `check-report.mjs`（検査）、`colors.mjs`（図と表の色）、`publish.mjs`（公開）、`inbox.mjs`（返事の読み取り） |
| 3 | `web/app/app.js` | 一覧と閲覧の画面。約 300 行で、通信、状態、表示、ページからの依頼の順に並ぶ |
| 4 | `functions/auth/` | `handler.mjs`（ログインの流れ）、`cookies.mjs`（署名付き Cookie）、`state.mjs`（OAuth の state） |
| 5 | `functions/api/handler.mjs` | 既読、ピン、判断の返事（インボックス）の保存 |
| 6 | `infra/` | `cdn.tf` が中心。`README.md` に作る手順と、依存の循環を避けた箇所の説明がある |
| 7 | `test/` | 各部品の振る舞いを、偽の依存（fetch、AWS CLI、DynamoDB）を渡して確かめている |

`scripts/dev-server.mjs` を動かすと、AWS なしで 3 と 5 を手元で試せる。

## 3 つの流れ

### 公開

1. エージェントが `html-report new-page` で本文だけのファイルを作り、内容を書く。
2. `html-report publish` が、本文にスタイルとスクリプトを付けて 1 枚の HTML に組み立て（`new-page.mjs` の `assemble`）、検査する。NG があれば送らない。
3. `aws s3 cp` で `pages/<案件>/<日付>-<名前>.html` に置く。使うのは公開用の IAM ユーザーのアクセスキー（`infra/publisher.tf`、`infra/README.md` の「公開用のアクセスキー」）。
4. `data/list.json` を読み、1 行足して書き戻す。同じ Mac の上での同時公開は `mkdir` の鍵で順番にする。
5. 閲覧画面の URL（`https://<ドメイン>/#/<案件>/<日付>-<名前>`）を出力する。

S3 へ送れないとき（AWS のセッション切れなど）は、ローカルの `~/html-report-pages` に置いて理由を出力する。`html-report sync` であとから送れる。

### 閲覧

1. ブラウザが `/` を開く。CloudFront が Cookie の署名を検証し、S3 の `index.html` を返す。
2. `app.js` が `/data/list.json` と `/api/state` を読み、一覧を描く。
3. ページを選ぶと URL が `#/<案件>/<名前>` になり、`app.js` が枠（iframe）に `/pages/<案件>/<名前>.html` を読み込む。同時に `/api/read` で既読にする。
4. ページは sandbox 付きの CSP で返るので、枠の中のスクリプトは別のオリジンとして動く。
5. ページ内の外部リンクと「返事をコピー」は、ページが `postMessage` で閲覧画面に頼み、閲覧画面が画面下の帯に出す。利用者が帯のボタンを押したときに実行される。

チャットに貼られた URL が `/pages/...` の形でも、CloudFront Functions（`infra/edge/page-redirect.js`）が閲覧画面の URL へ送る。

### 判断の返事と依頼（インボックス）

1. 枠の中のページで「返事を送る」を押すと、ページが `postMessage` で閲覧画面に文面を渡す（`assets/report.js`）。
2. 閲覧画面が文面の全文を画面下の帯に出す。利用者が「送る」を押すと、`POST /api/inbox` で文面と閲覧中のページのパスを保存する（`web/app/app.js`）。ページのパスは閲覧画面が付けるので、ページ内のスクリプトからは変えられない。
3. `Lambda api` が DynamoDB に `pk = "INBOX"` の行を置く（`functions/api/handler.mjs`）。
4. Mac では `html-report inbox` が、AWS CLI でその行を読む。対応を始めた返事は `html-report inbox done <id>` で取り込み済みにする（`skills/html-report/scripts/inbox.mjs`）。

5. 判断ブロックのあるページを公開すると、公開コマンドが `WAIT html-report wait-reply <ページ>` の行を出力する。Claude Code のセッションはこのコマンドを背景で動かす。コマンドは 15 秒ごとにテーブルを読み、そのページへの返事を見つけると、取り込み済みにしてから文面を出力して終了する。Claude Code は背景のコマンドが終了するとセッションを再び呼び出すので、報告を書いたセッションが返事を読んで続きを進める。
6. Codex は背景のコマンドの終了で呼び出されないので、利用者が「インボックスを見て」と頼んだときに `html-report inbox` で読む。セッションを閉じたあとに届いた返事も同じ方法で読む。

取り込み済みにする書き込みには「取り込み待ちのときだけ」という条件を付けてあるので、2 つのセッションが同じ返事を取り込むことはない。

依頼（自由な文章）も同じ置き場を使う。一覧の画面の「依頼を送る」が、ページのパスを付けずに `POST /api/inbox` を呼ぶ。宛先の案件は省略できる。依頼を待つコマンドはなく、利用者が「インボックスを見て」と頼んだセッションが `html-report inbox` で読み、作業中のリポジトリ宛てのものだけに対応する（`skills/html-report/SKILL.md` の「インボックスを見る」）。

### ログイン

1. Cookie がない要求に、CloudFront が 403 を返す。本文は `public/login-required.html` に差し替わる。
2. そのページのスクリプトが、開こうとした場所を `next` に付けて `/auth/login` へ送る。
3. `Lambda auth` が、PKCE の verifier を Cookie に置き、署名した `state`（`next` を含む）を付けて Cognito のログイン画面へ送る。
4. 利用者が、メールのコードかパスキーでログインする。
5. Cognito が `/auth/callback` へ戻す。`Lambda auth` が `state` を検証し、認可コードをトークンに交換し、メールアドレスが本人のものかを確かめる。
6. Parameter Store の秘密鍵で署名した Cookie を 3 つ発行し（30 日）、`next` へ送る。
7. 以後は CloudFront が、キーグループの公開鍵で Cookie を検証する。Lambda は呼ばれない。

## 何を信頼し、何を信頼しないか

報告のページは AI が生成する。指示の埋め込まれた資料を読んだエージェントが、内容を外へ送るスクリプトをページに書く可能性がある。そこで、ページは信頼しない前提で開く。

| 経路 | 閉じ方 | 場所 |
|---|---|---|
| ページから `fetch` や画像の読み込みで外へ送る | CSP の `connect-src 'none'`、`img-src data:` など | `infra/cdn.tf` の `page_csp` |
| ページから自サイトの API や Cookie を使う | CSP の `sandbox`（別のオリジンになる）、Cookie の `HttpOnly` | 同上、`functions/auth/cookies.mjs` |
| ページごと外部の URL へ移動して、URL に載せて送る | ページを枠の中でだけ表示し、枠の移動先を `frame-src 'self'` に限る | `infra/edge/page-redirect.js`、`shell_csp` |
| ページから新しいタブを開いて送る | `sandbox` に `allow-popups` を付けない。外部リンクは閲覧画面が利用者に確認してから開く | `web/app/app.js` の `message` の処理 |
| ページのスクリプトが、利用者の見ていない文面を返事として送る | 保存は閲覧画面だけが行う。文面の全文を帯に表示し、利用者が「送る」を押したときにだけ保存する | `web/app/app.js` の `message` の処理 |
| 公開する HTML に外部のスクリプトや画像を入れる | 公開前の検査で NG にする | `skills/html-report/scripts/check-report.mjs` |

閉じていないもの:

- 利用者が帯の「開く」を押せば、ページが指定した外部の URL が開く。URL は帯に全文を表示するので、押す前に確かめられる。
- Terraform の state には署名用の秘密鍵が入る。state のバケットを読める人は Cookie を作れる。
- 利用者の端末そのものが乗っ取られた場合は対象外。

## 判断と理由

| 判断 | 理由 |
|---|---|
| エージェントは本文だけを書き、スタイルは公開時に付ける | 完成形は約 28 KB、本文は約 5 KB。報告のたびに CSS がモデルの入力を通るのを避ける |
| `create-html` の検査は改変せずに複製し、足す検査は別ファイルにする | 元のリポジトリの更新を、ファイルの置き換えで取り込める |
| `create-html` の検査のうち、図を増やす方向の 4 つを採らない（`check-report.mjs` の `SUPERSEDED`） | 表で足りる内容が箱の図になり、要点のない所が濃い色になっていた。過去の図と表 10 個の点検で、「言いたいことがわからない」が 6 個で最多だった |
| ページを図表、本文、検査の 3 つのサブエージェントで作り、会話にはメモと短い結果だけを残す（`SKILL.md`、`references/roles/`） | SVG と検査の出力が会話の文脈を埋めるのを避ける。検査の役は作り手の説明を知らないので、初めて読む人の目で確かめられる |
| スキルの `context: fork` は使わない | サブエージェントに会話の内容が渡らず、報告の材料を別に書く必要がある。1 つのエージェントが全部を作るので、検査が独立しない。claude.ai はこの設定を含むスキルを受け付けない |
| 図表と本文を別のファイルに書き、`compose` で合成する | 2 つの役が同時に書ける。本文の役が SVG を読まずに済む |
| 赤・緑・青の意味を `colors` で 1 回だけ宣言し、凡例を自動で付ける（`colors.mjs`） | 図ごとに凡例を書くと、同じ色が図によって違う意味になる |
| CloudFront のディストリビューションを 1 つにする | 独自ドメインなしで動かすため。ドメインの分離の代わりに `sandbox` と枠で隔てる |
| Lambda の設定の一部を Parameter Store から読む | CloudFront、Function URL、Lambda の依存の循環を避ける（`infra/README.md`） |
| 署名付き Cookie を `node:crypto` で作る | Lambda の実行環境にない SDK のパッケージを zip に入れずに済む |
| S3 への操作は AWS CLI を呼ぶ | リポジトリに npm の依存を持ち込まない。認証は設定済みのプロファイルをそのまま使う |
| 返事は、報告を書いたセッションが背景のコマンドで待つ | Mac に常駐のプログラムを置かずに済み、会話の文脈を持ったセッションに返事が届く。サイトへの書き込みだけで新しいエージェントが起動する経路を作らない |
| S3 へ送れなければローカルに置く | 夜間に動くエージェントの報告を、認証の期限切れで失わない |
| Lambda は 403 を返さない | CloudFront が 403 をログインの案内に差し替えるので、拒否の理由が見えなくなる |
| ログイン後の戻り先を base64url でクエリに入れる | CloudFront が Lambda への要求に署名するとき、`%` で符号化した文字で署名が合わなくなる可能性を避ける |
| 保存（POST）の 403 ではログインへ送らない | 保存だけが拒まれる状態で送ると、ページを開くたびにログインへ移動して読めなくなる |
| ページを開くたびに枠（iframe）を作り直す | 枠の `src` を書き換えるとブラウザの履歴が増え、「戻る」で URL と中身が食い違う |
| AWS 側に保存される説明文は英語で書く | 日本語を受け付けない API で apply が止まるのを避ける |
| S3 に `ListBucket` を許可する | 存在しないページが 403 の代わりに 404 で返り、ログインの案内と区別できる |

## html-share との違い

元にした [minorun365/html-share](https://github.com/minorun365/html-share) は、閲覧用と管理用でドメインを分け、CDK で作る。こちらは次の点が違う。

| 項目 | html-share | html-report |
|---|---|---|
| IaC | CDK | Terraform |
| ドメイン | 独自ドメイン 2 つと ACM の証明書 | CloudFront の既定のドメイン 1 つ |
| ページの隔離 | 別ドメイン + `sandbox` | 同じドメイン + `sandbox` + 枠の中でだけ表示 |
| 他人への共有 | 署名付き URL | なし |
| インボックス、スマホでの承認 | あり | なし |
| 既読などの保存 | 設定を 1 件にまとめて保存 | 既読とピンを 1 件ずつ保存 |

## AWS の上で確かめたこと

2026-11-26 に `terraform apply` を 2 回（1 回目はメールのコードだけ、2 回目は `passkey_enabled = true`）実行した。そのあとで確かめた結果を並べる。

| 確かめた点 | 結果 | 確かめ方 |
|---|---|---|
| メールのコードが、Cognito の既定の送信で届くか | 届いた。SES は使っていない | 利用者が 1 回目の apply のあとにログインできた |
| パスワードなしで作ったユーザーが、メールのコードでログインできるか | できた | 同上 |
| CloudFront の既定のドメインで、署名付き Cookie が働くか | 働いた | ログイン後に `/api/read` が呼ばれ、DynamoDB に `READ#...` が 2 件ある |
| CloudFront から Function URL への POST が通るか | 通った | 同上。`/aws/lambda/html-report-api` に 6 回の実行があり、エラーの記録はない |
| 2 回目の apply で、パスキーの設定が通るか | 通った。パスキーも登録できた | 利用者の報告 |
| 403 の差し替えのページに、どの応答ヘッダーのポリシーが付くか | `/` でも `/pages/*` でも閲覧画面の CSP（`script-src 'self'`）が付く。案内のページのスクリプトは動く | Cookie なしの `curl -D -` |
| Cookie なしで `/pages/...` を開いたとき、CloudFront Functions と Cookie の検証のどちらが先に働くか | Cookie の検証が先（`Sec-Fetch-Dest: document` を付けても 403）。ログイン後は `/pages/...` に戻り、そこで CloudFront Functions が閲覧画面へ送る | 同上 |
| S3 への公開と `sync` | ローカルにあった 2 枚が `pages/html-report/` に置かれ、`data/list.json` に 2 行ある | `aws s3 ls` |
| 枠の中のページの要求に Cookie が付くか | 付く。枠の中に報告の本文が表示されている | ログイン済みの Chrome でページを開き、「完全な HTML」で保存した。枠の中身として `/pages/...` 由来の本文（見出し 7 つ）が保存された |
| ログイン済みで `/pages/...` をタブで直接開いたとき | CloudFront Functions が `/#/<案件>/<名前>` へ送り、閲覧画面でそのページが開く | Chrome のタブの URL を `/pages/...` に変え、移動後の URL と題を読んだ |
| Cookie なしで `/pages/...` を開いたときの戻り先 | `/auth/login` が、`state` の `next` に `/pages/...` を入れる。ログイン後は上の行の経路でそのページが開く | `curl` で `location` の `state` を復号した |
| パスキーの登録から戻る URL（`/auth/callback?result=success`） | Cookie があれば一覧へ送る。`code` が付かない戻り方なら、形が違っても同じ分岐を通る | Chrome のタブでこの URL を開き、移動後の URL を読んだ |
| サイトで送った判断の返事が、報告を書いたセッションに届くか | 届いた。帯の「送る」から 13 秒後に `wait-reply` が返事を見つけ、43 分のあいだ入力待ちだった Claude Code のセッションが再開した（n=1、移行後のサイト） | 2026-11-26 に、設計ページの「返事を送る」と帯の「送る」を利用者が押した。待機は 16:19 に開始、返事の保存は 17:01:47、コマンドの終了は 17:02:00 |
| 公開用の IAM ユーザーのプロファイルで、インボックスの読み取りと更新ができるか | できた | `html-report inbox` と `html-report inbox done <存在しない id>` を実行した |

## まだ確かめていないこと

| 確かめる点 | 違っていた場合の対処 |
|---|---|
| 実際のサイトで、帯の「コピー」と外部リンクの「開く」が動くか | 手元のサーバーと Chrome のヘッドレスでは動いた。動かない場合は `web/app/app.js` を直す |
| Safari とスマホで、表示、帯の「コピー」、外部リンクが動くか | 動かない場合は `web/app/app.js` を直す |
| 一覧の「依頼を送る」で送った依頼を、「インボックスを見て」で取り込めるか | 手元のサーバーでは送信と取り消しが動いた。取り込めない場合は `skills/html-report/scripts/inbox.mjs` を直す |
| 数時間のあいだ入力待ちだったセッションが、返事で再開するか | 確かめたのは 43 分の待機 1 回。再開しない場合は、asyncRewake の hook に切り替える |
| Codex がルールに従い、サンドボックスの中から公開できるか | できない場合は、Codex の設定で `~/html-report-pages` と AWS CLI の実行を許可する |
