// TEST SYSTEM ONLY. Stands in for the Apps Script web app so the test copy of the app never reaches Google,
// the live sheet or the live script. Calls to the test address in config.js run the real register/apps-script.gs
// code (copied to mock/apps-script.gs) in this browser, against test data kept in this browser's storage.
// The starting data (from the v7 registry, with names and phones replaced) is encrypted in mock/seed.enc.
// It opens only with the key in the link P was given (#k=...). The key is never stored in the repository.
(function () {
  const TEST_URL = 'https://test.invalid/';
  // Raise this with every change to the test copy, so a phone that still shows an older build is easy to spot.
  const BUILD = '74 (19 ธ.ค. 69)';
  const PREFIX = 'bxt-test:';
  const here = document.currentScript.src.replace(/backend\.js.*$/, '');

  // Keep this copy's storage apart from the live app on the same site (sessions, remembered sign-in).
  const S = Storage.prototype, get = S.getItem, set = S.setItem, del = S.removeItem;
  const k = key => (String(key).indexOf(PREFIX) === 0 ? key : PREFIX + key);
  S.getItem = function (key) { return get.call(this, k(key)); };
  S.setItem = function (key, v) { return set.call(this, k(key), v); };
  S.removeItem = function (key) { return del.call(this, k(key)); };

  const m = location.hash.match(/[#&]k=([-\w]+)/);
  if (m) localStorage.setItem('key', m[1]);
  // Home screen (P, 14 Dec 2026). An app added to an iPhone home screen gets its own storage, apart from Safari, so it
  // did not have the key and asked for it. In a browser tab the address now keeps #k=, so "Add to Home Screen" takes
  // the key with it (test/manifest.webmanifest has no start_url, so the app opens at the address it was added from).
  // Inside the home screen app the key is saved on first open and taken out of the address.
  const standalone = navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  const savedKey0 = localStorage.getItem('key'), clean = location.pathname + location.search;
  try {
    if (standalone) { if (m) history.replaceState(null, '', clean); }
    else if (savedKey0 && (!m || m[1] !== savedKey0)) history.replaceState(null, '', clean + '#k=' + savedKey0);
  } catch (e) {}

  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  async function decrypt(blob, key) {
    const ck = await crypto.subtle.importKey('raw', b64(key), 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(blob.iv) }, ck, b64(blob.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  const load = (name, def) => { try { return JSON.parse(localStorage.getItem(name)) || def; } catch (e) { return def; } };
  const save = (name, v) => { try { localStorage.setItem(name, JSON.stringify(v)); return true; } catch (e) { return false; } };

  // Photos live in IndexedDB, not localStorage. Phone browsers give localStorage only about 5 MB, which a handful of
  // photos fill, and build 16 and earlier then dropped every photo without a word.
  const idb = (() => {
    let dbp = null;
    const open = () => dbp = dbp || new Promise((res, rej) => { const r = indexedDB.open(PREFIX + 'photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); }; });
    const tx = (mode, fn) => open().then(db => new Promise((res, rej) => { const t = db.transaction('files', mode), st = t.objectStore('files'); const out = fn(st); t.oncomplete = () => res(out && out.result); t.onerror = t.onabort = () => rej(t.error); }));
    return {
      all: () => open().then(db => new Promise((res, rej) => { const out = {}, r = db.transaction('files').objectStore('files').openCursor(); r.onsuccess = () => { const c = r.result; if (c) { out[c.key] = c.value; c.continue(); } else res(out); }; r.onerror = () => rej(r.error); })),
      put: entries => tx('readwrite', st => { entries.forEach(([k, v]) => st.put(v, k)); }),
      del: keys => tx('readwrite', st => { keys.forEach(k => st.delete(k)); }),
      clear: () => tx('readwrite', st => { st.clear(); }),
    };
  })();
  let stored = new Set(), photoWarn = false;

  let env = null, starting = null;
  async function start() {
    const key = localStorage.getItem('key');
    if (!key) throw new Error('nokey');
    const [seedBlob, src] = await Promise.all([fetch(here + 'seed.enc', { cache: 'no-cache' }).then(r => r.json()), fetch(here + 'apps-script.gs', { cache: 'no-cache' }).then(r => r.text())]);
    let state = load('state', null), files = null;
    if (!state || state.seed !== seedBlob.id) {
      const seed = await decrypt(seedBlob, key);
      state = { seed: seedBlob.id, sheets: seed.state.sheets }; files = seed.files || {};
      localStorage.removeItem('cache'); localStorage.removeItem('files');
      try { await idb.clear(); } catch (e) {}
    } else {
      try { files = await idb.all(); } catch (e) { files = {}; photoWarn = true; }
      stored = new Set(Object.keys(files));
      // Move photos an older build kept in localStorage.
      const old = load('files', null);
      if (old) { Object.keys(old).forEach(id => { if (!files[id]) files[id] = old[id]; }); }
    }
    if (!state.props) localStorage.removeItem('props');
    env = GasShim.loadScript(src, { state, files, cache: load('cache', {}), props: Object.assign(load('props', {}), { WRITE_KEY: 'bxt50-test-only', PHOTO_FOLDER_ID: 'test' }) });
    env.seedId = seedBlob.id;
    // Stand-in for the nightly backup trigger (build 39). The first time the test site opens, backups are turned on as
    // P would from the Sheet menu, and after that the first opening on each new day (Bangkok) runs the nightly backup.
    // Backups live in this browser's test Drive (IndexedDB), next to the test photos.
    try {
      const day = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
      const last = JSON.parse(env.props.BACKUP_LAST || 'null');
      if (!env.props.BACKUP_ON) env.api.setupBackups();
      else if (!last || day(last.ms) !== day(Date.now())) env.api.dailyBackup();
    } catch (e) { console.warn('test backup', e); }
    await persist();
    if (!photoWarn) localStorage.removeItem('files');
  }
  async function persist() {
    const access = env.ss.getSheetByName('Access');
    if (access && access.data.length > 402) access.data.splice(2, access.data.length - 402);
    save('state', { seed: env.seedId, sheets: env.ss.toJSON().sheets, props: 1 }); save('cache', env.cache); save('props', env.props);
    const ids = Object.keys(env.files), add = ids.filter(id => !stored.has(id) || env.touched.has(id)), gone = [...stored].filter(id => !env.files[id]);
    try {
      if (add.length) await idb.put(add.map(id => [id, env.files[id]]));
      if (gone.length) await idb.del(gone);
      stored = new Set(ids); env.touched.clear();
    } catch (e) { photoWarn = true; warnPhotos(); }
  }
  function warnPhotos() {
    const b = document.getElementById('bxt-test-banner'); if (!b || b.dataset.warned) return; b.dataset.warned = '1';
    b.insertAdjacentHTML('afterend', '<div style="background:#B3261E;color:#fff;font:600 13px system-ui;padding:6px 10px">เก็บรูปในเครื่องนี้ไม่ได้ รูปที่ถ่ายอาจหายเมื่อเปิดแอปใหม่</div>');
  }
  const json = obj => new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json' } });

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (url, opts) {
    if (String(url).indexOf(TEST_URL) !== 0) return realFetch(url, opts);
    // Test switch in the purple bar: act as if the phone can't reach the database (no internet, script down).
    if (localStorage.getItem('offline') === '1') { await new Promise(r => setTimeout(r, 300)); throw new TypeError('Failed to fetch (test: offline)'); }
    try { if (!env) await (starting = starting || start()); }
    catch (e) { starting = null; showKeyBox(e.message === 'nokey' ? '' : 'เปิดข้อมูลทดสอบไม่ได้ ตรวจสอบรหัสอีกครั้ง'); return json({ ok: false, error: 'test data locked' }); }
    await new Promise(r => setTimeout(r, 150)); // a little delay, like a real network call
    if (!opts || (opts.method || 'GET') === 'GET') return json(JSON.parse(env.api.doGet().getContent()));
    const res = JSON.parse(env.api.doPost({ postData: { contents: opts.body } }).getContent());
    await persist();
    return json(res);
  };

  // ── On-screen test banner, reset button and key box ──
  function el(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function banner() {
    const b = el('<div id="bxt-test-banner" style="position:relative;z-index:9999;background:#7A1FA2;color:#fff;font:600 13px/1.3 system-ui,sans-serif;padding:6px 10px;display:flex;gap:8px;align-items:center;justify-content:space-between">' +
      '<span>ระบบทดสอบ · ข้อมูลไม่ใช่ของจริง และไม่เชื่อมกับ Google Sheet จริง · <b>รุ่น ' + BUILD + '</b></span>' +
      '<span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">' +
      '<button type="button" data-off style="font:600 12px system-ui;border:1px solid #fff;background:transparent;color:#fff;border-radius:6px;padding:4px 8px;cursor:pointer"></button>' +
      '<button type="button" data-link style="font:600 12px system-ui;border:1px solid #fff;background:transparent;color:#fff;border-radius:6px;padding:4px 8px;cursor:pointer">ส่งลิงก์ไปคอมพิวเตอร์</button>' +
      '<button type="button" data-reset style="font:600 12px system-ui;border:1px solid #fff;background:transparent;color:#fff;border-radius:6px;padding:4px 8px;cursor:pointer">เริ่มข้อมูลใหม่</button></span></div>');
    // Sends the office page link with this phone's saved test key, so a computer can open the test data too
    // (P, 13 Dec 2026: the key link was lost). Uses the phone's share sheet, or copies the link where there is none.
    const linkBtn = b.querySelector('[data-link]');
    const savedKey = localStorage.getItem('key');
    if (!savedKey) linkBtn.style.display = 'none';
    linkBtn.onclick = async () => {
      const url = here.replace(/mock\/$/, '') + 'office/#k=' + savedKey;
      const said = t => { linkBtn.textContent = t; setTimeout(() => { linkBtn.textContent = 'ส่งลิงก์ไปคอมพิวเตอร์'; }, 4000); };
      try {
        if (navigator.share) { await navigator.share({ title: 'หน้าสำนักงาน (ระบบทดสอบ)', url }); return; }
        await navigator.clipboard.writeText(url); said('คัดลอกลิงก์แล้ว');
      } catch (e) { if (e && e.name !== 'AbortError') said('ส่งลิงก์ไม่ได้'); }
    };
    // Pretend the database can't be reached, to check what a phone shows when it reopens the app with no connection.
    // It stays on across reopening until tapped again.
    const off = b.querySelector('[data-off]');
    const showOff = () => { const on = localStorage.getItem('offline') === '1'; off.textContent = on ? 'จำลองเน็ตหลุด: เปิดอยู่ (แตะเพื่อปิด)' : 'จำลองเน็ตหลุด'; off.style.background = on ? '#B3261E' : 'transparent'; };
    off.onclick = () => { if (localStorage.getItem('offline') === '1') { localStorage.removeItem('offline'); window.dispatchEvent(new Event('online')); } else localStorage.setItem('offline', '1'); showOff(); };
    showOff();
    b.querySelector('[data-reset]').onclick = () => {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.querySelector('[data-reset]').textContent = 'แตะอีกครั้งเพื่อล้างข้อมูลทดสอบ'; setTimeout(() => { b.dataset.armed = ''; b.querySelector('[data-reset]').textContent = 'เริ่มข้อมูลใหม่'; }, 4000); return; }
      ['state', 'cache', 'files', 'props', 'offline', 'bxt-tag-session', 'bxt-desk-session'].forEach(x => localStorage.removeItem(x));
      Object.keys(sessionStorage).forEach(x => { if (x.indexOf(PREFIX) === 0) sessionStorage.removeItem(x); });
      idb.clear().catch(() => {}).then(() => location.reload());
    };
    document.body.prepend(b);
  }
  function showKeyBox(msg) {
    if (document.getElementById('bxt-test-key')) return;
    const box = el('<div id="bxt-test-key" style="position:fixed;inset:0;z-index:10000;background:rgba(12,35,64,.92);display:flex;align-items:center;justify-content:center;padding:20px;font:16px/1.5 system-ui,sans-serif">' +
      '<form style="background:#fff;border-radius:12px;padding:20px;max-width:380px;width:100%">' +
      '<div style="font-weight:700;margin-bottom:6px">ใส่รหัสเปิดข้อมูลทดสอบ</div>' +
      '<div style="font-size:14px;color:#444;margin-bottom:10px">เปิดจากลิงก์ที่ได้รับ หรือวางรหัสที่อยู่หลัง #k= ในลิงก์</div>' +
      (standalone ? '<div style="font-size:14px;color:#444;margin-bottom:10px">แอปบนหน้าจอโฮมเก็บข้อมูลแยกจาก Safari จึงต้องใส่รหัสครั้งเดียว: เปิดระบบทดสอบใน Safari แตะปุ่ม “ส่งลิงก์ไปคอมพิวเตอร์” ในแถบสีม่วง เลือกคัดลอก แล้ววางลิงก์ทั้งลิงก์ในช่องนี้</div>' : '') +
      (msg ? '<div style="color:#B3261E;font-size:14px;margin-bottom:8px">' + msg + '</div>' : '') +
      '<input name="k" autocomplete="off" style="width:100%;box-sizing:border-box;font:16px monospace;padding:10px;border:1px solid #999;border-radius:8px">' +
      '<button style="margin-top:12px;width:100%;padding:12px;font:700 16px system-ui;background:#0C2340;color:#fff;border:0;border-radius:8px">เปิด</button></form></div>');
    box.querySelector('form').onsubmit = e => { e.preventDefault(); const v = box.querySelector('input').value.trim().replace(/^.*k=/, ''); if (v) { localStorage.setItem('key', v); localStorage.removeItem('state'); location.reload(); } };
    document.body.appendChild(box);
  }
  document.addEventListener('DOMContentLoaded', () => { banner(); if (!localStorage.getItem('key')) showKeyBox(''); });
})();
