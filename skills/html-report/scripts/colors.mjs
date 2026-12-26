// 図と表の色。赤・緑・青の 3 色を分類に使い、色の意味はレポートごとに 1 回だけ宣言する。
// 宣言は本文ファイルの冒頭のコメントに書く:  colors: red=止める, green=進める, blue=確認待ち
// 凡例は宣言から自動で付くので、図ごとに意味が変わることがない。検査は check-report.mjs の checkColors。

export const HUES = ['red', 'green', 'blue'];
export const HUE_NAMES = { red: '赤', green: '緑', blue: '青' };

/** 図の部品（s-、l-）と表の印（c-）のクラス。s-deep は前の版の名前で、青の濃い面と同じ。 */
const HUE_CLASS = /(?:^|\s)(?:[slc]-(red|green|blue)(?:-deep)?|s-(deep))(?=\s|$)/;

export function hueOf(className) {
  const m = className.match(HUE_CLASS);
  return m ? (m[1] ?? 'blue') : null;
}

/** HTML の中で使われている色を、赤・緑・青の順で返す。 */
export function huesIn(html) {
  const used = new Set([...html.matchAll(/\bclass\s*=\s*["']([^"']*)["']/gi)].map((m) => hueOf(m[1])));
  return HUES.filter((hue) => used.has(hue));
}

/** 「red=止める, green=進める」を読む。読めない部分は errors に入れる。 */
export function parseColors(text = '') {
  const meanings = {};
  const errors = [];
  for (const part of text.split(/[,、]/).map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\w+)\s*=\s*(.+)$/);
    if (!m || !HUES.includes(m[1])) errors.push(`「${part}」が読めない。使える色は ${HUES.join('、')} で、「red=意味」の形で書く`);
    else if (meanings[m[1]]) errors.push(`${m[1]} が 2 回宣言されている`);
    else meanings[m[1]] = m[2].trim();
  }
  return { meanings, errors };
}

/** 図か表の上に置く凡例。宣言のない色は出さない（検査が NG にする）。 */
export function colorKey(html, meanings) {
  const used = huesIn(html).filter((hue) => meanings[hue]);
  if (!used.length) return '';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<p class="color-key">${used.map((hue) => `<span class="key-${hue}">${esc(meanings[hue])}</span>`).join('')}</p>`;
}
