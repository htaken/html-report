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
| `test/` | 検査と公開コマンドのテスト |

## 導入

Node.js 22 以上が必要。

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
html-report where                                    # 公開先を表示する
```

エージェントが読み書きするのは本文ファイルだけで、スタイル（`brief.css`、`report.css`）と返事欄のスクリプトは検査と公開の時点で付く。

公開先は、今はローカルのフォルダ（既定は `~/html-report-pages`）。
変えるときは `~/.config/html-report/config.json` に `{"localDir": "~/別の場所"}` を書くか、環境変数 `HTML_REPORT_DIR` を指定する。

## テスト

```sh
node --test
```

## 段階

1. skill、rule、ひな形、検査、リンク。公開先はローカルのファイル（このリポジトリの現在の状態）。
2. Terraform で S3、CloudFront、Cognito、認証用の Lambda を作り、公開先を S3 に切り替える。
3. DynamoDB と API 用の Lambda で、既読とピンを端末間で同期する。
4. インボックスと、必要になっていれば行数を検査する Stop hook。
