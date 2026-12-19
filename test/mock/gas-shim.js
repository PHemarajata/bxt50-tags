// Test-only stand-in for the Google services that register/apps-script.gs uses (SpreadsheetApp, CacheService,
// Utilities, DriveApp and so on). It lets the real Apps Script code run inside the browser, or in Node to build the
// test data, against an in-memory spreadsheet. Nothing here talks to Google, the live sheet or the live script.
(function (root) {
  // ── SHA-256 (synchronous, because Utilities.computeDigest is synchronous) ──
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(bytes) {
    const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
    let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Uint32Array(64), r = (x, s) => (x >>> s) | (x << (32 - s));
    for (let o = 0; o < n; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = (hh + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h = h.map((x, i) => (x + [a, b, c, d, e, f, g, hh][i]) >>> 0);
    }
    const out = []; h.forEach(x => out.push(x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255));
    return out.map(b => (b > 127 ? b - 256 : b)); // Apps Script returns signed bytes
  }
  const utf8 = s => Array.from(new TextEncoder().encode(String(s)));
  const b64enc = bytes => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b & 255); }); return btoa(s); };
  const b64dec = str => Array.from(atob(str), c => c.charCodeAt(0));

  // ── Spreadsheet ──
  function makeSheet(ss, name, data) {
    const sh = { name, data: data || [] };
    const width = () => sh.data.reduce((m, r) => Math.max(m, r.length), 0);
    const cell = (r, c) => { const row = sh.data[r - 1]; const v = row ? row[c - 1] : ''; return v == null ? '' : v; };
    const put = (r, c, v) => { while (sh.data.length < r) sh.data.push([]); const row = sh.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v instanceof Date ? v.toISOString() : v; ss._dirty = true; };
    const range = (r, c, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      const grid = f => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => f(cell(r + i, c + j))));
      const R = {
        getValues: () => grid(v => v), getDisplayValues: () => grid(v => String(v)),
        getValue: () => cell(r, c), getDisplayValue: () => String(cell(r, c)),
        // Like Sheets, a leading apostrophe marks text and is not kept in the value.
        setValues: vals => { vals.forEach((row, i) => row.forEach((v, j) => put(r + i, c + j, typeof v === 'string' && v[0] === "'" ? v.slice(1) : v))); return R; },
        getNumberFormats: () => grid(() => ''), setNumberFormats: () => R,
        setValue: v => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) put(r + i, c + j, v); return R; },
        setFontWeight: () => R, setBackground: () => R, setNumberFormat: () => R, setWrap: () => R,
      };
      return R;
    };
    Object.assign(sh, {
      getName: () => sh.name,
      setName: n => { sh.name = n; ss._dirty = true; return sh; },
      // A copy of this tab in another spreadsheet, as Sheet.copyTo does (named "Copy of …" until renamed).
      copyTo: other => { const c = other.insertSheet('Copy of ' + sh.name); c.data = JSON.parse(JSON.stringify(sh.data)); other._dirty = true; return c; },
      getMaxRows: () => Math.max(1000, sh.data.length), getMaxColumns: () => Math.max(26, width()),
      insertRowsAfter: () => sh, insertColumnsAfter: () => sh,
      getRange: (r, c, nr, nc) => {
        if (typeof r === 'string') { const m = r.match(/^([A-Z]+)(\d+)$/); const col = m[1].split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0); return range(+m[2], col, 1, 1); }
        return range(r, c, nr, nc);
      },
      getLastRow: () => { for (let i = sh.data.length; i > 0; i--) if (sh.data[i - 1].some(v => v !== '' && v != null)) return i; return 0; },
      getLastColumn: () => width(),
      getDataRange: () => range(1, 1, Math.max(1, sh.getLastRow()), Math.max(1, width())),
      appendRow: row => { sh.data.length = sh.getLastRow(); sh.data.push(row.map(v => (v == null ? '' : v))); ss._dirty = true; return sh; },
      deleteRow: r => { sh.data.splice(r - 1, 1); ss._dirty = true; },
      insertRowAfter: () => sh, setFrozenRows: () => sh, setColumnWidth: () => sh, autoResizeColumns: () => sh, hideSheet: () => sh,
      clear: () => { sh.data = []; ss._dirty = true; return sh; },
      clearContents: () => { sh.data = []; ss._dirty = true; return sh; },
    });
    return sh;
  }
  function makeSpreadsheet(state) {
    const ss = { sheets: [], _dirty: false };
    ss.getSheetByName = n => ss.sheets.find(s => s.name === n) || null;
    ss.insertSheet = n => { const s = makeSheet(ss, n, []); ss.sheets.push(s); ss._dirty = true; return s; };
    ss.getSheets = () => ss.sheets.slice();
    ss.getId = () => ss._id || 'test-register'; ss.getName = () => ss._name || 'test register';
    ss.deleteSheet = s => { ss.sheets = ss.sheets.filter(x => x !== s); ss._dirty = true; };
    ss.toJSON = () => ({ sheets: ss.sheets.map(s => ({ name: s.name, data: s.data })) });
    (state && state.sheets || []).forEach(s => ss.sheets.push(makeSheet(ss, s.name, s.data)));
    return ss;
  }

  // ── Everything the script reaches for ──
  function makeServices(opts) {
    const ss = makeSpreadsheet(opts.state);
    const cache = opts.cache || {}; // key -> { v, exp }
    const files = opts.files || {};  // id -> { type, b64, name }
    const props = Object.assign({}, opts.props);
    const OK = 'OK';
    const ui = { alert: () => OK, prompt: () => ({ getSelectedButton: () => OK, getResponseText: () => '' }), createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return m; }, ButtonSet: { OK_CANCEL: 1, OK: 0 }, Button: { OK } };
    const newId = () => { const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'; let s = 'test'; for (let i = 0; i < 29; i++) s += A[Math.floor(Math.random() * A.length)]; return s; };
    const pad = n => ('0' + n).slice(-2);
    // ── A small Drive: folders, files, photos and spreadsheets, all kept in `files` (saved in IndexedDB by backend.js).
    // Photos made before build 39 have no parents and belong to the photo folder ('test'). `touched` lists entries
    // that changed after they were first saved, so backend.js writes them again.
    const touched = opts.touched || new Set();
    const blob = (bytes, type, name) => { const o = { bytes, type, name, setName: n => { o.name = n; return o; }, getContentType: () => o.type, getBytes: () => o.bytes }; return o; };
    const PHOTO = props.PHOTO_FOLDER_ID || 'test';
    if (!files.root) files.root = { kind: 'folder', name: 'My Drive', parents: [], created: 0 };
    if (!files[PHOTO]) files[PHOTO] = { kind: 'folder', name: 'test photos', parents: ['root'], created: 0 };
    const parentsOf = e => e.parents || (e.kind ? [] : [PHOTO]);
    const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
    const touch = id => { touched.add(id); };
    const openSheets = {};
    function openSs(id) {
      if (openSheets[id]) return openSheets[id];
      const e = files[id]; if (!e || e.kind !== 'sheet') throw new Error('not a spreadsheet');
      const ss = makeSpreadsheet({ sheets: e.sheets }); ss._id = id; ss._name = e.name;
      Object.defineProperty(ss, '_dirty', { get: () => false, set: () => touch(id), configurable: true });
      Object.defineProperty(e, 'sheets', { get: () => ss.toJSON().sheets, enumerable: true, configurable: true });
      return openSheets[id] = ss;
    }
    function fileObj(id) {
      const e = files[id]; if (!e) throw new Error('file not found');
      const o = {
        getId: () => id, getName: () => e.name || '', getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
        getBlob: () => blob(b64dec(e.b64 || ''), e.type || 'application/octet-stream', e.name),
        isTrashed: () => !!e.trashed, setTrashed: v => { e.trashed = !!v; touch(id); return o; },
        getDescription: () => e.desc || '', setDescription: d => { e.desc = d; touch(id); return o; },
        getDateCreated: () => new Date(e.created || 0), getLastUpdated: () => new Date(e.created || 0),
        getParents: () => iter(parentsOf(e).map(folderObj)),
        moveTo: f => { e.parents = [f.getId()]; touch(id); return o; },
        makeCopy: (name, f) => { const nid = newId(); files[nid] = Object.assign(JSON.parse(JSON.stringify(e.kind === 'sheet' ? Object.assign({}, e, { sheets: openSs(id).toJSON().sheets }) : e)), { name: name || e.name, parents: [f ? f.getId() : 'root'], created: Date.now(), trashed: false, desc: '' }); return fileObj(nid); },
      };
      return o;
    }
    function folderObj(id) {
      const e = files[id]; if (!e || e.kind !== 'folder') throw new Error('folder not found');
      const kids = (folder, test) => Object.keys(files).filter(k => k !== 'root' && parentsOf(files[k]).indexOf(id) >= 0 && (folder ? files[k].kind === 'folder' : files[k].kind !== 'folder') && (!test || test(files[k])));
      const f = {
        getId: () => id, getName: () => e.name, isTrashed: () => !!e.trashed,
        setDescription: d => { e.desc = d; touch(id); return f; },
        createFolder: name => { const nid = newId(); files[nid] = { kind: 'folder', name, parents: [id], created: Date.now() }; return folderObj(nid); },
        getFoldersByName: name => iter(kids(true, x => x.name === name && !x.trashed).map(folderObj)),
        getFiles: () => iter(kids(false).map(fileObj)),
        getFilesByName: name => iter(kids(false, x => x.name === name && !x.trashed).map(fileObj)),
        searchFiles: q => { const m = String(q).match(/modifiedDate > '([^']+)'/); const since = m ? Date.parse(m[1] + 'Z') : 0; return iter(kids(false, x => (x.created || 0) > since && !x.trashed).map(fileObj)); },
        createFile: b => { const nid = newId(); files[nid] = { type: b.type || 'image/jpeg', b64: b64enc(b.bytes), name: b.name, parents: [id], created: Date.now() }; return fileObj(nid); },
      };
      return f;
    }
    const drive = {
      getFolderById: id => folderObj(id), getFileById: id => fileObj(id), getRootFolder: () => folderObj('root'),
      createFolder: name => folderObj('root').createFolder(name),
    };
    const sheetApp = {
      create: name => { const id = newId(); files[id] = { kind: 'sheet', name, parents: ['root'], created: Date.now(), sheets: [{ name: 'Sheet1', data: [] }] }; return openSs(id); },
      openById: id => openSs(id),
    };
    const triggers = opts.triggers || [];
    const S = {
      SpreadsheetApp: { getActive: () => ss, getActiveSpreadsheet: () => ss, getUi: () => ui, create: sheetApp.create, openById: sheetApp.openById },
      PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, getKeys: () => Object.keys(props) }) },
      CacheService: { getScriptCache: () => ({
        get: k => { const e = cache[k]; if (!e) return null; if (e.exp < Date.now()) { delete cache[k]; return null; } return e.v; },
        put: (k, v, sec) => { cache[k] = { v: String(v), exp: Date.now() + (sec || 600) * 1000 }; },
        remove: k => { delete cache[k]; },
      }) },
      LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {}, tryLock: () => true }) },
      ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => { const o = { text: t, setMimeType: () => o, getContent: () => t }; return o; } },
      Utilities: {
        DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
        computeDigest: (alg, s) => sha256(utf8(s)),
        getUuid: () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }),
        formatDate: (d, tz, fmt) => { const z = new Date(d.getTime() + (7 * 60 + d.getTimezoneOffset()) * 60000); return fmt.replace('yyyy', z.getFullYear()).replace('MM', pad(z.getMonth() + 1)).replace('dd', pad(z.getDate())).replace('HH', pad(z.getHours())).replace('mm', pad(z.getMinutes())).replace('ss', pad(z.getSeconds())); },
        base64Decode: b64dec, base64Encode: b64enc,
        newBlob: (bytes, type, name) => blob(bytes, type, name),
        sleep: () => {},
      },
      DriveApp: drive,
      ScriptApp: {
        getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t })),
        deleteTrigger: t => { const i = triggers.indexOf(t.getHandlerFunction()); if (i >= 0) triggers.splice(i, 1); },
        newTrigger: fn => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, inTimezone: () => b, create: () => { triggers.push(fn); return {}; } }; return b; },
      },
      // The test copy never reaches GitHub. The code backup gets a small stand-in zip instead of the repository.
      UrlFetchApp: { fetch: url => {
        const r = (code, text) => ({ getResponseCode: () => code, getContentText: () => text, getBlob: () => blob(utf8(text), 'application/zip', 'code.zip') });
        if (/api\.github\.com\/repos\/.+\/commits\//.test(url)) return r(200, JSON.stringify({ sha: 'test000000000000000000000000000000000000' }));
        if (/codeload\.github\.com/.test(url)) return r(200, 'ระบบทดสอบ: ระบบจริงเก็บไฟล์ zip ของโค้ดทั้งหมดจาก GitHub ไว้ตรงนี้');
        return r(404, '');
      } },
      Logger: { log: () => {} },
      Session: { getScriptTimeZone: () => 'Asia/Bangkok' },
    };
    return { services: S, ss, cache, files, props, touched, triggers };
  }

  // Runs the Apps Script source with the stand-in services and returns its functions.
  function loadScript(source, opts) {
    const env = makeServices(opts);
    const names = Object.keys(env.services);
    const exportsList = ['doGet', 'doPost', 'setup', 'importRegistry', 'addUser', 'ensureRegistryTabs', 'readTab', 'readRows', 'headerMap', 'newTagRow', 'thaiNow', 'TAB_DEFS', 'TYPE_INFO', 'dailyBackup', 'runBackup', 'setupBackups', 'backupList', 'restoreBackup', 'pruneBackups', 'backupSub', 'relabelTabs', 'archiveOldTabs', 'tidySheetMenu'];
    // eslint-disable-next-line no-new-func
    const fn = new Function(...names, source + '\n;return {' + exportsList.map(n => n + ': typeof ' + n + " === 'undefined' ? undefined : " + n).join(',') + '};');
    env.api = fn(...names.map(n => env.services[n]));
    env.call = (action, body) => JSON.parse(env.api.doPost({ postData: { contents: JSON.stringify(Object.assign({ key: env.props.WRITE_KEY, action }, body)) } }).getContent());
    return env;
  }

  const api = { loadScript, sha256 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GasShim = api;
})(typeof window !== 'undefined' ? window : globalThis);
