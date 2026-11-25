#!/usr/bin/env bash
# html-report を Claude Code と Codex の両方から使えるようにする。
#   ./install.sh             リンクを張り、Codex の AGENTS.md にルールを書き込む
#   ./install.sh --uninstall このスクリプトが作ったリンクと書き込みを取り除く
#
# 作るもの:
#   ~/.agents/skills/html-report    -> skills/html-report   （Codex が読む）
#   ~/.claude/skills/html-report    -> skills/html-report   （Claude Code が読む）
#   ~/.claude/rules/html-report.md  -> rules/html-report.md （Claude Code が常に読み込む）
#   ~/.local/bin/html-report        -> skills/html-report/scripts/cli.mjs
#   ~/.codex/AGENTS.md              rules/html-report.md の内容を、目印のコメントの間に書き込む
#
# リンクでない同名のファイルやフォルダが既にある場合は、上書きせずに止まる。
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL="$REPO/skills/html-report"
RULE="$REPO/rules/html-report.md"
CLI="$SKILL/scripts/cli.mjs"
AGENTS_MD="${CODEX_HOME:-$HOME/.codex}/AGENTS.md"
BEGIN='<!-- html-report:begin (install.sh が書き込む。編集は rules/html-report.md で行う) -->'
END='<!-- html-report:end -->'
status=0

LINKS=(
  "$SKILL|$HOME/.agents/skills/html-report"
  "$SKILL|$HOME/.claude/skills/html-report"
  "$RULE|$HOME/.claude/rules/html-report.md"
  "$CLI|$HOME/.local/bin/html-report"
)

link() {
  local target="$1" path="$2"
  mkdir -p "$(dirname "$path")"
  if [ -L "$path" ]; then
    ln -sfn "$target" "$path"
  elif [ -e "$path" ]; then
    echo "SKIP  $path は既にあり、リンクではない。中身を確認して手で移動してから、もう一度実行する"
    status=1
    return
  else
    ln -s "$target" "$path"
  fi
  echo "LINK  $path -> $target"
}

unlink_if_ours() {
  local target="$1" path="$2"
  if [ -L "$path" ] && [ "$(readlink "$path")" = "$target" ]; then
    rm "$path"
    echo "REMOVED  $path"
  elif [ -e "$path" ] || [ -L "$path" ]; then
    echo "KEEP  $path はこのリポジトリへのリンクではないので残す"
  fi
}

# AGENTS.md の目印の間を書き換える。mode が remove のときは目印ごと取り除く。目印の外は変えない。
write_agents_md() {
  local mode="$1"
  mkdir -p "$(dirname "$AGENTS_MD")"
  MODE="$mode" FILE="$AGENTS_MD" RULE="$RULE" BEGIN="$BEGIN" END="$END" node --input-type=module -e '
    import { existsSync, readFileSync, writeFileSync } from "node:fs";
    const { MODE, FILE, RULE, BEGIN, END } = process.env;
    const current = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
    const start = current.indexOf("<!-- html-report:begin");
    const end = current.indexOf(END);
    let rest = current;
    if (start >= 0 && end > start) rest = current.slice(0, start) + current.slice(end + END.length);
    rest = rest.replace(/\n{3,}/g, "\n\n").trim();
    const block = `${BEGIN}\n${readFileSync(RULE, "utf8").trim()}\n${END}`;
    const next = MODE === "remove" ? rest : [rest, block].filter(Boolean).join("\n\n");
    writeFileSync(FILE, next ? `${next}\n` : "");
  '
  if [ "$mode" = "remove" ]; then echo "REMOVED  $AGENTS_MD の html-report の部分"; else echo "WROTE  $AGENTS_MD"; fi
}

if [ "${1:-}" = "--uninstall" ]; then
  for pair in "${LINKS[@]}"; do unlink_if_ours "${pair%%|*}" "${pair##*|}"; done
  if [ -f "$AGENTS_MD" ]; then write_agents_md remove; fi
  exit 0
fi

command -v node >/dev/null || { echo "node が見つからない。Node.js 22 以上を入れてから実行する"; exit 1; }
chmod +x "$CLI"
for pair in "${LINKS[@]}"; do link "${pair%%|*}" "${pair##*|}"; done
write_agents_md write

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "NOTE  $HOME/.local/bin が PATH にない。html-report コマンドを使うには PATH に足す" ;;
esac
exit "$status"
