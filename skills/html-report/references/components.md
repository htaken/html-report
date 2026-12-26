# 部品

`html-report new-page` が書き出すひな形に、下の部品がすべて入っている。使わない部品は消し、足りない部品はここから写す。クラス名と属性は検査とスクリプトが参照するので変えない。

## 冒頭のコメント

本文ファイルの 1 行目から置く。題は一覧に出る。`triage` は `required` か `none`。`colors` は図と表で使う色の意味で、使う色だけを書く。色を使わなければ行ごと消す。

```html
<!-- html-report
title: キャッシュの置き場の比較
triage: required
colors: red=書き換える所, green=読むだけの所
-->
```

## 見出し部と本文の枠

```html
<div class="hero">
  <div class="hero-in">
    <span class="kicker">案件名 ／ 報告の種類</span>
    <h1>キャッシュの置き場の比較</h1>
    <p class="sub">結論を一文で書く。</p>
    <div class="meta">作成：2026-11-26（木）</div>
  </div>
</div>

<div class="wrap">
  <section id="s1">
    <span class="eyebrow">01</span>
    <h2>節の見出し</h2>
    <p class="lead">この節で言いたいことを一文で書く。</p>
    <figure class="fig">
      <p class="claim">プロセス内のキャッシュは、Redis より 18 ms 速い</p>
      <svg class="fig-wide" viewBox="0 0 860 132" role="img" aria-label="図が示す内容">…</svg>
      <svg class="fig-tall" viewBox="0 0 340 248" role="img" aria-label="図が示す内容">…</svg>
      <figcaption>出典、条件、用語の説明。なければ消す</figcaption>
    </figure>
    <p class="claim">案A の応答は、案B より 18 ms 遅い</p>
    <div class="table-wrap"><table>
      <thead><tr><th>案</th><th>応答時間（ms、低い方が良い）</th></tr></thead>
      <tbody><tr><td>案A</td><td>42</td></tr></tbody>
    </table></div>
  </section>
</div>
```

## 図と表の結論

`<p class="claim">` に、図や表の結論を「何がどうだ」の一文で書く。図は `figure` の先頭、表は `table-wrap` の直前に置く。ない場合と、話題の名前で終わっている場合は、検査が WARN を出す。

## 色

赤・緑・青を分類に使う。意味は冒頭のコメントの `colors` に 1 回だけ書く。凡例は、色を使った図と表に自動で付く。

| 使う所 | クラス |
|---|---|
| 箱、棒、点の塗り（薄い面と輪郭） | `s-red`、`s-green`、`s-blue`（文字は `on-light`） |
| 結論が指す 1 か所、系列の棒と点（濃い面） | `s-red-deep`、`s-green-deep`、`s-blue-deep`（文字は `on-deep`） |
| 線 | `l-red`、`l-green`、`l-blue` |
| 表と本文の印 | `<span class="c-red">名前</span>`（`c-green`、`c-blue`） |
| 色を付けないもの | `s-tile`、`s-1` から `s-4`、`s-ink`、`s-line` |

次の場合は、検査が NG にする。宣言のない色を使っている、違う色に同じ意味を宣言している、同じ名前の箱や印が図によって違う色になっている。

## 前提にした知識

見出し部の中、作成日の下に置く。並べる用語がなければ行ごと消す。

```html
<p class="premise">前提にした知識: 冪等性、楽観ロック</p>
```

## 文の区切り

日本語の段落は 1 文ごとに区切る。

```html
<p><span class="sent">1 文目です。</span><span class="sent">2 文目です。</span></p>
```

## タグ

```html
<span class="tag t-rec">推奨</span>
<span class="tag t-unverified">未検証</span>
<span class="tag t-tentative">暫定</span>
<span class="tag t-memory">記憶</span>
```

## 判断ブロック

判断してほしい箇所の横に置く。直前の見出しに `h-judge` のラベルを付ける。

- `data-id` は `D1`、`D2` の連番。返事の行頭に出る。
- `data-title` は返事に出る短い題。
- 各選択肢の `data-label` は返事に出る選択肢の名前。
- 推奨の選択肢 1 個だけに `data-rec` と `checked` を付ける。
- `name`、`id`、`for` は判断ごとに変える（`d1`、`d1-a`、`d1-comment`）。
- 「その他」の選択肢は書かない。ページ末尾のスクリプトが各ブロックの末尾に足す（`id` は `name` に `-other` を付けたもの）。利用者が「その他」を選ぶとコメント欄に移り、返事には `D1 題: その他（コメントの中身）` と出る。自分で「その他」を置くときは、その選択肢に `data-other` を付けると、スクリプトは足さない。

```html
<h3>キャッシュの置き場 <span class="h-judge">判断 D1</span></h3>
<fieldset class="decide" data-id="D1" data-title="キャッシュの置き場">
  <legend>判断 D1</legend>
  <p class="q">キャッシュをどこに置きますか？</p>
  <div class="opts">
    <label class="opt" for="d1-a"><input type="radio" name="d1" id="d1-a" data-rec data-label="プロセス内のメモリ" checked>
      <span class="opt-body"><span class="opt-title">プロセス内のメモリ <span class="tag t-rec">推奨</span></span><span class="opt-why">追加の部品が要りません。再起動でキャッシュは消えます。</span></span></label>
    <label class="opt" for="d1-b"><input type="radio" name="d1" id="d1-b" data-label="Redis">
      <span class="opt-body"><span class="opt-title">Redis</span><span class="opt-why">再起動後もキャッシュが残ります。運用する部品が 1 つ増えます。</span></span></label>
  </div>
  <label class="c-label" for="d1-comment">コメント（任意）</label>
  <textarea id="d1-comment" rows="2"></textarea>
</fieldset>
```

## 判断の返事

判断ブロックが 1 つでもあれば、ページの末尾（出典の前）に置く。`id` は変えない。共有サイトの閲覧画面で開かれているときは、スクリプトが「返事をコピー」の左に「返事を送る」を足す。HTML には書かない。ページ末尾の `<script data-html-report="reply">` が、推奨から変えた項目とコメントを書いた項目だけを 1 行ずつ `#reply-text` に出す。利用者は `#reply-text` を直接書き換えられる。書き換えた後は判断ブロックを変えても文面を上書きせず、スクリプトが足す「文面を作り直す」で判断どおりの文面に戻る。`readonly` は付けない。

```html
<div class="block" id="reply">
  <h2>判断の返事</h2>
  <div class="reply">
    <label class="c-label" for="reply-text">チャットに貼る文面</label>
    <textarea id="reply-text" rows="4" maxlength="4000"></textarea>
    <div class="reply-row">
      <button type="button" id="reply-copy">返事をコピー</button>
      <span class="reply-status" id="reply-status" role="status"></span>
    </div>
  </div>
</div>
```

## 修正前後

左に修正前、右に修正後。変えた語だけを `<mark>` で囲む。追加や削除で片側に対応する文がないときは、「該当なし」と書いて行を詰めない。

```html
<div class="ba">
  <div class="ba-side before">
    <h5><span>修正前</span></h5>
    <div class="ba-body"><p>マスターは<mark>年4回</mark>更新されます。</p></div>
  </div>
  <div class="ba-side after">
    <h5><span>修正後</span></h5>
    <div class="ba-body"><p>マスターの更新は<mark>年1〜2回</mark>です。</p></div>
  </div>
</div>
```

## 確定 / 暫定 / 未検証

調査、原因分析、計測の報告の末尾に置く。見出しの文字（確定、暫定、未検証）は検査が参照するので変えない。該当する項目がない区分は、リストの代わりに `<p class="none">なし</p>` を置く。

```html
<div class="block" id="triage">
  <h2>確定 / 暫定 / 未検証</h2>
  <div class="triage">
    <div class="tri tri-ok"><h4>確定</h4><ul class="triage-list"><li>再現率は 0.672 から 0.803 に上がりました（real01、n=1、辞書あり）。</li></ul></div>
    <div class="tri tri-tentative"><h4>暫定</h4><ul class="triage-list"><li>他の 3 本でも同じ方向かは未計測です。次に 3 本を測ります。</li></ul></div>
    <div class="tri tri-unverified"><h4>未検証</h4><p class="none">なし</p></div>
  </div>
</div>
```

3 区分が要らないページでは、冒頭のコメントを `triage: none` にして、上のブロックを消す。

## 出典

```html
<footer>
  <p>出典</p>
  <ul class="src-list">
    <li><a href="https://example.com/doc" target="_blank" rel="noopener">公式ドキュメントの該当ページ</a></li>
    <li><code>src/app.ts:12</code></li>
  </ul>
</footer>
```

## 機械学習の図

モデルの構成図、パイプライン図、実験の条件を比べる差分図は、SVG の `class` に `fig-arch` を足して描く。部品と見本は [ml-figures.md](ml-figures.md) にある。

## AWS の構成図

draw.io か Figma の図を、`html-report embed` で埋め込む。目印の書き方と図形の名前は [aws-figures.md](aws-figures.md) にある。
