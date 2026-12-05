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

function onOpen() { SpreadsheetApp.getUi().createMenu('Tag Register').addItem('Hash pending PINs', 'hashPendingPins').addItem('Setup tabs', 'setup').addSeparator().addItem('Import registry: preview', 'importRegistryPreview').addItem('Import registry: apply', 'importRegistryApply').addItem('Add orange tag (OR) serials', 'addOrangeSerials').addToUi(); }
function setup() {
  const ss = SpreadsheetApp.getActive();
  const mk = (name, cols, labels) => {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, cols.length).setValues([cols]); sh.getRange(2, 1, 1, labels.length).setValues([labels]).setFontWeight('bold'); sh.setFrozenRows(2); }
    return sh;
  };
  mk('Users', USER_COLS, USER_LABELS);
  mk('Access', ACCESS_COLS, ACCESS_LABELS);
  ensureUnitsTab(); ensureTagCols();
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
    const OFFICE = ['updateTag', 'addViolation', 'listUsers', 'setPin', 'setActive', 'addUser', 'reinvite', 'cancelInvite'];
    if (OFFICE.indexOf(b.action) >= 0) {
      if (s.role !== 'office') { logAccess(s, 'denied', b.serial || (b.fields || {}).serial, b.action); return out({ ok: false, error: 'office only' }); }
      if (b.action === 'listUsers') return out({ ok: true, users: users().map(u => ({ user_id: u.user_id, name: u.name, role: u.role, active: u.active, last_login: u.last_login, pending: !!u.invite_hash, invite_exp: u.invite_exp ? thaiDate(u.invite_exp) : '', expired: !!u.invite_hash && u.invite_exp < Date.now() })) });
      const u = users().find(x => x.user_id === s.user_id && x.active);
      if (!u || u.pin_hash !== hashPin(b.pin || '')) return out({ ok: false, error: 'pin' });
      if (b.action === 'updateTag') return out(updateTag(b, s));
      if (b.action === 'addViolation') return out(addViolation(b, s));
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
  const ruleErr = checkTagRules(sh, col, row, String(b.serial).trim(), b.fields || {});
  if (ruleErr) { logAccess(s, 'edit_refused', b.serial, ruleErr); return { ok: false, error: ruleErr }; }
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

const GUARD_HIDDEN = ['common_fee_status', 'resident_type', 'parking_rent_baht', 'parking_rent_start', 'resident_name', 'line_id', 'phone_2', 'address_no', 'notes', 'lease_end', 'previous_serial', 'issued_by', 'updated_by', 'updated_at'];
function readTab(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
  const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o.serial);
}
function getData(s) {
  let tags = readTab('Tags'), vios = readTab('Violations');
  // Join each tag to its unit. A unit in arrears suspends every tag it holds. Guards get only the flag.
  const units = unitMap();
  tags.forEach(t => { const u = units[t.room_no]; t.parking_suspended = u && u.common_fee_status === ARREARS ? 'ใช่' : ''; if (u) { t.common_fee_status = u.common_fee_status; t.resident_type = u.resident_type; } });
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

// ─────────────────────────────────────────────────────────────────────────────
// Units tab, orange tags (OR) and the committee's tag rules (added 5 Dec 2026)
//
// Units: one row per unit. common_fee_status = ค้างชำระค่าส่วนกลาง suspends every tag the unit holds.
//   The office edits this tab directly. getData joins it to Tags by room_no.
// OR (บัตรส้ม): a co-owner's second vehicle, always a motorcycle, rented by the month. Only a unit that
//   holds CO or MO can have one. Add blank OR serial rows with the menu "Add orange tag (OR) serials".
// Rules checked when a tag is issued or moved to another unit (updateTag). Tags already issued are left
//   alone, so old tenant tags tolerated until the lease ends stay valid.
// Import: put the registry's main tab into this spreadsheet as a tab named "Registry"
//   (File → Import → Upload → Insert new sheet, then rename it). Run "Import registry: preview",
//   read the "Import report" tab, fix the registry, and repeat. Then run "Import registry: apply".
// ─────────────────────────────────────────────────────────────────────────────
const UNIT_COLS = ['room_no', 'address_no', 'resident_type', 'common_fee_status', 'notes', 'updated_by', 'updated_at'];
const UNIT_LABELS = ['ยูนิตที่ / Unit', 'บ้านเลขที่ / House no.', 'สถานะผู้อยู่อาศัย / Resident (เจ้าของร่วม·ผู้เช่า)', 'สถานะค่าส่วนกลาง / Common fee (ชำระปกติ·ค้างชำระค่าส่วนกลาง)', 'หมายเหตุ / Notes', 'แก้ไขโดย / Updated by', 'แก้ไขเมื่อ / Updated at'];
const ARREARS = 'ค้างชำระค่าส่วนกลาง';
const TAG_EXTRA_COLS = ['parking_rent_baht', 'parking_rent_start'];
const TAG_EXTRA_LABELS = ['ค่าเช่าจอด/เดือน (บาท) / Parking rent', 'วันเริ่มสัญญาเช่าจอด / Rent start'];
const TYPE_INFO = { CO: ['รถยนต์', 'เจ้าของร่วม'], MO: ['จักรยานยนต์', 'เจ้าของร่วม'], CR: ['รถยนต์', 'ผู้เช่า'], MR: ['จักรยานยนต์', 'ผู้เช่า'], OR: ['จักรยานยนต์', 'เจ้าของร่วม'] };
const NOT_HELD = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว', 'สูญหาย', 'หมดอายุ'];
const isHeld = st => NOT_HELD.indexOf(String(st || '').trim()) < 0;

function ensureUnitsTab() {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName('Units');
  if (!sh) {
    sh = ss.insertSheet('Units');
    sh.getRange(1, 1, 1, UNIT_COLS.length).setValues([UNIT_COLS]);
    sh.getRange(2, 1, 1, UNIT_LABELS.length).setValues([UNIT_LABELS]).setFontWeight('bold'); sh.setFrozenRows(2);
    const list = vals => SpreadsheetApp.newDataValidation().requireValueInList(vals, true).setAllowInvalid(false).build();
    sh.getRange(3, 3, 1000, 1).setDataValidation(list(['เจ้าของร่วม', 'ผู้เช่า']));
    sh.getRange(3, 4, 1000, 1).setDataValidation(list(['ชำระปกติ', ARREARS]));
  }
  return sh;
}
function ensureTagCols() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(sh);
  TAG_EXTRA_COLS.forEach((k, i) => { if (!col[k]) { const c = sh.getLastColumn() + 1; sh.getRange(1, c).setValue(k); sh.getRange(2, c).setValue(TAG_EXTRA_LABELS[i]).setFontWeight('bold'); } });
  return sh;
}
function unitMap() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Units'); const m = {};
  if (!sh || sh.getLastRow() < 3) return m;
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  vals.slice(2).forEach((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); if (o.room_no) m[o.room_no] = o; });
  return m;
}

// Returns a Thai message when issuing this tag would break a committee rule, else ''.
function checkTagRules(sh, col, row, serial, f) {
  const cur = k => col[k] ? String(sh.getRange(row, col[k]).getDisplayValue()).trim() : '';
  const after = k => (k in f) ? String(f[k] == null ? '' : f[k]).trim() : cur(k);
  const room = after('room_no');
  if (!isHeld(after('tag_status')) || !room) return '';
  if (isHeld(cur('tag_status')) && room === cur('room_no')) return ''; // already issued to this unit
  const type = serial.slice(0, 2).toUpperCase();
  const unit = unitMap()[room];
  if (unit && unit.common_fee_status === ARREARS) return 'ห้อง ' + room + ' ค้างชำระค่าส่วนกลาง จึงยังออกบัตรจอดรถไม่ได้';
  const others = readTab('Tags').filter(t => t.serial !== serial && t.room_no === room && isHeld(t.tag_status));
  const find = list => others.filter(t => list.indexOf(t.serial.slice(0, 2).toUpperCase()) >= 0).map(t => t.serial);
  const say = (list, why) => 'ห้อง ' + room + ' มีบัตร ' + list.join(', ') + ' อยู่แล้ว · ' + why;
  let x;
  if (type === 'CO' || type === 'MO') {
    if ((x = find(['CR', 'MR'])).length) return say(x, 'ห้องหนึ่งใช้สิทธิ์ได้ฝ่ายเดียว (เจ้าของร่วมหรือผู้เช่า)');
    if ((x = find(['CO', 'MO'])).length) return say(x, 'ห้องหนึ่งลงทะเบียนรถได้ 1 คัน คันที่ 2 ต้องเป็นมอเตอร์ไซค์ใช้บัตรส้ม (OR)');
  }
  if (type === 'CR' || type === 'MR') {
    if ((x = find(['CO', 'MO', 'OR'])).length) return say(x, 'ห้องหนึ่งใช้สิทธิ์ได้ฝ่ายเดียว (เจ้าของร่วมหรือผู้เช่า)');
    if ((x = find(['CR', 'MR'])).length) return say(x, 'ผู้เช่าลงทะเบียนรถได้ 1 คันเท่านั้น');
  }
  if (type === 'OR') {
    if (!find(['CO', 'MO']).length) return 'บัตรส้ม (OR) ออกได้เฉพาะห้องที่มีบัตร CO หรือ MO ของเจ้าของร่วมอยู่แล้ว';
    if ((x = find(['OR'])).length) return say(x, 'ห้องหนึ่งมีบัตรส้มได้ 1 ใบ');
  }
  return '';
}

// Menu: adds blank OR serial rows (OR001, OR002, …) after the highest one already in Tags.
function addOrangeSerials() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Add orange tag (OR) serials', 'How many new OR serials?', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const n = parseInt(r.getResponseText(), 10); if (!(n > 0 && n <= 200)) return ui.alert('Type a number from 1 to 200.');
  const sh = ensureTagCols(); const col = headerMap(sh);
  const max = readTab('Tags').reduce((m, t) => { const x = t.serial.match(/^OR(\d{3})$/); return x ? Math.max(m, +x[1]) : m; }, 0);
  const rows = [];
  for (let i = 1; i <= n; i++) rows.push(newTagRow(col, sh.getLastColumn(), 'OR' + ('00' + (max + i)).slice(-3), { tag_status: 'ยังไม่ออก', vehicle_no: '2' }));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  ui.alert('Added ' + rows[0][col.serial - 1] + ' to ' + rows[rows.length - 1][col.serial - 1] + '.');
}
function newTagRow(col, width, serial, fields) {
  const row = new Array(width).fill(''); const info = TYPE_INFO[serial.slice(0, 2)] || ['', ''];
  const f = Object.assign({ serial, tag_type: serial.slice(0, 2), vehicle_class: info[0], owner_type: info[1] }, fields);
  Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; });
  return row;
}

// ── One-time import from the office registry (v7 layout) ──
// The tag number column is called เลขป้าย from now on. The last spelling in its list only reads v7's old header.
const REG_HEAD = { address_no: 'บ้านเลขที่', room_no: 'ยูนิตที่', resident_type: 'สถานะผู้อยู่อาศัย', fee: 'สถานะค่าส่วนกลาง', serial: ['เลขป้าย', 'นัมเบอร์ป้าย', 'นัมเบอร์คูปอง'], status: 'สถานะสติ๊กเกอร์', name: 'ชื่อ-นามสกุล', phone: 'เบอร์โทรศัพท์', plate1: 'ทะเบียนรถยนต์', plate2: 'ทะเบียนมอเตอร์ไซค์', rent: 'ค่าเช่าจอด', rent_start: 'วันเริ่มสัญญาเช่าจอด', notes: 'หมายเหตุ', or_serial: 'เลขบัตรส้ม' };
const REG_STATUS = { 'อัปเดตแล้ว (ปี 69)': 'ใช้งาน', 'รอดำเนินการ / ยังไม่รับ': 'รอรับ', 'หมดอายุ / ระงับสิทธิ์': 'หมดอายุ', 'ยกเลิก / คืนสติ๊กเกอร์แล้ว': 'ยกเลิก' };
function importRegistryPreview() { importRegistry(false); }
function importRegistryApply() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('Import registry', 'Write the registry into Units and Tags? Run the preview first and check the "Import report" tab.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  importRegistry(true);
}
function importRegistry(apply) {
  const ss = SpreadsheetApp.getActive(); const ui = SpreadsheetApp.getUi();
  const reg = ss.getSheetByName('Registry'); if (!reg) return ui.alert('No tab named "Registry". Import the registry main tab into this spreadsheet and name it Registry.');
  const all = reg.getDataRange().getDisplayValues();
  const hr = all.findIndex(r => r.some(c => String(c).trim() === 'ยูนิตที่')); if (hr < 0) return ui.alert('Could not find the header row (no ยูนิตที่ column).');
  const head = all[hr].map(c => String(c).replace(/\s+/g, ' ').trim()); const ci = {};
  Object.keys(REG_HEAD).forEach(k => { ci[k] = head.findIndex(h => [].concat(REG_HEAD[k]).some(x => h.indexOf(x) === 0)); });
  const missing = Object.keys(ci).filter(k => ci[k] < 0); if (missing.length) return ui.alert('Registry columns not found: ' + missing.map(k => [].concat(REG_HEAD[k])[0]).join(', '));
  const g = (r, k) => String(r[ci[k]] || '').trim();
  const rows = all.slice(hr + 1).filter(r => /^\d+$/.test(g(r, 'room_no')));

  const unitsSh = ensureUnitsTab(), tagsSh = ensureTagCols();
  const ucol = headerMap(unitsSh), tcol = headerMap(tagsSh);
  const units = unitMap(); const tags = {}; readTab('Tags').forEach(t => { tags[t.serial] = t; });
  const changes = [], problems = [], newUnits = [], newTags = [];
  const note = (unit, text) => problems.push(['ตรวจสอบ', 'Registry', unit, '', '', text]);
  const plan = (tab, key, existing, fields) => {
    Object.keys(fields).forEach(k => { const before = existing ? String(existing[k] || '') : ''; const after = String(fields[k]); if (before !== after) changes.push([existing ? 'แก้ไข' : 'เพิ่มใหม่', tab, key, k, before, after]); });
  };
  const count = {}; rows.forEach(r => { [g(r, 'serial'), g(r, 'or_serial')].forEach(x => { x = x.toUpperCase().replace(/\s+/g, ''); if (x) count[x] = (count[x] || 0) + 1; }); });
  let plateNoTag = 0;

  rows.forEach(r => {
    const room = g(r, 'room_no'), unit = g(r, 'address_no') || room;
    const uf = { address_no: g(r, 'address_no'), resident_type: g(r, 'resident_type'), common_fee_status: g(r, 'fee') };
    plan('Units', room, units[room], uf); if (!units[room]) newUnits.push(Object.assign({ room_no: room }, uf));

    const phones = g(r, 'phone').split(/[,/]/).map(x => x.trim()).filter(Boolean);
    if (phones.some(p => !/\d{6,}/.test(p.replace(/\D/g, '')))) note(unit, 'เบอร์โทรไม่ใช่ตัวเลข: ข้ามช่องนี้');
    const ph = phones.filter(p => /\d{6,}/.test(p.replace(/\D/g, '')));
    const person = { room_no: room, address_no: g(r, 'address_no'), resident_name: g(r, 'name'), phone: ph[0] || '', phone_2: ph[1] || '' };
    const rawStatus = g(r, 'status'), status = REG_STATUS[rawStatus];
    const serial = g(r, 'serial').toUpperCase().replace(/\s+/g, ''), orSerial = g(r, 'or_serial').toUpperCase().replace(/\s+/g, '');

    if (!serial) {
      if (rawStatus) note(unit, 'มีสถานะสติ๊กเกอร์ "' + rawStatus + '" แต่ไม่มีเลขสติ๊กเกอร์');
      if (g(r, 'plate1')) plateNoTag++;
      if (g(r, 'rent')) note(unit, 'จ่ายค่าเช่าจอดมอเตอร์ไซค์ แต่ไม่มีบัตร CO หรือ MO จึงออกบัตรส้มไม่ได้');
      return;
    }
    if (!/^(CO|MO|CR|MR)\d{3}$/.test(serial)) { note(unit, 'เลขสติ๊กเกอร์ ' + serial + ' ไม่ตรงรูปแบบ CO/MO/CR/MR + 3 หลัก'); return; }
    if (count[serial] > 1) { note(unit, serial + ' ซ้ำกับห้องอื่นในทะเบียน: ข้ามจนกว่าจะแก้'); return; }
    if (rawStatus && !status) note(unit, 'สถานะ "' + rawStatus + '" ไม่รู้จัก: ใช้ ใช้งาน');
    if (uf.common_fee_status === ARREARS && (status || 'ใช้งาน') === 'ใช้งาน') note(unit, 'ค้างชำระค่าส่วนกลาง แต่ ' + serial + ' สถานะอัปเดตแล้ว · แอปจะแสดงว่าระงับสิทธิ์');
    const tf = Object.assign({}, person, { plate: g(r, 'plate1'), tag_status: status || 'ใช้งาน', notes: g(r, 'notes'), vehicle_no: '1' });
    plan('Tags', serial, tags[serial], tf); if (!tags[serial]) newTags.push([serial, tf]);

    if (g(r, 'rent') && !orSerial) note(unit, 'จ่ายค่าเช่าจอดมอเตอร์ไซค์ แต่ยังไม่มีเลขบัตรส้ม');
    if (orSerial) {
      if (!/^OR\d{3}$/.test(orSerial)) { note(unit, 'เลขบัตรส้ม ' + orSerial + ' ไม่ตรงรูปแบบ OR + 3 หลัก'); return; }
      if (count[orSerial] > 1) { note(unit, orSerial + ' ซ้ำกับห้องอื่นในทะเบียน: ข้ามจนกว่าจะแก้'); return; }
      if (!/^(CO|MO)/.test(serial)) { note(unit, 'บัตรส้มต้องคู่กับ CO หรือ MO แต่ห้องนี้ถือ ' + serial); return; }
      if (g(r, 'rent_start') && !/\d/.test(g(r, 'rent_start'))) note(unit, 'วันเริ่มเช่าจอด "' + g(r, 'rent_start') + '" ไม่มีวันที่และปี');
      const of = Object.assign({}, person, { plate: g(r, 'plate2'), tag_status: status || 'ใช้งาน', parking_rent_baht: g(r, 'rent'), parking_rent_start: g(r, 'rent_start'), vehicle_no: '2' });
      plan('Tags', orSerial, tags[orSerial], of); if (!tags[orSerial]) newTags.push([orSerial, of]);
    }
  });
  if (plateNoTag) note('', plateNoTag + ' ห้องมีทะเบียนรถแต่ไม่มีเลขสติ๊กเกอร์ (ไม่นำเข้า)');
  Object.keys(tags).forEach(sn => { if (isHeld(tags[sn].tag_status) && !count[sn]) note(tags[sn].address_no || tags[sn].room_no || '', sn + ' ใช้งานอยู่ในแท็บ Tags แต่ไม่มีในทะเบียน'); });

  let rep = ss.getSheetByName('Import report'); if (!rep) rep = ss.insertSheet('Import report'); rep.clear();
  const out = [['รายการ', 'แท็บ', 'ห้อง/เลขบัตร', 'ช่อง', 'ค่าเดิม', 'ค่าใหม่ / รายละเอียด']].concat(problems, changes);
  rep.getRange(1, 1, out.length, 6).setValues(out); rep.getRange(1, 1, 1, 6).setFontWeight('bold'); rep.setFrozenRows(1);
  const summary = (apply ? 'Imported. ' : 'Preview only, nothing written. ') + changes.length + ' changes, ' + problems.length + ' items to check. See the "Import report" tab.';
  if (!apply) return ui.alert(summary);

  const stamp = thaiNow(), who = 'import registry v7';
  const write = (sh, col, rowNo, fields) => Object.keys(fields).forEach(k => { if (col[k]) { const c = sh.getRange(rowNo, col[k]); if (String(c.getDisplayValue()) !== String(fields[k])) c.setValue(fields[k]); } });
  const setFields = (sh, col, rowNo, fields) => { write(sh, col, rowNo, fields); write(sh, col, rowNo, { updated_by: who, updated_at: stamp }); };
  const changedKeys = {}; changes.forEach(c => { changedKeys[c[1] + ':' + c[2]] = true; });
  rows.forEach(r => {
    const room = g(r, 'room_no'); if (units[room] && changedKeys['Units:' + room]) setFields(unitsSh, ucol, units[room]._row, { address_no: g(r, 'address_no'), resident_type: g(r, 'resident_type'), common_fee_status: g(r, 'fee') });
  });
  newUnits.forEach(u => { unitsSh.appendRow(UNIT_COLS.map(k => k === 'updated_by' ? who : k === 'updated_at' ? stamp : (u[k] || ''))); });
  // Tag fields come from the plan rows, grouped per serial.
  const byTag = {}; changes.filter(c => c[1] === 'Tags').forEach(c => { (byTag[c[2]] = byTag[c[2]] || {})[c[3]] = c[5]; });
  Object.keys(byTag).forEach(sn => { if (tags[sn]) setFields(tagsSh, tcol, tags[sn]._row, byTag[sn]); });
  newTags.forEach(([sn, f]) => { tagsSh.appendRow(newTagRow(tcol, tagsSh.getLastColumn(), sn, Object.assign({}, f, { updated_by: who, updated_at: stamp }))); });
  logAccess({ user_id: 'import', name: who, role: 'office' }, 'import_registry', '', changes.length + ' changes, ' + problems.length + ' to check');
  ui.alert(summary);
}
