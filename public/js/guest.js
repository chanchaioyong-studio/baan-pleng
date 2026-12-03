(function () {
  const { el, icon, api, toast, fmtTime } = YJ;
  const $ = (id) => document.getElementById(id);

  let S = null;            // สถานะล่าสุดจากเซิร์ฟเวอร์
  let isHost = false;
  let tab = 'search';
  let lastResults = null;
  let posBase = { position: 0, at: Date.now() };
  let conn;
  let info = { pinEnabled: false };

  $('logo').append(icon('note', 20));
  $('searchIcon').append(icon('search', 20));

  /* ---------- ชื่อเล่น ---------- */
  function askNick(required) {
    return new Promise((resolve) => {
      const input = el('input', { class: 'text-input', maxlength: 20, placeholder: 'เช่น ตุ๊ก, Yong, น้องบอส', value: YJ.getNick(), autocomplete: 'off', enterkeyhint: 'done' });
      const done = () => {
        const v = input.value.trim();
        if (!v) { input.focus(); return; }
        YJ.setNick(v);
        back.remove();
        renderHeader();
        if (conn) conn.reconnect();
        resolve(v);
      };
      const back = el('div', { class: 'modal-back' },
        el('form', { class: 'modal', onsubmit: (e) => { e.preventDefault(); done(); } },
          el('h2', { text: required ? 'ยินดีต้อนรับสู่บ้านเพลง 🎶' : 'เปลี่ยนชื่อเล่น' }),
          el('p', { text: 'ใส่ชื่อเล่นให้เพื่อน ๆ รู้ว่าใครขอเพลงไหน' }),
          el('div', { class: 'field' }, input),
          el('div', { class: 'row' },
            required ? null : el('button', { type: 'button', class: 'btn', onclick: () => { back.remove(); resolve(YJ.getNick()); }, text: 'ยกเลิก' }),
            el('button', { type: 'submit', class: 'btn primary', style: 'flex:1', text: 'เข้าร่วม' }))));
      document.body.append(back);
      setTimeout(() => input.focus(), 50);
    });
  }

  function renderHeader() {
    const n = YJ.getNick();
    const b = $('nickBtn');
    b.replaceChildren(icon('user', 16), el('span', { class: 't', text: n || 'ตั้งชื่อ' }));
    b.onclick = () => askNick(false);
  }

  /* ---------- แท็บ ---------- */
  function renderTabs() {
    const qn = S ? S.queue.length : 0;
    const mk = (id, ic, label, badge) =>
      el('button', { type: 'button', class: tab === id ? 'active' : '', onclick: () => setTab(id) }, icon(ic, 22), label, badge ? el('span', { class: 'badge', text: badge }) : null);
    $('tabbar').replaceChildren(el('div', { class: 'in' }, mk('search', 'search', 'ค้นหา'), mk('queue', 'list', 'คิว', qn || ''), mk('history', 'history', 'ประวัติ')));
  }
  function setTab(t) {
    tab = t;
    for (const id of ['search', 'queue', 'history']) $('pane-' + id).classList.toggle('hidden', id !== t);
    renderTabs();
    if (t === 'queue') renderQueue();
    if (t === 'history') renderHistory();
    window.scrollTo({ top: 0 });
  }

  /* ---------- ตอนนี้กำลังเล่น ---------- */
  function curPos() {
    if (!S || !S.current) return 0;
    const p = posBase.position + (S.paused ? 0 : (Date.now() - posBase.at) / 1000);
    return S.duration ? Math.min(p, S.duration) : p;
  }

  function renderNow() {
    const box = $('now');
    const c = S && S.current;
    box.className = 'now card' + (c ? ' playing' : ' idle') + (S && S.paused ? ' paused' : '');
    if (!c) {
      box.style.removeProperty('--np-thumb');
      box.replaceChildren(
        el('div', { class: 'big', text: '🎧' }),
        el('div', { style: 'font-weight:600;margin-top:4px', text: 'ยังไม่มีเพลงเล่นอยู่' }),
        el('div', { class: 'muted', text: 'ค้นหาเพลงด้านล่างแล้วกด + เป็นคนแรกเลย!' }));
      return;
    }
    box.style.setProperty('--np-thumb', `url("${c.thumb}")`);
    const mine = c.clientId === YJ.clientId;
    const votes = S.skip.votes, need = S.skip.needed;
    const voted = S.skip.voters.includes(YJ.clientId);
    let skipLabel;
    if (isHost) skipLabel = 'ข้ามเพลง';
    else if (mine) skipLabel = 'ข้ามเพลงของฉัน';
    else if (!S.settings.skipVotes) skipLabel = 'ข้าม (เจ้าของห้องเท่านั้น)';
    else skipLabel = voted ? `ยกเลิกโหวต (${votes}/${need})` : `โหวตข้าม${need ? ` (${votes}/${need})` : ''}`;
    const canSkip = isHost || mine || S.settings.skipVotes > 0;

    box.replaceChildren(
      el('div', { class: 'label' }, el('span', { class: 'eq' }, el('i'), el('i'), el('i')), S.paused ? 'หยุดชั่วคราว' : 'กำลังเล่น'),
      el('div', { class: 'body' },
        el('div', { class: 'art' }, el('img', { src: c.thumb, alt: '', loading: 'lazy' })),
        el('div', { class: 'meta' },
          el('div', { class: 'title clamp2', text: c.title }),
          el('div', { class: 'by', text: `ขอโดย ${c.by}${mine ? ' (คุณ)' : ''}` }))),
      el('div', { class: 'progress' }, el('i', { id: 'npBar' })),
      el('div', { class: 'times' }, el('span', { id: 'npCur', text: '0:00' }), el('span', { id: 'npDur', text: S.duration ? fmtTime(S.duration) : '' })),
      el('div', { class: 'actions' },
        isHost ? el('button', { class: 'btn sm', type: 'button', onclick: () => api('/api/control', { action: 'toggle' }) }, icon(S.paused ? 'play' : 'pause', 16), S.paused ? 'เล่นต่อ' : 'หยุด') : null,
        el('button', { class: 'btn sm' + (voted ? ' on' : ''), type: 'button', disabled: !canSkip, onclick: onSkip }, icon('skip', 16), skipLabel),
        isHost ? el('span', { class: 'host-tag', text: 'โหมดเจ้าของห้อง' }) : null));
    tick();
  }

  async function onSkip() {
    if (isHost && !confirm('ข้ามเพลงนี้เลยไหม?')) return;
    const r = await api('/api/skip', {});
    if (!r.ok) toast(r.message || 'ทำไม่สำเร็จ', 'error');
    else if (r.skipped) toast('ข้ามเพลงแล้ว');
    else if (r.voted) toast('โหวตข้ามแล้ว');
  }

  function tick() {
    const bar = $('npBar');
    if (!bar || !S || !S.current) return;
    const p = curPos();
    const d = S.duration || (S.current.duration || 0);
    bar.style.width = d ? Math.min(100, (p / d) * 100) + '%' : '0%';
    $('npCur').textContent = fmtTime(p);
    if (d) $('npDur').textContent = fmtTime(d);
  }
  setInterval(tick, 500);

  /* ---------- รายการเพลง ---------- */
  function songRow(s, { num, actions, badgeMine } = {}) {
    return el('div', { class: 'song' },
      num != null ? el('div', { class: 'num', text: num }) : null,
      el('div', { class: 'thumb' }, el('img', { src: s.thumb, alt: '', loading: 'lazy' }), s.duration ? el('span', { class: 'dur', text: fmtTime(s.duration) }) : null),
      el('div', { class: 'info' },
        el('div', { class: 'title clamp2', text: s.title }),
        el('div', { class: 'sub ellipsis' }, s.by ? el('b', { text: s.by }) : s.channel, badgeMine ? el('span', { class: 'mine-badge', text: 'ของฉัน' }) : null, s.by && s.duration ? ` · ${fmtTime(s.duration)}` : '')),
      el('div', { class: 'acts' }, actions));
  }

  function renderQueue() {
    if (tab !== 'queue') return;
    const pane = $('pane-queue');
    const q = S ? S.queue : [];
    const lim = S && S.settings.perPersonLimit;
    const mineN = q.filter((x) => x.clientId === YJ.clientId).length;
    if (!q.length) {
      pane.replaceChildren(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🎶' }), 'คิวว่างอยู่ ไปค้นหาเพลงมาเพิ่มกันเลย'));
      return;
    }
    pane.replaceChildren(
      el('h3', {}, el('span', { text: `คิวถัดไป ${q.length} เพลง` }), isHost ? el('button', { class: 'btn sm danger', onclick: async () => { if (confirm('ล้างคิวทั้งหมด?')) api('/api/clear', {}); } }, icon('trash', 15), 'ล้างคิว') : null),
      lim ? el('div', { class: 'queue-limit', text: `คุณขอไปแล้ว ${mineN}/${lim} เพลงในคิว` }) : null,
      ...q.map((s, i) => {
        const mine = s.clientId === YJ.clientId;
        const acts = [];
        if (isHost) {
          acts.push(
            el('button', { class: 'icon-btn sm', title: 'เล่นถัดไป', onclick: () => api('/api/move', { id: s.id, to: 'top' }) }, icon('top', 16)),
            el('button', { class: 'icon-btn sm', title: 'เล่นเลย', onclick: () => api('/api/play-now', { id: s.id }) }, icon('play', 16)));
        }
        if (mine || isHost) acts.push(el('button', { class: 'icon-btn sm danger', title: 'เอาออก', onclick: async () => { const r = await api('/api/remove', { id: s.id }); if (!r.ok) toast(r.message, 'error'); } }, icon('close', 16)));
        return songRow(s, { num: i + 1, actions: acts, badgeMine: mine });
      }));
  }

  function renderHistory() {
    if (tab !== 'history') return;
    const pane = $('pane-history');
    const h = S ? S.history : [];
    if (!h.length) {
      pane.replaceChildren(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🕘' }), 'ยังไม่มีเพลงที่เล่นจบ'));
      return;
    }
    pane.replaceChildren(el('h3', { text: 'เพลงที่เล่นไปแล้ว — กด + เพื่อขอซ้ำ' }), ...h.map((s) => songRow(s, { actions: [addButton(s)] })));
  }

  /* ---------- ค้นหา / เพิ่มเพลง ---------- */
  function addButton(s) {
    const inQueue = S && (S.queue.some((x) => x.videoId === s.videoId) || (S.current && S.current.videoId === s.videoId));
    const done = inQueue && !(S && S.settings.allowDuplicates);
    const maxMin = S && S.settings.maxDurationMin;
    if (!isHost && maxMin && s.duration && s.duration > maxMin * 60) {
      return el('span', { class: 'too-long', title: `ยาวเกิน ${maxMin} นาที` }, 'ยาวเกิน ' + maxMin + ' นาที');
    }
    const b = el('button', { class: 'add-btn' + (done ? ' done' : ''), type: 'button', title: 'เพิ่มเข้าคิว', 'aria-label': 'เพิ่มเข้าคิว', dataset: { vid: s.videoId } }, icon(done ? 'check' : 'plus', 22));
    b.onclick = async () => {
      if (!YJ.getNick()) await askNick(true);
      b.classList.add('busy');
      const r = await api('/api/add', { videoId: s.videoId, title: s.title, channel: s.channel, duration: s.duration });
      b.classList.remove('busy');
      if (r.ok) {
        const pos = S && S.current && S.current.id === r.item.id ? 0 : null;
        toast(pos === 0 ? 'เริ่มเล่นเพลงของคุณเลย 🎉' : 'เพิ่มเข้าคิวแล้ว ✓');
        b.classList.add('done');
        b.replaceChildren(icon('check', 22));
      } else toast(r.message || 'เพิ่มเพลงไม่สำเร็จ', 'error');
    };
    return b;
  }

  function renderResults() {
    const box = $('results');
    if (!lastResults) { box.replaceChildren(); return; }
    if (lastResults.loading) { box.replaceChildren(el('div', { class: 'skeleton' }), el('div', { class: 'skeleton' }), el('div', { class: 'skeleton' }), el('div', { class: 'skeleton' })); return; }
    if (!lastResults.results.length) {
      box.replaceChildren(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🔍' }), lastResults.message || 'ไม่พบเพลงที่ค้นหา ลองคำอื่น หรือวางลิงก์ YouTube'));
      return;
    }
    // เพลงที่ยาวเกินกำหนดไปไว้ท้ายรายการ
    const maxMin = S && S.settings.maxDurationMin;
    const tooLong = (s) => !isHost && maxMin && s.duration && s.duration > maxMin * 60;
    const sorted = [...lastResults.results.filter((s) => !tooLong(s)), ...lastResults.results.filter(tooLong)];
    box.replaceChildren(...sorted.map((s) => { const row = songRow(s, { actions: [addButton(s)] }); if (tooLong(s)) row.classList.add('dim'); return row; }));
  }

  function recents() {
    try { return JSON.parse(YJ.ls.get('recent', '[]')); } catch { return []; }
  }
  function renderRecent() {
    const r = recents();
    $('recent').replaceChildren(...(lastResults ? [] : r.map((t) => el('button', { type: 'button', onclick: () => { $('q').value = t; doSearch(t); }, text: t }))));
  }

  let searchSeq = 0;
  async function doSearch(q) {
    q = q.trim();
    if (!q) return;
    const seq = ++searchSeq;
    $('q').blur();
    lastResults = { loading: true };
    renderRecent();
    renderResults();
    if (!/^https?:\/\//i.test(q)) {
      const r = [q, ...recents().filter((x) => x !== q)].slice(0, 8);
      YJ.ls.set('recent', JSON.stringify(r));
    }
    const r = await api('/api/search?q=' + encodeURIComponent(q));
    if (seq !== searchSeq) return;
    lastResults = { results: r.results || [], message: r.message };
    renderResults();
  }

  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); doSearch($('q').value); });
  $('q').addEventListener('input', (e) => {
    if (!e.target.value) { lastResults = null; searchSeq++; renderResults(); renderRecent(); }
  });

  /* ---------- รีแอคชัน / ข้อความขึ้นจอ ---------- */
  function renderReactBar() {
    $('reactBar').replaceChildren(
      ...YJ.REACTIONS.map((e) => el('button', { type: 'button', 'aria-label': 'ส่งอีโมจิ ' + e, text: e, onclick: () => { api('/api/react', { emoji: e }); YJ.floatReaction($('reactBar'), e); } })),
      el('button', { type: 'button', class: 'msg', onclick: shout }, icon('chat', 18), ' ข้อความ'));
  }
  async function shout() {
    if (S && !S.settings.allowShouts && !isHost) return toast('เจ้าของห้องปิดข้อความขึ้นจอไว้', 'error');
    const t = prompt('ข้อความที่จะวิ่งขึ้นจอทีวี (ไม่เกิน 80 ตัวอักษร)');
    if (!t) return;
    const r = await api('/api/shout', { text: t });
    toast(r.ok ? 'ส่งข้อความขึ้นจอแล้ว 📺' : r.message || 'ส่งไม่ได้', r.ok ? '' : 'error');
  }

  /* ---------- โหมดเจ้าของห้องผ่าน PIN ---------- */
  function renderFoot() {
    const f = $('foot');
    if (f) f.remove();
    if (isHost) {
      if (YJ.room !== 'HOME') $('app').append(el('div', { id: 'foot', class: 'foot' }, el('a', { href: YJ.roomPath + '/host', style: 'color:var(--muted)', text: 'ไปหน้าเปิดเพลงของเจ้าของห้อง →' })));
      return;
    }
    if (!info.pinEnabled) return;
    $('app').append(el('div', { id: 'foot', class: 'foot' }, el('button', { type: 'button', onclick: hostLogin }, 'ฉันเป็นเจ้าของห้อง (ใส่ PIN)')));
  }
  async function hostLogin() {
    const pin = prompt('ใส่ PIN เจ้าของห้อง');
    if (!pin) return;
    const r = await api('/api/host-login', { pin });
    if (r.ok) { YJ.setHostKey(r.hostKey); toast('เข้าโหมดเจ้าของห้องแล้ว'); location.reload(); }
    else toast(r.message || 'PIN ไม่ถูกต้อง', 'error');
  }

  /* ---------- รับสถานะจากเซิร์ฟเวอร์ ---------- */
  function applyState(st) {
    S = st;
    if (typeof st.isHost === 'boolean') isHost = st.isHost;
    posBase = { position: st.position || 0, at: Date.now() };
    $('onlineCount').textContent = st.users.length || 1;
    renderNow();
    renderTabs();
    renderQueue();
    renderHistory();
    // อัปเดตปุ่มบวกในผลค้นหา
    document.querySelectorAll('#results .add-btn').forEach((b) => {
      const id = b.dataset.vid;
      const inQ = st.queue.some((x) => x.videoId === id) || (st.current && st.current.videoId === id);
      const done = inQ && !st.settings.allowDuplicates;
      if (done !== b.classList.contains('done')) {
        b.classList.toggle('done', done);
        b.replaceChildren(icon(done ? 'check' : 'plus', 22));
      }
    });
    renderFoot();
  }

  function roomMissing() {
    const input = el('input', { class: 'text-input', placeholder: 'รหัสห้อง 5 ตัว', maxlength: 8, autocapitalize: 'characters', style: 'text-transform:uppercase;text-align:center;letter-spacing:4px' });
    $('app').replaceChildren(el('div', { class: 'modal', style: 'margin:40px auto' },
      el('h2', { text: 'ไม่พบห้องนี้ 😢' }),
      el('p', { text: 'ห้องอาจหมดอายุ หรือเจ้าของห้องปิดไปแล้ว — ลองพิมพ์รหัสห้องใหม่ หรือสร้างห้องของคุณเอง' }),
      el('form', { onsubmit: (e) => { e.preventDefault(); const c = input.value.trim().toUpperCase(); if (c) location.href = '/r/' + c; } },
        el('div', { class: 'field' }, input),
        el('div', { class: 'row' }, el('a', { class: 'btn', href: '/start', text: 'สร้างห้องใหม่' }), el('button', { class: 'btn primary', style: 'flex:1', type: 'submit', text: 'เข้าห้อง' })))));
    $('tabbar').remove();
  }

  async function init() {
    info = await api('/api/info');
    if (info.status === 404) return roomMissing();
    if (info.isHost) isHost = true;
    if (YJ.room !== 'HOME') {
      document.title = `บ้านเพลง · ห้อง ${YJ.room}`;
      $('roomCode').textContent = 'ห้อง ' + YJ.room;
      $('roomCode').classList.remove('hidden');
    }
    renderHeader();
    renderTabs();
    renderNow();
    renderReactBar();
    renderRecent();
    renderFoot();
    conn = YJ.connect({
      role: 'guest',
      onState: applyState,
      onPos: (p) => { if (S && S.current && S.current.id === p.id) { posBase = { position: p.position, at: Date.now() }; if (p.duration) S.duration = p.duration; } },
      onToast: (t) => toast(t.text, t.kind),
      onKicked: (k) => { if (k.clientId === YJ.clientId) toast('เจ้าของห้องพักสิทธิ์ขอเพลงของคุณ', 'error'); },
      onStatus: (ok) => $('conn').classList.toggle('off', !ok),
      onReact: (r) => { if (r.nick !== YJ.getNick()) YJ.floatReaction($('reactBar'), r.emoji, r.nick); },
    });
    if (!YJ.getNick()) await askNick(true);
  }
  init();
})();
