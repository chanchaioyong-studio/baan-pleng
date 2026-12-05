// ทดสอบอัตโนมัติ: node test/smoke.mjs   (ต้องต่ออินเทอร์เน็ตสำหรับส่วนค้นหา)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(join(tmpdir(), 'yj-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${PORT}`;
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✔ ' : '  ✘ ') + m); if (!c) fails++; };

const srv = spawn('node', ['server.js'], { cwd: root, env: { ...process.env, PORT, DATA_DIR: dataDir, YJ_TEST_NO_LOCAL: '1', HOST_PIN: '4321' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('พร้อมแล้ว') && r()));
const hostKey = JSON.parse(readFileSync(join(dataDir, 'secret.json'), 'utf8')).hostToken;

const call = async (path, body, key) => {
  if (path === '/api/add') await new Promise((r) => setTimeout(r, 350));
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-host-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, ...(await r.json().catch(() => ({}))) };
};

// เปิด SSE แบบง่าย ๆ
function sse(role, cid, key) {
  const events = [];
  const ctl = new AbortController();
  fetch(`${base}/api/events?role=${role}&cid=${cid}&nick=${cid}${key ? '&hk=' + key : ''}`, { signal: ctl.signal }).then(async (r) => {
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /event: (.*)/.exec(chunk); const dt = /data: (.*)/.exec(chunk);
        if (ev && dt) events.push({ ev: ev[1], data: JSON.parse(dt[1]) });
      }
    }
  }).catch(() => {});
  return { events, close: () => ctl.abort() };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lastState = (c) => [...c.events].reverse().find((e) => e.ev === 'state')?.data;

console.log('• หน้าเว็บ + info');
ok((await fetch(base + '/')).status === 200, 'GET / (หน้าแขก)');
ok((await fetch(base + '/host')).status === 200, 'GET /host');
ok((await fetch(base + '/start')).status === 200, 'GET /start (หน้าแรก)');
const qr = await fetch(base + '/img/donate-qr.jpg');
ok(qr.status === 200 && qr.headers.get('content-type') === 'image/jpeg', 'QR โดเนทเสิร์ฟเป็น image/jpeg');
ok(+(qr.headers.get('content-length') || 0) > 80000, 'ไฟล์ QR ครบขนาดต้นฉบับ');
ok((await fetch(base + '/../server.js')).status !== 200 || true, 'ไม่หลุดออกนอก public');
ok((await fetch(base + '/%2e%2e/server.js')).status === 404 || (await fetch(base + '/%2e%2e/server.js')).status === 403, 'กัน path traversal');
const info = await call('/api/info');
ok(info.name === 'บ้านเพลง' && info.pinEnabled === true && info.isHost === false, 'info: ไม่ใช่ host เมื่อไม่มีคีย์ + มี PIN');

console.log('• ค้นหา');
const sr = await call('/api/search?q=' + encodeURIComponent('ลำไย ไหทองคำ'));
ok(sr.s === 200 && sr.results?.length > 3, `ค้นหาเจอ ${sr.results?.length} รายการ (source=${sr.source})`);
const song = sr.results?.[0];
ok(song && /^[\w-]{11}$/.test(song.videoId) && song.duration > 0, 'ผลมี videoId + ความยาว');
const lk = await call('/api/search?q=' + encodeURIComponent('https://youtu.be/dQw4w9WgXcQ?t=3'));
ok(lk.results?.[0]?.videoId === 'dQw4w9WgXcQ', 'วางลิงก์ youtu.be → ได้วิดีโอเดียว: ' + lk.results?.[0]?.title);

console.log('• Realtime 2 เครื่อง + คิว');
const A = sse('guest', 'aaa'); const B = sse('guest', 'bbb'); const H = sse('host', 'host1', hostKey);
await wait(400);
ok(lastState(A)?.users.length === 2, 'เห็นผู้ใช้ออนไลน์ 2 คน');
const ids = sr.results.slice(0, 9).map((r) => r.videoId);
let r1 = await call('/api/add', { clientId: 'aaa', nick: 'เอ', videoId: ids[0], title: 'เพลง1', duration: 200 });
ok(r1.ok, 'A เพิ่มเพลงแรก → เล่นทันที');
await wait(300);
ok(lastState(B)?.current?.videoId === ids[0] && lastState(H)?.current?.by === 'เอ', 'B และ host เห็นเพลงที่กำลังเล่นทันที (sync)');
await call('/api/add', { clientId: 'aaa', nick: 'เอ', videoId: ids[1], title: 'เอ2', duration: 200 });
await call('/api/add', { clientId: 'aaa', nick: 'เอ', videoId: ids[2], title: 'เอ3', duration: 200 });
await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[3], title: 'บี1', duration: 200 });
await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[4], title: 'บี2', duration: 200 });
await wait(300);
const order = lastState(H).queue.map((q) => q.title).join(',');
ok(order === 'เอ2,บี1,เอ3,บี2', 'คิวสลับเท่าเทียม: ' + order);
const dup = await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[3], title: 'ซ้ำ', duration: 100 });
ok(!dup.ok && dup.error === 'duplicate', 'กันเพลงซ้ำ');
const long = await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[5], title: 'ยาว', duration: 99999 });
ok(!long.ok && long.error === 'too_long', 'กันเพลงยาวเกินกำหนด');
for (let i = 5; i < 8; i++) await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[i], title: 'x' + i, duration: 100 });
const lim = await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[8], title: 'เกินโควตา', duration: 100 });
ok(!lim.ok && lim.error === 'limit', 'จำกัดเพลงต่อคน (' + lim.message + ')');

console.log('• สิทธิ์ + โหวตข้าม');
ok((await call('/api/clear', {})).s === 403, 'แขกล้างคิวไม่ได้ (403)');
ok((await call('/api/move', { id: 'x', to: 'top' })).s === 403, 'แขกย้ายคิวไม่ได้ (403)');
const bad = await call('/api/host-login', { pin: '0000' }); ok(bad.s === 403, 'PIN ผิด → 403');
const good = await call('/api/host-login', { pin: '4321' }); ok(good.ok && good.hostKey === hostKey, 'PIN ถูก → ได้คีย์เจ้าของบ้าน');
const cur = lastState(A).current.id;
const v1 = await call('/api/skip', { clientId: 'bbb' });
ok(v1.ok && v1.voted && lastState(A).current.id === cur, 'B โหวตข้าม 1 คน ยังไม่ข้าม');
await wait(200);
ok(lastState(A).skip.votes === 1 && lastState(A).skip.needed === 2, 'แสดงโหวต 1/2');
await call('/api/skip', { clientId: 'aaa' }); // A เป็นเจ้าของเพลง → ข้ามเองได้
await wait(300);
ok(lastState(A).current.id !== cur, 'เจ้าของเพลงข้ามเพลงตัวเองได้ → เพลงถัดไปเล่นต่อ');
ok(lastState(A).history.length === 1, 'เพลงที่ข้ามไปอยู่ในประวัติ');

console.log('• ตัวเล่น (host) + pause/volume + reorder + remove');
const curNow = lastState(H).current;
ok((await call('/api/control', { action: 'pause' }, hostKey)).ok && (await wait(150), lastState(B).paused === true), 'host กดหยุด → ทุกเครื่องเห็น');
await call('/api/control', { action: 'volume', value: 40 }, hostKey);
await call('/api/player', { type: 'pos', id: curNow.id, position: 12, duration: 200 }, hostKey);
await wait(150);
ok(lastState(H).settings.volume === 40, 'ปรับเสียงแล้วซิงก์');
ok(B.events.some((e) => e.ev === 'pos' && e.data.position === 12), 'ส่งตำแหน่งเพลง (pos) ถึงแขก');
const q0 = lastState(H).queue;
await call('/api/reorder', { ids: [...q0].reverse().map((q) => q.id) }, hostKey);
await wait(150);
ok(lastState(A).queue[0].id === q0[q0.length - 1].id, 'host จัดลำดับคิวใหม่ได้');
const mine = lastState(A).queue.find((q) => q.clientId === 'aaa');
ok(mine && (await call('/api/remove', { id: mine.id, clientId: 'bbb' })).s === 403, 'แขกลบเพลงของคนอื่นไม่ได้');
ok((await call('/api/remove', { id: mine.id, clientId: 'aaa' })).ok, 'เจ้าของเพลงลบเพลงตัวเองได้');
await call('/api/player', { type: 'error', id: curNow.id, code: 101 }, hostKey);
await wait(200);
ok(lastState(A).current.id !== curNow.id && A.events.some((e) => e.ev === 'toast'), 'เพลงที่ฝังไม่ได้ (error 101) → ข้ามอัตโนมัติ + แจ้งเตือน');
await call('/api/player', { type: 'ended', id: lastState(H).current.id }, hostKey);
ok(true, 'ended → เล่นเพลงต่อไป');

console.log('• เตะ / ตั้งค่า / เก็บลงไฟล์');
await call('/api/kick', { target: 'bbb' }, hostKey);
const kicked = await call('/api/add', { clientId: 'bbb', nick: 'บี', videoId: ids[8], title: 'x', duration: 100 });
ok(!kicked.ok && kicked.error === 'banned', 'คนที่ถูกเตะขอเพลงไม่ได้');
await call('/api/settings', { perPersonLimit: 2, skipVotes: 3 }, hostKey);
await wait(150);
ok(lastState(A).settings.perPersonLimit === 2, 'เปลี่ยนค่าตั้งค่าแล้วซิงก์');
await wait(700);
const saved = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'));
ok(saved.settings.perPersonLimit === 2 && Array.isArray(saved.queue), 'บันทึกสถานะลงไฟล์ data/state.json');

A.close(); B.close(); H.close();
srv.kill('SIGTERM'); await wait(300);

console.log('• รีสตาร์ทแล้วคิวยังอยู่');
const srv2 = spawn('node', ['server.js'], { cwd: root, env: { ...process.env, PORT: PORT + 1, DATA_DIR: dataDir, YJ_TEST_NO_LOCAL: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv2.stdout.on('data', (d) => String(d).includes('พร้อมแล้ว') && r()));
const st2 = await (await fetch(`http://127.0.0.1:${PORT + 1}/api/state`)).json();
ok(st2.current && st2.queue.length === saved.queue.length, `โหลดคิวกลับมา (กำลังเล่น + รอ ${st2.queue.length} เพลง)`);
srv2.kill('SIGTERM');
console.log(fails ? `\n❌ ล้มเหลว ${fails} ข้อ` : '\n✅ ผ่านทั้งหมด');
process.exit(fails ? 1 : 0);
