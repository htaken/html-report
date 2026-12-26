# html-report

Claude Code と Codex が書く長い報告を、HTML 1 枚にして読むための仕組み。
skill の実体はこのリポジトリに置き、両方のエージェントからシンボリックリンクで読ませる。

設計の出発点は、スライド「認知負荷の減らし方」と、その実装である [minorun365/html-share](https://github.com/minorun365/html-share)。
ひな形のスタイルと検査は、同リポジトリの `create-html` skill（Apache-2.0）を土台にしている。出典は `NOTICE` にある。

## 構成

| パス | 内容 |
|---|---|
| `skills/html-report/SKILL.md` | skill の本文。手順、ページの構成、書き方 |
| `skills/html-report/agents/openai.yaml` | Codex の画面に出す名前と呼び出し方針 |
| `skills/html-report/assets/` | `brief.css`（無改変の複製）、`report.css` と `report.js`（追加分） |
| `skills/html-report/scripts/` | `cli.mjs`（入口）、`new-page.mjs`、`check.mjs`、`check-report.mjs`、`publish.mjs`、`vendor/check-html.mjs`（無改変の複製） |
| `skills/html-report/references/` | `components.md`（部品の HTML）、`upstream/`（無改変の複製） |
| `rules/html-report.md` | 「結論が3行を超える報告は HTML にする」ルールの正本 |
| `install.sh` | リンクを張り、Codex の `AGENTS.md` にルールを書き込む |
| `web/` | 一覧と、ページを枠の中で開く閲覧画面 |
| `functions/auth`、`functions/api` | ログインして署名付き Cookie を発行する Lambda、既読とピンを保存する Lambda |
| `infra/` | AWS の構成を作る Terraform。手順は `infra/README.md` |
| `scripts/dev-server.mjs` | AWS なしで、一覧と閲覧の画面を手元で動かすサーバー |
| `docs/architecture.md` | 全体の構成、要求の流れ、判断の理由。コードを読む前の地図 |
| `test/` | 各部品のテスト |

## AWS の構成

![AWS のアーキテクチャ構成図。Mac とブラウザから、CloudFront、S3、Lambda、DynamoDB、Parameter Store、Cognito への要求の流れ](docs/images/aws-architecture.drawio.svg)

図は `infra/` の Terraform から描いた。CloudWatch Logs（Lambda のログ）と IAM の詳細は省いている。
SVG に draw.io のデータを埋め込んであるので、`docs/images/aws-architecture.drawio.svg` を draw.io で開けばそのまま編集できる。
要求の流れの説明は [`docs/architecture.md`](docs/architecture.md) にある。

## 導入

Node.js 22 以上が必要。AWS の構成図を draw.io のファイルから埋め込むとき（`html-report embed`）は、Chrome と `curl` も使う。

```sh
./install.sh
```

次のものが作られる。取り除くときは `./install.sh --uninstall` を実行する。

| 作られるもの | 読む側 |
|---|---|
| `~/.agents/skills/html-report`（リンク） | Codex |
| `~/.claude/skills/html-report`（リンク） | Claude Code |
| `~/.claude/rules/html-report.md`（リンク） | Claude Code |
| `~/.local/bin/html-report`（リンク） | 両方 |
| `~/.codex/AGENTS.md` の目印の間（コピー） | Codex |

`rules/html-report.md` を編集したら、`./install.sh` をもう一度実行して `AGENTS.md` に反映する。

## 使い方

```sh
html-report new-page /tmp/report.html --title "題"   # 本文だけのひな形を作る
html-report check /tmp/report.html                   # 公開される形に組み立てて検査する。NG があれば終了コード 1
html-report publish /tmp/report.html                 # 検査してから公開する
html-report build /tmp/report.html /tmp/full.html    # 公開せずに 1 枚の HTML に書き出す
html-report reader-page /tmp/report.html /tmp/reader.html   # 読者テスト用に、図と表だけのページを書き出す
html-report exhibits /tmp/e.html /tmp/view.html      # 図表ファイルを検査し、見た目を確かめるページを書き出す
html-report embed /tmp/e.html                        # draw.io と Figma の図を、目印の位置に SVG で埋め込む
html-report compose /tmp/b.html /tmp/e.html /tmp/report.html  # 本文の差し込み位置に図表を入れる
html-report sync                                     # ローカルにだけあるページを S3 へ送る
html-report where                                    # 公開先を表示する
html-report inbox                                    # サイトで送られた判断の返事と依頼のうち、取り込み待ちのものを表示する
html-report inbox done <id>                          # 返事か依頼を取り込み済みにする
html-report wait-reply <pages/案件/名前.html>        # そのページへの返事が届くまで待つ（エージェントが背景で動かす）
```

エージェントが読み書きするのは本文ファイルだけで、スタイル（`brief.css`、`report.css`）と返事欄のスクリプトは検査と公開の時点で付く。

公開先は `~/.config/html-report/config.json` の `target` で決まる。

- `local`（設定がないときの既定）: ローカルのフォルダ（既定は `~/html-report-pages`）に置く。場所は `localDir` か環境変数 `HTML_REPORT_DIR` で変えられる。
- `s3`: AWS に置き、CloudFront の閲覧画面の URL を返す。設定は `infra/README.md` の手順 4 で書き出す。S3 へ送れないときはローカルに置き、`html-report sync` であとから送れる。

AWS なしで一覧と閲覧の画面を試すには、手元のサーバーを動かす。

```sh
node scripts/dev-server.mjs   # http://127.0.0.1:8787/
```

## テスト

```sh
node --test
HTML_REPORT_DRAWIO_TEST=1 node --test   # draw.io での書き出しも試す（Chrome と、GitHub へのアクセスが要る）
```
