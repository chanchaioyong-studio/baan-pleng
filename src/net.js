'use strict';
const os = require('os');

const VIRTUAL = /vethernet|virtualbox|vmware|vbox|wsl|hyper-v|docker|tailscale|zerotier|loopback|bluetooth|vpn|tap-|npcap|hamachi|podman|utun|br-|veth/i;
const REAL = /wi-?fi|wireless|wlan|wl\d|en0|en1|eth|ethernet|local area/i;

function scoreIface(name, addr) {
  let s = 0;
  if (VIRTUAL.test(name)) s -= 100;
  if (REAL.test(name)) s += 20;
  if (addr.startsWith('192.168.')) s += 10;
  else if (addr.startsWith('10.')) s += 5;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) s += 2;
  if (/^192\.168\.(56|99|137)\./.test(addr)) s -= 30; // VirtualBox / VMware host-only
  return s;
}

/** รายการ IP ในวง LAN เรียงจากน่าจะใช่ที่สุดไปน้อยสุด */
function lanAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      out.push({ name, address: a.address, score: scoreIface(name, a.address) });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function localAddressSet() {
  const set = new Set(['127.0.0.1', '::1']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) set.add(a.address);
  }
  return set;
}

function cleanAddr(addr) {
  return String(addr || '').replace(/^::ffff:/, '');
}

/** request มาจากเครื่องที่รันเซิร์ฟเวอร์เองหรือเปล่า */
function isLocalRequest(req) {
  if (process.env.YJ_TEST_NO_LOCAL) return false; // ใช้ตอนเทสต์เท่านั้น
  return localAddressSet().has(cleanAddr(req.socket && req.socket.remoteAddress));
}

module.exports = { lanAddresses, isLocalRequest, cleanAddr };
