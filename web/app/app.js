// 一覧と閲覧の画面。
//
// 読むもの:
//   /data/list.json  公開コマンド（html-report publish）が書く、ページの一覧
//   /api/state       既読とピン（functions/api）。端末をまたいで同じ内容になる
//   /api/inbox       インボックス。サイトから送った判断の返事と依頼。Mac の html-report inbox が取り込む
//
// URL の # の後ろで画面を切り替える。
//   #/                    一覧
//   #/<案件>/<ページ名>   閲覧。/pages/<案件>/<ページ名>.html を枠（iframe）の中で開く
//
// ページは「sandbox」付きの CSP で配信されるので（infra/cdn.tf）、ページ内のスクリプトは
// この画面と別のオリジンとして扱われ、Cookie、API、外部への通信に触れない。
// 外部リンクを開く、クリップボードへ書く、判断の返事を送る、の 3 つだけは、ページからの依頼（postMessage）を
// この画面が受け取り、利用者がボタンを押したときに実行する。
(() => {
  'use strict';

  const ROUTE = /^#\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,120})$/;
  const LOCAL_KEY = 'html-report:state';
  const LOGIN_KEY = 'html-report:login-attempt';
  const $ = (id) => document.getElementById(id);

  const model = {
    pages: [],
    read: {},          // { "<ページのパス>": "<既読にした時刻>" }
    pins: new Set(),   // 案件の名前
    synced: false,     // API に保存できているか。false の間は、この端末の localStorage にだけ保存する
    unreadOnly: false,
    current: null,     // 閲覧中のページのパス
    inbox: [],         // 取り込み待ちの返事と依頼
  };

  // ── 通信 ──

  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * 戻る先を base64url にして渡す。CloudFront が Lambda への要求に署名するとき、
   * クエリに % で符号化した文字があると署名が合わなくなる場合があるので、英数字と - _ だけにする。
   */
  function encodeNext(next) {
    try {
      return btoa(next).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch {
      return '';
    }
  }

  /**
   * ログインへ送る。直前（60 秒以内）にも送っていた場合は送らない。
   * ログインし直しても 403 が続く状態で送り続けると、どのページも読めなくなる。
   * public/login-required.js と同じキーを使い、どちらが送った場合も数える。
   */
  function login() {
    let recent = false;
    try {
      recent = Date.now() - Number(sessionStorage.getItem(LOGIN_KEY) || 0) < 60_000;
      sessionStorage.setItem(LOGIN_KEY, String(Date.now()));
    } catch { /* sessionStorage が使えなければ、毎回送る */ }
    if (recent) {
      showStatus('ログインし直しても開けませんでした。時間をおいてから、ページを開き直してください。');
      return;
    }
    location.assign(`/auth/login?next=${encodeNext(location.pathname + location.hash)}`);
  }

  /** 読み込みの 403 は Cookie の期限切れ。ログインへ送り、以後の処理を止める。 */
  async function request(url, options = {}, { loginOn403 = true } = {}) {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...options });
    if (response.status === 403 && loginOn403) {
      login();
      throw new Error('ログインが必要');
    }
    return response;
  }

  async function post(path, body) {
    const text = JSON.stringify(body);
    // CloudFront が Lambda の Function URL へ渡す要求に署名するとき、本文のハッシュを利用者側で付ける必要がある。
    // https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html
    // 保存の 403 ではログインへ送らない。保存だけが拒まれる状態（署名の不一致など）で送ると、
    // ページを開くたびにログインへ移動してしまう。Cookie の期限切れは、次の読み込みの 403 で分かる。
    const response = await request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-amz-content-sha256': await sha256Hex(text) },
      body: text,
    }, { loginOn403: false });
    if (!response.ok) throw new Error(`${path} が ${response.status} を返した`);
    return response;
  }

  // ── 状態の保存 ──

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ read: model.read, pins: [...model.pins] }));
    } catch { /* 保存できない環境では、開いている間だけ覚える */ }
  }

  function loadLocal() {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
      model.read = saved.read && typeof saved.read === 'object' ? saved.read : {};
      model.pins = new Set(Array.isArray(saved.pins) ? saved.pins : []);
    } catch { /* 初期状態のまま */ }
  }

  /** 先に画面を変え、あとから保存する。保存に失敗したら、この端末にだけ残して知らせる。 */
  async function persist(path, body) {
    saveLocal();
    if (!model.synced) return;
    try {
      await post(path, body);
    } catch (error) {
      if (error.message !== 'ログインが必要') showStatus('保存できませんでした。既読とピンは、この端末にだけ残しています。');
    }
  }

  /** 未読かどうか。既読にしたあとで公開し直されたページは、内容が変わっているので未読に戻す。 */
  function isUnread(page) {
    const at = model.read[page.path];
    return !at || (Boolean(page.publishedAt) && at < page.publishedAt);
  }

  function setRead(path, read) {
    if (read) model.read[path] = new Date().toISOString();
    else delete model.read[path];
    renderList();
    return persist('/api/read', { path, read });
  }

  function setPin(project, pinned) {
    if (pinned) model.pins.add(project);
    else model.pins.delete(project);
    renderList();
    return persist('/api/pin', { project, pinned });
  }

  // ── 一覧 ──

  function showStatus(text) {
    $('status').textContent = text;
    $('status').hidden = !text;
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** ピン留めした案件を先に（名前順）、残りは最新のページが新しい順に並べる。 */
  function groupByProject() {
    const groups = new Map();
    for (const page of model.pages) {
      if (!groups.has(page.project)) groups.set(page.project, []);
      groups.get(page.project).push(page);
    }
    for (const pages of groups.values()) pages.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
    return [...groups.entries()].sort(([nameA, a], [nameB, b]) => {
      const pinned = model.pins.has(nameB) - model.pins.has(nameA);
      if (pinned) return pinned;
      if (model.pins.has(nameA)) return nameA.localeCompare(nameB);
      return a[0].publishedAt < b[0].publishedAt ? 1 : -1;
    });
  }

  function renderList() {
    const root = $('projects');
    root.replaceChildren();
    if (!model.pages.length) {
      root.append(el('p', 'empty', 'まだ公開されたページがありません。'));
      return;
    }
    let shown = 0;
    for (const [project, pages] of groupByProject()) {
      const unread = pages.filter(isUnread);
      const visible = model.unreadOnly ? unread : pages;
      if (!visible.length) continue;
      shown += visible.length;

      const section = el('section', 'project');
      const head = el('div', 'project-head');
      head.append(el('h2', '', project));
      if (unread.length) {
        const count = el('span', 'count', String(unread.length));
        count.setAttribute('aria-label', `未読 ${unread.length} 件`);
        head.append(count);
      }
      const pinned = model.pins.has(project);
      const pin = el('button', 'pin', pinned ? 'ピン留め中' : 'ピン留め');
      pin.type = 'button';
      pin.setAttribute('aria-pressed', String(pinned));
      pin.addEventListener('click', () => setPin(project, !pinned));
      head.append(pin);
      section.append(head);

      const list = el('ul', 'pages');
      for (const page of visible) {
        const isRead = !isUnread(page);
        const link = el('a', `page ${isRead ? 'read' : 'unread'}`);
        link.href = `#/${page.project}/${page.slugWithDate}`;
        const dot = el('span', 'dot');
        dot.setAttribute('aria-hidden', 'true');
        const body = el('span');
        body.append(el('span', 'page-title', page.title || page.slugWithDate), el('br'));
        body.append(el('span', 'page-meta', `${page.date}　${page.agent || ''}${isRead ? '' : '　未読'}`));
        link.append(dot, body);
        const item = el('li');
        item.append(link);
        list.append(item);
      }
      section.append(list);
      root.append(section);
    }
    if (!shown) root.append(el('p', 'empty', '未読のページはありません。'));
  }

  // ── インボックス ──

  /** 取り込み待ちの返事と依頼を読み直す。読めなくても、一覧と閲覧はそのまま使える。 */
  async function loadInbox() {
    try {
      const response = await request('/api/inbox', {}, { loginOn403: false });
      if (!response.ok) throw new Error(`/api/inbox が ${response.status} を返した`);
      const { items } = await response.json();
      model.inbox = (Array.isArray(items) ? items : []).filter((item) => item.status === 'open');
    } catch {
      model.inbox = [];
    }
    renderInbox();
  }

  function renderInbox() {
    const count = $('inbox-count');
    count.textContent = String(model.inbox.length);
    count.hidden = !model.inbox.length;
    count.setAttribute('aria-label', `取り込み待ち ${model.inbox.length} 件`);

    // 宛先の選択肢は、公開済みのページがある案件。選んでいた値は保つ。
    const select = $('request-project');
    const chosen = select.value;
    const projects = [...new Set(model.pages.map((page) => page.project))].sort();
    select.replaceChildren(new Option('指定なし', ''), ...projects.map((name) => new Option(name, name)));
    if (projects.includes(chosen)) select.value = chosen;

    const list = $('inbox-items');
    list.replaceChildren();
    if (!model.inbox.length) {
      const empty = el('li', 'inbox-item');
      empty.append(el('p', 'inbox-text', '取り込み待ちの返事と依頼はありません。'));
      list.append(empty);
      return;
    }
    for (const item of model.inbox) {
      const row = el('li', 'inbox-item');
      const head = el('div', 'inbox-item-head');
      const time = new Date(item.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      if (item.page) {
        const page = model.pages.find((p) => p.path === item.page);
        const link = el('a', '', page?.title || item.page);
        const match = item.page.match(/^pages\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,120})\.html$/);
        if (match) link.href = `#/${match[1]}/${match[2]}`;
        head.append(el('span', '', '返事'), link);
      } else {
        head.append(el('span', '', `依頼　宛先: ${item.project || '指定なし'}`));
      }
      head.append(el('span', '', time));
      const cancel = el('button', 'quiet-button', '取り消す');
      cancel.type = 'button';
      cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        try {
          await post('/api/inbox/done', { id: item.id });
        } catch {
          showStatus('取り消せませんでした。時間をおいて、もう一度試してください。');
        }
        await loadInbox();
      });
      head.append(cancel);
      row.append(head, el('p', 'inbox-text', item.text));
      list.append(row);
    }
  }

  $('request-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('request-text').value.trim();
    if (!text) return;
    const project = $('request-project').value;
    $('request-send').disabled = true;
    $('request-status').textContent = '';
    try {
      await post('/api/inbox', project ? { text, project } : { text });
      $('request-text').value = '';
      $('request-status').textContent = '依頼を送りました。Mac のセッションで「インボックスを見て」と頼むと取り込まれます。';
      await loadInbox();
    } catch {
      $('request-status').textContent = '送れませんでした。時間をおいて、もう一度試してください。';
    }
    $('request-send').disabled = false;
  });

  // ── 閲覧 ──

  // 帯に出している文面。「コピー」と「送る」は、表示の文字列ではなくこの値を使う。
  let noticeText = '';

  function hideNotice() {
    $('notice').hidden = true;
    $('notice-open').hidden = true;
    $('notice-copy').hidden = true;
    $('notice-send').hidden = true;
    noticeText = '';
  }

  /**
   * 枠（iframe）を作り直して差し替える。読み込み済みの枠の src を書き換えると、ブラウザの履歴に 1 件足され、
   * 「戻る」を押しても URL が変わらず枠の中だけが前のページに戻る。新しい枠の最初の読み込みは履歴に足されない。
   * 作り直すことで、前のページのスクリプトも止まる。
   */
  function mountFrame(src) {
    const frame = document.createElement('iframe');
    frame.id = 'frame';
    frame.title = '報告の本文';
    if (src) frame.src = src;
    $('frame').replaceWith(frame);
  }

  async function openPage(project, name) {
    const path = `pages/${project}/${name}.html`;
    const page = model.pages.find((p) => p.path === path);
    model.current = path;
    hideNotice();
    mountFrame(null);
    $('viewer-title').textContent = page?.title || name;
    document.title = `${page?.title || name} | HTML 報告`;
    $('list-view').hidden = true;
    $('viewer').hidden = false;
    // 枠の中でログインの画面は開けないので、先にこの画面から開けるかを確かめる（403 なら request がログインへ送る）。
    const head = await request(`/${path}`, { method: 'HEAD' });
    if (model.current !== path) return;
    if (!head.ok) {
      $('viewer-title').textContent = 'ページが見つかりません';
      mountFrame(null);
      return;
    }
    mountFrame(`/${path}`);
    if (isUnread(page ?? { path })) setRead(path, true);
  }

  function showList() {
    model.current = null;
    hideNotice();
    mountFrame(null);
    document.title = 'HTML 報告';
    $('viewer').hidden = true;
    $('list-view').hidden = false;
    renderList();
    // 一覧に戻るたびに読み直す。Mac が取り込んだ返事と依頼が、取り込み待ちから消える。
    loadInbox();
  }

  function route() {
    const match = location.hash.match(ROUTE);
    if (match) {
      openPage(match[1], match[2]).catch((error) => {
        if (error.message !== 'ログインが必要') $('viewer-title').textContent = 'ページを開けませんでした';
      });
    }
    else showList();
  }

  // ── ページからの依頼 ──

  // sandbox 付きのページは origin が "null" になるので、送り主は「閲覧中の枠かどうか」で確かめる。
  window.addEventListener('message', (event) => {
    if (event.source !== $('frame').contentWindow) return;
    const data = event.data;
    if (!data || data.source !== 'html-report') return;

    if (data.type === 'open' && typeof data.url === 'string') {
      let url;
      try { url = new URL(data.url, location.origin); } catch { return; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
      // このサイトの中のページへのリンクは、閲覧の切り替えとして扱う。
      const internal = url.origin === location.origin && url.pathname.match(/^\/pages\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,120})\.html$/);
      if (internal) {
        location.hash = `#/${internal[1]}/${internal[2]}`;
        return;
      }
      $('notice-text').textContent = `外部のページを開きます: ${url.href}`;
      $('notice-open').href = url.href;
      $('notice-open').hidden = false;
      $('notice-copy').hidden = true;
      $('notice').hidden = false;
    }

    if (data.type === 'copy' && typeof data.text === 'string' && data.text.length <= 20000) {
      noticeText = data.text;
      $('notice-text').textContent = data.text;
      $('notice-copy').hidden = false;
      $('notice-copy').textContent = 'コピー';
      $('notice-open').hidden = true;
      $('notice-send').hidden = true;
      $('notice').hidden = false;
    }

    // 判断の返事を送る。文面の全文を帯に出し、利用者が「送る」を押したときにだけ保存する。
    // 送れなかった場合に備えて「コピー」も並べる。
    if (data.type === 'send' && typeof data.text === 'string' && data.text.trim() && data.text.length <= 4000) {
      noticeText = data.text;
      $('notice-text').textContent = data.text;
      $('notice-send').hidden = false;
      $('notice-send').disabled = false;
      $('notice-send').textContent = '送る';
      $('notice-copy').hidden = false;
      $('notice-copy').textContent = 'コピー';
      $('notice-open').hidden = true;
      $('notice').hidden = false;
    }
  });

  $('notice-copy').addEventListener('click', () => {
    navigator.clipboard.writeText(noticeText).then(
      () => { $('notice-copy').textContent = 'コピーしました'; },
      () => { $('notice-copy').textContent = 'コピーできませんでした'; },
    );
  });
  $('notice-send').addEventListener('click', async () => {
    const page = model.current;
    const frame = $('frame');
    if (!page || !noticeText) return;
    $('notice-send').disabled = true;
    try {
      await post('/api/inbox', { text: noticeText, page });
      $('notice-send').hidden = true;
      $('notice-copy').hidden = true;
      $('notice-text').textContent = '返事を送りました。';
      // ページ側の表示を「送りました」に変える。ページを切り替えていたら知らせない。
      if (model.current === page) frame.contentWindow?.postMessage({ source: 'html-report', type: 'sent' }, '*');
      loadInbox();
    } catch {
      $('notice-send').disabled = false;
      $('notice-send').textContent = '送れませんでした。もう一度送る';
    }
  });
  $('notice-open').addEventListener('click', hideNotice);
  $('notice-close').addEventListener('click', hideNotice);
  $('viewer-unread').addEventListener('click', () => {
    if (model.current) setRead(model.current, false);
    location.hash = '#/';
  });
  $('unread-only').addEventListener('change', (event) => {
    model.unreadOnly = event.target.checked;
    renderList();
  });
  window.addEventListener('hashchange', route);

  // ── 起動 ──

  async function start() {
    const listResponse = await request('/data/list.json');
    const list = listResponse.ok ? await listResponse.json() : [];
    // 一覧のパス（pages/<案件>/<日付>-<名前>.html）から、URL に使う部分を取り出しておく。
    model.pages = (Array.isArray(list) ? list : [])
      .map((page) => ({ ...page, slugWithDate: String(page.path ?? '').split('/').pop().replace(/\.html$/, '') }))
      .filter((page) => /^pages\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.html$/.test(page.path ?? ''));
    try {
      const response = await request('/api/state');
      if (!response.ok) throw new Error(`/api/state が ${response.status} を返した`);
      const state = await response.json();
      model.read = state.read ?? {};
      model.pins = new Set(state.pins ?? []);
      model.synced = true;
      saveLocal();
    } catch (error) {
      if (error.message === 'ログインが必要') return;
      loadLocal();
      showStatus('既読とピンを読み込めませんでした。この端末に保存した内容を表示しています。');
    }
    route();
  }

  start().catch((error) => {
    if (error.message !== 'ログインが必要') showStatus('一覧を読み込めませんでした。時間をおいて開き直してください。');
  });
})();
