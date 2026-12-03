(function () {
  const { el, api, toast } = YJ;
  const $ = (id) => document.getElementById(id);

  // ห้องที่เครื่องนี้เคยสร้าง → กลับเข้าไปเป็นเจ้าของได้
  async function renderMine() {
    const list = YJ.myRooms().filter((r) => YJ.getHostKey(r.code));
    const box = $('mine');
    if (!list.length) return;
    const alive = [];
    for (const r of list.slice(0, 5)) {
      const res = await fetch(`/api/r/${r.code}/info`).catch(() => null);
      // ห้องหายแต่มีสำเนา → ยังกดเข้าไปกู้ได้
      if ((res && res.ok) || YJ.ls.get('snap.' + r.code)) alive.push(r);
    }
    if (!alive.length) return;
    box.replaceChildren(el('div', { class: 'muted small', text: 'ห้องของคุณ' }),
      ...alive.map((r) => el('a', { href: `/r/${r.code}/host` }, el('b', { text: r.code }), el('span', { class: 'muted small', text: 'กลับไปเปิดเพลง →' }))));
  }

  $('create').addEventListener('click', async () => {
    const pin = $('pin').value.trim();
    if (pin && !/^\d{4,12}$/.test(pin)) return toast('PIN ต้องเป็นตัวเลข 4–12 หลัก', 'error');
    const b = $('create');
    b.disabled = true;
    b.textContent = 'กำลังสร้างห้อง…';
    const r = await api('/api/rooms', { pin });
    if (r.ok) {
      YJ.setHostKey(r.hostKey, r.code);
      YJ.rememberRoom(r.code);
      if (pin) YJ.ls.set('snap.' + r.code, JSON.stringify({ pin }));
      location.href = `/r/${r.code}/host`;
    } else {
      toast(r.message || 'สร้างห้องไม่สำเร็จ ลองใหม่อีกครั้ง', 'error');
      b.disabled = false;
      b.textContent = 'สร้างห้องเปิดเพลง';
    }
  });

  $('join').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('code').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) return toast('ใส่รหัสห้อง 5 ตัวอักษร', 'error');
    const r = await fetch(`/api/r/${code}/info`).catch(() => null);
    if (!r || r.status === 404) return toast('ไม่พบห้อง ' + code + ' — เช็กรหัสอีกครั้ง', 'error');
    location.href = '/r/' + code;
  });

  renderMine();
})();
