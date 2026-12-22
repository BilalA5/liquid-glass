#!/usr/bin/env node
/** Static server with byte ranges, which video seeking needs (python's http.server has none).  node serve.mjs [folder] [port] */
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..')), port = +(process.argv[3] ?? 4178);
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', json: 'application/json', webp: 'image/webp' };
http.createServer((req, res) => {
  let f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(root)) return res.writeHead(403).end();
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) return res.writeHead(404).end();
  const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  const h = { 'content-type': types[path.extname(f).slice(1)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const a = m ? +(m[1] || 0) : 0, b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (m) h['content-range'] = `bytes ${a}-${b}/${size}`;
  res.writeHead(m ? 206 : 200, { ...h, 'content-length': b - a + 1 });
  fs.createReadStream(f, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/examples/`));
