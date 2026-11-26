// 共有サイトでは、ページは一覧の画面の枠（iframe）の中で、sandbox 付きの CSP で開かれる。
// その中からは新しいタブを開けないので、外部リンクは一覧の画面に開いてもらう（web/app/app.js が受け取る）。
// ファイルとして直接開いたときは枠の中ではないので、リンクは通常どおり動く。
(function () {
  var framed = window.parent !== window;
  if (!framed) return;
  document.addEventListener('click', function (event) {
    var link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || !/^https?:$/.test(link.protocol)) return;
    // ページ内の移動（#s1 など）はそのまま動かす。
    if (link.hash && link.href.split('#')[0] === location.href.split('#')[0]) return;
    event.preventDefault();
    window.parent.postMessage({ source: 'html-report', type: 'open', url: link.href }, '*');
  });
})();

// 判断ブロック（fieldset.decide）の選択とコメントから、チャットに貼る返事を作る。
// 推奨から変えた項目と、コメントを書いた項目だけを 1 行ずつ出す。何も変えていなければ「すべて推奨のとおり」と出す。
// 入力の途中経過は、このページ専用のキーで localStorage に残す。保存できない環境でも表示は変わらない。
(function () {
  var blocks = Array.prototype.slice.call(document.querySelectorAll('fieldset.decide'));
  var box = document.getElementById('reply');
  var out = document.getElementById('reply-text');
  var btn = document.getElementById('reply-copy');
  var status = document.getElementById('reply-status');
  if (!blocks.length || !out || !btn) {
    if (box) box.hidden = true;
    return;
  }
  var KEY = 'html-report:' + location.pathname;

  function load() {
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      blocks.forEach(function (b) {
        var s = saved[b.dataset.id];
        if (!s) return;
        var radios = b.querySelectorAll('input[type="radio"]');
        if (typeof s.choice === 'number' && radios[s.choice]) radios[s.choice].checked = true;
        var ta = b.querySelector('textarea');
        if (ta && typeof s.comment === 'string') ta.value = s.comment;
      });
    } catch (e) { /* 保存がない、または読めない場合は初期状態のまま */ }
  }

  function save() {
    try {
      var data = {};
      blocks.forEach(function (b) {
        var radios = Array.prototype.slice.call(b.querySelectorAll('input[type="radio"]'));
        var ta = b.querySelector('textarea');
        data[b.dataset.id] = {
          choice: radios.findIndex(function (r) { return r.checked; }),
          comment: ta ? ta.value : ''
        };
      });
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) { /* 保存できない環境では何もしない */ }
  }

  function build() {
    var lines = [];
    blocks.forEach(function (b) {
      var checked = b.querySelector('input[type="radio"]:checked');
      var ta = b.querySelector('textarea');
      var changed = !!checked && !checked.hasAttribute('data-rec');
      var comment = ta ? ta.value.replace(/\s+/g, ' ').trim() : '';
      if (!changed && !comment) return;
      var line = b.dataset.id + ' ' + b.dataset.title + ': ' + (checked ? checked.dataset.label : '未選択');
      if (!changed) line += '（推奨のまま）';
      if (comment) line += ' / コメント: ' + comment;
      lines.push(line);
    });
    var ids = blocks.map(function (b) { return b.dataset.id; }).join('、');
    return lines.length
      ? lines.join('\n') + '\nほかの項目は推奨のとおりで進めてください。'
      : ids + ' は、すべて推奨のとおりで進めてください。';
  }

  function refresh() {
    out.value = build();
    if (status) status.textContent = '';
    save();
  }

  blocks.forEach(function (b) {
    b.addEventListener('change', refresh);
    b.addEventListener('input', refresh);
  });

  // 閲覧画面の枠の中で開かれているときは、「返事を送る」を足す。押すと閲覧画面に送信を頼み、
  // 閲覧画面が文面を帯に表示して、利用者が「送る」を押したときに保存する（web/app/app.js）。
  // このページ自身は API を呼べない（CSP の sandbox と connect-src 'none'）。
  if (window.parent !== window) {
    var send = document.createElement('button');
    send.type = 'button';
    send.id = 'reply-send';
    send.textContent = '返事を送る';
    btn.parentNode.insertBefore(send, btn);
    send.addEventListener('click', function () {
      window.parent.postMessage({ source: 'html-report', type: 'send', text: out.value }, '*');
      if (status) status.textContent = '画面の下に出た「送る」を押してください。';
    });
    window.addEventListener('message', function (event) {
      if (event.source !== window.parent || !event.data || event.data.source !== 'html-report') return;
      if (event.data.type === 'sent' && status) status.textContent = '送りました。エージェントが取り込むまで、このままで構いません。';
    });
  }

  btn.addEventListener('click', function () {
    function fallback() {
      // 枠の中ではクリップボードに書けないことがあるので、一覧の画面にコピーを頼む。
      if (window.parent !== window) {
        window.parent.postMessage({ source: 'html-report', type: 'copy', text: out.value }, '*');
        if (status) status.textContent = '画面の下に出た「コピー」を押してください。';
        return;
      }
      out.focus();
      out.select();
      if (status) status.textContent = '自動でコピーできませんでした。選択した文面をコピーしてください。';
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(out.value).then(function () {
        if (status) status.textContent = 'コピーしました。チャットに貼り付けてください。';
      }, fallback);
    } else {
      fallback();
    }
  });

  load();
  out.value = build();
})();
