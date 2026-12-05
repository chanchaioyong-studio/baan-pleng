(function () {
  const { el, icon, api, toast, fmtTime } = YJ;
  const $ = (id) => document.getElementById(id);

  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const TOUCH = matchMedia('(hover: none)').matches;
  const CAN_FS = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  const ONLINE_ROOM = YJ.room !== 'HOME';
  const SNAP_KEY = 'snap.' + YJ.room;

  let S = null;
  let info = null;
  let player = null;
  let ytReady = false;
  let loadedId = null;
  let unlocked = false;
  let lastCmd = 0;            // เวลาที่เราสั่งตัวเล่นเอง (กันสับสนกับอีเวนต์จากตัวเล่น)
  let posBase = { position: 0, at: Date.now() };
  let joinUrl = '';
  let tapTimer = null;
  let conn = null;
  let panel = 'queue';        // 'queue' | 'search'
  let wakeLock = null;
  let wantAwake = false;

  /* ---------- เริ่ม: ตรวจห้อง / สิทธิ์ ---------- */
  async function start() {
    info = await api('/api/info');
    if (info.status === 404) return roomMissing();
    if (!info.ok && info.status === 0) { toast(info.message, 'error'); setTimeout(start, 4000); return; }
    // โหมดในบ้าน: YouTube ปฏิเสธการฝังหลายคลิปถ้าหน้าเว็บเปิดผ่านเลข IP → ใช้ localhost
    const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname);
    if (isIp && info.isHost && info.isLocal) { location.replace(`http://localhost:${location.port || 80}${location.pathname}`); return; }
    if (!info.isHost) return gate();
    if (ONLINE_ROOM) YJ.rememberRoom(YJ.room);
    boot();
  }

  /** ห้องไม่อยู่บนเซิร์ฟเวอร์ (เช่น เซิร์ฟเวอร์ฟรีหลับแล้วตื่นใหม่) → เจ้าของห้องกู้คืนจากสำเนาในเครื่อง */
  async function tryRestore() {
    const key = YJ.getHostKey();
    if (!ONLINE_ROOM || !key) return false;
    let snap = {};
    try { snap = JSON.parse(YJ.ls.get(SNAP_KEY, '{}')); } catch {}
    const r = await api('/api/rooms/restore', { code: YJ.room, hostKey: key, snapshot: snap, pin: snap.pin || '' });
    return r.ok;
  }
  async function roomMissing() {
    if (await tryRestore()) { toast('กู้ห้องกลับมาแล้ว ✓'); return start(); }
    document.body.append(el('div', { class: 'modal-back' }, el('div', { class: 'modal' },
      el('h2', { text: 'ไม่พบห้องนี้' }),
      el('p', { text: 'ห้องอาจหมดอายุแล้ว หรือถูกปิดไป — สร้างห้องใหม่ได้เลย' }),
      el('div', { class: 'row' }, el('a', { class: 'btn primary', style: 'flex:1', href: '/start', text: 'สร้างห้องใหม่' })))));
  }

  function gate() {
    const pinInput = el('input', { class: 'text-input', type: 'password', inputmode: 'numeric', placeholder: 'PIN เจ้าของห้อง', autocomplete: 'off' });
    const form = el('form', { class: 'modal', onsubmit: async (e) => {
      e.preventDefault();
      const r = await api('/api/host-login', { pin: pinInput.value });
      if (r.ok) { YJ.setHostKey(r.hostKey); location.reload(); } else toast(r.message || 'PIN ไม่ถูกต้อง', 'error');
    } },
      el('h2', { text: 'หน้านี้สำหรับเจ้าของห้อง' }),
      el('p', { text: info.pinEnabled
        ? 'ใส่ PIN ของห้องเพื่อเปิดเพลงและควบคุมคิวจากเครื่องนี้'
        : ONLINE_ROOM ? 'เปิดได้เฉพาะเครื่องที่สร้างห้อง (ห้องนี้ไม่ได้ตั้ง PIN ไว้)' : 'ให้เปิดหน้านี้บนเครื่อง PC ที่รันโปรแกรม (http://localhost:' + info.port + '/host) หรือตั้ง hostPin ในไฟล์ config.json' }),
      info.pinEnabled ? el('div', { class: 'field' }, pinInput) : null,
      el('div', { class: 'row' },
        el('a', { class: 'btn', href: YJ.roomPath || '/', text: 'ไปหน้าขอเพลง' }),
        info.pinEnabled ? el('button', { class: 'btn primary', style: 'flex:1', type: 'submit', text: 'เข้าสู่ระบบ' }) : null));
    document.body.append(el('div', { class: 'modal-back' }, form));
  }

  /* ---------- เริ่มทำงาน ---------- */
  function boot() {
    document.body.classList.toggle('ios', IOS);
    document.body.classList.toggle('touch', TOUCH);
    renderJoin();
    renderIdle();
    renderNp();
    renderPanel();
    renderTap();
    renderHint();
    conn = YJ.connect({
      role: 'host',
      onState: applyState,
      onPos: (p) => { if (S && S.current && S.current.id === p.id) posBase = { position: p.position, at: Date.now() }; },
      onToast: (t) => toast(t.text, t.kind),
      onReact: (r) => YJ.floatReaction($('floaters'), r.emoji, r.nick),
      onShout: showShout,
      onStatus: (ok) => { if (!ok) scheduleCheck(); },
    });
    document.addEventListener('click', unlock, { capture: true });
    document.addEventListener('visibilitychange', onVisible);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) && !ONLINE_ROOM) {
      toast(`เปิดผ่านเลข IP อาจทำให้บางเพลงเล่นไม่ได้ — ลองเปิด http://${info.hostname}:${location.port}/host แทน`, 'error');
    }
    loadYT();
    setInterval(reportPos, 2000);
    setInterval(tick, 500);
  }

  function unlock() {
    if (!wantAwake) { wantAwake = true; keepAwake(); }
    if (unlocked) return;
    unlocked = true;
    $('tap').classList.add('hidden');
    renderIdle();
    if (player && S && S.current && !S.paused) cmd(() => player.playVideo());
  }

  // การเชื่อมต่อหลุด → เช็กว่าห้องยังอยู่ไหม (เซิร์ฟเวอร์ฟรีอาจหลับไปแล้วตื่นใหม่ ความจำหาย)
  let checkTimer = null;
  function scheduleCheck() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(async () => {
      const r = await api('/api/info');
      if (r.status === 404 && (await tryRestore())) { toast('เซิร์ฟเวอร์เพิ่งตื่น — กู้คิวกลับมาแล้ว ✓'); conn.reconnect(); }
      else if (r.ok) conn.reconnect();
      else scheduleCheck();
    }, 4000);
  }

  /* ---------- จอไม่ดับ (Wake Lock) ---------- */
  async function keepAwake() {
    if (!('wakeLock' in navigator)) { renderHint(); return; }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; renderHint(); });
    } catch { wakeLock = null; }
    renderHint();
  }
  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    if (wantAwake && !wakeLock) keepAwake();
    // กลับมาที่แอปแล้ว: iOS อาจหยุดวิดีโอไปเอง → เล่นต่อถ้าห้องไม่ได้สั่งหยุด
    setTimeout(() => {
      if (!player || !S || !S.current || S.paused) return;
      let st = -1;
      try { st = player.getPlayerState(); } catch {}
      if (st !== 1 && st !== 3) {
        cmd(() => player.playVideo());
        setTimeout(() => { try { if (player.getPlayerState() !== 1) $('tap').classList.remove('hidden'); } catch {} }, 1500);
      }
    }, 400);
    if (conn) conn.reconnect();
  }

  function renderHint() {
    const box = $('hint');
    if (!TOUCH || YJ.ls.get('hintClosed') === '1') { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const awake = wakeLock ? '🔆 จอไม่ดับ: เปิดอยู่' : 'wakeLock' in navigator ? '🔅 แตะหน้าจอ 1 ครั้งเพื่อกันจอดับ' : '🔅 เครื่องนี้กันจอดับให้ไม่ได้ — ตั้ง "ล็อกอัตโนมัติ: ไม่ใช้" ในการตั้งค่า';
    box.replaceChildren(
      el('div', { style: 'flex:1;min-width:0' },
        el('b', { text: awake }),
        el('div', { text: IOS
          ? 'เปิดหน้านี้ค้างไว้ อย่าล็อกจอหรือสลับไปแอปอื่น — iPhone จะหยุดวิดีโอเอง (ข้อจำกัดของ iOS) แนะนำใช้แอป Opera · แนะนำเสียบชาร์จ + ต่อลำโพงบลูทูธ · ปรับเสียงด้วยปุ่มข้างเครื่อง'
          : 'เปิดหน้านี้ค้างไว้ ถ้าจอดับหรือสลับแอป มือถือบางรุ่นจะหยุดวิดีโอ · แนะนำเสียบชาร์จ' })),
      el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'ปิดคำแนะนำ', onclick: () => { YJ.ls.set('hintClosed', '1'); renderHint(); } }, icon('close', 14)));
  }

  /* ---------- YouTube IFrame API ---------- */
  function loadYT() {
    window.onYouTubeIframeAPIReady = () => {
      player = new YT.Player('player', {
        width: '100%', height: '100%',
        // origin = โดเมนจริงของหน้าเว็บ (https://xxx.onrender.com หรือ http://localhost:3000) — ห้ามเป็นเลข IP
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3, origin: location.origin, enablejsapi: 1 },
        events: {
          onReady: () => { ytReady = true; if (S) syncPlayer(); },
          onStateChange: onPlayerState,
          onError: (e) => { if (S && S.current) api('/api/player', { type: 'error', id: S.current.id, code: e.data }); },
        },
      });
    };
    const s = el('script', { src: 'https://www.youtube.com/iframe_api' });
    s.onerror = () => toast('โหลดตัวเล่น YouTube ไม่ได้ — เช็กอินเทอร์เน็ตของเครื่องนี้', 'error');
    document.head.append(s);
  }

  function cmd(fn) {
    lastCmd = Date.now();
    try { fn(); } catch { /* ตัวเล่นยังไม่พร้อม */ }
  }

  function onPlayerState(e) {
    const st = e.data;
    if (st === 1) { unlocked = true; $('tap').classList.add('hidden'); clearTimeout(tapTimer); renderIdle(); }
    if (!S || !S.current) return;
    if (st === 0) { api('/api/player', { type: 'ended', id: S.current.id }); return; }
    if (document.hidden) return; // iOS หยุดวิดีโอตอนพับจอ — ไม่นับเป็นการกดหยุด
    if (Date.now() - lastCmd < 1200) return;
    if (st === 2 && !S.paused) api('/api/control', { action: 'pause' });
    if (st === 1 && S.paused) api('/api/control', { action: 'resume' });
  }

  function syncPlayer() {
    if (!ytReady || !player || !S) return;
    const c = S.current;
    if (!IOS) cmd(() => player.setVolume(S.settings.volume));
    if (!c) {
      if (loadedId) { cmd(() => player.stopVideo()); loadedId = null; }
      return;
    }
    if (loadedId !== c.id) {
      loadedId = c.id;
      const startAt = S.position > 3 ? Math.floor(S.position) : 0;
      cmd(() => player.loadVideoById({ videoId: c.videoId, startSeconds: startAt }));
      if (S.paused) setTimeout(() => cmd(() => player.pauseVideo()), 600);
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        // ผ่านไป 3 วิแล้วยังไม่เล่น = เบราว์เซอร์บล็อกการเล่นอัตโนมัติ (เจอบ่อยบน iPhone) → ให้แตะเริ่ม
        let st = -1;
        try { st = player.getPlayerState(); } catch {}
        if ((st === -1 || st === 5 || (st === 2 && !document.hidden)) && !S.paused) $('tap').classList.remove('hidden');
      }, 3000);
      return;
    }
    let st = -1;
    try { st = player.getPlayerState(); } catch {}
    if (S.paused && st === 1) cmd(() => player.pauseVideo());
    else if (!S.paused && st === 2) cmd(() => player.playVideo());
  }

  function reportPos() {
    if (!ytReady || !player || !S || !S.current) return;
    let st, t, d;
    try { st = player.getPlayerState(); t = player.getCurrentTime(); d = player.getDuration(); } catch { return; }
    if (st !== 1 && st !== 2) return;
    posBase = { position: t, at: Date.now() };
    api('/api/player', { type: 'pos', id: S.current.id, position: t, duration: d });
  }

  /* ---------- วาดหน้าจอ ---------- */
  function currentPos() {
    if (!S || !S.current) return 0;
    return posBase.position + (S.paused ? 0 : (Date.now() - posBase.at) / 1000);
  }

  function renderTap() {
    const t = $('tap');
    t.querySelector('.tap-in').replaceChildren(el('div', { class: 'circle' }, icon('play', 44)), 'แตะเพื่อเริ่มเล่น');
    t.onclick = () => { unlocked = true; t.classList.add('hidden'); cmd(() => player && player.playVideo()); };
  }

  function renderIdle() {
    const box = $('idle');
    const show = !S || !S.current;
    box.classList.toggle('hidden', !show);
    if (!show) return;
    box.replaceChildren(
      el('h1', { text: ONLINE_ROOM ? `ห้อง ${YJ.room} — สแกนเพื่อขอเพลง` : 'บ้านเพลง — สแกนเพื่อขอเพลง' }),
      el('div', { class: 'qr-big', id: 'bigQr' }),
      el('div', { class: 'url', text: joinUrl.replace(/^https?:\/\//, '') }),
      el('div', { class: 'hint', text: S && S.queue.length ? 'กำลังเตรียมเพลงถัดไป…' : ONLINE_ROOM ? 'ยังไม่มีเพลงในคิว — ส่งลิงก์ให้เพื่อน หรือกด "ขอเพลง" ด้านล่าง' : 'ยังไม่มีเพลงในคิว — ต่อ Wi-Fi เดียวกันแล้วสแกนได้เลย' }),
      unlocked ? null : el('div', { class: 'hint', style: 'color:#ffd27a' }, TOUCH ? '👆 แตะหน้าจอ 1 ครั้ง เพื่อให้เพลงเล่นอัตโนมัติ' : '🔈 คลิกที่ไหนก็ได้บนหน้านี้ 1 ครั้ง เพื่อให้เสียงเล่นอัตโนมัติ'));
    if (joinUrl) $('bigQr').innerHTML = YJ.qrSvg(joinUrl);
  }

  function chosenLan() {
    const list = info.lan || [];
    if (!list.length) return null;
    const saved = YJ.ls.get('lanAddr');
    return list.find((i) => i.address === saved) || list[0];
  }

  function renderJoin() {
    let lan = null;
    if (info.mode === 'public') joinUrl = (info.publicUrl || location.origin) + YJ.roomPath;
    else {
      lan = chosenLan();
      joinUrl = lan ? lan.url : location.origin + YJ.roomPath;
    }
    const box = $('join');
    const sel = (info.lan || []).length > 1
      ? el('select', { 'aria-label': 'เลือก IP', onchange: (e) => { YJ.ls.set('lanAddr', e.target.value); renderJoin(); renderIdle(); } },
        ...info.lan.map((i) => el('option', { value: i.address, selected: lan && i.address === lan.address, text: `${i.address} (${i.name})` })))
      : null;
    const qr = el('div', { class: 'qr' });
    qr.innerHTML = YJ.qrSvg(joinUrl);
    box.replaceChildren(
      qr,
      el('div', { class: 'jtext' },
        el('div', { class: 't' }, ONLINE_ROOM ? el('span', {}, 'ห้อง ', el('span', { class: 'code', text: YJ.room })) : 'สแกนเพื่อขอเพลง'),
        el('div', { class: 'url', text: joinUrl.replace(/^https?:\/\//, '') }),
        el('div', { class: 'meta' },
          navigator.share ? el('button', { class: 'btn sm primary', type: 'button', onclick: shareUrl }, icon('link', 14), 'แชร์ลิงก์') : null,
          el('button', { class: 'btn sm', type: 'button', onclick: copyUrl }, icon('copy', 14), 'คัดลอก'),
          el('span', { id: 'onlineN', text: '' })),
        sel),
      el('div', { class: 'users', id: 'users' }));
    if (!lan && info.mode !== 'public') box.append(el('div', { class: 'muted', style: 'flex-basis:100%;font-size:12.5px', text: '⚠ ไม่พบ IP ของ Wi-Fi — เชื่อมต่อ Wi-Fi ก่อน แล้วรีเฟรชหน้านี้' }));
    renderUsers();
  }
  async function shareUrl() {
    try { await navigator.share({ title: 'บ้านเพลง', text: ONLINE_ROOM ? `มาขอเพลงกัน! ห้อง ${YJ.room}` : 'มาขอเพลงกัน!', url: joinUrl }); } catch { /* ผู้ใช้กดยกเลิก */ }
  }
  async function copyUrl() {
    try { await navigator.clipboard.writeText(joinUrl); toast('คัดลอกลิงก์แล้ว'); } catch { prompt('คัดลอกลิงก์นี้', joinUrl); }
  }

  function renderUsers() {
    const box = $('users');
    if (!box || !S) return;
    const n = $('onlineN');
    if (n) n.textContent = `ออนไลน์ ${S.users.length} คน`;
    box.replaceChildren(...S.users.map((u) => el('span', { class: 'u' }, u.nick || 'ไม่มีชื่อ',
      el('button', { type: 'button', title: 'พักสิทธิ์ขอเพลง', 'aria-label': 'พักสิทธิ์ ' + u.nick, onclick: async () => { if (confirm(`พักสิทธิ์ขอเพลงของ "${u.nick}" ?`)) api('/api/kick', { target: u.id }); } }, icon('close', 12)))));
  }

  let volTimer = null;
  const volInput = el('input', { type: 'range', min: 0, max: 100, value: 100, 'aria-label': 'ระดับเสียง' });
  volInput.addEventListener('input', () => {
    clearTimeout(volTimer);
    volTimer = setTimeout(() => api('/api/control', { action: 'volume', value: volInput.value }), 80);
  });

  function renderNp() {
    const box = $('np');
    const c = S && S.current;
    if (S && document.activeElement !== volInput) volInput.value = S.settings.volume;
    const ctrls = el('div', { class: 'ctrls' },
      IOS ? null : el('div', { class: 'vol' }, icon('volume', 18), volInput),
      el('button', { class: 'ctl main', type: 'button', title: 'หยุด/เล่น', 'aria-label': 'หยุดหรือเล่น', disabled: !c, onclick: () => api('/api/control', { action: 'toggle' }) }, icon(S && S.paused ? 'play' : 'pause', 28)),
      el('button', { class: 'ctl', type: 'button', title: 'ข้ามเพลง', 'aria-label': 'ข้ามเพลง', disabled: !c, onclick: () => api('/api/skip', {}) }, icon('skip', 24)),
      CAN_FS ? el('button', { class: 'ctl', type: 'button', title: 'เต็มจอ', 'aria-label': 'เต็มจอ', onclick: toggleFs }, icon('fullscreen', 22)) : null);
    if (!c) {
      box.replaceChildren(el('div', { class: 'mid' }, el('div', { class: 'title', text: 'ยังไม่มีเพลงเล่นอยู่' }), el('div', { class: 'by', text: 'เพลงที่เพื่อนขอจะขึ้นที่นี่' })), ctrls);
      return;
    }
    const votes = S.skip.needed ? `· โหวตข้าม ${S.skip.votes}/${S.skip.needed}` : '';
    box.replaceChildren(
      el('div', { class: 'art' }, el('img', { src: c.thumb, alt: '' })),
      el('div', { class: 'mid' },
        el('div', { class: 'title ellipsis', text: c.title }),
        el('div', { class: 'by', text: `ขอโดย ${c.by} ${votes}` }),
        el('div', { class: 'bar' }, el('span', { id: 'hCur', text: '0:00' }), el('div', { class: 'progress' }, el('i', { id: 'hBar' })), el('span', { id: 'hDur', text: '' }))),
      ctrls);
    tick();
  }

  function tick() {
    const bar = $('hBar');
    if (!bar || !S || !S.current) return;
    const p = currentPos();
    const d = S.duration || S.current.duration || 0;
    bar.style.width = d ? Math.min(100, (p / d) * 100) + '%' : '0%';
    $('hCur').textContent = fmtTime(Math.min(p, d || p));
    $('hDur').textContent = d ? fmtTime(d) : '';
  }

  function toggleFs() {
    const w = $('playerWrap');
    if (document.fullscreenElement) document.exitFullscreen();
    else w.requestFullscreen && w.requestFullscreen().catch(() => {});
  }

  /* ---------- แผงขวา: คิว / ขอเพลง ---------- */
  function renderPanel() {
    const q = S ? S.queue : [];
    $('qhead').replaceChildren(
      el('div', { class: 'seg' },
        el('button', { type: 'button', class: panel === 'queue' ? 'on' : '', onclick: () => { panel = 'queue'; renderPanel(); } }, icon('list', 16), `คิว${q.length ? ' ' + q.length : ''}`),
        el('button', { type: 'button', class: panel === 'search' ? 'on' : '', onclick: () => { panel = 'search'; renderPanel(); setTimeout(() => $('hq') && $('hq').focus(), 50); } }, icon('plus', 16), 'ขอเพลง')),
      el('div', { class: 'tools' },
        q.length && panel === 'queue' ? el('button', { class: 'icon-btn danger', type: 'button', title: 'ล้างคิว', 'aria-label': 'ล้างคิว', onclick: () => { if (confirm('ล้างคิวทั้งหมด?')) api('/api/clear', {}); } }, icon('trash', 18)) : null,
        el('button', { class: 'icon-btn', type: 'button', title: 'ตั้งค่า', 'aria-label': 'ตั้งค่า', onclick: openSettings }, icon('gear', 18))));
    $('qsearch').classList.toggle('hidden', panel !== 'search');
    $('qlist').classList.toggle('hidden', panel !== 'queue');
    if (panel === 'search') renderSearch();
    else renderQueue();
  }

  let dragId = null;
  function renderQueue() {
    const list = $('qlist');
    const q = S ? S.queue : [];
    if (!q.length) {
      list.replaceChildren(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🎶' }), 'คิวว่าง ให้เพื่อนสแกน QR หรือกด "ขอเพลง" เพื่อเพิ่มเอง'));
      return;
    }
    list.replaceChildren(...q.map((s, i) => {
      const row = el('div', { class: 'song', draggable: TOUCH ? null : 'true', dataset: { id: s.id } },
        el('div', { class: 'num', text: i + 1 }),
        el('div', { class: 'thumb' }, el('img', { src: s.thumb, alt: '', loading: 'lazy' }), s.duration ? el('span', { class: 'dur', text: fmtTime(s.duration) }) : null),
        el('div', { class: 'info' }, el('div', { class: 'title clamp2', text: s.title }), el('div', { class: 'sub ellipsis' }, el('b', { text: s.by }))),
        el('div', { class: 'acts' },
          i > 0 ? el('button', { class: 'icon-btn sm', title: 'เล่นถัดไป', 'aria-label': 'เล่นถัดไป', onclick: () => api('/api/move', { id: s.id, to: 'top' }) }, icon('top', 15)) : null,
          el('button', { class: 'icon-btn sm', title: 'เล่นเลย', 'aria-label': 'เล่นเลย', onclick: () => api('/api/play-now', { id: s.id }) }, icon('play', 15)),
          el('button', { class: 'icon-btn sm danger', title: 'เอาออก', 'aria-label': 'เอาออก', onclick: () => api('/api/remove', { id: s.id }) }, icon('close', 15))));
      if (!TOUCH) {
        row.addEventListener('dragstart', (e) => { dragId = s.id; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', s.id); } catch {} });
        row.addEventListener('dragend', () => { row.classList.remove('dragging'); list.querySelectorAll('.over').forEach((n) => n.classList.remove('over')); });
        row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('over'); });
        row.addEventListener('dragleave', () => row.classList.remove('over'));
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('over');
          if (!dragId || dragId === s.id) return;
          const ids = S.queue.map((x) => x.id).filter((id) => id !== dragId);
          ids.splice(ids.indexOf(s.id), 0, dragId);
          api('/api/reorder', { ids });
          dragId = null;
        });
      }
      return row;
    }));
  }

  // ช่องค้นหาในหน้าเจ้าของห้อง (มือถือเครื่องเดียวทั้งเปิดเพลงและขอเพลงได้ ไม่ต้องสลับหน้า)
  let sResults = null;
  let sSeq = 0;
  function renderSearch() {
    const box = $('qsearch');
    if (!$('hq')) {
      const input = el('input', { id: 'hq', class: 'text-input', type: 'search', enterkeyhint: 'search', placeholder: 'ค้นหาเพลง หรือวางลิงก์ YouTube', autocomplete: 'off' });
      box.replaceChildren(
        el('form', { class: 'row', style: 'padding:0 14px 8px', onsubmit: (e) => { e.preventDefault(); doSearch(input.value); } }, input, el('button', { class: 'btn primary', type: 'submit', text: 'ค้นหา' })),
        el('div', { id: 'hres', class: 'hres' }));
    }
    const res = $('hres');
    if (!sResults) { res.replaceChildren(el('div', { class: 'empty', text: 'พิมพ์ชื่อเพลง/ศิลปิน แล้วกดค้นหา' })); return; }
    if (sResults.loading) { res.replaceChildren(el('div', { class: 'empty', text: 'กำลังค้นหา…' })); return; }
    if (!sResults.results.length) { res.replaceChildren(el('div', { class: 'empty', text: sResults.message || 'ไม่พบเพลง ลองคำอื่น หรือวางลิงก์ YouTube' })); return; }
    res.replaceChildren(...sResults.results.map((s) => {
      const inQ = S && (S.queue.some((x) => x.videoId === s.videoId) || (S.current && S.current.videoId === s.videoId));
      const b = el('button', { class: 'icon-btn' + (inQ ? '' : ' add'), type: 'button', 'aria-label': 'เพิ่มเข้าคิว', disabled: inQ }, icon(inQ ? 'check' : 'plus', 18));
      b.onclick = async () => {
        if (!YJ.getNick()) YJ.setNick('เจ้าของห้อง');
        const r = await api('/api/add', { videoId: s.videoId, title: s.title, channel: s.channel, duration: s.duration });
        toast(r.ok ? 'เพิ่มเข้าคิวแล้ว ✓' : r.message || 'เพิ่มไม่สำเร็จ', r.ok ? '' : 'error');
      };
      return el('div', { class: 'song' },
        el('div', { class: 'thumb' }, el('img', { src: s.thumb, alt: '', loading: 'lazy' }), s.duration ? el('span', { class: 'dur', text: fmtTime(s.duration) }) : null),
        el('div', { class: 'info' }, el('div', { class: 'title clamp2', text: s.title }), el('div', { class: 'sub ellipsis', text: s.channel })),
        el('div', { class: 'acts static' }, b));
    }));
  }
  async function doSearch(q) {
    q = String(q || '').trim();
    if (!q) return;
    const seq = ++sSeq;
    sResults = { loading: true };
    renderSearch();
    const r = await api('/api/search?q=' + encodeURIComponent(q));
    if (seq !== sSeq) return;
    sResults = { results: r.results || [], message: r.message };
    renderSearch();
  }

  function showShout(m) {
    const box = $('shout');
    box.classList.remove('hidden');
    const span = el('span', {}, el('b', { text: m.nick || 'ใครสักคน' }), m.text);
    box.replaceChildren(span);
    span.addEventListener('animationend', () => box.classList.add('hidden'));
  }

  /* ---------- ตั้งค่า ---------- */
  function openSettings() {
    if (!S) return;
    const st = S.settings;
    const close = () => back.remove();
    const numSetting = (key, title, desc, min, max) => el('div', { class: 'setting' },
      el('div', {}, el('div', { class: 't', text: title }), el('div', { class: 'd', text: desc })),
      el('input', { class: 'num-input', type: 'number', min, max, value: st[key], inputmode: 'numeric', onchange: (e) => api('/api/settings', { [key]: e.target.value }) }));
    const boolSetting = (key, title, desc) => el('div', { class: 'setting' },
      el('div', {}, el('div', { class: 't', text: title }), el('div', { class: 'd', text: desc })),
      el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: st[key], onchange: (e) => api('/api/settings', { [key]: e.target.checked }) }), el('i')));
    const banned = S.banned || [];
    const pinInput = el('input', { class: 'num-input', style: 'width:110px', type: 'password', inputmode: 'numeric', placeholder: info.pinEnabled ? '••••' : 'ไม่มี', maxlength: 12 });
    const back = el('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } },
      el('div', { class: 'modal' },
        el('div', { class: 'row between' }, el('h2', { text: ONLINE_ROOM ? `ตั้งค่าห้อง ${YJ.room}` : 'ตั้งค่าบ้านเพลง' }), el('button', { class: 'icon-btn', 'aria-label': 'ปิด', onclick: close }, icon('close', 18))),
        numSetting('perPersonLimit', 'ขอได้คนละกี่เพลง', 'จำนวนเพลงที่รอคิวพร้อมกันต่อคน (0 = ไม่จำกัด)', 0, 50),
        boolSetting('fairQueue', 'สลับคิวเท่าเทียม', 'เพลงของแต่ละคนเรียงสลับกันไป ไม่ให้คนเดียวยึดคิว'),
        numSetting('skipVotes', 'จำนวนโหวตข้ามเพลง', 'กี่คนโหวตแล้วข้ามเลย (0 = ปิดโหวต)', 0, 20),
        numSetting('maxDurationMin', 'เพลงยาวสุด (นาที)', 'กันคลิปคอนเสิร์ต/มิกซ์ยาว ๆ (0 = ไม่จำกัด)', 0, 600),
        boolSetting('allowDuplicates', 'อนุญาตเพลงซ้ำในคิว', 'ปิดไว้ = เพลงเดียวกันขอซ้ำไม่ได้'),
        boolSetting('allowShouts', 'ให้เพื่อนส่งข้อความขึ้นจอ', 'ข้อความวิ่งบนจอได้ทุก 8 วินาที'),
        ONLINE_ROOM ? el('div', { class: 'setting' },
          el('div', {}, el('div', { class: 't', text: 'PIN เจ้าของห้อง' }), el('div', { class: 'd', text: 'ไว้ใช้ควบคุมห้องจากเครื่องอื่น (ตัวเลข 4–12 หลัก · เว้นว่างแล้วบันทึก = ลบ PIN)' })),
          el('div', { class: 'row' }, pinInput, el('button', { class: 'btn sm', type: 'button', onclick: async () => {
            const r = await api('/api/set-pin', { pin: pinInput.value.trim() });
            if (r.ok) { info.pinEnabled = r.pinEnabled; saveSnapPin(pinInput.value.trim()); toast(r.pinEnabled ? 'ตั้ง PIN แล้ว' : 'ลบ PIN แล้ว'); } else toast(r.message || 'ตั้ง PIN ไม่ได้', 'error');
          } }, 'บันทึก'))) : null,
        banned.length ? el('div', { style: 'margin-top:14px' },
          el('div', { class: 'muted', style: 'font-size:13px;margin-bottom:6px', text: 'คนที่ถูกพักสิทธิ์' }),
          ...banned.map((b) => el('div', { class: 'row between', style: 'padding:4px 0' }, el('span', { text: b.nick }), el('button', { class: 'btn sm', onclick: async () => { await api('/api/unban', { target: b.id }); close(); } }, 'คืนสิทธิ์')))) : null,
        ONLINE_ROOM ? el('div', { class: 'row', style: 'margin-top:16px' },
          el('a', { class: 'btn sm', href: '/start', text: '+ สร้างห้องใหม่' }),
          el('button', { class: 'btn sm danger', type: 'button', onclick: async () => { if (confirm('ปิดห้องนี้และลบคิวทั้งหมด?')) { await api('/api/close', {}); YJ.ls.set(SNAP_KEY, '{}'); location.href = '/start'; } } }, 'ปิดห้อง')) : null,
        el('div', { class: 'muted', style: 'font-size:12px;margin-top:14px', text:
          (ONLINE_ROOM ? `ห้องจะถูกลบเองถ้าไม่มีคนใช้ ${info.ttlHours} ชั่วโมง · ` : 'ควบคุมจากมือถือได้ถ้าตั้ง PIN ใน config.json · ') +
          `ค้นหาเพลง: ${info.searchSource === 'youtube-api' ? 'YouTube Data API' : 'ไม่ใช้ API key'}` })));
    document.body.append(back);
  }

  /* ---------- สำเนาคิวในเครื่อง (ไว้กู้ห้องถ้าเซิร์ฟเวอร์รีสตาร์ท) ---------- */
  let snapTimer = null;
  function saveSnap() {
    if (!ONLINE_ROOM || !S) return;
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      let old = {};
      try { old = JSON.parse(YJ.ls.get(SNAP_KEY, '{}')); } catch {}
      YJ.ls.set(SNAP_KEY, JSON.stringify({ queue: S.queue, current: S.current, position: S.position, history: S.history.slice(0, 20), settings: S.settings, pin: old.pin || '' }));
    }, 500);
  }
  function saveSnapPin(pin) {
    let old = {};
    try { old = JSON.parse(YJ.ls.get(SNAP_KEY, '{}')); } catch {}
    old.pin = pin;
    YJ.ls.set(SNAP_KEY, JSON.stringify(old));
  }

  /* ---------- รับสถานะ ---------- */
  function applyState(st) {
    const prevId = S && S.current ? S.current.id : null;
    S = st;
    posBase = { position: st.position || 0, at: Date.now() };
    if ((st.current ? st.current.id : null) !== prevId) document.title = st.current ? `▶ ${st.current.title} — บ้านเพลง` : 'บ้านเพลง — เปิดเพลง';
    renderIdle();
    renderNp();
    renderPanel();
    renderUsers();
    syncPlayer();
    saveSnap();
  }

  start();
})();
