// ─────────────────────────────────────────────────────────────────────────────
// Tables with columns to pick, photos, and reports from ticked records (P, 17 Dec 2026: "pick columns for table to
// display and show photos and able to generate reports with ability to select records to include").
//
// RecordTable shows rows with the columns the office picks (kept on this computer), an optional photo column that
// loads one photo at a time, and a tick box on every row. "สร้างรายงาน" makes a report of the ticked rows with the
// shown columns: print it (or save as PDF from the print box), or download an Excel file with the photos in it.
// Reports are made here on the computer, one record at a time, because one big export from the phone was too much
// for the script (P, 17 Dec 2026: "exporting report failed ... maybe we need to generate from office page only").
//
// No imports, so the page and its tests load it the same way. ExcelJS (MIT license) loads only when someone
// downloads a file.
// ─────────────────────────────────────────────────────────────────────────────
const css = t => Object.fromEntries(t.split(';').map(d => d.split(':')).filter(d => d[0] && d[0].trim() && d.length > 1).map(([k, ...v]) => [k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v.join(':').trim()]));
const html = htm.bind((t, p, ...c) => React.createElement(t, p && typeof p.style === 'string' ? { ...p, style: css(p.style) } : p, ...c));
const { useState, useEffect } = React;

const LIB = '../vendor/exceljs-4.4.0.min.js';
let loading = null;
const loadLib = () => window.ExcelJS ? Promise.resolve() : (loading = loading || new Promise((res, rej) => {
  const sc = document.createElement('script'); sc.src = LIB; sc.onload = res; sc.onerror = () => { loading = null; rej(new Error('lib')); }; document.head.appendChild(sc);
}));

// Columns picked per table, kept in this browser only.
const store = {
  get: (id, def) => { try { const v = JSON.parse(localStorage.getItem('bxt.cols.' + id) || 'null'); return Array.isArray(v) && v.length ? v : def; } catch (e) { return def; } },
  set: (id, v) => { try { localStorage.setItem('bxt.cols.' + id, JSON.stringify(v)); } catch (e) { } },
};

// Extra details per record (photos, and for scans the plate check and offenses), loaded one at a time so the script
// is never asked for many photos at once. enrich(row) resolves to { photos: [dataUrl...], fields: {...} }.
const cache = new Map(), queue = [];
let running = false;
async function pump() {
  if (running) return; running = true;
  while (queue.length) { const job = queue.shift(); try { job.res(await job.fn()); } catch (e) { job.res({ photos: [], fields: {}, error: true }); } }
  running = false;
}
export function details(id, key, fn) {
  const k = id + ':' + key;
  if (!cache.has(k)) cache.set(k, new Promise(res => { queue.push({ fn, res }); pump(); }).then(r => { if (r.error) cache.delete(k); return r; }));
  return cache.get(k);
}
export function forget(id) { [...cache.keys()].forEach(k => { if (k.startsWith(id + ':')) cache.delete(k); }); }

function Thumb({ id, row, keyOf, enrich, onShow }) {
  const [p, setP] = useState(null);
  useEffect(() => { let live = true; setP(null); details(id, keyOf(row), () => enrich(row)).then(r => live && setP(r)); return () => { live = false; }; }, [keyOf(row)]);
  if (!p) return html`<span class="small">…</span>`;
  if (!p.photos.length) return html`<span class="small">${p.error ? 'โหลดไม่ได้' : 'ไม่มีรูป'}</span>`;
  return html`<span class="thumbs">${p.photos.slice(0, 2).map((src, i) => html`<img key=${i} src=${src} alt="" onClick=${e => { e.stopPropagation(); onShow(p.photos, i); }} />`)}${p.photos.length > 2 ? html`<span class="small">+${p.photos.length - 2}</span>` : ''}</span>`;
}

function BigPhoto({ list, i, close }) {
  const [n, setN] = useState(i);
  return html`<div class="modal-bg" onClick=${close}><div class="photo-big" onClick=${e => e.stopPropagation()}>
    <img src=${list[n]} alt="" />
    <div class="actions">${list.length > 1 && html`<button disabled=${n === 0} onClick=${() => setN(n - 1)}>‹ ก่อนหน้า</button><span class="small">รูป ${n + 1} จาก ${list.length}</span><button disabled=${n === list.length - 1} onClick=${() => setN(n + 1)}>ถัดไป ›</button>`}
      <span class="sp"></span><button onClick=${close}>ปิด</button></div></div></div>`;
}

// cols: [{ k, label, get(row) → text, w (Excel width), on (shown by default), mono, cell(row) → html for the screen }]
export function RecordTable({ id, rows, cols, keyOf, enrich, photoLabel = 'รูป', title, onOpen, by, note, children }) {
  const defOn = cols.filter(c => c.on).map(c => c.k);
  const [shown, setShownRaw] = useState(() => store.get(id, defOn).filter(k => cols.some(c => c.k === k)));
  const setShown = v => { setShownRaw(v); store.set(id, v); };
  const [pick, setPick] = useState(false), [photos, setPhotos] = useState(() => store.get(id + '.photos', ['off'])[0] === 'on');
  const [sel, setSel] = useState(() => new Set()), [report, setReport] = useState(false), [big, setBig] = useState(null);
  const vis = cols.filter(c => shown.indexOf(c.k) >= 0);
  const keys = rows.map(keyOf), allOn = keys.length > 0 && keys.every(k => sel.has(k));
  const toggle = k => { const s = new Set(sel); s.has(k) ? s.delete(k) : s.add(k); setSel(s); };
  const all = () => { const s = new Set(sel); keys.forEach(k => allOn ? s.delete(k) : s.add(k)); setSel(s); };
  const picked = rows.filter(r => sel.has(keyOf(r)));
  const setPhotosOn = v => { setPhotos(v); store.set(id + '.photos', [v ? 'on' : 'off']); };
  return html`<div class="rt">
    <div class="filters">${children}
      <span class="small">${rows.length} รายการ${sel.size ? ' · เลือกไว้ ' + sel.size : ''}</span><span class="sp"></span>
      <label><input type="checkbox" checked=${photos} onChange=${e => setPhotosOn(e.target.checked)} />แสดง${photoLabel}</label>
      <button onClick=${() => setPick(!pick)}>${pick ? 'ปิดการเลือกคอลัมน์' : 'เลือกคอลัมน์ (' + vis.length + ')'}</button>
      <button class="primary" disabled=${!sel.size} onClick=${() => setReport(true)}>สร้างรายงาน${sel.size ? ' (' + sel.size + ')' : ''}</button></div>
    ${pick && html`<div class="colpick card">
      <div class="head"><b>คอลัมน์ที่แสดงในตารางและในรายงาน</b><span class="sp"></span>
        <button onClick=${() => setShown(cols.map(c => c.k))}>เลือกทั้งหมด</button><button onClick=${() => setShown(defOn)}>กลับเป็นค่าเริ่มต้น</button></div>
      <div class="colgrid">${cols.map(c => html`<label key=${c.k}><input type="checkbox" checked=${shown.indexOf(c.k) >= 0}
        onChange=${e => setShown(e.target.checked ? cols.filter(x => x.k === c.k || shown.indexOf(x.k) >= 0).map(x => x.k) : shown.filter(k => k !== c.k))} />${c.label}</label>`)}</div>
      <p class="small">จำการเลือกไว้ในเครื่องนี้</p></div>`}
    <div class="list"><table class="rtable"><tr><th class="ck"><input type="checkbox" title="เลือกทุกแถวที่แสดง" checked=${allOn} onChange=${all} /></th>
      ${photos && html`<th>${photoLabel}</th>`}${vis.map(c => html`<th key=${c.k}>${c.label}</th>`)}</tr>
      ${rows.map(r => { const k = keyOf(r); return html`<tr key=${k} class=${'row' + (sel.has(k) ? ' sel' : '')} onClick=${() => onOpen ? onOpen(r) : toggle(k)}>
        <td class="ck" onClick=${e => e.stopPropagation()}><input type="checkbox" checked=${sel.has(k)} onChange=${() => toggle(k)} /></td>
        ${photos && html`<td><${Thumb} id=${id} row=${r} keyOf=${keyOf} enrich=${enrich} onShow=${(list, i) => setBig({ list, i })} /></td>`}
        ${vis.map(c => html`<td key=${c.k} class=${(c.mono ? 'mono' : '') + (c.wrap ? '' : ' nowrap')}>${c.cell ? c.cell(r) : c.get(r)}</td>`)}</tr>`; })}
    </table></div>
    ${note && html`<p class="small">${note}</p>`}
    ${sel.size ? html`<p class="small"><a href="#" onClick=${e => { e.preventDefault(); setSel(new Set()); }}>ล้างรายการที่เลือก</a> · ที่เลือกไว้ยังอยู่แม้เปลี่ยนตัวกรอง</p>` : ''}
    ${report && html`<${ReportBox} id=${id} rows=${picked} cols=${vis} keyOf=${keyOf} enrich=${enrich} title=${title} by=${by} photoLabel=${photoLabel} photosOn=${photos} close=${() => setReport(false)} />`}
    ${big && html`<${BigPhoto} list=${big.list} i=${big.i} close=${() => setBig(null)} />`}
  </div>`;
}

const stamp = () => { const d = new Date(), p = n => ('0' + n).slice(-2); return d.getDate() + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
const fileStamp = () => { const d = new Date(), p = n => ('0' + n).slice(-2); return (d.getFullYear() + 543) + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()); };

function ReportBox({ id, rows, cols, keyOf, enrich, title, by, photoLabel, photosOn, close }) {
  const [name, setName] = useState(title), [withPhotos, setWithPhotos] = useState(photosOn);
  const [got, setGot] = useState(null), [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), [printing, setPrinting] = useState(false);
  // Loads the details of every ticked record (one at a time) before printing or building the file.
  const gather = async () => {
    if (got && got.photos === withPhotos) return got.list;
    const list = [];
    for (let i = 0; i < rows.length; i++) {
      setBusy('กำลังโหลด ' + (i + 1) + ' จาก ' + rows.length);
      const d = enrich ? await details(id, keyOf(rows[i]), () => enrich(rows[i])) : { photos: [], fields: {} };
      list.push({ row: { ...rows[i], ...(d.fields || {}) }, photos: withPhotos ? d.photos || [] : [] });
    }
    setBusy(''); setGot({ photos: withPhotos, list }); return list;
  };
  const doPrint = async () => {
    setMsg(''); await gather(); setPrinting(true);
    setTimeout(() => { window.print(); setPrinting(false); }, 400);
  };
  const doExcel = async () => {
    setMsg('');
    try {
      const list = await gather(); setBusy('กำลังสร้างไฟล์ Excel');
      const blob = await buildWorkbook(list, cols, name, by, withPhotos);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (name || 'รายงาน').replace(/[\\/:*?"<>|]/g, ' ') + ' ' + fileStamp() + '.xlsx';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      setMsg('ดาวน์โหลดไฟล์แล้ว');
    } catch (e) { setMsg('สร้างไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง'); }
    setBusy('');
  };
  return html`<div class="modal-bg"><div class="modal">
    <h2>สร้างรายงาน ${rows.length} รายการ</h2>
    <div class="modal-body">
      <label class="f">ชื่อรายงาน<input value=${name} onInput=${e => setName(e.target.value)} onChange=${e => setName(e.target.value)} /></label>
      <p class="small">คอลัมน์ในรายงาน (${cols.length}): ${cols.map(c => c.label).join(', ')}</p>
      ${enrich && html`<label class="inline"><input type="checkbox" checked=${withPhotos} onChange=${e => { setWithPhotos(e.target.checked); setGot(null); }} />ใส่${photoLabel}ในรายงาน</label>`}
      ${busy && html`<p class="small"><b>${busy}…</b></p>`}${msg && html`<div class="msg ok">${msg}</div>`}
    </div>
    <div class="actions"><button class="primary" disabled=${!!busy} onClick=${doPrint}>พิมพ์ / บันทึก PDF</button><button class="accent" disabled=${!!busy} onClick=${doExcel}>ดาวน์โหลด Excel</button>
      <span class="sp"></span><button disabled=${!!busy} onClick=${close}>ปิด</button></div>
    <p class="small">พิมพ์: เลือกเครื่องพิมพ์ หรือเลือก "บันทึกเป็น PDF" ในกล่องพิมพ์ของเบราว์เซอร์</p>
  </div>
  ${printing && got && ReactDOM.createPortal(html`<${PrintView} list=${got.list} cols=${cols} name=${name} by=${by} withPhotos=${withPhotos} />`, document.body)}
  </div>`;
}

function PrintView({ list, cols, name, by, withPhotos }) {
  return html`<div class="print-report">
    <div class="pr-head"><div><div class="eyebrow">BRIXTON PHAHOL 50 · ทะเบียนป้ายจอดรถ</div><h1>${name}</h1></div>
      <div class="small">สร้างเมื่อ ${stamp()}${by ? ' · โดย ' + by : ''} · ${list.length} รายการ</div></div>
    <table><tr><th>#</th>${cols.map(c => html`<th>${c.label}</th>`)}</tr>
      ${list.map((x, i) => html`<tr class=${withPhotos && x.photos.length ? 'has-photo' : ''}><td>${i + 1}</td>${cols.map(c => html`<td>${c.get(x.row)}</td>`)}</tr>
        ${withPhotos && x.photos.length ? html`<tr class="pr-photos"><td></td><td colspan=${cols.length}>${x.photos.map(src => html`<img src=${src} alt="" />`)}</td></tr>` : ''}`)}
    </table></div>`;
}

// Shrinks a photo for the sheet (longest side 480 px) so a file with many records stays small enough to send.
const thumb = src => new Promise(res => {
  const im = new Image();
  im.onload = () => { const s = Math.min(1, 480 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res({ data: c.toDataURL('image/jpeg', 0.7), w: c.width, h: c.height }); };
  im.onerror = () => res(null); im.src = src;
});

export async function buildWorkbook(list, cols, name, by, withPhotos) {
  await loadLib();
  const wb = new window.ExcelJS.Workbook(); wb.creator = 'ทะเบียนป้ายจอดรถ'; wb.created = new Date();
  const ws = wb.addWorksheet('รายงาน', { views: [{ state: 'frozen', ySplit: 1 }] });
  const nPhotos = withPhotos ? Math.min(4, Math.max(0, ...list.map(x => x.photos.length))) : 0, PW = 160, PH = 120;
  ws.columns = [{ key: '_n', header: '#', width: 5 }].concat(cols.map(c => ({ key: c.k, header: c.label, width: c.w || 14 })), Array.from({ length: nPhotos }, (_, i) => ({ key: '_p' + i, header: 'รูป ' + (i + 1), width: 23 })));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C2340' } };
  ws.getRow(1).alignment = { vertical: 'middle', wrapText: true }; ws.getRow(1).height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length + 1 + nPhotos } };
  for (let i = 0; i < list.length; i++) {
    const x = list[i], vals = { _n: i + 1 }; cols.forEach(c => { vals[c.k] = c.get(x.row); });
    const row = ws.addRow(vals); row.alignment = { vertical: 'top', wrapText: true };
    const ph = (await Promise.all(x.photos.slice(0, nPhotos).map(thumb))).filter(Boolean);
    if (ph.length) row.height = PH * 0.75 + 6;
    ph.forEach((p, k) => {
      const pid = wb.addImage({ base64: p.data, extension: 'jpeg' }), s = Math.min(PW / p.w, PH / p.h);
      ws.addImage(pid, { tl: { col: cols.length + 1 + k + 0.05, row: row.number - 1 + 0.05 }, ext: { width: Math.round(p.w * s), height: Math.round(p.h * s) }, editAs: 'oneCell' });
    });
  }
  const info = wb.addWorksheet('ข้อมูลไฟล์');
  info.addRows([['รายงาน', name], ['สร้างเมื่อ', stamp()], ['สร้างโดย', by || ''], ['จำนวนรายการ', list.length], ['หมายเหตุ', withPhotos ? 'รูปในชีตเป็นรูปย่อ' : 'ไม่ได้ใส่รูป']]);
  info.getColumn(1).width = 16; info.getColumn(2).width = 60;
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// A report made of several tables, one sheet each, after a first sheet with the summary and a note (the daily
// report, P, 17 Dec 2026). sections: [{ title, cols: [{ label, w }], rows: [[text...]] }], summary: [[label, value]].
export const reportStamp = stamp;
export const reportFileStamp = fileStamp;
export async function buildSectionsWorkbook(sections, name, by, note, summary) {
  await loadLib();
  const wb = new window.ExcelJS.Workbook(); wb.creator = 'ทะเบียนป้ายจอดรถ'; wb.created = new Date();
  const head = r => { r.font = { bold: true, color: { argb: 'FFFFFFFF' } }; r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C2340' } }; r.alignment = { vertical: 'middle', wrapText: true }; };
  const top = wb.addWorksheet('สรุป');
  top.getColumn(1).width = 30; top.getColumn(2).width = 70;
  top.addRow([name]).font = { bold: true, size: 14 };
  top.addRow(['สร้างเมื่อ', stamp()]); top.addRow(['สร้างโดย', by || '']);
  if (note) { const r = top.addRow(['บันทึกส่งเวร', note]); r.alignment = { vertical: 'top', wrapText: true }; }
  top.addRow([]);
  (summary || []).forEach(([k, v]) => top.addRow([k, v]));
  const used = new Set(['สรุป']);
  sections.forEach(s => {
    let nm = s.title.replace(/[\\/:*?"<>|\[\]]/g, ' ').slice(0, 28).trim() || 'ตาราง', k = 2;
    while (used.has(nm)) nm = nm.slice(0, 26) + ' ' + k++;
    used.add(nm);
    const ws = wb.addWorksheet(nm, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [{ header: '#', width: 5 }].concat(s.cols.map(c => ({ header: c.label, width: c.w || 14 })));
    head(ws.getRow(1)); ws.getRow(1).height = 28;
    if (!s.rows.length) ws.addRow(['', 'ไม่มี']);
    s.rows.forEach((r, i) => { const row = ws.addRow([i + 1].concat(r)); row.alignment = { vertical: 'top', wrapText: true }; });
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
