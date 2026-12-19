// ─────────────────────────────────────────────────────────────────────────────
// Office portal (office/): the juristic office keeps the parking registry here, on a computer.
//
// Who can do what (enforced again by the Apps Script):
//   office     reads and writes units, tags, plates on file, follow-ups and violations, removes and restores records
//   committee  reads everything, including the change log, writes nothing
//   guard      cannot use this page (the phone app is for scanning and violations)
// Tag status, plates and every other registry change happen only here. The phone app does not issue or edit tags.
//
// Sign-in: the same personal PINs as the phone app. Data: the same Apps Script (config.js), actions deskData, deskLog,
// updateUnit, updateTag, savePlate, saveOpenItem, removeDeskRecord, restoreDeskRecord, addSerials (sent with
// client: 'desk'), updateViolation, addViolation (test build 56, at least 1 photo), and backupList, backupNow, backupRestore (script v6, tab สำรองข้อมูล). The script checks the committee's rules (one side per unit, one vehicle per
// unit, orange tag only next to CO or MO, no new tag for a unit in arrears) and refuses a save that breaks them.
//
// Nothing is deleted. A removal marks the row removed (who, when, why), it drops out of every list, and the office
// can restore it from the รายการที่ลบ tab. Every change is in the Access tab, which the ประวัติการแก้ไข tab reads.
// A parking tag is always ป้าย. คูปอง is kept for future single-use parking coupons.
// ─────────────────────────────────────────────────────────────────────────────
import CONFIG from '../config.js';
import { deviceFields, keepDevicePass, signInError } from '../app/device.js';
import { PROVINCES, cleanLetters, cleanNumber, cleanProvince, plateWarnings } from './plate-check.js';
import { SOON_DAYS, endingList } from './ending.js';
import { castFor } from '../app/cast.js';
import { RecordTable, details, forget, buildSectionsWorkbook, reportStamp, reportFileStamp } from './report.js';
import { glyphPath, glyphBox, THAI_LETTERS, DIGITS } from '../app/plate-core.js';
import { makePhotoLib } from './photos.js';
import { buildDayPdf } from './pdf.js';
import { makeHome, JOB_TITLES, GROUP_TITLES, groupOf } from './home.js';
import { Icon } from '../app/icons.js';

// Lets templates use plain CSS text in style="…", as app/view.js does.
const css = t => Object.fromEntries(t.split(';').map(d => d.split(':')).filter(d => d[0] && d[0].trim() && d.length > 1).map(([k, ...v]) => [k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v.join(':').trim()]));
const html = htm.bind((t, p, ...c) => React.createElement(t, p && typeof p.style === 'string' ? { ...p, style: css(p.style) } : p, ...c));
const { useState, useEffect, useMemo, useRef } = React;
const URL_ = (CONFIG.scriptUrl || '').trim();
const KEY = CONFIG.writeKey;
const PORTAL_SCRIPT_V = 5; // removals, change log and new serials need script v5
const ARREARS = 'ค้างชำระค่าส่วนกลาง', OWNER = 'เจ้าของร่วม', TENANT = 'ผู้เช่า';
const NOT_HELD = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว', 'สูญหาย', 'หมดอายุ'];
const held = t => NOT_HELD.indexOf((t.tag_status || '').trim()) < 0;
// A ป้าย still on a car, the same list the guard's phone uses: an expired (หมดอายุ) ป้าย of a unit in arrears is still on
// the car and the guard sees ระงับสิทธิ์จอด, so the office counts and marks it as suspended too (P, 18 Dec 2026).
const ON_CAR_OFF = ['', 'ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว'];
// Field clean-up step 4 (18 Dec 2026). The script sends the new lists and maps old plate states. Old rows may still
// hold an old ป้าย status (หมดอายุ, คืนแล้ว) or an old follow-up type, which stay readable.
const PLATE_EXTRA = 'รถคันอื่นของห้อง (ไม่มีสิทธิ์จอด)', PLATE_OLD_STICKER = 'ยังติดสติ๊กเกอร์เก่า', PLATE_GONE = 'เลิกใช้แล้ว';
const isGone = st => st === PLATE_GONE || st === 'ถอดออกแล้ว';
const isOldSticker = st => st === PLATE_OLD_STICKER || st === 'สติ๊กเกอร์เก่า';
// คืนแล้ว is a mark on a ยกเลิก ป้าย (returned_on), not a status (P: "ยกเลิก is a status, คืนแล้ว is an action").
const RETURNED_STATUS = 'ยกเลิก';
const returned = t => !!String(t.returned_on || '').trim() || (t.tag_status || '').trim() === 'คืนแล้ว';
const statusText = t => (t.tag_status || 'ยังไม่ออก') === 'คืนแล้ว' ? 'คืนแล้ว (สถานะเดิม)' : (t.tag_status || 'ยังไม่ออก') + (String(t.returned_on || '').trim() ? ' · คืนป้ายแล้ว' : '');
const issueGroup = (i, lists) => i.issue_group || (lists && lists.old_issue && lists.old_issue[i.issue_type]) || i.issue_type || '';
const suspendedTag = t => t.parking_suspended === 'ใช่' && ON_CAR_OFF.indexOf((t.tag_status || '').trim()) < 0;
const type = t => (t.serial || '').slice(0, 2).toUpperCase();
const TYPES = ['CO', 'MO', 'CR', 'MR', 'OR'];
// Orange ป้าย rent (P, 17 Dec 2026: "OR is 1000THB/MO"). The page warns when an OR has another amount.
const OR_RENT = 1000;
const rentOf = t => +String(t.parking_rent_baht || '').replace(/[,\s]/g, '') || 0;
const rentOff = t => type(t) === 'OR' && rentOf(t) !== OR_RENT;
// The newest scan of a ป้าย: script v10 sends last_scans with deskData, older scripts get it from the scan list.
const lastScan = (data, serial) => (data.last_scans || {})[serial] || null;
// The last scan in words: when, the verdict and the plate check made from it (P, 19 Dec 2026: "make it clear in the tag
// search in app and office portal when the last scan was and the result").
const PLATE_SAID = { 'ตรง': 'ทะเบียนตรง', 'ไม่ตรง': 'ทะเบียนไม่ตรง', 'ไม่ได้ตรวจ': 'ไม่ได้ตรวจทะเบียน' };
const scanWhen = x => String(x.datetime || '').replace(/:\d\d$/, '');
const scanResult = x => [x.result, PLATE_SAID[x.plate]].filter(Boolean).join(' · ');
const scanTone = x => x.result === 'ผ่าน' && x.plate !== 'ไม่ตรง' ? 'ok' : x.result === 'ไม่ผ่าน' || x.result === 'ไม่พบ' || x.plate === 'ไม่ตรง' ? 'bad' : 'muted';
const scanText = x => x ? [x.datetime, x.by].filter(Boolean).join(' · ') : '';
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
// Always the house number with the room next to it, the way the office says it: 3/34 ห้อง 303.
const unitLabel = (u, room) => u ? (u.address_no ? u.address_no + ' ห้อง ' + u.room_no : 'ห้อง ' + u.room_no) : room ? 'ห้อง ' + room : '';
const yes = v => /^(ใช่|yes|y|true|1)$/i.test(String(v || '').trim());
// Dates as the guard phone reads them: the same rules as parseThaiDate in app/logic.js, copied here so the page and
// the phone agree on what is readable (P, 18 Dec 2026, review A4 and A9). Returns a Date or null.
const PHONE_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function phoneDate(s) {
  if (!s) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) { let y = +m[1]; if (y > 2400) y -= 543; return new Date(y, +m[2] - 1, +m[3]); }
  m = s.match(/^(\d{1,2})\s*([^\s\d]+)\s*(\d{2,4})/);
  if (m) {
    const mi = PHONE_MON.findIndex(t => m[2].startsWith(t.replace('.', '')) || m[2] === t);
    if (mi < 0) return null;
    let y = +m[3]; if (y < 100) y += 2500; if (y > 2400) y -= 543;
    return new Date(y, mi, +m[1]);
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) { let y = +m[3]; if (y < 100) y += 2500; if (y > 2400) y -= 543; return new Date(y, +m[2] - 1, +m[1]); }
  return null;
}
// The Thai short form the page writes everywhere, like today(): 31 ธ.ค. 70.
const thaiShort = d => d.getDate() + ' ' + PHONE_MON[d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2);
const isoDay = d => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
// Date boxes in the unit, ป้าย, plate history and orange ป้าย forms (review A4). Each is a date picker that shows the
// stored Thai date and writes the Thai short form back.
const DATE_KEYS = ['lease_end', 'issue_date', 'expiry_date', 'parking_rent_start', 'second_vehicle_fee_paid_through', 'removed_on', 'returned_on'];
// What the office still has to fill in for a unit (same rules the script checks before a tag is issued).
function missing(u, tags) {
  const m = [], has = k => String(u[k] || '').trim() !== '';
  if (!has('owner_company') && !(has('owner_first_name') && has('owner_last_name'))) m.push('ชื่อเจ้าของ');
  if (!has('owner_phone')) m.push('เบอร์เจ้าของ');
  if (!has('resident_type')) m.push('ผู้อยู่อาศัย');
  if (tags.some(t => held(t) && /^(CR|MR)/.test(t.serial))) {
    if (!has('tenant_first_name') || !has('tenant_last_name')) m.push('ชื่อผู้เช่า');
    if (!has('tenant_phone')) m.push('เบอร์ผู้เช่า');
    if (!has('lease_end')) m.push('วันสิ้นสุดสัญญาเช่า');
  }
  return m;
}

// ── Apps Script calls. A timed-out session signs in again with the PIN kept in memory for this tab. ──
const session = { token: '', pin: '', user: null };
async function call(body) {
  const send = async b => (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: KEY, token: session.token, client: 'desk', ...b }) })).json();
  let j = await send({ pin: session.pin, ...body });
  if (!j.ok && j.error === 'session' && session.pin) {
    const l = await send({ action: 'login', pin: session.pin, ...deviceFields() });
    if (l.ok) { session.token = l.token; j = await send({ pin: session.pin, ...body }); }
  }
  // Three wrong PINs when confirming a removal (script v9): the script ends the session, and the page signs out too
  // instead of signing straight back in with the PIN it keeps.
  if (!j.ok && j.error === 'pin_signout') { Object.assign(session, { token: '', pin: '' }); setTimeout(() => signOut && signOut(errText('pin_signout')), 0); }
  return j;
}
let signOut = null;
const ERR = { pin: 'รหัส PIN ไม่ถูกต้อง', locked: 'ใส่ PIN ผิดหลายครั้ง ระบบพักการเข้าสู่ระบบ 15 นาที', 'office only': 'เฉพาะสำนักงานนิติฯ เท่านั้นที่แก้ไขได้', 'committee only': 'เฉพาะกรรมการเท่านั้นที่บันทึกค่าปรับนิติได้', 'desk only': 'แก้ไขได้จากหน้าสำนักงานบนคอมพิวเตอร์เท่านั้น', session: 'หมดเวลาใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง', 'unknown action': 'สคริปต์ยังเป็นเวอร์ชันเก่า กรุณา deploy register/apps-script.gs เวอร์ชันล่าสุด', 'not found': 'ไม่พบรายการนี้ อาจถูกแก้หรือลบไปแล้ว กรุณาโหลดใหม่',
  confirm_pin: 'PIN ที่ใส่เพื่อยืนยันไม่ถูกต้อง ไม่ได้ลบ', pin_signout: 'ใส่ PIN ยืนยันการลบผิด 3 ครั้ง ระบบออกจากระบบให้แล้ว กรุณาเข้าสู่ระบบอีกครั้ง' };
// English errors that can come back from the script or the browser, in plain Thai (review A11, P, 18 Dec 2026).
// Anything not in the table is shown as it came, most script errors are Thai already.
Object.assign(ERR, { 'issue required': 'เลือกเรื่องของงานติดตามก่อน', 'serial not found': 'ไม่พบเลขป้ายนี้ในทะเบียน อาจถูกแก้ไปแล้ว กรุณาโหลดข้อมูลใหม่', 'item not found': 'ไม่พบงานติดตามนี้ อาจถูกลบไปแล้ว กรุณาโหลดข้อมูลใหม่',
  'violation not found': 'ไม่พบเรื่องความผิดนี้ อาจถูกลบไปแล้ว กรุณาโหลดข้อมูลใหม่', 'check not found': 'ไม่พบผลตรวจทะเบียนนี้ กรุณาโหลดข้อมูลใหม่', 'user not found': 'ไม่พบผู้ใช้นี้',
  kind: 'ประเภทรายการไม่ถูกต้อง กรุณาโหลดข้อมูลใหม่', reason: 'กรุณาเลือกเหตุผล', serial: 'ไม่มีเลขป้าย', scan_id: 'ไม่มีเลขการสแกน', check_id: 'ไม่มีเลขผลตรวจทะเบียน',
  type: 'กรุณาเลือกประเภทความผิด', close_note: 'ต้องมีบันทึกการปิดเรื่องก่อนปิดเรื่อง', resolved: 'สถานะการปิดเรื่องไม่ถูกต้อง', result: 'ผลตรวจทะเบียนไม่ถูกต้อง',
  'no photo': 'ไม่พบรูปนี้', 'no column': 'ชีตยังไม่มีคอลัมน์สำหรับรูป แจ้งผู้ดูแลระบบ', 'no checks': 'ยังไม่มีผลตรวจทะเบียน', 'no Violations tab': 'ชีตยังไม่มีแท็บความผิด แจ้งผู้ดูแลระบบ',
  'violation_id column not found': 'แท็บความผิดในชีตไม่มีคอลัมน์เลขที่ แจ้งผู้ดูแลระบบ', 'bad json': 'ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง', unauthorised: 'รหัสเชื่อมต่อสคริปต์ไม่ถูกต้อง แจ้งผู้ดูแลระบบ',
  locked_device: 'เครื่องนี้ใส่ PIN ผิดหลายครั้ง ระบบพักการเข้าสู่ระบบชั่วคราว', expired: 'คำเชิญหมดอายุแล้ว', suspended: 'ผู้ใช้นี้ถูกระงับ', invite: 'คำเชิญไม่ถูกต้อง',
  'PIN must be 4 digits': 'PIN ต้องเป็นตัวเลข 4 หลัก', 'PIN already in use': 'PIN นี้มีผู้ใช้แล้ว กรุณาเลือก PIN อื่น', 'name required': 'กรุณาใส่ชื่อ', 'cannot deactivate yourself': 'ระงับผู้ใช้ของตัวเองไม่ได้',
  'Failed to fetch': 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', 'Load failed': 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', 'NetworkError when attempting to fetch resource.': 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' });
const errText = (e, j) => e === 'confirm_pin' && j && j.left > 0 && j.left < 3 ? ERR.confirm_pin + ' (ใส่ได้อีก ' + j.left + ' ครั้ง)' : ERR[e] || e || 'บันทึกไม่สำเร็จ';

// ── Unsaved edits: every form with changes registers here, so leaving the unit or the page asks first. ──
const dirty = new Set();
function useDirty(id, isDirty) { useEffect(() => { if (isDirty) dirty.add(id); else dirty.delete(id); return () => dirty.delete(id); }, [id, isDirty]); }
window.addEventListener('beforeunload', e => { if (dirty.size) { e.preventDefault(); e.returnValue = ''; } });

// ── Confirmation box (no browser pop-ups). ask({ title, body, ok, danger, reasons, pin }) resolves to { ok, reason, pin }.
// pin: true asks the person to type their own PIN again (every removal and a backup restore, P, 14 Dec 2026). ──
let askBox = null;
const ask = o => new Promise(res => askBox ? askBox({ ...o, res }) : res({ ok: false }));
function ConfirmHost() {
  const [o, setO] = useState(null), [reason, setReason] = useState(''), [pin, setPin] = useState('');
  useEffect(() => { askBox = x => { setReason(''); setPin(''); setO(x); }; return () => { askBox = null; }; }, []);
  if (!o) return null;
  const ready = !(o.reasons && !reason) && !(o.pin && !/^\d{4}$/.test(pin));
  const done = ok => { if (ok && !ready) return; o.res({ ok, reason, pin }); setO(null); setPin(''); };
  return html`<div class="modal-bg" onClick=${e => e.target === e.currentTarget && done(false)}><div class=${'modal' + (o.wide ? ' wide' : '')} role="dialog" aria-modal="true">
    <h2>${o.title}</h2>${o.body && html`<div class="modal-body">${o.body}</div>`}
    ${o.reasons && html`<label class="f" style="margin-top:10px">เหตุผล<select value=${reason} onChange=${e => setReason(e.target.value)} autofocus><option value="">— เลือกเหตุผล —</option>${o.reasons.map(r => html`<option value=${r}>${r}</option>`)}</select></label>`}
    ${o.pin && html`<label class="f" style="margin-top:10px">ใส่ PIN ของคุณเพื่อยืนยัน<input type="password" inputmode="numeric" autocomplete="off" maxlength="4" data-confirm-pin value=${pin}
      onInput=${e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown=${e => e.key === 'Enter' && done(true)} style="max-width:140px;letter-spacing:4px" /></label>`}
    <div class="actions" style="justify-content:flex-end;margin-top:14px">${o.info ? '' : html`<button onClick=${() => done(false)}>ยกเลิก</button>`}
      <button class=${o.danger ? 'danger' : 'primary'} disabled=${!ready} onClick=${() => done(true)}>${o.ok || 'ตกลง'}</button></div>
  </div></div>`;
}
// Short notice at the bottom of the screen, for a save whose card closes afterwards (a removal).
let toastBox = null;
const toast = t => toastBox && toastBox(t);
function ToastHost() {
  const [t, setT] = useState('');
  useEffect(() => { let timer; toastBox = x => { setT(x); clearTimeout(timer); timer = setTimeout(() => setT(''), 5000); }; return () => { toastBox = null; }; }, []);
  return t ? html`<div class="toast" role="status">${t}</div>` : null;
}
const leaveOk = async () => !dirty.size || (await ask({ title: 'มีข้อมูลที่ยังไม่บันทึก', body: 'ถ้าไปต่อ การแก้ไขที่ยังไม่ได้กดบันทึกจะหายไป', ok: 'ทิ้งการแก้ไข', danger: true })).ok;

// ── Small form helpers ──
// Plate boxes clean what is typed (Thai digits to 0-9, no spaces) and the province box offers the 77 provinces
// (office/plate-check.js, test build 45).
const CLEAN = { plate_letters: cleanLetters, plate_number: cleanNumber };
// A date picker over a stored Thai date. A stored value the phone cannot read stays as it is and shows a warning,
// until the office picks a new date or clears it (never lost without a click).
function DateField({ label, k, form, set, ro, w }) {
  const v = String(form[k] ?? ''), d = v.trim() ? phoneDate(v) : null, bad = !!v.trim() && !d;
  const pick = e => {
    const m = String(e.target.value || '').match(/^(\d{4})-(\d\d)-(\d\d)$/);
    if (m) set({ ...form, [k]: thaiShort(new Date(+m[1], +m[2] - 1, +m[3])) });
    else if (!bad) set({ ...form, [k]: '' });
  };
  return html`<label class=${'f ' + (w || '')}>${label}<input type="date" value=${d ? isoDay(d) : ''} onChange=${pick} disabled=${ro} data-date-field=${k} />
    ${d ? html`<span class="small date-th" data-date-th=${k}>${v}</span>` : ''}
    ${bad ? html`<span class="small warn-text" data-date-bad=${k}>⚠ อ่านวันที่ "${v}" ไม่ได้ (โทรศัพท์ รปภ. ก็อ่านไม่ได้) เลือกวันใหม่ด้านบน${!ro ? html` หรือ <button type="button" class="link-danger" onClick=${e => { e.preventDefault(); set({ ...form, [k]: '' }); }}>ล้างค่านี้</button>` : ''}</span>` : ''}</label>`;
}
function Field({ label, k, form, set, list, ro, w, ph, area, mono }) {
  if (DATE_KEYS.indexOf(k) >= 0 && !list && !area) return html`<${DateField} label=${label} k=${k} form=${form} set=${set} ro=${ro} w=${w} />`;
  const v = form[k] ?? '';
  const on = e => set({ ...form, [k]: CLEAN[k] ? CLEAN[k](e.target.value) : e.target.value });
  if (k === 'plate_province' && !list && !area) return html`<label class=${'f ' + (w || '')}>${label}<input value=${v} list="dl-provinces" onChange=${on} onBlur=${e => { const c = cleanProvince(e.target.value); if (c !== e.target.value) set({ ...form, [k]: c }); }} disabled=${ro} placeholder=${ph || 'เลือกหรือพิมพ์จังหวัด'} /><datalist id="dl-provinces">${PROVINCES.map(o => html`<option value=${o} />`)}</datalist></label>`;
  const input = list
    ? html`<select value=${v} onChange=${on} disabled=${ro}>${['', ...(list.indexOf(v) < 0 && v ? [v] : []), ...list].map(o => html`<option value=${o}>${o || '—'}</option>`)}</select>`
    : area ? html`<textarea rows="2" value=${v} onChange=${on} disabled=${ro} placeholder=${ph || ''}></textarea>`
    : html`<input value=${v} onChange=${on} disabled=${ro} placeholder=${ph || ''} class=${mono ? 'mono' : ''} />`;
  return html`<label class=${'f ' + (w || '')}>${label}${input}</label>`;
}
// A value the office does not type, shown in the place of a box (field clean-up step 1).
const Fixed = ({ label, k, w, children, note }) => html`<div class=${'f ' + (w || '')} data-fixed=${k}>${label}<div class="fixed">${children}</div>${note ? html`<div class="small">${note}</div>` : ''}</div>`;
const sameDay = (a, b) => { const x = phoneDate(a), y = phoneDate(b); return !!(x && y && +x === +y); };
const Msg = ({ m }) => m ? html`<div class=${'msg ' + (m.ok ? 'ok' : 'bad')}>${m.text}</div>` : null;
// Photo library (office/photos.js, test script v10): the คลังรูป page and the photo boxes on ป้าย forms.
const PL = makePhotoLib({ html, call, ask, toast, errText, unitLabel, Msg });
const unitMap = data => Object.fromEntries(data.units.map(u => [u.room_no, u]));
// Plate warnings (office/plate-check.js): shown under the form as it is typed, and asked once more on save.
const PlateWarn = ({ w }) => w && w.length ? html`<div class="msg" data-plate-warn style="background:#FFF3DC;color:#5A3600;border-left:4px solid #9A5B00">${w.map(x => html`<div>⚠ ${x}</div>`)}</div>` : null;
const plateOk = async w => !w.length || (await ask({ title: 'มีคำเตือนเรื่องทะเบียนรถ', ok: 'บันทึกทั้งที่มีคำเตือน', body: html`${w.map(x => html`<p>${x}</p>`)}<p class="small">ตรวจอีกครั้งก่อนบันทึก ถ้ารถย้ายห้องจริง ให้เปลี่ยนสถานะทะเบียนเดิมเป็น "เลิกใช้แล้ว" ด้วย</p>` })).ok;
function useSaver(reload) {
  const [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const save = async (body, okText, gone) => {
    setBusy(true); setMsg(null);
    try { const j = await call(body); if (!j.ok) throw new Error(errText(j.error, j)); setMsg({ ok: true, text: okText }); if (gone) toast(okText); await reload(); return j; }
    catch (e) { setMsg({ ok: false, text: errText(e.message) }); return null; }
    finally { setBusy(false); }
  };
  return { msg, busy, save, setMsg };
}
// Keeps a form in step with the record, but only when the record itself changed (not on every reload),
// so saving one part of a unit does not wipe what was typed in another part.
function useForm(rec, pick) {
  const sig = JSON.stringify(pick(rec));
  const [form, setForm] = useState(() => pick(rec));
  useEffect(() => setForm(pick(rec)), [sig]);
  return [form, setForm];
}

// ── Sign-in ──
// ── Brixton Pet & Play design system: the logo in the navy bar, the orange line under it, Sarabun and JetBrains Mono,
// and the committee pets (app/cast.js, same cuts and poses as the phone app). One line-up per page load, so the login,
// the empty unit panel and an empty removed list each show a different pet. ──
const CAST = castFor(Math.floor(Math.random() * 7));
function Pet({ p, h }) {
  if (!p) return null;
  return html`<img class="pet" src=${'../' + p.src} alt=${p.th} title=${p.th} draggable="false" style=${'height:' + h + 'px'} />`;
}
function Login({ onIn }) {
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    if (!/^\d{4}$/.test(pin)) return setErr('PIN ต้องเป็นตัวเลข 4 หลัก');
    setBusy(true); setErr('');
    try {
      const j = await (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: KEY, action: 'login', pin, ...deviceFields() }) })).json();
      keepDevicePass(j);
      if (!j.ok) throw new Error(signInError(j) || errText(j.error));
      if (j.role !== 'office' && j.role !== 'committee') throw new Error('หน้านี้สำหรับสำนักงานนิติฯ และกรรมการ รปภ. ใช้แอปบนมือถือ');
      Object.assign(session, { token: j.token, pin, user: j });
      onIn(j);
    } catch (e) { setErr(errText(e.message)); setPin(''); } finally { setBusy(false); }
  };
  return html`<div class="login">
    <div class="login-head"><div><div class="eyebrow">SIGN IN · OFFICE</div><h1>รหัส PIN <span class="accent">ส่วนตัว</span></h1></div><${Pet} p=${CAST.login} h=${96} /></div>
    <p>หน้าสำหรับสำนักงานนิติฯ (บันทึก) และกรรมการ (ดูอย่างเดียว) ใช้บนคอมพิวเตอร์ ใช้ PIN เดียวกับแอปบนมือถือ การเข้าใช้ทุกครั้งถูกบันทึก</p>
    <input type="password" inputmode="numeric" autocomplete="off" value=${pin} maxlength="4" autofocus
      onChange=${e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown=${e => e.key === 'Enter' && go()} />
    <button class="primary" style="width:100%" disabled=${busy} onClick=${go}>${busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ'}</button>
    ${err && html`<div class="msg bad">${err}</div>`}
    ${!URL_ && html`<div class="msg bad">ยังไม่ได้ตั้งค่า scriptUrl ใน config.js</div>`}
  </div>`;
}

// ── One unit: details, tags, plates on file, follow-ups, violations, change log ──
// juristic_priority is left out: the script works it out from the open follow-ups (field clean-up step 2).
const UNIT_KEYS = ['address_no', 'resident_type', 'common_fee_status', 'developer_owned', 'owner_title', 'owner_first_name', 'owner_last_name', 'owner_company', 'owner_phone', 'owner_phone_2',
  'tenant_title', 'tenant_first_name', 'tenant_last_name', 'tenant_phone', 'tenant_phone_2', 'lease_end', 'notes'];
const pickUnit = u => Object.fromEntries(UNIT_KEYS.map(k => [k, u[k] || '']));
// Boxes few units use (owner company, second phones) stay closed behind a link until one is needed or already
// filled (field clean-up step 1). Nothing is dropped: a filled box always shows.
function MoreBox({ show, label, k, children }) {
  const [open, setOpen] = useState(false);
  return show || open ? children : html`<button type="button" class="linkish" data-add-box=${k} onClick=${() => setOpen(true)}>+ ${label}</button>`;
}
function UnitForm({ form, setForm, lists, ro, isNew, unit }) {
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${form} set=${setForm} ro=${ro} ...${o} />`;
  const rented = form.resident_type === TENANT;
  const has = k => String(form[k] || '').trim() !== '';
  const pri = unit && unit.juristic_priority;
  return html`<div>
    <div class="grid">
      ${isNew && html`${F('เลขห้อง', 'room_no', { mono: true, ph: '303' })} ${F('บ้านเลขที่', 'address_no', { mono: true, ph: '3/34' })}`}
      ${F('ผู้อยู่อาศัย', 'resident_type', { list: [OWNER, TENANT] })}
      ${F('ค่าส่วนกลาง', 'common_fee_status', { list: ['ชำระปกติ', ARREARS] })}
      ${F('ห้องโครงการ', 'developer_owned', { list: ['ใช่', 'ไม่'] })}
      ${!isNew && html`<${Fixed} label="งานด่วนนิติฯ" k="juristic_priority" note="ตามงานติดตามที่เปิดอยู่">${pri ? html`<span class="pill warn">${pri}</span>` : '—'}<//>`}
    </div>
    <h3>เจ้าของร่วม (ต้องมีเสมอ)</h3>
    <div class="grid">
      ${F('คำนำหน้า', 'owner_title', { list: lists.titles })} ${F('ชื่อ', 'owner_first_name')} ${F('นามสกุล', 'owner_last_name', { w: 'w2' })}
      ${F('โทรศัพท์เจ้าของ', 'owner_phone', { mono: true, ph: '081-234-5678' })}
      ${!ro && html`<${MoreBox} show=${has('owner_phone_2')} label="เพิ่มเบอร์ที่ 2" k="owner_phone_2">${F('โทรศัพท์เจ้าของ 2', 'owner_phone_2', { mono: true })}<//>`}
      ${ro && has('owner_phone_2') && F('โทรศัพท์เจ้าของ 2', 'owner_phone_2', { mono: true })}
      ${!ro && html`<${MoreBox} show=${has('owner_company')} label="เจ้าของเป็นนิติบุคคล (บริษัท)" k="owner_company">${F('หรือชื่อนิติบุคคล (บริษัท)', 'owner_company', { w: 'w2' })}<//>`}
      ${ro && has('owner_company') && F('ชื่อนิติบุคคล (บริษัท)', 'owner_company', { w: 'w2' })}
    </div>
    ${rented && html`<h3>ผู้เช่า (ต้องมีเมื่อผู้เช่ามีรถ)</h3>
    <div class="grid">
      ${F('คำนำหน้า', 'tenant_title', { list: lists.titles })} ${F('ชื่อ', 'tenant_first_name')} ${F('นามสกุล', 'tenant_last_name', { w: 'w2' })}
      ${F('โทรศัพท์ผู้เช่า', 'tenant_phone', { mono: true })} ${F('สิ้นสุดสัญญาเช่า', 'lease_end', { ph: '31 ธ.ค. 70', w: 'w2' })}
      ${!ro && html`<${MoreBox} show=${has('tenant_phone_2')} label="เพิ่มเบอร์ผู้เช่าที่ 2" k="tenant_phone_2">${F('โทรศัพท์ผู้เช่า 2', 'tenant_phone_2', { mono: true })}<//>`}
      ${ro && has('tenant_phone_2') && F('โทรศัพท์ผู้เช่า 2', 'tenant_phone_2', { mono: true })}
    </div>`}
    <div class="grid" style="margin-top:8px">${F('หมายเหตุ (ใช้เมื่อไม่มีช่องที่ตรง)', 'notes', { w: 'w4', area: true })}</div>
  </div>`;
}
// ผู้เช่าเดิม (field clean-up step 5): kept by the script when a tenant leaves, newest first, read only.
function PastTenants({ list }) {
  if (!list.length) return null;
  const rows = list.slice().reverse();
  return html`<details class="past-tenants" data-past-tenants>
    <summary>ผู้เช่าเดิม ${rows.length} คน</summary>
    <table><tr><th>ชื่อ</th><th>โทรศัพท์</th><th>สัญญาเช่าถึง</th><th>ย้ายออก</th><th>บันทึกโดย</th></tr>
      ${rows.map(r => html`<tr data-past-tenant=${r.res_id}><td>${[r.title, r.first_name, r.last_name].filter(Boolean).join(' ') || '—'}</td>
        <td class="mono">${[r.phone, r.phone_2].filter(Boolean).join(', ') || '—'}</td><td>${r.lease_end || '—'}</td><td>${r.moved_out_on || '—'}</td>
        <td class="small">${String(r.recorded_by || '').replace(/\s*\(.*\)$/, '')}</td></tr>`)}</table></details>`;
}
function UnitPanel({ unit, data, ro, reload, portal }) {
  const lists = data.lists;
  const [form, setForm] = useForm(unit, pickUnit);
  const s = useSaver(reload), rm = useSaver(reload);
  const tags = data.tags.filter(t => t.room_no === unit.room_no).sort((a, b) => (held(b) - held(a)) || a.serial.localeCompare(b.serial));
  const plates = data.plates.filter(p => p.room_no === unit.room_no);
  const items = data.items.filter(i => i.room_no === unit.room_no).sort((a, b) => (a.item_state === 'ปิด') - (b.item_state === 'ปิด'));
  const serials = tags.map(t => t.serial);
  const vios = (data.vios || []).filter(v => serials.indexOf(v.serial) >= 0).sort((a, b) => yes(a.resolved) - yes(b.resolved));
  const changed = UNIT_KEYS.filter(k => (form[k] ?? '') !== (unit[k] ?? ''));
  useDirty('unit:' + unit.room_no, changed.length > 0);
  const heldNow = tags.filter(held);
  const saveUnit = async () => {
    // ค่าส่วนกลาง changes what guards see for every ป้าย of the unit at once, so it is confirmed first (review A10).
    if (changed.indexOf('common_fee_status') >= 0) {
      const toArrears = form.common_fee_status === ARREARS, list = heldNow.map(t => t.serial).join(', ');
      const a = await ask({ title: toArrears ? 'ตั้ง ' + unitLabel(unit) + ' เป็น "ค้างชำระค่าส่วนกลาง"?' : 'เปลี่ยนค่าส่วนกลางของ ' + unitLabel(unit) + ' เป็น "' + (form.common_fee_status || 'ไม่ระบุ') + '"?',
        ok: toArrears ? 'ระงับสิทธิ์จอด' : 'บันทึก', danger: toArrears,
        body: toArrears ? html`<p data-fee-confirm="arrears">ป้ายทุกใบของห้องนี้${list ? ' (' + list + ')' : ''} จะถูกระงับทันที รปภ. สแกนแล้วจะเห็น "ระงับสิทธิ์จอด"</p><p class="small">ห้องนี้ออกป้ายใหม่ไม่ได้จนกว่าจะตั้งกลับเป็น "ชำระปกติ"</p>`
          : unit.common_fee_status === ARREARS ? html`<p data-fee-confirm="lift">ยกเลิกการระงับ ป้ายของห้องนี้${list ? ' (' + list + ')' : ''} กลับมาใช้ได้ตามปกติ รปภ. จะไม่เห็น "ระงับสิทธิ์จอด" อีก</p>
            ${tags.some(t => t.tag_status === 'หมดอายุ') ? html`<p class="small warn-text">ป้ายที่ตั้งสถานะเป็นหมดอายุไว้ ต้องแก้สถานะป้ายเองด้วย</p>` : ''}`
          : html`<p data-fee-confirm="other">ห้องนี้ไม่ได้ค้างชำระ ป้ายของห้องนี้ใช้ได้ตามปกติ</p>` });
      if (!a.ok) { setForm({ ...form, common_fee_status: unit.common_fee_status || '' }); return; }
    }
    const j = await s.save({ action: 'updateUnit', room_no: unit.room_no, fields: Object.fromEntries(changed.map(k => [k, form[k]])) }, 'บันทึกข้อมูลห้องแล้ว');
    // A new lease end moves the tenant ป้าย expiry with it in the script, since guard phones read only the ป้าย
    // (review A8, field clean-up step 2). The page says which ป้าย moved.
    // A save that takes the tenant off the room keeps the old tenant in ผู้เช่าเดิม (field clean-up step 5).
    const said = ['บันทึกข้อมูลห้องแล้ว'];
    if (j && (j.expiry_moved || []).length) said.push('ปรับวันหมดอายุป้าย ' + j.expiry_moved.join(', ') + ' ตามสัญญาเช่าแล้ว');
    if (j && j.past_tenant) said.push('ชื่อและเบอร์ผู้เช่าคนก่อนเก็บไว้ในผู้เช่าเดิมของห้องนี้');
    if (said.length > 1) s.setMsg({ ok: true, text: said.join(' ') });
  };
  const removeUnit = async () => {
    const a = await ask({ title: 'ลบ ' + unitLabel(unit) + ' ออกจากทะเบียน?', danger: true, ok: 'ลบห้องนี้', reasons: data.remove_reasons, pin: true,
      body: html`<p>ห้องนี้จะหายจากทุกรายการ พร้อมทะเบียนในประวัติ ${plates.length} รายการ และงานติดตาม ${items.length} รายการของห้องนี้</p><p class="small">ไม่ได้ลบจริง กู้คืนได้จากแท็บรายการที่ลบ ใช้เมื่อบันทึกห้องผิดหรือซ้ำเท่านั้น</p>` });
    if (a.ok) await rm.save({ action: 'removeDeskRecord', kind: 'unit', room_no: unit.room_no, reason: a.reason, confirm_pin: a.pin }, 'ลบ ' + unitLabel(unit) + ' แล้ว', true);
  };
  const missingNow = missing(unit, tags);
  return html`<div>
    <div class="card">
      <div class="head"><h2>${unitLabel(unit)}</h2>
        ${unit.common_fee_status === ARREARS && html`<span class="pill bad">ค้างชำระค่าส่วนกลาง · ป้ายถูกระงับ</span>`}
        ${missingNow.length ? html`<span class="pill warn">ยังขาด: ${missingNow.join(', ')}</span>` : ''}</div>
      ${(data.reviews || []).filter(r => r.room === unit.room_no).map(r => html`<div class="msg warn" key=${r.key} data-unit-review=${r.kind}>ข้อมูลขัดกัน ควรตรวจ: ${r.text}</div>`)}
      <${UnitForm} form=${form} setForm=${setForm} lists=${lists} ro=${ro} unit=${unit} />
      <${PastTenants} list=${(data.residents || []).filter(r => r.room_no === unit.room_no)} />
      ${!ro && html`<div class="actions"><button class="primary" disabled=${s.busy || !changed.length} onClick=${saveUnit}>บันทึกข้อมูลห้อง</button>
        ${changed.length ? html`<button disabled=${s.busy} onClick=${() => setForm(pickUnit(unit))}>ยกเลิกการแก้ไข</button>` : ''}
        <span class="small">${changed.length ? 'แก้ไข ' + changed.length + ' ช่อง ยังไม่ได้บันทึก' : 'ยังไม่มีการแก้ไข'} · แก้ไขล่าสุด ${unit.updated_at || '—'} ${unit.updated_by || ''}</span></div>`}
      <${Msg} m=${s.msg} />
    </div>

    <div class="card"><div class="head"><h2>ป้ายและรถของห้องนี้</h2><span class="sp"></span><${ScanHistoryBtn} by="room_no" value=${unit.room_no} title=${'ประวัติการสแกน ' + unitLabel(unit)} label="ประวัติการสแกนของห้องนี้" /></div>
      ${tags.length ? tags.map(t => html`<${TagForm} key=${t.serial} tag=${t} data=${data} ro=${ro} reload=${reload} />`) : html`<p class="small">ยังไม่มีป้าย</p>`}
      ${!ro && html`<${IssueTag} unit=${unit} data=${data} reload=${reload} />`}
    </div>

    <div class="card"><h2>ทะเบียนรถที่มีในประวัติ (ไม่มีป้ายปัจจุบัน)</h2>
      ${plates.length ? html`<table><tr><th>ทะเบียน</th><th>ประเภทรถ</th><th>สถานะ</th><th>ที่มา</th><th>วันที่ถอดออก</th><th></th></tr>
        ${plates.map(p => html`<${PlateRow} key=${p._row} p=${p} data=${data} lists=${lists} ro=${ro} portal=${portal} reasons=${data.remove_reasons} reload=${reload} />`)}</table>` : html`<p class="small">ไม่มี</p>`}
      ${!ro && html`<${AddPlate} unit=${unit} data=${data} lists=${lists} reload=${reload} />`}
    </div>

    <div class="card"><h2>งานติดตามของห้องนี้</h2>
      ${items.length ? items.map(i => html`<${ItemRow} key=${i.item_id} item=${i} ro=${ro} portal=${portal} reasons=${data.remove_reasons} reload=${reload} />`) : html`<p class="small">ไม่มี</p>`}
      ${!ro && html`<${AddItem} room=${unit.room_no} serials=${serials} lists=${lists} reload=${reload} />`}
    </div>

    <div class="card"><h2>ความผิดที่บันทึกไว้ (ป้ายของห้องนี้)</h2>
      ${vios.length ? vios.map(v => html`<${VioRow} key=${v.violation_id} v=${v} ro=${ro} reload=${reload} />`) : html`<p class="small">ไม่มี</p>`}
      ${!ro && serials.length ? html`<${VioForm} data=${data} serials=${serials} reload=${reload} unitOf=${unitMap(data)} />` : ''}
    </div>

    ${portal && html`<${UnitLog} unit=${unit} data=${data} />`}
    ${portal && !ro && html`<div class="unit-remove small" data-unit-remove>ใช้เมื่อบันทึกห้องผิดหรือซ้ำเท่านั้น
      <button class="link-danger" disabled=${rm.busy || heldNow.length > 0} title=${heldNow.length ? 'ห้องนี้ยังมีป้าย ' + heldNow.map(t => t.serial).join(', ') : ''} onClick=${removeUnit}>ลบห้องนี้</button>
      ${heldNow.length ? html`<span>(ลบไม่ได้ ห้องนี้ยังมีป้าย ${heldNow.map(t => t.serial).join(', ')})</span>` : ''}<${Msg} m=${rm.msg} /></div>`}
  </div>`;
}

// New unit. The script refuses a house number that already exists and asks for the owner's name.
function AddUnit({ data, reload, done }) {
  const blank = Object.fromEntries(['room_no', ...UNIT_KEYS].map(k => [k, ''])); blank.common_fee_status = 'ชำระปกติ'; blank.resident_type = OWNER;
  const [form, setForm] = useState(blank);
  const s = useSaver(reload);
  useDirty('unit:new', Object.keys(form).some(k => form[k] !== blank[k]));
  const room = String(form.room_no).trim();
  const taken = data.units.some(u => u.room_no === room);
  const go = async () => {
    const fields = Object.fromEntries(UNIT_KEYS.filter(k => form[k] !== '').map(k => [k, form[k]]));
    const j = await s.save({ action: 'updateUnit', room_no: room, fields }, 'เพิ่ม ' + unitLabel({ room_no: room, address_no: form.address_no }) + ' แล้ว');
    if (j) { dirty.delete('unit:new'); done(room); }
  };
  return html`<div class="card"><h2>เพิ่มห้องใหม่</h2>
    <p class="small">ใช้เมื่อห้องนี้ยังไม่มีในทะเบียน (ทะเบียนมีอยู่แล้ว ${data.units.length} ห้อง) ห้องที่มีอยู่แล้วให้แก้จากรายการทางซ้าย</p>
    <${UnitForm} form=${form} setForm=${setForm} lists=${data.lists} isNew=${true} />
    <div class="actions"><button class="accent" disabled=${s.busy || !/^\d+$/.test(room) || taken || !form.address_no.trim()} onClick=${go}>เพิ่มห้อง</button>
      <button onClick=${async () => { if (await leaveOk()) { dirty.delete('unit:new'); done(''); } }}>ยกเลิก</button>
      ${taken && html`<span class="small" style="color:#B3261E">มีห้อง ${room} อยู่แล้ว</span>`}</div>
    <${Msg} m=${s.msg} />
  </div>`;
}

// The old plate of a ป้าย goes to the Plates history, so ทะเบียนรถในประวัติ keeps it (17 Dec 2026).
async function keepOldPlate(old, s, reload) {
  try { const j = await call({ action: 'savePlate', fields: old }); if (!j.ok) throw new Error(errText(j.error, j)); await reload(); }
  catch (e) { s.setMsg({ ok: false, text: 'บันทึกป้ายแล้ว แต่เก็บทะเบียนเดิม ' + plateText(old) + ' ไว้ในประวัติไม่สำเร็จ (' + e.message + ') เพิ่มเองได้ที่ทะเบียนรถที่มีในประวัติของห้องนี้' }); }
}
// Field clean-up step 1 (18 Dec 2026): previous_serial is shown, never typed (the replace flow fills it), and the
// OR paid-through box is gone (P: OR payment is tracked elsewhere). or_tag_no is the number on the orange ป้าย in use now.
const TAG_KEYS = ['tag_status', 'plate_letters', 'plate_number', 'plate_province', 'plate_temporary', 'make', 'model', 'colour', 'fuel', 'issue_date', 'expiry_date', 'parking_rent_baht', 'parking_rent_start', 'or_tag_no', 'disabled_parking_ok', 'big_bike_ok', 'notes', 'returned_on'];
const pickTag = t => Object.fromEntries(TAG_KEYS.map(k => [k, t[k] || '']));
// Boxes filled on 2% of ป้าย or fewer (review section 3) fold under รายละเอียดเพิ่มเติม (review A5). สี stays out,
// guards use it. Nothing is dropped, the toggle shows them all.
// จังหวัด folds too: the office does not have it (P, 18 Dec 2026), and no check needs it.
// ยี่ห้อ รุ่น จังหวัด stay folded: guards use them only when nothing else tells the vehicle apart (P, 18 Dec 2026).
const TAG_MORE = ['plate_province', 'make', 'model', 'fuel', 'issue_date', 'disabled_parking_ok', 'big_bike_ok', 'notes'];
// Status choices (review A12): no ยังไม่ออก for a ป้าย that has a room (it would hold the room and count as neither
// in use nor free), and no หมดอายุ (guard phones do not read it, dates decide expiry). A row that already has one keeps it.
const statusChoices = (tag, list) => { const cur = (tag.tag_status || '').trim(); return list.filter(x => x === cur || !(x === 'หมดอายุ' || (x === 'ยังไม่ออก' && tag.room_no))); };
function TagForm({ tag, data, ro, reload }) {
  const [form, setForm] = useForm(tag, pickTag);
  const [more, setMore] = useState(false);
  const s = useSaver(reload);
  const ty = type(tag), isOR = ty === 'OR', car = ty[0] === 'C';
  // The return date goes only with ยกเลิก. Leaving ยกเลิก clears it in the script, so it is not sent then.
  const changed = TAG_KEYS.filter(k => (form[k] ?? '') !== (tag[k] || '') && !(k === 'returned_on' && form.tag_status !== RETURNED_STATUS));
  const back = !!String(form.returned_on || '').trim();
  useDirty('tag:' + tag.serial, changed.length > 0);
  // A tenant ป้าย (CR, MR) expires with the lease. The script moves the date when the lease end changes, so the box
  // shows the date only, while the unit has a lease end (field clean-up step 2).
  const lease = tag.room_no && /^(CR|MR)$/.test(ty) ? String((unitMap(data)[tag.room_no] || {}).lease_end || '').trim() : '';
  const orTwin = isOR && String(form.or_tag_no || '').trim() ? data.tags.filter(t => t.serial !== tag.serial && type(t) === 'OR' && held(t) && String(t.or_tag_no || '').trim() === String(form.or_tag_no).trim()) : [];
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${form} set=${setForm} ro=${ro} ...${o} />`;
  const st = suspendedTag(tag) ? html`<span class="pill bad">ระงับสิทธิ์จอด</span>` : '';
  const plateChanged = ['plate_letters', 'plate_number', 'plate_province'].some(k => changed.indexOf(k) >= 0);
  const warn = plateChanged ? plateWarnings(form, data, { room_no: tag.room_no, serial: tag.serial }, unitLabel) : [];
  const save = async () => {
    if (!(await plateOk(warn))) return;
    if (held(tag) && !held(form)) {
      const a = await ask({ title: 'เปลี่ยนป้าย ' + tag.serial + ' เป็น "' + (form.tag_status || 'ไม่มีสถานะ') + '"?', ok: 'เปลี่ยนสถานะ', danger: true,
        body: html`<p>ป้ายนี้จะไม่ใช้งานอีก รปภ. สแกนแล้วจะเห็นว่าป้ายใช้ไม่ได้ และห้อง ${unitLabel({ room_no: tag.room_no, address_no: tag.address_no })} ออกป้ายใหม่ได้</p>` });
      if (!a.ok) return;
    }
    const old = plateChanged && String(tag.plate_number || '').trim() ? { room_no: tag.room_no, plate_letters: tag.plate_letters || '', plate_number: tag.plate_number || '', plate_province: tag.plate_province || '',
      vehicle_class: car ? 'รถยนต์' : 'จักรยานยนต์', plate_state: PLATE_GONE, source: 'ทะเบียนเดิมของป้าย ' + tag.serial, removed_on: today() } : null;
    const j = await s.save({ action: 'updateTag', serial: tag.serial, fields: Object.fromEntries(changed.map(k => [k, form[k]])) }, 'บันทึกป้าย ' + tag.serial + ' แล้ว' + (old ? ' เก็บทะเบียนเดิม ' + plateText(old) + ' ไว้ในประวัติ' : ''));
    if (j && (j.closed || []).length) s.setMsg({ ok: true, text: 'บันทึกป้าย ' + tag.serial + ' แล้ว ปิดงานติดตามตามคืนป้าย ' + j.closed.join(', ') + ' ให้แล้ว' });
    if (j && (j.handed || []).length) s.setMsg({ ok: true, text: 'บันทึกป้าย ' + tag.serial + ' แล้ว ปิดงานติดตามแจ้งมารับป้ายใหม่ ' + j.handed.join(', ') + ' ให้แล้ว' });
    if (j && old) keepOldPlate(old, s, reload);
  };
  return html`<div class=${'tag' + (isOR ? ' or' : '') + (held(tag) ? '' : ' off')}>
    <div class="head"><b class="mono" style="font-size:15px">${tag.serial}</b><span class="small">${TYPE_TH[ty] || ty}</span>
      <span class=${'pill ' + (held(tag) ? 'ok' : 'muted')}>${statusText(tag)}</span>${st}${tag.plate_temporary === 'ใช่' && html`<span class="pill warn">ป้ายแดง</span>`}
      <span class="sp"></span><${LastScan} x=${lastScan(data, tag.serial)} /><${ScanHistoryBtn} by="serial" value=${tag.serial} title=${'ประวัติการสแกนป้าย ' + tag.serial} /></div>
    <div class="grid">
      ${F('สถานะป้าย', 'tag_status', { list: statusChoices(tag, data.lists.tag_status) })} ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })}
      ${F('ป้ายแดง (ชั่วคราว)', 'plate_temporary', { list: ['ใช่', 'ไม่'] })} ${F('สี', 'colour')}
      ${lease && sameDay(tag.expiry_date, lease) ? html`<${Fixed} label="วันหมดอายุป้าย" k="expiry_date" w="w2" note="ตามวันสิ้นสุดสัญญาเช่าของห้อง">${tag.expiry_date}<//>` : F('วันหมดอายุป้าย', 'expiry_date', { w: 'w2' })}
      ${isOR && html`${F('เลขบนป้ายส้ม (2 หลัก)', 'or_tag_no', { mono: true, ph: '07' })}
        ${rentOff(tag) || rentOff(form) ? F('ค่าเช่าจอด/เดือน (บาท)', 'parking_rent_baht', { mono: true }) : html`<${Fixed} label="ค่าเช่าจอด/เดือน" k="parking_rent_baht">${OR_RENT.toLocaleString()} บาท<//>`}
        ${F('วันเริ่มสัญญาเช่าจอด', 'parking_rent_start')}`}
    </div>
    ${orTwin.length ? html`<div class="small warn-text" data-or-twin>เลขบนป้ายส้ม ${form.or_tag_no} ซ้ำกับ ${orTwin.map(t => t.serial + ' ' + unitLabel(unitMap(data)[t.room_no], t.room_no)).join(', ')}</div>` : ''}
    ${form.tag_status === RETURNED_STATUS ? html`<div class="grid" data-tag-return>
      <label class="f"><span>ได้ป้ายคืนหรือยัง</span><span><input type="checkbox" data-tag-returned checked=${back} disabled=${ro}
        onChange=${e => setForm({ ...form, returned_on: e.target.checked ? (tag.returned_on || today()) : '' })} /> ได้ป้ายคืนมาที่สำนักงานแล้ว</span></label>
      ${back ? F('วันที่คืนป้าย', 'returned_on', { w: 'w2' }) : ''}
      ${back && tag.returned_by ? html`<${Fixed} label="รับคืนโดย" k="returned_by">${tag.returned_by}<//>` : ''}
    </div>` : ''}
    ${(tag.tag_status || '').trim() === 'คืนแล้ว' ? html`<div class="small warn-text" data-status-returned-old>สถานะ "คืนแล้ว" เลือกใหม่ไม่ได้แล้ว ให้เปลี่ยนเป็นยกเลิก แล้วติ๊ก "ได้ป้ายคืนมาที่สำนักงานแล้ว" พร้อมวันที่คืน</div>` : ''}
    ${(tag.tag_status || '').trim() === 'หมดอายุ' ? html`<div class="small warn-text" data-status-old>สถานะ "หมดอายุ" เลือกใหม่ไม่ได้แล้ว โทรศัพท์ รปภ. ไม่อ่านสถานะนี้ ใช้วันหมดอายุป้ายแทน แล้วเปลี่ยนสถานะให้ตรงกับป้ายจริง</div>` : ''}
    <button type="button" class="more-toggle" data-tag-more aria-expanded=${more ? 'true' : 'false'} onClick=${() => setMore(!more)}>${more ? '▾' : '▸'} รายละเอียดเพิ่มเติม
      ${(() => { const n = TAG_MORE.filter(k => String(form[k] || '').trim()).length; return n ? html` <span class="small">(มีข้อมูล ${n} ช่อง)</span>` : ''; })()}</button>
    ${more && html`<div class="grid" data-tag-more-box>
      ${F('จังหวัด', 'plate_province')} ${F('ยี่ห้อ', 'make')} ${F('รุ่น', 'model')} ${F('ระบบขับเคลื่อน', 'fuel', { list: ['น้ำมัน', 'ไฮบริด', 'ไฟฟ้า'] })} ${F('วันที่ออกป้าย', 'issue_date')}
      ${tag.previous_serial ? html`<${Fixed} label="แทนป้ายเดิม" k="previous_serial"><span class="mono">${tag.previous_serial}</span><//>` : ''}
      ${car ? F('อนุญาตช่องผู้พิการ', 'disabled_parking_ok', { list: ['ใช่', 'ไม่'] }) : F('อนุญาตช่องบิ๊กไบค์', 'big_bike_ok', { list: ['ใช่', 'ไม่'] })}
      ${F('หมายเหตุ', 'notes', { w: 'w4' })}
    </div>`}
    ${isOR && form.parking_rent_baht && rentOff(form) ? html`<div class="small warn-text" data-rent-off>ค่าเช่าจอดป้ายส้มคือ ${OR_RENT.toLocaleString()} บาท/เดือน ป้ายนี้ลงไว้ ${form.parking_rent_baht} บาท</div>` : ''}
    <${PL.PhotoSlots} tag=${tag} ro=${ro} unitOf=${unitMap(data)} reload=${reload} />
    ${!ro && html`<${PlateWarn} w=${warn} />`}
    ${!ro && html`<div class="actions"><button class="primary" disabled=${s.busy || !changed.length} onClick=${save}>บันทึกป้าย</button>
      ${changed.length ? html`<button disabled=${s.busy} onClick=${() => setForm(pickTag(tag))}>ยกเลิกการแก้ไข</button>` : ''}
      <span class="small">แก้ไขล่าสุด ${tag.updated_at || '—'} ${tag.updated_by || ''}</span><span class="sp"></span>
      <${MoveTag} tag=${tag} data=${data} save=${s.save} busy=${s.busy} /></div>`}
    <${Msg} m=${s.msg} />
  </div>`;
}
// Every scan of one ป้าย, room or plate in a box (P, 19 Dec 2026: "on the unit info, tag info, license plate info
// page, add option to view history of all scans"). by is serial, room_no or plate. Needs test script v20 (scanHistory).
const SCAN_SOURCE = { 'สแกน QR': 'QR', 'พิมพ์เลขป้าย': 'พิมพ์' };
async function showScans(by, value, title) {
  const j = await call({ action: 'scanHistory', [by]: value });
  const rows = (j && j.scans) || [];
  const plateCell = r => r.plate_result ? html`<span class=${'pill ' + (r.plate_result === 'ตรง' ? 'ok' : r.plate_result === 'ไม่ตรง' ? 'bad' : 'muted')}>${PLATE_SAID[r.plate_result] || r.plate_result}</span>${r.plate_result === 'ไม่ตรง' && r.seen_plate ? html`<div class="small">เห็น ${r.seen_plate}<${PlatePills} plate=${r.seen_plate} /></div>` : r.skip_reason ? html`<div class="small">${r.skip_reason}</div>` : ''}` : '—';
  const body = !j || !j.ok ? html`<div class="msg bad">${errText(j && j.error)}</div>`
    : !rows.length ? html`<p class="small" data-scan-history data-scan-history-none>ยังไม่เคยสแกน</p>`
    : html`<div data-scan-history><p class="small">ทั้งหมด ${rows.length} ครั้ง ใหม่สุดอยู่บน</p><div class="list scan-history"><table>
      <tr><th>วันเวลา</th>${by !== 'serial' ? html`<th>ป้าย</th>` : ''}${by === 'plate' ? html`<th>ห้อง</th>` : ''}<th>ผล</th><th>ทะเบียน</th><th>ความผิด</th><th>ผู้สแกน</th></tr>
      ${rows.map(r => html`<tr key=${r.scan_id} data-scan-history-row=${r.scan_id}><td class="nowrap">${scanWhen(r)}<div class="small">${SCAN_SOURCE[r.source] || r.source || ''}</div></td>
        ${by !== 'serial' ? html`<td class="mono">${r.serial}</td>` : ''}${by === 'plate' ? html`<td class="nowrap">${r.room_no ? 'ห้อง ' + r.room_no : '—'}</td>` : ''}
        <td><span class=${'pill ' + (r.result === 'ผ่าน' ? 'ok' : 'bad')}>${r.result || '—'}</span></td><td>${plateCell(r)}</td>
        <td>${+r.offenses ? html`<span class="pill bad">${r.offenses}</span> <span class="small">${r.violation_types}</span>` : '—'}</td><td class="small">${r.scanned_by || ''}</td></tr>`)}</table></div></div>`;
  await ask({ title, body, ok: 'ปิด', info: true, wide: true });
}
const ScanHistoryBtn = ({ by, value, title, label }) => html`<button type="button" class="link-btn" data-scan-history-btn=${by + ':' + value}
  onClick=${e => { e.stopPropagation(); showScans(by, value, title); }}>${label || 'ประวัติการสแกน'}</button>`;
function LastScan({ x }) {
  return x ? html`<span class="small" data-last-scan>สแกนล่าสุด <b>${scanWhen(x)}</b> <span class=${'pill ' + scanTone(x)}>${scanResult(x) || '—'}</span>${x.by ? ' · ' + x.by : ''}</span>` : html`<span class="small" data-last-scan>ยังไม่เคยสแกน</span>`;
}
// Moves a ป้าย to another unit (a tag recorded on the wrong unit). The script checks the rules for the new unit.
function MoveTag({ tag, data, save, busy }) {
  const [to, setTo] = useState('');
  const units = useMemo(() => data.units.filter(u => u.room_no !== tag.room_no).sort((a, b) => houseNo(a.address_no) - houseNo(b.address_no) || roomSort(a, b)), [data]);
  const go = async () => {
    const u = units.find(x => x.room_no === to); if (!u) return;
    const a = await ask({ title: 'ย้ายป้าย ' + tag.serial + ' ไป ' + unitLabel(u) + '?', ok: 'ย้ายป้าย',
      body: html`<p>จาก ${unitLabel({ room_no: tag.room_no, address_no: tag.address_no })} ไป ${unitLabel(u)} ทะเบียนรถและข้อมูลรถบนป้ายย้ายไปด้วย</p><p class="small">ระบบตรวจกติกาของห้องใหม่ก่อนบันทึก (ค้างส่วนกลาง ฝ่ายเจ้าของหรือผู้เช่า รถ 1 คันต่อห้อง)</p>` });
    if (a.ok && await save({ action: 'updateTag', serial: tag.serial, fields: { room_no: u.room_no, address_no: u.address_no } }, 'ย้ายป้าย ' + tag.serial + ' ไป ' + unitLabel(u) + ' แล้ว')) setTo('');
  };
  return html`<span class="move"><select value=${to} onChange=${e => setTo(e.target.value)} disabled=${busy}><option value="">ย้ายไปห้อง…</option>${units.map(u => html`<option value=${u.room_no}>${unitLabel(u)}</option>`)}</select>
    <button disabled=${busy || !to} onClick=${go}>ย้าย</button></span>`;
}

// Assigns a blank serial (status ยังไม่ออก, no unit) to this unit. The script checks the rules.
function IssueTag({ unit, data, reload }) {
  const side = unit.resident_type === TENANT ? ['CR', 'MR'] : ['CO', 'MO', 'OR'];
  const free = data.tags.filter(t => !t.room_no && !held(t) && side.indexOf(type(t)) >= 0).sort((a, b) => a.serial.localeCompare(b.serial));
  const blank = { serial: '', tag_status: 'รอรับ', plate_letters: '', plate_number: '', plate_province: '', plate_temporary: '', parking_rent_baht: String(OR_RENT), parking_rent_start: today(), make: '', model: '', colour: '' };
  const [f, setF] = useState(blank), [picks, setPicks] = useState({});
  const s = useSaver(reload);
  useDirty('issue:' + unit.room_no, !!(f.serial || f.plate_letters || f.plate_number || Object.values(picks).some(Boolean)));
  const isOR = f.serial.startsWith('OR');
  const warn = plateWarnings(f, data, { room_no: unit.room_no, serial: f.serial }, unitLabel);
  // A plate is needed to issue, unless the car still has a red plate (review A6).
  const red = f.plate_temporary === 'ใช่', plateIn = !!(String(f.plate_letters).trim() && String(f.plate_number).trim());
  // Tenant ป้าย (CR, MR) end with the lease, since guard phones read only the ป้าย date (review A8).
  const tenant = /^(CR|MR)/.test(f.serial), lease = phoneDate(unit.lease_end);
  const expiry = !f.serial ? '' : tenant ? (lease ? thaiShort(lease) : '') : f.serial[1] === 'O' && !isOR ? '31 ธ.ค. ' + String(+(CONFIG.tagYear || 2570)).slice(2) : '';
  const go = async () => {
    if (!plateIn && !red) return;
    if (!(await plateOk(warn))) return;
    const fields = { room_no: unit.room_no, address_no: unit.address_no, tag_status: f.tag_status, plate_letters: f.plate_letters, plate_number: f.plate_number, plate_province: f.plate_province, make: f.make, model: f.model, colour: f.colour, issue_date: today(), vehicle_no: isOR ? '2' : '1' };
    if (red) fields.plate_temporary = 'ใช่';
    if (isOR) Object.assign(fields, { parking_rent_baht: f.parking_rent_baht, parking_rent_start: f.parking_rent_start });
    if (expiry) fields.expiry_date = expiry;
    const j = await s.save({ action: 'updateTag', serial: f.serial, fields }, 'ออกป้าย ' + f.serial + ' ให้ ' + unitLabel(unit) + ' แล้ว');
    if (j && Object.values(picks).some(Boolean)) { await PL.attachPicks(f.serial, picks); await reload(); }
    if (j) { setF(blank); setPicks({}); }
  };
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  return html`<details style="margin-top:6px"><summary style="cursor:pointer;font-weight:700">+ ออกป้ายใหม่ให้ห้องนี้ (${unit.resident_type || 'ยังไม่ระบุผู้อยู่อาศัย'})</summary>
    <div class="grid" style="margin-top:8px">
      <label class="f">เลขป้ายที่ยังไม่ออก<select value=${f.serial} onChange=${e => setF({ ...f, serial: e.target.value })}><option value="">— เลือก —</option>${free.map(t => html`<option value=${t.serial}>${t.serial} · ${TYPE_TH[type(t)] || ''}</option>`)}</select></label>
      ${F('สถานะ', 'tag_status', { list: ['รอรับ', 'ใช้งาน'] })} ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })}
      ${F('จังหวัด', 'plate_province', { w: 'w2' })} <label class="f"><span>ป้ายแดง (ยังไม่มีทะเบียน)</span><span><input type="checkbox" data-issue-red checked=${red} onChange=${e => setF({ ...f, plate_temporary: e.target.checked ? 'ใช่' : '' })} /> รถยังใช้ป้ายแดง</span></label>
      ${F('ยี่ห้อ', 'make')} ${F('รุ่น', 'model')} ${F('สี', 'colour', { w: 'w2' })}
      ${isOR && html`${F('ค่าเช่าจอด/เดือน (บาท)', 'parking_rent_baht', { mono: true })} ${F('วันเริ่มสัญญาเช่าจอด', 'parking_rent_start')}`}
    </div>
    ${f.serial && html`<p class="small" data-issue-expiry>วันหมดอายุป้าย: ${expiry ? expiry + (tenant ? ' (ตามวันสิ้นสุดสัญญาเช่าของห้อง)' : ' (สิ้นปีป้าย)') : tenant ? 'ยังไม่มี ห้องนี้ยังไม่มีวันสิ้นสุดสัญญาเช่าที่อ่านได้ ใส่ในข้อมูลห้องก่อน' : 'ไม่กำหนด'}</p>`}
    <${PL.PickSlots} picks=${picks} setPicks=${setPicks} hint=${{ plate_number: f.plate_number, room_no: unit.room_no }} unitOf=${unitMap(data)} />
    <${PlateWarn} w=${warn} />
    <div class="actions"><button class="accent" disabled=${s.busy || !f.serial || (!plateIn && !red)} onClick=${go}>ออกป้าย</button>
      <span class="small">${free.length ? '' : 'ไม่มีเลขป้ายว่างของประเภทนี้ เพิ่มเลขป้ายว่างได้ในแท็บป้ายทั้งหมด'}</span>
      ${f.serial && !plateIn && !red ? html`<span class="small warn-text" data-issue-need-plate>ใส่หมวดอักษรและเลขทะเบียนก่อนออกป้าย ถ้ารถยังใช้ป้ายแดง ให้ติ๊ก "รถยังใช้ป้ายแดง"</span>` : ''}</div>
    <${Msg} m=${s.msg} />
  </details>`;
}
function today() { const d = new Date(); return d.getDate() + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2); }

const PLATE_KEYS = ['plate_letters', 'plate_number', 'plate_province', 'vehicle_class', 'plate_state', 'removed_on'];
const pickPlate = p => Object.fromEntries(PLATE_KEYS.map(k => [k, p[k] || '']));
function PlateRow({ p, data, lists, ro, portal, reasons, reload }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useForm(p, pickPlate);
  const s = useSaver(reload);
  const changed = PLATE_KEYS.filter(k => f[k] !== (p[k] || ''));
  useDirty('plate:' + p._row, edit && changed.length > 0);
  const F = (k, o = {}) => html`<${Field} label="" k=${k} form=${f} set=${setF} ...${o} />`;
  const warn = edit && changed.length && !isGone(f.plate_state) ? plateWarnings(f, data, { room_no: p.room_no, row: p._row }, unitLabel) : [];
  const remove = async () => {
    const a = await ask({ title: 'ลบทะเบียน ' + (plateText(p) || '') + ' ออกจากประวัติ?', danger: true, ok: 'ลบ', reasons, pin: true,
      body: html`<p class="small">ใช้เมื่อบันทึกผิดหรือซ้ำ รถที่ไม่ใช้แล้วให้เปลี่ยนสถานะเป็น "เลิกใช้แล้ว" แทน กู้คืนได้จากแท็บรายการที่ลบ</p>` });
    if (a.ok) await s.save({ action: 'removeDeskRecord', kind: 'plate', row: p._row, room_no: p.room_no, reason: a.reason, confirm_pin: a.pin }, 'ลบทะเบียน ' + plateText(p) + ' แล้ว', true);
  };
  if (edit) return html`<tr class="editing"><td><div style="display:flex;gap:4px">${F('plate_letters', { mono: true })}${F('plate_number', { mono: true })}</div>${F('plate_province')}</td>
    <td>${F('vehicle_class', { list: ['รถยนต์', 'จักรยานยนต์'] })}</td><td>${F('plate_state', { list: lists.plate_states })}</td><td class="small">${p.source}</td><td>${F('removed_on')}</td>
    <td><button class="primary" disabled=${s.busy || !changed.length || !f.plate_number} onClick=${async () => { if (await plateOk(warn) && await s.save({ action: 'savePlate', row: p._row, fields: { room_no: p.room_no, ...f } }, 'บันทึกทะเบียนแล้ว')) setEdit(false); }}>บันทึก</button>
      <button onClick=${() => { setF(pickPlate(p)); setEdit(false); }}>ยกเลิก</button><${PlateWarn} w=${warn} /><${Msg} m=${s.msg} /></td></tr>`;
  return html`<tr><td class="mono">${plateText(p) || '—'}</td><td>${p.vehicle_class || '—'}</td><td><span class=${'pill ' + (isOldSticker(p.plate_state) ? 'warn' : 'muted')}>${p.plate_state}</span></td><td class="small">${p.source}</td><td>${p.removed_on}</td>
    <td class="nowrap">${!ro && html`<button onClick=${() => setEdit(true)}>แก้ไข</button>`} ${!ro && portal && html`<button class="link-danger" disabled=${s.busy} onClick=${remove}>ลบ</button>`}<${Msg} m=${s.msg && !s.msg.ok ? s.msg : null} /></td></tr>`;
}
function AddPlate({ unit, data, lists, reload }) {
  const blank = { room_no: unit.room_no, plate_letters: '', plate_number: '', plate_province: '', vehicle_class: '', plate_state: PLATE_EXTRA, source: 'สำนักงานนิติฯ', removed_on: '' };
  const [f, setF] = useState(blank);
  const s = useSaver(reload);
  useDirty('addplate:' + unit.room_no, !!(f.plate_letters || f.plate_number));
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  const warn = !isGone(f.plate_state) ? plateWarnings(f, data, { room_no: unit.room_no }, unitLabel) : [];
  return html`<details style="margin-top:6px"><summary style="cursor:pointer">+ เพิ่มทะเบียนในประวัติ</summary>
    <div class="grid" style="margin-top:8px">${F('หมวดอักษร', 'plate_letters', { mono: true })} ${F('เลขทะเบียน', 'plate_number', { mono: true })} ${F('จังหวัด', 'plate_province')}
      ${F('ประเภทรถ', 'vehicle_class', { list: ['รถยนต์', 'จักรยานยนต์'] })} ${F('สถานะ', 'plate_state', { list: lists.plate_states })} ${F('วันที่ถอดออก', 'removed_on')}</div>
    <${PlateWarn} w=${warn} />
    <div class="actions"><button disabled=${s.busy || !f.plate_number} onClick=${async () => { if (await plateOk(warn) && await s.save({ action: 'savePlate', fields: f }, 'เพิ่มทะเบียนแล้ว')) setF(blank); }}>เพิ่ม</button></div><${Msg} m=${s.msg} /></details>`;
}
// Photos on a follow-up item (P, 17 Dec 2026: "งานติดตามควรแนบรูปได้", test script v12). The item keeps photo library
// ids, so a photo uploaded here also lands in คลังรูป (kind อื่น ๆ, with the item's room). Up to ITEM_MAX_PHOTOS.
const ITEM_MAX_PHOTOS = 6;
const itemPhotoIds = i => String(i.photo_ids || '').split(/[\s,]+/).filter(Boolean);
const shrinkSrc = (src, px) => new Promise(res => {
  const im = new Image(); im.onerror = () => res('');
  im.onload = () => { const k = Math.min(1, px / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * k) || 1; c.height = Math.round(im.height * k) || 1;
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.7)); };
  im.src = src;
});
function BigLib({ id, close }) {
  const [src, setSrc] = useState(null);
  useEffect(() => { PL.libFull(id).then(setSrc); }, [id]);
  return html`<div class="modal-bg" style="z-index:57" onClick=${e => e.target === e.currentTarget && close()}><div class="modal wide" role="dialog" aria-modal="true" data-item-photo-big>
    <h2>รูป <span class="mono">${id}</span></h2>
    ${src === null ? html`<p class="small">กำลังโหลดรูป…</p>` : src ? html`<img src=${src} alt=${id} style="max-width:100%;max-height:70vh;display:block;margin:auto" />` : html`<p class="small">เปิดรูปนี้ไม่ได้</p>`}
    <div class="actions" style="justify-content:flex-end"><button onClick=${close}>ปิด</button></div></div></div>`;
}
function ItemPhotos({ item, ro, reload, unitOf }) {
  const ids = itemPhotoIds(item);
  const s = useSaver(reload);
  const [picking, setPicking] = useState(false), [big, setBig] = useState(''), [busy, setBusy] = useState(false);
  const room = ITEM_MAX_PHOTOS - ids.length;
  const saveIds = async (next, text) => { const j = await s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, photo_ids: next.join(', ') } }, text); PL.loadLib(true); return j; };
  const upload = async list => {
    const files = [...list].filter(x => /^image\//.test(x.type));
    if (!files.length) return;
    if (files.length > room) { s.setMsg({ ok: false, text: 'แนบรูปได้อีก ' + room + ' รูป (ไม่เกิน ' + ITEM_MAX_PHOTOS + ' รูปต่องาน)' }); return; }
    setBusy(true); s.setMsg(null);
    try {
      const photos = [];
      for (const x of files) {
        const src = await shrinkFile(x).catch(() => ''); if (!src) throw new Error('เปิดรูป ' + x.name + ' ไม่ได้');
        const small = await shrinkSrc(src, 320);
        photos.push({ b64: src.split(',').pop(), thumb_b64: small ? small.split(',').pop() : '', kind: 'อื่น ๆ' });
      }
      const j = await call({ action: 'addLibPhotos', photos, room_no: item.room_no, serial_seen: item.serial || '' });
      if (!j.ok) throw new Error(errText(j.error, j));
      await saveIds(ids.concat(j.photo_ids), 'แนบรูป ' + j.photo_ids.length + ' รูปแล้ว (เก็บในคลังรูปด้วย)');
    } catch (e) { s.setMsg({ ok: false, text: errText(e.message) || 'แนบรูปไม่สำเร็จ' }); }
    finally { setBusy(false); }
  };
  const pick = async sel => { setPicking(false); const next = ids.filter(x => sel.some(p => p.photo_id === x)).concat(sel.map(p => p.photo_id).filter(x => ids.indexOf(x) < 0)); await saveIds(next, 'บันทึกรูปแล้ว'); };
  const drop = async id => { const a = await ask({ title: 'เอารูป ' + id + ' ออกจากงาน ' + item.item_id + '?', ok: 'เอาออก', body: html`<p class="small">รูปยังอยู่ในคลังรูป</p>` }); if (a.ok) await saveIds(ids.filter(x => x !== id), 'เอารูปออกแล้ว'); };
  if (ro && !ids.length) return null;
  return html`<div style="margin-top:6px" data-item-photos>
    <div class="small"><b>รูป</b> ${ids.length ? ids.length + ' รูป' : 'ยังไม่มีรูป'}${!ro ? ' · แนบได้ไม่เกิน ' + ITEM_MAX_PHOTOS + ' รูป' : ''}</div>
    ${ids.length ? html`<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:4px">${ids.map(id => html`<div key=${id} style="width:128px" data-item-photo=${id}>
      <${PL.Thumb} id=${id} onClick=${() => setBig(id)} /><div class="small mono">${id}</div>
      ${!ro && html`<button style="padding:2px 8px" disabled=${s.busy || busy} onClick=${() => drop(id)}>เอาออก</button>`}</div>`)}</div>` : ''}
    ${!ro && room > 0 && html`<div class="actions" style="margin-top:6px">
      <label class="file-btn"><input type="file" accept="image/*" multiple hidden disabled=${s.busy || busy} onChange=${e => { upload(e.target.files); e.target.value = ''; }} data-item-upload />${busy ? 'กำลังส่งรูป…' : 'อัปโหลดรูปจากเครื่อง'}</label>
      <button disabled=${s.busy || busy} onClick=${() => setPicking(true)} data-item-lib>เลือกจากคลังรูป</button></div>`}
    <${Msg} m=${s.msg} />
    ${picking && html`<${PL.PickMany} hint=${{ room_no: item.room_no, serial: item.serial }} unitOf=${unitOf} max=${ITEM_MAX_PHOTOS} chosen=${ids.map(photo_id => ({ photo_id }))} onDone=${pick} close=${() => setPicking(false)} />`}
    ${big && html`<${BigLib} id=${big} close=${() => setBig('')} />`}
  </div>`;
}
function ItemRow({ item, ro, portal, reasons, reload, unit }) {
  const [ans, setAns] = useState(item.answer || '');
  useEffect(() => setAns(item.answer || ''), [item.answer]);
  const s = useSaver(reload);
  useDirty('item:' + item.item_id, ans !== (item.answer || ''));
  const open = item.item_state !== 'ปิด';
  const remove = async () => {
    const a = await ask({ title: 'ลบงานติดตาม ' + item.item_id + '?', danger: true, ok: 'ลบ', reasons, pin: true,
      body: html`<p>${item.issue_type}: ${item.question}</p><p class="small">ใช้เมื่อบันทึกผิดหรือซ้ำ เรื่องที่ทำเสร็จแล้วให้กดปิดเรื่องแทน กู้คืนได้จากแท็บรายการที่ลบ</p>` });
    if (a.ok) await s.save({ action: 'removeDeskRecord', kind: 'item', item_id: item.item_id, reason: a.reason, confirm_pin: a.pin }, 'ลบงานติดตาม ' + item.item_id + ' แล้ว', true);
  };
  return html`<div class="tag" style=${open ? '' : 'opacity:.75'}>
    <div class="head"><span class=${'pill ' + (open ? 'warn' : 'muted')}>${open ? 'เปิด' : 'ปิด'}</span><b>${item.issue_type}</b>${issueGroup(item) !== item.issue_type ? html`<span class="small" data-item-group>(${issueGroup(item)})</span>` : ''}<span class="small mono">${item.item_id} ${item.serial}</span>${unit && html`<span class="small">${unitLabel(unit)}</span>`}<span class="small" style="margin-left:auto">เปิด ${item.opened_on}${item.closed_on ? ' · ปิด ' + item.closed_on + ' ' + item.closed_by : ''}</span></div>
    <div style="margin:4px 0">${item.question}</div>
    ${item.requested_action && html`<div class="small">ขอให้ดำเนินการ: ${item.requested_action}</div>`}
    <label class="f" style="margin-top:6px">ผลการตรวจสอบ / คำตอบ<textarea rows="2" value=${ans} disabled=${ro} onChange=${e => setAns(e.target.value)}></textarea></label>
    <${ItemPhotos} item=${item} ro=${ro} reload=${reload} unitOf=${unit ? { [unit.room_no]: unit } : {}} />
    ${!ro && html`<div class="actions">
      <button disabled=${s.busy || ans === (item.answer || '')} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, answer: ans } }, 'บันทึกคำตอบแล้ว')}>บันทึกคำตอบ</button>
      ${open ? html`<button class="primary" disabled=${s.busy || !ans.trim()} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, answer: ans, item_state: 'ปิด' } }, 'ปิดเรื่องแล้ว')}>ปิดเรื่อง</button>`
        : html`<button disabled=${s.busy} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, item_state: 'เปิด' } }, 'เปิดเรื่องอีกครั้งแล้ว')}>เปิดอีกครั้ง</button>`}
      ${open && !ans.trim() && html`<span class="small">ต้องมีคำตอบก่อนปิดเรื่อง</span>`}
      <span class="sp"></span>${portal && html`<button class="link-danger" disabled=${s.busy} onClick=${remove}>ลบ</button>`}</div>`}
    <${Msg} m=${s.msg} />
  </div>`;
}
// Adds a follow-up. In a unit the unit is known. On the งานติดตาม tab (data given) the office picks the unit first
// (review A1, P, 18 Dec 2026), searching by house number, room or owner.
function AddItem({ room, serials, lists, reload, data, unitOf }) {
  const pick = !!data;
  const blank = { room_no: room || '', serial: '', issue_type: '', question: '', requested_action: '' };
  const [f, setF] = useState(blank), [q, setQ] = useState('');
  const s = useSaver(reload);
  useDirty('additem:' + (room || 'tab'), !!(f.question || f.requested_action));
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  const units = useMemo(() => pick ? data.units.slice().sort((a, b) => houseNo(a.address_no) - houseNo(b.address_no) || roomSort(a, b)) : [], [data]);
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const shown = pick ? units.filter(u => u.room_no === f.room_no || !ql || [u.address_no, u.room_no, 'ห้อง' + u.room_no, ownerName(u), tenantName(u)].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)) : [];
  const sers = pick ? data.tags.filter(t => t.room_no && t.room_no === f.room_no).map(t => t.serial).sort() : serials;
  const search = v => { setQ(v); const k = v.trim().toLowerCase().replace(/\s+/g, ''); const hit = k && units.filter(u => [u.address_no, u.room_no, 'ห้อง' + u.room_no].some(x => String(x).toLowerCase() === k)); if (hit && hit.length === 1) setF({ ...f, room_no: hit[0].room_no, serial: '' }); };
  const unit = pick ? unitOf[f.room_no] : null;
  const add = async () => {
    const j = await s.save({ action: 'saveOpenItem', fields: f }, 'เพิ่มงานติดตาม' + (pick ? ' ให้ ' + unitLabel(unit, f.room_no) : '') + ' แล้ว');
    if (j) { setF(blank); setQ(''); }
  };
  return html`<details style="margin-top:6px" data-add-item=${pick ? 'tab' : 'unit'}><summary style="cursor:pointer;font-weight:${pick ? 700 : 400}">+ เพิ่มงานติดตาม${pick ? ' (เลือกห้อง)' : ''}</summary>
    ${pick && html`<div class="grid" style="margin-top:8px">
      <label class="f w2">ค้นหาห้อง<input placeholder="บ้านเลขที่ ห้อง หรือชื่อ เช่น 3/34 หรือ 303" value=${q} onInput=${e => search(e.target.value)} onChange=${e => search(e.target.value)} data-add-item-q /></label>
      <label class="f w2">ห้อง (${shown.length} ห้อง)<select value=${f.room_no} onChange=${e => setF({ ...f, room_no: e.target.value, serial: '' })} data-add-item-unit><option value="">— เลือกห้อง —</option>
        ${shown.map(u => html`<option value=${u.room_no}>${unitLabel(u)}${ownerName(u) ? ' · ' + ownerName(u) : ''}</option>`)}</select></label></div>`}
    <div class="grid" style="margin-top:8px">${F('เรื่อง', 'issue_type', { list: lists.priorities, w: 'w2' })} ${F('เลขป้าย (ถ้ามี)', 'serial', { list: sers, mono: true })}
      ${F('ประเด็น', 'question', { w: 'w4', area: true })} ${F('สิ่งที่ต้องทำ', 'requested_action', { w: 'w4' })}</div>
    <div class="actions"><button class=${pick ? 'primary' : ''} disabled=${s.busy || !f.room_no || !f.issue_type || !f.question.trim()} onClick=${add} data-add-item-save>เพิ่ม</button>
      ${pick && !f.room_no ? html`<span class="small">เลือกห้องก่อน</span>` : ''}</div><${Msg} m=${s.msg} /></details>`;
}
// One violation: close it with a note, or open it again. New ones come from a phone, or from VioForm below.
function VioRow({ v, ro, reload, unit }) {
  const [note, setNote] = useState('');
  const s = useSaver(reload);
  useDirty('vio:' + v.violation_id, !!note);
  const closed = yes(v.resolved);
  const set = (fields, okText) => s.save({ action: 'updateViolation', violation_id: v.violation_id, serial: v.serial, fields }, okText).then(j => { if (j) setNote(''); });
  return html`<div class="tag" style=${closed ? 'opacity:.75' : ''}>
    <div class="head"><span class=${'pill ' + (closed ? 'muted' : 'bad')}>${closed ? 'ปิดเรื่องแล้ว' : 'ยังไม่ปิด'}</span><b>${v.type}</b><span class="small mono">${v.violation_id} · ${v.serial || 'ไม่มีป้าย'}</span>${unit && html`<span class="small">${unitLabel(unit)}</span>`}
      <span class="small" style="margin-left:auto">${v.datetime} · ${v.reported_by} · รูป ${v.photo_count}</span></div>
    ${v.notes && html`<div style="margin:4px 0" data-vio-notes>${withPlatePills(v.notes)}</div>`}
    ${closed && html`<div class="small">ปิดเรื่อง: ${v.close_note || '—'} ${v.closed_by ? '· ' + v.closed_by : ''} ${v.closed_at || ''}</div>`}
    ${!ro && html`<div class="actions">${closed ? html`<button disabled=${s.busy} onClick=${() => set({ resolved: 'ไม่' }, 'เปิดเรื่องอีกครั้งแล้ว')}>เปิดอีกครั้ง</button>`
      : html`<input placeholder="บันทึกการปิดเรื่อง (ต้องมี)" value=${note} onChange=${e => setNote(e.target.value)} style="max-width:360px" />
        <button class="primary" disabled=${s.busy || !note.trim()} onClick=${() => set({ resolved: 'ใช่', close_note: note.trim() }, 'ปิดเรื่องแล้ว')}>ปิดเรื่อง</button>`}</div>`}
    <${Msg} m=${s.msg} />
  </div>`;
}

// A violation the office records itself (P, 17 Dec 2026: "the ability to add violations and add details and photos
// from upload or from the photo library"). Same fields and rules as a report from the phone: a type from the list,
// the plate seen, details only for "อื่น ๆ" or when needed, at least 1 photo (2 preferred, 6 at most). Photos come from
// this computer or from the คลังรูป. The script stores each one again with the violation (as for a phone report), so a
// library photo stays in the library too. Like the phone, the plate on file and the plate seen go first in the details.
// No script change: addViolation already takes the office, with the PIN checked again.
// Keep in step with LISTS.violation_type in app/logic.js and OFFENSES in app/offense.js (the phone's list).
const VIO_TYPES = ['จอดในที่คนพิการเกินเวลาที่กำหนด', 'จอดในที่คนพิการโดยไม่ได้รับอนุญาต', 'ขับยานพาหนะย้อนศร', 'จอดรถในที่ห้ามจอด', 'จอดรถกีดขวางผู้อื่น',
  'จอดรถในช่องจอด EV โดยไม่ได้ชาร์จ', 'จอดรถในช่อง EV ค้างไว้เกิน 15 นาทีหลังชาร์จหยุด', 'ทะเบียนรถไม่ตรงกับที่ลงทะเบียน', 'จอดรถโดยไม่มีป้าย', 'รถไม่มีทะเบียนและไม่มีป้าย', 'อื่น ๆ (โปรดระบุ)'];
// Cars and motorcycles with no ป้าย, and those with no plate either (P, 17 Dec 2026: "Many motorcycles with that problem.
// I want a place to keep records of those cases."). A no-plate case has no ป้าย and no plate to type, so it carries two
// set values instead, what kind of vehicle and what color, written first in the details the same way the phone writes
// them (app/notag.js): "รถไม่มีทะเบียนและไม่มีป้าย · รถจักรยานยนต์ · สีดำ". The ความผิด tab lists and counts these cases.
const NO_TAG_TYPE = 'จอดรถโดยไม่มีป้าย', NO_PLATE_TYPE = 'รถไม่มีทะเบียนและไม่มีป้าย';
const VEHICLE_KINDS = ['รถจักรยานยนต์', 'รถยนต์', 'รถอื่น ๆ'];
const VEHICLE_COLORS = ['ดำ', 'ขาว', 'เทา/เงิน', 'แดง', 'น้ำเงิน', 'เขียว', 'เหลือง', 'ส้ม', 'น้ำตาล', 'ชมพู/ม่วง', 'หลายสี'];
const noPlateOf = v => { const m = String(v.notes || '').match(/^รถไม่มีทะเบียนและไม่มีป้าย · ([^·]+?) · (?:สี)?([^·]+?)(?: ·|$)/); return m ? { kind: m[1].trim(), color: m[2].trim() } : v.type === NO_PLATE_TYPE ? { kind: 'ไม่ระบุ', color: 'ไม่ระบุ' } : null; };
// Reports with no ป้าย number show in the list from script v11 on test (live v10). An older script saves them but
// leaves them out of the list.
const NO_TAG_LIST_SCRIPT_V = 11;
const isNoTagCase = v => v.type === NO_TAG_TYPE || v.type === NO_PLATE_TYPE || /^รถไม่มี(ป้าย|ทะเบียน)/.test(String(v.notes || ''));
const VIO_MIN_PHOTOS = 1, VIO_GOOD_PHOTOS = 2, VIO_MAX_PHOTOS = 6;
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
// "2026-12-17T14:05" from the date box, written the way the script writes times: 17 ธ.ค. 69 14:05:00
const thaiWhen = v => { const m = String(v || '').match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/); return m ? +m[3] + ' ' + TH_MON[+m[2] - 1] + ' ' + String(+m[1] + 543).slice(2) + ' ' + m[4] + ':' + m[5] + ':00' : ''; };
const plateKey = v => String(v || '').replace(/[\s\-·]/g, '');
const tagPlate = t => t ? [t.plate_letters, t.plate_number].filter(Boolean).join(' ') || t.plate || '' : '';
// Date filters (P, 17 Dec 2026: reports "พร้อม filter"). Dates in the sheet read like "17 ธ.ค. 69 14:05". dayKey turns
// one into 20261217 so it can be compared with a date box (2026-12-17). A date box is in the Christian era.
const dayKey = v => {
  const m = String(v || '').match(/^(\d{1,2}) (\S+) (\d{2,4})/); if (!m) return 0;
  const mo = TH_MON.indexOf(m[2]); if (mo < 0) return 0;
  const y = +m[3] < 100 ? 2500 + +m[3] - 543 : +m[3] > 2400 ? +m[3] - 543 : +m[3];
  return y * 10000 + (mo + 1) * 100 + +m[1];
};
const boxKey = v => +String(v || '').replace(/-/g, '') || 0;
const inRange = (v, from, to) => { if (!from && !to) return true; const k = dayKey(v); return !!k && (!from || k >= boxKey(from)) && (!to || k <= boxKey(to)); };
function DateRange({ label, from, to, setFrom, setTo }) {
  return html`<span class="drange" data-date-range><span class="small">${label}</span>
    <input type="date" value=${from} onChange=${e => setFrom(e.target.value)} data-date-from /><span class="small">ถึง</span>
    <input type="date" value=${to} onChange=${e => setTo(e.target.value)} data-date-to />
    ${(from || to) ? html`<button onClick=${() => { setFrom(''); setTo(''); }}>ล้างวันที่</button>` : ''}</span>`;
}
const rangeText = (from, to) => from || to ? ' ' + [from && 'ตั้งแต่ ' + thaiDay(from), to && 'ถึง ' + thaiDay(to)].filter(Boolean).join(' ') : '';
const thaiDay = v => { const m = String(v || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? +m[3] + ' ' + TH_MON[+m[2] - 1] + ' ' + String(+m[1] + 543).slice(2) : ''; };

// A photo from this computer, made smaller the way the phone does (1280 px, JPEG).
const shrinkFile = file => new Promise((res, rej) => {
  const r = new FileReader();
  r.onerror = () => rej(new Error('read'));
  r.onload = () => { const im = new Image(); im.onerror = () => rej(new Error('image'));
    im.onload = () => { const s = Math.min(1, 1280 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s) || 1; c.height = Math.round(im.height * s) || 1;
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.72)); };
    im.src = r.result; };
  r.readAsDataURL(file);
});
function VioForm({ data, serials, reload, unitOf, open: open0 }) {
  const blank = { serial: serials && serials.length === 1 ? serials[0] : '', type: '', seen: '', notes: '', when: '', kind: '', color: '' };
  const [f, setF] = useState(blank), [photos, setPhotos] = useState([]), [picking, setPicking] = useState(false), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  useDirty('vio:new:' + (serials || []).join(','), !!(f.type || f.seen.trim() || f.notes.trim() || photos.length));
  const tagOf = useMemo(() => Object.fromEntries(data.tags.map(t => [t.serial, t])), [data.tags]);
  const choices = serials || data.tags.filter(held).map(t => t.serial).sort();
  const tag = tagOf[f.serial], onFile = tagPlate(tag);
  const seenK = plateKey(f.seen), other = !f.serial && seenK ? data.tags.find(t => held(t) && plateKey(tagPlate(t)) === seenK) : null;
  const other_ = /^อื่น/.test(f.type), noPlate = f.type === NO_PLATE_TYPE;
  const types = serials ? VIO_TYPES.filter(t => t !== NO_TAG_TYPE && t !== NO_PLATE_TYPE) : VIO_TYPES;
  const lib = photos.filter(p => p.lib).map(p => p.lib);
  const room = s => tagOf[s] ? unitLabel(unitOf[tagOf[s].room_no], tagOf[s].room_no) : '';
  const addFiles = async list => {
    setMsg(null);
    const room_ = VIO_MAX_PHOTOS - photos.length, files = [...list].filter(x => /^image\//.test(x.type)).slice(0, room_);
    const out = [];
    for (const x of files) { try { out.push({ src: await shrinkFile(x), name: x.name }); } catch (e) { setMsg({ ok: false, text: 'เปิดรูป ' + x.name + ' ไม่ได้' }); } }
    setPhotos(ps => ps.concat(out).slice(0, VIO_MAX_PHOTOS));
    if (list.length > room_) setMsg({ ok: false, text: 'แนบรูปได้ไม่เกิน ' + VIO_MAX_PHOTOS + ' รูป' });
  };
  const fromLib = async sel => {
    setPicking(false); setMsg(null);
    const keep = photos.filter(p => !p.lib || sel.some(x => x.photo_id === p.lib.photo_id));
    const add = sel.filter(x => !keep.some(p => p.lib && p.lib.photo_id === x.photo_id));
    setPhotos(keep.concat(add.map(x => ({ lib: x, src: '' }))).slice(0, VIO_MAX_PHOTOS));
  };
  const save = async () => {
    setMsg(null);
    if (photos.length < VIO_GOOD_PHOTOS) { const a = await ask({ title: 'มีรูปเพียง ' + photos.length + ' รูป', ok: 'บันทึกเลย', body: html`<p class="small">ควรมีอย่างน้อย ${VIO_GOOD_PHOTOS} รูป เช่น รถทั้งคันพร้อมป้ายจอดรถ และจุดที่จอด</p>` }); if (!a.ok) return; }
    setBusy(true);
    try {
      const b64 = [];
      for (const p of photos) {
        const src = p.src || await PL.libFull(p.lib.photo_id);
        if (!src) throw new Error('เปิดรูป ' + p.lib.photo_id + ' จากคลังรูปไม่ได้ เอารูปนี้ออกแล้วลองอีกครั้ง');
        b64.push(src.split(',').pop());
      }
      const seenText = f.seen.trim() || 'ดูในรูป';
      const head = noPlate ? NO_PLATE_TYPE + ' · ' + f.kind + ' · สี' + f.color
        : !f.serial ? 'รถไม่มีป้าย · ทะเบียนที่พบ ' + seenText + (other ? ' · ทะเบียนนี้ลงไว้กับ ' + other.serial + ' ' + room(other.serial) : '')
        : 'ทะเบียนที่ลงไว้ ' + (onFile || 'ไม่มีในระบบ') + ' · ทะเบียนที่พบ ' + seenText + (seenK && onFile ? (seenK === plateKey(onFile) ? ' (ตรง)' : ' (ไม่ตรง)') : '');
      const libNote = lib.length ? 'รูปจากคลังรูป ' + lib.map(x => x.photo_id).join(', ') : '';
      const fields = { serial: noPlate ? '' : f.serial, type: f.type, notes: [head, f.notes.trim(), libNote].filter(Boolean).join(' · '), datetime: thaiWhen(f.when), resolved: 'ไม่' };
      const j = await call({ action: 'addViolation', fields, photos_b64: b64 });
      if (!j.ok) throw new Error(errText(j.error, j));
      setF(blank); setPhotos([]); setMsg({ ok: true, text: 'บันทึกความผิด ' + j.violation_id + ' แล้ว' }); toast('บันทึกความผิด ' + j.violation_id + ' แล้ว');
      await reload();
    } catch (e) { setMsg({ ok: false, text: errText(e.message) }); }
    finally { setBusy(false); }
  };
  const can = !busy && f.type && (!serials || f.serial) && (!other_ || f.notes.trim()) && (!noPlate || (f.kind && f.color)) && photos.length >= VIO_MIN_PHOTOS;
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return html`<details open=${!!open0} style="margin-top:8px" data-vio-form><summary style="cursor:pointer"><b>+ บันทึกความผิด</b></summary>
    <div class="grid" style="margin-top:8px">
      ${!noPlate && html`<label class="f w2">ป้ายที่เห็น<select value=${f.serial} onChange=${set('serial')}><option value="">${serials ? '— เลือกป้าย —' : 'ไม่มีป้าย / มองไม่เห็นป้าย'}</option>${choices.map(s => html`<option value=${s}>${s}${room(s) ? ' · ' + room(s) : ''}</option>`)}</select></label>`}
      <label class="f w2">ประเภทความผิด<select value=${f.type} onChange=${set('type')}><option value="">— เลือก —</option>${types.map(t => html`<option value=${t}>${t}</option>`)}</select></label>
      ${noPlate ? html`<label class="f">ประเภทรถ<select value=${f.kind} onChange=${set('kind')} data-vio-kind><option value="">— เลือก —</option>${VEHICLE_KINDS.map(k => html`<option value=${k}>${k}</option>`)}</select></label>
      <label class="f">สีรถ<select value=${f.color} onChange=${set('color')} data-vio-color><option value="">— เลือก —</option>${VEHICLE_COLORS.map(c => html`<option value=${c}>${c}</option>`)}</select></label>`
        : html`<label class="f">ทะเบียนที่พบ<input class="mono" value=${f.seen} onChange=${set('seen')} placeholder="1กข 1234" /></label>`}
      <label class="f">วัน-เวลาที่พบ<input type="datetime-local" value=${f.when} onChange=${set('when')} /></label>
      <label class="f w4">รายละเอียด${other_ ? ' (ต้องมี)' : ' (ถ้ามี)'}<input value=${f.notes} onChange=${set('notes')} placeholder=${other_ ? 'ระบุว่าเป็นความผิดอะไร' : noPlate ? 'เช่น จุดที่จอด ยี่ห้อ ของที่ติดบนรถ' : ''} /></label>
    </div>
    <div class="small">${noPlate ? 'บันทึกเป็นเรื่องรถไม่มีทะเบียนและไม่มีป้าย ไม่ผูกกับป้ายหรือห้องใด' : f.serial ? html`ทะเบียนที่ลงไว้กับ ${f.serial}: <b class="mono">${onFile || 'ไม่มีในระบบ'}</b>${seenK && onFile && seenK !== plateKey(onFile) ? html` <span class="pill bad">ไม่ตรงกับทะเบียนที่พบ</span>` : ''}`
      : other ? html`ทะเบียนนี้ลงไว้กับ <b class="mono">${other.serial}</b> ${room(other.serial)} <button style="padding:2px 8px" onClick=${() => setF({ ...f, serial: other.serial })}>ใช้ป้ายนี้</button>` : ''}
      ${!f.when ? html`${noPlate || f.serial || other ? ' · ' : ''}ไม่ใส่วัน-เวลา ระบบใช้เวลาที่บันทึก` : ''}</div>
    <div style="margin-top:8px"><div class="small"><b>รูปถ่าย</b> (ต้องมีอย่างน้อย ${VIO_MIN_PHOTOS} รูป ควรมี ${VIO_GOOD_PHOTOS} รูป ไม่เกิน ${VIO_MAX_PHOTOS} รูป)</div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:4px">${photos.map((p, i) => html`<div key=${p.lib ? p.lib.photo_id : p.src.slice(-24) + i} style="width:128px" data-vio-photo>
        ${p.lib ? html`<${PL.Thumb} id=${p.lib.photo_id} />` : html`<img src=${p.src} alt=${p.name} style="height:96px;width:128px;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.18)" />`}
        <div class="small">${p.lib ? html`คลังรูป <span class="mono">${p.lib.photo_id}</span>` : 'จากเครื่องนี้'}</div>
        <button style="padding:2px 8px" onClick=${() => setPhotos(photos.filter((_, k) => k !== i))}>เอาออก</button></div>`)}</div>
      ${photos.length < VIO_MAX_PHOTOS && html`<div class="actions" style="margin-top:6px">
        <label class="file-btn"><input type="file" accept="image/*" multiple hidden onChange=${e => { addFiles(e.target.files); e.target.value = ''; }} data-vio-upload />อัปโหลดรูปจากเครื่อง</label>
        <button onClick=${() => setPicking(true)} data-vio-lib>เลือกจากคลังรูป</button></div>`}
    </div>
    <div class="actions"><button class="primary" disabled=${!can} onClick=${save}>${busy ? 'กำลังบันทึก…' : 'บันทึกความผิด'}</button>
      ${!can && !busy && html`<span class="small">${serials && !f.serial ? 'เลือกป้าย' : !f.type ? 'เลือกประเภทความผิด' : other_ && !f.notes.trim() ? 'ใส่รายละเอียดสำหรับ "อื่น ๆ"' : noPlate && !f.kind ? 'เลือกประเภทรถ' : noPlate && !f.color ? 'เลือกสีรถ' : 'ใส่รูปอย่างน้อย ' + VIO_MIN_PHOTOS + ' รูป'}</span>`}</div>
    <${Msg} m=${msg} />
    ${picking && html`<${PL.PickMany} hint=${{ plate_number: (f.seen.match(/\d+/g) || []).pop() || (tag && tag.plate_number) || '', room_no: tag && tag.room_no, serial: f.serial }} unitOf=${unitOf}
      max=${VIO_MAX_PHOTOS - photos.filter(p => !p.lib).length} chosen=${lib} onDone=${fromLib} close=${() => setPicking(false)} />`}
  </details>`;
}

// ── Change log: the Access tab, read back. Field keys are shown with the labels used on this page. ──
const FIELD_TH = { address_no: 'บ้านเลขที่', room_no: 'ห้อง', resident_type: 'ผู้อยู่อาศัย', common_fee_status: 'ค่าส่วนกลาง', developer_owned: 'ห้องโครงการ', juristic_priority: 'งานด่วนนิติฯ',
  owner_title: 'คำนำหน้าเจ้าของ', owner_first_name: 'ชื่อเจ้าของ', owner_last_name: 'นามสกุลเจ้าของ', owner_company: 'นิติบุคคลเจ้าของ', owner_phone: 'โทรศัพท์เจ้าของ', owner_phone_2: 'โทรศัพท์เจ้าของ 2',
  tenant_title: 'คำนำหน้าผู้เช่า', tenant_first_name: 'ชื่อผู้เช่า', tenant_last_name: 'นามสกุลผู้เช่า', tenant_phone: 'โทรศัพท์ผู้เช่า', tenant_phone_2: 'โทรศัพท์ผู้เช่า 2', lease_end: 'สิ้นสุดสัญญาเช่า', notes: 'หมายเหตุ',
  tag_status: 'สถานะป้าย', plate: 'ทะเบียน', plate_letters: 'หมวดอักษร', plate_number: 'เลขทะเบียน', plate_province: 'จังหวัด', plate_temporary: 'ป้ายแดง', make: 'ยี่ห้อ', model: 'รุ่น', colour: 'สี', fuel: 'ระบบขับเคลื่อน',
  issue_date: 'วันที่ออกป้าย', expiry_date: 'วันหมดอายุป้าย', previous_serial: 'เลขป้ายเดิม', or_tag_no: 'เลขบนป้ายส้ม', returned_on: 'วันที่คืนป้าย', returned_by: 'รับคืนโดย', vehicle_no: 'คันที่', parking_rent_baht: 'ค่าเช่าจอด', parking_rent_start: 'วันเริ่มเช่าจอด', second_vehicle_fee_paid_through: 'ชำระค่าเช่าจอดถึง',
  disabled_parking_ok: 'ช่องผู้พิการ', big_bike_ok: 'ช่องบิ๊กไบค์', vehicle_class: 'ประเภทรถ', plate_state: 'สถานะทะเบียน', source: 'ที่มา', removed_on: 'วันที่ถอดออก', recorded_by: 'บันทึกโดย', recorded_at: 'บันทึกเมื่อ',
  serial: 'เลขป้าย', issue_type: 'เรื่อง', question: 'ประเด็น', requested_action: 'สิ่งที่ต้องทำ', answer: 'คำตอบ', item_state: 'สถานะ', opened_on: 'เปิดเมื่อ', closed_on: 'ปิดเมื่อ', closed_by: 'ปิดโดย',
  item_id: 'เลขที่', type: 'ประเภท', resolved: 'ปิดเรื่อง', close_note: 'บันทึกการปิดเรื่อง', closed_at: 'ปิดเมื่อ', datetime: 'วัน-เวลา', reported_by: 'ผู้รายงาน', result: 'ผลตรวจ', seen_plate: 'ทะเบียนที่พบ' };
const ACTION_TH = { add_fine: 'บันทึกค่าปรับนิติ', edit_fine: 'แก้ไขค่าปรับนิติ', edit: 'แก้ไขป้าย', edit_unit: 'แก้ไขข้อมูลห้อง', edit_plate: 'ทะเบียนในประวัติ', edit_item: 'งานติดตาม', close_violation: 'ปิดเรื่องความผิด', edit_violation: 'แก้ไขความผิด',
  edit_scan: 'แก้ไขบันทึกสแกน', remove: 'ลบบันทึกสแกน', remove_record: 'ลบข้อมูล', restore_record: 'กู้คืนข้อมูล', add_serials: 'เพิ่มเลขป้ายว่าง', pin_wrong: 'PIN ยืนยันการลบผิด' };
const SKIP_FIELDS = ['recorded_by', 'recorded_at', 'closed_on', 'closed_by', 'opened_on', 'closed_at'];
function LogDetail({ e }) {
  const parts = String(e.detail || '').split(' | ').filter(Boolean);
  const out = [], plain = [];
  parts.forEach((p, i) => {
    const m = p.match(/^(?:(\S+) )?(\w+): "([\s\S]*)" → "([\s\S]*)"$/);
    if (m) { if (SKIP_FIELDS.indexOf(m[2]) < 0) out.push(html`<div><span class="small">${m[1] ? m[1] + ' ' : ''}${FIELD_TH[m[2]] || m[2]}:</span> <s class="old">${m[3] || '(ว่าง)'}</s> → <b>${m[4] || '(ว่าง)'}</b></div>`); }
    else if (!(i === 0 && ['edit_unit', 'edit_plate'].indexOf(e.action) >= 0 && /^\d+$/.test(p.trim()))) plain.push(p);
  });
  return html`<div>${plain.length ? html`<div>${plain.join(' · ')}</div>` : ''}${out}</div>`;
}
function LogTable({ log, unitOf, openUnit, showUnit }) {
  if (!log.length) return html`<p class="small">ยังไม่มีการแก้ไข</p>`;
  return html`<table class="log"><tr><th>เวลา</th><th>ผู้แก้ไข</th><th>เรื่อง</th>${showUnit && html`<th>ห้อง</th>`}<th>ป้าย</th><th>รายละเอียด</th></tr>
    ${log.map((e, i) => html`<tr key=${i}><td class="nowrap">${e.at}</td><td>${e.name}</td><td class="nowrap">${ACTION_TH[e.action] || e.action}</td>
      ${showUnit && html`<td class="nowrap">${e.rooms.map(r => html`<a href="#" onClick=${ev => { ev.preventDefault(); openUnit(r); }}>${unitLabel(unitOf[r], r)}</a> `)}</td>`}
      <td class="mono small">${e.serial}</td><td><${LogDetail} e=${e} /></td></tr>`)}</table>`;
}
function UnitLog({ unit, data }) {
  const [log, setLog] = useState(null), [err, setErr] = useState(''), [open, setOpen] = useState(false);
  const load = async () => { setErr(''); const j = await call({ action: 'deskLog', room_no: unit.room_no }); if (!j.ok) return setErr(errText(j.error)); setLog(j.log); };
  useEffect(() => { setLog(null); if (open) load(); }, [unit.room_no, data]);
  return html`<div class="card"><details open=${open} onToggle=${e => { setOpen(e.target.open); if (e.target.open && !log) load(); }}>
    <summary style="cursor:pointer"><h2 style="display:inline">ประวัติการแก้ไขของห้องนี้</h2></summary>
    <div style="margin-top:8px">${err ? html`<div class="msg bad">${err}</div>` : log ? html`<${LogTable} log=${log} unitOf=${{}} />` : 'กำลังโหลด…'}</div>
  </details></div>`;
}
function LogTab({ data, openUnit, unitOf }) {
  const [log, setLog] = useState(null), [err, setErr] = useState(''), [more, setMore] = useState(false);
  const [who, setWho] = useState(''), [act, setAct] = useState(''), [q, setQ] = useState('');
  const load = async () => { setErr(''); setLog(null); const j = await call({ action: 'deskLog' }); if (!j.ok) return setErr(errText(j.error)); setLog(j.log); setMore(!!j.more); };
  useEffect(() => { load(); }, []);
  if (err) return html`<div class="msg bad">${err}</div>`;
  if (!log) return html`<div class="card">กำลังโหลดประวัติ…</div>`;
  const names = [...new Set(log.map(e => e.name))].sort();
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const list = log.filter(e => (!who || e.name === who) && (!act || e.action === act) &&
    (!ql || [e.serial, e.detail, ...e.rooms.map(r => unitLabel(unitOf[r], r))].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)));
  return html`<div class="card">
    <div class="filters"><input placeholder="ค้นหา ห้อง บ้านเลขที่ ป้าย ข้อความ" value=${q} onChange=${e => setQ(e.target.value)} />
      <select value=${who} onChange=${e => setWho(e.target.value)}><option value="">ทุกคน</option>${names.map(n => html`<option value=${n}>${n}</option>`)}</select>
      <select value=${act} onChange=${e => setAct(e.target.value)}><option value="">ทุกเรื่อง</option>${Object.keys(ACTION_TH).map(a => html`<option value=${a}>${ACTION_TH[a]}</option>`)}</select>
      <span class="small">${list.length} รายการ</span><span class="sp"></span><button onClick=${load}>โหลดใหม่</button></div>
    <div class="list"><${LogTable} log=${list} unitOf=${unitOf} openUnit=${openUnit} showUnit=${true} /></div>
    <p class="small">ล่าสุดก่อน แสดงการแก้ไขจากบันทึกการใช้งานล่าสุด ${more ? '(รายการเก่ากว่านี้ดูได้ในแท็บ Access ของชีต)' : ''}</p>
  </div>`;
}

// ── Lists across units ──
// Follow-up items (P, 17 Dec 2026: reports "สำหรับการทำผิด การตามงาน วันสแกน etc พร้อม filter"): pick the columns,
// tick items and make a report, with filters for state, issue, the date opened and a search.
function itemCols(unitOf) {
  return [
    { k: 'item_id', label: 'เลขที่', get: i => i.item_id, on: true, mono: true, w: 9 },
    { k: 'unit', label: 'ห้อง', get: i => i.room_no ? unitLabel(unitOf[i.room_no], i.room_no) : '', on: true, w: 16 },
    { k: 'serial', label: 'เลขป้าย', get: i => i.serial || '', mono: true, w: 9 },
    { k: 'issue_type', label: 'เรื่อง', get: i => i.issue_type || '', on: true, w: 22 },
    { k: 'question', label: 'ประเด็น', get: i => i.question || '', on: true, w: 34, wrap: true },
    { k: 'requested_action', label: 'สิ่งที่ต้องทำ', get: i => i.requested_action || '', w: 28, wrap: true },
    { k: 'answer', label: 'คำตอบ', get: i => i.answer || '', on: true, w: 34, wrap: true },
    { k: 'item_state', label: 'สถานะ', get: i => i.item_state || '', on: true, w: 8, cell: i => html`<span class=${'pill ' + (i.item_state === 'ปิด' ? 'muted' : 'warn')}>${i.item_state}</span>` },
    { k: 'opened_on', label: 'เปิดเมื่อ', get: i => i.opened_on || '', on: true, w: 16 },
    { k: 'closed_on', label: 'ปิดเมื่อ', get: i => i.closed_on || '', w: 16 },
    { k: 'closed_by', label: 'ปิดโดย', get: i => i.closed_by || '', w: 18 },
    { k: 'photos', label: 'จำนวนรูป', get: i => itemPhotoIds(i).length ? String(itemPhotoIds(i).length) : '', w: 8 },
  ];
}
const itemLibPhotos = async ids => ({ photos: (await Promise.all(ids.slice(0, 4).map(PL.libFull))).filter(Boolean), fields: {} });
function Items({ data, ro, portal, reload, openUnit, unitOf }) {
  const [state, setState] = useState('เปิด'), [issue, setIssue] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [q, setQ] = useState('');
  const cols = useMemo(() => itemCols(unitOf), [unitOf]);
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const list = data.items.filter(i => (!state || i.item_state === state) && (!issue || issueGroup(i, data.lists) === issue) && inRange(i.opened_on, from, to) &&
    (!ql || [i.item_id, i.serial, i.question, i.answer, i.requested_action, unitLabel(unitOf[i.room_no], i.room_no)].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)));
  return html`<div class="card" data-items-tab>
    ${!ro && html`<div class="add-item-tab"><${AddItem} lists=${data.lists} reload=${reload} data=${data} unitOf=${unitOf} /></div>`}
    <${RecordTable} id="items" rows=${list} cols=${cols} keyOf=${i => i.item_id} enrich=${i => itemLibPhotos(itemPhotoIds(i))} photoLabel="รูป"
      title=${'รายงานงานติดตาม' + (issue ? ' ' + issue : '') + rangeText(from, to)} by=${session.user && session.user.name} onOpen=${i => openUnit(i.room_no)}
      note="คลิกแถวเพื่อเปิดห้องนั้นและตอบ แนบรูป ปิดเรื่อง หรือลบ ติ๊กช่องหน้าแถวแล้วกดสร้างรายงาน">
      <select value=${state} onChange=${e => setState(e.target.value)} data-items-state><option value="เปิด">เปิดอยู่</option><option value="ปิด">ปิดแล้ว</option><option value="">ทุกสถานะ</option></select>
      <select value=${issue} onChange=${e => setIssue(e.target.value)} data-items-issue><option value="">ทุกเรื่อง</option>${data.lists.priorities.map(p => html`<option value=${p}>${p}</option>`)}</select>
      <${DateRange} label="เปิดเมื่อ" from=${from} to=${to} setFrom=${setFrom} setTo=${setTo} />
      <input placeholder="ค้นหา เลขที่ ห้อง ป้าย ประเด็น" value=${q} onInput=${e => setQ(e.target.value)} onChange=${e => setQ(e.target.value)} style="max-width:220px" />
    <//>
  </div>`;
}
// All ป้าย in one table (P, 17 Dec 2026): the office picks the columns, can show photos (the registry photo, or the
// photos of the latest scan), ticks records and makes a report of them. Clicking a row opens the unit.
const pillCls = t => 'pill ' + (type(t) === 'OR' && held(t) ? 'orange' : suspendedTag(t) ? 'bad' : !held(t) ? 'muted' : t.tag_status === 'รอรับ' ? 'warn' : 'ok');
function tagCols(data, unitOf) {
  const u = t => unitOf[t.room_no] || {};
  const openV = {}; (data.vios || []).forEach(v => { if (!yes(v.resolved)) openV[v.serial] = (openV[v.serial] || 0) + 1; });
  const ls = t => lastScan(data, t.serial) || {};
  return [
    { k: 'serial', label: 'เลขป้าย', get: t => t.serial, on: true, mono: true, w: 9 },
    { k: 'type', label: 'ประเภท', get: t => TYPE_TH[type(t)] || type(t), w: 26 },
    { k: 'status', label: 'สถานะ', get: t => statusText(t) + (suspendedTag(t) ? ' · ระงับ' : ''), on: true, w: 12,
      cell: t => html`<span class=${pillCls(t)}>${statusText(t)}</span>${suspendedTag(t) ? html`<span class="pill bad">ระงับ</span>` : ''}` },
    { k: 'returned', label: 'วันที่คืนป้าย', get: t => t.returned_on || '', w: 12 },
    { k: 'unit', label: 'ห้อง', get: t => t.room_no ? unitLabel(unitOf[t.room_no], t.room_no) : '', on: true, w: 16 },
    { k: 'resident', label: 'ผู้อยู่อาศัย', get: t => u(t).resident_type || '', w: 11 },
    { k: 'owner', label: 'เจ้าของ', get: t => t.room_no ? ownerName(u(t)) : '', w: 24 },
    { k: 'tenant', label: 'ผู้เช่า', get: t => t.room_no ? tenantName(u(t)) : '', w: 24 },
    { k: 'phone', label: 'เบอร์ผู้ใช้ป้าย', get: t => [t.phone, t.phone_2].filter(Boolean).join(', '), w: 14 },
    { k: 'plate', label: 'ทะเบียน', get: t => [t.plate_letters && t.plate_number ? t.plate_letters + ' ' + t.plate_number : t.plate].filter(Boolean).join(''), on: true, mono: true, w: 12 },
    { k: 'province', label: 'จังหวัด', get: t => t.plate_province || '', w: 14 },
    { k: 'car', label: 'รถ', get: t => [t.make, t.model, t.colour].filter(Boolean).join(' '), on: true, w: 22 },
    { k: 'fuel', label: 'ระบบขับเคลื่อน', get: t => t.fuel || '', w: 10 },
    { k: 'issue', label: 'วันที่ออกป้าย', get: t => t.issue_date || '', w: 12 },
    { k: 'expiry', label: 'วันหมดอายุป้าย', get: t => t.expiry_date || '', w: 12 },
    { k: 'lease', label: 'สิ้นสุดสัญญาเช่าห้อง', get: t => /^(CR|MR)/.test(t.serial) ? u(t).lease_end || '' : '', w: 12 },
    { k: 'rent', label: 'ค่าเช่าจอด/เดือน', get: t => type(t) === 'OR' ? t.parking_rent_baht || '' : '', w: 10,
      cell: t => type(t) === 'OR' ? html`<span class=${rentOff(t) && held(t) ? 'warn-text' : ''}>${t.parking_rent_baht || '—'}</span>` : '' },
    { k: 'rent_start', label: 'วันเริ่มเช่าจอด', get: t => type(t) === 'OR' ? t.parking_rent_start || '' : '', w: 12 },
    { k: 'or_no', label: 'เลขบนป้ายส้ม', get: t => type(t) === 'OR' ? t.or_tag_no || '' : '', mono: true, w: 8 },
    { k: 'fee', label: 'ค่าส่วนกลาง', get: t => t.room_no ? u(t).common_fee_status || '' : '', w: 16 },
    { k: 'last_scan', label: 'สแกนล่าสุด', get: t => ls(t).datetime ? scanWhen(ls(t)) : '', on: true, w: 16,
      cell: t => ls(t).datetime ? html`<span data-scan-cell>${scanWhen(ls(t))}</span>` : held(t) ? html`<span class="small" data-scan-cell>ยังไม่เคยสแกน</span>` : '' },
    { k: 'last_result', label: 'ผลสแกนล่าสุด', get: t => scanResult(ls(t)), on: true, w: 16,
      cell: t => ls(t).datetime ? html`<span class=${'pill ' + scanTone(ls(t))} data-scan-result>${scanResult(ls(t)) || '—'}</span>` : '' },
    { k: 'last_by', label: 'ผู้สแกนล่าสุด', get: t => ls(t).by || '', w: 14 },
    { k: 'vios', label: 'ความผิดที่ยังไม่ปิด', get: t => openV[t.serial] ? String(openV[t.serial]) : '', w: 10 },
    { k: 'priority', label: 'งานด่วน', get: t => t.room_no ? u(t).juristic_priority || '' : '', w: 14 },
    { k: 'notes', label: 'หมายเหตุ', get: t => t.notes || '', w: 30, wrap: true },
    { k: 'updated', label: 'แก้ไขล่าสุด', get: t => [t.updated_at, t.updated_by].filter(Boolean).join(' '), w: 18 },
  ];
}
// Photos of a ป้าย: the registry photo if there is one, then up to 3 photos of its latest scan.
async function tagPhotos(data, t) {
  const photos = [];
  if (t.vehicle_photo) { const j = await call({ action: 'photo', serial: t.serial }); if (j.ok && j.data) photos.push(j.data); }
  const x = lastScan(data, t.serial);
  if (x && x.scan_id) { const j = await call({ action: 'scanReport', scan_id: x.scan_id }); if (j.ok) photos.push(...(j.photos || []).slice(0, 3)); }
  return { photos, fields: {} };
}
function TagsTab({ data, ro, reload, openUnit, unitOf, issueOr, init }) {
  // init: a filter to open with, from a figure in the overview strip (review A2).
  const [q, setQ] = useState(''), [ty, setTy] = useState((init && init.ty) || ''), [st, setSt] = useState((init && init.st) || ''), [scan, setScan] = useState('');
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const days = d => { const x = lastScan(data, d.serial); return x ? x.datetime.split(' ').slice(0, 3).join(' ') : ''; };
  const list = data.tags.filter(t => (!ty || type(t) === ty) &&
    (!st || (st === 'held' ? t.room_no && held(t) : st === 'free' ? !t.room_no && !held(t) : st === 'off' ? t.room_no && !held(t) : st === 'rent' ? held(t) && rentOff(t) : st === 'returned' ? returned(t) : st === 'not_returned' ? t.room_no && t.tag_status === RETURNED_STATUS && !returned(t) : t.tag_status === st)) &&
    (!scan || (scan === 'never' ? held(t) && !lastScan(data, t.serial) : scan === 'today' ? days(t) === today() : !!lastScan(data, t.serial))) &&
    (!ql || [t.serial, plateText(t), unitLabel(unitOf[t.room_no], t.room_no), t.make, t.model, t.colour, type(t) === 'OR' && t.or_tag_no ? 'ส้ม' + t.or_tag_no : '', ownerName(unitOf[t.room_no] || {}), tenantName(unitOf[t.room_no] || {})].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)))
    .sort((a, b) => a.serial.localeCompare(b.serial));
  const free = TYPES.map(x => [x, data.tags.filter(t => type(t) === x && !t.room_no && !held(t)).length]);
  const cols = useMemo(() => tagCols(data, unitOf), [data, unitOf]);
  return html`<div>
    <div class="cols tags-top">
      <div class="card"><h2>เลขป้ายว่างที่ยังไม่ออก</h2>
        <table><tr>${free.map(([x]) => html`<th>${x}</th>`)}</tr><tr>${free.map(([x, n]) => html`<td class=${n ? '' : 'zero'}><b>${n}</b></td>`)}</tr></table>
        ${issueOr && html`<div class="actions"><button class="orange-btn" onClick=${issueOr}>+ ออกป้ายส้มให้ห้อง</button><span class="small">มอเตอร์ไซค์คันที่ 2 ของเจ้าของร่วม ${OR_RENT.toLocaleString()} บาท/เดือน</span></div>`}</div>
      ${!ro && html`<${AddSerials} data=${data} reload=${reload} />`}
    </div>
    <div class="card">
      <${RecordTable} id="tags" rows=${list} cols=${cols} keyOf=${t => t.serial} enrich=${t => tagPhotos(data, t)} photoLabel="รูปรถ" title=${'รายงานป้ายจอดรถ'}
        by=${session.user && session.user.name} onOpen=${t => t.room_no && openUnit(t.room_no)} note="คลิกแถวเพื่อเปิดห้องที่ถือป้ายนั้น ติ๊กช่องหน้าแถวเพื่อเลือกเข้ารายงาน รูปรถคือรูปในทะเบียน หรือรูปจากการสแกนครั้งล่าสุด">
        <input placeholder="ค้นหา เลขป้าย ทะเบียน ห้อง ชื่อ ยี่ห้อ สี" value=${q} onChange=${e => setQ(e.target.value)} />
        <select value=${ty} onChange=${e => setTy(e.target.value)}><option value="">ทุกประเภท</option>${TYPES.map(x => html`<option value=${x}>${TYPE_TH[x]}</option>`)}</select>
        <select value=${st} onChange=${e => setSt(e.target.value)}><option value="">ทุกสถานะ</option><option value="held">ออกให้ห้องแล้ว (ใช้อยู่)</option><option value="free">เลขว่าง ยังไม่ออก</option><option value="off">เลิกใช้แล้ว (ยกเลิก หาย และสถานะเดิม)</option><option value="returned">ได้ป้ายคืนแล้ว</option><option value="not_returned">ยกเลิกแล้ว ยังไม่ได้ป้ายคืน</option>
          <option value="rent">ป้ายส้มที่ค่าเช่าไม่ใช่ ${OR_RENT.toLocaleString()} บาท</option>${data.lists.tag_status.map(x => html`<option value=${x}>${x}</option>`)}</select>
        <select value=${scan} onChange=${e => setScan(e.target.value)}><option value="">การสแกนทั้งหมด</option><option value="today">สแกนวันนี้</option><option value="any">เคยสแกน</option><option value="never">ป้ายที่ใช้อยู่ แต่ยังไม่เคยสแกน</option></select>
      <//>
    </div>
  </div>`;
}
// Scans from the guards' phones (P, 17 Dec 2026): the report is made here instead of on the phone. The script sends
// the latest 500 scans with their plate checks and offenses. Photos load one scan at a time.
const SCAN_RESULT = r => r.result === 'ผ่าน' && (r.plate_result === 'ไม่ตรง' || +r.offenses > 0) ? 'ป้ายใช้ได้ · มีเรื่องแจ้ง' : r.result || '';
function scanCols(unitOf) {
  return [
    { k: 'scan_id', label: 'เลขที่การสแกน', get: r => r.scan_id, mono: true, w: 11 },
    { k: 'datetime', label: 'วัน-เวลา', get: r => r.datetime, on: true, w: 16 },
    { k: 'serial', label: 'เลขป้าย', get: r => r.serial, on: true, mono: true, w: 9 },
    { k: 'unit', label: 'ห้อง', get: r => r.room_no ? unitLabel(unitOf[r.room_no] || { room_no: r.room_no, address_no: r.address_no }) : '', on: true, w: 16 },
    { k: 'registered_plate', label: 'ทะเบียนที่ลงไว้', get: r => r.registered_plate || '', on: true, mono: true, w: 16 },
    { k: 'result', label: 'ผล', get: SCAN_RESULT, on: true, w: 14,
      cell: r => html`<span class=${'pill ' + (r.result !== 'ผ่าน' ? 'bad' : r.plate_result === 'ไม่ตรง' || +r.offenses > 0 ? 'warn' : 'ok')}>${SCAN_RESULT(r)}</span>` },
    { k: 'tag_status', label: 'สถานะในทะเบียน', get: r => r.tag_status || '', w: 12 },
    { k: 'result_text', label: 'ข้อความที่แสดง', get: r => r.result_text || '', w: 30, wrap: true },
    { k: 'plate_result', label: 'ตรวจทะเบียน', get: r => r.plate_result || '', on: true, w: 10 },
    { k: 'seen_plate', label: 'ทะเบียนที่พบ', get: r => r.seen_plate || '', mono: true, w: 13, cell: r => r.seen_plate ? html`${r.seen_plate}<${PlatePills} plate=${r.seen_plate} />` : '' },
    { k: 'read_plate', label: 'ระบบอ่านได้', get: r => r.read_plate || '', mono: true, w: 13 },
    { k: 'read_method', label: 'ได้ทะเบียนจาก', get: r => r.read_method || '', w: 13 },
    { k: 'skip_reason', label: 'เหตุที่ไม่ได้ตรวจทะเบียน', get: r => r.skip_reason || '', w: 15 },
    { k: 'offenses', label: 'ความผิด (เรื่อง)', get: r => +r.offenses ? String(r.offenses) : '', on: true, w: 9 },
    { k: 'violation_types', label: 'ประเภทความผิด', get: r => r.violation_types || '', w: 28, wrap: true },
    { k: 'violation_notes', label: 'รายละเอียดความผิด', get: r => r.violation_notes || '', w: 34, wrap: true },
    { k: 'resolved', label: 'ปิดเรื่องแล้ว', get: r => r.resolved || '', w: 9 },
    { k: 'photo_count', label: 'จำนวนรูป', get: r => r.photo_count ? String(r.photo_count) : '', w: 8 },
    { k: 'source', label: 'วิธี', get: r => r.source || '', w: 11 },
    { k: 'scanned_by', label: 'ผู้สแกน', get: r => r.scanned_by || '', on: true, w: 14 },
    { k: 'role', label: 'บทบาท', get: r => r.role || '', w: 9 },
  ];
}
const dayOf = r => String(r.datetime || '').split(' ').slice(0, 3).join(' ');
function ScansTab({ data, openUnit, unitOf }) {
  const [scans, setScans] = useState(null), [err, setErr] = useState(''), [day, setDay] = useState(''), [res, setRes] = useState(''), [q, setQ] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const load = async () => { setErr(''); const j = await call({ action: 'scans' }); if (!j.ok) { setErr(errText(j.error)); return; } setScans(j.scans || []); };
  useEffect(() => { load(); }, []);
  const cols = useMemo(() => scanCols(unitOf), [unitOf]);
  if (!scans) return html`<div class="card">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดการสแกน…'}</div>`;
  const dayList = [...new Set(scans.map(dayOf))].filter(Boolean);
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const list = scans.filter(r => (!day || dayOf(r) === day) && inRange(r.datetime, from, to) &&
    (!res || (res === 'fail' ? r.result !== 'ผ่าน' : res === 'issue' ? r.plate_result === 'ไม่ตรง' || +r.offenses > 0 : res === 'vio' ? +r.offenses > 0 : r.result === 'ผ่าน' && r.plate_result !== 'ไม่ตรง' && !(+r.offenses > 0))) &&
    (!ql || [r.serial, r.registered_plate, r.seen_plate, r.scanned_by, unitLabel(unitOf[r.room_no], r.room_no)].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)));
  const enrich = async r => { const j = await call({ action: 'scanReport', scan_id: r.scan_id }); if (!j.ok) throw new Error(errText(j.error, j)); return { photos: j.photos || [], fields: {} }; };
  return html`<div class="card">
    ${err && html`<div class="msg bad">${err}</div>`}
    <${RecordTable} id="scans" rows=${list} cols=${cols} keyOf=${r => r.scan_id} enrich=${enrich} photoLabel="รูป" title=${'รายงานการสแกน' + (day ? ' ' + day : '') + rangeText(from, to)}
      by=${session.user && session.user.name} onOpen=${r => r.room_no && openUnit(r.room_no)} note=${'แสดงการสแกนล่าสุดไม่เกิน 500 ครั้ง ใหม่สุดอยู่บน คลิกแถวเพื่อเปิดห้อง ติ๊กช่องหน้าแถวเพื่อเลือกเข้ารายงาน'}>
      <input placeholder="ค้นหา เลขป้าย ทะเบียน ห้อง ผู้สแกน" value=${q} onChange=${e => setQ(e.target.value)} />
      <select value=${day} onChange=${e => setDay(e.target.value)}><option value="">ทุกวัน</option>${dayList.map(x => html`<option value=${x}>${x}</option>`)}</select>
      <${DateRange} label="หรือช่วงวันที่" from=${from} to=${to} setFrom=${setFrom} setTo=${setTo} />
      <select value=${res} onChange=${e => setRes(e.target.value)}><option value="">ทุกผล</option><option value="ok">ผ่าน ไม่มีเรื่อง</option><option value="issue">มีเรื่องแจ้ง (ทะเบียนไม่ตรงหรือมีความผิด)</option><option value="vio">มีความผิด</option><option value="fail">ป้ายใช้ไม่ได้</option></select>
      <button onClick=${load}>โหลดใหม่</button>
    <//>
  </div>`;
}
// Issue an orange ป้าย in one step (P, 17 Dec 2026: "เพิ่มฟังก์ชันเพิ่มทะเบียนป้ายส้ม"). OR is a co-owner's second
// vehicle, a motorcycle, parked for 1,000 baht a month. The list holds only units that can have one: owner side, a ป้าย
// CO or MO in use, no orange ป้าย yet, common fees paid. The next free OR number is picked, and if none is left the
// page adds one first. The script checks the same rules again before it saves.
function orUnits(data, unitOf) {
  const by = {}; data.tags.forEach(t => { if (t.room_no && held(t)) (by[t.room_no] = by[t.room_no] || []).push(t); });
  const ok = [], no = { arrears: 0, has: 0 };
  data.units.forEach(u => {
    const ts = by[u.room_no] || [];
    if (u.resident_type === TENANT || !ts.some(t => /^(CO|MO)/.test(t.serial))) return;
    if (ts.some(t => type(t) === 'OR')) { no.has++; return; }
    if (u.common_fee_status === ARREARS) { no.arrears++; return; }
    ok.push({ u, first: ts.filter(t => /^(CO|MO)/.test(t.serial)) });
  });
  ok.sort((a, b) => houseNo(a.u.address_no) - houseNo(b.u.address_no) || roomSort(a.u, b.u));
  return { ok, no };
}
function OrIssue({ data, unitOf, reload, close, openUnit, room }) {
  const { ok: units, no } = useMemo(() => orUnits(data, unitOf), [data]);
  const free = data.tags.filter(t => type(t) === 'OR' && !t.room_no && !held(t)).map(t => t.serial).sort();
  const nextNew = 'OR' + ('00' + (data.tags.reduce((m, t) => { const g = t.serial.match(/^OR(\d{3})$/); return g ? Math.max(m, +g[1]) : m; }, 0) + 1)).slice(-3);
  const blank = { room_no: room && units.some(x => x.u.room_no === room) ? room : '', serial: free[0] || '', tag_status: 'รอรับ', plate_letters: '', plate_number: '', plate_province: '', make: '', model: '', colour: '',
    parking_rent_baht: String(OR_RENT), parking_rent_start: today(), or_tag_no: '' };
  const [f, setF] = useState(blank), [q, setQ] = useState(''), [done, setDone] = useState(null), [picks, setPicks] = useState({});
  const s = useSaver(reload);
  const unit = unitOf[f.room_no];
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const shown = units.filter(x => !ql || [x.u.address_no, x.u.room_no, ownerName(x.u), ...x.first.map(t => t.serial + ' ' + plateText(t))].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql));
  const warn = plateWarnings(f, data, { room_no: f.room_no, serial: f.serial }, unitLabel);
  const serial = f.serial || nextNew;
  const ready = f.room_no && f.plate_number && f.parking_rent_start;
  const go = async () => {
    if (!(await plateOk(warn))) return;
    if (!f.serial) {
      const a = await ask({ title: 'ไม่มีเลขป้ายส้มว่าง เพิ่มเลข ' + nextNew + ' แล้วออกให้ ' + unitLabel(unit) + '?', ok: 'เพิ่มเลขและออกป้าย',
        body: html`<p>เลข ${nextNew} จะเพิ่มเข้าทะเบียน แล้วออกให้ห้องนี้ทันที ตรวจว่ามีป้ายส้มเลขนี้พิมพ์ไว้แล้ว</p><p class="small">เลขป้ายลบไม่ได้</p>` });
      if (!a.ok) return;
      const j = await s.save({ action: 'addSerials', type: 'OR', count: 1 }, 'เพิ่มเลข ' + nextNew + ' แล้ว');
      if (!j) return;
    }
    const fields = { room_no: f.room_no, address_no: unit.address_no, tag_status: f.tag_status, plate_letters: f.plate_letters, plate_number: f.plate_number, plate_province: f.plate_province,
      make: f.make, model: f.model, colour: f.colour, issue_date: today(), vehicle_no: '2', parking_rent_baht: f.parking_rent_baht, parking_rent_start: f.parking_rent_start };
    if (String(f.or_tag_no || '').trim()) fields.or_tag_no = String(f.or_tag_no).trim();
    const j = await s.save({ action: 'updateTag', serial, fields }, 'ออกป้ายส้ม ' + serial + ' ให้ ' + unitLabel(unit) + ' แล้ว');
    if (j && Object.values(picks).some(Boolean)) { await PL.attachPicks(serial, picks); await reload(); }
    if (j) { setDone({ serial, room: f.room_no }); setF({ ...blank, room_no: '', serial: '' }); setPicks({}); }
  };
  const F = (label, k, o = {}) => html`<${Field} label=${label} k=${k} form=${f} set=${setF} ...${o} />`;
  return html`<div class="modal-bg"><div class="modal wide" data-or-issue>
    <h2>ออกป้ายส้ม (OR) · มอเตอร์ไซค์คันที่ 2 เช่าจอด ${OR_RENT.toLocaleString()} บาท/เดือน</h2>
    ${done ? html`<div class="msg ok">ออกป้ายส้ม ${done.serial} ให้ ${unitLabel(unitOf[done.room], done.room)} แล้ว</div>
      <div class="actions"><button class="primary" onClick=${() => { close(); openUnit(done.room); }}>เปิดห้องนี้</button><button onClick=${() => setDone(null)}>ออกป้ายส้มอีกห้อง</button><span class="sp"></span><button onClick=${close}>ปิด</button></div>`
    : html`<div class="modal-body">
      <div class="grid">
        <label class="f w2">ค้นหาห้อง<input placeholder="บ้านเลขที่ ห้อง ชื่อเจ้าของ ป้าย CO/MO" value=${q} onInput=${e => setQ(e.target.value)} onChange=${e => setQ(e.target.value)} /></label>
        <label class="f w2">ห้อง (${shown.length} ห้องที่ออกป้ายส้มได้)<select value=${f.room_no} onChange=${e => setF({ ...f, room_no: e.target.value })}><option value="">— เลือกห้อง —</option>
          ${shown.map(x => html`<option value=${x.u.room_no}>${unitLabel(x.u)} · ${x.first.map(t => t.serial).join(', ')} · ${ownerName(x.u) || 'ไม่มีชื่อเจ้าของ'}</option>`)}</select></label>
        <label class="f">เลขป้ายส้ม<select value=${f.serial} onChange=${e => setF({ ...f, serial: e.target.value })}>${free.length ? free.map(x => html`<option value=${x}>${x}</option>`) : html`<option value="">${nextNew} (เพิ่มใหม่)</option>`}</select></label>
        ${F('สถานะ', 'tag_status', { list: ['รอรับ', 'ใช้งาน'] })} ${F('หมวดอักษร', 'plate_letters', { mono: true, ph: '1กข' })} ${F('เลขทะเบียน', 'plate_number', { mono: true, ph: '1234' })}
        ${F('จังหวัด', 'plate_province', { w: 'w2', ph: 'กรุงเทพมหานคร' })} ${F('ยี่ห้อ', 'make')} ${F('รุ่น', 'model')}
        ${F('สี', 'colour')} ${F('เลขบนป้ายส้ม (2 หลัก)', 'or_tag_no', { mono: true, ph: '07' })} <${Fixed} label="ค่าเช่าจอด/เดือน" k="parking_rent_baht">${OR_RENT.toLocaleString()} บาท<//> ${F('วันเริ่มสัญญาเช่าจอด', 'parking_rent_start', { ph: '1 ธ.ค. 69' })}
      </div>
      ${unit && html`<p class="small">ป้ายคันแรกของห้องนี้: ${(units.find(x => x.u.room_no === f.room_no) || { first: [] }).first.map(t => t.serial + ' ' + plateText(t)).join(' · ')}</p>`}
      ${f.parking_rent_baht && rentOf(f) !== OR_RENT ? html`<div class="small warn-text">ค่าเช่าจอดป้ายส้มคือ ${OR_RENT.toLocaleString()} บาท/เดือน</div>` : ''}
      <${PL.PickSlots} picks=${picks} setPicks=${setPicks} hint=${{ plate_number: f.plate_number, room_no: f.room_no }} unitOf=${unitOf} />
      <${PlateWarn} w=${warn} />
      ${(no.arrears || no.has) ? html`<p class="small">ไม่อยู่ในรายการ: มีป้ายส้มแล้ว ${no.has} ห้อง · ค้างชำระค่าส่วนกลาง ${no.arrears} ห้อง (ออกป้ายส้มไม่ได้จนกว่าจะชำระ) · ห้องผู้เช่าและห้องที่ยังไม่มีป้าย CO หรือ MO ออกป้ายส้มไม่ได้</p>` : ''}
      <${Msg} m=${s.msg} />
    </div>
    <div class="actions"><button class="accent" disabled=${s.busy || !ready} onClick=${go}>ออกป้ายส้ม ${serial}</button>
      <span class="small">${ready ? '' : 'เลือกห้อง ใส่เลขทะเบียน และวันเริ่มสัญญาเช่าจอด'}</span><span class="sp"></span><button disabled=${s.busy} onClick=${close}>ปิด</button></div>`}
  </div></div>`;
}
function AddSerials({ data, reload }) {
  const [ty, setTy] = useState(''), [n, setN] = useState('1');
  const s = useSaver(reload);
  const next = ty ? data.tags.reduce((m, t) => { const g = t.serial.match(new RegExp('^' + ty + '(\\d{3})$')); return g ? Math.max(m, +g[1]) : m; }, 0) : 0;
  const first = ty ? ty + ('00' + (next + 1)).slice(-3) : '', last = ty ? ty + ('00' + (next + (+n || 1))).slice(-3) : '';
  const go = async () => {
    const a = await ask({ title: 'เพิ่มเลขป้ายว่าง ' + first + (+n > 1 ? ' ถึง ' + last : '') + '?', ok: 'เพิ่มเลขป้าย',
      body: html`<p>${TYPE_TH[ty]} จำนวน ${n} เลข สถานะ "ยังไม่ออก" ยังไม่ผูกกับห้อง ใช้เมื่อพิมพ์ป้ายชุดใหม่แล้ว</p><p class="small">เลขป้ายลบไม่ได้ ตรวจเลขให้ตรงกับป้ายที่พิมพ์ก่อนกด</p>` });
    if (a.ok) await s.save({ action: 'addSerials', type: ty, count: +n }, 'เพิ่มเลขป้าย ' + first + (+n > 1 ? ' ถึง ' + last : '') + ' แล้ว');
  };
  return html`<div class="card"><h2>เพิ่มเลขป้ายว่าง</h2>
    <div class="grid"><label class="f w2">ประเภท<select value=${ty} onChange=${e => setTy(e.target.value)}><option value="">— เลือก —</option>${TYPES.map(x => html`<option value=${x}>${TYPE_TH[x]}</option>`)}</select></label>
      <label class="f">จำนวน (1 ถึง 20)<input class="mono" value=${n} onChange=${e => setN(e.target.value.replace(/\D/g, '').slice(0, 2))} /></label>
      <label class="f">เลขที่จะได้<input class="mono" disabled value=${ty ? first + (+n > 1 ? ' ถึง ' + last : '') : ''} /></label></div>
    <div class="actions"><button class="accent" disabled=${s.busy || !ty || !(+n >= 1 && +n <= 20)} onClick=${go}>เพิ่มเลขป้าย</button></div>
    <${Msg} m=${s.msg} /></div>`;
}
// Every plate the office knows (17 Dec 2026, P: the list was not up to date as records changed).
// Plates on ป้าย come straight from Tags, so an edit shows at once. History rows say when the plate is now on a ป้าย.
const rowPlateKey = p => (String(p.plate_letters || '') + String(p.plate_number || '')).replace(/[\s\-·.]/g, '') || String(p.plate || '').replace(/[\s\-·.]/g, '');
const ON_TAG = 'อยู่บนป้าย';
function plateRows(data) {
  const onTag = {};
  const tagRows = data.tags.filter(t => String(t.plate_number || t.plate || '').trim()).map(t => {
    const r = { kind: 'tag', t, room_no: t.room_no, plate_letters: t.plate_letters, plate_number: t.plate_number, plate: t.plate, plate_province: t.plate_province,
      vehicle_class: t.vehicle_class || (type(t)[0] === 'C' || type(t) === 'OR' ? 'รถยนต์' : 'จักรยานยนต์'), plate_state: ON_TAG, date: t.updated_at || t.issue_date || '' };
    if (held(t)) onTag[rowPlateKey(r)] = t;
    return r;
  });
  const hist = data.plates.map(p => ({ kind: 'hist', p, room_no: p.room_no, plate_letters: p.plate_letters, plate_number: p.plate_number, plate_province: p.plate_province,
    vehicle_class: p.vehicle_class, plate_state: p.plate_state, source: p.source, date: p.removed_on || p.recorded_at || '', now: onTag[rowPlateKey(p)] || null }));
  return tagRows.concat(hist);
}
// Plates shown alone, with no ป้าย to say what they are (19 Dec 2026, P: "when plates are shown by themselves without tag
// ... show with a pill or tag to let me know whether this was a car or motorcycle and where applicable, coowners or renter.")
// The plate is looked up among the ป้าย (in use first) and the plates in room history. Co-owner or tenant comes from the
// ป้าย code (CO MO co-owner, CR MR tenant), and for an orange ป้าย from its room. A plate found only in history says car or
// motorcycle. A plate found nowhere says so. lastData is the latest deskData, set by Desk.
let lastData = null, plateIdx = {}, plateIdxOf = null;
const lookPlateKey = v => { const m = String(v || '').match(/([0-9]?[ก-ฮ]{1,3})\s*-?\s*(\d{1,4})/); return m ? m[1] + m[2] : String(v || '').replace(/[\s\-·.]/g, ''); };
function plateInfo(plate) {
  const data = lastData, k = lookPlateKey(plate); if (!data || !k) return null;
  if (plateIdxOf !== data) { const m = {}; plateRows(data).forEach(r => { const rk = rowPlateKey(r); if (rk) (m[rk] = m[rk] || []).push(r); }); plateIdx = m; plateIdxOf = data; }
  const list = plateIdx[k] || [];
  const r = list.find(x => x.kind === 'tag' && held(x.t)) || list.find(x => x.kind === 'tag') || list[0];
  if (!r) return { found: false };
  const u = (data.units || []).find(x => x.room_no === r.room_no) || {};
  const ty = r.t ? type(r.t) : '';
  const who = !ty ? '' : ty === 'OR' ? (u.resident_type === OWNER || u.resident_type === TENANT ? u.resident_type : '') : ty[1] === 'O' ? OWNER : ty[1] === 'R' ? TENANT : '';
  return { found: true, cls: r.vehicle_class || '', who, room: r.room_no, serial: r.t ? r.t.serial : '', rooms: new Set(list.map(x => x.room_no)).size };
}
function PlatePills({ plate }) {
  const i = plateInfo(plate); if (!i) return '';
  if (!i.found) return html` <span class="pill muted" data-plate-pill="none" title="ไม่พบทะเบียนนี้ในป้ายหรือประวัติทะเบียนของห้องใด">ไม่อยู่ในทะเบียน</span>`;
  const where = (i.serial ? 'ลงไว้กับป้าย ' + i.serial + ' ' : 'อยู่ในประวัติทะเบียนของ ') + unitLabel(lastData.units.find(x => x.room_no === i.room), i.room) + (i.rooms > 1 ? ' และห้องอื่นอีก' : '');
  return html` ${i.cls ? html`<span class=${'pill ' + (i.cls === 'รถยนต์' ? 'car' : 'moto')} data-plate-pill="class" title=${where}>${i.cls}</span>` : ''}${i.who ? html`<span class=${'pill ' + (i.who === TENANT ? 'renter' : 'coowner')} data-plate-pill="who" title=${where}>${i.who}</span>` : ''}`;
}
// Text with plates in it ("ทะเบียนที่พบ บย 816 · ..."): each plate said to be seen gets its pills right after it.
function withPlatePills(text) {
  const parts = String(text || '').split(/(ทะเบียนที่พบ\s+[^·(\n]+?)(?=\s*(?:·|\(|\n|$))/);
  return parts.length < 2 ? text : parts.map((x, i) => i % 2 ? html`${x}<${PlatePills} plate=${x.replace(/^ทะเบียนที่พบ\s+/, '')} />` : x);
}
function PlatesTab({ data, openUnit, unitOf }) {
  const [q, setQ] = useState(''), [st, setSt] = useState('');
  const all = useMemo(() => plateRows(data), [data]);
  const ql = q.trim().toLowerCase().replace(/\s+/g, '');
  const list = all.filter(r => (!st || r.plate_state === st || (st === 'now' && r.now)) && (!ql || [plateText(r), unitLabel(unitOf[r.room_no], r.room_no), r.source || '', r.t ? r.t.serial : ''].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql)))
    .sort((a, b) => houseNo((unitOf[a.room_no] || {}).address_no) - houseNo((unitOf[b.room_no] || {}).address_no) || (a.kind === b.kind ? 0 : a.kind === 'tag' ? -1 : 1));
  const nNow = all.filter(r => r.now).length;
  const stateCell = r => r.kind === 'tag'
    ? html`<span class=${'pill ' + (held(r.t) ? 'ok' : 'muted')}>${ON_TAG} ${r.t.serial}</span><span class="small">${r.t.tag_status || 'ยังไม่ออก'}</span>`
    : html`<span class=${'pill ' + (isOldSticker(r.plate_state) ? 'warn' : 'muted')}>${r.plate_state}</span>${r.now && html`<div class="small warn-text" data-plate-now>ตอนนี้อยู่บนป้าย ${r.now.serial} ${r.now.room_no !== r.room_no ? unitLabel(unitOf[r.now.room_no], r.now.room_no) : ''}</div>`}`;
  return html`<div class="card" data-plates>
    <div class="filters"><input placeholder="ค้นหา ทะเบียน ป้าย ห้อง บ้านเลขที่" value=${q} onChange=${e => setQ(e.target.value)} />
      <select value=${st} onChange=${e => setSt(e.target.value)} data-plates-state><option value="">ทุกสถานะ</option><option value=${ON_TAG}>${ON_TAG}</option>${data.lists.plate_states.map(x => html`<option value=${x}>${x}</option>`)}
        ${nNow ? html`<option value="now">ในประวัติแต่ตอนนี้อยู่บนป้าย (${nNow})</option>` : ''}</select>
      <span class="small">${list.length} ทะเบียน</span></div>
    <div class="list"><table><tr><th>ทะเบียน</th><th>ห้อง</th><th>ประเภทรถ</th><th>สถานะ</th><th>ที่มา</th><th>วันที่</th><th></th></tr>
      ${list.map((r, i) => html`<tr class="row" key=${(r.t ? r.t.serial : 'p' + r.p._row) + i} data-plate-row=${r.kind} onClick=${() => openUnit(r.room_no)}><td class="mono">${plateText(r)}</td><td class="nowrap">${unitLabel(unitOf[r.room_no], r.room_no)}</td><td>${r.vehicle_class || ''}</td>
        <td>${stateCell(r)}</td><td class="small">${r.kind === 'tag' ? 'ข้อมูลป้าย' : r.source}</td><td class="small">${r.kind === 'tag' ? (r.date ? 'แก้ไขล่าสุด ' + r.date : '') : r.p.removed_on ? 'ถอดออก ' + r.p.removed_on : r.date}</td>
        <td>${plateText(r) && plateText(r) !== '—' ? html`<${ScanHistoryBtn} by="plate" value=${plateText(r)} title=${'ประวัติการสแกนทะเบียน ' + plateText(r)} />` : ''}</td></tr>`)}
    </table></div><p class="small">ทะเบียนบนป้ายมาจากข้อมูลป้ายโดยตรง แก้ที่ป้ายแล้วรายการนี้เปลี่ยนตาม เมื่อเปลี่ยนทะเบียนบนป้าย ทะเบียนเดิมจะเก็บไว้ในประวัติให้เอง คลิกแถวเพื่อเปิดห้องนั้น</p></div>`;
}
function EndingTab({ data, openUnit, unitOf }) {
  const rows = useMemo(() => endingList(data), [data]);
  const thd = d => d ? d.getDate() + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2) : '';
  const GROUPS = [['past', 'หมดอายุแล้ว แต่ป้ายยังใช้งานอยู่', 'bad'], ['soon', 'หมดภายใน ' + SOON_DAYS + ' วัน', 'warn'], ['none', 'ไม่มีวันหมดอายุ (ทั้งที่ป้ายและสัญญาเช่า)', 'muted']];
  const left = r => r.days == null ? '' : r.days < 0 ? 'เลยมา ' + (-r.days) + ' วัน' : r.days === 0 ? 'วันนี้' : 'อีก ' + r.days + ' วัน';
  return html`<div class="card" data-ending>
    <p class="small">ป้ายผู้เช่า (CR, MR) ที่ยังใช้งานหรือรอรับ วันหมดอายุใช้วันที่มาก่อนระหว่างวันหมดอายุป้ายกับวันสิ้นสุดสัญญาเช่าของห้อง โทรศัพท์ รปภ. ดูเฉพาะวันหมดอายุป้าย ป้ายที่ไม่มีวันหมดอายุจะใช้ได้ถึงสิ้นปีป้าย</p>
    ${!rows.length && html`<p class="small">ไม่มีป้ายผู้เช่าที่ใกล้หมด</p>`}
    ${GROUPS.map(([g, title, tone]) => { const list = rows.filter(r => r.group === g); return list.length ? html`<div key=${g} data-ending-group=${g}>
      <h3 style="margin:14px 0 6px"><span class=${'pill ' + tone}>${list.length}</span> ${title}</h3>
      <div class="list"><table><tr><th>ป้าย</th><th>ห้อง</th><th>ผู้เช่า</th><th>โทรศัพท์</th><th>สถานะป้าย</th><th>หมดอายุ</th><th></th></tr>
        ${list.map(r => html`<tr class="row" key=${r.t.serial} onClick=${() => openUnit(r.t.room_no)}><td class="mono">${r.t.serial}</td><td class="nowrap">${unitLabel(unitOf[r.t.room_no], r.t.room_no)}</td>
          <td>${tenantName(r.u)}</td><td class="mono nowrap">${r.u.tenant_phone || ''}</td><td>${r.t.tag_status}</td>
          <td class="nowrap">${thd(r.end)}${r.from === 'สัญญาเช่า' ? html`<div class="small">${r.differ ? 'สัญญาเช่าสิ้นสุดก่อน ป้ายหมด ' + r.t.expiry_date : 'จากสัญญาเช่า ป้ายยังไม่มีวันหมดอายุ'}</div>` : r.differ ? html`<div class="small">สัญญาเช่าสิ้นสุด ${r.u.lease_end}</div>` : ''}</td>
          <td class="nowrap">${left(r)}</td></tr>`)}
      </table></div></div>` : ''; })}
    <p class="small">คลิกแถวเพื่อเปิดห้องนั้น ต่ออายุป้ายโดยแก้วันหมดอายุป้าย หรือเปลี่ยนสถานะป้ายเมื่อผู้เช่าย้ายออก</p></div>`;
}
// ข้อมูลที่ต้องแก้ (review A9, P, 18 Dec 2026): records that break a rule or that guard phones read wrongly. Read
// only. Each row says what is wrong and opens the unit, where the office fixes it by hand.
// Records that contradict each other (test script v21, P, 19 Dec 2026). The script works them out, the office marks
// each one ตรวจแล้ว with an outcome. Listed first under ข้อมูลที่ต้องแก้, on the room page, and in a pop-up when new.
const REVIEW_KINDS = [
  ['rv_seen_now_registered', 'ตรวจทาน: ทะเบียนที่เคยพบว่าไม่มีป้าย ตอนนี้ลงไว้กับป้ายแล้ว'],
  ['rv_plate_two_tags', 'ตรวจทาน: ทะเบียนเดียวกันบนป้ายที่ใช้งานหลายใบ'],
  ['rv_unit_two_primary', 'ตรวจทาน: ห้องเดียวมีรถคันหลักใช้งานมากกว่า 1 คัน'],
  ['rv_check_plate_other_tag', 'ตรวจทาน: ตรวจป้ายแล้วรถเป็นของป้ายอื่น (ป้ายอาจสลับกัน)'],
  ['rv_vio_plate_other_tag', 'ตรวจทาน: ความผิดบันทึกกับป้ายหนึ่ง แต่ทะเบียนที่พบเป็นของอีกห้อง'],
  ['rv_dead_tag_scanned', 'ตรวจทาน: ป้ายที่ยกเลิก สูญหาย หรือยังไม่ออก แต่ยังถูกสแกน'],
  ['rv_plate_many_rooms', 'ตรวจทาน: ทะเบียนเดียวกันอยู่ในประวัติของหลายห้อง'],
  ['rv_or_without_primary', 'ตรวจทาน: ป้ายส้มใช้งาน แต่ห้องไม่มีป้าย CO หรือ MO'],
  ['rv_owner_room_tenant_tag', 'ตรวจทาน: ห้องเจ้าของร่วมที่ยังมีป้ายผู้เช่าใช้งาน'],
  ['rv_tag_no_room', 'ตรวจทาน: ป้ายที่ใช้งานหรือรอรับแต่ไม่มีห้อง'],
];
const FIX_KINDS = [
  ...REVIEW_KINDS,
  ['tenant_no_expiry', 'ป้ายผู้เช่ายังไม่มีวันหมดอายุ ทั้งที่ห้องมีวันสิ้นสุดสัญญาเช่า'],
  ['bad_date', 'วันที่ที่โทรศัพท์ รปภ. อ่านไม่ได้'],
  ['no_plate', 'ป้ายที่ออกแล้วแต่ไม่มีทะเบียนรถ'],
  ['owner_tenant_data', 'ห้องเจ้าของร่วมที่ยังมีข้อมูลผู้เช่าค้างอยู่'],
  ['tenant_owner_tag', 'ห้องผู้เช่าที่ยังมีป้ายเจ้าของร่วม (CO, MO) ใช้อยู่'],
  ['item_closed_date', 'งานติดตามที่เปิดอยู่แต่มีวันปิดเรื่องค้างอยู่'],
  ['expired_status', 'ป้ายที่ตั้งสถานะเป็นหมดอายุ'],
  ['old_returned', 'ป้ายที่ยังใช้สถานะคืนแล้วแบบเดิม'],
  ['plate_on_tag', 'ทะเบียนในประวัติที่ตอนนี้อยู่บนป้าย'],
  ['tag_person', 'ป้ายที่ยังเก็บชื่อ เบอร์ หรือวันสิ้นสุดสัญญาเช่าไว้เอง'],
];
const DATE_TH = { lease_end: 'สิ้นสุดสัญญาเช่า', issue_date: 'วันที่ออกป้าย', expiry_date: 'วันหมดอายุป้าย', parking_rent_start: 'วันเริ่มสัญญาเช่าจอด', second_vehicle_fee_paid_through: 'ชำระค่าเช่าจอดถึง', removed_on: 'วันที่ถอดออก', returned_on: 'วันที่คืนป้าย' };
function fixList(data) {
  const out = [], unitOf = unitMap(data), add = (kind, text, room, serial) => out.push({ kind, text, room: room || '', serial: serial || '' });
  const badDate = v => String(v || '').trim() && !phoneDate(v);
  data.tags.forEach(t => {
    const u = unitOf[t.room_no], st = (t.tag_status || '').trim();
    if (t.room_no && held(t) && /^(CR|MR)/.test(t.serial) && !String(t.expiry_date || '').trim() && u && String(u.lease_end || '').trim())
      add('tenant_no_expiry', 'ป้ายผู้เช่าไม่มีวันหมดอายุ สัญญาเช่าสิ้นสุด ' + u.lease_end + ' รปภ. จะเห็นว่าใช้ได้ถึงสิ้นปีป้าย', t.room_no, t.serial);
    ['issue_date', 'expiry_date', 'parking_rent_start', 'returned_on'].forEach(k => { if (badDate(t[k])) add('bad_date', DATE_TH[k] + ' "' + t[k] + '" อ่านไม่ได้', t.room_no, t.serial); });
    // A ป้ายแดง car has no permanent plate yet, so it is not listed here.
    if (t.room_no && held(t) && !String(t.plate_number || t.plate || '').trim() && t.plate_temporary !== 'ใช่') add('no_plate', 'ป้าย' + st + ' แต่ไม่มีหมวดอักษรและเลขทะเบียน', t.room_no, t.serial);
    if (u && u.resident_type === TENANT && held(t) && /^(CO|MO)/.test(t.serial)) add('tenant_owner_tag', 'ห้องนี้เป็นห้องผู้เช่า แต่ป้ายเจ้าของร่วม ' + t.serial + ' ยัง' + st, t.room_no, t.serial);
    if (st === 'คืนแล้ว') add('old_returned', 'สถานะคืนแล้วแบบเดิม เปลี่ยนเป็นยกเลิก แล้วติ๊กได้ป้ายคืนพร้อมวันที่คืน', t.room_no, t.serial);
    if (st === 'หมดอายุ') add('expired_status', 'สถานะหมดอายุ โทรศัพท์ รปภ. ไม่อ่านสถานะนี้ ใส่วันหมดอายุป้ายและเลือกสถานะที่ตรงกับป้ายจริง' + (u && u.common_fee_status === ARREARS ? ' (ห้องค้างส่วนกลาง ตอนนี้ รปภ. เห็นระงับสิทธิ์จอด)' : ''), t.room_no, t.serial);
  });
  data.units.forEach(u => {
    if (badDate(u.lease_end)) add('bad_date', DATE_TH.lease_end + ' "' + u.lease_end + '" อ่านไม่ได้', u.room_no, '');
    const left = [['tenant_first_name', 'ชื่อ'], ['tenant_last_name', 'นามสกุล'], ['tenant_phone', 'เบอร์'], ['lease_end', 'วันสิ้นสุดสัญญาเช่า']].filter(([k]) => String(u[k] || '').trim()).map(x => x[1]);
    if (u.resident_type === OWNER && left.length) add('owner_tenant_data', 'ผู้อยู่อาศัยเป็นเจ้าของร่วม แต่ยังมี' + left.join(' ') + 'ของผู้เช่าค้างอยู่', u.room_no, '');
  });
  data.plates.forEach(p => { if (badDate(p.removed_on)) add('bad_date', 'ทะเบียน ' + plateText(p) + ': ' + DATE_TH.removed_on + ' "' + p.removed_on + '" อ่านไม่ได้', p.room_no, ''); });
  data.items.forEach(i => { if (i.item_state !== 'ปิด' && String(i.closed_on || '').trim()) add('item_closed_date', 'งานติดตาม ' + i.item_id + ' (' + i.issue_type + ') เปิดอยู่ แต่มีวันปิดเรื่อง ' + i.closed_on, i.room_no, i.serial); });
  // Field clean-up step 3 (18 Dec 2026): the person on a ป้าย comes from its room. Old rows that still hold their own
  // name, phone, LINE or lease end are listed with what the room holds, and ย้ายไปที่ห้อง moves them (test script v15).
  (data.tag_person || []).forEach(t => {
    const u = unitOf[t.room_no], tenant = /^(CR|MR)/.test(t.serial), who = tenant ? 'ผู้เช่า' : 'เจ้าของ';
    const onTag = [t.resident_name && 'ชื่อ ' + t.resident_name, [t.phone, t.phone_2].filter(Boolean).length && 'โทร ' + [t.phone, t.phone_2].filter(Boolean).join(', '), t.line_id && 'LINE ' + t.line_id, t.lease_end && 'สิ้นสุดสัญญาเช่า ' + t.lease_end].filter(Boolean).join(' · ');
    const inRoom = !u ? 'ป้ายนี้ไม่มีห้อง' : [(tenant ? tenantName(u) : ownerName(u)) || 'ยังไม่มีชื่อ' + who, [u[(tenant ? 'tenant' : 'owner') + '_phone'], u[(tenant ? 'tenant' : 'owner') + '_phone_2']].filter(Boolean).join(', '), tenant && u.lease_end && 'สิ้นสุดสัญญาเช่า ' + u.lease_end].filter(Boolean).join(' · ');
    out.push({ kind: 'tag_person', text: 'บนป้าย: ' + onTag, room: t.room_no || '', serial: t.serial, move: !!u, inRoom: (u ? who + 'ในห้อง: ' : '') + inRoom });
  });
  (data.reviews || []).forEach(r => out.push({ kind: 'rv_' + r.kind, text: r.text, room: r.room || '', serial: r.serial || '', review: r.key }));
  plateRows(data).forEach(r => { if (r.kind === 'hist' && r.now) add('plate_on_tag', 'ทะเบียน ' + plateText(r) + ' ในประวัติ (' + r.plate_state + ') ตอนนี้อยู่บนป้าย ' + r.now.serial, r.room_no, r.now.serial); });
  return out;
}
// ย้ายไปที่ห้อง (field clean-up step 3): one ป้าย at a time, or all of them. The script fills only empty boxes of the
// room and keeps anything else in the room's หมายเหตุ, so nothing on the room is replaced.
async function moveTagPeople(list, reload, setMsg) {
  const many = list.length > 1;
  const a = await ask({ title: many ? 'ย้ายข้อมูลบนป้าย ' + list.length + ' ใบไปที่ห้อง?' : 'ย้ายข้อมูลบนป้าย ' + list[0].serial + ' ไปที่ห้อง?', ok: many ? 'ย้ายทั้งหมด' : 'ย้ายไปที่ห้อง',
    body: html`<p>ข้อมูลในห้องที่มีอยู่แล้วจะไม่ถูกแทนที่ ถ้าเป็นคนเดียวกับในห้อง ระบบเติมเฉพาะช่องที่ว่าง ถ้าเป็นคนละคน หรือวันที่ไม่ตรงกัน ระบบเก็บสิ่งที่อยู่บนป้ายไว้ในหมายเหตุของห้อง</p>
      <p>จากนั้นช่องชื่อ เบอร์ LINE และวันสิ้นสุดสัญญาเช่าบนป้ายจะว่าง ทั้งหน้านี้และโทรศัพท์ รปภ. ใช้ข้อมูลของห้องอยู่แล้ว</p>` });
  if (!a.ok) return;
  const done = [], bad = [];
  for (const r of list) { const j = await call({ action: 'moveTagPerson', serial: r.serial }); (j.ok ? done : bad).push(j.ok ? r.serial : r.serial + ' ' + errText(j.error, j)); }
  setMsg(bad.length ? { bad: true, text: 'ย้ายไม่สำเร็จ: ' + bad.join(', ') + (done.length ? ' (ย้ายแล้ว ' + done.join(', ') + ')' : '') } : { text: 'ย้ายข้อมูลบนป้าย ' + done.join(', ') + ' ไปที่ห้องแล้ว' });
  reload();
}
// ตรวจแล้ว on a record that contradicts another (test script v21): the outcome is picked from a set list.
async function markReviewed(r, outcomes, reload, setMsg) {
  const a = await ask({ title: 'บันทึกว่าตรวจแล้ว?', body: html`<p>${r.text}</p><p class="small">รายการนี้จะหายจากรายการตรวจทาน ถ้าข้อมูลเดียวกันยังขัดกันกับรายการอื่นอีก จะขึ้นเป็นรายการใหม่</p>`,
    reasons: outcomes, ok: 'บันทึกว่าตรวจแล้ว' });
  if (!a.ok) return;
  const j = await call({ action: 'markReview', review_key: r.review, outcome: a.reason });
  setMsg(j.ok ? { text: 'บันทึกว่าตรวจแล้ว: ' + a.reason } : { bad: true, text: 'บันทึกไม่สำเร็จ: ' + errText(j.error, j) });
  if (j.ok) reload();
}
function FixTab({ rows, openUnit, unitOf, ro, reload, outcomes }) {
  const [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const move = async list => { setBusy(true); try { await moveTagPeople(list, reload, setMsg); } finally { setBusy(false); } };
  return html`<div class="card" data-fix-list>
    <p class="small">แก้ได้โดยเปิดห้องแล้วแก้ข้อมูลห้องหรือป้าย เมื่อแก้แล้วรายการจะหายไปเอง</p>
    ${msg && html`<div class=${'msg ' + (msg.bad ? 'bad' : 'ok')} data-fix-msg>${msg.text}</div>`}
    ${!rows.length && html`<p>ไม่มีข้อมูลที่ต้องแก้</p>`}
    ${FIX_KINDS.map(([k, title]) => { const list = rows.filter(r => r.kind === k), movable = list.filter(r => r.move); return list.length ? html`<div key=${k} data-fix-group=${k}>
      <h3 style="margin:14px 0 6px"><span class="pill warn">${list.length}</span> ${title}</h3>
      ${k === 'tag_person' && html`<p class="small">ชื่อและเบอร์ของผู้ใช้ป้ายมาจากข้อมูลห้องเท่านั้น ข้อมูลที่ยังอยู่บนป้ายเหล่านี้เป็นของเดิม ย้ายไปเก็บที่ห้องได้ ข้อมูลในห้องจะไม่ถูกแทนที่</p>
        ${!ro && movable.length > 1 && html`<p><button class="primary" disabled=${busy} data-move-all onClick=${() => move(movable)}>ย้ายทั้งหมดไปที่ห้อง (${movable.length})</button></p>`}`}
      <div class="list"><table><tr><th>ต้องแก้อะไร</th><th>ห้อง</th><th>ป้าย</th><th></th></tr>
        ${list.map((r, i) => html`<tr key=${i} data-fix=${k}><td>${r.text}${r.inRoom ? html`<div class="small">${r.inRoom}</div>` : ''}</td><td class="nowrap">${r.room ? unitLabel(unitOf[r.room], r.room) : '—'}</td><td class="mono">${r.serial || ''}</td>
          <td class="nowrap">${r.review && !ro ? html`<button disabled=${busy} data-review=${r.review} onClick=${() => markReviewed(r, outcomes || [], reload, setMsg)}>ตรวจแล้ว</button> ` : ''}${r.move && !ro ? html`<button disabled=${busy} data-move-person=${r.serial} onClick=${() => move([r])}>ย้ายไปที่ห้อง</button> ` : ''}${r.room && unitOf[r.room] ? html`<button onClick=${() => openUnit(r.room)}>เปิดห้อง</button>` : ''}</td></tr>`)}
      </table></div></div>` : ''; })}
  </div>`;
}
// ค่าปรับนิติ (test script v22, 19 Dec 2026). P: "figure out where to add ค่าปรับนิติ for mistakes juristics made that cost
// money, such as issuing tags with wrong plate number or wrong type of tag, etc." then "Build it on test". A page under
// การชำระเงิน: one row per mistake, recorded and edited by the committee (their only write), the office sees it only.
// Changes in the edit log that may be mistakes are listed first, each with the room's edit history as evidence.
const FINE_BLANK = { date: '', room_no: '', serial: '', fine_type: '', amount_baht: '', fine_status: '', note: '', hint_key: '' };
const fineTone = st => st === 'เรียกเก็บแล้ว' ? 'ok' : st === 'แจ้งนิติแล้ว' ? 'warn' : /^ยกเลิก/.test(st) ? 'muted' : 'bad';
const baht = n => (+n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 }) + ' บาท';
async function showRoomLog(room, unitOf, focus) {
  const j = await call({ action: 'deskLog', room_no: room });
  const list = j.ok ? (j.log || []) : [];
  await ask({ title: 'ประวัติการแก้ไข ' + unitLabel(unitOf[room], room), info: true, wide: true, ok: 'ปิด', body: !j.ok ? html`<div class="msg bad">${errText(j.error, j)}</div>`
    : !list.length ? html`<p>ไม่มีการแก้ไขของห้องนี้ในประวัติ</p>`
    : html`<div class="list" data-fine-log><table><tr><th>เวลา</th><th>ผู้แก้</th><th>อะไร</th><th>ป้าย</th><th>รายละเอียด</th></tr>
      ${list.slice(0, 200).map((e, i) => html`<tr key=${i} style=${focus && e.at === focus ? 'background:#FFF3DC' : ''}><td class="nowrap">${e.at}</td><td>${e.name}</td><td>${ACTION_TH[e.action] || e.action}</td><td class="mono">${e.serial}</td><td class="small">${e.detail}</td></tr>`)}</table></div>` });
}
function FineForm({ data, unitOf, init, close, reload, saved }) {
  const [start] = useState(() => ({ ...FINE_BLANK, fine_status: data.fine_statuses[0], date: today(), ...init }));
  const [f, setF] = useState(start);
  const s = useSaver(reload);
  useDirty('fine:' + (init.fine_id || 'new'), JSON.stringify(f) !== JSON.stringify(start));
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const units = useMemo(() => data.units.slice().sort((a, b) => String(a.room_no).localeCompare(String(b.room_no), 'th', { numeric: true })), [data]);
  const sers = data.tags.filter(t => !f.room_no || t.room_no === f.room_no).map(t => t.serial);
  const other = f.fine_type === 'อื่น ๆ';
  const ready = f.fine_type && /^\d+(\.\d{1,2})?$/.test(String(f.amount_baht).replace(/,/g, '')) && (f.room_no || f.serial) && (!other || f.note.trim());
  const save = async () => { const j = await s.save({ action: 'saveFine', fine_id: init.fine_id || '', fields: f }, 'บันทึกแล้ว');
    if (j) saved(j.unchanged ? 'ไม่มีอะไรเปลี่ยน' : init.fine_id ? 'แก้ไข ' + init.fine_id + ' แล้ว' : 'บันทึกค่าปรับนิติ ' + j.fine_id + ' แล้ว'); };
  return html`<div class="card" data-fine-form>
    <h3 style="margin-top:0">${init.fine_id ? 'แก้ไข ' + init.fine_id : 'บันทึกค่าปรับนิติ'}</h3>
    ${init.hint_text && html`<p class="small">จากรายการที่ระบบพบ: ${init.hint_text}</p>`}
    <div class="grid">
      <label class="f">วันที่<input value=${f.date} onChange=${set('date')} placeholder="19 ธ.ค. 69" data-fine="date" /></label>
      <label class="f w2">ห้อง<select value=${f.room_no} onChange=${e => setF({ ...f, room_no: e.target.value, serial: '' })} data-fine="room_no"><option value="">— เลือกห้อง —</option>
        ${units.map(u => html`<option value=${u.room_no}>${unitLabel(u)}</option>`)}</select></label>
      <label class="f">เลขป้าย (ถ้ามี)<select value=${f.serial} onChange=${set('serial')} data-fine="serial"><option value="">—</option>${(f.serial && sers.indexOf(f.serial) < 0 ? [f.serial] : []).concat(sers).map(x => html`<option value=${x}>${x}</option>`)}</select></label>
      <label class="f w2">ประเภทความผิดพลาด<select value=${f.fine_type} onChange=${set('fine_type')} data-fine="fine_type"><option value="">— เลือก —</option>${data.fine_types.map(x => html`<option value=${x}>${x}</option>`)}</select></label>
      <label class="f">จำนวนเงิน (บาท)<input inputmode="decimal" value=${f.amount_baht} onChange=${set('amount_baht')} data-fine="amount_baht" /></label>
      <label class="f">สถานะ<select value=${f.fine_status} onChange=${set('fine_status')} data-fine="fine_status">${data.fine_statuses.map(x => html`<option value=${x}>${x}</option>`)}</select></label>
      <label class="f w4">รายละเอียด${other ? ' (ต้องมี)' : ' (ถ้ามี)'}<input value=${f.note} onChange=${set('note')} maxlength="200" data-fine="note" /></label>
    </div>
    <div class="actions"><button class="primary" disabled=${s.busy || !ready} onClick=${save} data-fine-save>บันทึก</button><button onClick=${close}>ยกเลิก</button>
      ${f.room_no && html`<button onClick=${() => showRoomLog(f.room_no, unitOf)}>ดูประวัติการแก้ไขของห้องนี้</button>`}</div>
    <${Msg} m=${s.msg} /></div>`;
}
function FinesTab({ data, unitOf, openUnit, reload }) {
  const can = !!(session.user && session.user.role === 'committee');
  const [form, setForm] = useState(null), [msg, setMsg] = useState(null), [st, setSt] = useState('');
  const fines = (data.fines || []).slice().reverse(), hints = data.fine_hints || [];
  if (!data.fine_types) return html`<div class="card"><p>หน้านี้ต้องใช้สคริปต์รุ่นใหม่ (ทดสอบ v22)</p></div>`;
  const live = fines.filter(x => !/^ยกเลิก/.test(x.fine_status));
  const sum = pred => live.filter(pred).reduce((n, x) => n + (+String(x.amount_baht).replace(/,/g, '') || 0), 0);
  const list = fines.filter(x => !st || x.fine_status === st);
  const dismiss = async h => {
    const a = await ask({ title: 'ไม่ใช่ความผิดพลาดของนิติ?', body: html`<p>${h.text}</p><p class="small">รายการนี้จะหายจากรายการที่ระบบพบ</p>`, ok: 'ไม่ใช่ความผิด' });
    if (!a.ok) return;
    const j = await call({ action: 'dismissFineHint', hint_key: h.key });
    setMsg(j.ok ? { text: 'ซ่อนรายการแล้ว' } : { bad: true, text: 'บันทึกไม่สำเร็จ: ' + errText(j.error, j) }); if (j.ok) reload();
  };
  const fromHint = h => { setMsg(null); setForm({ room_no: h.room || '', serial: h.serial || '', fine_type: h.fine_type || '', date: String(h.at || '').split(' ').slice(0, 3).join(' '), hint_key: h.key, hint_text: h.text }); };
  return html`<div data-fines>
    <div class="card"><p class="small" style="margin-top:0">ความผิดพลาดของสำนักงานนิติฯ ที่ทำให้เสียเงิน เช่น ออกป้ายผิดทะเบียนหรือผิดประเภท ${can ? 'กรรมการบันทึกและแก้ไขได้' : 'กรรมการเป็นผู้บันทึก สำนักงานดูได้อย่างเดียว'}</p>
      <div class="actions" style="flex-wrap:wrap"><span><b>${baht(sum(x => x.fine_status !== 'เรียกเก็บแล้ว'))}</b> ยังไม่เรียกเก็บ</span><span class="small">· เรียกเก็บแล้ว ${baht(sum(x => x.fine_status === 'เรียกเก็บแล้ว'))}</span>
        ${can && !form && html`<button class="primary" style="margin-left:auto" onClick=${() => setForm({})} data-fine-new>+ บันทึกค่าปรับนิติ</button>`}</div>
      ${msg && html`<div class=${'msg ' + (msg.bad ? 'bad' : 'ok')} data-fine-msg>${msg.text}</div>`}</div>
    ${form && html`<${FineForm} key=${form.fine_id || form.hint_key || 'new'} data=${data} unitOf=${unitOf} init=${form} close=${() => setForm(null)} reload=${reload} saved=${t => { setForm(null); setMsg({ text: t }); }} />`}
    ${hints.length ? html`<div class="card" data-fine-hints><h3 style="margin-top:0"><span class="pill warn">${hints.length}</span> การแก้ไขที่อาจเป็นความผิดพลาดของนิติ ควรดู</h3>
      <p class="small">ระบบหาจากประวัติการแก้ไข: แก้ทะเบียนบนป้ายไม่เกิน 2 ตัวอักษร ย้ายป้ายไปอีกห้อง และยกเลิกป้ายแล้วออกป้ายใหม่ให้ห้องเดิมภายใน 30 วัน</p>
      <div class="list"><table><tr><th>เมื่อ</th><th>สิ่งที่พบ</th><th>ห้อง</th><th></th></tr>
        ${hints.map(h => html`<tr key=${h.key} data-fine-hint=${h.kind}><td class="nowrap small">${h.at}</td><td>${h.text}</td><td class="nowrap">${h.room ? unitLabel(unitOf[h.room], h.room) : '—'}</td>
          <td class="nowrap">${h.room ? html`<button onClick=${() => showRoomLog(h.room, unitOf, h.at)}>ประวัติ</button> ` : ''}${can ? html`<button onClick=${() => fromHint(h)} data-fine-from-hint>บันทึกเป็นค่าปรับ</button> <button onClick=${() => dismiss(h)} data-fine-dismiss>ไม่ใช่ความผิด</button>` : ''}</td></tr>`)}</table></div></div>` : ''}
    <div class="card"><div class="filters"><select value=${st} onChange=${e => setSt(e.target.value)}><option value="">ทุกสถานะ</option>${data.fine_statuses.map(x => html`<option value=${x}>${x}</option>`)}</select></div>
      ${!list.length ? html`<p>ยังไม่มีค่าปรับนิติ</p>` : html`<div class="list"><table><tr><th>เลขที่</th><th>วันที่</th><th>ห้อง</th><th>ป้าย</th><th>ประเภท</th><th>จำนวนเงิน</th><th>สถานะ</th><th>รายละเอียด</th><th>บันทึกโดย</th><th></th></tr>
        ${list.map(x => html`<tr key=${x.fine_id} data-fine-row=${x.fine_id}><td class="mono">${x.fine_id}</td><td class="nowrap">${x.date}</td><td class="nowrap">${x.room_no ? unitLabel(unitOf[x.room_no], x.room_no) : '—'}</td><td class="mono">${x.serial}</td>
          <td>${x.fine_type}</td><td class="nowrap" style="text-align:right">${baht(String(x.amount_baht).replace(/,/g, ''))}</td><td><span class=${'pill ' + fineTone(x.fine_status)}>${x.fine_status}</span></td><td class="small">${x.note}</td>
          <td class="small">${x.recorded_by}<div>${x.recorded_at}</div>${x.updated_at ? html`<div>แก้ไข ${x.updated_at}</div>` : ''}</td>
          <td class="nowrap">${x.room_no ? html`<button onClick=${() => showRoomLog(x.room_no, unitOf)}>ประวัติ</button> ` : ''}${can ? html`<button onClick=${() => setForm({ ...x })} data-fine-edit=${x.fine_id}>แก้ไข</button>` : ''}</td></tr>`)}</table></div>`}</div>
  </div>`;
}
// Violations as a report table (17 Dec 2026). Photos come one violation at a time (vioReport, test script v12).
function vioCols(tagRoom, unitOf) {
  return [
    { k: 'violation_id', label: 'เลขที่', get: v => v.violation_id, on: true, mono: true, w: 10 },
    { k: 'datetime', label: 'วัน-เวลาที่พบ', get: v => v.datetime || '', on: true, w: 16 },
    { k: 'serial', label: 'เลขป้าย', get: v => v.serial || '', on: true, mono: true, w: 9 },
    { k: 'unit', label: 'ห้อง', get: v => tagRoom[v.serial] ? unitLabel(unitOf[tagRoom[v.serial]], tagRoom[v.serial]) : '', on: true, w: 16 },
    { k: 'type', label: 'ประเภทความผิด', get: v => v.type || '', on: true, w: 24 },
    { k: 'notes', label: 'รายละเอียด', get: v => v.notes || '', on: true, w: 40, wrap: true, cell: v => withPlatePills(v.notes || '') },
    { k: 'reported_by', label: 'ผู้รายงาน', get: v => v.reported_by || '', w: 16 },
    { k: 'resolved', label: 'ปิดเรื่องแล้ว', get: v => yes(v.resolved) ? 'ใช่' : 'ไม่', on: true, w: 9 },
    { k: 'close_note', label: 'บันทึกการปิดเรื่อง', get: v => v.close_note || '', w: 28, wrap: true },
    { k: 'closed_at', label: 'ปิดเมื่อ', get: v => v.closed_at || '', w: 16 },
    { k: 'closed_by', label: 'ปิดโดย', get: v => v.closed_by || '', w: 16 },
    { k: 'photo_count', label: 'จำนวนรูป', get: v => v.photo_count ? String(v.photo_count) : '', w: 8 },
  ];
}
const vioPhotos = async v => { const j = await call({ action: 'vioReport', violation_id: v.violation_id }); if (!j.ok) throw new Error(errText(j.error, j)); return { photos: j.photos || [], fields: {} }; };
function ViosTab({ data, ro, reload, openUnit, unitOf, scriptV }) {
  const [state, setState] = useState('open'), [kind, setKind] = useState(''), [q, setQ] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [view, setView] = useState('cards');
  const tagRoom = Object.fromEntries(data.tags.map(t => [t.serial, t.room_no]));
  const all = data.vios || [];
  const nCases = all.filter(isNoTagCase).length, nNoPlate = all.filter(v => noPlateOf(v)).length;
  const qk = q.trim().toLowerCase(), qp = plateKey(q);
  const list = all.filter(v => !state || (state === 'open') !== yes(v.resolved))
    .filter(v => !kind || (kind === 'np' ? !!noPlateOf(v) : isNoTagCase(v)))
    .filter(v => inRange(v.datetime, from, to))
    .filter(v => !qk || [v.violation_id, v.serial, v.type, v.notes, v.reported_by, v.datetime].some(x => String(x || '').toLowerCase().includes(qk)) || (qp.length >= 3 && plateKey(v.notes).includes(qp)))
    .slice().reverse();
  // Counts by kind and color for the no-plate cases shown, so the office sees at a glance what keeps turning up.
  const np = kind ? list.map(noPlateOf).filter(Boolean) : [];
  const count = key => Object.entries(np.reduce((m, c) => (m[c[key]] = (m[c[key]] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(' · ');
  return html`<div class="card">
    <div class="filters"><select value=${state} onChange=${e => setState(e.target.value)}><option value="open">ยังไม่ปิด</option><option value="closed">ปิดเรื่องแล้ว</option><option value="">ทั้งหมด</option></select>
      <select value=${kind} onChange=${e => setKind(e.target.value)} data-vio-kind-filter><option value="">ทุกเรื่อง</option><option value="nt">รถไม่มีป้าย หรือไม่มีทะเบียน (${nCases})</option><option value="np">รถไม่มีทะเบียนและไม่มีป้าย (${nNoPlate})</option></select>
      <input placeholder="ค้นหา เลขที่ ป้าย ทะเบียน หรือรายละเอียด" value=${q} onInput=${e => setQ(e.target.value)} style="max-width:280px" data-vio-search />
      <${DateRange} label="วันที่พบ" from=${from} to=${to} setFrom=${setFrom} setTo=${setTo} />
      <span class="small">${list.length} รายการ</span><span class="sp"></span>
      <span class="seg" data-vio-view><button class=${view === 'cards' ? 'on' : ''} onClick=${() => setView('cards')}>ทีละเรื่อง</button><button class=${view === 'table' ? 'on' : ''} onClick=${() => setView('table')}>ตารางและรายงาน</button></span></div>
    ${kind && +scriptV < NO_TAG_LIST_SCRIPT_V ? html`<div class="msg warn">สคริปต์ฐานข้อมูลยังเป็นเวอร์ชัน ${scriptV || '?'} เรื่องรถไม่มีป้ายบันทึกได้ แต่จะแสดงในรายการนี้เมื่อ deploy สคริปต์เวอร์ชัน ${NO_TAG_LIST_SCRIPT_V}</div>` : ''}
    ${np.length ? html`<div class="small" style="margin:4px 0 8px" data-vio-np-summary>รถไม่มีทะเบียนและไม่มีป้ายในรายการนี้ ${np.length} คัน: ${count('kind')}<br />สี: ${count('color')}</div>` : ''}
    ${!ro && html`<${VioForm} data=${data} reload=${reload} unitOf=${unitOf} />`}
    ${view === 'table' ? html`<${RecordTable} id="vios" rows=${list} cols=${vioCols(tagRoom, unitOf)} keyOf=${v => v.violation_id} enrich=${vioPhotos} photoLabel="รูป"
      title=${'รายงานความผิด' + (state === 'open' ? ' ที่ยังไม่ปิด' : state === 'closed' ? ' ที่ปิดแล้ว' : '') + rangeText(from, to)} by=${session.user && session.user.name}
      onOpen=${v => tagRoom[v.serial] && openUnit(tagRoom[v.serial])} note="ใหม่สุดอยู่บน คลิกแถวเพื่อเปิดห้องของป้ายนั้น ติ๊กช่องหน้าแถวแล้วกดสร้างรายงาน ปิดเรื่องได้ที่มุมมองทีละเรื่อง" />`
    : list.length ? list.map(v => html`<div key=${v.violation_id}><${VioRow} v=${v} ro=${ro} reload=${reload} unit=${unitOf[tagRoom[v.serial]]} />
      ${tagRoom[v.serial] && html`<div class="small" style="margin:-4px 0 8px"><a href="#" onClick=${e => { e.preventDefault(); openUnit(tagRoom[v.serial]); }}>เปิด ${unitLabel(unitOf[tagRoom[v.serial]], tagRoom[v.serial])}</a></div>`}</div>`) : html`<p class="small">ไม่มี</p>`}
  </div>`;
}
// ── Daily review (P, 17 Dec 2026: "what we observed/did/update today ... so staff can review what they have done that
// day and have a chance to correct, reclassify, attach or change photos, etc before they leave for the day. then
// generate a daily report for the building manager and staff on duty the next day"). One day on one page:
// violations found or changed, follow-ups opened or worked on, registry changes, scans and photos sent to the
// library, with a filter for who did it. Violations and follow-ups are fixed right here (type, details, photos,
// answer, close). Registry changes and scans open their unit, library photos open the photo viewer. The daily report
// is printed or downloaded from here, with a handover note that is not saved anywhere.
// No script change: the page reads deskData, deskLog, scans and the photo library, so it sees the newest 1,500
// changes and 500 scans. That covers recent days in full, and the page says when an older day may be cut short.
const ymd = d => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
const REG_ACTIONS = ['edit', 'edit_unit', 'edit_plate', 'edit_scan', 'remove', 'remove_record', 'restore_record', 'add_serials', 'backup', 'restore_backup', 'pin_wrong'];
const logHead = e => String(e.detail || '').split(' | ')[0].trim();
const nameOf = v => String(v || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
// The change, as one line of plain text (for the report): field labels as on this page, old → new.
const logText = e => String(e.detail || '').split(' | ').filter(Boolean).map((p, i) => {
  const m = p.match(/^(?:(\S+) )?(\w+): "([\s\S]*)" → "([\s\S]*)"$/);
  if (m) return SKIP_FIELDS.indexOf(m[2]) >= 0 ? '' : (m[1] ? m[1] + ' ' : '') + (FIELD_TH[m[2]] || m[2]) + ': ' + (m[3] || '(ว่าง)') + ' → ' + (m[4] || '(ว่าง)');
  return i === 0 && ['edit_unit', 'edit_plate'].indexOf(e.action) >= 0 && /^\d+$/.test(p.trim()) ? '' : p;
}).filter(Boolean).join(' · ');
const scanIssue = r => r.result !== 'ผ่าน' || r.plate_result === 'ไม่ตรง' || +r.offenses > 0;
const scanPhotos = async r => { const j = await call({ action: 'scanReport', scan_id: r.scan_id }); if (!j.ok) throw new Error(errText(j.error, j)); return { photos: j.photos || [], fields: {} }; };
// Everything of one day (k = 20261217), and who took part in each record.
function dayView(k, data, log, scans, photos) {
  const on = v => dayKey(v) === k;
  const add = (m, id, n) => { n = nameOf(n); (m[id] = m[id] || new Set()); if (n) m[id].add(n); };
  const L = log.filter(e => on(e.at)), vT = {}, iT = {};
  L.forEach(e => { if (e.action === 'edit_violation' || e.action === 'close_violation') add(vT, logHead(e), e.name); if (e.action === 'edit_item') add(iT, logHead(e), e.name); });
  (data.vios || []).forEach(v => { if (on(v.datetime)) add(vT, v.violation_id, v.reported_by); if (on(v.closed_at)) add(vT, v.violation_id, v.closed_by); });
  data.items.forEach(i => { if (on(i.opened_on)) add(iT, i.item_id, ''); if (on(i.closed_on)) add(iT, i.item_id, i.closed_by); });
  return {
    vios: (data.vios || []).filter(v => vT[v.violation_id]).map(v => ({ v, who: [...vT[v.violation_id]], isNew: on(v.datetime) })).reverse(),
    items: data.items.filter(i => iT[i.item_id]).map(i => ({ i, who: [...iT[i.item_id]], isNew: on(i.opened_on) })),
    reg: L.filter(e => REG_ACTIONS.indexOf(e.action) >= 0),
    scans: scans.filter(r => on(r.datetime)),
    photos: photos.filter(p => on(p.taken_at)),
  };
}
// Type and details of a violation, and its photos: see them, take some out, add from this computer or the library.
function VioFix({ v, reload }) {
  const [f, setF] = useState({ type: v.type || '', notes: v.notes || '' });
  useEffect(() => setF({ type: v.type || '', notes: v.notes || '' }), [v.type, v.notes]);
  const s = useSaver(reload);
  const [ph, setPh] = useState(null), [picking, setPicking] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null);
  const changed = f.type !== (v.type || '') || f.notes !== (v.notes || '');
  useDirty('vio:fix:' + v.violation_id, changed || !!(ph && ph.changed));
  const types = VIO_TYPES.indexOf(v.type) < 0 && v.type ? [v.type].concat(VIO_TYPES) : VIO_TYPES;
  const saveText = () => s.save({ action: 'updateViolation', violation_id: v.violation_id, serial: v.serial, fields: { type: f.type, notes: f.notes.trim() } }, 'แก้ไขความผิด ' + v.violation_id + ' แล้ว');
  const openPhotos = async () => {
    setBusy(true); setMsg(null);
    const j = await call({ action: 'vioReport', violation_id: v.violation_id }).catch(() => ({ ok: false }));
    setBusy(false);
    if (!j.ok) return setMsg({ ok: false, text: errText(j.error) });
    setPh({ list: (j.photos || []).map((src, n) => ({ src, name: 'รูปเดิม ' + (n + 1) })), changed: false });
  };
  const addFiles = async files => {
    const room = VIO_MAX_PHOTOS - ph.list.length, out = [];
    for (const x of [...files].filter(x => /^image\//.test(x.type)).slice(0, room)) { try { out.push({ src: await shrinkFile(x), name: x.name }); } catch (e) { setMsg({ ok: false, text: 'เปิดรูป ' + x.name + ' ไม่ได้' }); } }
    setPh({ list: ph.list.concat(out), changed: true });
  };
  const fromLib = async sel => {
    setPicking(false); setBusy(true);
    const out = [];
    for (const x of sel) { const src = await PL.libFull(x.photo_id); if (src) out.push({ src, name: 'คลังรูป ' + x.photo_id }); }
    setBusy(false);
    setPh({ list: ph.list.concat(out).slice(0, VIO_MAX_PHOTOS), changed: true });
  };
  const savePhotos = async () => {
    setBusy(true); setMsg(null);
    const j = await call({ action: 'replaceVioPhotos', violation_id: v.violation_id, photos_b64: ph.list.map(p => p.src.split(',').pop()) }).catch(() => ({ ok: false }));
    setBusy(false);
    if (!j.ok) return setMsg({ ok: false, text: errText(j.error, j) });
    forget('vios'); forget('dayvios'); setPh(null); setMsg({ ok: true, text: 'บันทึกรูป ' + j.count + ' รูปแล้ว รูปเดิมยังเก็บไว้ใน Drive' }); toast('บันทึกรูปของ ' + v.violation_id + ' แล้ว');
    await reload();
  };
  return html`<details style="margin:-4px 0 10px" data-vio-fix=${v.violation_id}><summary style="cursor:pointer" class="small">แก้ประเภท รายละเอียด หรือรูปของ ${v.violation_id}</summary>
    <div class="grid" style="margin-top:6px">
      <label class="f w2">ประเภทความผิด<select value=${f.type} onChange=${e => setF({ ...f, type: e.target.value })} data-vio-fix-type>${types.map(t => html`<option value=${t}>${t}</option>`)}</select></label>
      <label class="f w4">รายละเอียด<input value=${f.notes} onChange=${e => setF({ ...f, notes: e.target.value })} data-vio-fix-notes /></label></div>
    <div class="actions"><button disabled=${s.busy || !changed} onClick=${saveText}>บันทึกประเภทและรายละเอียด</button></div>
    <${Msg} m=${s.msg} />
    ${!ph ? html`<div class="actions"><button disabled=${busy} onClick=${openPhotos} data-vio-fix-photos>${busy ? 'กำลังโหลดรูป…' : 'ดูและเปลี่ยนรูป (' + (v.photo_count || 0) + ' รูป)'}</button></div>`
    : html`<div style="margin-top:6px" data-vio-fix-box>
      ${+v.photo_count > 4 && html`<div class="msg warn">เรื่องนี้มี ${v.photo_count} รูป แสดงได้ 4 รูป ถ้าบันทึก รูปที่ไม่ได้แสดงจะไม่อยู่ในเรื่องนี้แล้ว (ไฟล์ยังอยู่ใน Drive)</div>`}
      <div style="display:flex;flex-wrap:wrap;gap:10px">${ph.list.map((p, n) => html`<div key=${n} style="width:128px" data-vio-fix-photo>
        <img src=${p.src} alt=${p.name} style="height:96px;width:128px;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.18)" />
        <div class="small">${p.name}</div><button style="padding:2px 8px" onClick=${() => setPh({ list: ph.list.filter((_, x) => x !== n), changed: true })}>เอาออก</button></div>`)}</div>
      <div class="actions" style="margin-top:6px">
        ${ph.list.length < VIO_MAX_PHOTOS && html`<label class="file-btn"><input type="file" accept="image/*" multiple hidden onChange=${e => { addFiles(e.target.files); e.target.value = ''; }} data-vio-fix-upload />อัปโหลดรูปจากเครื่อง</label>
          <button disabled=${busy} onClick=${() => setPicking(true)}>เลือกจากคลังรูป</button>`}
        <span class="sp"></span><button onClick=${() => setPh(null)}>ยกเลิก</button>
        <button class="primary" disabled=${busy || !ph.changed || ph.list.length < VIO_MIN_PHOTOS} onClick=${savePhotos} data-vio-fix-save>${busy ? 'กำลังบันทึก…' : 'บันทึกรูปชุดนี้'}</button></div>
      <div class="small">ต้องมีอย่างน้อย ${VIO_MIN_PHOTOS} รูป ไม่เกิน ${VIO_MAX_PHOTOS} รูป รูปชุดนี้จะแทนรูปเดิมของเรื่องนี้</div>
      ${picking && html`<${PL.PickMany} hint=${{ serial: v.serial }} unitOf=${{}} max=${VIO_MAX_PHOTOS - ph.list.length} chosen=${[]} onDone=${fromLib} close=${() => setPicking(false)} />`}
    </div>`}
    <${Msg} m=${msg} />
  </details>`;
}
// Move a follow-up to another issue (reclassify). The rest (answer, photos, close) is in ItemRow.
function ItemFix({ item, lists, reload }) {
  const [t, setT] = useState(item.issue_type || '');
  useEffect(() => setT(item.issue_type || ''), [item.issue_type]);
  const s = useSaver(reload);
  return html`<div class="actions" style="margin:-4px 0 10px" data-item-fix=${item.item_id}><span class="small">เปลี่ยนเรื่องของ ${item.item_id}</span>
    <select value=${t} onChange=${e => setT(e.target.value)} style="max-width:280px">${t && lists.priorities.indexOf(t) < 0 ? html`<option value=${t}>${t} (เรื่องเดิม)</option>` : ''}${lists.priorities.map(p => html`<option value=${p}>${p}</option>`)}</select>
    <button disabled=${s.busy || !t || t === (item.issue_type || '')} onClick=${() => s.save({ action: 'saveOpenItem', fields: { item_id: item.item_id, issue_type: t } }, 'เปลี่ยนเรื่องเป็น ' + t + ' แล้ว')}>บันทึกเรื่อง</button>
    <${Msg} m=${s.msg} /></div>`;
}
const vioRoom = (v, tagRoom) => tagRoom[v.serial] || '';
function daySections(dv, unitOf, tagRoom) {
  const U = r => r ? unitLabel(unitOf[r], r) : '';
  const vState = v => yes(v.resolved) ? 'ปิดแล้ว' + (v.close_note ? ': ' + v.close_note : '') : 'ยังไม่ปิด';
  const openV = dv.vios.filter(x => !yes(x.v.resolved)), openI = dv.items.filter(x => x.i.item_state !== 'ปิด');
  return [
    { k: 'hand', title: 'ส่งต่อเวรถัดไป: เรื่องของวันนี้ที่ยังไม่ปิด', cols: [{ label: 'เรื่อง', w: 12 }, { label: 'เลขที่', w: 10 }, { label: 'ห้อง', w: 16 }, { label: 'รายละเอียด', w: 60 }],
      rows: openV.map(({ v }) => ['ความผิด', v.violation_id, U(vioRoom(v, tagRoom)), v.type + (v.serial ? ' · ป้าย ' + v.serial : '') + (v.notes ? ' · ' + v.notes : '')])
        .concat(openI.map(({ i }) => ['งานติดตาม', i.item_id, U(i.room_no), i.issue_type + ': ' + i.question + (i.answer ? ' · คำตอบ: ' + i.answer : '')])) },
    { k: 'vios', title: 'ความผิด', cols: [{ label: 'วัน-เวลา', w: 16 }, { label: 'เลขที่', w: 10 }, { label: 'ประเภท', w: 26 }, { label: 'ป้าย', w: 9 }, { label: 'ห้อง', w: 16 }, { label: 'รายละเอียด', w: 40 }, { label: 'ผู้รายงาน', w: 14 }, { label: 'สถานะ', w: 24 }],
      rows: dv.vios.map(({ v }) => [v.datetime, v.violation_id, v.type, v.serial || 'ไม่มีป้าย', U(vioRoom(v, tagRoom)), v.notes || '', v.reported_by || '', vState(v)]) },
    { k: 'items', title: 'งานติดตาม', cols: [{ label: 'เลขที่', w: 9 }, { label: 'ห้อง', w: 16 }, { label: 'เรื่อง', w: 22 }, { label: 'ประเด็น', w: 34 }, { label: 'คำตอบ', w: 34 }, { label: 'สถานะ', w: 8 }, { label: 'ผู้ทำ', w: 18 }],
      rows: dv.items.map(({ i, who }) => [i.item_id, U(i.room_no), i.issue_type, i.question, i.answer || '', i.item_state, who.join(', ')]) },
    { k: 'reg', title: 'การแก้ไขทะเบียน', cols: [{ label: 'เวลา', w: 16 }, { label: 'ผู้แก้ไข', w: 14 }, { label: 'เรื่อง', w: 16 }, { label: 'ห้อง', w: 16 }, { label: 'ป้าย', w: 9 }, { label: 'รายละเอียด', w: 60 }],
      rows: dv.reg.map(e => [e.at, e.name, ACTION_TH[e.action] || e.action, e.rooms.map(U).join(', '), e.serial, logText(e)]) },
    { k: 'scans', title: 'การสแกนที่มีเรื่อง', cols: [{ label: 'วัน-เวลา', w: 16 }, { label: 'ป้าย', w: 9 }, { label: 'ห้อง', w: 16 }, { label: 'ผล', w: 18 }, { label: 'ตรวจทะเบียน', w: 10 }, { label: 'ความผิด', w: 24 }, { label: 'ผู้สแกน', w: 14 }],
      rows: dv.scans.filter(scanIssue).map(r => [r.datetime, r.serial, U(r.room_no), SCAN_RESULT(r), r.plate_result || '', r.violation_types || '', r.scanned_by || '']) },
    { k: 'photos', title: 'รูปในคลังที่ยังไม่ได้ใช้', cols: [{ label: 'เลขที่รูป', w: 10 }, { label: 'เวลา', w: 16 }, { label: 'ชนิด', w: 14 }, { label: 'ทะเบียน', w: 13 }, { label: 'ห้อง', w: 16 }, { label: 'ผู้ส่ง', w: 14 }],
      rows: dv.photos.filter(p => !(p.used || []).length).map(p => [p.photo_id, p.taken_at, p.kind, p.plate || '', U(p.room_no), PL.who(p)]) },
  ];
}
function daySummary(dv) {
  const n = (a, f) => a.filter(f).length;
  return [
    ['ความผิด', dv.vios.length + ' เรื่อง (พบวันนี้ ' + n(dv.vios, x => x.isNew) + ' · ยังไม่ปิด ' + n(dv.vios, x => !yes(x.v.resolved)) + ')'],
    ['งานติดตาม', dv.items.length + ' งาน (เปิดใหม่ ' + n(dv.items, x => x.isNew) + ' · ปิดแล้ว ' + n(dv.items, x => x.i.item_state === 'ปิด') + ' · ยังเปิด ' + n(dv.items, x => x.i.item_state !== 'ปิด') + ')'],
    ['การแก้ไขทะเบียน', dv.reg.length + ' ครั้ง'],
    ['การสแกน', dv.scans.length + ' ครั้ง (ผ่าน ไม่มีเรื่อง ' + n(dv.scans, r => !scanIssue(r)) + ' · มีเรื่อง ' + n(dv.scans, scanIssue) + ')'],
    ['รูปเข้าคลัง', dv.photos.length + ' รูป (ยังไม่ได้ใช้ ' + n(dv.photos, p => !(p.used || []).length) + ')'],
  ];
}
function DayReport({ day, who, dv, unitOf, tagRoom, close }) {
  const secs = daySections(dv, unitOf, tagRoom), summary = daySummary(dv);
  const [name, setName] = useState('รายงานประจำวัน ' + thaiDay(day) + (who ? ' · ' + who : ''));
  const [note, setNote] = useState(''), [on, setOn] = useState(() => new Set(secs.map(s => s.k))), [photos, setPhotos] = useState(false);
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), [pr, setPr] = useState(null);
  const by = session.user && session.user.name;
  const chosen = secs.filter(s => on.has(s.k));
  const loadPics = async () => {
    const pics = {};
    if (photos && on.has('vios')) for (let n = 0; n < dv.vios.length; n++) {
      const v = dv.vios[n].v; setBusy('กำลังโหลดรูป ' + (n + 1) + ' จาก ' + dv.vios.length);
      const d = await details('dayvios', v.violation_id, () => vioPhotos(v)); pics[v.violation_id] = (d.photos || []).slice(0, 2);
    }
    return pics;
  };
  const save = (blob, ext) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, ' ') + ' ' + reportFileStamp() + ext;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  };
  const doPrint = async () => {
    setMsg(''); const pics = await loadPics();
    setBusy(''); setPr({ pics }); setTimeout(() => { window.print(); setPr(null); }, 400);
  };
  // The PDF is made here, not by the browser's print box, so its text can be selected, highlighted and marked up
  // (P, 17 Dec 2026). See pdf.js.
  const doPdf = async () => {
    setMsg('');
    try {
      const pics = await loadPics(); setBusy('กำลังสร้างไฟล์ PDF');
      const sections = chosen.map(s => s.k !== 'vios' || !photos ? s : { ...s, pics: Object.fromEntries(s.rows.map((r, n) => [n, pics[r[1]] || []]).filter(x => x[1].length)) });
      save(await buildDayPdf({ name, by, stamp: reportStamp(), note: note.trim(), summary, sections }), '.pdf');
      setMsg('ดาวน์โหลดไฟล์ PDF แล้ว');
    } catch (e) { setMsg('สร้างไฟล์ PDF ไม่สำเร็จ กรุณาลองอีกครั้ง'); }
    setBusy('');
  };
  const doExcel = async () => {
    setMsg(''); setBusy('กำลังสร้างไฟล์ Excel');
    try {
      save(await buildSectionsWorkbook(chosen, name, by, note.trim(), summary), '.xlsx');
      setMsg('ดาวน์โหลดไฟล์แล้ว');
    } catch (e) { setMsg('สร้างไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง'); }
    setBusy('');
  };
  const tog = k => { const s = new Set(on); s.has(k) ? s.delete(k) : s.add(k); setOn(s); };
  return html`<div class="modal-bg"><div class="modal wide" data-day-report>
    <h2>รายงานประจำวัน</h2>
    <div class="modal-body">
      <label class="f">ชื่อรายงาน<input value=${name} onInput=${e => setName(e.target.value)} onChange=${e => setName(e.target.value)} /></label>
      <label class="f">บันทึกส่งเวร (ถ้ามี ใส่ในรายงานนี้เท่านั้น ไม่ได้บันทึกในระบบ)<textarea rows="3" value=${note} onInput=${e => setNote(e.target.value)} onChange=${e => setNote(e.target.value)} data-day-note></textarea></label>
      <div class="small"><b>สรุป</b> ${summary.map(([k, v]) => k + ' ' + v).join(' · ')}</div>
      <div class="colgrid" style="margin-top:8px">${secs.map(s => html`<label key=${s.k}><input type="checkbox" checked=${on.has(s.k)} onChange=${() => tog(s.k)} data-day-sec=${s.k} />${s.title} (${s.rows.length})</label>`)}</div>
      <label class="inline" style="margin-top:6px"><input type="checkbox" checked=${photos} onChange=${e => setPhotos(e.target.checked)} />ใส่รูปความผิด เรื่องละไม่เกิน 2 รูป (ใน PDF และตอนพิมพ์)</label>
      ${busy && html`<p class="small"><b>${busy}…</b></p>`}${msg && html`<div class="msg ok">${msg}</div>`}
    </div>
    <div class="actions"><button class="primary" disabled=${!!busy || !chosen.length} onClick=${doPdf} data-day-pdf>ดาวน์โหลด PDF</button><button class="accent" disabled=${!!busy || !chosen.length} onClick=${doExcel}>ดาวน์โหลด Excel</button><button disabled=${!!busy || !chosen.length} onClick=${doPrint}>พิมพ์</button>
      <span class="sp"></span><button disabled=${!!busy} onClick=${close}>ปิด</button></div>
    <p class="small">สำหรับผู้จัดการอาคารและเจ้าหน้าที่เวรวันถัดไป ไฟล์ PDF เลือกข้อความ ไฮไลต์ และเขียนหมายเหตุได้ใน Preview และ Acrobat ปุ่มพิมพ์ใช้ส่งเข้าเครื่องพิมพ์</p>
  </div>
  ${pr && ReactDOM.createPortal(html`<div class="print-report" data-day-print>
    <div class="pr-head"><div><div class="eyebrow">BRIXTON PHAHOL 50 · ทะเบียนป้ายจอดรถ</div><h1>${name}</h1></div><div class="small">สร้างเมื่อ ${reportStamp()}${by ? ' · โดย ' + by : ''}</div></div>
    ${note.trim() && html`<div class="pr-note"><b>บันทึกส่งเวร</b><div style="white-space:pre-wrap">${note.trim()}</div></div>`}
    <table class="pr-sum">${summary.map(([k, v]) => html`<tr><th>${k}</th><td>${v}</td></tr>`)}</table>
    ${chosen.map(s => html`<h2>${s.title} (${s.rows.length})</h2>${s.rows.length ? html`<table><tr><th>#</th>${s.cols.map(c => html`<th>${c.label}</th>`)}</tr>
      ${s.rows.map((r, n) => { const pics = s.k === 'vios' ? pr.pics[r[1]] || [] : []; return html`<tr class=${pics.length ? 'has-photo' : ''}><td>${n + 1}</td>${r.map(c => html`<td>${c}</td>`)}</tr>
        ${pics.length ? html`<tr class="pr-photos"><td></td><td colspan=${s.cols.length}>${pics.map(src => html`<img src=${src} alt="" />`)}</td></tr>` : ''}`; })}</table>` : html`<p>ไม่มี</p>`}`)}
  </div>`, document.body)}
  </div>`;
}
function DayTab({ data, ro, portal, reload, openUnit, unitOf, scriptV }) {
  const [day, setDay] = useState(() => ymd(new Date())), [who, setWho] = useState(''), [log, setLog] = useState(null), [logMore, setLogMore] = useState(false);
  const [scans, setScans] = useState(null), [err, setErr] = useState(''), [report, setReport] = useState(false), [view, setView] = useState(null);
  const lib = PL.useLib();
  const load = async () => {
    setErr('');
    const [a, b] = await Promise.all([+scriptV >= PORTAL_SCRIPT_V ? call({ action: 'deskLog' }) : Promise.resolve({ ok: true, log: [] }), call({ action: 'scans' })]);
    if (!a.ok) setErr(errText(a.error)); else { setLog(a.log || []); setLogMore(!!a.more || (a.log || []).length >= 1500); }
    if (!b.ok) setErr(errText(b.error)); else setScans(b.scans || []);
  };
  useEffect(() => { load(); }, []);
  const again = async () => { await reload(); await load(); PL.loadLib(true); };
  const tagRoom = useMemo(() => Object.fromEntries(data.tags.map(t => [t.serial, t.room_no])), [data.tags]);
  if (!log || !scans) return html`<div class="card">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดรายการของวัน…'}</div>`;
  const k = boxKey(day);
  const all = dayView(k, data, log, scans, lib && lib.ok ? lib.photos : []);
  const names = [...new Set([].concat(...all.vios.map(x => x.who), ...all.items.map(x => x.who), all.reg.map(e => e.name), all.scans.map(r => nameOf(r.scanned_by)), all.photos.map(PL.who)).filter(Boolean))].sort();
  const mine = n => !who || nameOf(n) === who;
  const dv = who ? { vios: all.vios.filter(x => x.who.indexOf(who) >= 0), items: all.items.filter(x => x.who.indexOf(who) >= 0), reg: all.reg.filter(e => mine(e.name)),
    scans: all.scans.filter(r => mine(r.scanned_by)), photos: all.photos.filter(p => mine(PL.who(p))) } : all;
  // An older day may be cut short: the change log and the scan list hold the newest entries only.
  const oldest = (list, f) => list.length ? dayKey(f(list[list.length - 1])) : 0;
  const cut = [logMore && oldest(log, e => e.at) >= k && 'การแก้ไข', scans.length >= 500 && oldest(scans, r => r.datetime) >= k && 'การสแกน'].filter(Boolean);
  const unused = dv.photos.filter(p => !(p.used || []).length).length;
  const H = (t, n, extra) => html`<h3 style="margin:14px 0 6px">${t} (${n})${extra || ''}</h3>`;
  return html`<div data-day-tab>
    <div class="card">
      <div class="filters"><label class="small">วันที่</label><input type="date" value=${day} onChange=${e => setDay(e.target.value || ymd(new Date()))} data-day-date style="width:auto" />
        <button onClick=${() => setDay(ymd(new Date()))}>วันนี้</button>
        <select value=${who} onChange=${e => setWho(e.target.value)} data-day-who><option value="">ทุกคน</option>${names.map(n => html`<option value=${n}>${n}</option>`)}</select>
        <span class="sp"></span><button onClick=${again}>โหลดใหม่</button>
        <button class="primary" onClick=${() => setReport(true)} data-day-report-btn>สร้างรายงานประจำวัน</button></div>
      <p class="small">ทุกอย่างที่เกิดขึ้นใน${thaiDay(day) ? 'วันที่ ' + thaiDay(day) : 'วันนี้'}${who ? ' ที่ ' + who + ' ทำ' : ''} ตรวจก่อนออกเวร แก้ประเภท รายละเอียด คำตอบ หรือรูปได้ในหน้านี้ คลิกห้องเพื่อแก้ข้อมูลทะเบียน แล้วสร้างรายงานประจำวันให้ผู้จัดการอาคารและเวรวันถัดไป</p>
      <div class="small" data-day-summary>${daySummary(dv).map(([a, b]) => html`<div><b>${a}</b> ${b}</div>`)}</div>
      ${cut.length ? html`<div class="msg warn">วันที่เลือกเก่ากว่ารายการที่โหลดมา ${cut.join(' และ')}ของวันนั้นอาจไม่ครบ ดูรายการเต็มได้ในแท็บ Access ของชีต</div>` : ''}
      ${err && html`<div class="msg bad">${err}</div>`}
    </div>
    <div class="card" data-day-vios>${H('ความผิด', dv.vios.length)}
      ${dv.vios.length ? dv.vios.map(({ v, isNew }) => html`<div key=${v.violation_id}>
        <${VioRow} v=${v} ro=${ro} reload=${again} unit=${unitOf[tagRoom[v.serial]]} />
        <div class="small" style="margin:-4px 0 6px">${isNew ? 'พบวันนี้' : 'แก้หรือปิดเรื่องวันนี้'}${tagRoom[v.serial] ? html` · <a href="#" onClick=${e => { e.preventDefault(); openUnit(tagRoom[v.serial]); }}>เปิด ${unitLabel(unitOf[tagRoom[v.serial]], tagRoom[v.serial])}</a>` : ''}</div>
        ${!ro && html`<${VioFix} v=${v} reload=${again} />`}</div>`) : html`<p class="small">ไม่มี</p>`}</div>
    <div class="card" data-day-items>${H('งานติดตาม', dv.items.length)}
      ${dv.items.length ? dv.items.map(({ i, isNew, who: w }) => html`<div key=${i.item_id}>
        <${ItemRow} item=${i} ro=${ro} portal=${portal} reasons=${data.remove_reasons} reload=${again} unit=${unitOf[i.room_no]} />
        <div class="small" style="margin:-4px 0 6px">${isNew ? 'เปิดวันนี้' : 'ทำวันนี้'}${w.length ? ' · ' + w.join(', ') : ''}${i.room_no ? html` · <a href="#" onClick=${e => { e.preventDefault(); openUnit(i.room_no); }}>เปิด ${unitLabel(unitOf[i.room_no], i.room_no)}</a>` : ''}</div>
        ${!ro && html`<${ItemFix} item=${i} lists=${data.lists} reload=${again} />`}</div>`) : html`<p class="small">ไม่มี</p>`}</div>
    <div class="card" data-day-reg>${H('การแก้ไขทะเบียน', dv.reg.length)}
      <p class="small">ห้อง ป้าย ทะเบียน การลบและกู้คืน คลิกห้องเพื่อเปิดและแก้ไข</p>
      <div class="list"><${LogTable} log=${dv.reg} unitOf=${unitOf} openUnit=${openUnit} showUnit=${true} /></div></div>
    <div class="card" data-day-scans>${H('การสแกน', dv.scans.length)}
      <${RecordTable} id="dayscans" rows=${dv.scans} cols=${scanCols(unitOf)} keyOf=${r => r.scan_id} enrich=${scanPhotos} photoLabel="รูป" title=${'รายงานการสแกน ' + thaiDay(day)}
        by=${session.user && session.user.name} onOpen=${r => r.room_no && openUnit(r.room_no)} note="คลิกแถวเพื่อเปิดห้อง แก้หรือลบการสแกนได้ในแท็บ ประวัติการสแกน" /></div>
    <div class="card" data-day-photos>${H('รูปที่ส่งเข้าคลัง', dv.photos.length, unused ? ' · ยังไม่ได้ใช้ ' + unused + ' รูป' : '')}
      ${!lib ? html`<p class="small">กำลังโหลดคลังรูป…</p>` : !lib.ok ? html`<p class="small">${errText(lib.error)}</p>` : dv.photos.length ? html`<div style="display:flex;flex-wrap:wrap;gap:10px">${dv.photos.map(p => html`<div key=${p.photo_id} style="width:128px" data-day-photo=${p.photo_id}>
        <${PL.Thumb} id=${p.photo_id} onClick=${() => setView(p)} />
        <div class="small"><b>${p.kind}</b> <span class="mono">${p.photo_id}</span></div>
        <div class="small">${PL.who(p)}</div>
        ${(p.used || []).length ? html`<div class="small" style="color:#1B6B3A">ใช้ที่ ${PL.usedText(p)}</div>` : html`<div class="small" style="color:#9A5B00" data-day-unused>ยังไม่ได้ใช้</div>`}</div>`)}</div>
        <p class="small">คลิกรูปเพื่อดูรูปใหญ่${ro ? '' : ' และใส่ที่ป้าย'}</p>` : html`<p class="small">ไม่มี</p>`}
      ${view && html`<${PL.Viewer} p=${(lib.photos || []).find(x => x.photo_id === view.photo_id) || view} ro=${ro} tags=${data.tags} unitOf=${unitOf} close=${() => setView(null)} after=${again} />`}</div>
    ${report && html`<${DayReport} day=${day} who=${who} dv=${dv} unitOf=${unitOf} tagRoom=${tagRoom} close=${() => setReport(false)} />`}
  </div>`;
}
function RemovedTab({ data, ro, reload, openUnit }) {
  const s = useSaver(reload);
  const r = data.removed || { units: [], plates: [], items: [] };
  const unitOf = Object.fromEntries(data.units.concat(r.units).map(u => [u.room_no, u]));
  const restore = async (body, what) => { const a = await ask({ title: 'กู้คืน ' + what + '?', ok: 'กู้คืน' }); if (a.ok) await s.save({ action: 'restoreDeskRecord', ...body }, 'กู้คืน ' + what + ' แล้ว'); };
  const by = x => html`<td class="small">${x.removed_at}<br />${x.removed_by}</td><td>${x.remove_reason}</td>`;
  const btn = (body, what) => !ro && html`<td><button disabled=${s.busy} onClick=${() => restore(body, what)}>กู้คืน</button></td>`;
  return html`<div class="card">
    <p class="small">รายการที่ลบไม่ได้หายจากชีต ยังอยู่พร้อมชื่อผู้ลบ เวลา และเหตุผล การลบทุกครั้งต้องใส่ PIN ของผู้ลบอีกครั้ง และบันทึกในประวัติการแก้ไข กู้คืนห้องแล้วทะเบียนและงานติดตามที่ลบไปพร้อมกันจะกลับมาด้วย</p>
    <${Msg} m=${s.msg} />
    ${!r.units.length && !r.plates.length && !r.items.length && html`<div class="empty"><${Pet} p=${CAST.recordOk} h=${100} /><div class="small">ยังไม่มีรายการที่ลบ</div></div>`}
    <h3>ห้อง (${r.units.length})</h3>
    ${r.units.length ? html`<table><tr><th>ห้อง</th><th>เจ้าของ</th><th>ลบเมื่อ / โดย</th><th>เหตุผล</th><th></th></tr>
      ${r.units.map(u => html`<tr><td class="nowrap">${unitLabel(u)}</td><td>${ownerName(u)}</td>${by(u)}${btn({ kind: 'unit', room_no: u.room_no }, unitLabel(u))}</tr>`)}</table>` : html`<p class="small">ไม่มี</p>`}
    <h3>ทะเบียนในประวัติ (${r.plates.length})</h3>
    ${r.plates.length ? html`<table><tr><th>ทะเบียน</th><th>ห้อง</th><th>ลบเมื่อ / โดย</th><th>เหตุผล</th><th></th></tr>
      ${r.plates.map(p => html`<tr><td class="mono">${plateText(p)}</td><td class="nowrap">${unitLabel(unitOf[p.room_no], p.room_no)}</td>${by(p)}${btn({ kind: 'plate', row: p._row }, 'ทะเบียน ' + plateText(p))}</tr>`)}</table>` : html`<p class="small">ไม่มี</p>`}
    <h3>งานติดตาม (${r.items.length})</h3>
    ${r.items.length ? html`<table><tr><th>เลขที่</th><th>ห้อง</th><th>เรื่อง</th><th>ลบเมื่อ / โดย</th><th>เหตุผล</th><th></th></tr>
      ${r.items.map(i => html`<tr><td class="mono">${i.item_id}</td><td class="nowrap">${unitLabel(unitOf[i.room_no], i.room_no)}</td><td>${i.issue_type}: ${i.question}</td>${by(i)}${btn({ kind: 'item', item_id: i.item_id }, 'งานติดตาม ' + i.item_id)}</tr>`)}</table>` : html`<p class="small">ไม่มี</p>`}
  </div>`;
}

// ── Backups (script v6, 14 Dec 2026). Every night the script copies the whole register to a private folder in the
// Drive of the account that owns the Sheet, with the photos and the code. Here the office sees the backups, backs up
// before a big change, and restores. A restore makes a backup of now first, so it can itself be undone. Staff, PINs
// and the change log are never rolled back. The committee sees the list only.
const BACKUP_SCRIPT_V = 6;
const BACKUP_COUNTS = [['Units', 'ห้อง'], ['Tags', 'ป้าย'], ['Plates', 'ทะเบียนในประวัติ'], ['OpenItems', 'งานติดตาม'], ['Violations', 'ความผิด'], ['Scans', 'การสแกน']];
// ── Taught letters (P, 17 Dec 2026: "move the trained alphabet view and edits to the office page") ──
// Every shape the plate reader keeps (LetterSamples tab), grouped by letter. Click a letter to see its shapes with
// when, by whom and how each came in. The office can move a shape to the letter it really is, or delete it (PIN typed
// again, like every removal). Script v10 sends the list (letterList) and takes the edits (editLetters). An older
// script still shows the shapes, from the phone app's register load, but without dates and without editing.
// Teaching new letters from the camera stays in the phone app (office sign-in), since it needs the camera.
const LETTER_SRC = { 'ตรวจป้าย': 'จากการตรวจทะเบียน', 'สอน': 'สอนจากหน้าสอนตัวอักษร', 'นำเข้า': 'นำเข้าจากไฟล์' };
const letterKey = x => x.ch + '|' + x.g;
function Glyph({ g, h = 56 }) {
  const [w, hh] = glyphBox(g);
  return html`<svg viewBox=${'0 0 ' + w + ' ' + hh} height=${h} width=${Math.round(h * w / hh)} class="glyph" aria-hidden="true"><path d=${glyphPath(g)} /></svg>`;
}
function LettersTab({ ro }) {
  const [list, setList] = useState(null), [keep, setKeep] = useState(12), [canEdit, setCanEdit] = useState(true), [err, setErr] = useState('');
  const [look, setLook] = useState(''), [edits, setEdits] = useState({}), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const load = async () => {
    const j = await call({ action: 'letterList' });
    if (j.ok) { setList(j.letters || []); setKeep(j.keep || 12); setCanEdit(true); setErr(''); return; }
    if (j.error !== 'unknown action') { setErr(errText(j.error)); return; }
    // Older script: the shapes come with the phone app's register (office sign-in only).
    const k = await call({ action: 'data' });
    if (k.ok && Array.isArray(k.letters)) { setList(k.letters.map(x => ({ ...x, at: '', by: '', source: '' }))); setCanEdit(false); setErr(''); }
    else setErr(errText(k.error));
  };
  useEffect(() => { load(); }, []);
  if (!list) return html`<div class="card">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดตัวอักษรที่สอนไว้…'}</div>`;
  const edit = !ro && canEdit;
  const counts = {}; list.forEach(x => { counts[x.ch] = (counts[x.ch] || 0) + 1; });
  const chars = (DIGITS + THAI_LETTERS).split('');
  const shapes = look ? list.map((x, i) => ({ ...x, i })).filter(x => x.ch === look).reverse() : [];
  const n = Object.keys(edits).length, dels = Object.values(edits).filter(v => v === '').length;
  const setTo = (x, v) => setEdits(e => { const o = { ...e }; if (v === x.ch) delete o[letterKey(x)]; else o[letterKey(x)] = v; return o; });
  const save = async () => {
    const changes = list.filter(x => letterKey(x) in edits).map(x => ({ ch: x.ch, g: x.g, to: edits[letterKey(x)] }));
    const moves = changes.filter(c => c.to), gone = changes.filter(c => !c.to);
    let pin = '';
    if (gone.length) {
      const a = await ask({ title: 'ลบรูปตัวอักษร ' + gone.length + ' รูป?', danger: true, ok: 'ลบและบันทึก', pin: true,
        body: html`<p>${gone.length} รูปจะหายไปจากตัวอ่านทะเบียนทุกเครื่อง${moves.length ? ' และย้าย ' + moves.length + ' รูปไปเป็นตัวที่ถูกต้อง' : ''}</p><p class="small">ถ้าลบผิด กู้คืนได้จากข้อมูลสำรองรายวัน หรือบันทึกเป็นไฟล์ไว้ก่อน</p>` });
      if (!a.ok) return; pin = a.pin;
    }
    setBusy(true); setMsg(null);
    try {
      const j = await call({ action: 'editLetters', changes, ...(pin ? { confirm_pin: pin } : {}) });
      if (!j.ok) throw new Error(errText(j.error, j));
      setList(j.letters || []); setEdits({});
      setMsg({ ok: true, text: 'บันทึกแล้ว' + (j.changed ? ' · ย้าย ' + j.changed + ' รูป' : '') + (j.deleted ? ' · ลบ ' + j.deleted + ' รูป' : '') + (j.missing ? ' · ' + j.missing + ' รูปไม่พบแล้ว (อาจมีคนแก้ไปก่อน)' : '') });
    } catch (e) { setMsg({ ok: false, text: errText(e.message) }); }
    finally { setBusy(false); }
  };
  const exportFile = () => {
    const d = new Date(), pad = x => ('0' + x).slice(-2);
    const name = 'bxt50-letters-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
    const blob = new Blob([JSON.stringify({ kind: 'bxt50-letters', v: 1, saved: d.toISOString(), letters: list.map(x => ({ ch: x.ch, g: x.g, ar: x.ar })) })], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setMsg({ ok: true, text: 'บันทึกไฟล์ ' + name + ' (' + list.length + ' รูป)' });
  };
  const importFile = async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
    let l = []; try { const j = JSON.parse(await f.text()); l = j && j.kind === 'bxt50-letters' && Array.isArray(j.letters) ? j.letters : []; } catch (x) { l = []; }
    if (!l.length) { setMsg({ ok: false, text: 'ไฟล์นี้ไม่ใช่ไฟล์ตัวอักษร เลือกไฟล์ที่ได้จากปุ่ม บันทึกเป็นไฟล์' }); return; }
    setBusy(true); setMsg(null);
    try { const j = await call({ action: 'importLetters', letters: l }); if (!j.ok) throw new Error(errText(j.error, j)); await load();
      setMsg({ ok: true, text: 'นำเข้าแล้ว ' + j.added + ' รูป' + (j.skipped ? ' (ข้าม ' + j.skipped + ' รูปที่มีอยู่แล้วหรือใช้ไม่ได้)' : '') }); }
    catch (x) { setMsg({ ok: false, text: x.message }); }
    finally { setBusy(false); }
  };
  const few = chars.filter(c => !counts[c] && THAI_LETTERS.includes(c)).length;
  return html`<div class="card" data-letters>
    <div class="head"><h2 style="margin:0">ตัวอักษรที่สอนไว้ ${list.length} รูป</h2><span class="sp"></span>
      ${list.length > 0 && html`<button onClick=${exportFile}>บันทึกเป็นไฟล์</button>`}
      ${!ro && html`<label class="file-btn">นำเข้าจากไฟล์<input type="file" accept=".json,application/json" onChange=${importFile} hidden /></label>`}</div>
    <p class="small">ตัวอ่านทะเบียนในโทรศัพท์ใช้รูปเหล่านี้เทียบตัวอักษรที่อ่านยาก เก็บรูปล่าสุด ${keep} รูปต่อตัว คลิกที่ตัวอักษรเพื่อดูรูป ถ้ารูปไหนไม่ใช่ตัวนั้น ${edit ? 'เลือกตัวที่ถูกต้องหรือเลือกลบ แล้วกดบันทึก' : 'แจ้งสำนักงานนิติฯ'} การสอนตัวอักษรใหม่ยังทำในแอปบนโทรศัพท์ (เข้าระบบด้วย PIN สำนักงาน หน้าสอนตัวอักษร)</p>
    ${!canEdit && html`<div class="msg warn">สคริปต์ฐานข้อมูลยังเป็นเวอร์ชันเก่า ดูรูปได้ แต่แก้หรือลบได้เมื่อ deploy สคริปต์เวอร์ชันใหม่</div>`}
    <${Msg} m=${msg} />
    <div class="letter-grid">${chars.map(c => html`<button class=${'lt' + (look === c ? ' on' : '') + (!counts[c] ? ' none' : counts[c] < 3 ? ' low' : '')} data-letter=${c}
      onClick=${() => setLook(look === c ? '' : c)} title=${counts[c] ? counts[c] + ' รูป' : 'ยังไม่มีรูป'}><b>${c}</b><span>${counts[c] || 0}</span></button>`)}</div>
    <p class="small">${few ? 'อักษรไทยที่ยังไม่มีรูป ' + few + ' ตัว (สีจาง) · ' : ''}ตัวเลขสีส้มคือมีน้อยกว่า 3 รูป</p>
    ${look && html`<div class="letter-look" data-letter-look>
      <h3>ตัว ${look} · ${shapes.length} รูป (ใหม่สุดก่อน)</h3>
      ${!shapes.length ? html`<p class="small">ยังไม่มีรูปของตัวนี้</p>` : html`<div class="shape-list">${shapes.map(x => { const to = edits[letterKey(x)]; return html`<div class=${'shape' + (to === '' ? ' del' : to ? ' moved' : '')} data-shape>
        <${Glyph} g=${x.g} />
        <div class="small">${x.at || ''}${x.by ? html`<br />${x.by}` : ''}${x.source ? html`<br />${LETTER_SRC[x.source] || x.source}` : ''}</div>
        ${edit && html`<select value=${to === undefined ? x.ch : to} onChange=${e => setTo(x, e.target.value)} aria-label="ตัวอักษรของรูปนี้">
          <option value=${x.ch}>ตัว ${x.ch} (ถูกต้อง)</option><option value="">ลบรูปนี้</option>
          ${chars.filter(c => c !== x.ch).map(c => html`<option value=${c}>ย้ายไปตัว ${c}</option>`)}</select>`}
      </div>`; })}</div>`}
    </div>`}
    ${edit && n > 0 && html`<div class="actions" style="margin-top:12px"><button class="primary" disabled=${busy} onClick=${save} data-letters-save>${busy ? 'กำลังบันทึก…' : 'บันทึกการแก้ไข (' + n + ')'}</button>
      <button onClick=${() => setEdits({})} disabled=${busy}>ยกเลิกการแก้ไข</button><span class="small">${dels ? 'ลบ ' + dels + ' รูป ต้องใส่ PIN ยืนยัน' : ''}</span></div>`}
  </div>`;
}

function BackupTab({ ro, scriptV, reload }) {
  const [info, setInfo] = useState(null), [err, setErr] = useState(''), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const load = async () => { const j = await call({ action: 'backupList' }); if (!j.ok) { setErr(errText(j.error)); return; } setErr(''); setInfo(j); };
  useEffect(() => { if (+scriptV >= BACKUP_SCRIPT_V) load(); }, [scriptV]);
  if (+scriptV < BACKUP_SCRIPT_V) return html`<div class="card"><div class="msg warn">การสำรองข้อมูลจะใช้ได้เมื่อ deploy สคริปต์เวอร์ชัน ${BACKUP_SCRIPT_V} (ตอนนี้เวอร์ชัน ${scriptV || '?'})</div></div>`;
  if (!info) return html`<div class="card">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดรายการสำรองข้อมูล…'}</div>`;
  const run = async (body, okText) => {
    setBusy(true); setMsg(null);
    try { const j = await call(body); if (!j.ok) throw new Error(errText(j.error, j)); setMsg({ ok: true, text: okText(j) }); await load(); if (body.action === 'backupRestore') await reload(); }
    catch (e) { setMsg({ ok: false, text: errText(e.message) }); }
    finally { setBusy(false); }
  };
  const counts = c => BACKUP_COUNTS.filter(([k]) => c[k] != null).map(([k, label]) => label + ' ' + c[k]).join(' · ');
  const restore = async b => {
    const rows = BACKUP_COUNTS.filter(([k]) => b.counts[k] != null || info.now[k] != null);
    const a = await ask({ title: 'กู้คืนข้อมูลจาก ' + b.at + '?', ok: 'กู้คืนข้อมูล', danger: true, pin: true, body: html`<div>
      <p>ทะเบียนทั้งหมด (ห้อง ป้าย ทะเบียน งานติดตาม ความผิด การสแกน) จะกลับไปเป็นเหมือนเวลา ${b.at} การแก้ไขหลังจากนั้นจะหายไปจากทะเบียน</p>
      <p>ไม่เปลี่ยน: รายชื่อเจ้าหน้าที่ PIN และประวัติการแก้ไข</p>
      <table><tr><th></th><th>ตอนนี้</th><th>ในข้อมูลสำรอง</th></tr>${rows.map(([k, label]) => html`<tr><td>${label}</td><td>${info.now[k] ?? '—'}</td><td>${b.counts[k] ?? '—'}</td></tr>`)}</table>
      <p class="small">ก่อนกู้คืน ระบบจะสำรองข้อมูลตอนนี้ไว้ก่อน (แบบ ก่อนกู้คืน) ถ้ากู้คืนผิด ให้กู้คืนจากรายการนั้นเพื่อย้อนกลับ</p></div>` });
    if (!a.ok) return;
    await run({ action: 'backupRestore', id: b.id, confirm_pin: a.pin }, j => 'กู้คืนข้อมูลจาก ' + b.at + ' แล้ว ข้อมูลก่อนกู้คืนเก็บไว้ในรายการ ก่อนกู้คืน' +
      (j.photos && j.photos.copied + j.photos.untrashed ? ' · นำรูปกลับมา ' + (j.photos.copied + j.photos.untrashed) + ' รูป' : '') +
      (j.photos && j.photos.missing ? ' · หารูปไม่พบ ' + j.photos.missing + ' รูป' : '') +
      (j.untouched && j.untouched.length ? ' · แท็บที่ไม่มีในข้อมูลสำรองยังเหมือนเดิม: ' + j.untouched.join(', ') : ''));
  };
  const last = info.last, lastOk = info.last_ok;
  const stale = !lastOk || Date.now() - lastOk.ms > 36 * 3600000;
  return html`<div class="card">
    <p class="small">ระบบสำรองข้อมูลทุกคืนประมาณ 03:00 น. ทั้งทะเบียน รูปถ่าย และโค้ดของแอป เก็บใน Google Drive ส่วนตัวของผู้ดูแลระบบ ไม่ได้แชร์ให้ใคร เก็บข้อมูลสำรองรายวัน ${info.keep_days} วัน และฉบับแรกของแต่ละเดือนอีก ${info.keep_months} เดือน</p>
    ${!info.on && html`<div class="msg warn">ยังไม่ได้เปิดสำรองข้อมูลอัตโนมัติ ผู้ดูแลระบบเปิดได้ใน Google Sheet เมนู Tag Register → Backups: turn on daily backup</div>`}
    ${info.on && stale && html`<div class="msg bad">ไม่มีการสำรองข้อมูลสำเร็จเกิน 36 ชั่วโมง กรุณาแจ้งผู้ดูแลระบบ</div>`}
    ${last && !last.ok && html`<div class="msg bad">การสำรองรอบล่าสุด (${last.at}) มีปัญหา: ${(last.errors || []).join(' · ')}</div>`}
    ${last && last.ok && html`<div class="msg ok">สำรองครบชุดรอบล่าสุด (ทะเบียน รูปถ่าย โค้ด) ${last.at} สำเร็จ</div>`}
    <${Msg} m=${msg} />
    ${!ro && html`<div class="actions"><button class="primary" disabled=${busy} onClick=${() => run({ action: 'backupNow' }, j => 'สำรองข้อมูลแล้ว ' + j.backup.at)}>สำรองข้อมูลตอนนี้</button>
      <span class="small">ควรกดก่อนแก้ไขข้อมูลจำนวนมาก รูปถ่ายและโค้ดจะสำรองในรอบกลางคืน</span>${busy && html`<span class="small">กำลังทำงาน อาจใช้เวลาครึ่งนาที…</span>`}</div>`}
    <h3>ข้อมูลสำรองที่เก็บไว้ (${info.backups.length})</h3>
    ${info.backups.length ? html`<table><tr><th>วันเวลา</th><th>แบบ</th><th>สั่งโดย</th><th>จำนวนในทะเบียน</th>${!ro && html`<th></th>`}</tr>
      ${info.backups.map(b => html`<tr><td class="nowrap">${b.at}</td><td>${b.kind_th}</td><td>${b.by}</td><td class="small">${counts(b.counts)}</td>
        ${!ro && html`<td><button disabled=${busy} onClick=${() => restore(b)}>กู้คืน</button></td>`}</tr>`)}</table>` : html`<p class="small">ยังไม่มี</p>`}
    <p class="small">ตอนนี้: ${counts(info.now)}</p>
  </div>`;
}

// ── ผู้ใช้งาน (test build 68, P, 18 Dec 2026: "make user management functional in the office page") ──
// The same steps as the phone's user screen and the same script actions (listUsers, addUser, reinvite, setActive,
// cancelInvite), office only. Each change asks for the office person's own PIN again, as the phone does. A new user
// and a PIN reset get an invite code: the person opens the link (or scans the QR) on their phone and sets their own
// PIN, so nobody else ever knows it.
const ROLE_TH = { guard: 'รปภ.', office: 'สำนักงานนิติฯ', committee: 'กรรมการ' };
Object.assign(ERR, { 'name required': 'กรุณากรอกชื่อ', role: 'กรุณาเลือกหน้าที่', 'user_id exists': 'มีรหัสผู้ใช้นี้แล้ว', 'cannot deactivate yourself': 'ระงับตัวเองไม่ได้',
  'only pending invites can be cancelled': 'ยกเลิกได้เฉพาะคำเชิญที่ยังไม่ได้ตั้ง PIN', 'PIN must be 4 digits': 'PIN ต้องเป็นตัวเลข 4 หลัก', 'PIN already in use': 'PIN นี้มีผู้ใช้แล้ว' });
function inviteOf(j, reset) {
  const link = new URL('../', location.href).href.replace(/[?#].*$/, '') + '?invite=' + j.code;
  let qr = '';
  try { const q = window.qrcode(0, 'M'); q.addData(link); q.make(); qr = q.createDataURL(5, 2); } catch (e) {}
  const roleTh = ROLE_TH[j.role] || j.role;
  const text = 'คำเชิญใช้งานแอปป้ายจอดรถ Brixton Phahol 50\nสำหรับ: ' + j.name + ' (' + roleTh + ')\nเปิดลิงก์แล้วตั้ง PIN 4 หลักด้วยตนเอง:\n' + link +
    '\nรหัสเชิญ: ' + j.code + ' · ใช้ได้ถึง ' + j.expires + '\nโปรดอย่าส่งต่อให้ผู้อื่น';
  return { name: j.name, roleTh, code: j.code, expires: j.expires, link, qr, text, reset };
}
function UsersTab({ ro }) {
  const [list, setList] = useState(null), [err, setErr] = useState(''), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: '', role: 'guard' }), [inv, setInv] = useState(null), [copied, setCopied] = useState(false), [showOff, setShowOff] = useState(false);
  const load = async () => { const j = await call({ action: 'listUsers' }); if (!j.ok) { setErr(errText(j.error)); return; } setErr(''); setList(j.users || []); };
  useEffect(() => { if (!ro) load(); }, [ro]);
  if (ro) return html`<div class="card"><div class="msg warn">การจัดการผู้ใช้งานทำได้เฉพาะสำนักงานนิติฯ</div></div>`;
  if (!list) return html`<div class="card">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดรายชื่อผู้ใช้งาน…'}</div>`;
  const me = session.user && session.user.user_id;
  // Every change: confirm with the person's own PIN, send it, then read the list again.
  const run = async (o, body, okText) => {
    const a = await ask({ ...o, pin: true }); if (!a.ok) return;
    setBusy(true); setMsg(null); setInv(null); setCopied(false);
    try {
      const j = await call({ ...body, pin: a.pin });
      if (!j.ok) throw new Error(j.error);
      if (j.code) setInv(inviteOf(j, body.action === 'reinvite')); else setMsg({ ok: true, text: okText });
      if (body.action === 'addUser') setF({ name: '', role: f.role });
      await load();
    } catch (e) { setMsg({ ok: false, text: 'ไม่สำเร็จ: ' + errText(e.message) }); }
    finally { setBusy(false); }
  };
  const add = () => {
    const name = f.name.trim(); if (!name) { setMsg({ ok: false, text: 'กรุณากรอกชื่อ' }); return; }
    run({ title: 'สร้างคำเชิญให้ ' + name + ' (' + ROLE_TH[f.role] + ')?', ok: 'สร้างคำเชิญ',
      body: html`<p class="small">ระบบออกรหัสเชิญใช้ได้ 48 ชั่วโมง ผู้ใช้เปิดลิงก์หรือสแกน QR บนโทรศัพท์ของตนเอง แล้วตั้ง PIN 4 หลักเอง</p>` },
      { action: 'addUser', name, role: f.role }, '');
  };
  const reset = u => run({ title: (u.pending ? 'ส่งคำเชิญใหม่ให้ ' : 'รีเซ็ต PIN ของ ') + u.name + '?', ok: u.pending ? 'ส่งคำเชิญใหม่' : 'รีเซ็ต PIN',
    body: html`<p class="small">${u.pending ? 'รหัสเชิญเดิมใช้ไม่ได้อีก' : 'PIN เดิมใช้ไม่ได้ทันที ผู้ใช้ต้องเปิดคำเชิญใหม่แล้วตั้ง PIN เอง'}</p>` },
    { action: 'reinvite', user_id: u.user_id }, '');
  const toggle = u => /^INV-/.test(u.user_id)
    ? run({ title: 'ยกเลิกคำเชิญของ ' + u.name + '?', ok: 'ยกเลิกคำเชิญ', danger: true, body: html`<p class="small">ชื่อนี้จะหายจากรายชื่อ ถ้าต้องการภายหลังให้สร้างคำเชิญใหม่</p>` },
      { action: 'cancelInvite', user_id: u.user_id }, 'ยกเลิกคำเชิญของ ' + u.name + ' แล้ว')
    : u.active
      ? run({ title: 'ระงับ ' + u.name + '?', ok: 'ระงับผู้ใช้', danger: true, body: html`<p class="small">${u.name} จะเข้าระบบไม่ได้จนกว่าจะเปิดใช้อีกครั้ง ประวัติที่บันทึกไว้ยังอยู่ครบ</p>` },
        { action: 'setActive', user_id: u.user_id, active: false }, 'ระงับ ' + u.name + ' แล้ว')
      : run({ title: 'เปิดใช้ ' + u.name + ' อีกครั้ง?', ok: 'เปิดใช้' }, { action: 'setActive', user_id: u.user_id, active: true }, 'เปิดใช้ ' + u.name + ' แล้ว');
  const order = { office: 0, committee: 1, guard: 2 };
  const shown = list.filter(u => showOff || u.active).slice().sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || String(a.name).localeCompare(String(b.name), 'th'));
  const offN = list.filter(u => !u.active).length;
  const state = u => !u.active ? html`<span class="pill muted">ระงับ</span>`
    : u.pending ? (u.expired ? html`<span class="pill bad">คำเชิญหมดอายุ</span>` : html`<span class="pill warn">รอตั้ง PIN ถึง ${u.invite_exp}</span>`)
    : html`<span class="pill ok">ใช้งาน</span>`;
  const copy = async () => { try { await navigator.clipboard.writeText(inv.text); setCopied(true); } catch (e) { setMsg({ ok: false, text: 'คัดลอกไม่ได้ เลือกข้อความแล้วคัดลอกเอง' }); } };
  return html`<div data-users>
    ${inv && html`<div class="card invite" data-invite>
      <h2>${inv.reset ? 'คำเชิญตั้ง PIN ใหม่' : 'คำเชิญผู้ใช้ใหม่'}: ${inv.name} (${inv.roleTh})</h2>
      <div class="invite-row">${inv.qr && html`<img class="invite-qr" src=${inv.qr} alt="QR คำเชิญ" />`}
        <div><p>ให้ ${inv.name} สแกน QR ด้วยโทรศัพท์ของตนเอง หรือส่งข้อความด้านล่างให้ทาง LINE ส่วนตัว แล้วตั้ง PIN 4 หลักเอง</p>
          <p>รหัสเชิญ <b class="mono" data-invite-code>${inv.code}</b> · ใช้ได้ถึง ${inv.expires}</p>
          <textarea rows="5" readonly value=${inv.text} onFocus=${e => e.target.select()} data-invite-text></textarea>
          <div class="actions"><button class="primary" onClick=${copy}>${copied ? 'คัดลอกแล้ว' : 'คัดลอกข้อความ'}</button><button onClick=${() => setInv(null)}>ปิด</button></div>
          <p class="small">รหัสนี้แสดงครั้งเดียว ถ้าปิดไปแล้วต้องการอีก ให้กด ส่งคำเชิญใหม่ ในรายชื่อ</p></div></div>
    </div>`}
    <div class="card"><h2>เพิ่มผู้ใช้งาน</h2>
      <div class="filters">
        <label class="f">ชื่อ-นามสกุล<input value=${f.name} data-user-name placeholder="เช่น สมชาย ใจดี" onInput=${e => setF({ ...f, name: e.target.value })} onKeyDown=${e => e.key === 'Enter' && !busy && add()} /></label>
        <label class="f">หน้าที่<select value=${f.role} data-user-role onChange=${e => setF({ ...f, role: e.target.value })}>
          ${['guard', 'office', 'committee'].map(r => html`<option value=${r}>${ROLE_TH[r]}</option>`)}</select></label>
        <div class="actions" style="align-self:flex-end"><button class="primary" disabled=${busy} data-user-add onClick=${add}>สร้างคำเชิญ</button></div>
      </div>
      <p class="small">รปภ. ใช้แอปบนโทรศัพท์ สำนักงานนิติฯ แก้ไขทะเบียนได้ กรรมการดูได้อย่างเดียว</p>
    </div>
    <${Msg} m=${msg} />
    <div class="card"><h2>รายชื่อผู้ใช้งาน (${list.length - offN} คนที่ใช้งานอยู่)</h2>
      ${offN ? html`<label class="small"><input type="checkbox" checked=${showOff} data-show-off onChange=${e => setShowOff(e.target.checked)} /> แสดงผู้ใช้ที่ระงับแล้ว (${offN})</label>` : ''}
      <table data-user-list><tr><th>ชื่อ</th><th>หน้าที่</th><th>รหัสผู้ใช้</th><th>สถานะ</th><th>เข้าระบบล่าสุด</th><th></th></tr>
        ${shown.map(u => { const inviteRow = /^INV-/.test(u.user_id), self = u.user_id === me;
          return html`<tr data-user=${u.user_id} style=${u.active ? '' : 'opacity:.6'}>
          <td>${u.name}${self ? html` <span class="small">(คุณ)</span>` : ''}</td><td>${ROLE_TH[u.role] || u.role}</td>
          <td class="mono small">${inviteRow ? 'ออกเมื่อตั้ง PIN' : u.user_id}</td><td>${state(u)}</td><td class="small nowrap">${u.last_login || '-'}</td>
          <td class="nowrap">${u.active && html`<button disabled=${busy} data-user-reset onClick=${() => reset(u)}>${u.pending ? 'ส่งคำเชิญใหม่' : 'รีเซ็ต PIN'}</button>`}
            ${!self && html` <button disabled=${busy} data-user-toggle onClick=${() => toggle(u)}>${inviteRow ? 'ยกเลิกคำเชิญ' : u.active ? 'ระงับ' : 'เปิดใช้'}</button>`}</td></tr>`; })}
      </table>
      <p class="small">ระงับแทนการลบ ประวัติการสแกนและการแก้ไขของผู้ใช้ยังอยู่ ทุกการเปลี่ยนต้องใส่ PIN ของคุณเพื่อยืนยัน และบันทึกในประวัติการเข้าระบบ</p>
    </div></div>`;
}

// ── Page ──
// Home page with the search, the figures and the group tiles (office/home.js, test build 66, P, 18 Dec 2026).
const HOME = makeHome({ Icon, html, call, errText, unitLabel, Msg, Field, PlateWarn, plateOk, plateWarnings, missing, held, type, TYPE_TH, pillCls, scanWhen, scanResult, scanTone,
  phoneDate, thaiShort, today, useDirty, ownerName, tenantName, houseNo, roomSort, ARREARS, OWNER, TENANT, tagYear: CONFIG.tagYear || 2570, cleanLetters, cleanNumber });
function Desk({ user, onOut, scriptV }) {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [tab, setTabRaw] = useState('home'), [sel, setSelRaw] = useState(null), [orOpen, setOr] = useState(false);
  const [q, setQ] = useState(''), [pri, setPri] = useState(''), [res, setRes] = useState(''), [tagF, setTagF] = useState(''), [onlyArrears, setOnlyArrears] = useState(false), [onlyOpen, setOnlyOpen] = useState(false), [onlyMissing, setOnlyMissing] = useState(false);
  const [tagInit, setTagInit] = useState({}), [jumpN, setJumpN] = useState(0);
  // job: the step form open on the home page (a key of HOME.JOBS), step: its screen, jobN: a new form each time one opens.
  const [job, setJob] = useState(null), [step, setStep] = useState(0), [jobN, setJobN] = useState(0), [jobDone, setJobDone] = useState(false);
  // group: the group page open on the home page (office, money, guard, reg, sys), also kept while its step form is open.
  const [group, setGroup] = useState(null);
  // Records that contradict each other and were not on this computer's last look (test script v21): a pop-up says so.
  const [rvNew, setRvNew] = useState(null);
  const load = async () => {
    const j = await call({ action: 'deskData' }); if (!j.ok) { if (j.error === 'session') return onOut(errText('session')); setErr(errText(j.error)); return; }
    setErr(''); lastData = j; setData(j);
    if (Array.isArray(j.reviews)) {
      const sk = 'bxt-reviews-seen:' + ((session.user && session.user.user_id) || '');
      let seen = []; try { seen = JSON.parse(localStorage.getItem(sk) || '[]'); } catch (e) {}
      const fresh = j.reviews.filter(r => seen.indexOf(r.key) < 0);
      try { localStorage.setItem(sk, JSON.stringify(j.reviews.map(r => r.key))); } catch (e) {}
      if (fresh.length) setRvNew(fresh);
    }
    // Older scripts send no last_scans: take the newest scan of each ป้าย from the scan list (latest 500 scans).
    if (!j.last_scans) { const k = await call({ action: 'scans' }); if (k.ok) { const m = {}; (k.scans || []).forEach(x => { if (x.serial && !m[x.serial]) m[x.serial] = { scan_id: x.scan_id, datetime: x.datetime, by: x.scanned_by, result: x.result }; }); setData(d => d === j ? { ...j, last_scans: m } : d); } }
  };
  useEffect(() => { load(); }, []);
  const jumpRef = useRef(null);
  useEffect(() => {
    if (!rvNew || !rvNew.length) return;
    (async () => {
      const a = await ask({ title: 'พบข้อมูลที่ขัดกัน ' + rvNew.length + ' รายการที่ควรตรวจ', ok: 'ไปที่รายการตรวจทาน',
        body: html`<div data-review-pop><ul>${rvNew.slice(0, 5).map(r => html`<li key=${r.key}>${r.text}</li>`)}</ul>${rvNew.length > 5 ? html`<p class="small">และอีก ${rvNew.length - 5} รายการ</p>` : ''}
          <p class="small">ดูทั้งหมดได้ที่ ข้อมูลที่ต้องแก้ สำนักงานกด "ตรวจแล้ว" เมื่อตรวจเสร็จ</p></div>` });
      setRvNew(null);
      if (a.ok && jumpRef.current) jumpRef.current('fix');
    })();
  }, [rvNew]);
  // Sign out after idleMin() minutes without activity, and forget the PIN.
  const last = useRef(Date.now());
  useEffect(() => {
    const bump = () => { last.current = Date.now(); };
    ['pointerdown', 'keydown'].forEach(ev => window.addEventListener(ev, bump, true));
    const t = setInterval(() => { if (Date.now() - last.current > idleMin() * 60000) { dirty.clear(); onOut('ออกจากระบบอัตโนมัติ ไม่มีการใช้งานเกิน ' + idleMin() + ' นาที'); } }, 30000);
    return () => { clearInterval(t); ['pointerdown', 'keydown'].forEach(ev => window.removeEventListener(ev, bump, true)); };
  }, []);

  // ── Navigation (P, 18 Dec 2026: "need better backwards navigation"). Every page, job, step and chosen unit is one entry
  // in the browser history (#tab=units&room=303, #group=office, #job=car&step=2&group=office), so the browser Back
  // button and the ← กลับ button both go one level back. Leaving a page or a job with unsaved changes asks first, as
  // before (leaveOk). A step form keeps its group page, and closing it goes back there (P, 18 Dec 2026). ──
  const sid = useMemo(() => Math.random().toString(36).slice(2), []);
  const depth = useRef(0), view = useRef({}), dataRef = useRef(null);
  // jobAt: the history depth of the open step form's first screen. closing: a close that goes back in the history,
  // already asked, so the Back handler shows the group page without asking again.
  const jobAt = useRef(-1), closing = useRef(false);
  dataRef.current = data;
  view.current = { tab, room: sel, job, step, done: jobDone, group };
  const hashOf = v => v.job ? '#job=' + v.job + '&step=' + (v.step || 0) + (v.group ? '&group=' + v.group : '')
    : (v.tab || 'home') === 'home' && v.group ? '#group=' + v.group
    : '#tab=' + (v.tab || 'home') + (v.tab === 'units' && v.room ? '&room=' + encodeURIComponent(v.room) : '');
  const entry = v => ({ sid, n: depth.current, tab: v.job ? 'home' : v.tab || 'home', room: v.room || null, job: v.job || null, step: v.step || 0,
    group: (v.job || (v.tab || 'home') === 'home') && v.group || null });
  const push = v => { depth.current += 1; try { history.pushState(entry(v), '', hashOf(v)); } catch (e) { /* history is a nicety */ } };
  const replace = v => { try { history.replaceState(entry(v), '', hashOf(v)); } catch (e) { /* history is a nicety */ } };
  useEffect(() => { depth.current = 0; replace({ tab: 'home' }); }, []);
  // Shows a view without touching the history. A step form with no group named takes the group it belongs to.
  const show = v => {
    setOr(false); setTagInit(v.tagInit || {});
    if (v.job) { setJob(v.job); setStep(v.step || 0); setGroup(v.group || groupOf(v.job)); if (v.fresh) { setJobN(n => n + 1); setJobDone(false); } setTabRaw('home'); }
    else { setJob(null); setJobDone(false); setGroup((v.tab || 'home') === 'home' && v.group || null); if (v.tab === 'units' && 'room' in v) setSelRaw(v.room || null); setTabRaw(v.tab || 'home'); }
  };
  const go2 = async (v, ask = true) => { if (ask && !(await leaveOk())) return false; dirty.clear(); show(v); push(v); return true; };
  const setSel = async room => { if (room !== sel && !(await leaveOk())) return; dirty.clear(); setSelRaw(room); push({ tab: 'units', room }); };
  const setTab = t => t === tab && !job && !group ? null : go2({ tab: t, room: sel });
  const openUnit = room => go2({ tab: 'units', room });
  // A home button that opens a page. blank: แก้รายการที่บันทึกผิด opens the units page with no unit chosen.
  const go = (t, blank) => go2(blank ? { tab: t, room: null } : { tab: t, room: sel });
  // A group page of the home page (#group=office).
  const openGroup = g => go2({ tab: 'home', group: g });
  // Opens a step form at its first screen, in the group page it was opened from. The committee has none.
  const openJob = async k => {
    if (!(data && data.can_edit)) return;
    const ok = await go2({ job: k, step: 0, fresh: true, group: group || groupOf(k) });
    if (ok) jobAt.current = depth.current;
    return ok;
  };
  // Leaving a step form, after a save or with Cancel, goes back to its group page. Cancel asks first when something
  // was filled in, the button after a save does not. When the group page is the history entry before the form, it
  // goes back to it, so the browser Back button from there goes home and not into the closed form.
  const closeJob = async saved => {
    const g = group || groupOf(job), st = history.state;
    if (!saved && !(await leaveOk())) return false;
    dirty.clear();
    if (st && st.sid === sid && jobAt.current > 0 && st.n >= jobAt.current) { closing.current = g || true; history.go(jobAt.current - 1 - st.n); return true; }
    return go2({ tab: 'home', group: g }, false);
  };
  // One level back: the history entry before this one, or the parent when there is none (a step to the one before,
  // a first step or a page to the home page). A group page goes home.
  const back = () => {
    const st = history.state;
    if (tab === 'home' && group && !job) return go2({ tab: 'home' });
    if (st && st.sid === sid && st.n > 0) { history.back(); return; }
    if (job && step > 0 && !jobDone) { setStep(step - 1); replace({ job, step: step - 1, group }); return; }
    go2(job && group ? { tab: 'home', group } : { tab: 'home' });
  };
  // Browser Back and Forward. Inside one open job only the screen changes (forward only as far as Next has been). A job
  // entry for another job opens that job fresh at its first screen. A finished job, or a job for the committee, goes home.
  useEffect(() => {
    const on = async e => {
      const st = e.state, cur = view.current;
      const mine = st && st.sid === sid;
      depth.current = mine ? st.n : 0;
      let v = mine ? { tab: st.tab, room: st.room, job: st.job, step: st.step, group: st.group } : { tab: 'home' };
      // A close that went back in the history: already asked, show the group page it went back to.
      const closed = closing.current; closing.current = false;
      if (closed) {
        v = { tab: 'home', group: typeof closed === 'string' ? closed : null }; replace(v);
        jobAt.current = -1; dirty.clear(); show(v); return;
      }
      if (v.job && cur.job === v.job && !cur.done) {
        // Going forward past the open screen is undone, so Next stays the only way on.
        if (v.step > cur.step) history.back(); else setStep(v.step);
        return;
      }
      const canEdit = !!(dataRef.current && dataRef.current.can_edit);
      // A finished form goes to its group page, the committee to the home page.
      if (v.job && (!canEdit || cur.job === v.job)) { v = canEdit ? { tab: 'home', group: cur.group || groupOf(v.job) } : { tab: 'home' }; replace(v); }
      else if (v.job) { v = { job: v.job, step: 0, fresh: true, group: v.group }; replace(v); }
      if (!(await leaveOk())) { push(cur.job ? { job: cur.job, step: cur.step, group: cur.group } : { tab: cur.tab, room: cur.room, group: cur.group }); return; }
      if (v.job) jobAt.current = depth.current;
      dirty.clear(); show(v);
    };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const nav = { at: step, next: n => { setStep(n); push({ job, step: n, group }); }, back, close: closeJob, open: openJob, finished: () => setJobDone(true),
    homeLabel: group ? 'กลับไปที่ ' + GROUP_TITLES[group] : '' };
  const ro = !(data && data.can_edit);
  const portal = +scriptV >= PORTAL_SCRIPT_V;
  const unitOf = useMemo(() => data ? Object.fromEntries(data.units.map(u => [u.room_no, u])) : {}, [data]);
  const rows = useMemo(() => {
    if (!data) return [];
    const tagsBy = {}; data.tags.forEach(t => { if (t.room_no) (tagsBy[t.room_no] = tagsBy[t.room_no] || []).push(t); });
    const openBy = {}; data.items.forEach(i => { if (i.item_state !== 'ปิด') openBy[i.room_no] = (openBy[i.room_no] || 0) + 1; });
    const ql = q.trim().toLowerCase().replace(/\s+/g, '');
    return data.units.map(u => { const tags = tagsBy[u.room_no] || []; return { u, tags, heldTags: tags.filter(held), open: openBy[u.room_no] || 0, miss: missing(u, tags) }; })
      .filter(r => (!pri || r.u.juristic_priority === pri) && (!onlyArrears || r.u.common_fee_status === ARREARS) && (!onlyOpen || r.open) && (!onlyMissing || r.miss.length) &&
        (!res || (res === 'none' ? !r.u.resident_type : r.u.resident_type === res)) &&
        (!tagF || (tagF === 'none' ? !r.heldTags.length : tagF === 'any' ? r.heldTags.length : tagF === 'wait' ? r.heldTags.some(t => t.tag_status === 'รอรับ') : r.heldTags.some(t => type(t) === tagF))))
      .filter(r => !ql || [r.u.room_no, r.u.address_no, ownerName(r.u), tenantName(r.u), r.u.owner_phone, r.u.owner_phone_2, r.u.tenant_phone, r.u.tenant_phone_2, ...r.tags.map(t => t.serial + ' ' + plateText(t))].join(' ').toLowerCase().replace(/\s+/g, '').includes(ql))
      .sort((a, b) => houseNo(a.u.address_no) - houseNo(b.u.address_no) || roomSort(a.u, b.u));
  }, [data, q, pri, res, tagF, onlyArrears, onlyOpen, onlyMissing]);
  if (!data) return html`<div class="wrap">${err ? html`<div class="msg bad">${err}</div>` : 'กำลังโหลดทะเบียน…'}</div>`;
  const heldTags = data.tags.filter(t => t.room_no && held(t));
  const ors = heldTags.filter(t => type(t) === 'OR');
  const unit = sel && sel !== 'new' && unitOf[sel];
  const openVios = (data.vios || []).filter(v => !yes(v.resolved)).length;
  const endingN = endingList(data).filter(r => r.group !== 'none').length;
  const removedN = data.removed ? data.removed.units.length + data.removed.plates.length + data.removed.items.length : 0;
  // The pages, in four groups (P, 17 Dec 2026: "reorganize the functions to categories that are intuitive instead of
  // show listing buttons"). The menu sits on the left, the open page's group and name over the page.
  const openItems = data.items.filter(i => i.item_state !== 'ปิด').length;
  const fixRows = fixList(data);
  const NAV = [
    ['ทะเบียน', [['units', 'ห้องและป้าย'], ['tags', 'ป้ายทั้งหมด'], ['plates', 'ทะเบียนรถในประวัติ'], ['fix', 'ข้อมูลที่ต้องแก้', fixRows.length]]],
    ['ติดตามงาน', [['day', 'สรุปประจำวัน'], ['ending', 'ป้ายผู้เช่าใกล้หมด', endingN], ['items', 'งานติดตาม', openItems], ['vios', 'ความผิด', openVios], ['fines', 'ค่าปรับนิติ', (data.fine_hints || []).length]]],
    ['การตรวจป้าย', [['scans', 'ประวัติการสแกน'], ['photos', 'คลังรูป'], ['letters', 'ตัวอักษรที่สอน']]],
    ['ระบบ', [...(ro ? [] : [['users', 'ผู้ใช้งาน']]), ...(portal ? [['log', 'ประวัติการแก้ไข'], ['removed', 'รายการที่ลบ', removedN]] : []), ['backup', 'สำรองข้อมูล']]],
  ];
  // Where the page is: หน้าแรก › group › page, หน้าแรก › group of tiles, or หน้าแรก › group › job. หน้าแรก is a button,
  // and so is the group over a step form.
  const here = tab === 'home' ? [...(group ? [GROUP_TITLES[group]] : []), ...(job ? [JOB_TITLES[job]] : [])]
    : (NAV.map(([g, items]) => [g, items.find(([k]) => k === tab)]).filter(x => x[1]).map(([g, it]) => [g, it[1]])[0] || [NAV[0][0], NAV[0][1][0][1]]);
  const atRoot = tab === 'home' && !job && !group;
  // ป้ายถูกระงับ counts every ป้าย on a car whose unit is in arrears, also one marked หมดอายุ, which ป้ายที่ออกแล้ว leaves out.
  const suspended = data.tags.filter(t => t.room_no && suspendedTag(t)).length, waiting = heldTags.filter(t => t.tag_status === 'รอรับ').length;
  const arrearsUnits = data.units.filter(u => u.common_fee_status === ARREARS).length;
  const orRent = ors.reduce((s, t) => s + rentOf(t), 0);
  const clear = () => { setQ(''); setPri(''); setRes(''); setTagF(''); setOnlyArrears(false); setOnlyOpen(false); setOnlyMissing(false); };
  // Each figure in the overview opens the list it counts, with the matching filter (review A2, P, 18 Dec 2026).
  jumpRef.current = (...a) => jump(...a);
  const jump = async (t, f = {}) => {
    if (!(await go2({ tab: t, room: sel, tagInit: f }))) return; setJumpN(n => n + 1);
    if (t === 'units') { clear(); if (f.arrears) setOnlyArrears(true); }
  };
  const fig = (k, label, value, go, o = {}) => html`<div class="ov-link" role="button" tabIndex="0" data-ov=${k} data-ending-stat=${o.stat === 'ending' ? '' : undefined} title=${'เปิดรายการ: ' + label} onClick=${go}
    onKeyDown=${e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }}><dt>${label}</dt><dd class=${o.hot ? 'hot' : ''}>${value}</dd>${o.note ? html`<dt class="ov-note">${o.note}</dt>` : ''}</div>`;
  // The overview (งานวันนี้) sits on the home page only. The figures that ask for action are one compact row, the
  // others fold under ดูตัวเลขทั้งหมด (P, 18 Dec 2026: "declutter the home page"). Each still opens the list it counts.
  const overview = html`<section class="overview compact" aria-label="ภาพรวมทะเบียน">
      <dl class="ov-act">
        ${fig('wait', 'ป้ายรอรับ', waiting, () => jump('tags', { st: 'รอรับ' }), { hot: waiting })}
        ${fig('susp', 'ป้ายถูกระงับ (ค้างส่วนกลาง)', suspended, () => jump('units', { arrears: true }), { hot: suspended, note: 'ห้องค้างส่วนกลาง ' + arrearsUnits + ' ห้อง' })}
        ${fig('ending', 'ป้ายผู้เช่าหมดหรือใกล้หมด (' + SOON_DAYS + ' วัน)', endingN, () => jump('ending'), { hot: endingN, stat: 'ending' })}
        ${fig('items', 'งานติดตามที่เปิดอยู่', openItems, () => jump('items'), { hot: openItems })}
        ${fig('vios', 'ความผิดที่ยังไม่ปิด', openVios, () => jump('vios'), { hot: openVios })}
        ${fig('fix', 'ข้อมูลที่ต้องแก้', fixRows.length, () => jump('fix'), { hot: fixRows.length })}</dl>
      <details class="ov-more" data-ov-more><summary>ดูตัวเลขทั้งหมด</summary><div class="ov-more-box">
        <div class="ov-group"><div class="ov-h">ทะเบียน</div><dl>
          ${fig('units', 'ห้อง', data.units.length, () => jump('units'))}
          ${fig('held', 'ป้ายที่ออกแล้ว', heldTags.length, () => jump('tags', { st: 'held' }), { note: 'ใช้งาน ' + (heldTags.length - waiting) + ' · รอรับ ' + waiting })}</dl></div>
        <div class="ov-group" data-or-stat><div class="ov-h">ป้ายส้ม (OR)</div><dl>
          ${fig('or', 'ป้ายส้มที่ใช้อยู่', ors.length, () => jump('tags', { ty: 'OR', st: 'held' }))}
          ${fig('or_rent', 'ค่าเช่าป้ายส้มต่อเดือน (ตามทะเบียน)', html`${orRent.toLocaleString()} <small>บาท</small>`, () => jump('tags', { ty: 'OR', st: 'held' }), { note: 'ใบละ ' + OR_RENT.toLocaleString() + ' บาท/เดือน · ยอดตามสัญญา ไม่ใช่เงินที่รับแล้ว' })}</dl>
          ${ors.some(rentOff) && html`<div class="small warn-text">ค่าเช่าไม่ใช่ ${OR_RENT.toLocaleString()} บาท: ${ors.filter(rentOff).map(t => t.serial).join(', ')}</div>`}</div>
      </div></details>
    </section>`;
  return html`<div class="wrap">
    ${!portal && html`<div class="msg warn">สคริปต์ฐานข้อมูลยังเป็นเวอร์ชัน ${scriptV || '?'} การลบ ประวัติการแก้ไข และการเพิ่มเลขป้ายจะใช้ได้เมื่อ deploy สคริปต์เวอร์ชัน ${PORTAL_SCRIPT_V}</div>`}
    <div class="desk">
    <nav class="side" aria-label="เมนูหน้าสำนักงาน">
      <div class="nav-top"><button class=${'nav-item nav-home' + (tab === 'home' ? ' on' : '')} data-tab="home" aria-current=${tab === 'home' ? 'page' : null} onClick=${() => setTab('home')}><span>หน้าแรก</span></button></div>
      ${NAV.map(([g, items]) => html`<div class="nav-group"><div class="nav-h">${g}</div>
        ${items.map(([k, label, count]) => html`<button class=${'nav-item' + (tab === k ? ' on' : '')} data-tab=${k} aria-current=${tab === k ? 'page' : null} onClick=${() => setTab(k)}>
          <span>${label}</span>${count ? html`<span class="count">${count}</span>` : ''}</button>`)}</div>`)}
      <div class="nav-foot"><div class="small">${ro ? 'ดูอย่างเดียว (กรรมการ)' : 'แก้ไขได้ (สำนักงานนิติฯ)'}</div>
        <button onClick=${async () => { if (await leaveOk()) { dirty.clear(); load(); } }}>โหลดข้อมูลใหม่</button></div>
    </nav>
    <main class="page">
    <div class="page-top">${atRoot ? '' : html`<button class="back-btn" data-back onClick=${back}>← กลับ</button>`}
      <div class="crumb"><button type="button" class="crumb-home" data-crumb-home onClick=${() => setTab('home')}>หน้าแรก</button>${here.map((x, i) => html` › ${i === here.length - 1 ? html`<b>${x}</b>`
        : job && group && i === 0 ? html`<button type="button" class="crumb-home" data-crumb-group onClick=${() => closeJob(false)}>${x}</button>` : html`<span>${x}</span>`}`)}</div></div>
    ${err && html`<div class="msg bad">${err}</div>`}
    ${orOpen && html`<${OrIssue} data=${data} unitOf=${unitOf} reload=${load} room=${orOpen === true ? '' : orOpen} close=${() => setOr(false)} openUnit=${openUnit} />`}
    ${tab === 'home' ? html`<${HOME.Home} data=${data} ro=${ro} portal=${portal} unitOf=${unitOf} overview=${overview} reload=${load} openUnit=${openUnit} go=${go} setOr=${setOr}
        job=${job} jobN=${jobN} nav=${nav} group=${group} openGroup=${openGroup}
        counts=${{ handover: waiting, renew: endingN, vios: openVios, items: openItems, fix: fixRows.length, money: arrearsUnits }} />`
    : tab === 'items' ? html`<${Items} data=${data} ro=${ro} portal=${portal} reload=${load} openUnit=${openUnit} unitOf=${unitOf} />`
    : tab === 'tags' ? html`<${TagsTab} key=${'tags' + jumpN} init=${tagInit} data=${data} ro=${ro || !portal} reload=${load} openUnit=${openUnit} unitOf=${unitOf} issueOr=${ro ? null : () => setOr(true)} />`
    : tab === 'fix' ? html`<${FixTab} rows=${fixRows} openUnit=${openUnit} unitOf=${unitOf} ro=${ro || !portal} reload=${load} outcomes=${data.review_outcomes} />`
    : tab === 'day' ? html`<${DayTab} data=${data} ro=${ro} portal=${portal} reload=${load} openUnit=${openUnit} unitOf=${unitOf} scriptV=${scriptV} />`
    : tab === 'ending' ? html`<${EndingTab} data=${data} openUnit=${openUnit} unitOf=${unitOf} />`
    : tab === 'plates' ? html`<${PlatesTab} data=${data} openUnit=${openUnit} unitOf=${unitOf} />`
    : tab === 'fines' ? html`<${FinesTab} data=${data} openUnit=${openUnit} unitOf=${unitOf} reload=${load} />`
    : tab === 'vios' ? html`<${ViosTab} data=${data} ro=${ro} reload=${load} openUnit=${openUnit} unitOf=${unitOf} scriptV=${scriptV} />`
    : tab === 'scans' ? html`<${ScansTab} data=${data} openUnit=${openUnit} unitOf=${unitOf} />`
    : tab === 'log' ? html`<${LogTab} data=${data} openUnit=${openUnit} unitOf=${unitOf} />`
    : tab === 'removed' ? html`<${RemovedTab} data=${data} ro=${ro} reload=${load} openUnit=${openUnit} />`
    : tab === 'users' ? html`<${UsersTab} ro=${ro} />`
    : tab === 'backup' ? html`<${BackupTab} ro=${ro} scriptV=${scriptV} reload=${load} />`
    : tab === 'letters' ? html`<${LettersTab} ro=${ro} />`
    : tab === 'photos' ? html`<${PL.LibraryTab} data=${data} ro=${ro} unitOf=${unitOf} reload=${load} />`
    : html`<div class="cols">
      <div>
        <div class="filters"><input placeholder="ค้นหา ห้อง บ้านเลขที่ ชื่อ เบอร์ ป้าย ทะเบียน" value=${q} onChange=${e => setQ(e.target.value)} />
          ${!ro && html`<button class="orange-btn" onClick=${() => setOr(sel && sel !== 'new' ? sel : true)}>+ ป้ายส้ม</button>`}</div>
        <div class="filters">
          <select value=${res} onChange=${e => setRes(e.target.value)}><option value="">ผู้อยู่อาศัยทั้งหมด</option><option value=${OWNER}>${OWNER}</option><option value=${TENANT}>${TENANT}</option><option value="none">ยังไม่ระบุ</option></select>
          <select value=${tagF} onChange=${e => setTagF(e.target.value)}><option value="">ป้ายทั้งหมด</option><option value="any">มีป้าย</option><option value="none">ไม่มีป้าย</option><option value="wait">มีป้ายรอรับ</option>${TYPES.map(x => html`<option value=${x}>มีป้าย ${x}</option>`)}</select>
          <select value=${pri} onChange=${e => setPri(e.target.value)}><option value="">งานด่วนทั้งหมด</option>${data.lists.priorities.map(p => html`<option value=${p}>${p}</option>`)}</select>
          <label><input type="checkbox" checked=${onlyArrears} onChange=${e => setOnlyArrears(e.target.checked)} />ค้างส่วนกลาง</label>
          <label><input type="checkbox" checked=${onlyOpen} onChange=${e => setOnlyOpen(e.target.checked)} />มีงานค้าง</label>
          <label><input type="checkbox" checked=${onlyMissing} onChange=${e => setOnlyMissing(e.target.checked)} />ข้อมูลไม่ครบ</label>
          <span class="small">${rows.length} ห้อง</span>${(q || pri || res || tagF || onlyArrears || onlyOpen || onlyMissing) && html`<button onClick=${clear}>ล้างตัวกรอง</button>`}</div>
        <div class="list"><table><tr><th>บ้านเลขที่</th><th>ห้อง</th><th>เจ้าของ / ผู้เช่า</th><th>ป้าย</th><th>งานด่วน</th></tr>
          ${rows.map(r => html`<tr class=${'row' + (sel === r.u.room_no ? ' sel' : '')} onClick=${() => setSel(r.u.room_no)}>
            <td class="mono">${r.u.address_no}</td><td class="mono">${r.u.room_no}</td>
            <td>${ownerName(r.u) || html`<span class="pill bad">ไม่มีชื่อเจ้าของ</span>`}${r.u.resident_type === TENANT && html`<div class="small">ผู้เช่า: ${tenantName(r.u) || '—'}</div>`}${r.u.common_fee_status === ARREARS && html`<div><span class="pill bad">ค้างส่วนกลาง</span></div>`}${r.miss.length ? html`<div class="small warn-text">ยังขาด: ${r.miss.join(', ')}</div>` : ''}</td>
            <td>${r.tags.map(t => html`<span class=${'pill ' + (type(t) === 'OR' && held(t) ? 'orange' : suspendedTag(t) ? 'bad' : !held(t) ? 'muted' : t.tag_status === 'รอรับ' ? 'warn' : 'ok')}>${t.serial}</span>`)}</td>
            <td>${r.u.juristic_priority && html`<span class="pill warn">${r.u.juristic_priority}</span>`}${r.open ? html`<div class="small">${r.open} งานเปิด</div>` : ''}</td></tr>`)}
        </table></div>
        ${!ro && html`<div class="list-foot small" data-add-unit-foot>ทะเบียนมีครบ ${data.units.length} ห้องแล้ว เพิ่มห้องใหม่เฉพาะห้องที่ไม่มีในรายการ
          <button class="link-btn" data-add-unit onClick=${() => setSel('new')}>+ เพิ่มห้องใหม่</button></div>`}
      </div>
      <div>
        ${sel === 'new' ? html`<${AddUnit} data=${data} reload=${load} done=${room => setSelRaw(room || null)} />`
        : unit ? html`<${UnitPanel} key=${unit.room_no} unit=${unit} data=${data} ro=${ro} reload=${load} portal=${portal} />` : html`<div class="card empty"><${Pet} p=${CAST.users} h=${120} /><div class="small">เลือกห้องจากรายการทางซ้าย</div></div>`}</div>
    </div>`}
    </main></div>
  </div>`;
}

function App() {
  const [user, setUser] = useState(null), [notice, setNotice] = useState(''), [scriptV, setScriptV] = useState(0);
  useEffect(() => { if (URL_) fetch(URL_).then(r => r.json()).then(j => setScriptV(+(j && j.v) || 0)).catch(() => {}); }, []);
  const out = msg => { dirty.clear(); Object.assign(session, { token: '', pin: '', user: null }); setUser(null); setNotice(typeof msg === 'string' ? msg : ''); };
  signOut = out;
  return html`<div>
    <div class="phone-note">หน้านี้ใช้บนคอมพิวเตอร์เท่านั้น บนมือถือใช้แอปสแกนป้ายที่ <a href="../">หน้าแรก</a></div>
    <div class="app">
      <div class="top"><img class="logo" src="../assets/brixton-logo.png" alt="Brixton" /><div><h1>ทะเบียนป้ายจอดรถ</h1><div class="sub">BRIXTON PHAHOL 50 · สำนักงานนิติฯ</div></div><span class="sp"></span>
        ${user && html`<span>${user.name} · ${user.role === 'office' ? 'สำนักงานนิติฯ' : 'กรรมการ'}</span><button onClick=${async () => { if (await leaveOk()) out(); }}>ออกจากระบบ</button>`}</div>
      <div class="stripe"></div>
      ${user ? html`<${Desk} user=${user} onOut=${out} scriptV=${scriptV} />` : html`<div>${notice && html`<div class="msg bad" style="max-width:360px;margin:20px auto 0">${notice}</div>`}<${Login} onIn=${u => { setNotice(''); setUser(u); }} /></div>`}
    </div>
    <${ConfirmHost} /><${ToastHost} />
  </div>`;
}
ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
