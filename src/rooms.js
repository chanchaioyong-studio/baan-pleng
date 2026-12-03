'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Party } = require('./party');

// ตัดตัวที่สับสนง่ายออก (0/O, 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z0-9]{4,8}$/;

function newCode(len = 5) {
  let s = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

/** จัดการหลายห้อง: สร้าง / หา / ลบห้องที่ไม่มีใครใช้ */
class Rooms {
  constructor({ dataDir, ttlHours = 12, maxRooms = 300, persist = true, homeToken }) {
    this.dir = path.join(dataDir, 'rooms');
    this.dataDir = dataDir;
    this.ttlMs = ttlHours * 3600 * 1000;
    this.maxRooms = maxRooms;
    this.persist = persist;
    this.homeToken = homeToken;
    this.map = new Map();
    if (persist) fs.mkdirSync(this.dir, { recursive: true });
  }

  static normalize(code) {
    const c = String(code || '').trim().toUpperCase();
    return CODE_RE.test(c) || c === 'HOME' ? c : null;
  }

  _make(code, file, meta) {
    const room = { clients: new Set(), party: null };
    const emit = (event, data) => {
      const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const c of room.clients) {
        try { c.res.write(msg); } catch { /* close handler จัดการ */ }
      }
    };
    room.party = new Party(file, emit, { code, persist: this.persist, ...meta });
    room.code = code;
    this.map.set(code, room);
    return room;
  }

  /** ห้อง HOME สำหรับโหมดในบ้าน (ใช้ไฟล์ data/state.json เดิม) */
  ensureHome() {
    if (!this.map.has('HOME')) this._make('HOME', path.join(this.dataDir, 'state.json'), { hostToken: this.homeToken, persist: true });
    return this.map.get('HOME');
  }

  loadAll() {
    if (!this.persist) return;
    for (const f of fs.readdirSync(this.dir)) {
      const m = /^([A-Z0-9]{4,8})\.json$/.exec(f);
      if (!m) continue;
      const room = this._make(m[1], path.join(this.dir, f), {});
      if (Date.now() - room.party.lastActive > this.ttlMs) this.remove(m[1]);
    }
  }

  get(code) {
    const c = Rooms.normalize(code);
    return c ? this.map.get(c) || null : null;
  }

  count() {
    return [...this.map.keys()].filter((k) => k !== 'HOME').length;
  }

  create({ pin, code } = {}) {
    if (this.count() >= this.maxRooms) this.sweep(true);
    if (this.count() >= this.maxRooms) return null;
    let c = code && Rooms.normalize(code) && !this.map.has(Rooms.normalize(code)) ? Rooms.normalize(code) : null;
    for (let i = 0; !c && i < 50; i++) {
      const t = newCode();
      if (!this.map.has(t)) c = t;
    }
    if (!c || c === 'HOME') return null;
    const room = this._make(c, path.join(this.dir, c + '.json'), { pin: String(pin || '').slice(0, 12) });
    room.party.saveNow();
    return room;
  }

  remove(code) {
    const r = this.map.get(code);
    if (!r) return;
    for (const c of r.clients) { try { c.res.end(); } catch {} }
    r.party.deleteFile();
    this.map.delete(code);
  }

  /** ลบห้องที่ไม่มีคนเชื่อมต่อ และไม่มีความเคลื่อนไหวเกินกำหนด */
  sweep(aggressive) {
    const now = Date.now();
    const limit = aggressive ? Math.min(this.ttlMs, 3600 * 1000) : this.ttlMs;
    for (const [code, r] of this.map) {
      if (code === 'HOME') continue;
      if (r.clients.size === 0 && now - r.party.lastActive > limit) this.remove(code);
    }
  }

  saveAll() {
    for (const r of this.map.values()) r.party.saveNow();
  }
}

module.exports = { Rooms, newCode };
