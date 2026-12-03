'use strict';
/*
 * ค้นหาเพลงจาก YouTube โดย "ไม่ต้องใช้ API key":
 *   1) ถ้าตั้ง YOUTUBE_API_KEY → ใช้ YouTube Data API (เสถียรสุด)
 *   2) ดึงหน้า results ของ YouTube แล้วอ่าน ytInitialData
 *   3) สำรอง: เรียก youtubei (search endpoint ที่หน้าเว็บ YouTube ใช้เอง)
 * ถ้าทุกทางพัง ผู้ใช้ยังวางลิงก์ YouTube เพื่อเพิ่มเพลงได้เสมอ
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const HEADERS = {
  'user-agent': UA,
  'accept-language': 'th-TH,th;q=0.9,en;q=0.8',
  cookie: 'CONSENT=YES+1; SOCS=CAI',
};

const searchCache = new Map(); // key -> {t, data}
const oembedCache = new Map();
const CACHE_MS = 10 * 60 * 1000;

function cacheGet(map, key) {
  const v = map.get(key);
  if (v && Date.now() - v.t < CACHE_MS) return v.data;
  map.delete(key);
  return undefined;
}
function cacheSet(map, key, data) {
  if (map.size > 300) map.delete(map.keys().next().value);
  map.set(key, { t: Date.now(), data });
}

async function fetchT(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseDuration(text) {
  if (!text) return null;
  const parts = String(text).trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function thumbFor(id) {
  return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
}

/** ดึง videoRenderer ทั้งหมดจาก JSON ของ YouTube */
function extractVideos(data) {
  const out = [];
  const seen = new Set();
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.videoRenderer && o.videoRenderer.videoId) {
      const v = o.videoRenderer;
      if (!seen.has(v.videoId)) {
        seen.add(v.videoId);
        const duration = parseDuration(v.lengthText && v.lengthText.simpleText);
        const title = (v.title && v.title.runs && v.title.runs.map((r) => r.text).join('')) || '';
        const channel = (v.ownerText && v.ownerText.runs && v.ownerText.runs[0] && v.ownerText.runs[0].text) || '';
        if (duration && title) {
          out.push({ videoId: v.videoId, title, channel, duration, thumb: thumbFor(v.videoId) });
        }
      }
      return;
    }
    if (Array.isArray(o)) o.forEach(walk);
    else for (const k in o) walk(o[k]);
  })(data);
  return out;
}

// ตัวกรองของ YouTube: วิดีโอเท่านั้น (+ ช่วงความยาว)
const SP = { video: 'EgIQAQ%3D%3D', short: 'EgQQARgB', medium: 'EgQQARgD' }; // short < 4 นาที, medium 4–20 นาที

async function searchScrape(q, sp = SP.video) {
  const url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&sp=' + sp;
  const r = await fetchT(url, { headers: HEADERS });
  if (!r.ok) throw new Error('youtube results http ' + r.status);
  const html = await r.text();
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw new Error('ytInitialData not found');
  return extractVideos(JSON.parse(m[1]));
}

async function searchInnertube(q) {
  const r = await fetchT(
    'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
    {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'th', gl: 'TH' } },
        query: q,
        params: 'EgIQAQ%3D%3D',
      }),
    }
  );
  if (!r.ok) throw new Error('innertube http ' + r.status);
  return extractVideos(await r.json());
}

/* ---------- สำรอง: Piped / Invidious (เผื่อ YouTube บล็อก IP ของ cloud) ---------- */
const list = (v, d) => String(v == null ? d : v).split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean);
const PIPED = list(process.env.PIPED_INSTANCES, 'https://api.piped.private.coffee,https://pipedapi.kavin.rocks');
const INVIDIOUS = list(process.env.INVIDIOUS_INSTANCES, 'https://inv.nadeko.net,https://yewtu.be');

async function searchPiped(q) {
  let last;
  for (const base of PIPED) {
    try {
      const r = await fetchT(`${base}/search?q=${encodeURIComponent(q)}&filter=videos`, { headers: { 'user-agent': UA } }, 6000);
      if (!r.ok) throw new Error('piped http ' + r.status);
      const j = await r.json();
      const out = (j.items || [])
        .map((i) => ({ videoId: (/v=([\w-]{11})/.exec(i.url || '') || [])[1], title: i.title, channel: i.uploaderName || '', duration: i.duration > 0 ? i.duration : null }))
        .filter((v) => v.videoId && v.title && v.duration)
        .map((v) => ({ ...v, thumb: thumbFor(v.videoId) }));
      if (out.length) return out;
    } catch (e) {
      last = e;
    }
  }
  throw last || new Error('piped: no results');
}

async function searchInvidious(q) {
  let last;
  for (const base of INVIDIOUS) {
    try {
      const r = await fetchT(`${base}/api/v1/search?q=${encodeURIComponent(q)}&type=video`, { headers: { 'user-agent': UA } }, 6000);
      if (!r.ok) throw new Error('invidious http ' + r.status);
      const j = await r.json();
      const out = (Array.isArray(j) ? j : [])
        .filter((v) => v.videoId && v.title && v.lengthSeconds > 0)
        .map((v) => ({ videoId: v.videoId, title: v.title, channel: v.author || '', duration: v.lengthSeconds, thumb: thumbFor(v.videoId) }));
      if (out.length) return out;
    } catch (e) {
      last = e;
    }
  }
  throw last || new Error('invidious: no results');
}

function isoToSeconds(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return null;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

async function searchApi(q, key) {
  const u = new URL('https://www.googleapis.com/youtube/v3/search');
  u.search = new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '20', q, key, regionCode: 'TH', safeSearch: 'none',
  }).toString();
  const r = await fetchT(u);
  if (!r.ok) throw new Error('youtube api http ' + r.status);
  const j = await r.json();
  const items = (j.items || []).filter((i) => i.id && i.id.videoId);
  if (!items.length) return [];
  const ids = items.map((i) => i.id.videoId).join(',');
  const r2 = await fetchT(
    `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids}&key=${key}`
  );
  const dur = {};
  if (r2.ok) for (const v of (await r2.json()).items || []) dur[v.id] = isoToSeconds(v.contentDetails.duration);
  const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return items
    .map((i) => ({
      videoId: i.id.videoId,
      title: decode(i.snippet.title),
      channel: decode(i.snippet.channelTitle),
      duration: dur[i.id.videoId] || null,
      thumb: thumbFor(i.id.videoId),
    }))
    .filter((v) => v.duration);
}

/** ผสมผลลัพธ์สองชุดแบบสลับกัน ตัดซ้ำ */
function interleave(a, b) {
  const out = [];
  const seen = new Set();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const v of [a[i], b[i]]) if (v && !seen.has(v.videoId)) { seen.add(v.videoId); out.push(v); }
  }
  return out;
}

async function search(q, apiKey, opts = {}) {
  q = String(q || '').trim().slice(0, 120);
  if (!q) return { results: [], source: 'none' };
  const maxMin = Math.max(0, Math.min(+opts.maxMin || 0, 600));
  const ck = (apiKey ? 'api:' : 'web:') + maxMin + ':' + q.toLowerCase();
  const hit = cacheGet(searchCache, ck);
  if (hit) return hit;

  const attempts = [];
  if (apiKey) attempts.push(['api', () => searchApi(q, apiKey)]);
  if (maxMin > 0 && maxMin <= 20) {
    // มีเพดานความยาว → ค้นเฉพาะคลิปสั้น (<4 นาที) กับ 4–20 นาที แล้วสลับกัน ไม่ให้คลิปคอนเสิร์ตยาว ๆ มาท่วมผล
    attempts.push(['scrape', async () => {
      const [a, b] = await Promise.all([searchScrape(q, SP.short), searchScrape(q, SP.medium).catch(() => [])]);
      return interleave(a, b).filter((v) => v.duration <= maxMin * 60);
    }]);
  }
  attempts.push(['scrape', () => searchScrape(q)], ['innertube', () => searchInnertube(q)]);
  if (process.env.YJ_TEST_BLOCK_YT) attempts.splice(0, attempts.length); // จำลอง YouTube บล็อก IP
  const cap = (fn) => async () => (await fn(q)).filter((v) => !maxMin || v.duration <= maxMin * 60);
  if (PIPED.length) attempts.push(['piped', cap(searchPiped)]);
  if (INVIDIOUS.length) attempts.push(['invidious', cap(searchInvidious)]);

  let lastErr;
  for (const [name, fn] of attempts) {
    try {
      const results = await fn();
      if (results.length || name === attempts[attempts.length - 1][0]) {
        const data = { results: results.slice(0, 20), source: name };
        cacheSet(searchCache, ck, data);
        return data;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  const err = new Error('search failed: ' + (lastErr && lastErr.message));
  err.code = 'SEARCH_FAILED';
  throw err;
}

/** ดึง videoId จากลิงก์ YouTube ได้ทุกแบบ (watch, youtu.be, shorts, music.youtube.com, embed) หรือรับ ID ตรง ๆ */
function parseVideoId(input) {
  const s = String(input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    return /^[\w-]{11}$/.test(id) ? id : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v');
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    if (m) return m[1];
  }
  return null;
}

/**
 * ตรวจวิดีโอผ่าน oEmbed: ได้ชื่อ/ช่อง และรู้ว่าเจ้าของห้ามฝังหรือไม่
 * คืน {ok, title, channel, thumb} | {ok:false, reason:'not_embeddable'|'not_found'} | {ok:true, unknown:true}
 */
async function checkVideo(videoId) {
  const hit = cacheGet(oembedCache, videoId);
  if (hit) return hit;
  let result;
  try {
    const r = await fetchT(
      'https://www.youtube.com/oembed?format=json&url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + videoId),
      { headers: HEADERS },
      5000
    );
    if (r.status === 200) {
      const j = await r.json();
      result = { ok: true, title: j.title, channel: j.author_name, thumb: thumbFor(videoId) };
    } else if (r.status === 401) result = { ok: false, reason: 'not_embeddable' };
    else if (r.status === 404 || r.status === 400) result = { ok: false, reason: 'not_found' };
    else return { ok: true, unknown: true };
  } catch {
    return { ok: true, unknown: true }; // ออฟไลน์/ช้า → ปล่อยผ่าน ให้ตัวเล่นตัดสินเอง
  }
  cacheSet(oembedCache, videoId, result);
  return result;
}

module.exports = { searchPiped, searchInvidious, search, parseVideoId, checkVideo, thumbFor };
