// 開こうとした場所（# の後ろを含む）を next に付けて、ログインへ送る。
// 403 のページは元の URL で表示されるので、location がそのまま「戻る先」になる。
(() => {
  'use strict';
  const next = location.pathname + location.search + location.hash;
  const target = `/auth/login?next=${encodeURIComponent(next)}`;
  document.getElementById('login').href = target;

  // ログインした直後にもう一度ここへ来た場合は、自動では送らない。送り続けると、開けない理由が分からないままになる。
  const KEY = 'html-report:login-attempt';
  let recent = false;
  try {
    recent = Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 60_000;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { /* sessionStorage が使えなくても、手動のリンクは動く */ }

  if (recent) {
    document.getElementById('message').textContent = 'ログインのあとも、このページを開けませんでした。時間をおいてから、下のボタンでもう一度ログインしてください。';
  } else {
    location.replace(target);
  }
})();
