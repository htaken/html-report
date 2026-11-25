#!/usr/bin/env node
// AWS を使わずに、一覧と閲覧の画面を手元で動かすためのサーバー。
//   node scripts/dev-server.mjs [--port 8787] [--dir ~/html-report-pages]
//
// CloudFront の代わりに、次のものを返す。
//   /、/app/*、/public/*   web/ のファイル
//   /data/list.json、/pages/*  公開コマンドがローカルに書いたフォルダ（既定は ~/html-report-pages）
//   /api/*                 functions/api の本体を、メモリ上の置き場で動かす（再起動で消える）
// ページには本番と同じ CSP（sandbox）を付けるので、枠の中での動きを手元で確かめられる。
// ログインはない。127.0.0.1 でだけ待ち受ける。
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from '../functions/api/handler.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const port = Number(option('--port', '8787'));
const pagesDir = path.resolve(option('--dir', path.join(os.homedir(), 'html-report-pages')).replace(/^~(?=\/)/, os.homedir()));

// infra/cdn.tf の local.page_csp と同じ内容にしておく。
export const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data:; font-src data:; media-src data:; frame-src 'none'; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'; sandbox allow-scripts";
export const SHELL_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };

const items = new Map();
const api = createHandler({
  store: {
    async list(pk) { return [...items].filter(([key]) => key.startsWith(`${pk}|`)).map(([key, value]) => ({ sk: key.split('|')[1], ...value })); },
    async put(pk, sk, attributes) { items.set(`${pk}|${sk}`, attributes); },
    async remove(pk, sk) { items.delete(`${pk}|${sk}`); },
  },
});

function sendFile(response, file, csp, method) {
  if (!existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  response.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
    'content-security-policy': csp,
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') response.end();
  else createReadStream(file).pipe(response);
}

/** base の外へ出るパス（../ など）を受け付けない。 */
function inside(base, relative) {
  const file = path.resolve(base, `.${path.posix.normalize(`/${relative}`)}`);
  return file.startsWith(base + path.sep) ? file : null;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const result = await api({
      rawPath: pathname,
      requestContext: { http: { method: request.method, path: pathname } },
      headers: request.headers,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    response.writeHead(result.statusCode, result.headers).end(result.body);
    return;
  }
  if (pathname.startsWith('/auth/')) {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('dev-server にはログインがありません。');
    return;
  }
  if (pathname.startsWith('/pages/') || pathname === '/data/list.json') {
    // 本番では data/list.json、ローカルの公開先では list.json に置いている。
    const relative = pathname === '/data/list.json' ? 'list.json' : pathname.slice(1);
    const file = inside(pagesDir, relative);
    if (!file) response.writeHead(400).end();
    else sendFile(response, file, pathname.startsWith('/pages/') ? PAGE_CSP : SHELL_CSP, request.method);
    return;
  }
  const file = inside(path.join(root, 'web'), pathname === '/' ? 'index.html' : pathname.slice(1));
  if (!file) response.writeHead(400).end();
  else sendFile(response, file, SHELL_CSP, request.method);
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${port}/  （ページの置き場: ${pagesDir}）`);
  });
}

export { server };
