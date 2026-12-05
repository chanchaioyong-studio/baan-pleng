'use strict';
/*
 * บ้านเพลง (Yong Jam) — เซิร์ฟเวอร์ปาร์ตี้ต่อคิวเพลง
 *   โหมดในบ้าน (ค่าเริ่มต้น): ห้อง HOME + เครื่อง PC ที่รันเป็นเจ้าของห้องอัตโนมัติ
 *   โหมดออนไลน์ (PUBLIC_MODE=1): หน้าแรกสร้างห้องได้หลายห้อง ใช้รหัสลับของเจ้าของห้อง
 * ไม่มี dependency ภายนอก ใช้แค่ Node.js 18+
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const { clip } = require('./src/party');
const { Rooms } = require('./src/rooms');
const { search, parseVideoId, checkVideo } = require('./src/search');
const { lanAddresses, isLocalRequest, cleanAddr } = require('./src/net');
const { Limiter } = require('./src/limit');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });

/* ---------- ตั้งค่า ---------- */
let config = {};
try {
  config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
} catch {
  /* ใช้ค่าเริ่มต้น */
}
const env = process.env;
const flag = (v) => /^(1|true|yes|on)$/i.test(String(v || ''));
const PUBLIC_MODE = flag(env.PUBLIC_MODE) || flag(config.publicMode);
const BASE_PORT = parseInt(env.PORT || config.port || 3000, 10);
const HOST_PIN = String(env.HOST_PIN || config.hostPin || '').trim(); // PIN ของห้อง HOME
const API_KEY = String(env.YOUTUBE_API_KEY || config.youtubeApiKey || '').trim();
const PUBLIC_URL = String(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || config.publicUrl || '').replace(/\/$/, '');
const TRUST_PROXY = flag(env.TRUST_PROXY) || PUBLIC_MODE || !!env.RENDER;
const ROOM_TTL_H = +env.ROOM_TTL_HOURS || 12;
const MAX_ROOMS = +env.MAX_ROOMS || 300;
const MAX_CLIENTS_PER_ROOM = +env.MAX_CLIENTS_PER_ROOM || 250;
const OPEN_BROWSER = process.argv.includes('--open');

/* โทเคนของห้อง HOME เก็บไว้ให้คงเดิมหลังรีสตาร์ท */
const secretFile = path.join(DATA, 'secret.json');
let HOME_TOKEN;
try { HOME_TOKEN = JSON.parse(fs.readFileSync(secretFile, 'utf8')).hostToken; } catch { /* สร้างใหม่ */ }
if (!HOME_TOKEN) {
  HOME_TOKEN = crypto.randomBytes(18).toString('hex');
  fs.writeFileSync(secretFile, JSON.stringify({ hostToken: HOME_TOKEN }));
}

const rooms = new Rooms({ dataDir: DATA, ttlHours: ROOM_TTL_H, maxRooms: MAX_ROOMS, persist: !flag(env.NO_PERSIST), homeToken: HOME_TOKEN });
rooms.loadAll();
if (!PUBLIC_MODE) rooms.ensureHome();
setInterval(() => rooms.sweep(false), 10 * 60 * 1000).unref();

/* ---------- กันสแปม (ต่อ IP) ---------- */
const limits = {
  search: new Limiter(30, 60e3),     // ค้นหา 30 ครั้ง/นาที
  add: new Limiter(40, 60e3),        // เพิ่มเพลง 40 ครั้ง/นาที
  create: new Limiter(8, 3600e3),    // สร้างห้อง 8 ห้อง/ชั่วโมง
  pin: new Limiter(6, 60e3),         // ลอง PIN 6 ครั้ง/นาที
  post: new Limiter(240, 60e3),      // คำขอ POST ทั้งหมด
  sse: new Limiter(60, 60e3),        // เปิดการเชื่อมต่อสด
};

/* ---------- helper ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 200000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return cleanAddr(req.socket.remoteAddress);
}

const safeEq = (a, b) => {
  if (!a || !b || typeof a !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** เป็นเจ้าของห้องไหม: มีรหัสลับของห้อง หรือ (โหมดในบ้าน) เปิดจากเครื่อง PC ที่รันเอง */
function isHost(req, url, room) {
  if (!PUBLIC_MODE && isLocalRequest(req)) return true;
  return safeEq(req.headers['x-host-key'] || url.searchParams.get('hk'), room.party.hostToken);
}
function roomPin(room) {
  return room.code === 'HOME' ? HOST_PIN : room.party.pin;
}

let ACTUAL_PORT = BASE_PORT;
function lanInfo(code) {
  if (PUBLIC_MODE) return [];
  const p = code === 'HOME' ? '' : '/r/' + code;
  return lanAddresses().map((i) => ({ name: i.name, address: i.address, url: `http://${i.address}:${ACTUAL_PORT}${p}` }));
}

/* ---------- API ระดับเซิร์ฟเวอร์ ---------- */
async function handleApi(req, res, url) {
  const p = url.pathname;
  const ip = clientIp(req);

  if (p === '/api/config') return json(res, 200, { mode: PUBLIC_MODE ? 'public' : 'lan', publicUrl: PUBLIC_URL || null, ttlHours: ROOM_TTL_H });

  if (p === '/api/rooms' && req.method === 'POST') {
    if (!limits.create.hit(ip)) return json(res, 429, { ok: false, message: 'สร้างห้องถี่เกินไป ลองใหม่ภายหลัง' });
    const body = await readBody(req, 5000);
    const room = rooms.create({ pin: clip(body.pin, 12) });
    if (!room) return json(res, 503, { ok: false, message: 'ตอนนี้มีห้องเต็มแล้ว ลองใหม่ภายหลัง' });
    return json(res, 200, { ok: true, code: room.code, hostKey: room.party.hostToken });
  }

  // ห้องหายเพราะเซิร์ฟเวอร์ฟรีหลับ → เจ้าของห้องกู้ด้วยรหัสเดิมและรหัสลับเดิม
  if (p === '/api/rooms/restore' && req.method === 'POST') {
    if (!limits.create.hit(ip)) return json(res, 429, { ok: false, message: 'ลองใหม่ภายหลัง' });
    const body = await readBody(req);
    const code = Rooms.normalize(body.code);
    if (!code || code === 'HOME' || !/^[a-f0-9]{36}$/.test(String(body.hostKey || ''))) return json(res, 400, { ok: false });
    if (rooms.get(code)) return json(res, 409, { ok: false, message: 'มีห้องนี้อยู่แล้ว' });
    const room = rooms.create({ code, pin: clip(body.pin, 12) });
    if (!room || room.code !== code) { if (room) rooms.remove(room.code); return json(res, 503, { ok: false }); }
    room.party.hostToken = body.hostKey;
    room.party.restoreFrom(body.snapshot || {});
    room.party.saveNow();
    return json(res, 200, { ok: true, code });
  }

  // เส้นทางแบบเก่า /api/xxx → ห้อง HOME (ใช้ในโหมดในบ้าน)
  let m = /^\/api\/r\/([A-Za-z0-9]{4,8})\/([a-z-]+)$/.exec(p);
  if (!m) {
    const old = /^\/api\/([a-z-]+)$/.exec(p);
    if (old && !PUBLIC_MODE) m = [null, 'HOME', old[1]];
  }
  if (!m) return json(res, 404, { ok: false });
  const room = rooms.get(m[1]);
  const action = m[2];
  if (!room) return json(res, 404, { ok: false, error: 'no_room', message: 'ไม่พบห้องนี้ (อาจหมดอายุแล้ว)' });
  return handleRoom(req, res, url, room, action, ip);
}

/* ---------- API ของแต่ละห้อง ---------- */
async function handleRoom(req, res, url, room, action, ip) {
  const party = room.party;
  const host = isHost(req, url, room);

  if (req.method === 'GET') {
    if (action === 'state') return json(res, 200, { ...party.snapshot(), isHost: host, code: room.code });
    if (action === 'info') {
      return json(res, 200, {
        ok: true, code: room.code, name: 'บ้านเพลง', mode: PUBLIC_MODE ? 'public' : 'lan',
        isHost: host, isLocal: !PUBLIC_MODE && isLocalRequest(req), pinEnabled: !!roomPin(room),
        hostname: PUBLIC_MODE ? undefined : os.hostname(),
        searchSource: API_KEY ? 'youtube-api' : 'web', port: ACTUAL_PORT,
        publicUrl: PUBLIC_URL || null, lan: lanInfo(room.code), ttlHours: ROOM_TTL_H,
      });
    }
    if (action === 'events') {
      if (!limits.sse.hit(ip)) return json(res, 429, { ok: false });
      if (room.clients.size >= MAX_CLIENTS_PER_ROOM) return json(res, 503, { ok: false, message: 'ห้องเต็ม' });
      const clientId = clip(url.searchParams.get('cid'), 40);
      const nick = clip(url.searchParams.get('nick'), 20);
      const role = url.searchParams.get('role') === 'host' && host ? 'host' : 'guest';
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 2000\n\n');
      const client = { res, clientId, role };
      room.clients.add(client);
      res.write(`event: state\ndata: ${JSON.stringify({ ...party.snapshot(), isHost: host, code: room.code })}\n\n`);
      party.connect(clientId, nick, role);
      const hb = setInterval(() => res.write(': hb\n\n'), 20000);
      req.on('close', () => { clearInterval(hb); room.clients.delete(client); party.disconnect(clientId, role); });
      return;
    }
    if (action === 'search') {
      const q = url.searchParams.get('q') || '';
      if (!limits.search.hit(ip)) return json(res, 429, { ok: false, results: [], message: 'ค้นหาถี่เกินไป รอสักครู่แล้วลองใหม่' });
      const vid = parseVideoId(q);
      if (vid) {
        const info = await checkVideo(vid);
        if (!info.ok) return json(res, 200, { results: [], source: 'link', message: info.reason === 'not_embeddable' ? 'วิดีโอนี้เจ้าของไม่อนุญาตให้เล่นนอก YouTube' : 'ไม่พบวิดีโอนี้ (อาจเป็นส่วนตัวหรือถูกลบ)' });
        return json(res, 200, { source: 'link', results: [{ videoId: vid, title: info.title || 'วิดีโอ YouTube', channel: info.channel || '', duration: null, thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` }] });
      }
      try {
        return json(res, 200, await search(q, API_KEY, { maxMin: party.settings.maxDurationMin }));
      } catch (e) {
        console.error('[search]', e.message);
        return json(res, 502, { ok: false, results: [], message: 'ค้นหาไม่ได้ตอนนี้ — วางลิงก์ YouTube ในช่องค้นหาแทนได้เลย (เปิดแอป YouTube → แชร์ → คัดลอกลิงก์)' });
      }
    }
    return json(res, 404, { ok: false });
  }

  if (req.method !== 'POST') return json(res, 405, { ok: false });
  if (!limits.post.hit(ip)) return json(res, 429, { ok: false, message: 'ส่งคำขอถี่เกินไป' });
  const body = await readBody(req);
  const cid = clip(body.clientId, 40);

  switch (action) {
    case 'host-login': {
      const pin = roomPin(room);
      if (!limits.pin.hit(ip + ':' + room.code)) return json(res, 429, { ok: false, message: 'ใส่ PIN ผิดหลายครั้ง รอ 1 นาที' });
      if (!pin) return json(res, 400, { ok: false, message: 'ห้องนี้ไม่ได้ตั้ง PIN ไว้' });
      if (!safeEq(String(body.pin || ''), pin)) return json(res, 403, { ok: false, message: 'PIN ไม่ถูกต้อง' });
      return json(res, 200, { ok: true, hostKey: party.hostToken });
    }
    case 'add': {
      if (!limits.add.hit(ip)) return json(res, 429, { ok: false, message: 'เพิ่มเพลงถี่เกินไป รอสักครู่' });
      let { videoId } = body;
      if (!videoId && body.url) videoId = parseVideoId(body.url);
      if (!/^[\w-]{11}$/.test(videoId || '')) return json(res, 400, { ok: false, message: 'ลิงก์ YouTube ไม่ถูกต้อง' });
      const info = await checkVideo(videoId);
      if (!info.ok) return json(res, 422, { ok: false, error: info.reason, message: info.reason === 'not_embeddable' ? 'วิดีโอนี้เจ้าของไม่อนุญาตให้เล่นนอก YouTube ลองเวอร์ชันอื่นนะ' : 'ไม่พบวิดีโอนี้' });
      const r = party.add({ clientId: cid, nick: body.nick, videoId, title: body.title || info.title, channel: body.channel || info.channel, duration: body.duration }, host);
      return json(res, r.ok ? 200 : 422, r);
    }
    case 'skip': return json(res, 200, host ? party.skipByHost() : party.voteSkip(cid));
    case 'remove': { const r = party.remove(body.id, cid, host); return json(res, r.ok ? 200 : 403, r); }
    case 'react': {
      if (!cid || party.banned[cid]) return json(res, 403, { ok: false });
      if (!party.rateLimit('react:' + cid, 700)) return json(res, 429, { ok: false });
      const emoji = clip(body.emoji, 8);
      if (!emoji) return json(res, 400, { ok: false });
      party.emit('react', { emoji, nick: clip(body.nick, 20) });
      return json(res, 200, { ok: true });
    }
    case 'shout': {
      if (!cid || party.banned[cid]) return json(res, 403, { ok: false });
      if (!party.settings.allowShouts && !host) return json(res, 403, { ok: false, message: 'เจ้าของห้องปิดข้อความขึ้นจอไว้' });
      if (!party.rateLimit('shout:' + cid, 8000) || !party.rateLimit('shoutip:' + ip, 4000)) return json(res, 429, { ok: false, message: 'ส่งข้อความได้ทุก 8 วินาที' });
      const text = clip(body.text, 80);
      if (!text) return json(res, 400, { ok: false });
      party.emit('shout', { text, nick: clip(body.nick, 20) });
      return json(res, 200, { ok: true });
    }
  }

  /* --- ต่อจากนี้เฉพาะเจ้าของห้อง --- */
  if (!host) return json(res, 403, { ok: false, message: 'เฉพาะเจ้าของห้องเท่านั้น' });
  switch (action) {
    case 'move': return json(res, 200, party.move(body.id, body.to));
    case 'reorder': return json(res, 200, party.reorder(body.ids));
    case 'play-now': return json(res, 200, party.playNow(body.id));
    case 'control': return json(res, 200, party.control(body.action, body.value));
    case 'player': return json(res, 200, party.playerEvent(body));
    case 'settings': return json(res, 200, party.updateSettings(body));
    case 'clear': party.clearQueue(); return json(res, 200, { ok: true });
    case 'kick': return json(res, 200, party.kick(clip(body.target, 40)));
    case 'unban': return json(res, 200, party.unban(clip(body.target, 40)));
    case 'set-pin': {
      if (room.code === 'HOME') return json(res, 400, { ok: false, message: 'ห้องในบ้านตั้ง PIN ในไฟล์ config.json' });
      const pin = clip(body.pin, 12);
      if (pin && !/^\d{4,12}$/.test(pin)) return json(res, 400, { ok: false, message: 'PIN ต้องเป็นตัวเลข 4–12 หลัก' });
      party.pin = pin;
      party.saveNow();
      return json(res, 200, { ok: true, pinEnabled: !!pin });
    }
    case 'close': {
      if (room.code === 'HOME') return json(res, 400, { ok: false });
      party.emit('closed', {});
      rooms.remove(room.code);
      return json(res, 200, { ok: true });
    }
  }
  return json(res, 404, { ok: false });
}

/* ---------- ไฟล์หน้าเว็บ ---------- */
function pageFor(pathname) {
  if (pathname === '/') return PUBLIC_MODE ? '/home.html' : '/index.html';
  if (pathname === '/host') return PUBLIC_MODE ? '/home.html' : '/host.html';
  if (pathname === '/start' || pathname === '/rooms') return '/home.html';
  if (/^\/r\/[A-Za-z0-9]{4,8}\/?$/.test(pathname)) return '/index.html';
  if (/^\/r\/[A-Za-z0-9]{4,8}\/host\/?$/.test(pathname)) return '/host.html';
  return pathname;
}

function serveStatic(req, res, url) {
  let rel;
  try { rel = pageFor(decodeURIComponent(url.pathname)); } catch { res.writeHead(400); return res.end(); }
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('ไม่พบหน้านี้'); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': ['.png', '.jpg', '.jpeg', '.ico', '.svg'].includes(ext) || rel.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin', // YouTube embed ต้องการ referrer ที่บอก origin
      ...(PUBLIC_MODE ? { 'strict-transport-security': 'max-age=15552000' } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true, rooms: rooms.count(), uptime: Math.round(process.uptime()) });
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { ok: false, message: e.status ? e.message : 'เซิร์ฟเวอร์ขัดข้อง' });
    if (!e.status) console.error(e);
  }
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

function listen(port, tries) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && tries > 0 && !PUBLIC_MODE) {
      console.log(`พอร์ต ${port} ถูกใช้อยู่ ลองพอร์ต ${port + 1}...`);
      listen(port + 1, tries - 1);
    } else {
      console.error('เปิดเซิร์ฟเวอร์ไม่ได้:', e.message);
      process.exit(1);
    }
  });
  server.listen(port, '0.0.0.0', () => {
    ACTUAL_PORT = port;
    const line = '═'.repeat(54);
    console.log('\n' + line);
    console.log('  บ้านเพลง (Yong Jam) พร้อมแล้ว — โหมด' + (PUBLIC_MODE ? 'ออนไลน์' : 'ในบ้าน'));
    console.log(line);
    if (PUBLIC_MODE) {
      console.log('  พอร์ต ' + port + (PUBLIC_URL ? '  ·  ' + PUBLIC_URL : ''));
    } else {
      console.log('  หน้าเจ้าของบ้าน (เปิดบน PC เครื่องนี้):');
      console.log(`    http://localhost:${port}/host`);
      console.log('  ให้เพื่อนสแกน QR ในหน้า host หรือเปิดลิงก์นี้ในมือถือ:');
      const lan = lanInfo('HOME');
      if (lan.length) lan.forEach((i, n) => console.log(`    ${i.url}${n === 0 ? '   <-- แนะนำ' : ''}  (${i.name})`));
      else console.log('    (ไม่พบ IP ของวง Wi-Fi — เชื่อมต่อ Wi-Fi ก่อนนะ)');
    }
    console.log('  ค้นหาเพลง: ' + (API_KEY ? 'YouTube Data API' : 'ไม่ใช้ API key (มีสำรอง Piped/Invidious)'));
    console.log('  ปิดโปรแกรม: กด Ctrl+C หรือปิดหน้าต่างนี้');
    console.log(line + '\n');
    if (OPEN_BROWSER) openBrowser(`http://localhost:${port}/host`);
  });
}

function openBrowser(target) {
  try {
    if (process.platform === 'win32') {
      const c = spawn('cmd', ['/c', 'start', '""', 'msedge', target], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
      c.on('error', () => spawn('cmd', ['/c', 'start', '""', target], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref());
      c.unref();
    } else if (process.platform === 'darwin') spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch { /* เปิดเองได้ */ }
}

function shutdown() { rooms.saveAll(); process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (e) => console.error('uncaught:', e));

listen(BASE_PORT, 10);
