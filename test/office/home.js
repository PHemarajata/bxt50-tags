// Home page of the office portal (P, 18 Dec 2026: "a home page with big buttons that lead to related workflows/tasks").
// The portal opens here after sign-in. On it: one search box (room, house number, plate, ป้าย number or name), the
// งานวันนี้ figures (the overview strip, moved here from the top of every page), and big buttons in five groups by
// what starts the job (review section 5).
// Four jobs have their own step forms: ออกป้ายใหม่ (P1), มอบป้ายที่รอรับ (P2), ผู้เช่าย้ายเข้า (P3) and
// ค้างชำระ / ชำระแล้ว (P6). They save with the same script actions and keep every check the unit page has
// (plate needed unless ป้ายแดง, plate warnings, tenant ป้าย end with the lease, the confirm on ค่าส่วนกลาง).
// The other buttons open the page that does the job, some through a unit picker and a one-line hint over the unit.
// desk.js passes in its own helpers, as with office/photos.js, so the sign-in, the PIN and the confirm box stay there.
// The committee sees the page, the search and the figures. The step forms and the other office jobs are office only.
const { useState, useMemo } = React;

const norm = s => String(s || '').toLowerCase().replace(/[\s·\-.]/g, '');
const phoneOk = p => /^0\d{8,9}$/.test(String(p || '').replace(/\D/g, ''));
const lettersOk = s => /^\d?[ก-ฮ]{1,3}$/.test(String(s || '').replace(/\s/g, ''));
const numberOk = s => /^\d{1,4}$/.test(String(s || '').trim());
// Statuses the guard phone treats as off the car (app/registry.js), the rest of a unit in arrears read ระงับสิทธิ์จอด.
const ON_CAR_OFF = ['', 'ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว'];
const PAID = 'ชำระปกติ';

// One-line hints over the unit for the jobs that have no step form yet. Each names the box to change.
export const JOB_HINTS = {
  renew: ['ต่อสัญญาเช่า', 'แก้วันสิ้นสุดสัญญาเช่า แล้วกดบันทึกข้อมูลห้อง ระบบจะถามเรื่องวันหมดอายุป้ายผู้เช่า'],
  moveout: ['ผู้เช่าย้ายออก', 'เปลี่ยนสถานะป้ายผู้เช่า (CR หรือ MR) เป็น "คืนแล้ว" แล้วกดบันทึกป้าย จากนั้นเปลี่ยนผู้อยู่อาศัยเป็นเจ้าของร่วม แล้วกดบันทึกข้อมูลห้อง'],
  car: ['เปลี่ยนรถ', 'แก้หมวดอักษร เลขทะเบียน จังหวัด และสี ในกรอบป้าย แล้วกดบันทึกป้าย ทะเบียนเดิมจะเก็บไว้ในประวัติให้เอง'],
  lost: ['ป้ายหาย', 'เปลี่ยนสถานะป้ายที่หายเป็น "สูญหาย" แล้วกดบันทึกป้าย ถ้าจะออกป้ายใหม่ ใช้ "+ ออกป้ายใหม่ให้ห้องนี้" ด้านล่าง'],
  return: ['คืนป้าย', 'เปลี่ยนสถานะป้ายเป็น "คืนแล้ว" (หรือ "ยกเลิก" ถ้าไม่ได้ป้ายคืน) แล้วกดบันทึกป้าย'],
  sold: ['ขายห้อง', 'ป้ายของเจ้าของเดิมเปลี่ยนสถานะเป็น "คืนแล้ว" ก่อน แล้วแก้ชื่อและเบอร์เจ้าของร่วมเป็นเจ้าของใหม่ กดบันทึกข้อมูลห้อง'],
  wrong: ['แก้รายการที่บันทึกผิด', 'ป้ายที่ลงผิดห้อง ใช้ "ย้ายไปห้อง…" ข้างปุ่มบันทึกป้าย ห้องที่บันทึกซ้ำหรือผิด ใช้ "ลบห้องนี้" ท้ายหน้าห้อง (กู้คืนได้จากรายการที่ลบ)'],
};

export function makeHome(h) {
  const { html, call, errText, unitLabel, Msg, Field, PlateWarn, plateOk, plateWarnings, missing, held, type, TYPE_TH, pillCls,
    phoneDate, thaiShort, today, useDirty, ownerName, tenantName, houseNo, roomSort, ARREARS, OWNER, TENANT, tagYear } = h;
  const yearEnd = () => '31 ธ.ค. ' + String(+(tagYear || 2570)).slice(2);

  // What the guard phone shows for a ป้าย, the same order as app/registry.js and app/logic.js (status()).
  function guardSees(t, u, st) {
    st = String(st == null ? t.tag_status : st).trim();
    if (u && u.common_fee_status === ARREARS && ON_CAR_OFF.indexOf(st) < 0) return 'ระงับสิทธิ์จอด';
    if (st === 'รอรับ') return 'รอรับป้าย';
    if (!st || st === 'ยังไม่ออก') return 'ยังไม่ออกป้าย';
    if (st === 'สูญหาย') return 'แจ้งหาย';
    if (st === 'ยกเลิก') return 'ยกเลิกแล้ว';
    if (st === 'คืนแล้ว') return 'คืนป้ายแล้ว';
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const exp = phoneDate(t.expiry_date) || new Date(+(tagYear || 2570) - 543, 11, 31);
    const days = Math.round((exp - now) / 86400000);
    return days < 0 ? 'ป้ายหมดอายุ' : days <= 30 ? 'ป้ายใกล้หมดอายุ' : 'ป้ายใช้ได้';
  }

  // Search over units: room, house number, ป้าย number, plate (on a ป้าย or in the plate history), name, phone.
  // Exact room, house number and ป้าย number come first.
  function searchUnits(data, q, keep) {
    const qn = norm(q).replace(/^ห้อง/, '');
    if (!qn) return [];
    const tagsBy = {}, platesBy = {};
    data.tags.forEach(t => { if (t.room_no) (tagsBy[t.room_no] = tagsBy[t.room_no] || []).push(t); });
    (data.plates || []).forEach(p => { (platesBy[p.room_no] = platesBy[p.room_no] || []).push(p); });
    const pk = p => norm((p.plate_letters || '') + (p.plate_number || '')) || norm(p.plate);
    const out = [];
    data.units.forEach(u => {
      if (keep && !keep(u)) return;
      const tags = (tagsBy[u.room_no] || []).slice().sort((a, b) => (held(b) - held(a)) || a.serial.localeCompare(b.serial));
      let s = 9;
      if (norm(u.room_no) === qn || norm(u.address_no) === qn || tags.some(t => norm(t.serial) === qn)) s = 0;
      else if (tags.some(t => pk(t) && pk(t).includes(qn))) s = 1;
      else if (norm(u.room_no).startsWith(qn) || norm(u.address_no).includes(qn) || tags.some(t => norm(t.serial).includes(qn))) s = 2;
      else if ((platesBy[u.room_no] || []).some(p => pk(p) && pk(p).includes(qn)) || [ownerName(u), tenantName(u), u.owner_phone, u.tenant_phone].some(x => x && norm(x).includes(qn))) s = 3;
      if (s < 9) out.push({ u, tags, s });
    });
    return out.sort((a, b) => a.s - b.s || houseNo(a.u.address_no) - houseNo(b.u.address_no) || roomSort(a.u, b.u));
  }
  function UnitHits({ rows, onPick, sel, attr, max = 12 }) {
    return html`<div class="unit-hits">
      ${rows.slice(0, max).map(({ u, tags }) => html`<button type="button" key=${u.room_no} class=${'unit-hit' + (sel === u.room_no ? ' on' : '')} ...${{ [attr]: u.room_no }} onClick=${() => onPick(u.room_no)}>
        <b>${unitLabel(u)}</b><span class="hit-tags">${tags.length ? tags.map(t => html`<span class=${pillCls(t)}>${t.serial}</span>`) : html`<span class="small">ยังไม่มีป้าย</span>`}</span>
        <span class="small">${ownerName(u) || 'ไม่มีชื่อเจ้าของ'}${u.resident_type === TENANT ? ' · ผู้เช่า ' + (tenantName(u) || '—') : ''}${u.common_fee_status === ARREARS ? ' · ค้างชำระค่าส่วนกลาง' : ''}</span></button>`)}
      ${rows.length > max ? html`<div class="small">และอีก ${rows.length - max} ห้อง พิมพ์ให้ละเอียดขึ้น</div>` : ''}</div>`;
  }
  // Unit picker used by the step forms and the hint jobs.
  function UnitPick({ data, room, onPick, keep, note }) {
    const [q, setQ] = useState('');
    const rows = useMemo(() => searchUnits(data, q, keep), [data, q]);
    return html`<div class="unit-pick">
      <label class="f">ค้นหาห้อง (เลขห้อง บ้านเลขที่ ทะเบียนรถ เลขป้าย หรือชื่อ)<input data-unit-pick-q value=${q} autofocus onChange=${e => setQ(e.target.value)} placeholder="เช่น 303 หรือ 3/34" /></label>
      ${note ? html`<p class="small">${note}</p>` : ''}
      ${q.trim() ? rows.length ? html`<${UnitHits} rows=${rows} sel=${room} attr="data-unit-pick" onPick=${onPick} />` : html`<p class="small">ไม่พบห้องที่ตรงกับ "${q}"</p>` : ''}
    </div>`;
  }

  // ── Step form shell: step names on top, Back and Next, the last step is the confirm screen with one save button. ──
  function Steps({ id, title, labels, at, setAt, canNext, why, body, save, saveLabel, busy, msg, close, done, danger }) {
    const last = at === labels.length - 1;
    return html`<div class="card wiz" data-wizard=${id}>
      <div class="wiz-head"><h2>${title}</h2>
        <ol class="wiz-steps">${labels.map((l, i) => html`<li key=${i} class=${i === at ? 'on' : i < at ? 'past' : ''}>${l}</li>`)}</ol></div>
      ${done ? html`<div class="wiz-done" data-wiz-done>${done}</div>` : html`<div class="wiz-body" data-wiz-step=${at}>${body}</div>`}
      <${Msg} m=${msg} />
      <div class="actions wiz-actions">
        ${done ? html`<button class="primary" data-wiz-home onClick=${() => close(true)}>กลับหน้าแรก</button>` : html`
          <button data-wiz-cancel disabled=${busy} onClick=${() => close(false)}>ยกเลิก</button><span class="sp"></span>
          ${at > 0 ? html`<button data-wiz-back disabled=${busy} onClick=${() => setAt(at - 1)}>ย้อนกลับ</button>` : ''}
          ${last ? html`<button class=${danger ? 'danger' : 'accent'} data-wiz-save disabled=${busy || !canNext} onClick=${save}>${busy ? 'กำลังบันทึก…' : saveLabel}</button>`
            : html`<button class="primary" data-wiz-next disabled=${!canNext} onClick=${() => setAt(at + 1)}>ถัดไป</button>`}`}
      </div>
      ${!done && why ? html`<div class="small warn-text" data-wiz-why>${why}</div>` : ''}
    </div>`;
  }
  // Runs saves one after another and stops at the first refusal. Returns true when all went through.
  async function runAll(list, setMsg) {
    for (const [body, fail] of list) {
      try { const j = await call(body); if (!j.ok) { setMsg({ ok: false, text: fail + errText(j.error, j) }); return false; } }
      catch (e) { setMsg({ ok: false, text: fail + errText(e.message) }); return false; }
    }
    return true;
  }
  const Choice = ({ value, set, opts, attr }) => html`<div class="choice">${opts.map(([v, label, sub]) => html`<button type="button" key=${v} class=${'choice-btn' + (value === v ? ' on' : '')} ...${{ [attr]: v }} aria-pressed=${value === v ? 'true' : 'false'} onClick=${() => set(v)}>
    <b>${label}</b>${sub ? html`<span class="small">${sub}</span>` : ''}</button>`)}</div>`;
  const Sentence = ({ children }) => html`<p class="wiz-sentence" data-wiz-sentence>${children}</p>`;

  // Missing owner name or phone, filled in the step form (the script refuses a unit save without the owner's name).
  const ownerNeeds = (u, phone) => {
    const has = k => String(u[k] || '').trim() !== '';
    return { name: !has('owner_company') && !(has('owner_first_name') && has('owner_last_name')), phone: phone && !has('owner_phone') };
  };
  function OwnerFix({ need, f, setF }) {
    if (!need.name && !need.phone) return null;
    const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
    return html`<div class="owner-fix" data-owner-fix><b>เติมข้อมูลเจ้าของร่วมที่ยังขาด</b>
      <div class="grid">${need.name ? html`${F('ชื่อเจ้าของ', 'owner_first_name')} ${F('นามสกุลเจ้าของ', 'owner_last_name')}` : ''}
        ${need.phone ? F('โทรศัพท์เจ้าของ', 'owner_phone', { mono: true, ph: '081-234-5678' }) : ''}</div></div>`;
  }
  const ownerFixOk = (need, f) => (!need.name || (String(f.owner_first_name || '').trim() && String(f.owner_last_name || '').trim())) && (!need.phone || phoneOk(f.owner_phone));
  const ownerFixFields = (need, f) => Object.assign({}, need.name ? { owner_first_name: f.owner_first_name.trim(), owner_last_name: f.owner_last_name.trim() } : {}, need.phone ? { owner_phone: f.owner_phone } : {});
  const UnitCard = ({ u, tags, children }) => html`<div class="unit-sum" data-unit-sum=${u.room_no}><b>${unitLabel(u)}</b>
    <span class="small">${ownerName(u) || 'ไม่มีชื่อเจ้าของ'} · ${u.resident_type || 'ยังไม่ระบุผู้อยู่อาศัย'}${u.resident_type === TENANT && tenantName(u) ? ' (' + tenantName(u) + ')' : ''}</span>
    <span>${tags.filter(held).map(t => html`<span class=${pillCls(t)}>${t.serial} ${t.tag_status}</span>`)}${!tags.some(held) ? html`<span class="small">ไม่มีป้ายที่ใช้อยู่</span>` : ''}</span>${children}</div>`;

  // Vehicle, ป้าย number, plate, colour and status, shared by ออกป้ายใหม่ and ผู้เช่าย้ายเข้า.
  const blankTag = () => ({ kind: '', serial: '', plate_letters: '', plate_number: '', plate_province: 'กรุงเทพมหานคร', plate_temporary: '', colour: '', make: '', tag_status: '' });
  const freeOf = (data, pfx) => data.tags.filter(t => !t.room_no && !held(t) && type(t) === pfx).map(t => t.serial).sort();
  function KindStep({ data, side, t, setT }) {
    const pfx = k => k + (side === OWNER ? 'O' : 'R');
    const pick = k => { const free = freeOf(data, pfx(k)); setT({ ...t, kind: k, serial: free[0] || '' }); };
    const free = t.kind ? freeOf(data, pfx(t.kind)) : [];
    return html`<div>
      <${Choice} value=${t.kind} set=${pick} attr="data-wiz-kind" opts=${[['C', 'รถยนต์', TYPE_TH[pfx('C')]], ['M', 'จักรยานยนต์', TYPE_TH[pfx('M')]]]} />
      ${t.kind ? free.length ? html`<label class="f" style="margin-top:10px;max-width:320px">เลขป้ายที่จะให้ (หยิบป้ายที่พิมพ์เลขนี้)
          <select data-wiz-serial value=${t.serial} onChange=${e => setT({ ...t, serial: e.target.value })}>${free.map(x => html`<option value=${x}>${x}</option>`)}</select></label>
          <div class="big-serial mono" data-wiz-serial-big>${t.serial}</div>`
        : html`<p class="msg bad" data-wiz-no-free>ไม่มีเลขป้าย ${pfx(t.kind)} ว่าง เพิ่มเลขป้ายว่างได้ที่หน้าแรก ปุ่ม "เพิ่มเลขป้าย"</p>` : ''}
    </div>`;
  }
  const plateIn = t => !!(String(t.plate_letters).trim() && String(t.plate_number).trim());
  const red = t => t.plate_temporary === 'ใช่';
  // A plate is needed unless the car still has a red plate (review A6). Format checked here so the script does not refuse late.
  const plateWhy = t => red(t) && !String(t.plate_letters).trim() && !String(t.plate_number).trim() ? ''
    : !plateIn(t) ? 'ใส่หมวดอักษรและเลขทะเบียน ถ้ารถยังใช้ป้ายแดง ให้ติ๊ก "รถยังใช้ป้ายแดง"'
    : !lettersOk(t.plate_letters) ? 'หมวดอักษรไม่ถูกต้อง (เช่น 1กข หรือ กข)' : !numberOk(t.plate_number) ? 'เลขทะเบียนต้องเป็นตัวเลข 1 ถึง 4 หลัก' : '';
  function PlateStep({ t, setT, warn }) {
    const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${t} set=${setT} ...${o} />`;
    return html`<div><div class="grid">
      ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })} ${F('จังหวัด', 'plate_province', { w: 'w2' })}
      <label class="f"><span>ป้ายแดง (ยังไม่มีทะเบียน)</span><span><input type="checkbox" data-wiz-red checked=${red(t)} onChange=${e => setT({ ...t, plate_temporary: e.target.checked ? 'ใช่' : '' })} style="width:auto" /> รถยังใช้ป้ายแดง</span></label>
    </div><${PlateWarn} w=${warn} /></div>`;
  }
  function StatusStep({ t, setT, u }) {
    const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${t} set=${setT} ...${o} />`;
    return html`<div><div class="grid">${F('สีรถ', 'colour', { ph: 'เช่น ขาว' })} ${F('ยี่ห้อ (ถ้ามี)', 'make')}</div>
      <h3>มอบป้ายแล้วหรือยัง</h3>
      <${Choice} value=${t.tag_status} set=${v => setT({ ...t, tag_status: v })} attr="data-wiz-status" opts=${[
        ['ใช้งาน', 'มอบป้ายให้แล้ววันนี้', 'รปภ. สแกนแล้วจะเห็น: ' + guardSees({ expiry_date: '' }, u, 'ใช้งาน')],
        ['รอรับ', 'ยังไม่ได้มารับ', 'รปภ. สแกนแล้วจะเห็น: รอรับป้าย (ยังจอดไม่ได้)']]} /></div>`;
  }
  const tagFields = (u, t, expiry) => {
    const f = { room_no: u.room_no, address_no: u.address_no, tag_status: t.tag_status, plate_letters: t.plate_letters, plate_number: t.plate_number, plate_province: t.plate_province,
      make: t.make, model: '', colour: t.colour, issue_date: today(), vehicle_no: '1' };
    if (red(t)) f.plate_temporary = 'ใช่';
    if (expiry) f.expiry_date = expiry;
    return f;
  };
  const plateSay = t => plateIn(t) ? 'ทะเบียน ' + t.plate_letters + ' ' + t.plate_number + (t.plate_province ? ' ' + t.plate_province : '') : 'รถป้ายแดง (ยังไม่มีทะเบียน)';

  // ── 1. ออกป้ายใหม่ (P1): owner CO or MO. ──
  function IssueWiz({ data, unitOf, reload, close, openUnit }) {
    const [at, setAt] = useState(0), [room, setRoom] = useState(''), [o, setO] = useState({ owner_first_name: '', owner_last_name: '', owner_phone: '' });
    const [t, setT] = useState(blankTag), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [done, setDone] = useState(null);
    const u = unitOf[room], tags = u ? data.tags.filter(x => x.room_no === room) : [];
    const heldOwn = tags.filter(x => held(x) && /^(CO|MO)/.test(x.serial)), heldTen = tags.filter(x => held(x) && /^(CR|MR)/.test(x.serial));
    const need = u ? ownerNeeds(u, true) : {};
    const block = !u ? '' : u.common_fee_status === ARREARS ? 'ห้องนี้ค้างชำระค่าส่วนกลาง ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ (หน้าแรก ปุ่ม "ชำระแล้ว")'
      : u.resident_type === TENANT || heldTen.length ? 'ห้องนี้ผู้อยู่อาศัยคือผู้เช่า ป้าย CO และ MO เป็นของเจ้าของร่วม ถ้าผู้เช่ามีรถ ใช้ "ผู้เช่าย้ายเข้า" ถ้าผู้เช่าย้ายออกแล้ว ทำ "ผู้เช่าย้ายออก" ก่อน'
      : heldOwn.length ? 'ห้องนี้มีป้าย ' + heldOwn.map(x => x.serial).join(', ') + ' อยู่แล้ว ห้องหนึ่งลงทะเบียนรถได้ 1 คัน มอเตอร์ไซค์คันที่ 2 ใช้ป้ายส้ม' : '';
    useDirty('wiz:issue', !!room && !done && !block);
    const warn = t.serial ? plateWarnings(t, data, { room_no: room, serial: t.serial }, unitLabel) : [];
    const expiry = yearEnd();
    const labels = ['ห้อง', 'ประเภทรถและเลขป้าย', 'ทะเบียนรถ', 'สีและการมอบป้าย', 'ยืนยัน'];
    const why = [!u ? 'เลือกห้องก่อน' : block || (!ownerFixOk(need, o) ? 'เติมชื่อและเบอร์เจ้าของร่วมให้ครบ (เบอร์ขึ้นต้นด้วย 0 มี 9 หรือ 10 หลัก)' : ''),
      !t.kind ? 'เลือกประเภทรถ' : !t.serial ? 'ไม่มีเลขป้ายว่าง' : '', plateWhy(t), !t.tag_status ? 'เลือกว่ามอบป้ายแล้วหรือยัง' : '', ''][at];
    const sees = guardSees({ expiry_date: expiry }, u, t.tag_status);
    const say = u && html`ออกป้าย <b>${t.serial}</b> (${TYPE_TH[type(t)] || ''}) ให้ <b>${unitLabel(u)}</b> ${plateSay(t)} หมดอายุ ${expiry} รปภ. สแกนแล้วจะเห็น: <b>${sees}</b>`;
    const save = async () => {
      if (!(await plateOk(warn))) return;
      setBusy(true); setMsg(null);
      const fix = Object.assign(ownerFixFields(need, o), u.resident_type ? {} : { resident_type: OWNER });
      const list = [];
      if (Object.keys(fix).length) list.push([{ action: 'updateUnit', room_no: room, fields: fix }, 'บันทึกข้อมูลเจ้าของไม่สำเร็จ ยังไม่ได้ออกป้าย: ']);
      list.push([{ action: 'updateTag', serial: t.serial, fields: tagFields(u, t, expiry) }, 'ออกป้ายไม่สำเร็จ: ']);
      const ok = await runAll(list, setMsg);
      await reload(); setBusy(false);
      if (ok) setDone(html`<${Sentence}>บันทึกแล้ว: ${say}</${Sentence}><button data-wiz-open onClick=${() => openUnit(room)}>เปิด ${unitLabel(u)}</button>`);
    };
    const body = [
      html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); setMsg(null); }} />
        ${u && html`<${UnitCard} u=${u} tags=${tags}>${missing(u, tags).length ? html`<span class="pill warn" data-wiz-missing>ยังขาด: ${missing(u, tags).join(', ')}</span>` : ''}<//>
          ${block ? html`<div class="msg bad" data-wiz-block>${block}</div>` : html`<${OwnerFix} need=${need} f=${o} setF=${setO} />`}`}`,
      u && html`<${KindStep} data=${data} side=${OWNER} t=${t} setT=${setT} />`,
      html`<${PlateStep} t=${t} setT=${setT} warn=${warn} />`,
      html`<${StatusStep} t=${t} setT=${setT} u=${u} />`,
      u && html`<${Sentence}>${say}</${Sentence}>${Object.keys(ownerFixFields(need, o)).length ? html`<p class="small">บันทึกข้อมูลเจ้าของที่เติมไว้ให้ห้องนี้ด้วย</p>` : ''}`];
    return html`<${Steps} id="issue" title="ออกป้ายใหม่ (เจ้าของร่วม)" labels=${labels} at=${at} setAt=${setAt} canNext=${!why} why=${why} body=${body[at]} save=${save} saveLabel="ออกป้าย"
      busy=${busy} msg=${msg} close=${close} done=${done} />`;
  }

  // ── 2. มอบป้ายที่รอรับ (P2): pick the ป้าย, check the plate against the car, set ใช้งาน. ──
  function HandoverWiz({ data, unitOf, reload, close, openUnit }) {
    const [at, setAt] = useState(0), [q, setQ] = useState(''), [serial, setSerial] = useState(''), [checked, setChecked] = useState(false);
    const [t, setT] = useState(blankTag), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [done, setDone] = useState(null);
    useDirty('wiz:handover', !!serial && !done);
    const qn = norm(q).replace(/^ห้อง/, '');
    const waiting = data.tags.filter(x => x.room_no && x.tag_status === 'รอรับ')
      .filter(x => !qn || norm([x.serial, x.plate_letters, x.plate_number, unitLabel(unitOf[x.room_no], x.room_no), x.room_no, ownerName(unitOf[x.room_no] || {}), tenantName(unitOf[x.room_no] || {})].join(' ')).includes(qn))
      .sort((a, b) => a.serial.localeCompare(b.serial));
    const tag = data.tags.find(x => x.serial === serial), u = tag && unitOf[tag.room_no];
    const noPlate = tag && !(String(tag.plate_letters || '').trim() && String(tag.plate_number || '').trim()) && tag.plate_temporary !== 'ใช่';
    const warn = noPlate && plateIn(t) ? plateWarnings(t, data, { room_no: tag.room_no, serial }, unitLabel) : [];
    const why = at === 0 ? 'เลือกป้าย' : noPlate ? plateWhy(t) : !checked ? 'ติ๊กว่าตรวจทะเบียนรถกับป้ายแล้ว' : '';
    const sees = tag && guardSees(tag, u, 'ใช้งาน');
    const say = tag && html`มอบป้าย <b>${serial}</b> ให้ <b>${unitLabel(u, tag.room_no)}</b> ${noPlate ? plateSay(t) : 'ทะเบียน ' + [tag.plate_letters, tag.plate_number, tag.plate_province].filter(Boolean).join(' ')} สถานะเปลี่ยนจากรอรับเป็นใช้งาน รปภ. สแกนแล้วจะเห็น: <b>${sees}</b>`;
    const save = async () => {
      if (!(await plateOk(warn))) return;
      setBusy(true); setMsg(null);
      const fields = { tag_status: 'ใช้งาน' };
      if (noPlate) { Object.assign(fields, { plate_letters: t.plate_letters, plate_number: t.plate_number, plate_province: t.plate_province }); if (red(t)) fields.plate_temporary = 'ใช่'; }
      const ok = await runAll([[{ action: 'updateTag', serial, fields }, 'มอบป้ายไม่สำเร็จ: ']], setMsg);
      await reload(); setBusy(false);
      if (ok) setDone(html`<${Sentence}>บันทึกแล้ว: ${say}</${Sentence}><button data-wiz-open onClick=${() => openUnit(tag.room_no)}>เปิด ${unitLabel(u, tag.room_no)}</button>`);
    };
    const body = at === 0 ? html`<div>
      <label class="f">ค้นหาป้ายที่รอรับ (เลขป้าย ห้อง บ้านเลขที่ ทะเบียน ชื่อ)<input data-handover-q value=${q} onChange=${e => setQ(e.target.value)} /></label>
      ${waiting.length ? html`<div class="unit-hits">${waiting.slice(0, 30).map(x => html`<button type="button" key=${x.serial} class="unit-hit" data-handover=${x.serial}
          onClick=${() => { setSerial(x.serial); setChecked(false); setT(blankTag()); setAt(1); }}>
          <b class="mono">${x.serial}</b><span>${unitLabel(unitOf[x.room_no], x.room_no)}</span><span class="small">${[x.plate_letters, x.plate_number].filter(Boolean).join(' ') || (x.plate_temporary === 'ใช่' ? 'ป้ายแดง' : 'ยังไม่มีทะเบียน')}${x.colour ? ' · ' + x.colour : ''}</span></button>`)}</div>`
        : html`<p class="small" data-handover-none>${q ? 'ไม่พบป้ายรอรับที่ตรงกับ "' + q + '"' : 'ไม่มีป้ายที่รอรับ'}</p>`}</div>`
      : html`<div>
        ${noPlate ? html`<p class="msg warn" data-handover-noplate>ป้ายนี้ยังไม่มีทะเบียนรถ ใส่ทะเบียนจากรถที่มารับก่อน</p><${PlateStep} t=${t} setT=${setT} warn=${warn} />`
          : html`<div class="plate-check" data-handover-plate><span class="small">ทะเบียนที่ลงไว้</span><b>${[tag.plate_letters, tag.plate_number].filter(Boolean).join(' ') || 'ป้ายแดง'}</b><span>${[tag.plate_province, tag.colour, tag.make].filter(Boolean).join(' · ')}</span></div>`}
        <label class="inline tick"><input type="checkbox" data-handover-check checked=${checked} onChange=${e => setChecked(e.target.checked)} /> ตรวจแล้ว ทะเบียนรถที่มารับตรงกับป้ายนี้</label>
        <${Sentence}>${say}</${Sentence}>
        ${u && u.common_fee_status === ARREARS ? html`<p class="small warn-text">ห้องนี้ค้างชำระค่าส่วนกลาง ป้ายจะยังขึ้นว่าระงับสิทธิ์จอดจนกว่าจะชำระ</p>` : ''}</div>`;
    return html`<${Steps} id="handover" title="มอบป้ายที่รอรับ" labels=${['เลือกป้าย', 'ตรวจทะเบียนและยืนยัน']} at=${at} setAt=${setAt} canNext=${!why} why=${at === 0 ? '' : why} body=${body}
      save=${save} saveLabel="มอบป้ายแล้ว" busy=${busy} msg=${msg} close=${close} done=${done} />`;
  }

  // ── 3. ผู้เช่าย้ายเข้า (P3): tenant on the unit, then optionally a CR or MR ending on the lease end. ──
  function MoveInWiz({ data, unitOf, reload, close, openUnit }) {
    const [at, setAt] = useState(0), [room, setRoom] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [done, setDone] = useState(null);
    const blankTen = { tenant_title: '', tenant_first_name: '', tenant_last_name: '', tenant_phone: '', lease_end: '', owner_first_name: '', owner_last_name: '', owner_phone: '' };
    const [f, setF] = useState(blankTen), [give, setGive] = useState(''), [t, setT] = useState(blankTag);
    const u = unitOf[room], tags = u ? data.tags.filter(x => x.room_no === room) : [];
    const pick = r => {
      setRoom(r); setMsg(null); setGive(''); setT(blankTag());
      const x = unitOf[r];
      // A unit already set to ผู้เช่า keeps what was typed before, so a half done move-in can be finished.
      setF(x && x.resident_type === TENANT ? { ...blankTen, ...Object.fromEntries(['tenant_title', 'tenant_first_name', 'tenant_last_name', 'tenant_phone', 'lease_end'].map(k => [k, x[k] || ''])) } : blankTen);
    };
    const heldOwn = tags.filter(x => held(x) && /^(CO|MO|OR)/.test(x.serial)), heldTen = tags.filter(x => held(x) && /^(CR|MR)/.test(x.serial));
    const need = u ? ownerNeeds(u, true) : {};
    // The script refuses ผู้เช่า while an owner ป้าย is held. Say what to do first instead.
    const block = !u ? '' : heldOwn.length ? html`ห้องนี้ยังมีป้ายเจ้าของร่วม ${heldOwn.map(x => x.serial + ' (' + x.tag_status + ')').join(', ')} ห้องหนึ่งใช้สิทธิ์จอดได้ฝ่ายเดียว
        ต้องเปลี่ยนสถานะป้ายนี้เป็น "คืนแล้ว" (หรือ "ยกเลิก") ก่อน: เปิดห้องนี้ แก้สถานะป้าย แล้วกดบันทึกป้าย จากนั้นกลับมาทำ "ผู้เช่าย้ายเข้า" อีกครั้ง
        <div style="margin-top:6px"><button data-wiz-open-block onClick=${() => openUnit(room, 'return')}>เปิด ${unitLabel(u)} เพื่อคืนป้าย</button></div>`
      : heldTen.length ? 'ห้องนี้มีป้ายผู้เช่า ' + heldTen.map(x => x.serial).join(', ') + ' อยู่แล้ว ถ้าเป็นผู้เช่าคนเดิม ใช้ "ต่อสัญญาเช่า" ถ้าเปลี่ยนผู้เช่า ทำ "ผู้เช่าย้ายออก" ก่อน' : '';
    // A blocked unit has nothing typed to lose, so its buttons leave without asking.
    useDirty('wiz:movein', !!room && !done && !block);
    const arrears = u && u.common_fee_status === ARREARS;
    const lease = phoneDate(f.lease_end), expiry = lease ? thaiShort(lease) : '';
    const tenWhy = !String(f.tenant_first_name).trim() || !String(f.tenant_last_name).trim() ? 'ใส่ชื่อและนามสกุลผู้เช่า' : !phoneOk(f.tenant_phone) ? 'ใส่เบอร์ผู้เช่า ขึ้นต้นด้วย 0 มี 9 หรือ 10 หลัก'
      : !lease ? 'เลือกวันสิ้นสุดสัญญาเช่า' : !ownerFixOk(need, f) ? 'เติมชื่อและเบอร์เจ้าของร่วมให้ครบ' : '';
    const labels = give === 'C' || give === 'M' ? ['ห้อง', 'ผู้เช่า', 'ป้ายผู้เช่า', 'ทะเบียนรถ', 'สีและการมอบป้าย', 'ยืนยัน'] : ['ห้อง', 'ผู้เช่า', 'ป้ายผู้เช่า', 'ยืนยัน'];
    const steps = labels.length === 6 ? ['unit', 'ten', 'give', 'plate', 'status', 'ok'] : ['unit', 'ten', 'give', 'ok'];
    const s = steps[at];
    const why = s === 'unit' ? (!u ? 'เลือกห้องก่อน' : block ? 'ทำตามข้อความสีแดงก่อน' : '') : s === 'ten' ? tenWhy
      : s === 'give' ? (!give ? 'เลือกว่าจะออกป้ายให้รถผู้เช่าตอนนี้หรือไม่' : give !== 'no' && !t.serial ? 'ไม่มีเลขป้ายว่าง' : '')
      : s === 'plate' ? plateWhy(t) : s === 'status' ? (!t.tag_status ? 'เลือกว่ามอบป้ายแล้วหรือยัง' : '') : '';
    const warn = s !== 'unit' && give && give !== 'no' && t.serial ? plateWarnings(t, data, { room_no: room, serial: t.serial }, unitLabel) : [];
    const name = [f.tenant_title, f.tenant_first_name, f.tenant_last_name].filter(Boolean).join(' ');
    const say = u && html`บันทึกผู้เช่า <b>${name}</b> ที่ <b>${unitLabel(u)}</b> สัญญาเช่าสิ้นสุด ${expiry}
      ${give === 'no' ? html` ยังไม่ออกป้าย รถของผู้เช่ายังไม่มีสิทธิ์จอด` : html` และออกป้าย <b>${t.serial}</b> ${plateSay(t)} หมดอายุ ${expiry} (ตามวันสิ้นสุดสัญญาเช่า) รปภ. สแกนแล้วจะเห็น: <b>${guardSees({ expiry_date: expiry }, u, t.tag_status)}</b>`}`;
    const save = async () => {
      if (give !== 'no' && !(await plateOk(warn))) return;
      setBusy(true); setMsg(null);
      const fields = Object.assign({ resident_type: TENANT, tenant_title: f.tenant_title, tenant_first_name: f.tenant_first_name.trim(), tenant_last_name: f.tenant_last_name.trim(), tenant_phone: f.tenant_phone, lease_end: expiry }, ownerFixFields(need, f));
      const list = [[{ action: 'updateUnit', room_no: room, fields }, 'บันทึกผู้เช่าไม่สำเร็จ ยังไม่ได้ออกป้าย: ']];
      if (give !== 'no') list.push([{ action: 'updateTag', serial: t.serial, fields: tagFields(u, t, expiry) }, 'บันทึกผู้เช่าแล้ว แต่ออกป้ายไม่สำเร็จ: ']);
      const ok = await runAll(list, setMsg);
      await reload(); setBusy(false);
      if (ok) setDone(html`<${Sentence}>บันทึกแล้ว: ${say}</${Sentence}><button data-wiz-open onClick=${() => openUnit(room)}>เปิด ${unitLabel(u)}</button>`);
    };
    const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
    const body = {
      unit: html`<${UnitPick} data=${data} room=${room} onPick=${pick} />
        ${u && html`<${UnitCard} u=${u} tags=${tags} />${block ? html`<div class="msg bad" data-wiz-block>${block}</div>` : ''}`}`,
      ten: html`<div><div class="grid">
          ${F('คำนำหน้า', 'tenant_title', { list: (data.lists && data.lists.titles) || [] })} ${F('ชื่อผู้เช่า', 'tenant_first_name')} ${F('นามสกุลผู้เช่า', 'tenant_last_name', { w: 'w2' })}
          ${F('โทรศัพท์ผู้เช่า', 'tenant_phone', { mono: true, ph: '081-234-5678' })} ${F('สิ้นสุดสัญญาเช่า', 'lease_end', { w: 'w2' })}</div>
        <${OwnerFix} need=${need} f=${f} setF=${setF} /></div>`,
      give: html`<div>
        <${Choice} value=${give} attr="data-wiz-give" set=${v => { setGive(v); if (v === 'no') setT(blankTag()); else { const free = freeOf(data, v + 'R'); setT({ ...blankTag(), kind: v, serial: free[0] || '' }); } }}
          opts=${[['C', 'รถยนต์ (CR)', 'ออกป้ายผู้เช่า'], ['M', 'จักรยานยนต์ (MR)', 'ออกป้ายผู้เช่า'], ['no', 'ยังไม่ออกป้าย', 'บันทึกเฉพาะผู้เช่า']].filter(x => !(arrears && x[0] !== 'no'))} />
        ${arrears ? html`<p class="small warn-text" data-wiz-arrears>ห้องนี้ค้างชำระค่าส่วนกลาง ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ บันทึกเฉพาะผู้เช่าได้</p>` : ''}
        ${give && give !== 'no' ? t.serial ? html`<label class="f" style="margin-top:10px;max-width:320px">เลขป้ายที่จะให้ (หยิบป้ายที่พิมพ์เลขนี้)
            <select data-wiz-serial value=${t.serial} onChange=${e => setT({ ...t, serial: e.target.value })}>${freeOf(data, give + 'R').map(x => html`<option value=${x}>${x}</option>`)}</select></label>
            <div class="big-serial mono" data-wiz-serial-big>${t.serial}</div><p class="small">วันหมดอายุป้าย: ${expiry} (ตามวันสิ้นสุดสัญญาเช่า)</p>`
          : html`<p class="msg bad" data-wiz-no-free>ไม่มีเลขป้าย ${give}R ว่าง เพิ่มเลขป้ายว่างได้ที่หน้าแรก ปุ่ม "เพิ่มเลขป้าย" หรือเลือก "ยังไม่ออกป้าย"</p>` : ''}</div>`,
      plate: html`<${PlateStep} t=${t} setT=${setT} warn=${warn} />`,
      status: html`<${StatusStep} t=${t} setT=${setT} u=${u} />`,
      ok: html`<${Sentence}>${say}</${Sentence}>${Object.keys(ownerFixFields(need, f)).length ? html`<p class="small">บันทึกข้อมูลเจ้าของที่เติมไว้ให้ห้องนี้ด้วย</p>` : ''}`,
    }[s];
    return html`<${Steps} id="movein" title="ผู้เช่าย้ายเข้า" labels=${labels} at=${at} setAt=${setAt} canNext=${!why} why=${why} body=${body} save=${save} saveLabel="บันทึกผู้เช่า"
      busy=${busy} msg=${msg} close=${close} done=${done} />`;
  }

  // ── 4. ค้างชำระ / ชำระแล้ว (P6): one box on the unit, said in plain words first (review A10). ──
  function FeeWiz({ data, unitOf, reload, close, openUnit, to: to0 }) {
    const [at, setAt] = useState(0), [room, setRoom] = useState(''), [to, setTo] = useState(to0 || ''), [o, setO] = useState({ owner_first_name: '', owner_last_name: '' });
    const [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [done, setDone] = useState(null);
    const u = unitOf[room], tags = u ? data.tags.filter(x => x.room_no === room) : [];
    useDirty('wiz:fee', !!room && !done);
    const cur = u ? (u.common_fee_status || PAID) : '';
    const need = u ? ownerNeeds(u, false) : {};
    const onCar = tags.filter(x => ON_CAR_OFF.indexOf(String(x.tag_status || '').trim()) < 0);
    const expired = tags.filter(x => String(x.tag_status || '').trim() === 'หมดอายุ');
    const toArrears = to === ARREARS;
    const why = at === 0 ? (!u ? 'เลือกห้องก่อน' : !ownerFixOk(need, o) ? 'ห้องนี้ไม่มีชื่อเจ้าของ ระบบไม่ยอมบันทึก เติมชื่อและนามสกุลเจ้าของก่อน' : '')
      : at === 1 ? (!to ? 'เลือกสถานะ' : to === cur ? 'ห้องนี้เป็น "' + cur + '" อยู่แล้ว' : '') : '';
    const list = onCar.map(x => x.serial).join(', ');
    const say = u && (toArrears
      ? html`ตั้ง <b>${unitLabel(u)}</b> เป็นค้างชำระค่าส่วนกลาง ป้ายทุกใบของห้องนี้${list ? ' (' + list + ')' : ''} จะถูกระงับทันที รปภ. สแกนแล้วจะเห็น: <b>ระงับสิทธิ์จอด</b> (รปภ. ไม่เห็นเหตุผล) และห้องนี้ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ`
      : html`ตั้ง <b>${unitLabel(u)}</b> เป็นชำระปกติ ยกเลิกการระงับ${list ? ' ป้าย ' + onCar.map(x => x.serial + ' รปภ. สแกนแล้วจะเห็น: ' + guardSees(x, { ...u, common_fee_status: PAID })).join(', ') : ' ห้องนี้ไม่มีป้ายที่ใช้อยู่'}`);
    const save = async () => {
      setBusy(true); setMsg(null);
      const ok = await runAll([[{ action: 'updateUnit', room_no: room, fields: Object.assign({ common_fee_status: to }, ownerFixFields(need, o)) }, 'บันทึกไม่สำเร็จ: ']], setMsg);
      await reload(); setBusy(false);
      if (ok) setDone(html`<${Sentence}>บันทึกแล้ว: ${say}</${Sentence}>
        ${!toArrears && expired.length ? html`<p class="msg warn" data-fee-expired-done>ป้าย ${expired.map(x => x.serial).join(', ')} ตั้งสถานะเป็นหมดอายุไว้ ต้องเปลี่ยนสถานะป้ายเองด้วย</p>` : ''}
        <button data-wiz-open onClick=${() => openUnit(room)}>เปิด ${unitLabel(u)}</button>`);
    };
    const body = [
      html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); setMsg(null); }} />
        ${u && html`<${UnitCard} u=${u} tags=${tags}><span class=${'pill ' + (cur === ARREARS ? 'bad' : 'ok')} data-fee-now>ค่าส่วนกลาง: ${cur}</span><//>
          <${OwnerFix} need=${need} f=${o} setF=${setO} />`}`,
      html`<${Choice} value=${to} set=${setTo} attr="data-wiz-fee" opts=${[[ARREARS, 'ค้างชำระค่าส่วนกลาง', 'ป้ายทุกใบของห้องถูกระงับ'], [PAID, 'ชำระปกติ', 'ยกเลิกการระงับ']]} />
        ${u ? html`<p class="small">ตอนนี้: ${cur}</p>` : ''}`,
      u && html`<${Sentence}>${say}</${Sentence}>
        ${!toArrears && expired.length ? html`<p class="msg warn" data-fee-expired>ป้าย ${expired.map(x => x.serial).join(', ')} ตั้งสถานะเป็นหมดอายุไว้ การชำระไม่ได้แก้สถานะป้าย ต้องเปลี่ยนสถานะป้ายเองด้วย (เปิดห้องหลังบันทึก)</p>` : ''}`];
    return html`<${Steps} id="fee" title="ค้างชำระ / ชำระแล้ว" labels=${['ห้อง', 'สถานะค่าส่วนกลาง', 'ยืนยัน']} at=${at} setAt=${setAt} canNext=${!why} why=${why} body=${body[at]} save=${save}
      saveLabel=${toArrears ? 'ระงับสิทธิ์จอด' : 'บันทึกชำระแล้ว'} danger=${toArrears} busy=${busy} msg=${msg} close=${close} done=${done} />`;
  }

  // ── Hint jobs: pick the unit, then its panel opens with the one-line hint on top. ──
  function PickJob({ data, id, openUnit, go, close }) {
    const [title, text] = JOB_HINTS[id];
    const tenantJob = id === 'renew' || id === 'moveout';
    return html`<div class="card wiz" data-pick-job=${id}>
      <div class="wiz-head"><h2>${title}: เลือกห้อง</h2></div>
      <p class="job-hint-text">${text}</p>
      <${UnitPick} data=${data} onPick=${r => openUnit(r, id)} keep=${tenantJob ? (u => u.resident_type === TENANT) : null} note=${tenantJob ? 'แสดงเฉพาะห้องที่ผู้อยู่อาศัยเป็นผู้เช่า' : ''} />
      <div class="actions"><button data-wiz-cancel onClick=${() => close(true)}>กลับหน้าแรก</button>
        ${id === 'renew' ? html`<button data-pick-ending onClick=${() => go('ending')}>ดูป้ายผู้เช่าใกล้หมด</button>` : ''}</div>
    </div>`;
  }

  // ── Home ──
  const W = { issue: IssueWiz, handover: HandoverWiz, movein: MoveInWiz, fee: FeeWiz };
  const OFFICE = 'เฉพาะสำนักงาน';
  function Home({ data, ro, unitOf, overview, counts, reload, openUnit, go, setOr, job, setJob, close }) {
    const [q, setQ] = useState('');
    const rows = useMemo(() => searchUnits(data, q), [data, q]);
    if (job && !ro) {
      if (job.k === 'pick') return html`<${PickJob} data=${data} id=${job.id} openUnit=${openUnit} go=${go} close=${close} />`;
      const C = W[job.k];
      if (C) return html`<${C} key=${job.k + (job.to || '')} data=${data} unitOf=${unitOf} reload=${reload} close=${close} openUnit=${openUnit} to=${job.to} />`;
    }
    const wiz = { k: 'wiz' }, pick = { k: 'pick' }, office = { office: true };
    const GROUPS = [
      ['office', 'คนมาที่สำนักงาน', [
        ['issue', 'ออกป้ายใหม่', 'เจ้าของร่วมนำรถมาลงทะเบียน (CO, MO)', wiz],
        ['handover', 'มอบป้ายที่รอรับ', 'ป้ายออกไว้แล้ว เจ้าของรถมารับ', wiz],
        ['movein', 'ผู้เช่าย้ายเข้า', 'บันทึกผู้เช่า แล้วออกป้าย CR หรือ MR', wiz],
        ['renew', 'ต่อสัญญาเช่า', 'เลื่อนวันสิ้นสุดสัญญาและวันหมดอายุป้าย', pick],
        ['moveout', 'ผู้เช่าย้ายออก', 'คืนป้ายผู้เช่า แล้วเปลี่ยนห้องเป็นเจ้าของร่วม', pick],
        ['car', 'เปลี่ยนรถ', 'เปลี่ยนทะเบียนรถบนป้ายเดิม', pick],
        ['lost', 'ป้ายหาย', 'แจ้งป้ายหาย แล้วออกป้ายใหม่', pick],
        ['return', 'คืนป้าย', 'เลิกใช้ที่จอด ป้ายกลับมาที่สำนักงาน', pick],
        ['or', 'ป้ายส้ม', 'มอเตอร์ไซค์คันที่ 2 ของเจ้าของร่วม เช่าจอดรายเดือน', { k: 'or', office: true }],
        ['sold', 'ขายห้อง', 'เปลี่ยนเจ้าของร่วมของห้อง', pick]]],
      ['money', 'เรื่องเงิน', [
        ['arrears', 'ค้างชำระ', 'ระงับสิทธิ์จอดของทุกป้ายในห้อง', { k: 'fee', to: ARREARS }],
        ['paid', 'ชำระแล้ว', 'ยกเลิกการระงับ ป้ายกลับมาใช้ได้', { k: 'fee', to: PAID }]]],
      ['guard', 'รปภ. แจ้งมา', [
        ['vios', 'ความผิด', 'เรื่องที่ รปภ. บันทึกไว้ ปิดเรื่องเมื่อจัดการแล้ว', { tab: 'vios' }],
        ['items', 'งานติดตาม', 'งานที่ต้องตอบหรือติดตามต่อ', { tab: 'items' }],
        ['day', 'สรุปประจำวัน', 'การสแกนและงานของวันนี้ พิมพ์รายงานได้', { tab: 'day' }]]],
      ['reg', 'ดูแลทะเบียน', [
        ['fix', 'ข้อมูลที่ต้องแก้', 'ข้อมูลที่ไม่ครบหรือขัดกัน เปิดห้องแล้วแก้', { tab: 'fix' }],
        ['wrong', 'แก้รายการที่บันทึกผิด', 'ป้ายลงผิดห้อง หรือห้องที่บันทึกซ้ำ', { tab: 'units', hint: 'wrong', office: true }],
        ['serials', 'เพิ่มเลขป้าย', 'เมื่อพิมพ์ป้ายชุดใหม่มาแล้ว', { tab: 'tags', office: true }]]],
      ['sys', 'ระบบ', [
        ['backup', 'สำรองข้อมูล', 'ดูและสร้างสำเนาสำรองของทะเบียน', { tab: 'backup' }],
        ['letters', 'ตัวอักษรที่สอน', 'ตัวอักษรที่โทรศัพท์ รปภ. ใช้อ่านทะเบียน', { tab: 'letters' }],
        ['photos', 'คลังรูป', 'รูปจากโทรศัพท์และจากสำนักงาน', { tab: 'photos' }]]],
    ];
    const act = (key, o) => o.k === 'wiz' ? setJob({ k: key }) : o.k === 'fee' ? setJob({ k: 'fee', to: o.to }) : o.k === 'pick' ? setJob({ k: 'pick', id: key })
      : o.k === 'or' ? setOr(true) : go(o.tab, o.hint);
    const offOnly = o => o.office || o.k === 'wiz' || o.k === 'fee' || o.k === 'pick';
    return html`<div class="home" data-home>
      <div class="home-search">
        <input data-home-search value=${q} onChange=${e => setQ(e.target.value)} placeholder="ค้นหา: เลขห้อง บ้านเลขที่ (3/34) ทะเบียนรถ เลขป้าย หรือชื่อ" aria-label="ค้นหาห้อง" />
        ${q.trim() ? rows.length ? html`<${UnitHits} rows=${rows} attr="data-home-result" onPick=${r => openUnit(r)} max=${15} />` : html`<p class="small" data-home-none>ไม่พบห้องที่ตรงกับ "${q}"</p>` : ''}
      </div>
      <h2 class="home-h">งานวันนี้</h2>
      ${overview}
      ${GROUPS.map(([g, title, items]) => html`<section key=${g} class=${'home-group ' + g} data-home-group=${g}><h2 class="home-h">${title}</h2><div class="home-btns">
        ${items.map(([key, label, sub, o]) => { const off = ro && offOnly(o), big = o.k === 'wiz' || o.k === 'fee'; return html`<button key=${key} type="button" class=${'home-btn' + (big ? ' big' : '')} data-home-btn=${key}
          disabled=${off} title=${off ? OFFICE : ''} onClick=${() => act(key, o)}><b>${label}${counts[key] ? html` <span class="count">${counts[key]}</span>` : ''}</b><span>${off ? OFFICE : sub}</span></button>`; })}
      </div></section>`)}
    </div>`;
  }
  return { Home, searchUnits, guardSees };
}
