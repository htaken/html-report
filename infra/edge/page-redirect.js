// CloudFront Functions（viewer-request）。/pages/* にだけ付ける。
//
// 報告のページをブラウザのタブで直接開こうとしたら、閲覧画面（/#/<案件>/<ページ名>）へ送る。
// ページを枠（iframe）の中でだけ表示することで、次の 2 つが成り立つ。
//   - ページ内のスクリプトが、ページごと外部の URL へ移動して内容を持ち出す、という経路がなくなる
//     （枠の中の移動先は、閲覧画面の CSP の frame-src 'self' で自サイトに限られる）
//   - チャットに貼られた URL から開いても、閲覧画面が既読を記録できる
//
// 判定には Sec-Fetch-Dest を使う。ブラウザが付けるヘッダーで、タブでの表示は "document"、枠の中は "iframe"、
// fetch は "empty" になる。ページ内のスクリプトからは書き換えられない。
function handler(event) {
  var request = event.request;
  var dest = request.headers['sec-fetch-dest'];
  if (!dest || dest.value !== 'document') return request;
  var match = request.uri.match(/^\/pages\/([a-z0-9-]+)\/([a-z0-9-]+)\.html$/);
  if (!match) return request;
  return {
    statusCode: 302,
    statusDescription: 'Found',
    headers: {
      location: { value: '/#/' + match[1] + '/' + match[2] },
      'cache-control': { value: 'no-store' },
    },
  };
}
