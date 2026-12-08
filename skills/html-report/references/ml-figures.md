# 機械学習の図

モデルの構成図、パイプライン図、実験の条件の比較（差分図）を描くときの部品と見本。規則は SKILL.md の「機械学習の図」にある。
SVG の `class` に `fig-arch` を足すと、下の部品が使える。色と線は `assets/report.css` の「機械学習の図」、矢じりは `scripts/new-page.mjs` の `REPORT_DEFS` が定義する。

## 部品

塗り（学習の有無と種類）。`<rect>` と `<polygon>` に付ける。

| クラス | 意味 | 一緒に置くもの |
| --- | --- | --- |
| `m-train` | 学習する部品（暖色） | 右上の角に 🔥 |
| `m-frozen` | 凍結した学習済みの部品（寒色） | 右上の角に ❄️ |
| `m-op` | 学習しない処理（灰色） | なし |
| `m-data` | データ、特徴量、出力（白） | なし |

枠と文字（モジュールの所属）。

| クラス | 意味 |
| --- | --- |
| `g-a`、`g-b`、`g-c` | モジュールの実線の枠。緑、橙、青の 3 色。4 つ目のモジュールが要るときは、モジュールをまとめ直す |
| `t-a`、`t-b`、`t-c` | モジュールの題。枠と同じ色。枠の内側の上に、太字で置く |
| `g-sub` | モジュール内の下位のまとまりを囲む破線の枠 |

線。

| クラス | 意味 |
| --- | --- |
| `m-flow` | データの流れ。`<polyline>` に付けると、終点に矢じりが付く。折れ線は直角に曲げる |
| `m-flow-same` | 差分図で、基準と同じ部分の流れ（薄い灰色） |

差分図。

| クラス | 意味 |
| --- | --- |
| `m-panel-base`、`m-panel` | 基準の区画と、各条件の区画 |
| `m-same`、`t-same`、`m-icon-same` | 基準と同じ部品の塗り、文字、記号（薄い灰色） |
| `m-changed` | 基準から変えた部品の濃い枠。塗りのクラスと併せて付ける（`class="m-train m-changed"`） |
| `m-removed` | 外した部品の位置を示す破線の枠 |
| `t-changed` | 区画の右上に書く「変更: …」の文字 |

## 描き方

- 形は種類で決める。台形（`<polygon>`、入力側を高く、出力側を低く）はエンコーダとバックボーン。少しずつずらした 3 枚の `m-data` は特徴量と複数のフレーム。角丸の箱（`rx="6"`）は処理。
- 記号は `<text font-size="14" text-anchor="middle">` に 🔥 か ❄️ を書き、箱の右上の角（x は右端から 3 左、y は上端から 5 下）に置く。❄️ は異体字セレクタ（U+FE0F）付きで書く。
- 凡例は `<g class="fig-legend">` にまとめ、図の下端に置く。図で使った記号と塗りだけを載せる。
- 横長の図は左から右へ流す。左端に入力の実例、右端に出力を置き、出力は `m-data m-changed` の濃い枠で目立たせる。
- 縦長の図は上から下へ流す。モジュールの枠を縦に積み、枠をまたぐ流れは枠の外側の左右の余白を通す。
- 矢印どうしを交差させない。交差が避けられないときは、モジュールの並び順を入れ替える。
- 文字は部品の具体名にする（「エンコーダ」より「ViT-B/16」）。矢印の横には、流れるテンソルの記号を太字の斜体で書く。
- 差分図は、基準の区画を左上（縦長では一番上）に置く。全区画で部品の位置と大きさを揃え、変えた部品だけを `m-changed` にする。

## 見本: パイプライン図（横長）

```html
<svg class="fig-wide fig-arch" viewBox="0 0 860 290" role="img" aria-label="動画から技能レベルを推定するパイプライン">
  <text x="42" y="84" font-size="12" text-anchor="middle">動画</text>
  <rect class="m-data" x="22" y="89" width="56" height="44" rx="3"/><rect class="m-data" x="18" y="93" width="56" height="44" rx="3"/><rect class="m-data" x="14" y="97" width="56" height="44" rx="3"/><path class="m-flow" style="marker-end:none" d="M20 134 L64 104"/>
  <rect class="g-a" x="110" y="10" width="350" height="100" rx="10"/><text class="t-a" x="285" y="28" font-size="13" font-weight="700" text-anchor="middle">視覚特徴の抽出</text>
  <polygon class="m-train" points="135,40 245,51.6 245,86.4 135,98"/><text x="190" y="65.8" font-size="12" text-anchor="middle">Video</text><text x="190" y="80.8" font-size="12" text-anchor="middle">Backbone</text><text x="242" y="54.6" font-size="14" text-anchor="middle">🔥</text>
  <rect class="m-data" x="328" y="40" width="102" height="42" rx="4"/><rect class="m-data" x="324" y="44" width="102" height="42" rx="4"/><rect class="m-data" x="320" y="48" width="102" height="42" rx="4"/><text x="371" y="73.3" font-size="12" text-anchor="middle">動画特徴</text>
  <rect class="g-b" x="110" y="125" width="350" height="100" rx="10"/><text class="t-b" x="285" y="143" font-size="13" font-weight="700" text-anchor="middle">幾何特徴の抽出</text>
  <rect class="m-frozen" x="135" y="162" width="70" height="44" rx="6"/><text x="170" y="188.3" font-size="12" text-anchor="middle">SAM3</text><text x="202" y="167" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-op" x="235" y="162" width="90" height="44" rx="6"/><text x="280" y="188.3" font-size="12" text-anchor="middle">RANSAC</text>
  <rect class="m-train" x="355" y="162" width="85" height="44" rx="6"/><text x="397.5" y="188.3" font-size="12" text-anchor="middle">MetaMLP</text><text x="437" y="167" font-size="14" text-anchor="middle">🔥</text>
  <rect class="g-c" x="500" y="10" width="235" height="215" rx="10"/><text class="t-c" x="617.5" y="28" font-size="13" font-weight="700" text-anchor="middle">融合と推定</text>
  <rect class="m-op" x="520" y="98" width="70" height="44" rx="6"/><text x="555" y="124.3" font-size="12" text-anchor="middle">連結</text>
  <rect class="m-train" x="625" y="98" width="90" height="44" rx="6"/><text x="670" y="116.8" font-size="12" text-anchor="middle">Fusion</text><text x="670" y="131.8" font-size="12" text-anchor="middle">MLP</text><text x="712" y="103" font-size="14" text-anchor="middle">🔥</text>
  <rect class="m-data m-changed" x="762" y="98" width="88" height="44" rx="6"/><text x="806" y="124" font-size="13" font-weight="700" text-anchor="middle">技能レベル</text>
  <polyline class="m-flow" points="70,119 94,119 94,69 135,69"/>
  <polyline class="m-flow" points="94,119 94,184 135,184"/>
  <polyline class="m-flow" points="245,69 320,69"/>
  <polyline class="m-flow" points="430,69 555,69 555,98"/>
  <text x="566" y="88" font-size="13" font-weight="700" text-anchor="middle" font-style="italic">v</text>
  <polyline class="m-flow" points="205,184 235,184"/>
  <polyline class="m-flow" points="325,184 355,184"/>
  <polyline class="m-flow" points="440,184 555,184 555,142"/>
  <text x="566" y="162" font-size="13" font-weight="700" text-anchor="middle" font-style="italic">g</text>
  <polyline class="m-flow" points="590,120 625,120"/>
  <polyline class="m-flow" points="715,120 762,120"/>
  <g class="fig-legend">
    <text x="118" y="262" font-size="13" text-anchor="middle">🔥</text><text x="132" y="262" font-size="12">学習する部品</text>
    <text x="258" y="262" font-size="13" text-anchor="middle">❄️</text><text x="272" y="262" font-size="12">凍結した部品</text>
    <rect class="m-op" x="390" y="251" width="16" height="12" rx="3"/><text x="412" y="262" font-size="12">学習しない処理</text>
    <rect class="m-data" x="545" y="251" width="16" height="12" rx="3"/><text x="567" y="262" font-size="12">データ</text>
  </g>
</svg>
```

縦長の図は、同じ部品を上から下へ並べ直して `class="fig-tall fig-arch"`、`viewBox` の幅 340 で描く。

## 見本: 差分図（横長）

```html
<svg class="fig-wide fig-arch" viewBox="0 0 860 380" role="img" aria-label="基準の構成と 3 つの条件を同じ配置で並べ、変えた部品だけに色を付けた図">
  <rect class="m-panel-base" x="10" y="8" width="415" height="158" rx="10"/>
  <text x="22" y="28" font-size="13" font-weight="700">基準</text><text x="413" y="28" font-size="12" text-anchor="end">全条件に共通の構成</text>
  <polygon class="m-frozen" points="30,44 120,52 120,76 30,84"/><text x="75" y="68.3" font-size="12" text-anchor="middle">Backbone</text><text x="117" y="55" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-frozen" x="30" y="104" width="62" height="34" rx="6"/><text x="61" y="125.3" font-size="12" text-anchor="middle">SAM3</text><text x="89" y="109" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-train" x="115" y="104" width="85" height="34" rx="6"/><text x="157.5" y="125.3" font-size="12" text-anchor="middle">MetaMLP</text><text x="197" y="109" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow" points="92,121 115,121"/>
  <polyline class="m-flow" points="200,121 228,121 228,98 245,98"/>
  <polyline class="m-flow" points="120,64 228,64 228,78 245,78"/>
  <rect class="m-train" x="245" y="68" width="80" height="40" rx="6"/><text x="285" y="84.8" font-size="12" text-anchor="middle">Fusion</text><text x="285" y="99.8" font-size="12" text-anchor="middle">MLP</text><text x="322" y="73" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow" points="325,88 355,88"/>
  <rect class="m-data" x="355" y="70" width="58" height="36" rx="6"/><text x="384" y="92.3" font-size="12" text-anchor="middle">出力</text>
  <rect class="m-panel" x="435" y="8" width="415" height="158" rx="10"/>
  <text x="447" y="28" font-size="13" font-weight="700">条件 A</text><text class="t-changed" x="838" y="28" font-size="12" font-weight="700" text-anchor="end">変更: Backbone を学習する</text>
  <polygon class="m-train m-changed" points="455,44 545,52 545,76 455,84"/><text x="500" y="68.3" font-size="12" text-anchor="middle">Backbone</text><text x="542" y="55" font-size="14" text-anchor="middle">🔥</text>
  <rect class="m-same" x="455" y="104" width="62" height="34" rx="6"/><text class="t-same" x="486" y="125.3" font-size="12" text-anchor="middle">SAM3</text><text class="m-icon-same" x="514" y="109" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-same" x="540" y="104" width="85" height="34" rx="6"/><text class="t-same" x="582.5" y="125.3" font-size="12" text-anchor="middle">MetaMLP</text><text class="m-icon-same" x="622" y="109" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow-same" points="517,121 540,121"/>
  <polyline class="m-flow-same" points="625,121 653,121 653,98 670,98"/>
  <polyline class="m-flow" points="545,64 653,64 653,78 670,78"/>
  <rect class="m-same" x="670" y="68" width="80" height="40" rx="6"/><text class="t-same" x="710" y="84.8" font-size="12" text-anchor="middle">Fusion</text><text class="t-same" x="710" y="99.8" font-size="12" text-anchor="middle">MLP</text><text class="m-icon-same" x="747" y="73" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow-same" points="750,88 780,88"/>
  <rect class="m-same" x="780" y="70" width="58" height="36" rx="6"/><text class="t-same" x="809" y="92.3" font-size="12" text-anchor="middle">出力</text>
  <rect class="m-panel" x="10" y="176" width="415" height="158" rx="10"/>
  <text x="22" y="196" font-size="13" font-weight="700">条件 B</text><text class="t-changed" x="413" y="196" font-size="12" font-weight="700" text-anchor="end">変更: 幾何特徴の枝を外す</text>
  <polygon class="m-same" points="30,212 120,220 120,244 30,252"/><text class="t-same" x="75" y="236.3" font-size="12" text-anchor="middle">Backbone</text><text class="m-icon-same" x="117" y="223" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-removed" x="30" y="272" width="170" height="34" rx="6"/><text class="t-changed" x="115" y="293" font-size="12" font-weight="700" text-anchor="middle">幾何特徴の枝なし</text>
  <polyline class="m-flow-same" points="120,232 228,232 228,246 245,246"/>
  <rect class="m-same" x="245" y="236" width="80" height="40" rx="6"/><text class="t-same" x="285" y="252.8" font-size="12" text-anchor="middle">Fusion</text><text class="t-same" x="285" y="267.8" font-size="12" text-anchor="middle">MLP</text><text class="m-icon-same" x="322" y="241" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow-same" points="325,256 355,256"/>
  <rect class="m-same" x="355" y="238" width="58" height="36" rx="6"/><text class="t-same" x="384" y="260.3" font-size="12" text-anchor="middle">出力</text>
  <rect class="m-panel" x="435" y="176" width="415" height="158" rx="10"/>
  <text x="447" y="196" font-size="13" font-weight="700">条件 C</text><text class="t-changed" x="838" y="196" font-size="12" font-weight="700" text-anchor="end">変更: Fusion MLP を平均に替える</text>
  <polygon class="m-same" points="455,212 545,220 545,244 455,252"/><text class="t-same" x="500" y="236.3" font-size="12" text-anchor="middle">Backbone</text><text class="m-icon-same" x="542" y="223" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-same" x="455" y="272" width="62" height="34" rx="6"/><text class="t-same" x="486" y="293.3" font-size="12" text-anchor="middle">SAM3</text><text class="m-icon-same" x="514" y="277" font-size="14" text-anchor="middle">❄️</text>
  <rect class="m-same" x="540" y="272" width="85" height="34" rx="6"/><text class="t-same" x="582.5" y="293.3" font-size="12" text-anchor="middle">MetaMLP</text><text class="m-icon-same" x="622" y="277" font-size="14" text-anchor="middle">🔥</text>
  <polyline class="m-flow-same" points="517,289 540,289"/>
  <polyline class="m-flow-same" points="625,289 653,289 653,266 670,266"/>
  <polyline class="m-flow-same" points="545,232 653,232 653,246 670,246"/>
  <rect class="m-op m-changed" x="670" y="236" width="80" height="40" rx="6"/><text x="710" y="252.8" font-size="12" text-anchor="middle">Logit</text><text x="710" y="267.8" font-size="12" text-anchor="middle">平均</text>
  <polyline class="m-flow" points="750,256 780,256"/>
  <rect class="m-same" x="780" y="238" width="58" height="36" rx="6"/><text class="t-same" x="809" y="260.3" font-size="12" text-anchor="middle">出力</text>
  <g class="fig-legend">
    <text x="48" y="364" font-size="13" text-anchor="middle">🔥</text><text x="62" y="364" font-size="12">学習する部品</text>
    <text x="208" y="364" font-size="13" text-anchor="middle">❄️</text><text x="222" y="364" font-size="12">凍結した部品</text>
    <rect class="m-data m-changed" x="360" y="353" width="16" height="12" rx="3"/><text x="382" y="364" font-size="12">基準から変えた部品</text>
    <rect class="m-same" x="560" y="353" width="16" height="12" rx="3"/><text x="582" y="364" font-size="12">基準と同じ部品</text>
  </g>
</svg>
```

図の直下に、条件ごとの箇条書きを置く。

```html
<ul>
  <li><span class="sent"><strong>条件 A</strong>: Backbone を学習します。</span><span class="sent">理由は、凍結した特徴が対象の動画に合っているかを確かめるためです。</span><span class="sent">見る指標は技能レベルの正解率です。</span></li>
</ul>
```

## 検査

- 🔥 と ❄️ は `fig-arch` の SVG の中だけで使える。ほかの場所に書くと NG になる。
- 記号を使った `fig-arch` の図に `fig-legend` がないと WARN になる。
- 1 列目を除いたセルのうち、数字を含むセルが半分に満たない表は WARN になる。条件や案の比較は差分図に描き直す。
- `fig-arch` の図は、「濃い面がない」の WARN の対象から外れる。

## 出典

- 炎と雪の記号: PETAL（arXiv 2312.12458、図 2）、SLGNet（arXiv 2601.02249、図 1 と図 2）の説明文。
- 色を分類だけに使う、入力と出力を図に含める、具体名を書く: Marshall, Freitas, Jay「A Framework for Improving Scholarly Neural Network Diagrams」（arXiv 2008.12566）の指針 H、D、K。
