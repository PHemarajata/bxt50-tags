// ─────────────────────────────────────────────────────────────────────────────
// Desktop office page (office/): the juristic office keeps the parking registry here.
//
// Who can do what (enforced again by the Apps Script):
//   office     reads and writes units, tags, plates on file and follow-ups
//   committee  reads everything, writes nothing
//   guard      cannot use this page (the phone app is for scanning and violations)
// Tag status, plates and every other registry change happen only here, on a computer.
// The phone app no longer issues or edits tags.
//
// Data: the same Apps Script as the phone app (config.js), actions deskData, updateUnit,
// updateTag, savePlate and saveOpenItem, all sent with client: 'desk'. The script checks the
// committee's rules (one side per unit, one vehicle per tenant, orange tag only next to CO or MO,
// no new tag for a unit in arrears) and refuses a save that breaks them, with a Thai message.
// A parking tag is always ป้าย. คูปอง is kept for future single-use parking coupons.
// ─────────────────────────────────────────────────────────────────────────────
import CONFIG from '../config.js';

// Lets templates use plain CSS text in style="…", as app/view.js does.
const css = t => Object.fromEntries(t.split(';').map(d => d.split(':')).filter(d => d[0] && d[0].trim() && d.length > 1).map(([k, ...v]) => [k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v.join(':').trim()]));
const html = htm.bind((t, p, ...c) => React.createElement(t, p && typeof p.style === 'string' ? { ...p, style: css(p.style) } : p, ...c));
const { useState, useEffect, useMemo, useRef } = React;
const URL_ = (CONFIG.scriptUrl || '').trim();
const KEY = CONFIG.writeKey;
const ARREARS = 'ค้างชำระค่าส่วนกลาง', OWNER = 'เจ้าของร่วม', TENANT = 'ผู้เช่า';
const NOT_HELD = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว', 'สูญหาย', 'หมดอายุ'];
const held = t => NOT_HELD.indexOf((t.tag_status || '').trim()) < 0;
const type = t => (t.serial || '').slice(0, 2).toUpperCase();
const TYPE_TH = { CO: 'CO · รถยนต์เจ้าของร่วม', MO: 'MO · มอเตอร์ไซค์เจ้าของร่วม', CR: 'CR · รถยนต์ผู้เช่า', MR: 'MR · มอเตอร์ไซค์ผู้เช่า', OR: 'OR · ป้ายส้ม (คันที่ 2 เช่าจอด)' };
// Sign-out after this many minutes with no activity. The script sends its own number (IDLE_MINUTES) at sign-in,
// so the phone app and this page stay the same. 60 if the script sends none (P, 13 Dec 2026).
const IDLE_DEFAULT = 60;
const idleMin = () => +(session.user && session.user.idle_minutes) || IDLE_DEFAULT;
const ownerName = u => u.owner_company || [u.owner_title, u.owner_first_name, u.owner_last_name].filter(Boolean).join(' ');
const tenantName = u => [u.tenant_title, u.tenant_first_name, u.tenant_last_name].filter(Boolean).join(' ');
const plateText = t => [t.plate_letters && t.plate_number ? t.plate_letters + ' ' + t.plate_number : t.plate, t.plate_province].filter(Boolean).join(' · ');
const roomSort = (a, b) => (+a.room_no || 0) - (+b.room_no || 0);
const houseNo = h => +String(h || '').split('/')[1] || 0;

// ── Apps Script calls. A timed-out session signs in again with the PIN kept in memory for this tab. ──
const session = { token: '', pin: '', user: null };
async function call(body) {
  const send = async b => (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: KEY, token: session.token, client: 'desk', ...b }) })).json();
  let j = await send({ pin: session.pin, ...body });
  if (!j.ok && j.error === 'session' && session.pin) {
    const l = await send({ action: 'login', pin: session.pin });
    if (l.ok) { session.token = l.token; j = await send({ pin: session.pin, ...body }); }
  }
  return j;
}
const ERR = { pin: 'รหัส PIN ไม่ถูกต้อง', locked: 'ใส่ PIN ผิดหลายครั้ง ระบบพักการเข้าสู่ระบบ 15 นาที', 'office only': 'เฉพาะสำนักงานนิติฯ เท่านั้นที่แก้ไขได้', 'desk only': 'แก้ไขได้จากหน้าสำนักงานบนคอมพิวเตอร์เท่านั้น', session: 'หมดเวลาใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง', 'unknown action': 'สคริปต์ยังเป็นเวอร์ชันเก่า กรุณา deploy register/apps-script.gs เวอร์ชันล่าสุด' };
const errText = e => ERR[e] || e || 'บันทึกไม่สำเร็จ';

// ── Small form helpers ──
function Field({ label, k, form, set, list, ro, w, ph, area, mono }) {
  const v = form[k] ?? '';
  const on = e => set({ ...form, [k]: e.target.value });
  const input = list
    ? html`<select value=${v} onChange=${on} disabled=${ro}>${['', ...list].map(o => html`<option value=${o}>${o || '—'}</option>`)}</select>`
    : area ? html`<textarea rows="2" value=${v} onChange=${on} disabled=${ro} placeholder=${ph || ''}></textarea>`
    : html`<input value=${v} onChange=${on} disabled=${ro} placeholder=${ph || ''} class=${mono ? 'mono' : ''} />`;
  return html`<label class=${'f ' + (w || '')}>${label}${input}</label>`;
}
const Msg = ({ m }) => m ? html`<div class=${'msg ' + (m.ok ? 'ok' : 'bad')}>${m.text}</div>` : null;
function useSaver(reload) {
  const [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const save = async (body, okText) => {
    setBusy(true); setMsg(null);
    try { const j = await call(body); if (!j.ok) throw new Error(errText(j.error)); setMsg({ ok: true, text: okText }); await reload(); return j; }
    catch (e) { setMsg({ ok: false, text: e.message }); return null; }
    finally { setBusy(false); }
  };
  return { msg, busy, save, setMsg };
}

// ── Sign-in ──
function Login({ onIn }) {
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    if (!/^\d{4}$/.test(pin)) return setErr('PIN ต้องเป็นตัวเลข 4 หลัก');
    setBusy(true); setErr('');
    try {
      const j = await (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: KEY, action: 'login', pin }) })).json();
      if (!j.ok) throw new Error(errText(j.error));
      if (j.role !== 'office' && j.role !== 'committee') throw new Error('หน้านี้สำหรับสำนักงานนิติฯ และกรรมการ รปภ. ใช้แอปบนมือถือ');
      Object.assign(session, { token: j.token, pin, user: j });
      onIn(j);
    } catch (e) { setErr(e.message); setPin(''); } finally { setBusy(false); }
  };
  return html`<div class="login">
    <h1>ทะเบียนป้ายจอดรถ</h1><p>หน้าสำหรับสำนักงานนิติฯ (บันทึก) และกรรมการ (ดูอย่างเดียว) ใช้บนคอมพิวเตอร์</p>
    <input type="password" inputmode="numeric" autocomplete="off" value=${pin} maxlength="4" autofocus
      onChange=${e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown=${e => e.key === 'Enter' && go()} />
    <button class="primary" style="width:100%" disabled=${busy} onClick=${go}>${busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ'}</button>
    ${err && html`<div class="msg bad">${err}</div>`}
    ${!URL_ && html`<div class="msg bad">ยังไม่ได้ตั้งค่า scriptUrl ใน config.js</div>`}
  </div>`;
}

// ── One unit: details, tags, plates on file, follow-ups ──
function UnitPanel({ unit, data, ro, reload }) {
  const lists = data.lists;
  const [form, setForm] = useState(unit);
  useEffect(() => setForm(unit), [unit]);
  const s = useSaver(reload);
  const tags = data.tags.filter(t => t.room_no === unit.room_no).sort((a, b) => (held(b) - held(a)) || a.serial.localeCompare(b.serial));
  const plates = data.plates.filter(p => p.room_no === unit.room_no);
  const items = data.items.filter(i => i.room_no === unit.room_no).sort((a, b) => (a.item_state === 'ปิด') - (b.item_state === 'ปิด'));
  const rented = form.resident_type === TENANT;
  const changed = Object.keys(form).filter(k => !k.startsWith('_') && (form[k] ?? '') !== (unit[k] ?? ''));
  const saveUnit = () => s.save({ action: 'updateUnit', room_no: unit.room_no, fields: Object.fromEntries(changed.map(k => [k, form[k]])) }, 'บันทึกข้อมูลห้องแล้ว');
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${form} set=${setForm} ro=${ro} ...${o} />`;
  return html`<div>
    <div class="card">
      <h2>ห้อง ${unit.room_no} · บ้านเลขที่ ${unit.address_no} ${unit.common_fee_status === ARREARS && html`<span class="pill bad">ค้างชำระค่าส่วนกลาง · ป้ายถูกระงับ</span>`}</h2>
      <div class="grid">
        ${F('ผู้อยู่อาศัย', 'resident_type', { list: [OWNER, TENANT] })}
        ${F('ค่าส่วนกลาง', 'common_fee_status', { list: ['ชำระปกติ', ARREARS] })}
        ${F('ห้องโครงการ', 'developer_owned', { list: ['ใช่', 'ไม่'] })}
        ${F('งานด่วนนิติฯ', 'juristic_priority', { list: lists.priorities })}
      </div>
      <h3>เจ้าของร่วม (ต้องมีเสมอ)</h3>
      <div class="grid">
        ${F('คำนำหน้า', 'owner_title', { list: lists.titles })} ${F('ชื่อ', 'owner_first_name')} ${F('นามสกุล', 'owner_last_name', { w: 'w2' })}
        ${F('หรือชื่อนิติบุคคล (บริษัท)', 'owner_company', { w: 'w2' })} ${F('โทรศัพท์เจ้าของ', 'owner_phone', { mono: true, ph: '081-234-5678' })} ${F('โทรศัพท์เจ้าของ 2', 'owner_phone_2', { mono: true })}
      </div>
      ${rented && html`<h3>ผู้เช่า (ต้องมีเมื่อผู้เช่ามีรถ)</h3>
      <div class="grid">
        ${F('คำนำหน้า', 'tenant_title', { list: lists.titles })} ${F('ชื่อ', 'tenant_first_name')} ${F('นามสกุล', 'tenant_last_name', { w: 'w2' })}
        ${F('โทรศัพท์ผู้เช่า', 'tenant_phone', { mono: true })} ${F('โทรศัพท์ผู้เช่า 2', 'tenant_phone_2', { mono: true })} ${F('สิ้นสุดสัญญาเช่า', 'lease_end', { ph: '31 ธ.ค. 70', w: 'w2' })}
      </div>`}
      <div class="grid" style="margin-top:8px">${F('หมายเหตุ (ใช้เมื่อไม่มีช่องที่ตรง)', 'notes', { w: 'w4', area: true })}</div>
      ${!ro && html`<div class="actions"><button class="primary" disabled=${s.busy || !changed.length} onClick=${saveUnit}>บันทึกข้อมูลห้อง</button>
        <span class="small">${changed.length ? 'แก้ไข ' + changed.length + ' ช่อง' : 'ยังไม่มีการแก้ไข'} · แก้ไขล่าสุด ${unit.updated_at || '—'} ${unit.updated_by || ''}</span></div>`}
      <${Msg} m=${s.msg} />
    </div>

    <div class="card"><h2>ป้ายของห้องนี้</h2>
      ${tags.length ? tags.map(t => html`<${TagForm} key=${t.serial} tag=${t} data=${data} ro=${ro} reload=${reload} />`) : html`<p class="small">ยังไม่มีป้าย</p>`}
      ${!ro && html`<${IssueTag} unit=${unit} data=${data} reload=${reload} />`}
    </div>

    <div class="card"><h2>ทะเบียนรถที่มีในประวัติ (ไม่มีป้ายปัจจุบัน)</h2>
      ${plates.length ? html`<table><tr><th>ทะเบียน</th><th>ประเภทรถ</th><th>สถานะ</th><th>ที่มา</th><th>วันที่ถอดออก</th></tr>
        ${plates.map(p => html`<tr><td class="mono">${plateText(p) || '—'}</td><td>${p.vehicle_class || '—'}</td><td><span class=${'pill ' + (p.plate_state === 'สติ๊กเกอร์เก่า' ? 'warn' : 'muted')}>${p.plate_state}</span></td><td class="small">${p.source}</td><td>${p.removed_on}</td></tr>`)}</table>` : html`<p class="small">ไม่มี</p>`}
      ${!ro && html`<${AddPlate} unit=${unit} lists=${lists} reload=${reload} />`}
    </div>

    <div class="card"><h2>งานติดตามของห้องนี้</h2>
      ${items.length ? items.map(i => html`<${ItemRow} key=${i.item_id} item=${i} ro=${ro} reload=${reload} />`) : html`<p class="small">ไม่มี</p>`}
      ${!ro && html`<${AddItem} room=${unit.room_no} lists=${lists} reload=${reload} />`}
    </div>
  </div>`;
}

const TAG_KEYS = ['tag_status', 'plate_letters', 'plate_number', 'plate_province', 'plate_temporary', 'make', 'model', 'colour', 'fuel', 'issue_date', 'expiry_date', 'previous_serial', 'parking_rent_baht', 'parking_rent_start', 'second_vehicle_fee_paid_through', 'disabled_parking_ok', 'big_bike_ok', 'notes'];
function TagForm({ tag, data, ro, reload }) {
  const pick = t => Object.fromEntries(TAG_KEYS.map(k => [k, t[k] || '']));
  const [form, setForm] = useState(pick(tag));
  useEffect(() => setForm(pick(tag)), [tag]);
  const s = useSaver(reload);
  const ty = type(tag), isOR = ty === 'OR', car = ty[0] === 'C';
  const changed = TAG_KEYS.filter(k => (form[k] ?? '') !== (tag[k] || ''));
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${form} set=${setForm} ro=${ro} ...${o} />`;
  const st = tag.parking_suspended === 'ใช่' && held(tag) ? html`<span class="pill bad">ระงับสิทธิ์จอด</span>` : '';
  return html`<div class=${'tag' + (isOR ? ' or' : '')}>
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><b class="mono" style="font-size:15px">${tag.serial}</b><span class="small">${TYPE_TH[ty] || ty}</span>
      <span class=${'pill ' + (held(tag) ? 'ok' : 'muted')}>${tag.tag_status || 'ยังไม่ออก'}</span>${st}${tag.plate_temporary === 'ใช่' && html`<span class="pill warn">ป้ายแดง</span>`}</div>
    <div class="grid">
      ${F('สถานะป้าย', 'tag_status', { list: data.lists.tag_status })} ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })} ${F('จังหวัด', 'plate_province', { ph: 'กรุงเทพมหานคร' })}
      ${F('ป้ายแดง (ชั่วคราว)', 'plate_temporary', { list: ['ใช่', 'ไม่'] })} ${F('ยี่ห้อ', 'make')} ${F('รุ่น', 'model')} ${F('สี', 'colour')}
      ${F('ระบบขับเคลื่อน', 'fuel', { list: ['น้ำมัน', 'ไฮบริด', 'ไฟฟ้า'] })} ${F('วันที่ออกป้าย', 'issue_date', { ph: '5 ธ.ค. 69' })} ${F('วันหมดอายุป้าย', 'expiry_date', { ph: '31 ธ.ค. 70' })} ${F('เลขป้ายเดิม', 'previous_serial', { mono: true })}
      ${isOR && html`${F('ค่าเช่าจอด/เดือน (บาท)', 'parking_rent_baht', { mono: true })} ${F('วันเริ่มสัญญาเช่าจอด', 'parking_rent_start', { ph: '1 ธ.ค. 69' })} ${F('ชำระค่าเช่าจอดถึง', 'second_vehicle_fee_paid_through', { ph: '31 ธ.ค. 69', w: 'w2' })}`}
      ${car ? F('อนุญาตช่องผู้พิการ', 'disabled_parking_ok', { list: ['ใช่', 'ไม่'] }) : F('อนุญาตช่องบิ๊กไบค์', 'big_bike_ok', { list: ['ใช่', 'ไม่'] })}
      ${F('หมายเหตุ', 'notes', { w: 'w4' })}
    </div>
    ${!ro && html`<div class="actions"><button class="primary" disabled=${s.busy || !changed.length} onClick=${() => s.save({ action: 'updateTag', serial: tag.serial, fields: Object.fromEntries(changed.map(k => [k, form[k]])) }, 'บันทึกป้าย ' + tag.serial + ' แล้ว')}>บันทึกป้าย</button>
      <span class="small">แก้ไขล่าสุด ${tag.updated_at || '—'} ${tag.updated_by || ''}</span></div>`}
    <${Msg} m=${s.msg} />
  </div>`;
}

// Assigns a blank serial (status ยังไม่ออก, no unit) to this unit. The script checks the rules.
function IssueTag({ unit, data, reload }) {
  const side = unit.resident_type === TENANT ? ['CR', 'MR'] : ['CO', 'MO', 'OR'];
  const free = data.tags.filter(t => !t.room_no && !held(t) && side.indexOf(type(t)) >= 0).sort((a, b) => a.serial.localeCompare(b.serial));
  const [f, setF] = useState({ serial: '', tag_status: 'รอรับ', plate_letters: '', plate_number: '', plate_province: '', parking_rent_baht: '1000', parking_rent_start: '' });
  const s = useSaver(reload);
  const isOR = f.serial.startsWith('OR');
  const go = async () => {
    const fields = { room_no: unit.room_no, address_no: unit.address_no, tag_status: f.tag_status, plate_letters: f.plate_letters, plate_number: f.plate_number, plate_province: f.plate_province, issue_date: today(), vehicle_no: isOR ? '2' : '1' };
    if (isOR) Object.assign(fields, { parking_rent_baht: f.parking_rent_baht, parking_rent_start: f.parking_rent_start });
    if (f.serial[1] === 'O' && !isOR) fields.expiry_date = '31 ธ.ค. ' + String(+(CONFIG.tagYear || 2570)).slice(2);
    const j = await s.save({ action: 'updateTag', serial: f.serial, fields }, 'ออกป้าย ' + f.serial + ' ให้ห้อง ' + unit.room_no + ' แล้ว');
    if (j) setF({ ...f, serial: '', plate_letters: '', plate_number: '' });
  };
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  return html`<details style="margin-top:6px"><summary style="cursor:pointer;font-weight:700">+ ออกป้ายใหม่ให้ห้องนี้ (${unit.resident_type || 'ยังไม่ระบุผู้อยู่อาศัย'})</summary>
    <div class="grid" style="margin-top:8px">
      <label class="f">เลขป้ายที่ยังไม่ออก<select value=${f.serial} onChange=${e => setF({ ...f, serial: e.target.value })}><option value="">— เลือก —</option>${free.map(t => html`<option value=${t.serial}>${t.serial} · ${TYPE_TH[type(t)] || ''}</option>`)}</select></label>
      ${F('สถานะ', 'tag_status', { list: ['รอรับ', 'ใช้งาน'] })} ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })}
      ${F('จังหวัด', 'plate_province', { w: 'w2' })}
      ${isOR && html`${F('ค่าเช่าจอด/เดือน (บาท)', 'parking_rent_baht', { mono: true })} ${F('วันเริ่มสัญญาเช่าจอด', 'parking_rent_start', { ph: '1 ธ.ค. 69' })}`}
    </div>
    <div class="actions"><button class="accent" disabled=${s.busy || !f.serial} onClick=${go}>ออกป้าย</button>
      <span class="small">${free.length ? '' : 'ไม่มีเลขป้ายว่างของประเภทนี้ เพิ่มเลข OR ได้จากเมนู Tag Register ในชีต'}</span></div>
    <${Msg} m=${s.msg} />
  </details>`;
}
function today() { const d = new Date(); return d.getDate() + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2); }

function AddPlate({ unit, lists, reload }) {
  const [f, setF] = useState({ room_no: unit.room_no, plate_letters: '', plate_number: '', plate_province: '', vehicle_class: '', plate_state: 'เกินสิทธิ์', source: 'สำนักงานนิติฯ', removed_on: '' });
  const s = useSaver(reload);
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  return html`<details style="margin-top:6px"><summary style="cursor:pointer">+ เพิ่มทะเบียนในประวัติ</summary>
    <div class="grid" style="margin-top:8px">${F('หมวดอักษร', 'plate_letters', { mono: true })} ${F('เลขทะเบียน', 'plate_number', { mono: true })} ${F('จังหวัด', 'plate_province')}
      ${F('ประเภทรถ', 'vehicle_class', { list: ['รถยนต์', 'จักรยานยนต์'] })} ${F('สถานะ', 'plate_state', { list: lists.plate_states })} ${F('วันที่ถอดออก', 'removed_on')}</div>
    <div class="actions"><button disabled=${s.busy || !f.plate_number} onClick=${() => s.save({ action: 'savePlate', fields: f }, 'เพิ่มทะเบียนแล้ว')}>เพิ่ม</button></div><${Msg} m=${s.msg} /></details>`;
}
function ItemRow({ item, ro, reload }) {
  const [ans, setAns] = useState(item.answer || '');
  const s = useSaver(reload);
  const open = item.item_state !== 'ปิด';
  return html`<div class="tag" style=${open ? '' : 'opacity:.7'}>
    <div style="display:flex;gap:8px;align-items:center"><span class=${'pill ' + (open ? 'warn' : 'muted')}>${open ? 'เปิด' : 'ปิด'}</span><b>${item.issue_type}</b><span class="small mono">${item.item_id} ${item.serial}</span><span class="small" style="margin-left:auto">เปิด ${item.opened_on}${item.closed_on ? ' · ปิด ' + item.closed_on + ' ' + item.closed_by : ''}</span></div>
    <div style="margin:4px 0">${item.question}</div>
    ${item.requested_action && html`<div class="small">ขอให้ดำเนินการ: ${item.requested_action}</div>`}
    <label class="f" style="margin-top:6px">ผลการตรวจสอบ / คำตอบ<textarea rows="2" value=${ans} disabled=${ro} onChange=${e => setAns(e.target.value)}></textarea></label>
    ${!ro && html`<div class="actions">
      <button disabled=${s.busy || ans === (item.answer || '')} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, answer: ans } }, 'บันทึกคำตอบแล้ว')}>บันทึกคำตอบ</button>
      ${open ? html`<button class="primary" disabled=${s.busy || !ans.trim()} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, answer: ans, item_state: 'ปิด' } }, 'ปิดเรื่องแล้ว')}>ปิดเรื่อง</button>`
        : html`<button disabled=${s.busy} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, item_state: 'เปิด' } }, 'เปิดเรื่องอีกครั้งแล้ว')}>เปิดอีกครั้ง</button>`}
      ${open && !ans.trim() && html`<span class="small">ต้องมีคำตอบก่อนปิดเรื่อง</span>`}</div>`}
    <${Msg} m=${s.msg} />
  </div>`;
}
function AddItem({ room, lists, reload }) {
  const [f, setF] = useState({ room_no: room, serial: '', issue_type: '', question: '', requested_action: '' });
  const s = useSaver(reload);
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  return html`<details style="margin-top:6px"><summary style="cursor:pointer">+ เพิ่มงานติดตาม</summary>
    <div class="grid" style="margin-top:8px">${F('เรื่อง', 'issue_type', { list: lists.priorities, w: 'w2' })} ${F('เลขป้าย (ถ้ามี)', 'serial', { mono: true })}
      ${F('ประเด็น', 'question', { w: 'w4', area: true })} ${F('สิ่งที่ต้องทำ', 'requested_action', { w: 'w4' })}</div>
    <div class="actions"><button disabled=${s.busy || !f.issue_type || !f.question.trim()} onClick=${async () => { if (await s.save({ action: 'saveOpenItem', fields: f }, 'เพิ่มงานติดตามแล้ว')) setF({ ...f, question: '', requested_action: '', serial: '' }); }}>เพิ่ม</button></div><${Msg} m=${s.msg} /></details>`;
}

// ── All open follow-ups across units ──
function Items({ data, ro, reload, openUnit }) {
  const [state, setState] = useState('เปิด'), [issue, setIssue] = useState('');
  const list = data.items.filter(i => (!state || i.item_state === state) && (!issue || i.issue_type === issue));
  const unitOf = Object.fromEntries(data.units.map(u => [u.room_no, u]));
  return html`<div class="card">
    <div class="filters"><select value=${state} onChange=${e => setState(e.target.value)}><option value="เปิด">เปิดอยู่</option><option value="ปิด">ปิดแล้ว</option><option value="">ทั้งหมด</option></select>
      <select value=${issue} onChange=${e => setIssue(e.target.value)}><option value="">ทุกเรื่อง</option>${data.lists.priorities.map(p => html`<option value=${p}>${p}</option>`)}</select>
      <span class="small">${list.length} รายการ</span></div>
    <div class="list"><table><tr><th>เลขที่</th><th>บ้านเลขที่</th><th>เรื่อง</th><th>ประเด็น</th><th>คำตอบ</th><th>สถานะ</th></tr>
      ${list.map(i => html`<tr class="row" onClick=${() => openUnit(i.room_no)}><td class="mono">${i.item_id}</td><td class="mono">${(unitOf[i.room_no] || {}).address_no || i.room_no}</td><td>${i.issue_type}</td><td>${i.question}</td><td>${i.answer}</td><td><span class=${'pill ' + (i.item_state === 'ปิด' ? 'muted' : 'warn')}>${i.item_state}</span></td></tr>`)}
    </table></div><p class="small">คลิกแถวเพื่อเปิดห้องนั้นและตอบหรือปิดเรื่อง</p></div>`;
}

// ── Page ──
function Desk({ user, onOut }) {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [tab, setTab] = useState('units'), [sel, setSel] = useState(null);
  const [q, setQ] = useState(''), [pri, setPri] = useState(''), [onlyArrears, setOnlyArrears] = useState(false), [onlyRented, setOnlyRented] = useState(false), [onlyOpen, setOnlyOpen] = useState(false);
  const load = async () => { const j = await call({ action: 'deskData' }); if (!j.ok) { if (j.error === 'session') return onOut(errText('session')); setErr(errText(j.error)); return; } setErr(''); setData(j); };
  useEffect(() => { load(); }, []);
  // Sign out after idleMin() minutes without activity, and forget the PIN.
  const last = useRef(Date.now());
  useEffect(() => {
    const bump = () => { last.current = Date.now(); };
    ['pointerdown', 'keydown'].forEach(ev => window.addEventListener(ev, bump, true));
    const t = setInterval(() => { if (Date.now() - last.current > idleMin() * 60000) onOut('ออกจากระบบอัตโนมัติ ไม่มีการใช้งานเกิน ' + idleMin() + ' นาที'); }, 30000);
    return () => { clearInterval(t); ['pointerdown', 'keydown'].forEach(ev => window.removeEventListener(ev, bump, true)); };
  }, []);
  const ro = !(data && data.can_edit);
  const rows = useMemo(() => {
    if (!data) return [];
    const tagsBy = {}; data.tags.forEach(t => { if (t.room_no) (tagsBy[t.room_no] = tagsBy[t.room_no] || []).push(t); });
    const openBy = {}; data.items.forEach(i => { if (i.item_state !== 'ปิด') openBy[i.room_no] = (openBy[i.room_no] || 0) + 1; });
    const ql = q.trim().toLowerCase().replace(/\s+/g, '');
    return data.units.map(u => ({ u, tags: tagsBy[u.room_no] || [], open: openBy[u.room_no] || 0 }))
      .filter(r => (!pri || r.u.juristic_priority === pri) && (!onlyArrears || r.u.common_fee_status === ARREARS) && (!onlyRented || r.u.resident_type === TENANT) && (!onlyOpen || r.open))
      .filter(r => !ql || [r.u.room_no, r.u.address_no, ownerName(r.u), tenantName(r.u), r.u.owner_phone, r.u.tenant_phone, ...r.tags.map(t => t.serial + ' ' + plateText(t))].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql))
      .sort((a, b) => houseNo(a.u.address_no) - houseNo(b.u.address_no) || roomSort(a.u, b.u));
  }, [data, q, pri, onlyArrears, onlyRented, onlyOpen]);
  if (!data) return html`<div class="wrap">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดทะเบียน…'}</div>`;
  const heldTags = data.tags.filter(t => t.room_no && held(t));
  const ors = heldTags.filter(t => type(t) === 'OR');
  const unit = sel && data.units.find(u => u.room_no === sel);
  const openUnit = room => { setSel(room); setTab('units'); };
  return html`<div class="wrap">
    <div class="stats">
      <div class="stat"><b>${data.units.length}</b>ห้อง</div>
      <div class="stat"><b>${heldTags.length}</b>ป้ายที่ออกแล้ว</div>
      <div class="stat"><b>${heldTags.filter(t => t.parking_suspended === 'ใช่').length}</b>ป้ายถูกระงับ (ค้างส่วนกลาง)</div>
      <div class="stat"><b>${heldTags.filter(t => t.tag_status === 'รอรับ').length}</b>ป้ายรอรับ</div>
      <div class="stat"><b>${ors.length}</b>ป้ายส้ม · ${ors.reduce((s, t) => s + (+String(t.parking_rent_baht || 0).replace(/,/g, '') || 0), 0).toLocaleString()} บาท/เดือน</div>
      <div class="stat"><b>${data.items.filter(i => i.item_state !== 'ปิด').length}</b>งานติดตามที่เปิดอยู่</div>
    </div>
    <div class="tabs"><button class=${tab === 'units' ? 'on' : ''} onClick=${() => setTab('units')}>ห้องและป้าย</button><button class=${tab === 'items' ? 'on' : ''} onClick=${() => setTab('items')}>งานติดตาม</button>
      <span class="small" style="margin-left:auto;align-self:center">${ro ? 'ดูอย่างเดียว (กรรมการ)' : 'แก้ไขได้ (สำนักงานนิติฯ)'}</span><button onClick=${load}>โหลดใหม่</button></div>
    ${err && html`<div class="msg bad">${err}</div>`}
    ${tab === 'items' ? html`<${Items} data=${data} ro=${ro} reload=${load} openUnit=${openUnit} />` : html`<div class="cols">
      <div>
        <div class="filters"><input placeholder="ค้นหา ห้อง บ้านเลขที่ ชื่อ เบอร์ ป้าย ทะเบียน" value=${q} onChange=${e => setQ(e.target.value)} />
          <select value=${pri} onChange=${e => setPri(e.target.value)}><option value="">งานด่วนทั้งหมด</option>${data.lists.priorities.map(p => html`<option value=${p}>${p}</option>`)}</select>
          <label><input type="checkbox" checked=${onlyArrears} onChange=${e => setOnlyArrears(e.target.checked)} />ค้างส่วนกลาง</label>
          <label><input type="checkbox" checked=${onlyRented} onChange=${e => setOnlyRented(e.target.checked)} />ห้องเช่า</label>
          <label><input type="checkbox" checked=${onlyOpen} onChange=${e => setOnlyOpen(e.target.checked)} />มีงานค้าง</label>
          <span class="small">${rows.length} ห้อง</span></div>
        <div class="list"><table><tr><th>บ้านเลขที่</th><th>ห้อง</th><th>เจ้าของ / ผู้เช่า</th><th>ป้าย</th><th>งานด่วน</th></tr>
          ${rows.map(r => html`<tr class=${'row' + (sel === r.u.room_no ? ' sel' : '')} onClick=${() => setSel(r.u.room_no)}>
            <td class="mono">${r.u.address_no}</td><td class="mono">${r.u.room_no}</td>
            <td>${ownerName(r.u) || html`<span class="pill bad">ไม่มีชื่อเจ้าของ</span>`}${r.u.resident_type === TENANT && html`<div class="small">ผู้เช่า: ${tenantName(r.u) || '—'}</div>`}${r.u.common_fee_status === ARREARS && html`<div><span class="pill bad">ค้างส่วนกลาง</span></div>`}</td>
            <td>${r.tags.map(t => html`<span class=${'pill ' + (type(t) === 'OR' ? 'orange' : !held(t) ? 'muted' : t.parking_suspended === 'ใช่' ? 'bad' : t.tag_status === 'รอรับ' ? 'warn' : 'ok')}>${t.serial}</span>`)}</td>
            <td>${r.u.juristic_priority && html`<span class="pill warn">${r.u.juristic_priority}</span>`}${r.open ? html`<div class="small">${r.open} งานเปิด</div>` : ''}</td></tr>`)}
        </table></div>
      </div>
      <div>${unit ? html`<${UnitPanel} unit=${unit} data=${data} ro=${ro} reload=${load} />` : html`<div class="card small">เลือกห้องจากรายการทางซ้าย</div>`}</div>
    </div>`}
  </div>`;
}

function App() {
  const [user, setUser] = useState(null), [notice, setNotice] = useState('');
  const out = msg => { Object.assign(session, { token: '', pin: '', user: null }); setUser(null); setNotice(typeof msg === 'string' ? msg : ''); };
  return html`<div>
    <div class="phone-note">หน้านี้ใช้บนคอมพิวเตอร์เท่านั้น บนมือถือใช้แอปสแกนป้ายที่ <a href="../">หน้าแรก</a></div>
    <div class="app">
      <div class="top"><h1>Brixton Phahol 50 · ทะเบียนป้ายจอดรถ</h1><span class="sp"></span>
        ${user && html`<span>${user.name} · ${user.role === 'office' ? 'สำนักงานนิติฯ' : 'กรรมการ'}</span><button onClick=${() => out()}>ออกจากระบบ</button>`}</div>
      ${user ? html`<${Desk} user=${user} onOut=${out} />` : html`<div>${notice && html`<div class="msg bad" style="max-width:360px;margin:20px auto 0">${notice}</div>`}<${Login} onIn=${u => { setNotice(''); setUser(u); }} /></div>`}
    </div>
  </div>`;
}
ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
