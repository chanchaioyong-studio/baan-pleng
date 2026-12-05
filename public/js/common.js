/* ฟังก์ชันที่ใช้ร่วมกันทั้งหน้า host และหน้าแขก */
(function () {
  const YJ = (window.YJ = {});

  /* สร้าง DOM แบบปลอดภัย (ไม่ใช้ innerHTML กับข้อความผู้ใช้) */
  YJ.el = function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  };

  const ICONS = {
    play: '<path d="M8 5v14l11-7z"/>',
    pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
    skip: '<path d="M6 5l9 7-9 7zM17 5h2v14h-2z"/>',
    plus: '<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/>',
    check: '<path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/>',
    close: '<path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z"/>',
    up: '<path d="M12 7 5 14l1.4 1.4L12 9.8l5.6 5.6L19 14z"/>',
    down: '<path d="m12 17 7-7-1.4-1.4-5.6 5.6-5.6-5.6L5 10z"/>',
    top: '<path d="M5 4h14v2H5zm7 4 7 7-1.4 1.4-4.6-4.6V20h-2v-8.2l-4.6 4.6L5 15z"/>',
    search: '<path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>',
    list: '<path d="M3 6h14v2H3zm0 5h14v2H3zm0 5h9v2H3zm13 0v-5l5 2.5z"/>',
    history: '<path d="M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.8-1.3-3.6-2.1V8z"/>',
    gear: '<path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9c-.6.2-1.2.6-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.8 1.7 1L11 21h4l.4-2.9c.6-.2 1.2-.6 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/>',
    volume: '<path d="M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z"/>',
    fullscreen: '<path d="M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z"/>',
    trash: '<path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/>',
    user: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/>',
    note: '<path d="M12 3v10.6A4 4 0 1 0 14 17V7h4V3z"/>',
    chat: '<path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/>',
    link: '<path d="M3.9 12a3.1 3.1 0 0 1 3.1-3.1h4V7H7a5 5 0 0 0 0 10h4v-1.9H7A3.1 3.1 0 0 1 3.9 12zM8 13h8v-2H8zm9-6h-4v1.9h4a3.1 3.1 0 0 1 0 6.2h-4V17h4a5 5 0 0 0 0-10z"/>',
    copy: '<path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z"/>',
    lock: '<path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9z"/>',
  };
  YJ.icon = function (name, size) {
    const s = size || 20;
    const w = document.createElement('span');
    w.className = 'ico';
    w.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="currentColor" aria-hidden="true">${ICONS[name] || ''}</svg>`;
    return w;
  };

  /* ---------- ที่เก็บข้อมูลในเครื่อง ---------- */
  const ls = {
    get(k, d) { try { const v = localStorage.getItem('yj.' + k); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('yj.' + k, v); } catch { /* โหมดส่วนตัว */ } },
  };
  YJ.ls = ls;
  YJ.clientId = (function () {
    let id = ls.get('cid');
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, '').slice(0, 24);
      ls.set('cid', id);
    }
    return id;
  })();
  YJ.getNick = () => ls.get('nick', '');

  /* ---------- ห้อง ---------- */
  // /r/ABCDE = ห้องออนไลน์, / หรือ /host = ห้อง HOME (โหมดในบ้าน)
  const m = /^\/r\/([A-Za-z0-9]{4,8})(\/host)?\/?$/.exec(location.pathname);
  YJ.room = m ? m[1].toUpperCase() : 'HOME';
  YJ.roomPath = YJ.room === 'HOME' ? '' : '/r/' + YJ.room;
  YJ.getHostKey = (code) => ls.get('hostKey.' + (code || YJ.room), '') || (YJ.room === 'HOME' && !code ? ls.get('hostKey', '') : '');
  YJ.setHostKey = (k, code) => ls.set('hostKey.' + (code || YJ.room), k);
  /** ห้องที่เครื่องนี้เป็นเจ้าของ (โชว์ในหน้าแรก) */
  YJ.myRooms = () => { try { return JSON.parse(ls.get('myRooms', '[]')); } catch { return []; } };
  YJ.rememberRoom = (code) => {
    const list = YJ.myRooms().filter((r) => r.code !== code);
    list.unshift({ code, at: Date.now() });
    ls.set('myRooms', JSON.stringify(list.slice(0, 8)));
  };
  /** /api/add → /api/r/CODE/add */
  const roomApi = (p) => (/^\/api\/(rooms|config)/.test(p) || !p.startsWith('/api/') ? p : '/api/r/' + YJ.room + '/' + p.slice(5));
  YJ.roomApi = roomApi;
  YJ.setNick = (n) => ls.set('nick', String(n).trim().slice(0, 20));

  /* ---------- เรียก API ---------- */
  YJ.api = async function (path, body, method) {
    const headers = { 'content-type': 'application/json' };
    const hk = YJ.getHostKey();
    if (hk) headers['x-host-key'] = hk;
    path = roomApi(path);
    const opts = { method: method || (body ? 'POST' : 'GET'), headers };
    if (body) opts.body = JSON.stringify({ clientId: YJ.clientId, nick: YJ.getNick(), ...body });
    try {
      const r = await fetch(path, opts);
      const j = await r.json().catch(() => ({}));
      return { status: r.status, ...j, ok: r.ok && j.ok !== false };
    } catch {
      return { ok: false, status: 0, message: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ — เช็ก Wi-Fi ว่าอยู่วงเดียวกับเครื่องเปิดเพลง' };
    }
  };

  /* ---------- Realtime (SSE) ---------- */
  YJ.connect = function ({ role, onState, onPos, onReact, onShout, onToast, onKicked, onStatus }) {
    let es;
    const open = () => {
      if (es) es.close();
      const q = new URLSearchParams({ cid: YJ.clientId, nick: YJ.getNick(), role });
      const hk = YJ.getHostKey();
      if (hk) q.set('hk', hk);
      es = new EventSource(roomApi('/api/events') + '?' + q);
      es.onopen = () => onStatus && onStatus(true);
      es.onerror = () => onStatus && onStatus(false);
      const on = (name, fn) => fn && es.addEventListener(name, (e) => fn(JSON.parse(e.data)));
      on('state', onState);
      on('pos', onPos);
      on('react', onReact);
      on('shout', onShout);
      on('toast', onToast);
      on('kicked', onKicked);
      on('closed', () => { es.close(); YJ.toast('เจ้าของห้องปิดห้องนี้แล้ว', 'error'); });
    };
    open();
    // มือถือที่พับจอแล้วกลับมา ให้เชื่อมใหม่ทันที
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (!es || es.readyState === 2)) open();
    });
    return { reconnect: open };
  };

  /* ---------- Toast ---------- */
  let toastBox;
  YJ.toast = function (text, kind) {
    if (!toastBox) {
      toastBox = YJ.el('div', { class: 'toasts', 'aria-live': 'polite' });
      document.body.append(toastBox);
    }
    const t = YJ.el('div', { class: 'toast ' + (kind || '') }, text);
    toastBox.append(t);
    setTimeout(() => t.classList.add('out'), 3200);
    setTimeout(() => t.remove(), 3700);
  };

  /* ---------- อื่น ๆ ---------- */
  YJ.fmtTime = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };

  YJ.qrSvg = function (text) {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  };

  YJ.floatReaction = function (container, emoji, nick) {
    const n = YJ.el('div', { class: 'float-react' }, YJ.el('span', { class: 'e', text: emoji }), nick ? YJ.el('span', { class: 'n', text: nick }) : null);
    n.style.left = 8 + Math.random() * 80 + '%';
    container.append(n);
    setTimeout(() => n.remove(), 4200);
  };

  YJ.REACTIONS = ['🔥', '❤️', '👏', '🎉', '😂', '🕺'];

  /* ---------- โดเนทกาแฟคนทำเว็บ ---------- */
  const DONATE_MSG = 'เสียงเพลงขับเคลื่อนด้วยใจ... แต่คนทำเว็บขับเคลื่อนด้วยคาเฟอีน 😵‍💫☕️ ใครใจดีช่วยสมทบทุนค่ากาแฟได้นะงับ 🙏✨';

  YJ.openDonate = function () {
    if (document.getElementById('donateModal')) return;
    const close = () => {
      back.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const closeBtn = YJ.el('button', { type: 'button', class: 'icon-btn donate-close', 'aria-label': 'ปิด', onclick: close }, YJ.icon('close', 18));
    const mobile = /iP(hone|ad|od)|Android|Mobile/i.test(navigator.userAgent);
    const back = YJ.el('div', {
      id: 'donateModal', class: 'modal-back', role: 'presentation',
      onclick: (e) => { if (e.target === back) close(); },
    },
      YJ.el('div', { class: 'modal donate-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'donateMsg' },
        YJ.el('div', { class: 'donate-head' }, closeBtn),
        YJ.el('p', { id: 'donateMsg', class: 'donate-msg', text: DONATE_MSG }),
        YJ.el('div', { class: 'donate-qr-wrap' },
          YJ.el('img', { src: '/img/donate-qr.jpg', alt: 'QR โดเนท บอร์นทูบีท', width: '260', height: '296' })),
        YJ.el('p', { class: 'donate-save-hint' + (mobile ? ' on' : ''), text: 'กดค้างที่รูปเพื่อบันทึก QR' })));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    closeBtn.focus();
  };

  YJ.donateButton = function () {
    return YJ.el('button', {
      type: 'button', class: 'donate-link', 'aria-label': 'เลี้ยงกาแฟคนทำเว็บ',
      onclick: (e) => { e.preventDefault(); YJ.openDonate(); },
    }, '☕ เลี้ยงกาแฟคนทำเว็บ');
  };

  YJ.bindDonate = function () {
    document.querySelectorAll('#donateBtn, [data-donate]').forEach((b) => {
      if (b.dataset.donateBound) return;
      b.dataset.donateBound = '1';
      b.addEventListener('click', (e) => { e.preventDefault(); YJ.openDonate(); });
    });
  };
  YJ.bindDonate();
})();
