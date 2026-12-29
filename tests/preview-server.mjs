// Local preview with an in-memory database: npm run preview → http://localhost:8788  (host PIN: test-pin-only)
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { makeDb } from './db.mjs';

const { raw } = await makeDb();
const PORT = Number(process.env.PORT) || 8788;
http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
  if (path === '/rest/v1/rpc/game_call') {
    let b = '';
    req.on('data', (c) => (b += c)).on('end', async () => { const { fn, args } = JSON.parse(b); send('application/json', JSON.stringify(await raw(fn, ...args))); });
  } else if (path === '/config.js') send('text/javascript', "var CONFIG = { url: '', key: '' };");
  else if (path === '/style.css' || path === '/app.js') send(path.endsWith('css') ? 'text/css' : 'text/javascript', readFileSync(new URL('..' + path, import.meta.url)));
  else if (path === '/') send('text/html; charset=utf-8', readFileSync(new URL('../index.html', import.meta.url)));
  else { res.writeHead(404); res.end(); }
}).listen(PORT, () => console.log('http://localhost:' + PORT));
