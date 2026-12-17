// Photo library on the office page (P, 17 Dec 2026: "phone apps can save photos which are held in the database and the
// office can view them and add to any record", "once the office opens a new OR form, they can choose to go into the
// photo library, choose photos to go with each field of the records", and "photos can be contributed from any scanner
// user, not just guards"). Script v9 (live), test script v10. Phones send photos from the คลังรูป screen (app/photolib.js).
//
// Here: the คลังรูป page (browse, look closer, put a photo on a ป้าย, remove with a reason and the PIN), the three photo
// boxes on every ป้าย (รูปรถ, รูปป้ายทะเบียน, รูปป้ายเดิม), and the same boxes in the new ป้าย and ป้ายส้ม forms, where the
// chosen photos go onto the ป้าย right after it is issued. desk.js passes in its own helpers, so this file adds no copy
// of the sign-in, the PIN or the confirm box. The committee sees everything and changes nothing.
// Also the photo chooser for a violation the office records on its own page (PickMany, libFull, build 39).
const { useState, useEffect, useMemo } = React;

// The ป้าย fields a library photo can go into, and the kind of photo each one usually takes.
export const LIB_FIELDS = [['vehicle_photo', 'รูปรถ', 'รถทั้งคัน'], ['plate_photo', 'รูปป้ายทะเบียน', 'ทะเบียนรถ'], ['old_tag_photo', 'รูปป้ายเดิม', 'ป้ายแบบเก่า']];
const FIELD_TH = Object.assign(Object.fromEntries(LIB_FIELDS.map(([k, l]) => [k, l])), { item: '(งานติดตาม)' });
const digits = v => String(v || '').replace(/\D/g, '');

export function makePhotoLib({ html, call, ask, toast, errText, unitLabel, Msg }) {
  // One list for the whole page, loaded once and again after a send, a change or "โหลดใหม่".
  let lib = null, libP = null;
  const subs = new Set();
  const loadLib = (force) => {
    if (libP && !force) return libP;
    libP = call({ action: 'libPhotos' }).then(j => { lib = j.ok ? j : { ok: false, error: j.error, photos: [] }; subs.forEach(f => f(lib)); return lib; })
      .catch(() => { lib = { ok: false, error: 'โหลดคลังรูปไม่สำเร็จ', photos: [] }; libP = null; subs.forEach(f => f(lib)); return lib; });
    return libP;
  };
  function useLib() {
    const [l, setL] = useState(lib);
    useEffect(() => { subs.add(setL); if (!lib) loadLib(); else setL(lib); return () => subs.delete(setL); }, []);
    return l;
  }

  // Small copies, asked for in batches (60 at most per call) and kept for the visit.
  const thumbs = new Map(), waiting = new Set(), tsubs = new Set();
  let timer = null;
  const wantThumb = id => {
    if (thumbs.has(id) || waiting.has(id)) return;
    waiting.add(id); clearTimeout(timer);
    timer = setTimeout(async () => {
      const ids = [...waiting].slice(0, 60); ids.forEach(x => waiting.delete(x));
      const j = await call({ action: 'libThumbs', ids }).catch(() => ({}));
      ids.forEach(x => thumbs.set(x, (j.thumbs || {})[x] || ''));
      tsubs.forEach(f => f(n => n + 1));
      if (waiting.size) wantThumb([...waiting][0]);
    }, 40);
  };
  function Thumb({ id, h = 96, onClick, sel }) {
    const [, tick] = useState(0);
    useEffect(() => { tsubs.add(tick); wantThumb(id); return () => tsubs.delete(tick); }, [id]);
    const src = thumbs.get(id);
    const box = 'height:' + h + 'px;width:' + Math.round(h * 4 / 3) + 'px;border-radius:4px;border:' + (sel ? '3px solid #C2410C' : '1px solid rgba(12,35,64,.18)') + ';background:#EEF1F5;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:' + (onClick ? 'pointer' : 'default');
    return html`<div style=${box} onClick=${onClick} data-lib-thumb=${id}>${src ? html`<img src=${src} alt=${id} style="width:100%;height:100%;object-fit:cover" />` : html`<span class="small">${src === '' ? 'ไม่มีรูป' : '…'}</span>`}</div>`;
  }

  const who = p => String(p.taken_by || '').replace(/\s*\([^)]*\)\s*$/, '');
  const ROLE_TH = { guard: 'รปภ.', office: 'สำนักงาน', committee: 'กรรมการ' };
  const usedText = p => (p.used || []).map(u => u.serial + ' ' + (FIELD_TH[u.field] || u.field)).join(', ');
  // How well a photo fits the record being filled in: same plate number, same unit, same ป้าย seen.
  const score = (p, hint) => {
    if (!hint) return 0;
    let n = 0;
    const pd = digits(p.plate), hd = digits(hint.plate_number || hint.plate);
    if (hd && pd && pd.endsWith(hd)) n += 4;
    if (hint.room_no && p.room_no === String(hint.room_no)) n += 2;
    if (hint.serial && p.serial_seen === hint.serial) n += 2;
    return n;
  };

  // A closer look: the full photo, its details, and for the office, put it on a ป้าย or remove it.
  function Viewer({ p, ro, tags, unitOf, close, after }) {
    const [big, setBig] = useState(''), [serial, setSerial] = useState(''), [field, setField] = useState(''), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
    useEffect(() => { call({ action: 'libPhoto', photo_id: p.photo_id }).then(j => setBig(j.ok ? j.data : '')); }, [p.photo_id]);
    useEffect(() => { const f = LIB_FIELDS.find(x => x[2] === p.kind); setField(f ? f[0] : ''); }, [p.photo_id]);
    const near = useMemo(() => (tags || []).filter(t => t.room_no && score(p, { plate_number: t.plate_number, room_no: t.room_no }) > 0).map(t => t.serial), [p, tags]);
    const t = (tags || []).find(x => x.serial === serial.trim().toUpperCase());
    const attach = async () => {
      if (!t || !field) return;
      if (t[field]) { const a = await ask({ title: 'ป้าย ' + t.serial + ' มี' + FIELD_TH[field] + 'อยู่แล้ว ใช้รูปนี้แทน?', ok: 'ใช้รูปนี้แทน', body: html`<p class="small">รูปเดิมยังอยู่ใน Drive แต่จะไม่แสดงที่ป้ายนี้</p>` }); if (!a.ok) return; }
      setBusy(true); setMsg(null);
      const j = await call({ action: 'attachLibPhoto', photo_id: p.photo_id, serial: t.serial, field }).catch(() => ({ ok: false }));
      setBusy(false);
      if (!j.ok) return setMsg({ ok: false, text: errText(j.error, j) });
      setMsg({ ok: true, text: 'ใส่รูปนี้เป็น' + FIELD_TH[field] + 'ของป้าย ' + t.serial + ' แล้ว' });
      after(true);
    };
    const remove = async () => {
      const a = await ask({ title: 'ลบรูป ' + p.photo_id + ' ออกจากคลังรูป?', ok: 'ลบรูป', danger: true, pin: true, reasons: (lib && lib.remove_reasons) || [],
        body: html`<p>รูปนี้จะไม่แสดงในคลังรูปอีก ไฟล์ยังเก็บไว้ใน Drive</p>${p.used && p.used.length ? html`<p class="small">ป้ายที่ใช้รูปนี้อยู่ (${usedText(p)}) ยังแสดงรูปนี้ต่อ</p>` : ''}` });
      if (!a.ok) return;
      setBusy(true);
      const j = await call({ action: 'removeLibPhoto', photo_id: p.photo_id, reason: a.reason, confirm_pin: a.pin }).catch(() => ({ ok: false }));
      setBusy(false);
      if (!j.ok) return setMsg({ ok: false, text: errText(j.error, j) });
      toast('ลบรูป ' + p.photo_id + ' ออกจากคลังรูปแล้ว'); close(); after(true);
    };
    return html`<div class="modal-bg" style="z-index:55" onClick=${e => e.target === e.currentTarget && close()}><div class="modal wide" role="dialog" aria-modal="true" data-lib-viewer>
      <h2>${p.kind} · ${p.photo_id}</h2>
      <div style="text-align:center;background:#0C2340;border-radius:4px;min-height:200px;display:flex;align-items:center;justify-content:center">
        ${big ? html`<img src=${big} alt=${p.photo_id} style="max-width:100%;max-height:60vh;object-fit:contain" />` : html`<span style="color:#fff">กำลังโหลดรูป…</span>`}</div>
      <p class="small" style="margin-top:8px">ส่งเมื่อ ${p.taken_at} โดย ${who(p)} (${ROLE_TH[p.role] || p.role})
        ${p.plate ? ' · ทะเบียน ' + p.plate : ''}${p.room_no ? ' · ' + unitLabel(unitOf[p.room_no], p.room_no) : ''}${p.serial_seen ? ' · ป้ายที่เห็น ' + p.serial_seen : ''}</p>
      ${p.used && p.used.length ? html`<p class="small">ใช้อยู่ที่: <b>${usedText(p)}</b></p>` : ''}
      ${!ro && html`<div class="grid" style="margin-top:8px">
        <label class="f">ใส่ที่ป้าย<input class="mono" list="dl-lib-serials" value=${serial} placeholder="เช่น OR014" onChange=${e => setSerial(e.target.value)} onInput=${e => setSerial(e.target.value)} />
          <datalist id="dl-lib-serials">${[...near, ...(tags || []).filter(x => near.indexOf(x.serial) < 0).map(x => x.serial)].map(s => html`<option value=${s} />`)}</datalist></label>
        <label class="f">ช่องรูป<select value=${field} onChange=${e => setField(e.target.value)}><option value="">— เลือก —</option>${LIB_FIELDS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></label>
        <div class="f w2" style="align-self:end">${t ? html`<span class="small">${unitLabel(unitOf[t.room_no], t.room_no) || 'ยังไม่ออกให้ห้องใด'} · ${[t.plate_letters, t.plate_number].filter(Boolean).join(' ') || 'ไม่มีทะเบียน'}</span>` : serial ? html`<span class="small warn-text">ไม่พบเลขป้ายนี้</span>` : near.length ? html`<span class="small">ป้ายที่ทะเบียนหรือห้องตรงกับรูป: ${near.join(', ')}</span>` : ''}</div>
      </div>`}
      <${Msg} m=${msg} />
      <div class="actions" style="margin-top:10px">${!ro && html`<button class="primary" disabled=${busy || !t || !field} onClick=${attach} data-lib-attach>ใส่รูปนี้ที่ป้าย</button>`}
        <span class="sp"></span>${!ro && html`<button class="danger" disabled=${busy} onClick=${remove}>ลบออกจากคลังรูป</button>`}<button onClick=${close}>ปิด</button></div>
    </div></div>`;
  }

  // The คลังรูป page: newest first, one card per send, with filters.
  function LibraryTab({ data, ro, unitOf, reload }) {
    const l = useLib();
    const [kind, setKind] = useState(''), [q, setQ] = useState(''), [unused, setUnused] = useState(false), [open, setOpen] = useState(null), [shown, setShown] = useState(30);
    if (!l) return html`<div class="card">กำลังโหลดคลังรูป…</div>`;
    if (!l.ok) return html`<div class="card"><div class="msg bad">${errText(l.error)}</div><p class="small">คลังรูปต้องใช้สคริปต์ฐานข้อมูลรุ่นที่มีคลังรูป</p></div>`;
    const ql = q.trim().toLowerCase().replace(/\s+/g, '');
    const list = l.photos.filter(p => (!kind || p.kind === kind) && (!unused || !(p.used || []).length) &&
      (!ql || [p.photo_id, p.plate, p.room_no, p.serial_seen, who(p), p.taken_at, usedText(p)].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)));
    const sets = []; list.forEach(p => { const s = sets[sets.length - 1]; if (s && s.id === p.set_id) s.photos.push(p); else sets.push({ id: p.set_id, photos: [p] }); });
    const after = () => { loadLib(true); reload(); };
    return html`<div data-lib-tab>
      <div class="card"><h2>คลังรูป · รูปที่ส่งจากโทรศัพท์</h2>
        <p class="small">ทุกคนที่ใช้แอปสแกน (รปภ. สำนักงาน กรรมการ) ส่งรูปเข้าคลังได้จากปุ่ม "คลังรูป" ในหน้าสแกน คลิกรูปเพื่อดูรูปใหญ่${ro ? '' : ' ใส่รูปที่ป้าย หรือลบรูป'} หรือเลือกรูปจากช่องรูปในฟอร์มป้ายและฟอร์มออกป้ายใหม่</p>
        <div class="filters"><input placeholder="ค้นหา ทะเบียน ห้อง เลขป้าย ผู้ส่ง" value=${q} onChange=${e => setQ(e.target.value)} onInput=${e => setQ(e.target.value)} />
          <select value=${kind} onChange=${e => setKind(e.target.value)}><option value="">รูปทุกชนิด</option>${(l.kinds || []).map(k => html`<option value=${k}>${k}</option>`)}</select>
          <label><input type="checkbox" checked=${unused} onChange=${e => setUnused(e.target.checked)} />ยังไม่ได้ใส่ที่ป้ายใด</label>
          <span class="small">${list.length} รูป</span><span class="sp"></span><button onClick=${() => loadLib(true)}>โหลดใหม่</button></div>
      </div>
      ${!sets.length ? html`<div class="card small">${l.photos.length ? 'ไม่มีรูปที่ตรงกับตัวกรอง' : 'ยังไม่มีรูปในคลัง'}</div>` : ''}
      ${sets.slice(0, shown).map(s => { const p0 = s.photos[0]; return html`<div class="card" data-lib-set=${s.id}>
        <div class="small" style="margin-bottom:6px"><b>${p0.taken_at}</b> · ${who(p0)} (${ROLE_TH[p0.role] || p0.role})${p0.plate ? html` · ทะเบียน <b class="mono">${p0.plate}</b>` : ''}${p0.room_no ? ' · ' + unitLabel(unitOf[p0.room_no], p0.room_no) : ''}${p0.serial_seen ? html` · ป้ายที่เห็น <b class="mono">${p0.serial_seen}</b>` : ''}</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px">${s.photos.map(p => html`<div style="width:128px">
          <${Thumb} id=${p.photo_id} onClick=${() => setOpen(p)} />
          <div class="small" style="margin-top:2px"><b>${p.kind}</b> <span class="mono">${p.photo_id}</span></div>
          ${(p.used || []).length ? html`<div class="small" style="color:#1B6B3A">ใช้ที่ ${usedText(p)}</div>` : ''}</div>`)}</div>
      </div>`; })}
      ${sets.length > shown ? html`<div class="actions"><button onClick=${() => setShown(shown + 30)}>แสดงเพิ่ม</button></div>` : ''}
      ${open && html`<${Viewer} p=${l.photos.find(x => x.photo_id === open.photo_id) || open} ro=${ro} tags=${data.tags} unitOf=${unitOf} close=${() => setOpen(null)} after=${after} />`}
    </div>`;
  }

  // Choose a photo for one field. Photos that match the record come first. The list starts with the kind the field
  // usually takes, and "ทุกชนิด" shows the rest.
  function Picker({ field, hint, unitOf, onPick, close }) {
    const l = useLib();
    const fk = (LIB_FIELDS.find(x => x[0] === field) || [])[2] || '';
    const [all, setAll] = useState(false);
    if (!l) return null;
    const list = (l.photos || []).filter(p => all || !fk || p.kind === fk).map(p => [score(p, hint), p]).sort((a, b) => b[0] - a[0]).map(x => x[1]).slice(0, 60);
    return html`<div class="modal-bg" style="z-index:56" onClick=${e => e.target === e.currentTarget && close()}><div class="modal wide" role="dialog" aria-modal="true" data-lib-picker>
      <h2>เลือก${FIELD_TH[field]}จากคลังรูป</h2>
      ${!l.ok ? html`<div class="msg bad">${errText(l.error)}</div>` : html`
        <div class="filters"><label><input type="checkbox" checked=${all} onChange=${e => setAll(e.target.checked)} />แสดงรูปทุกชนิด (ไม่ใช่เฉพาะ${fk || 'ชนิดนี้'})</label><span class="sp"></span><button onClick=${() => loadLib(true)}>โหลดใหม่</button></div>
        ${list.length ? html`<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px">${list.map(p => html`<div style="width:128px">
          <${Thumb} id=${p.photo_id} onClick=${() => onPick(p)} />
          <div class="small"><b>${p.kind}</b>${score(p, hint) ? html` <span class="pill ok">ตรงกับฟอร์ม</span>` : ''}</div>
          <div class="small">${p.taken_at.split(' ').slice(0, 3).join(' ')} · ${who(p)}</div>
          <div class="small mono">${[p.plate, p.room_no && unitLabel(unitOf && unitOf[p.room_no], p.room_no)].filter(Boolean).join(' · ')}</div></div>`)}</div>`
        : html`<p class="small">ไม่มีรูป${all ? '' : 'ชนิด ' + fk} ในคลัง ให้ส่งรูปจากปุ่ม "คลังรูป" ในหน้าสแกนของแอป</p>`}`}
      <div class="actions" style="justify-content:flex-end;margin-top:10px"><button onClick=${close}>ยกเลิก</button></div>
    </div></div>`;
  }

  // The three photo boxes on a saved ป้าย. A change saves at once (no separate save button).
  function PhotoSlots({ tag, ro, unitOf, reload }) {
    const l = useLib();
    const [pick, setPick] = useState(''), [imgs, setImgs] = useState({}), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
    const sig = LIB_FIELDS.map(([k]) => tag[k] || '').join('|');
    useEffect(() => {
      let live = true; setImgs({});
      LIB_FIELDS.forEach(([k]) => { if (tag[k]) call({ action: 'photo', serial: tag.serial, field: k, small: true }).then(j => live && setImgs(m => ({ ...m, [k]: j.ok ? j.data : '' }))); });
      return () => { live = false; };
    }, [tag.serial, sig]);
    if (!l || !l.ok) return null; // the script has no library yet: the ป้าย form stays as it was
    const put = async (k, p) => {
      setPick(''); setBusy(true); setMsg(null);
      const j = await call(p ? { action: 'attachLibPhoto', serial: tag.serial, field: k, photo_id: p.photo_id } : { action: 'attachLibPhoto', serial: tag.serial, field: k, clear: true }).catch(() => ({ ok: false }));
      setBusy(false);
      if (!j.ok) return setMsg({ ok: false, text: errText(j.error, j) });
      setMsg({ ok: true, text: (p ? 'ใส่' : 'เอา') + FIELD_TH[k] + (p ? 'ที่ป้าย ' : 'ออกจากป้าย ') + tag.serial + ' แล้ว' });
      loadLib(true); reload();
    };
    const clear = async k => { const a = await ask({ title: 'เอา' + FIELD_TH[k] + 'ออกจากป้าย ' + tag.serial + '?', ok: 'เอารูปออก', body: html`<p class="small">รูปยังอยู่ในคลังรูปและใน Drive</p>` }); if (a.ok) put(k, null); };
    return html`<div data-photo-slots style="margin-top:8px"><div style="display:flex;gap:14px;flex-wrap:wrap">
      ${LIB_FIELDS.map(([k, label]) => html`<div style="width:150px" data-slot=${k}><div class="small"><b>${label}</b></div>
        <div style="height:96px;width:128px;border-radius:4px;border:1px dashed rgba(12,35,64,.3);background:#F6F8FA;display:flex;align-items:center;justify-content:center;overflow:hidden">
          ${tag[k] ? (imgs[k] ? html`<img src=${imgs[k]} alt=${label} style="width:100%;height:100%;object-fit:cover" />` : html`<span class="small">${imgs[k] === '' ? 'เปิดรูปไม่ได้' : '…'}</span>`) : html`<span class="small">ไม่มีรูป</span>`}</div>
        ${!ro && html`<div style="display:flex;gap:4px;margin-top:4px"><button disabled=${busy} onClick=${() => setPick(k)} style="padding:2px 8px">${tag[k] ? 'เปลี่ยน' : 'เลือกจากคลังรูป'}</button>${tag[k] && html`<button disabled=${busy} onClick=${() => clear(k)} style="padding:2px 8px">เอาออก</button>`}</div>`}
      </div>`)}</div>
      <${Msg} m=${msg} />
      ${pick && html`<${Picker} field=${pick} hint=${{ plate_number: tag.plate_number, room_no: tag.room_no, serial: tag.serial }} unitOf=${unitOf} onPick=${p => put(pick, p)} close=${() => setPick('')} />`}
    </div>`;
  }

  // The same three boxes in a form that issues a new ป้าย. Nothing is saved until the ป้าย is issued, then
  // attachPicks() puts the chosen photos on it.
  function PickSlots({ picks, setPicks, hint, unitOf }) {
    const l = useLib();
    const [pick, setPick] = useState('');
    if (!l || !l.ok) return null;
    return html`<div data-pick-slots style="margin-top:8px"><div class="small" style="margin-bottom:4px">รูปจากคลังรูป (ใส่ที่ป้ายหลังกดออกป้าย)</div>
      <div style="display:flex;gap:14px;flex-wrap:wrap">${LIB_FIELDS.map(([k, label]) => html`<div style="width:150px" data-slot=${k}><div class="small"><b>${label}</b></div>
        ${picks[k] ? html`<${Thumb} id=${picks[k].photo_id} onClick=${() => setPick(k)} />` : html`<div style="height:96px;width:128px;border-radius:4px;border:1px dashed rgba(12,35,64,.3);background:#F6F8FA;display:flex;align-items:center;justify-content:center"><span class="small">ไม่มีรูป</span></div>`}
        <div style="display:flex;gap:4px;margin-top:4px"><button onClick=${() => setPick(k)} style="padding:2px 8px">${picks[k] ? 'เปลี่ยน' : 'เลือกจากคลังรูป'}</button>${picks[k] && html`<button onClick=${() => setPicks({ ...picks, [k]: null })} style="padding:2px 8px">เอาออก</button>`}</div>
      </div>`)}</div>
      ${pick && html`<${Picker} field=${pick} hint=${hint} unitOf=${unitOf} onPick=${p => { setPicks({ ...picks, [pick]: p }); setPick(''); }} close=${() => setPick('')} />`}
    </div>`;
  }
  // Puts the chosen photos on a ป้าย that was just issued. Returns the fields that failed.
  async function attachPicks(serial, picks) {
    const bad = [];
    for (const [k] of LIB_FIELDS) {
      if (!picks[k]) continue;
      const j = await call({ action: 'attachLibPhoto', serial, field: k, photo_id: picks[k].photo_id }).catch(() => ({ ok: false }));
      if (!j.ok) bad.push(FIELD_TH[k]);
    }
    if (bad.length) toast('ออกป้าย ' + serial + ' แล้ว แต่ใส่' + bad.join(' ') + 'ไม่สำเร็จ ใส่อีกครั้งได้ที่ป้ายนั้น');
    if (Object.values(picks).some(Boolean)) loadLib(true);
    return bad;
  }

  // Choose several photos at once, for a violation the office records on this page. Click a photo to choose it or
  // to take it back. Photos that match the record come first. `max` is how many more the form can take.
  function PickMany({ hint, unitOf, max, chosen, onDone, close }) {
    const l = useLib();
    const [sel, setSel] = useState(chosen || []), [kind, setKind] = useState('');
    if (!l) return null;
    const ids = sel.map(p => p.photo_id);
    const list = (l.photos || []).filter(p => !kind || p.kind === kind).map(p => [score(p, hint), p]).sort((a, b) => b[0] - a[0]).map(x => x[1]).slice(0, 90);
    const flip = p => setSel(ids.indexOf(p.photo_id) >= 0 ? sel.filter(x => x.photo_id !== p.photo_id) : sel.length < max ? sel.concat([p]) : sel);
    return html`<div class="modal-bg" style="z-index:56" onClick=${e => e.target === e.currentTarget && close()}><div class="modal wide" role="dialog" aria-modal="true" data-lib-pickmany>
      <h2>เลือกรูปจากคลังรูป</h2>
      ${!l.ok ? html`<div class="msg bad">${errText(l.error)}</div>` : html`
        <div class="filters"><select value=${kind} onChange=${e => setKind(e.target.value)}><option value="">รูปทุกชนิด</option>${(l.kinds || []).map(k => html`<option value=${k}>${k}</option>`)}</select>
          <span class="small">เลือกแล้ว ${sel.length} จาก ${max} รูป</span><span class="sp"></span><button onClick=${() => loadLib(true)}>โหลดใหม่</button></div>
        ${list.length ? html`<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px">${list.map(p => html`<div style="width:128px">
          <${Thumb} id=${p.photo_id} sel=${ids.indexOf(p.photo_id) >= 0} onClick=${() => flip(p)} />
          <div class="small"><b>${p.kind}</b>${score(p, hint) ? html` <span class="pill ok">ตรงกับฟอร์ม</span>` : ''}</div>
          <div class="small">${p.taken_at.split(' ').slice(0, 3).join(' ')} · ${who(p)}</div>
          <div class="small mono">${[p.plate, p.room_no && unitLabel(unitOf && unitOf[p.room_no], p.room_no)].filter(Boolean).join(' · ')}</div></div>`)}</div>`
        : html`<p class="small">ยังไม่มีรูปในคลัง ให้ส่งรูปจากปุ่ม "คลังรูป" ในหน้าสแกนของแอป</p>`}`}
      <div class="actions" style="justify-content:flex-end;margin-top:10px"><button onClick=${close}>ยกเลิก</button><button class="primary" onClick=${() => onDone(sel)}>ใช้รูปที่เลือก (${sel.length})</button></div>
    </div></div>`;
  }
  // The full-size photo of a library entry, as a data URL ('' when the script cannot open it).
  const libFull = id => call({ action: 'libPhoto', photo_id: id }).then(j => (j.ok && j.data) || '').catch(() => '');

  return { LibraryTab, PhotoSlots, PickSlots, PickMany, Thumb, Viewer, attachPicks, libFull, useLib, loadLib, usedText, who };
}
