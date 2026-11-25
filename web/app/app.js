// 一覧と閲覧の画面。
//
// 読むもの:
//   /data/list.json  公開コマンド（html-report publish）が書く、ページの一覧
//   /api/state       既読とピン（functions/api）。端末をまたいで同じ内容になる
//
// URL の # の後ろで画面を切り替える。
//   #/                    一覧
//   #/<案件>/<ページ名>   閲覧。/pages/<案件>/<ページ名>.html を枠（iframe）の中で開く
//
// ページは「sandbox」付きの CSP で配信されるので（infra/cdn.tf）、ページ内のスクリプトは
// この画面と別のオリジンとして扱われ、Cookie、API、外部への通信に触れない。
// 外部リンクを開く、クリップボードへ書く、の 2 つだけは、ページからの依頼（postMessage）を
// この画面が受け取り、利用者がボタンを押したときに実行する。
(() => {
  'use strict';

  const ROUTE = /^#\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,120})$/;
  const LOCAL_KEY = 'html-report:state';
  const $ = (id) => document.getElementById(id);

  const model = {
    pages: [],
    read: {},          // { "<ページのパス>": "<既読にした時刻>" }
    pins: new Set(),   // 案件の名前
    synced: false,     // API に保存できているか。false の間は、この端末の localStorage にだけ保存する
    unreadOnly: false,
    current: null,     // 閲覧中のページのパス
  };

  // ── 通信 ──

  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function login() {
    location.assign(`/auth/login?next=${encodeURIComponent(location.pathname + location.hash)}`);
  }

  /** 403 は Cookie の期限切れ。ログインへ送り、以後の処理を止める。 */
  async function request(url, options = {}) {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...options });
    if (response.status === 403) {
      login();
      throw new Error('ログインが必要');
    }
    return response;
  }

  async function post(path, body) {
    const text = JSON.stringify(body);
    // CloudFront が Lambda の Function URL へ渡す要求に署名するとき、本文のハッシュを利用者側で付ける必要がある。
    // https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html
    const response = await request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-amz-content-sha256': await sha256Hex(text) },
      body: text,
    });
    if (!response.ok) throw new Error(`${path} が ${response.status} を返した`);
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
      const unread = pages.filter((page) => !model.read[page.path]);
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
        const isRead = Boolean(model.read[page.path]);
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

  // ── 閲覧 ──

  function hideNotice() {
    $('notice').hidden = true;
    $('notice-open').hidden = true;
    $('notice-copy').hidden = true;
  }

  async function openPage(project, name) {
    const path = `pages/${project}/${name}.html`;
    const page = model.pages.find((p) => p.path === path);
    model.current = path;
    hideNotice();
    $('viewer-title').textContent = page?.title || name;
    document.title = `${page?.title || name} | HTML 報告`;
    $('list-view').hidden = true;
    $('viewer').hidden = false;
    // 枠の中でログインの画面は開けないので、先にこの画面から開けるかを確かめる（403 なら request がログインへ送る）。
    const head = await request(`/${path}`, { method: 'HEAD' });
    if (model.current !== path) return;
    if (!head.ok) {
      $('viewer-title').textContent = 'ページが見つかりません';
      $('frame').removeAttribute('src');
      return;
    }
    $('frame').src = `/${path}`;
    if (!model.read[path]) setRead(path, true);
  }

  function showList() {
    model.current = null;
    hideNotice();
    $('frame').removeAttribute('src');
    document.title = 'HTML 報告';
    $('viewer').hidden = true;
    $('list-view').hidden = false;
    renderList();
  }

  function route() {
    const match = location.hash.match(ROUTE);
    if (match) openPage(match[1], match[2]).catch(() => {});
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
      $('notice-text').textContent = data.text;
      $('notice-copy').hidden = false;
      $('notice-copy').textContent = 'コピー';
      $('notice-open').hidden = true;
      $('notice').hidden = false;
    }
  });

  $('notice-copy').addEventListener('click', () => {
    navigator.clipboard.writeText($('notice-text').textContent).then(
      () => { $('notice-copy').textContent = 'コピーしました'; },
      () => { $('notice-copy').textContent = 'コピーできませんでした'; },
    );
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
