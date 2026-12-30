import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { WebSocketServer } from 'ws';
import { Room, newCode } from './game.js';

const ROOT = new URL('../', import.meta.url);
// Only these files are served, so nothing else in the folder can leak.
const FILES = ['index.html', 'style.css', 'app.js', 'sound.js', 'hit.js', 'tag.html', 'tag.js', 'config.js',
  'markers.html', 'markers.js', 'vendor/cv.js', 'vendor/aruco.js'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

const http = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  if (!FILES.includes(path)) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': TYPES[extname(path)], 'cache-control': 'no-cache' });
  res.end(await readFile(new URL(path, ROOT)));
});

const rooms = new Map();
const misses = new Map(); // wrong codes per address, to stop guessing
setInterval(() => misses.clear(), 60000).unref();

const wss = new WebSocketServer({ server: http, maxPayload: 2048 });
wss.on('connection', (ws, req) => {
  // Behind a host's proxy the real address is the last x-forwarded-for entry.
  const ip = req.headers['x-forwarded-for']?.split(',').at(-1).trim() ?? req.socket.remoteAddress;
  const send = msg => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
  let room, id;
  ws.alive = true;
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (room) return room.handle(id, msg);
    if (msg.t !== 'create' && msg.t !== 'join') return;
    try {
      let found;
      if (msg.t === 'create') {
        if (rooms.size >= 500) throw new Error('Server is busy, try later.');
        const code = newCode(rooms);
        rooms.set(code, found = new Room(code));
      } else {
        if ((misses.get(ip) ?? 0) >= 10) throw new Error('Too many wrong codes. Wait a minute.');
        found = rooms.get(String(msg.code));
        if (!found) { misses.set(ip, (misses.get(ip) ?? 0) + 1); throw new Error('No room with that code.'); }
      }
      id = found.join(msg.name, send);
      room = found;
    } catch (e) {
      send({ t: 'error', message: e.message });
    }
  });
  ws.on('close', () => {
    if (!room) return;
    room.leave(id);
    if (room.empty) { room.stop(); rooms.delete(room.code); }
  });
});

setInterval(() => { // drop phones that vanished without closing
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15000).unref();

const port = process.env.PORT || 8000;
http.listen(port, () => console.log(`BODYSHOT on http://localhost:${port}`));
