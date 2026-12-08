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
// 利用者は文面の欄（#reply-text）を直接書き換えられる。書き換えた後は、判断ブロックを変えても文面を上書きしない。
// 「文面を作り直す」を押すと、手で直した部分を捨てて、判断ブロックから作った文面に戻す。
// 入力の途中経過（手で直した文面を含む）は、このページ専用のキーで localStorage に残す。保存できない環境でも表示は変わらない。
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
  // 閲覧画面（web/app/app.js）が受け取る返事の上限に合わせる。
  var MAX = 4000;
  // 手で直した文面を保存するキー。判断の id（D1 など）と重ならない名前にする。
  var EDITED = '_reply';
  var edited = false;
  // 古いひな形の readonly が残っていても書き換えられるようにする。
  out.readOnly = false;
  if (!out.maxLength || out.maxLength < 0 || out.maxLength > MAX) out.maxLength = MAX;

  // 各判断ブロックの選択肢の末尾に「その他」を足す。HTML には書かない。
  // 書き手が自分で data-other の選択肢を置いたブロックには足さない。
  // 「その他」を選ぶとコメント欄に移り、返事にはコメントを中身として出す。
  var OTHER = 'その他';
  blocks.forEach(function (b) {
    var opts = b.querySelector('.opts');
    var first = b.querySelector('input[type="radio"]');
    if (!opts || !first || b.querySelector('input[type="radio"][data-other]')) return;
    var name = first.name || (b.dataset.id || '').toLowerCase();
    var id = name + '-other';
    var label = document.createElement('label');
    label.className = 'opt opt-other';
    label.htmlFor = id;
    var input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.id = id;
    input.setAttribute('data-other', '');
    input.setAttribute('data-label', OTHER);
    var body = document.createElement('span');
    body.className = 'opt-body';
    var title = document.createElement('span');
    title.className = 'opt-title';
    title.textContent = OTHER;
    var why = document.createElement('span');
    why.className = 'opt-why';
    why.textContent = '上のどれでもないときに選び、どうしたいかをコメント欄に書く。';
    body.appendChild(title);
    body.appendChild(why);
    label.appendChild(input);
    label.appendChild(body);
    opts.appendChild(label);
  });

  function isOther(radio) {
    return !!radio && radio.hasAttribute('data-other');
  }

  var reset = document.createElement('button');
  reset.type = 'button';
  reset.id = 'reply-reset';
  reset.className = 'sub';
  reset.textContent = '文面を作り直す';
  reset.hidden = true;
  btn.parentNode.insertBefore(reset, btn.nextSibling);

  function setStatus(text) {
    if (status) status.textContent = text;
  }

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
      var r = saved[EDITED];
      if (r && typeof r.text === 'string') {
        out.value = r.text;
        edited = true;
      }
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
      if (edited) data[EDITED] = { text: out.value };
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
      if (isOther(checked)) line += comment ? '（' + comment + '）' : '（内容は未記入）';
      else if (comment) line += ' / コメント: ' + comment;
      lines.push(line);
    });
    var ids = blocks.map(function (b) { return b.dataset.id; }).join('、');
    return lines.length
      ? lines.join('\n') + '\nほかの項目は推奨のとおりで進めてください。'
      : ids + ' は、すべて推奨のとおりで進めてください。';
  }

  function refresh() {
    if (edited) {
      setStatus('判断を変えました。手で直した文面はそのままです。判断どおりの文面にするには「文面を作り直す」を押してください。');
    } else {
      out.value = build();
      setStatus('');
    }
    save();
  }

  function hint(b) {
    var ta = b.querySelector('textarea');
    if (!ta) return;
    var other = isOther(b.querySelector('input[type="radio"]:checked'));
    if (other) ta.placeholder = 'どうしたいかを書いてください';
    else if (ta.placeholder === 'どうしたいかを書いてください') ta.placeholder = '';
    return other ? ta : null;
  }

  blocks.forEach(function (b) {
    b.addEventListener('change', function (event) {
      var ta = hint(b);
      if (ta && isOther(event.target) && !ta.value.trim()) ta.focus();
      refresh();
    });
    b.addEventListener('input', refresh);
  });

  out.addEventListener('input', function () {
    edited = true;
    reset.hidden = false;
    setStatus('');
    save();
  });

  reset.addEventListener('click', function () {
    edited = false;
    reset.hidden = true;
    out.value = build();
    setStatus('判断ブロックから文面を作り直しました。');
    save();
  });

  function empty() {
    if (out.value.trim()) return false;
    setStatus('文面が空です。書くか、「文面を作り直す」を押してください。');
    return true;
  }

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
      if (empty()) return;
      window.parent.postMessage({ source: 'html-report', type: 'send', text: out.value }, '*');
      if (status) status.textContent = '画面の下に出た「送る」を押してください。';
    });
    window.addEventListener('message', function (event) {
      if (event.source !== window.parent || !event.data || event.data.source !== 'html-report') return;
      if (event.data.type === 'sent' && status) status.textContent = '送りました。エージェントが取り込むまで、このままで構いません。';
    });
  }

  btn.addEventListener('click', function () {
    if (empty()) return;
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
  blocks.forEach(hint);
  if (!edited) out.value = build();
  reset.hidden = !edited;
})();
