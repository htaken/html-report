// html-report が足す検査。vendor/check-html.mjs（create-html の検査、無改変）と併せて check.mjs から呼ぶ。
// NG は公開を止める。WARN は書き手が読み直す箇所を示すだけで、公開は止めない。
// 対象にしている規則の出典:
//   - ~/.claude/rules/japanese-style.md（絵文字と em dash、否定対比、前置き）
//   - ~/.claude/rules/assertions-and-judgment.md（効果の表現、3 区分、選択肢と推奨）
//   - 公開コマンドは HTML 1 枚だけを送るので、外部リソースと相対パスの画像は表示されない

import { HUES, HUE_NAMES, hueOf, huesIn, parseColors } from './colors.mjs';

const strip = (s, tags) => s.replace(new RegExp(`<(${tags})\\b[\\s\\S]*?<\\/\\1>`, 'gi'), ' ');

/** 機械学習の図（class に fig-arch を持つ SVG）。 */
const ARCH_SVG = /<svg\b[^>]*\bclass\s*=\s*["'][^"']*\bfig-arch\b[^>]*>[\s\S]*?<\/svg>/gi;
/** draw.io か Figma から埋め込んだ AWS の構成図（embed.mjs が class に fig-aws を付ける）。色は AWS の標準の色で、分類の色ではない。 */
const AWS_SVG = /<svg\b[^>]*\bclass\s*=\s*["'][^"']*\bfig-aws\b[^>]*>[\s\S]*?<\/svg>/gi;
/** 図の中の AWS のサービス名。3 種類以上あれば、AWS の構成図とみなす。 */
const AWS_NAMES = /\b(?:CloudFront|DynamoDB|Lambda|S3|EC2|ECS|EKS|Fargate|API Gateway|SQS|SNS|EventBridge|Step Functions|Bedrock|SageMaker|Cognito|CloudWatch|RDS|Aurora|Route 53|Secrets Manager|KMS|ALB)(?![A-Za-z0-9])/g;

/** 機械学習の図の中だけで使える記号。炎は学習する部品、雪は凍結した部品（references/roles/exhibits.md「機械学習の図」）。 */
const ARCH_ICONS = /\u{1F525}|\u2744\uFE0F?/gu;

/**
 * vendor の検査に渡す前に、html-report の規則と食い違う箇所を、同じ長さの別の文字に置き換える。位置はずれない。
 *   - 項目数の上限（4 項目で WARN）を当てはめないリストを空白にする。
 *   - 結論の一文（p.claim）を、図の後ろの段落の数に入れない p.note に読み替える。
 */
export function maskForUpstream(source) {
  return source
    .replace(/<(ul|ol)\b[^>]*class="[^"]*\b(?:triage-list|src-list)\b[\s\S]*?<\/\1>/gi, (m) => ' '.repeat(m.length))
    .replaceAll('<p class="claim"', '<p class="note" ')
    .replaceAll('<p class="color-key"', '<p class="note"     ');
}

/**
 * vendor の検査のうち、html-report では採らないもの。メッセージの一部で見分ける。
 * どれも「図を増やす」「濃い面を必ず置く」方向に働き、表で足りる内容を箱の図に、要点のない所を濃い色にしていた。
 * 図にするかどうかは、節や行の数で決めず、位置・長さ・矢印に意味があるかで決める（references/roles/exhibits.md）。
 */
export const SUPERSEDED = [
  'no figure on the page',
  'sections have no figure',
  'figure(s) have no deep fill',
  '-row table; regroup it',
];

export function dropSuperseded(lines) {
  return lines.filter((line) => !SUPERSEDED.some((part) => line.includes(part)));
}

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const num = (tag, name) => Number(tag.match(new RegExp(`\\s${name}\\s*=\\s*["'](-?[\\d.]+)`, 'i'))?.[1]);

/**
 * 図と表を、出てくる順に並べる。claim は結論の一文（<p class="claim">）で、なければ空文字。
 * 図では figure の中の最初の要素、表では .table-wrap の直前の要素に置く。
 */
export function exhibits(body) {
  const found = [];
  const outside = body.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (html, inner, index) => {
    const claim = inner.match(/^\s*(?:<!--[\s\S]*?-->\s*)*<p\b[^>]*\bclass\s*=\s*["'][^"']*\bclaim\b[^>]*>([\s\S]*?)<\/p>/i);
    found.push({ kind: '図', index, html, claim: plain(claim?.[1] ?? '') });
    return ' '.repeat(html.length);
  });
  for (const m of outside.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const before = outside.slice(0, m.index).replace(/<div\b[^>]*\btable-wrap\b[^>]*>\s*$/i, '');
    const claim = before.match(/<p\b[^>]*\bclass\s*=\s*["'][^"']*\bclaim\b[^>]*>((?:(?!<\/p>)[\s\S])*)<\/p>\s*$/i);
    found.push({ kind: '表', index: m.index, html: m[0], claim: plain(claim?.[1] ?? '') });
  }
  return found.sort((x, y) => x.index - y.index);
}

/** 「1 件の録音の状態」のように、話題の名前だけで終わる題かどうか。「〜は」があれば結論とみなす。 */
export function isTopicOnly(claim) {
  const text = claim.replace(/[（(][^）)]*[）)]/g, '').replace(/[。．.\s]+$/, '').trim();
  if (/は/.test(text)) return false;
  if (/(?:図|表|一覧|まで|もの|こと|ところ|流れ|違い|決まり|大きさ|長さ|速さ)$/.test(text)) return true;
  return !/が/.test(text) && !/[ぁ-ん]$/.test(text);
}

/** SVG の中の箱と、その箱に文字が入っているか。 */
function boxes(svg) {
  const texts = [...svg.matchAll(/<text\b[^>]*>/gi)].map((m) => [num(m[0], 'x'), num(m[0], 'y')]);
  return [...svg.matchAll(/<rect\b[^>]*>/gi)].map(([tag]) => {
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) => num(tag, name));
    return {
      size: `${w}x${h}`,
      deep: /\bclass\s*=\s*["'][^"']*\bs-(?:(?:red|green|blue)-)?deep\b/i.test(tag),
      labelled: texts.some(([tx, ty]) => tx >= x && tx <= x + w && ty >= y && ty <= y + h),
    };
  });
}

/** 図の中の 1 枚目の SVG。横長と縦長は同じ内容なので、1 枚だけ見る。 */
const firstSvg = (html) => html.match(/<svg\b[\s\S]*?<\/svg>/i)?.[0] ?? '';

/** 矢印も線もなく、文字の入った同じ大きさの箱が並ぶだけの図。表を箱で描いたもの。 */
export function isBoxedTable(svg) {
  if (/<(?:line|polyline|path|circle|ellipse|polygon)\b/i.test(svg)) return false;
  const all = boxes(svg);
  const labelled = all.filter((b) => b.labelled).length;
  return labelled >= 4 && labelled >= all.length * 0.8 && new Set(all.map((b) => b.size)).size <= 2;
}

/** 1 つのセルに、変化の組（45.9→47.3）が 2 つ以上、または / で区切った数値が 3 つ以上ある。 */
const crowdedCell = (text) => (text.match(/\d[\d.,]*\s*%?\s*(?:→|->)\s*\d/g) ?? []).length >= 2 || /\d[\d.,]*%?(?:\s+\/\s+\d[\d.,]*%?){2,}/.test(text);

/**
 * 図の中の文字と、その文字が入っている一番小さい箱の色。表の中の印（c-red など）も同じ形で返す。
 * 同じ名前が、図によって違う色になっていないかを調べるのに使う。
 */
function colouredLabels(html) {
  const found = [];
  for (const svg of html.match(/<svg\b[\s\S]*?<\/svg>/gi) ?? []) {
    const rects = [...svg.matchAll(/<rect\b[^>]*>/gi)].map(([tag]) => {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) => num(tag, name));
      return { x, y, w, h, hue: hueOf(tag.match(/\bclass\s*=\s*["']([^"']*)["']/i)?.[1] ?? '') };
    });
    for (const [tag, inner] of [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)]) {
      const [tx, ty] = [num(tag, 'x'), num(tag, 'y')];
      const holder = rects.filter((r) => tx >= r.x && tx <= r.x + r.w && ty >= r.y && ty <= r.y + r.h).sort((p, q) => p.w * p.h - q.w * q.h)[0];
      if (holder?.hue) found.push({ label: plain(inner), hue: holder.hue });
    }
  }
  for (const m of html.matchAll(/<span\b[^>]*\bclass\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/span>/gi)) {
    if (/(?:^|\s)c-/.test(m[1])) found.push({ label: plain(m[2]), hue: hueOf(m[1]) });
  }
  // 数値だけの文字は、名前ではないので比べない。
  return found.filter((f) => f.hue && /[^\d\s.,%+-]/.test(f.label));
}

/** 色の意味が、1 つのレポートの中で 1 通りに決まっているか。 */
function checkColors(source, shown) {
  const ng = [];
  const warn = [];
  const declared = source.match(/<meta\s+name=["']report-colors["']\s+content=["']([^"']*)["']/i)?.[1] ?? '';
  const { meanings, errors } = parseColors(declared);
  for (const error of errors) ng.push(`colors の書き方: ${error}`);
  const all = shown.map((e) => e.html).join('\n');
  const missing = huesIn(all).filter((hue) => !meanings[hue]);
  if (missing.length) ng.push(`意味を宣言していない色がある（${missing.map((h) => HUE_NAMES[h]).join('、')}）。冒頭のコメントの colors に「${missing[0]}=意味」を書く`);
  const values = HUES.map((h) => meanings[h]).filter(Boolean);
  if (new Set(values).size < values.length) ng.push('違う色に同じ意味を宣言している。1 つの意味には 1 つの色を使う');

  const byLabel = new Map();
  for (const { label, hue } of shown.flatMap((e) => colouredLabels(e.html))) byLabel.set(label, (byLabel.get(label) ?? new Set()).add(hue));
  const mixed = [...byLabel].filter(([, hues]) => hues.size > 1);
  if (mixed.length) ng.push(`同じ名前に違う色が付いている（${mixed.slice(0, 3).map(([label, hues]) => `「${label}」が${[...hues].map((h) => HUE_NAMES[h]).join('と')}`).join('、')}）。レポート全体で同じ色にする`);

  // 機械学習の図の塗りは、赤が学習する部品、青が凍結した部品に決まっている。
  for (const [cls, hue, word] of [['m-train', 'red', '学習'], ['m-frozen', 'blue', '凍結']]) {
    if (new RegExp(`\\b${cls}\\b`).test(all) && meanings[hue] && !meanings[hue].includes(word)) ng.push(`機械学習の図では${HUE_NAMES[hue]}が「${word}する部品」を表すのに、colors では「${meanings[hue]}」になっている。ほかの図の色を変える`.replace('凍結する', '凍結した'));
  }

  const direct = shown.map((e) => ({ html: e.html.replace(AWS_SVG, '') })).filter((e) => /\b(?:fill|stroke)\s*[=:]\s*["']?\s*(?:#[0-9a-f]{3,8}|rgba?\(|hsla?\(|(?:red|green|blue|orange|yellow|purple|pink|teal|navy|gold)\b)/i.test(e.html) || /\bstyle\s*=\s*["'][^"']*\bcolor\s*:/i.test(e.html)).length;
  if (direct) warn.push(`色を直接書いた図か表が ${direct} 個ある。色は部品のクラス（s-red、s-green、s-blue など）で付ける。直接書いた色は、凡例と一貫性の検査の対象にならない`);
  return { ng, warn };
}

export function checkReport(source) {
  const ng = [];
  const warn = [];
  const css = [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  // 自動で付く凡例は、結論の一文と表の間に入るので、同じ長さの空白にして読む。
  const body = (source.split(/<body\b[^>]*>/i)[1] ?? '').split(/<\/body>/i)[0].replace(/<p class="color-key">[\s\S]*?<\/p>/g, (m) => ' '.repeat(m.length));
  // 文体の検査は、コード・コマンド・引用を除いた本文だけを見る（japanese-style.md の例外）。
  // 機械学習の図の中の炎と雪の記号は、絵文字の検査の対象から外す。
  const prose = strip(strip(body.replace(ARCH_SVG, (m) => m.replace(ARCH_ICONS, '')), 'script|style'), 'pre|code|blockquote').replace(/<[^>]+>/g, ' ');

  // ── 題 ──
  const title = (source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  if (!title) ng.push('<title> がない、または空。一覧に出す題になる');

  // ── ひな形の見本が残っている ──
  const samples = (source.match(/【見本】/g) ?? []).length;
  if (samples) ng.push(`ひな形の見本（【見本】）が ${samples} 箇所残っている。実際の内容に置き換えるか、その部品ごと消す`);

  // ── 自己完結: 外部から読み込むものは、公開先で表示されない ──
  if (/<script\b[^>]*\bsrc\s*=/i.test(source)) ng.push('外部スクリプト（<script src>）がある。スクリプトはページ内に書く');
  if (/<link\b[^>]*\brel\s*=\s*["']?stylesheet/i.test(source)) ng.push('外部スタイルシート（<link rel="stylesheet">）がある。CSS は <style> に書く');
  if (/<(iframe|embed|object)\b/i.test(body)) ng.push('<iframe> / <embed> / <object> がある。外部のページは埋め込まず、リンクにする');
  if (/@import\b/i.test(css) || /url\(\s*["']?(?:https?:)?\/\//i.test(css)) ng.push('CSS が外部の URL を読み込んでいる（@import または url(http…)）');
  const srcs = [...body.matchAll(/<(?:img|source|video|audio)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].trim());
  const remote = srcs.filter((s) => /^(?:https?:)?\/\//i.test(s));
  const relative = srcs.filter((s) => !/^(?:data:|blob:|#)/i.test(s) && !/^(?:https?:)?\/\//i.test(s));
  if (remote.length) ng.push(`外部の画像や動画を読み込んでいる（${remote[0].slice(0, 60)}）。data: URI で埋め込む`);
  if (relative.length) ng.push(`相対パスの画像がある（${relative[0].slice(0, 60)}）。公開されるのは HTML 1 枚だけなので、data: URI で埋め込む`);

  // ── 文体: 絵文字と em dash ──
  const emoji = [...new Set(prose.match(/\p{Emoji_Presentation}|[←-⯿〰〽㊗㊙]️/gu) ?? [])];
  if (emoji.length) ng.push(`本文に絵文字がある（${emoji.slice(0, 5).join(' ')}）。文字かタグで書く。炎と雪の記号は、機械学習の図（class="fig-arch" の SVG）の中だけで使える`);
  const dashes = (prose.match(/[—―]/g) ?? []).length;
  if (dashes) ng.push(`本文に em dash（—）が ${dashes} 箇所ある。読点か文の分割で書く`);

  // ── 判断ブロック ──
  const decides = [...body.matchAll(/<fieldset\b([^>]*\bclass\s*=\s*["'][^"']*\bdecide\b[^"']*["'][^>]*)>([\s\S]*?)<\/fieldset>/gi)];
  const ids = new Set();
  for (const [, attrs, inner] of decides) {
    const id = attrs.match(/\bdata-id\s*=\s*["']([^"']+)["']/i)?.[1];
    const name = id ?? '（data-id なし）';
    if (!id) ng.push('判断ブロックに data-id がない。返事の行頭に出る番号（D1 など）を付ける');
    else if (ids.has(id)) ng.push(`判断ブロックの data-id が重複している（${id}）`);
    if (id) ids.add(id);
    if (!/\bdata-title\s*=\s*["'][^"']+["']/i.test(attrs)) ng.push(`判断 ${name}: data-title がない。返事に出る短い題を付ける`);
    const radios = [...inner.matchAll(/<input\b[^>]*\btype\s*=\s*["']radio["'][^>]*>/gi)].map((m) => m[0]);
    if (radios.length < 2) ng.push(`判断 ${name}: 選択肢が ${radios.length} 個。2 個以上を並べる`);
    const recs = radios.filter((r) => /\bdata-rec\b/i.test(r));
    if (recs.length !== 1) ng.push(`判断 ${name}: 推奨（data-rec）が ${recs.length} 個。ちょうど 1 個にする`);
    else if (!/\bchecked\b/i.test(recs[0])) ng.push(`判断 ${name}: 推奨の選択肢に checked がない。推奨を選んだ状態で渡す`);
    if (radios.some((r) => !/\bdata-label\s*=\s*["'][^"']+["']/i.test(r))) ng.push(`判断 ${name}: data-label のない選択肢がある。返事に出る選択肢の名前を付ける`);
    if (!/<textarea\b/i.test(inner)) ng.push(`判断 ${name}: コメント欄（textarea）がない`);
  }
  const hasReply = /<textarea\b[^>]*\bid\s*=\s*["']reply-text["']/i.test(body);
  const hasScript = /<script\b[^>]*\bdata-html-report\s*=\s*["']reply["']/i.test(body);
  if (decides.length && !(hasReply && hasScript)) ng.push('判断ブロックがあるのに、返事欄（#reply-text）または返事のスクリプトがない。ひな形の末尾の部品を残す');
  if (!decides.length && hasReply) ng.push('判断ブロックがないのに返事欄がある。id="reply" のブロックを消す');

  // ── 確定 / 暫定 / 未検証 ──
  const triageMeta = source.match(/<meta\s+name=["']report-triage["']\s+content=["']([^"']*)["']/i)?.[1]?.trim().toLowerCase();
  const triage = body.match(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\btriage\b[^"']*["'][^>]*>[\s\S]*/i)?.[0] ?? '';
  if (triageMeta === undefined) {
    ng.push('<meta name="report-triage"> がない。html-report new-page で作った本文ファイルから組み立てる');
  } else if (triageMeta !== 'none') {
    const missing = ['確定', '暫定', '未検証'].filter((k) => !new RegExp(`<h4\\b[^>]*>\\s*${k}\\s*</h4>`).test(triage));
    if (missing.length) ng.push(`3 区分のうち「${missing.join('」「')}」がない。調査・原因分析・計測の報告でなければ、冒頭のコメントの triage: を none にする`);
  }

  // ── WARN: 図と表の結論 ──
  const shown = exhibits(body);
  const names = (list) => list.slice(0, 3).map((e) => `${e.kind}「${(e.claim || plain(e.html.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1] ?? e.html.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i)?.[1] ?? '')).slice(0, 24)}」`).join('、');
  const noClaim = shown.filter((e) => !e.claim);
  if (noClaim.length) warn.push(`結論の一文がない図か表が ${noClaim.length} 個ある（${names(noClaim)}）。図は figure の先頭、表は table-wrap の直前に <p class="claim"> を置く。一文で書けないなら、載せない`);
  const topicOnly = shown.filter((e) => e.claim && isTopicOnly(e.claim));
  if (topicOnly.length) warn.push(`題が話題の名前で終わっている図か表が ${topicOnly.length} 個ある（${names(topicOnly)}）。「何がどうだ」まで書く`);

  // ── NG: 色の意味の一貫性 ──
  const colors = checkColors(source, shown);
  ng.push(...colors.ng);
  warn.push(...colors.warn);

  // ── WARN: 表で足りる図、濃い面の使いすぎ（references/roles/exhibits.md「図」） ──
  const figures = shown.filter((e) => e.kind === '図');
  const boxed = figures.filter((e) => isBoxedTable(firstSvg(e.html)));
  if (boxed.length) warn.push(`同じ大きさの箱に文字を並べただけの図が ${boxed.length} 個ある（${names(boxed)}）。位置、長さ、矢印に意味がなければ、表にする`);
  const handDrawnAws = figures.filter((e) => (e.html.replace(AWS_SVG, '').match(/<svg\b[\s\S]*?<\/svg>/gi) ?? [])
    .some((svg) => /<(?:line|polyline|path)\b/i.test(svg) && new Set(plain(svg.replace(/<\/text>/gi, ' ')).match(AWS_NAMES)).size >= 3));
  if (handDrawnAws.length) warn.push(`AWS のサービスを手書きの箱で描いた図が ${handDrawnAws.length} 個ある（${names(handDrawnAws)}）。構成図なら、draw.io か Figma の AWS の図形で作り、html-report embed で埋め込む（references/aws-figures.md）`);
  const manyDeep = figures.filter((e) => boxes(firstSvg(e.html)).filter((b) => b.deep && b.labelled).length >= 2);
  if (manyDeep.length) warn.push(`濃い箱（s-red-deep など）が 2 個以上ある図が ${manyDeep.length} 個ある（${names(manyDeep)}）。濃くするのは、結論が指す 1 か所だけにする`);

  // ── WARN: 横長の図は、スマホの幅（本文の幅は約 346 px）で文字が読めない大きさまで縮む ──
  // 同じ figure に class="fig-tall" の縦長の図があれば、スマホではそちらが表示される（brief.css）。
  const small = [];
  for (const fig of body.matchAll(/<figure\b[\s\S]*?<\/figure>/gi)) {
    if (/class\s*=\s*["'][^"']*\bfig-tall\b/i.test(fig[0])) continue;
    for (const svg of fig[0].matchAll(/<svg\b[^>]*viewBox\s*=\s*["']\s*0\s+0\s+(\d+(?:\.\d+)?)\s+[\d.]+["'][^>]*>([\s\S]*?)<\/svg>/gi)) {
      const width = Number(svg[1]);
      const sizes = [...svg[2].matchAll(/font-size\s*=\s*["']([\d.]+)["']/gi)].map((m) => Number(m[1]));
      const smallest = Math.min(...sizes, 16) * (346 / width);
      if (width > 346 && smallest < 9) small.push(`viewBox 幅 ${width} の図は文字が約 ${smallest.toFixed(1)} px`);
    }
  }
  // ── NG: 横長と縦長の図の幅と文字の大きさ（report.css「図の大きさ」） ──
  // 図は枠より広ければ 1.3 倍まで拡大され、狭ければ縮む。横長の図は描画の幅が最大 860 px、
  // 縦長の図はスマホで約 310 px になるので、viewBox をその幅に合わせると文字が書いたとおりの大きさに近づく。
  const sizing = [];
  for (const fig of body.matchAll(/<figure\b[\s\S]*?<\/figure>/gi)) {
    for (const svg of fig[0].matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi)) {
      const kind = svg[1].match(/\bclass\s*=\s*["'][^"']*\b(fig-wide|fig-tall)\b/i)?.[1];
      const width = Number(svg[1].match(/\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/i)?.[1]);
      if (!kind || !width) continue;
      const [lo, hi, minFont] = kind === 'fig-wide' ? [820, 900, 12] : [320, 360, 11];
      if (width < lo || width > hi) sizing.push(`${kind} の viewBox の幅が ${width}。${lo}〜${hi} にする（横長は 860、縦長は 340 が目安）`);
      const sizes = [...svg[2].matchAll(/font-size\s*[=:]\s*["']?([\d.]+)/gi)].map((m) => Number(m[1]));
      const smallest = Math.min(...sizes);
      if (smallest < minFont) sizing.push(`${kind} に ${smallest} px の文字がある。${minFont} px 以上にする`);
    }
  }
  if (sizing.length) ng.push(`図の大きさの規則に合わない箇所が ${sizing.length} 個ある（${sizing[0]}）`);

  if (small.length) warn.push(`スマホの幅で文字が 9 px 未満になる図が ${small.length} 個ある（${small[0]}）。横長の図に class="fig-wide" を付け、同じ figure に縦長の図（class="fig-tall"、viewBox の幅は 340 前後）を並べる`);

  // ── WARN: 機械学習の図の凡例（references/roles/exhibits.md「機械学習の図」） ──
  // 炎と雪の記号は、凡例がないと初めての読み手に意味が伝わらない。凡例は <g class="fig-legend"> に置く。
  const noLegend = (body.match(ARCH_SVG) ?? []).filter((svg) => svg.match(ARCH_ICONS) && !/class\s*=\s*["'][^"']*\bfig-legend\b/i.test(svg)).length;
  if (noLegend) warn.push(`炎か雪の記号を使っているのに凡例のない図が ${noLegend} 個ある。図の中に <g class="fig-legend"> を置き、記号と塗りの意味を書く`);

  // ── WARN: 読みにくい表 ──
  let crowded = 0;
  for (const { kind, html } of shown) {
    if (kind !== '表') continue;
    const rows = [...(html.split(/<tbody\b[^>]*>/i)[1] ?? '').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map((r) => r[0]);
    crowded += rows.flatMap((r) => [...r.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]).filter((c) => crowdedCell(plain(c[1]))).length;
    if (rows.length >= 10) warn.push(`${rows.length} 行の表がある。結論に要る行だけを残し、「変わらない」などの行は表の下の一文にまとめる`);
  }
  if (crowded) warn.push(`数値の組が 2 つ以上入ったセルが ${crowded} 個ある。1 つのセルに 1 つの値にし、指標が違うものは表を分ける`);

  // ── WARN: 読み直す箇所 ──
  const effect = prose.match(/効く|効きま|効果があ|改善(?:する|しま|され|でき)|向上(?:する|しま|させ)|有利|強い/g) ?? [];
  if (effect.length) warn.push(`効果の表現が ${effect.length} 箇所ある（${[...new Set(effect)].slice(0, 4).join('、')}）。同じ文に「どの指標が・どの方向に・どれだけ・どの条件で」があるか読み直す`);
  const contrast = prose.match(/ではなく|じゃなく|ではなくて/g) ?? [];
  if (contrast.length) warn.push(`否定対比（〜ではなく〜）が ${contrast.length} 箇所ある。肯定文で直接書く`);
  const preface = prose.match(/重要なのは|大事なのは|ポイントは|注目すべきは/g) ?? [];
  if (preface.length) warn.push(`前置き（${[...new Set(preface)].join('、')}）が ${preface.length} 箇所ある。前置きを取って内容から書く`);
  const absolute = prose.match(/間違いなく|明らかに|どこにも(?:ない|残っていない|ありません)/g) ?? [];
  if (absolute.length) warn.push(`断定の語（${[...new Set(absolute)].join('、')}）が ${absolute.length} 箇所ある。代替仮説を除外した証拠、または列挙の方法と範囲が同じ段落にあるか読み直す`);

  return { ng, warn };
}
