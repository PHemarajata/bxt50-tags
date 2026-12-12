// Brixton Phahol 50 · Vehicle Tag Register — Apps Script backend (v3: personal PINs + access log + in-app user management)
//
// REPOSITORY COPY. This is the live Code.gs as pasted by P on 5 Dec 2026, with one change:
// WRITE_KEY and PHOTO_FOLDER_ID are read from Script Properties instead of being typed in.
// Before deploying this copy, open Project Settings → Script Properties and add:
//   WRITE_KEY        the same value as writeKey in config.js (it also salts every PIN hash,
//                    so a different value makes every existing PIN stop working)
//   PHOTO_FOLDER_ID  the Drive folder ID where vehicle photos are saved
//
// Photos: run authorizeDrive once from the editor (▶ Run) to grant Drive permission — deploying alone does NOT ask. Then deploy a new version.
// Auto sign-out: change IDLE_MINUTES below (then deploy a new version). The app reads it from the script.
// The sheet can (and should) be PRIVATE: Share → General access → Restricted. The app reads everything through this script.
// Setup (one time):
//  1. Register sheet → Extensions → Apps Script. Replace all code with this file. Save.
//  2. Set the WRITE_KEY script property to your own secret; put the same value in config.js → writeKey.
//  3. Run the function `setup` once (▶ in the editor) → authorise. It creates the Users and Access tabs.
//  4. Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone → Deploy. Copy the /exec URL into config.js → scriptUrl.
//     After later code changes: Deploy → Manage deployments → ✎ → Version: New → Deploy.
//  5. Add staff in the Users tab: user_id (e.g. OF01), name, role (office | committee | guard), type a 4-digit PIN in set_pin (must be unique per user), active = ใช่.
//     Then sheet menu "Tag Register" → "Hash pending PINs" (plain PINs are replaced with a salted hash). Reload the menu with F5 if missing.
//  Roles: office = edit; committee = view all; guard = limited view. Only office can write — enforced here.

const PROPS = PropertiesService.getScriptProperties();
const WRITE_KEY = PROPS.getProperty('WRITE_KEY');
if (!WRITE_KEY) throw new Error('Set the WRITE_KEY script property (Project Settings → Script Properties).');
const IDLE_MINUTES = 5;     // auto sign-out after this many minutes with no activity (app + server)
const SESSION_HOURS = 12;   // hard cap: sign in again after this many hours regardless of activity
const INVITE_HOURS = 48;    // how long an invite / PIN-reset link stays valid
const MAX_FAILED = 10;      // failed PIN / invite attempts (all devices) before sign-in pauses
const LOCK_MINUTES = 15;    // pause length after MAX_FAILED
const TH_MONTHS = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const USER_COLS = ['user_id', 'name', 'role', 'pin_hash', 'set_pin', 'active', 'last_login', 'invite_hash', 'invite_exp'];
const USER_LABELS = ['รหัสผู้ใช้ / User ID', 'ชื่อ / Name', 'บทบาท / Role (office·committee·guard)', 'PIN (hash) / อย่าแก้', 'ตั้ง PIN ใหม่ / Type new PIN here', 'ใช้งาน / Active (ใช่·ไม่)', 'เข้าใช้ล่าสุด / Last login', 'คำเชิญ (hash) / อย่าแก้', 'คำเชิญหมดอายุ / Invite expires'];
const ACCESS_COLS = ['timestamp', 'user_id', 'name', 'role', 'action', 'serial', 'detail'];
const ACCESS_LABELS = ['เวลา / Time', 'รหัสผู้ใช้ / User ID', 'ชื่อ / Name', 'บทบาท / Role', 'การกระทำ / Action', 'เลขที่บัตร / Serial', 'รายละเอียด / Detail'];

function onOpen() { SpreadsheetApp.getUi().createMenu('Tag Register').addItem('Hash pending PINs', 'hashPendingPins').addItem('Setup tabs', 'setup').addToUi(); }
function setup() {
  const ss = SpreadsheetApp.getActive();
  const mk = (name, cols, labels) => {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, cols.length).setValues([cols]); sh.getRange(2, 1, 1, labels.length).setValues([labels]).setFontWeight('bold'); sh.setFrozenRows(2); }
    return sh;
  };
  mk('Users', USER_COLS, USER_LABELS);
  mk('Access', ACCESS_COLS, ACCESS_LABELS);
  onOpen();
}
function thaiNow() {
  const d = new Date(); const p = n => ('0' + n).slice(-2);
  return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${String(d.getFullYear() + 543).slice(2)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function out(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function hashPin(pin) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, WRITE_KEY + ':' + String(pin).trim(), Utilities.Charset.UTF_8);
  return raw.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function hashPendingPins() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh);
  const n = sh.getLastRow() - 2; if (n <= 0) return;
  const pending = sh.getRange(3, col.set_pin, n, 1).getValues();
  const existing = sh.getRange(3, col.pin_hash, n, 1).getValues().map(r => String(r[0]).trim());
  let done = 0; const bad = [];
  pending.forEach((r, i) => {
    const v = String(r[0]).trim(); if (!v) return;
    if (!/^\d{4}$/.test(v)) { bad.push('row ' + (i + 3) + ': PIN must be exactly 4 digits'); return; }
    const hsh = hashPin(v);
    if (existing.some((e, j) => j !== i && e === hsh)) { bad.push('row ' + (i + 3) + ': PIN already used by another user'); return; }
    sh.getRange(i + 3, col.pin_hash).setValue(hsh); sh.getRange(i + 3, col.set_pin).setValue(''); existing[i] = hsh; done++;
  });
  SpreadsheetApp.getUi().alert(done + ' PIN(s) hashed.' + (bad.length ? '\n\nSkipped:\n' + bad.join('\n') : ''));
}
function headerMap(sh) {
  const keys = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const m = {}; keys.forEach((k, i) => { if (k) m[String(k).trim()] = i + 1; }); return m;
}
function ensureUserCols() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh);
  USER_COLS.forEach((k, i) => { if (!col[k]) { const c = sh.getLastColumn() + 1; sh.getRange(1, c).setValue(k); sh.getRange(2, c).setValue(USER_LABELS[i]).setFontWeight('bold'); } });
  return sh;
}
function users() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); if (!sh || sh.getLastRow() < 3) return [];
  const col = headerMap(sh); const rows = sh.getRange(3, 1, sh.getLastRow() - 2, sh.getLastColumn()).getValues();
  return rows.map((r, i) => ({ row: i + 3, user_id: String(r[col.user_id - 1]).trim(), name: String(r[col.name - 1]).trim(), role: String(r[col.role - 1]).trim().toLowerCase(), pin_hash: String(r[col.pin_hash - 1]).trim(), active: /^(ใช่|yes|y|true|1)$/i.test(String(r[col.active - 1]).trim()), last_login: col.last_login ? String(r[col.last_login - 1]) : '', invite_hash: col.invite_hash ? String(r[col.invite_hash - 1]).trim() : '', invite_exp: col.invite_exp ? +r[col.invite_exp - 1] || 0 : 0 })).filter(u => u.user_id);
}
function logAccess(u, action, serial, detail) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Access'); if (!sh) return;
  sh.appendRow([thaiNow(), u.user_id || '', u.name || '', u.role || '', action, serial || '', detail || '']);
}
function session(token) {
  if (!token) return null;
  const c = CacheService.getScriptCache(); const raw = c.get('s:' + token); if (!raw) return null;
  const s = JSON.parse(raw);
  if (Date.now() - (s.issued || 0) > SESSION_HOURS * 3600e3) { c.remove('s:' + token); return null; }
  c.put('s:' + token, raw, IDLE_MINUTES * 60); // sliding idle window
  return s;
}
function newSession(u) {
  const token = Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('s:' + token, JSON.stringify({ user_id: u.user_id, name: u.name, role: u.role, issued: Date.now() }), IDLE_MINUTES * 60);
  return token;
}

function doGet() { return out({ ok: true, service: 'bxt-tag-register', v: 3, users: users().filter(u => u.active).length, idle_minutes: IDLE_MINUTES }); }

// POST JSON (text/plain). Actions:
//  bootstrap    { key, user_id, name, new_pin }           → only when Users tab is empty: creates the first office user
//  login        { key, pin }                              → { ok, token, user_id, name, role }
//  data         { key, token }                            → register for this role (guard: limited fields, violation counts only)
//  log          { key, token, serial, detail }           → records a record view
//  updateTag    { key, token, pin, serial, fields }       → office only; pin re-verified
//  addViolation { key, token, pin, fields }               → office only; pin re-verified
//  updateViolation { key, token, pin, violation_id, serial, fields } → office only; pin re-verified; close or edit one violation (changed fields only)
//  listUsers    { key, token }                            → office only; [{user_id,name,role,active,last_login}]
//  setPin       { key, token, pin, user_id, new_pin }     → office only; pin = office's own PIN; new_pin 4 digits, unique
//  setActive    { key, token, pin, user_id, active }      → office only
//  addUser      { key, token, pin, name, role }           → office only; auto user_id; returns one-time invite code
//  reinvite     { key, token, pin, user_id }              → office only; clears PIN, returns new invite (forgot PIN / new phone)
//  redeem       { key, code, new_pin }                    → no sign-in; new user sets own PIN with the invite code
function doPost(e) {
  let b; try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad json' }); }
  if (b.key !== WRITE_KEY) return out({ ok: false, error: 'unauthorised' });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (b.action === 'bootstrap') {
      if (users().length) return out({ ok: false, error: 'users exist' });
      const r = addUser({ user_id: b.user_id || 'OF01', name: b.name, role: 'office', new_pin: b.new_pin }, { user_id: 'bootstrap', name: 'bootstrap', role: 'office' });
      return out(r);
    }
    if ((b.action === 'login' || b.action === 'redeem') && locked()) return out({ ok: false, error: 'locked' });
    if (b.action === 'redeem') { const r = redeem(b); if (!r.ok && r.error === 'invite') failed(); return out(r); }
    if (b.action === 'login') {
      if (!/^\d{4}$/.test(String(b.pin || ''))) return out({ ok: false, error: 'pin' });
      const h = hashPin(b.pin || ''); const u = users().find(x => x.active && x.pin_hash === h);
      if (!u) { logAccess({ user_id: '?', role: '?' }, 'login_failed', '', 'pin ' + String(b.pin || '').length + ' digits'); failed(); return out({ ok: false, error: 'pin' }); }
      const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh); if (col.last_login) sh.getRange(u.row, col.last_login).setValue(thaiNow());
      logAccess(u, 'login', '', '');
      return out({ ok: true, token: newSession(u), user_id: u.user_id, name: u.name, role: u.role, idle_minutes: IDLE_MINUTES });
    }
    const s0 = session(b.token); if (!s0) return out({ ok: false, error: 'session' });
    const live = users().find(x => x.user_id === s0.user_id && x.active);
    if (!live) { CacheService.getScriptCache().remove('s:' + b.token); logAccess(s0, 'session_revoked', '', 'user removed or suspended'); return out({ ok: false, error: 'session' }); }
    const s = { user_id: live.user_id, name: live.name, role: live.role };
    if (b.action === 'ping') return out({ ok: true });
    if (b.action === 'photo') return out(getPhoto(b, s));
    if (b.action === 'data') return out(getData(s));
    if (b.action === 'log') { logAccess(s, 'view', b.serial, b.detail || ''); return out({ ok: true }); }
    const OFFICE = ['updateTag', 'addViolation', 'updateViolation', 'listUsers', 'setPin', 'setActive', 'addUser', 'reinvite', 'cancelInvite'];
    if (OFFICE.indexOf(b.action) >= 0) {
      if (s.role !== 'office') { logAccess(s, 'denied', b.serial || (b.fields || {}).serial, b.action); return out({ ok: false, error: 'office only' }); }
      if (b.action === 'listUsers') return out({ ok: true, users: users().map(u => ({ user_id: u.user_id, name: u.name, role: u.role, active: u.active, last_login: u.last_login, pending: !!u.invite_hash, invite_exp: u.invite_exp ? thaiDate(u.invite_exp) : '', expired: !!u.invite_hash && u.invite_exp < Date.now() })) });
      const u = users().find(x => x.user_id === s.user_id && x.active);
      if (!u || u.pin_hash !== hashPin(b.pin || '')) return out({ ok: false, error: 'pin' });
      if (b.action === 'updateTag') return out(updateTag(b, s));
      if (b.action === 'addViolation') return out(addViolation(b, s));
      if (b.action === 'updateViolation') return out(updateViolation(b, s));
      if (b.action === 'setPin') return out(setPin(b, s));
      if (b.action === 'setActive') return out(setActive(b, s));
      if (b.action === 'addUser') return out(addUser(b, s));
      if (b.action === 'reinvite') return out(reinvite(b, s));
      if (b.action === 'cancelInvite') return out(cancelInvite(b, s));
    }
    return out({ ok: false, error: 'unknown action' });
  } catch (err) { return out({ ok: false, error: String(err) }); }
  finally { lock.releaseLock(); }
}

const PROTECTED = ['serial', 'tag_type', 'vehicle_class', 'owner_type', 'violation_count'];
function updateTag(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(sh);
  const serials = sh.getRange(3, col.serial, sh.getLastRow() - 2, 1).getValues().map(r => String(r[0]).trim());
  const i = serials.indexOf(String(b.serial).trim()); if (i < 0) return { ok: false, error: 'serial not found' };
  const row = i + 3, written = [], changes = [];
  if (b.photo_b64) {
    const d = new Date(); const stamp = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
    const file = photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(b.photo_b64), 'image/jpeg', b.serial + '_' + stamp + '.jpg'));
    b.fields = Object.assign({}, b.fields, { vehicle_photo: file.getUrl() });
  }
  Object.keys(b.fields || {}).forEach(k => {
    if (!col[k] || PROTECTED.indexOf(k) >= 0) return;
    const cell = sh.getRange(row, col[k]); const before = String(cell.getValue()); const after = b.fields[k] == null ? '' : String(b.fields[k]);
    if (before !== after) { cell.setValue(after); written.push(k); changes.push(k + ': "' + before + '" → "' + after + '"'); }
  });
  if (col.updated_at) sh.getRange(row, col.updated_at).setValue(thaiNow());
  if (col.updated_by) sh.getRange(row, col.updated_by).setValue(s.name + ' (' + s.user_id + ')');
  logAccess(s, 'edit', b.serial, changes.join(' | '));
  return { ok: true, row, written };
}
function addViolation(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Violations'); const col = headerMap(sh);
  const n = Math.max(0, sh.getLastRow() - 2) + 1; const id = 'V' + ('0000' + n).slice(-4);
  const rowVals = new Array(sh.getLastColumn()).fill('');
  const f = Object.assign({}, b.fields || {}); if (!String(f.datetime || '').trim()) f.datetime = thaiNow(); f.violation_id = id;
  if (!String(f.reported_by || '').trim()) f.reported_by = s.name;
  Object.keys(f).forEach(k => { if (col[k]) rowVals[col[k] - 1] = f[k] == null ? '' : String(f[k]); });
  sh.appendRow(rowVals);
  logAccess(s, 'violation', f.serial, id + ' | ' + Object.keys(f).filter(k => k !== 'violation_id' && k !== 'serial' && String(f[k]).trim()).map(k => k + ': "' + f[k] + '"').join(' | '));
  return { ok: true, violation_id: id };
}

// Close or edit one violation (office only). doPost has already taken the lock, checked the session
// and re-verified the office PIN. The app sends only the fields that changed. The first save adds
// close_note, closed_by, closed_at, updated_by and updated_at at the right end of Violations
// (English key in row 1, Thai label in row 2). Each change is logged in Access as
// close_violation or edit_violation.
const VIO_EDITABLE = ['type', 'notes', 'datetime', 'reported_by', 'resolved', 'close_note'];
const VIO_EXTRA = { close_note: 'บันทึกการปิดเรื่อง / Closing note', closed_by: 'ปิดเรื่องโดย / Closed by', closed_at: 'วันที่ปิดเรื่อง / Closed at', updated_by: 'แก้ไขล่าสุดโดย / Updated by', updated_at: 'แก้ไขล่าสุดเมื่อ / Updated at' };

function updateViolation(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Violations');
  if (!sh) return { ok: false, error: 'no Violations tab' };
  let col = headerMap(sh);
  if (!col.violation_id) return { ok: false, error: 'violation_id column not found' };
  Object.keys(VIO_EXTRA).forEach(k => {
    if (col[k]) return;
    const c = sh.getLastColumn() + 1;
    sh.getRange(1, c).setValue(k); sh.getRange(2, c).setValue(VIO_EXTRA[k]).setFontWeight('bold');
  });
  col = headerMap(sh);

  const id = String(b.violation_id || '').trim();
  if (!id || sh.getLastRow() < 3) return { ok: false, error: 'not found' };
  const ids = sh.getRange(3, col.violation_id, sh.getLastRow() - 2, 1).getDisplayValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(id); if (i < 0) return { ok: false, error: 'not found' };
  const row = i + 3;
  const cur = sh.getRange(row, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const get = k => (col[k] ? String(cur[col[k] - 1]).trim() : '');
  if (b.serial && col.serial && get('serial') !== String(b.serial).trim()) return { ok: false, error: 'not found' };

  const isYes = v => /^(ใช่|yes|y|true|1)$/i.test(String(v || '').trim());
  const f = b.fields || {};
  const after = k => (f[k] !== undefined && f[k] !== null ? String(f[k]).trim() : get(k));
  if (/^อื่น/.test(after('type')) && !after('notes')) return { ok: false, error: 'กรุณาระบุรายละเอียดสำหรับ "อื่น ๆ"' };
  const wasOpen = !isYes(get('resolved')), nowOpen = !isYes(after('resolved'));
  if (wasOpen && !nowOpen && !after('close_note')) return { ok: false, error: 'กรุณาบันทึกการปิดเรื่อง' };

  // Write only cells that change, so dates and other columns in the row are left as they are.
  const written = [], changes = [];
  const put = (k, v) => {
    if (!col[k]) return;
    const before = get(k); if (before === v) return;
    sh.getRange(row, col[k]).setValue(v); written.push(k); changes.push(k + ': "' + before + '" → "' + v + '"');
  };
  VIO_EDITABLE.forEach(k => { if (f[k] !== undefined && f[k] !== null) put(k, String(f[k]).trim()); });
  if (!written.length) return { ok: true, violation_id: id, row, written };
  const who = s.name + ' (' + s.user_id + ')', now = thaiNow();
  if (wasOpen && !nowOpen) { put('closed_by', who); put('closed_at', now); }
  if (!wasOpen && nowOpen) { put('closed_by', ''); put('closed_at', ''); } // reopened
  sh.getRange(row, col.updated_by).setValue(who);
  sh.getRange(row, col.updated_at).setValue(now);
  logAccess(s, wasOpen && !nowOpen ? 'close_violation' : 'edit_violation', get('serial'), id + ' | ' + changes.join(' | '));
  return { ok: true, violation_id: id, row, written };
}

function setPin(b, s) {
  const np = String(b.new_pin || '').trim();
  if (!/^\d{4}$/.test(np)) return { ok: false, error: 'PIN must be 4 digits' };
  const all = users(); const t = all.find(x => x.user_id === String(b.user_id).trim());
  if (!t) return { ok: false, error: 'user not found' };
  const hsh = hashPin(np);
  if (all.some(x => x.user_id !== t.user_id && x.pin_hash === hsh)) return { ok: false, error: 'PIN already in use' };
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh);
  sh.getRange(t.row, col.pin_hash).setValue(hsh); if (col.set_pin) sh.getRange(t.row, col.set_pin).setValue('');
  logAccess(s, 'set_pin', '', 'for ' + t.user_id + ' (' + t.name + ')');
  return { ok: true };
}
function setActive(b, s) {
  const t = users().find(x => x.user_id === String(b.user_id).trim()); if (!t) return { ok: false, error: 'user not found' };
  if (t.user_id === s.user_id && !b.active) return { ok: false, error: 'cannot deactivate yourself' };
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh);
  sh.getRange(t.row, col.active).setValue(b.active ? 'ใช่' : 'ไม่');
  logAccess(s, b.active ? 'activate_user' : 'deactivate_user', '', t.user_id + ' (' + t.name + ')');
  return { ok: true };
}
function addUser(b, s) {
  const name = String(b.name || '').trim(), role = String(b.role || '').trim().toLowerCase(), np = String(b.new_pin || '').trim();
  if (!name) return { ok: false, error: 'name required' };
  if (['office', 'committee', 'guard'].indexOf(role) < 0) return { ok: false, error: 'role' };
  const sh = ensureUserCols(); const col = headerMap(sh); const all = users();
  let id = String(b.user_id || '').trim().toUpperCase();
  if (!id) id = np ? nextUserId(role, all) : tempId(all);   // invites get a temporary INV- id; the real ID is assigned when the PIN is set
  if (all.some(x => x.user_id === id)) return { ok: false, error: 'user_id exists' };
  const row = new Array(sh.getLastColumn()).fill('');
  row[col.user_id - 1] = id; row[col.name - 1] = name; row[col.role - 1] = role; row[col.active - 1] = 'ใช่';
  let invite = null;
  if (np) {
    if (!/^\d{4}$/.test(np)) return { ok: false, error: 'PIN must be 4 digits' };
    const hsh = hashPin(np); if (all.some(x => x.pin_hash === hsh)) return { ok: false, error: 'PIN already in use' };
    row[col.pin_hash - 1] = hsh;
  } else {
    invite = newInvite(); row[col.invite_hash - 1] = invite.hash; row[col.invite_exp - 1] = invite.exp;
  }
  sh.appendRow(row);
  logAccess(s, 'add_user', '', id + ' (' + name + ', ' + role + ')' + (invite ? ' invite' : ''));
  return invite ? { ok: true, user_id: id, name, role, code: invite.code, expires: thaiDate(invite.exp) } : { ok: true, user_id: id };
}

// Vehicle photos: saved privately in your Drive (folder below). Not shared publicly — the app fetches them through this script for signed-in users only.
// All photos go to this one folder, whoever is using the app — the web app always runs as the account that deployed it.
// That account must have Editor access to the folder. The folder ID is the PHOTO_FOLDER_ID script property.
function photoFolder() {
  const id = PROPS.getProperty('PHOTO_FOLDER_ID');
  if (!id) throw new Error('Set the PHOTO_FOLDER_ID script property (Project Settings → Script Properties).');
  return DriveApp.getFolderById(id);
}
// Run this ONCE from the editor (select authorizeDrive → ▶ Run) to grant Drive permission, then deploy a new version.
function authorizeDrive() {
  const f = photoFolder();
  const test = f.createFile(Utilities.newBlob('ok', 'text/plain', '_permission_test.txt'));
  test.setTrashed(true);
  Logger.log('Drive OK — photos will be saved to: ' + f.getName());
}
function getPhoto(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(sh); if (!col.vehicle_photo) return { ok: false, error: 'no column' };
  const serials = sh.getRange(3, col.serial, sh.getLastRow() - 2, 1).getValues().map(r => String(r[0]).trim());
  const i = serials.indexOf(String(b.serial).trim()); if (i < 0) return { ok: false, error: 'serial not found' };
  const m = String(sh.getRange(i + 3, col.vehicle_photo).getValue()).match(/[-\w]{25,}/); if (!m) return { ok: false, error: 'no photo' };
  const blob = DriveApp.getFileById(m[0]).getBlob();
  logAccess(s, 'view_photo', b.serial, '');
  return { ok: true, data: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}

function thaiDate(ms) { const d = new Date(ms); const p = n => ('0' + n).slice(-2); return d.getDate() + ' ' + TH_MONTHS[d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
function newInvite() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let code = '';
  for (let i = 0; i < 6; i++) code += A[Math.floor(Math.random() * A.length)];
  return { code, hash: hashPin('inv:' + code), exp: Date.now() + INVITE_HOURS * 3600e3 };
}
function reinvite(b, s) {
  const sh = ensureUserCols(); const col = headerMap(sh);
  const t = users().find(x => x.user_id === String(b.user_id).trim()); if (!t) return { ok: false, error: 'user not found' };
  const inv = newInvite();
  sh.getRange(t.row, col.pin_hash).setValue(''); sh.getRange(t.row, col.invite_hash).setValue(inv.hash); sh.getRange(t.row, col.invite_exp).setValue(inv.exp);
  logAccess(s, 'reset_pin_invite', '', t.user_id + ' (' + t.name + ')');
  return { ok: true, user_id: t.user_id, name: t.name, role: t.role, code: inv.code, expires: thaiDate(inv.exp) };
}
function redeem(b) {
  const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), np = String(b.new_pin || '').trim();
  if (!/^\d{4}$/.test(np)) return { ok: false, error: 'PIN must be 4 digits' };
  const h = hashPin('inv:' + code); const all = users(); const t = all.find(x => x.invite_hash && x.invite_hash === h);
  if (!t) { logAccess({ user_id: '?', role: '?' }, 'invite_failed', '', ''); return { ok: false, error: 'invite' }; }
  if (t.invite_exp < Date.now()) return { ok: false, error: 'expired' };
  if (!t.active) return { ok: false, error: 'suspended' };
  const ph = hashPin(np); if (all.some(x => x.user_id !== t.user_id && x.pin_hash === ph)) return { ok: false, error: 'PIN already in use' };
  const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh);
  let finalId = t.user_id;
  if (/^INV-/.test(t.user_id)) { finalId = nextUserId(t.role, all); sh.getRange(t.row, col.user_id).setValue(finalId); }
  sh.getRange(t.row, col.pin_hash).setValue(ph); sh.getRange(t.row, col.invite_hash).setValue(''); sh.getRange(t.row, col.invite_exp).setValue('');
  logAccess({ user_id: finalId, name: t.name, role: t.role }, 'invite_redeemed', '', t.user_id !== finalId ? t.user_id + ' → ' + finalId : '');
  return { ok: true, name: t.name, role: t.role, user_id: finalId };
}

const GUARD_HIDDEN = ['resident_name', 'line_id', 'phone_2', 'address_no', 'notes', 'lease_end', 'previous_serial', 'issued_by', 'updated_by', 'updated_at'];
function readTab(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
  const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o.serial);
}
function getData(s) {
  let tags = readTab('Tags'), vios = readTab('Violations');
  if (s.role === 'guard') {
    tags = tags.map(t => { GUARD_HIDDEN.forEach(k => delete t[k]); return t; });
    vios = vios.map(v => ({ serial: v.serial }));
  }
  logAccess(s, 'load_register', '', tags.length + ' tags');
  return { ok: true, tags, vios };
}

function locked() { return !!CacheService.getScriptCache().get('lock'); }
function failed() {
  const c = CacheService.getScriptCache(); const n = (+c.get('fails') || 0) + 1;
  c.put('fails', String(n), LOCK_MINUTES * 60);
  if (n >= MAX_FAILED) { c.put('lock', '1', LOCK_MINUTES * 60); c.remove('fails'); logAccess({ user_id: '?', role: '?' }, 'lockout', '', n + ' failed attempts'); }
}

function nextUserId(role, all) {
  const prefix = { office: 'OF', committee: 'CM', guard: 'GD' }[role] || 'US';
  const max = all.reduce((m, x) => { const r = x.user_id.match(new RegExp('^' + prefix + '(\\d+)$')); return r ? Math.max(m, +r[1]) : m; }, 0);
  return prefix + ('0' + (max + 1)).slice(-2);
}
function tempId(all) {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let id;
  do { id = 'INV-'; for (let i = 0; i < 4; i++) id += A[Math.floor(Math.random() * A.length)]; } while (all.some(x => x.user_id === id));
  return id;
}
function cancelInvite(b, s) {
  const t = users().find(x => x.user_id === String(b.user_id).trim()); if (!t) return { ok: false, error: 'user not found' };
  if (!/^INV-/.test(t.user_id)) return { ok: false, error: 'only pending invites can be cancelled' };
  SpreadsheetApp.getActive().getSheetByName('Users').deleteRow(t.row);
  logAccess(s, 'cancel_invite', '', t.user_id + ' (' + t.name + ')');
  return { ok: true };
}
