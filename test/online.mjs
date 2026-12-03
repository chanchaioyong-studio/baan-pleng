// ทดสอบโหมดออนไลน์ (หลายห้อง): node test/online.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✔ ' : '  ✘ ') + m); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
process.on('exit', () => procs.forEach((p) => p.kill()));

async function startServer(extra = {}) {
  const PORT = 4000 + Math.floor(Math.random() * 900);
  const srv = spawn('node', ['server.js'], { cwd: root, env: { ...process.env, PORT, PUBLIC_MODE: '1', DATA_DIR: mkdtempSync(join(tmpdir(), 'yjo-')), ...extra }, stdio: ['ignore', 'pipe', 'inherit'] });
  procs.push(srv);
  await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('พร้อมแล้ว') && r()));
  const base = `http://127.0.0.1:${PORT}`;
  const call = async (path, body, key, headers = {}) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-host-key': key } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, ...(await r.json().catch(() => ({}))) };
  };
  return { srv, base, call };
}
function sse(base, code, cid, key) {
  const events = [];
  const ctl = new AbortController();
  fetch(`${base}/api/r/${code}/events?role=${key ? 'host' : 'guest'}&cid=${cid}&nick=${cid}${key ? '&hk=' + key : ''}`, { signal: ctl.signal }).then(async (r) => {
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
  return { events, close: () => ctl.abort(), last: () => [...events].reverse().find((e) => e.ev === 'state')?.data };
}

const { base, call } = await startServer();
console.log('• หน้าเว็บโหมดออนไลน์');
const home = await (await fetch(base + '/')).text();
ok(home.includes('สร้างห้องเปิดเพลง'), 'หน้าแรกเป็นหน้าสร้าง/เข้าห้อง');
ok((await fetch(base + '/r/ABCDE')).status === 200 && (await fetch(base + '/r/ABCDE/host')).status === 200, '/r/CODE และ /r/CODE/host เปิดได้');
ok((await fetch(base + '/healthz')).status === 200, 'health check /healthz');
ok((await call('/api/state')).s === 404, 'โหมดออนไลน์ไม่มีห้อง HOME / เส้นทางเก่า');
const cfg = await call('/api/config'); ok(cfg.mode === 'public', 'config.mode = public');

console.log('• สร้าง 2 ห้องพร้อมกัน');
const r1 = await call('/api/rooms', { pin: '2468' });
const r2 = await call('/api/rooms', {});
ok(r1.ok && /^[A-Z2-9]{5}$/.test(r1.code) && r1.hostKey?.length === 36, 'ห้อง 1: ' + r1.code);
ok(r2.ok && r2.code !== r1.code, 'ห้อง 2: ' + r2.code);
const i1 = await call(`/api/r/${r1.code}/info`);
ok(i1.isHost === false && i1.pinEnabled === true, 'แขกที่ไม่มีรหัสลับ ไม่ใช่เจ้าของห้อง');
ok((await call(`/api/r/${r1.code}/info`, null, r1.hostKey)).isHost === true, 'มีรหัสลับ = เจ้าของห้อง');
ok((await call(`/api/r/${r1.code}/info`, null, r2.hostKey)).isHost === false, 'รหัสลับของห้อง 2 ใช้กับห้อง 1 ไม่ได้');
ok((await call(`/api/r/${r1.code.toLowerCase()}/info`)).ok, 'รหัสห้องพิมพ์เล็กก็เข้าได้');
ok((await call('/api/r/ZZZZZ/info')).s === 404, 'รหัสห้องที่ไม่มี → 404');

console.log('• แขกเข้าห้องด้วยรหัส + คิวแยกกัน');
const G1 = sse(base, r1.code, 'g1'); const G2 = sse(base, r2.code, 'g2'); const H1 = sse(base, r1.code, 'h1', r1.hostKey);
await wait(300);
await call(`/api/r/${r1.code}/add`, { clientId: 'g1', nick: 'หนึ่ง', videoId: 'dQw4w9WgXcQ', title: 'Rick', duration: 213 });
await wait(350);
await call(`/api/r/${r2.code}/add`, { clientId: 'g2', nick: 'สอง', videoId: 'kfcyO6bF--s', title: 'ใจสิเพ', duration: 271 });
await wait(350);
await call(`/api/r/${r1.code}/add`, { clientId: 'g1', nick: 'หนึ่ง', videoId: 'qCPH-xdviUU', title: 'โหลดต่ำ', duration: 231 });
await wait(300);
ok(G1.last()?.current?.title === 'Rick' && G2.last()?.current?.title === 'ใจสิเพ', 'สองห้องเล่นเพลงของตัวเอง ไม่ปนกัน');
ok(G1.last()?.queue.length === 1 && G2.last()?.queue.length === 0, 'คิวแยกห้อง');
ok(H1.last()?.users.length === 1, 'host ไม่ถูกนับเป็นแขก');

console.log('• สิทธิ์เจ้าของห้อง');
ok((await call(`/api/r/${r1.code}/clear`, {})).s === 403, 'แขกล้างคิวไม่ได้');
ok((await call(`/api/r/${r1.code}/clear`, {}, r2.hostKey)).s === 403, 'เจ้าของห้องอื่นล้างคิวห้องนี้ไม่ได้');
ok((await call(`/api/r/${r1.code}/settings`, { perPersonLimit: 1 })).s === 403, 'แขกเปลี่ยนตั้งค่าไม่ได้');
ok((await call(`/api/r/${r1.code}/control`, { action: 'pause' }, r1.hostKey)).ok, 'เจ้าของห้องสั่งหยุดได้');
const skipG = await call(`/api/r/${r1.code}/skip`, { clientId: 'gx' });
ok(skipG.ok && skipG.voted, 'แขกข้ามไม่ได้ทันที (เป็นการโหวต)');
ok((await call(`/api/r/${r1.code}/host-login`, { pin: '1111' })).s === 403, 'PIN ผิด → 403');
const lg = await call(`/api/r/${r1.code}/host-login`, { pin: '2468' });
ok(lg.ok && lg.hostKey === r1.hostKey, 'PIN ถูก → ได้รหัสลับ (ย้ายไปคุมจากเครื่องอื่น)');
ok((await call(`/api/r/${r2.code}/host-login`, { pin: '2468' })).s === 400, 'ห้องที่ไม่ตั้ง PIN ขอสิทธิ์ด้วย PIN ไม่ได้');
ok((await call(`/api/r/${r2.code}/set-pin`, { pin: '9999' }, r2.hostKey)).ok && (await call(`/api/r/${r2.code}/host-login`, { pin: '9999' })).ok, 'ตั้ง PIN ภายหลังได้');

console.log('• กันสแปม');
let got429 = false;
for (let i = 0; i < 8; i++) { const r = await call(`/api/r/${r1.code}/host-login`, { pin: '0000' }); if (r.s === 429) got429 = true; }
ok(got429, 'ลอง PIN ผิดรัว ๆ → 429');
let s429 = false;
for (let i = 0; i < 32; i++) { const r = await call(`/api/r/${r1.code}/search?q=bodyslam`, null, null, { 'x-forwarded-for': '9.9.9.9' }); if (r.s === 429) { s429 = true; break; } }
ok(s429, 'ค้นหาเกิน 30 ครั้ง/นาที ต่อ IP → 429');

console.log('• กู้ห้องหลังเซิร์ฟเวอร์รีสตาร์ท (จำลองเซิร์ฟเวอร์ฟรีหลับ)');
const snap = { ...G1.last(), position: 42 };
G1.close(); G2.close(); H1.close();
const s2 = await startServer({ NO_PERSIST: '1' });
ok((await s2.call(`/api/r/${r1.code}/info`)).s === 404, 'เซิร์ฟเวอร์ใหม่ไม่มีห้องเดิม');
ok((await s2.call('/api/rooms/restore', { code: r1.code, hostKey: 'f'.repeat(36), snapshot: snap })).ok, 'กู้ห้องด้วยรหัสเดิม');
const st = await s2.call(`/api/r/${r1.code}/state`);
ok(st.current?.videoId === snap.current.videoId && st.position === 42 && st.queue.length === snap.queue.length, 'คิว + เพลงที่เล่นอยู่ + ตำแหน่ง กลับมาครบ');
ok((await s2.call(`/api/r/${r1.code}/info`, null, 'f'.repeat(36))).isHost, 'รหัสลับเดิมยังเป็นเจ้าของห้อง');
ok((await s2.call('/api/rooms/restore', { code: r1.code, hostKey: 'e'.repeat(36), snapshot: {} })).s === 409, 'ยึดห้องที่มีอยู่แล้วไม่ได้');

console.log('• ค้นหาสำรองเมื่อ YouTube บล็อก IP');
const s3 = await startServer({ YJ_TEST_BLOCK_YT: '1' });
const rr = await s3.call('/api/rooms', {});
const sr = await s3.call(`/api/r/${rr.code}/search?q=` + encodeURIComponent('bodyslam'));
ok(sr.s === 200 && sr.results?.length > 0, `สำรองทำงาน: ${sr.source} (${sr.results?.length} ผล)`);
const lk = await s3.call(`/api/r/${rr.code}/search?q=` + encodeURIComponent('https://youtu.be/dQw4w9WgXcQ'));
ok(lk.results?.[0]?.videoId === 'dQw4w9WgXcQ', 'วางลิงก์ใช้ได้เสมอ');

console.log(fails ? `\n❌ ล้มเหลว ${fails} ข้อ` : '\n✅ ผ่านทั้งหมด');
process.exit(fails ? 1 : 0);
