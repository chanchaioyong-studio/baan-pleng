'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_SETTINGS = {
  perPersonLimit: 5,     // เพลงที่รอคิวได้ต่อคน (0 = ไม่จำกัด)
  skipVotes: 2,          // จำนวนโหวตข้าม (0 = ปิดโหวต ให้เจ้าของข้ามอย่างเดียว)
  fairQueue: true,       // สลับคิวเท่าเทียม คนละเพลงวนกันไป
  allowDuplicates: false,
  maxQueue: 100,
  maxDurationMin: 15,    // ความยาวเพลงสูงสุด (นาที) 0 = ไม่จำกัด
  volume: 100,
  allowShouts: true,     // ให้แขกส่งข้อความขึ้นจอ
};

const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const uid = () => crypto.randomBytes(5).toString('hex');

class Party {
  /**
   * @param {string} file ไฟล์เก็บสถานะ
   * @param {(event:string,data:any)=>void} emit ส่งอีเวนต์ไปทุกหน้าจอ
   */
  constructor(file, emit, meta = {}) {
    this.file = file;
    this.emit = emit;
    this.code = meta.code || 'HOME';
    this.hostToken = meta.hostToken || crypto.randomBytes(18).toString('hex');
    this.pin = meta.pin || '';
    this.createdAt = meta.createdAt || Date.now();
    this.lastActive = Date.now();
    this.persist = meta.persist !== false;
    this.queue = [];
    this.current = null;
    this.paused = false;
    this.position = 0;
    this.duration = 0;
    this.history = [];
    this.banned = {}; // clientId -> nick
    this.settings = { ...DEFAULT_SETTINGS };
    this.skipVoters = new Set(); // runtime เท่านั้น
    this.users = new Map();      // runtime: clientId -> {nick, conns}
    this.lastAction = new Map(); // rate limit
    this._saveTimer = null;
    this.load();
  }

  /* ---------- เก็บ/โหลด ---------- */
  load() {
    try {
      if (!this.file) throw new Error('no file');
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j.meta) {
        this.hostToken = j.meta.hostToken || this.hostToken;
        this.pin = j.meta.pin || '';
        this.createdAt = j.meta.createdAt || this.createdAt;
        this.lastActive = j.meta.lastActive || this.lastActive;
      }
      this.queue = Array.isArray(j.queue) ? j.queue : [];
      this.history = Array.isArray(j.history) ? j.history.slice(0, 100) : [];
      this.banned = j.banned && typeof j.banned === 'object' ? j.banned : {};
      this.settings = { ...DEFAULT_SETTINGS, ...(j.settings || {}) };
      // เพลงที่กำลังเล่นตอนปิดเครื่อง → ให้กลับมาเล่นต่อเป็นเพลงแรก
      if (j.current && j.current.videoId) {
        this.queue.unshift({ ...j.current, resume: Math.floor(j.position || 0) });
      }
    } catch {
      /* ไม่มีไฟล์ = เริ่มใหม่ */
    }
    if (!this.current && this.queue.length) this.advance(false);
  }

  deleteFile() {
    if (!this.file) return;
    clearTimeout(this._saveTimer);
    try { fs.unlinkSync(this.file); } catch { /* ไม่มีไฟล์ */ }
  }

  /** กู้ห้องจากสำเนาที่เครื่องเจ้าของห้องเก็บไว้ (กรณีเซิร์ฟเวอร์ฟรีหลับแล้วความจำหาย) */
  restoreFrom(snap) {
    const okItem = (q) => q && /^[\w-]{11}$/.test(q.videoId || '');
    const fix = (q) => ({
      id: clip(q.id, 20) || uid(), videoId: q.videoId, title: clip(q.title, 140) || 'ไม่ทราบชื่อเพลง', channel: clip(q.channel, 80),
      thumb: `https://i.ytimg.com/vi/${q.videoId}/mqdefault.jpg`, duration: Number.isFinite(+q.duration) && +q.duration > 0 ? Math.round(+q.duration) : null,
      by: clip(q.by, 20) || 'ไม่ระบุชื่อ', clientId: clip(q.clientId, 40), addedAt: +q.addedAt || Date.now(),
    });
    this.queue = (Array.isArray(snap.queue) ? snap.queue : []).filter(okItem).slice(0, 300).map(fix);
    this.history = (Array.isArray(snap.history) ? snap.history : []).filter(okItem).slice(0, 30).map(fix);
    if (snap.current && okItem(snap.current)) this.queue.unshift({ ...fix(snap.current), resume: Math.max(0, Math.floor(+snap.position || 0)) });
    if (snap.settings && typeof snap.settings === 'object') this.updateSettings(snap.settings, true);
    this.current = null;
    if (this.queue.length) this.advance(false);
    this.changed();
  }

  save() {
    this.lastActive = Date.now();
    if (!this.file || !this.persist) return;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 400);
  }

  saveNow() {
    clearTimeout(this._saveTimer);
    if (!this.file || !this.persist) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const data = {
        queue: this.queue,
        current: this.current,
        position: this.position,
        history: this.history,
        banned: this.banned,
        settings: this.settings,
        meta: { code: this.code, hostToken: this.hostToken, pin: this.pin, createdAt: this.createdAt, lastActive: this.lastActive },
      };
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('บันทึกไม่สำเร็จ:', e.message);
    }
  }

  /* ---------- ผู้ใช้ออนไลน์ ---------- */
  connect(clientId, nick, role) {
    this.lastActive = Date.now();
    if (role !== 'guest' || !clientId) return;
    const u = this.users.get(clientId) || { nick: '', conns: 0 };
    u.conns++;
    if (nick) u.nick = clip(nick, 20);
    this.users.set(clientId, u);
    this.broadcastState();
  }
  disconnect(clientId, role) {
    if (role !== 'guest' || !clientId) return;
    const u = this.users.get(clientId);
    if (!u) return;
    u.conns--;
    if (u.conns <= 0) {
      this.users.delete(clientId);
      if (this.skipVoters.delete(clientId)) this.checkSkipVotes();
    }
    this.broadcastState();
  }
  touchUser(clientId, nick) {
    const u = this.users.get(clientId);
    if (u && nick && u.nick !== clip(nick, 20)) {
      u.nick = clip(nick, 20);
      this.broadcastState();
    }
  }

  rateLimit(key, ms) {
    const now = Date.now();
    const last = this.lastAction.get(key) || 0;
    if (now - last < ms) return false;
    this.lastAction.set(key, now);
    if (this.lastAction.size > 2000) this.lastAction.clear();
    return true;
  }

  /* ---------- มุมมองส่งให้หน้าจอ ---------- */
  skipNeeded() {
    const t = this.settings.skipVotes;
    if (!t) return 0;
    return Math.max(1, Math.min(t, this.users.size));
  }

  snapshot() {
    return {
      serverTime: Date.now(),
      current: this.current,
      paused: this.paused,
      position: this.position,
      duration: this.duration,
      queue: this.queue,
      history: this.history.slice(0, 30),
      settings: this.settings,
      skip: { votes: this.skipVoters.size, needed: this.skipNeeded(), voters: [...this.skipVoters] },
      users: [...this.users.entries()].map(([id, u]) => ({ id, nick: u.nick })),
      banned: Object.entries(this.banned).map(([id, nick]) => ({ id, nick })),
    };
  }

  broadcastState() {
    this.emit('state', this.snapshot());
  }

  changed() {
    this.save();
    this.broadcastState();
  }

  /* ---------- คิว ---------- */
  pendingOf(clientId) {
    return this.queue.filter((q) => q.clientId === clientId).length;
  }

  /** แทรกเพลงตามหลัก "คนละเพลงวนกันไป" โดยไม่ไปรื้อลำดับที่เจ้าของจัดเอง */
  insertFair(item) {
    const s = this.settings;
    if (!s.fairQueue) {
      this.queue.push(item);
      return;
    }
    const n = this.pendingOf(item.clientId); // รอบของเพลงใหม่ (เริ่มที่ 0)
    const counts = new Map();
    let lastMine = -1;
    let at = this.queue.length;
    for (let i = 0; i < this.queue.length; i++) {
      const q = this.queue[i];
      const round = counts.get(q.clientId) || 0;
      counts.set(q.clientId, round + 1);
      if (q.clientId === item.clientId) lastMine = i;
      if (round > n && at === this.queue.length) at = i;
    }
    at = Math.max(at, lastMine + 1);
    this.queue.splice(at, 0, item);
  }

  /**
   * เพิ่มเพลง — คืน {ok, item} หรือ {ok:false, error, message}
   */
  add({ clientId, nick, videoId, title, channel, thumb, duration }, isHost) {
    const s = this.settings;
    if (!clientId) return { ok: false, error: 'bad_client', message: 'ไม่พบรหัสอุปกรณ์' };
    if (this.banned[clientId]) return { ok: false, error: 'banned', message: 'คุณถูกเจ้าของห้องพักสิทธิ์ขอเพลง' };
    if (!/^[\w-]{11}$/.test(videoId || '')) return { ok: false, error: 'bad_video', message: 'ลิงก์/รหัสวิดีโอไม่ถูกต้อง' };
    if (!this.rateLimit('add:' + clientId, 300)) return { ok: false, error: 'slow_down', message: 'ช้าหน่อย กดรัวเกินไป' };
    if (this.queue.length >= s.maxQueue) return { ok: false, error: 'full', message: 'คิวเต็มแล้ว (' + s.maxQueue + ' เพลง)' };
    if (!isHost && s.perPersonLimit && this.pendingOf(clientId) >= s.perPersonLimit) {
      return { ok: false, error: 'limit', message: `ขอได้คนละ ${s.perPersonLimit} เพลงในคิว รอให้เพลงของคุณเล่นก่อนนะ` };
    }
    if (!s.allowDuplicates && (this.queue.some((q) => q.videoId === videoId) || (this.current && this.current.videoId === videoId))) {
      return { ok: false, error: 'duplicate', message: 'เพลงนี้อยู่ในคิวแล้ว' };
    }
    const dur = Number.isFinite(+duration) && +duration > 0 ? Math.round(+duration) : null;
    if (!isHost && s.maxDurationMin && dur && dur > s.maxDurationMin * 60) {
      return { ok: false, error: 'too_long', message: `เพลงยาวเกิน ${s.maxDurationMin} นาที` };
    }
    const item = {
      id: uid(),
      videoId,
      title: clip(title, 140) || 'ไม่ทราบชื่อเพลง',
      channel: clip(channel, 80),
      thumb: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      duration: dur,
      by: clip(nick, 20) || 'ไม่ระบุชื่อ',
      clientId,
      addedAt: Date.now(),
    };
    this.touchUser(clientId, nick);
    if (!this.current) {
      this.current = item;
      this.startCurrent();
    } else {
      this.insertFair(item);
    }
    this.changed();
    return { ok: true, item };
  }

  startCurrent() {
    this.paused = false;
    this.position = this.current && this.current.resume ? this.current.resume : 0;
    if (this.current) delete this.current.resume;
    this.duration = (this.current && this.current.duration) || 0;
    this.skipVoters.clear();
  }

  /** ไปเพลงถัดไป */
  advance(broadcast = true) {
    if (this.current) {
      this.history.unshift({ ...this.current, playedAt: Date.now() });
      this.history = this.history.slice(0, 100);
    }
    this.current = this.queue.shift() || null;
    if (this.current) this.startCurrent();
    else {
      this.paused = false;
      this.position = 0;
      this.duration = 0;
      this.skipVoters.clear();
    }
    if (broadcast) this.changed();
  }

  remove(id, clientId, isHost) {
    const i = this.queue.findIndex((q) => q.id === id);
    if (i < 0) return { ok: false, error: 'not_found', message: 'ไม่พบเพลงนี้แล้ว' };
    if (!isHost && this.queue[i].clientId !== clientId) return { ok: false, error: 'forbidden', message: 'ลบได้เฉพาะเพลงที่คุณขอ' };
    this.queue.splice(i, 1);
    this.changed();
    return { ok: true };
  }

  move(id, to) {
    const i = this.queue.findIndex((q) => q.id === id);
    if (i < 0) return { ok: false, error: 'not_found' };
    const [it] = this.queue.splice(i, 1);
    let at = i;
    if (to === 'top') at = 0;
    else if (to === 'up') at = Math.max(0, i - 1);
    else if (to === 'down') at = Math.min(this.queue.length, i + 1);
    else if (to === 'bottom') at = this.queue.length;
    this.queue.splice(at, 0, it);
    this.changed();
    return { ok: true };
  }

  reorder(ids) {
    if (!Array.isArray(ids)) return { ok: false };
    const map = new Map(this.queue.map((q) => [q.id, q]));
    const next = ids.map((id) => map.get(id)).filter(Boolean);
    for (const q of this.queue) if (!ids.includes(q.id)) next.push(q);
    this.queue = next;
    this.changed();
    return { ok: true };
  }

  playNow(id) {
    const i = this.queue.findIndex((q) => q.id === id);
    if (i < 0) return { ok: false, error: 'not_found' };
    const [it] = this.queue.splice(i, 1);
    this.queue.unshift(it);
    this.advance();
    return { ok: true };
  }

  clearQueue() {
    this.queue = [];
    this.changed();
  }

  /* ---------- ข้าม / โหวต ---------- */
  skipByHost() {
    if (!this.current) return { ok: false, error: 'nothing' };
    this.advance();
    return { ok: true, skipped: true };
  }

  voteSkip(clientId) {
    if (!this.current) return { ok: false, error: 'nothing', message: 'ไม่มีเพลงที่กำลังเล่น' };
    if (this.current.clientId === clientId) return this.skipByHost(); // เจ้าของเพลงข้ามเพลงตัวเองได้
    if (!this.settings.skipVotes) return { ok: false, error: 'disabled', message: 'ปิดการโหวตข้ามไว้ ให้เจ้าของห้องเป็นคนข้าม' };
    if (this.skipVoters.has(clientId)) {
      this.skipVoters.delete(clientId); // กดซ้ำ = ยกเลิกโหวต
      this.broadcastState();
      return { ok: true, voted: false };
    }
    this.skipVoters.add(clientId);
    const skipped = this.checkSkipVotes();
    if (!skipped) this.broadcastState();
    return { ok: true, voted: true, skipped };
  }

  checkSkipVotes() {
    const need = this.skipNeeded();
    if (this.current && need && this.skipVoters.size >= need) {
      this.emit('toast', { text: `โหวตข้าม "${this.current.title}" ผ่านแล้ว` });
      this.advance();
      return true;
    }
    return false;
  }

  /* ---------- ควบคุมตัวเล่น ---------- */
  control(action, value) {
    if (action === 'pause') this.paused = true;
    else if (action === 'resume') this.paused = false;
    else if (action === 'toggle') this.paused = !this.paused;
    else if (action === 'volume') this.settings.volume = Math.max(0, Math.min(100, Math.round(+value || 0)));
    else return { ok: false, error: 'bad_action' };
    this.changed();
    return { ok: true };
  }

  /** เหตุการณ์จากตัวเล่นบนหน้า host */
  playerEvent({ type, id, position, duration, code }) {
    if (type === 'pos') {
      if (this.current && this.current.id === id) {
        this.position = Math.max(0, +position || 0);
        if (duration > 0) this.duration = +duration;
        this.emit('pos', { id, position: this.position, duration: this.duration, serverTime: Date.now() });
        this.save();
      }
      return { ok: true };
    }
    if (!this.current || this.current.id !== id) return { ok: true, ignored: true };
    if (type === 'ended') {
      this.advance();
    } else if (type === 'error') {
      const reasons = { 100: 'ไม่พบวิดีโอ/ถูกลบ', 101: 'เจ้าของวิดีโอไม่อนุญาตให้เล่นนอก YouTube', 150: 'เจ้าของวิดีโอไม่อนุญาตให้เล่นนอก YouTube', 5: 'เล่นวิดีโอนี้ไม่ได้', 2: 'รหัสวิดีโอไม่ถูกต้อง' };
      this.emit('toast', { text: `ข้าม "${this.current.title}" — ${reasons[code] || 'เล่นไม่ได้ (รหัส ' + code + ')'}`, kind: 'error' });
      this.advance();
    }
    return { ok: true };
  }

  /* ---------- ตั้งค่า / เตะ ---------- */
  updateSettings(patch, silent) {
    const s = this.settings;
    const num = (v, min, max, d) => (Number.isFinite(+v) ? Math.max(min, Math.min(max, Math.round(+v))) : d);
    if ('perPersonLimit' in patch) s.perPersonLimit = num(patch.perPersonLimit, 0, 50, s.perPersonLimit);
    if ('skipVotes' in patch) s.skipVotes = num(patch.skipVotes, 0, 20, s.skipVotes);
    if ('maxQueue' in patch) s.maxQueue = num(patch.maxQueue, 1, 500, s.maxQueue);
    if ('maxDurationMin' in patch) s.maxDurationMin = num(patch.maxDurationMin, 0, 600, s.maxDurationMin);
    if ('volume' in patch) s.volume = num(patch.volume, 0, 100, s.volume);
    for (const k of ['fairQueue', 'allowDuplicates', 'allowShouts']) if (k in patch) s[k] = !!patch[k];
    if (silent) return { ok: true };
    this.checkSkipVotes();
    this.changed();
    return { ok: true };
  }

  kick(clientId) {
    if (!clientId) return { ok: false };
    const nick = (this.users.get(clientId) || {}).nick || (this.queue.find((q) => q.clientId === clientId) || {}).by || 'ไม่ทราบชื่อ';
    this.banned[clientId] = nick;
    this.queue = this.queue.filter((q) => q.clientId !== clientId);
    this.skipVoters.delete(clientId);
    this.emit('kicked', { clientId });
    this.changed();
    return { ok: true };
  }
  unban(clientId) {
    if (clientId === '*') this.banned = {};
    else delete this.banned[clientId];
    this.changed();
    return { ok: true };
  }
}

module.exports = { Party, DEFAULT_SETTINGS, clip };
