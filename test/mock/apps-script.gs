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
const IDLE_MINUTES = 60;    // auto sign-out after this many minutes with no activity (app, office page and server). P, 13 Dec 2026: 60
const SESSION_HOURS = 12;   // hard cap: sign in again after this many hours regardless of activity
const INVITE_HOURS = 48;    // how long an invite / PIN-reset link stays valid
const MAX_FAILED = 10;      // failed PIN / invite attempts (all devices) before sign-in pauses
const LOCK_MINUTES = 15;    // pause length after MAX_FAILED
// Pause per phone (P, 14 Dec 2026: "sign in pause specific to persons making wrong entries"; test copy first).
// Sign-in is by PIN alone, so the script can't tell who typed a wrong PIN, only which phone or computer did. Each
// phone sends a random device id it keeps (dev). After DEVICE_MAX_FAILED wrong PINs that phone alone waits
// LOCK_MINUTES. A phone that has signed in before also keeps a signed device pass (dt, from the reply to a good
// sign-in), and the all-devices pause after MAX_FAILED never applies to it, so wrong PINs from a stranger's phone can
// no longer lock out the guards' own phones. Phones with no pass (new, or an older build) keep the old all-devices rule.
const DEVICE_MAX_FAILED = 5;
const TH_MONTHS = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const USER_COLS = ['user_id', 'name', 'role', 'pin_hash', 'set_pin', 'active', 'last_login', 'invite_hash', 'invite_exp'];
const USER_LABELS = ['รหัสผู้ใช้ / User ID', 'ชื่อ / Name', 'บทบาท / Role (office·committee·guard)', 'PIN (hash) / อย่าแก้', 'ตั้ง PIN ใหม่ / Type new PIN here', 'ใช้งาน / Active (ใช่·ไม่)', 'เข้าใช้ล่าสุด / Last login', 'คำเชิญ (hash) / อย่าแก้', 'คำเชิญหมดอายุ / Invite expires'];
const ACCESS_COLS = ['timestamp', 'user_id', 'name', 'role', 'action', 'serial', 'detail'];
const ACCESS_LABELS = ['เวลา / Time', 'รหัสผู้ใช้ / User ID', 'ชื่อ / Name', 'บทบาท / Role', 'การกระทำ / Action', 'เลขที่ป้าย / Serial', 'รายละเอียด / Detail'];

function onOpen() { SpreadsheetApp.getUi().createMenu('Tag Register').addItem('Hash pending PINs', 'hashPendingPins').addItem('Setup tabs', 'setup').addSeparator().addItem('Import registry: preview', 'importRegistryPreview').addItem('Import registry: apply', 'importRegistryApply').addItem('Add orange tag (OR) serials', 'addOrangeSerials').addSeparator().addItem('Backups: turn on daily backup', 'setupBackups').addItem('Backups: back up now', 'backupNowMenu').addItem('Backups: restore', 'restoreMenu').addSeparator().addItem('จัดระเบียบชีต: ย้ายแท็บเก่าและแก้ชื่อหัวคอลัมน์', 'tidySheetMenu').addToUi(); }
function setup() {
  const ss = SpreadsheetApp.getActive();
  const mk = (name, cols, labels) => {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, cols.length).setValues([cols]); sh.getRange(2, 1, 1, labels.length).setValues([labels]).setFontWeight('bold'); sh.setFrozenRows(2); }
    return sh;
  };
  mk('Users', USER_COLS, USER_LABELS);
  mk('Access', ACCESS_COLS, ACCESS_LABELS);
  ensureRegistryTabs();
  relabelTabs();
  onOpen();
}
function thaiNow(ms) {
  const d = ms ? new Date(ms) : new Date(); const p = n => ('0' + n).slice(-2);
  return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${String(d.getFullYear() + 543).slice(2)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const QUEUED = ['scan', 'plateCheck', 'addViolation'];
// The time the phone saved it, if it is from the last 3 days and not ahead of now. Otherwise 0 and the row gets now.
function savedAt(b) { const t = +b.saved_at || 0; return t > Date.now() - 3 * 86400000 && t < Date.now() + 300000 ? t : 0; }
function queuedAction(b, s) {
  if (b.action === 'scan') return addScan(b, s);
  // Committee plate checks are saved with their photo like the office's (P, 19 Dec 2026). Committee still reports no violations.
  if (b.action === 'plateCheck' && s.role === 'committee') return plateCheckAction(b, s);
  if (s.role !== 'office' && s.role !== 'guard') { logAccess(s, 'denied', b.serial || (b.fields || {}).serial || '', b.action); return { ok: false, error: 'office only' }; }
  if (b.action === 'plateCheck') return plateCheckAction(b, s);
  const u = users().find(x => x.user_id === s.user_id && x.active);
  if (!u || u.pin_hash !== hashPin(b.pin || '')) return { ok: false, error: 'pin' };
  const r = addViolation(b, s);
  if (r.ok && b.plate_check) addPlateCheck((b.fields || {}).serial, 'ไม่ตรง', String(b.plate_check.seen || ''), r.violation_id, r.photos, s, (b.fields || {}).scan_id, Object.assign(plateReadFields(b.plate_read), savedAt(b) ? { datetime: thaiNow(savedAt(b)) } : {}));
  return r;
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

function doGet() { return out({ ok: true, service: 'bxt-tag-register', v: SCRIPT_V, users: users().filter(u => u.active).length, idle_minutes: IDLE_MINUTES }); }

// POST JSON (text/plain). Actions:
//  bootstrap    { key, user_id, name, new_pin }           → only when Users tab is empty: creates the first office user
//  login        { key, pin }                              → { ok, token, user_id, name, role }
//  data         { key, token }                            → register for this role (guard: limited fields, violation counts only)
//  log          { key, token, serial, detail }           → records a record view
//  updateTag    { key, token, pin, client:'desk', serial, fields } → office only, desktop page only; pin re-verified; committee rules checked
//  addViolation { key, token, pin, fields, photos_b64:[≥1] }   → guard or office; pin re-verified
//  updateViolation { key, token, pin, violation_id, serial, fields } → office only; pin re-verified; close or edit one violation (changed fields only)
//  deskData     { key, token }                            → office and committee: units, tags, plates, open items
//  updateUnit   { key, token, pin, client:'desk', room_no, fields } → office only, desktop page only
//  savePlate    { key, token, pin, client:'desk', fields } → office only, desktop page only (row given = edit, else add)
//  saveOpenItem { key, token, pin, client:'desk', fields } → office only, desktop page only (item_id given = edit, else add); fields.photo_ids = library photo ids
//  vioReport    { key, token, violation_id }               → office and committee: up to 4 photos of one violation
//  deskLog      { key, token, room_no? }                  → office and committee: who changed what (from Access), newest first
//  removeDeskRecord  { key, token, pin, confirm_pin, client:'desk', kind:unit|plate|item, room_no|row|item_id, reason } → office only; marks removed; confirm_pin typed again
//  restoreDeskRecord { key, token, pin, client:'desk', kind, room_no|row|item_id } → office only; clears the removed mark
//  addSerials   { key, token, pin, client:'desk', type:CO|MO|CR|MR|OR, count } → office only; new blank ป้าย serials
//  letterList   { key, token }                            → office and committee: taught letter shapes with date, who and source
//  editLetters  { key, token, pin, confirm_pin?, client:'desk', changes:[{ch,g,to}] } → office only; to = new letter, '' = delete (confirm_pin then)
//  backupList   { key, token }                            → office and committee: backups kept, last nightly run, row counts now
//  backupNow    { key, token, pin, client:'desk' }        → office only; copies the register now (photos and code nightly)
//  backupRestore { key, token, pin, confirm_pin, client:'desk', id } → office only; backs up the register as it is, then restores id; confirm_pin typed again
//  listUsers    { key, token }                            → office only; [{user_id,name,role,active,last_login}]
//  setPin       { key, token, pin, user_id, new_pin }     → office only; pin = office's own PIN; new_pin 4 digits, unique
//  setActive    { key, token, pin, user_id, active }      → office only
//  addUser      { key, token, pin, name, role }           → office only; auto user_id; returns one-time invite code
//  reinvite     { key, token, pin, user_id }              → office only; clears PIN, returns new invite (forgot PIN / new phone)
//  redeem       { key, code, new_pin }                    → no sign-in; new user sets own PIN with the invite code
//  addLibPhotos { key, token, photos:[{b64, thumb_b64, kind}], plate?, room_no?, serial_seen? } → any signed-in role; up to 6 photos into the library
//  libPhotos    { key, token }                            → office and committee: the library, newest first, with where each photo is in use
//  libThumbs    { key, token, ids:[photo_id] }            → office and committee: small copies, up to 60 at a time
//  libPhoto     { key, token, photo_id }                  → office and committee: one photo, full size
//  attachLibPhoto { key, token, pin, client:'desk', photo_id, serial, field, clear? } → office only: puts a library photo in a ป้าย photo field
//  removeLibPhoto { key, token, pin, confirm_pin, client:'desk', photo_id, reason } → office only: marks a library photo removed
//  photo        { key, token, serial, field?, small? }    → the photo in a ป้าย photo field (vehicle_photo when none is named)
//  saveFine     { key, token, pin, client:'desk', fine_id?, fields } → committee only: records or edits a ค่าปรับนิติ row
//  dismissFineHint { key, token, pin, client:'desk', hint_key } → committee only: a change the system found is not the office's mistake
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
    const dev = deviceId(b.dev), trusted = deviceTrusted(b.dt);
    if ((b.action === 'login' || b.action === 'redeem') && dev && deviceLocked(dev)) return out({ ok: false, error: 'locked_device', minutes: LOCK_MINUTES });
    if ((b.action === 'login' || b.action === 'redeem') && !trusted && locked()) return out({ ok: false, error: 'locked' });
    if (b.action === 'redeem') { const r = redeem(b); if (!r.ok && r.error === 'invite') { const left = failedFrom(dev, trusted); if (left !== null) r.left = left; } if (r.ok) r.dt = trusted ? b.dt : newDevicePass(); return out(r); }
    if (b.action === 'login') {
      if (!/^\d{4}$/.test(String(b.pin || ''))) return out({ ok: false, error: 'pin' });
      const h = hashPin(b.pin || ''); const u = users().find(x => x.active && x.pin_hash === h);
      if (!u) {
        logAccess({ user_id: '?', role: '?' }, 'login_failed', '', 'pin ' + String(b.pin || '').length + ' digits' + (dev ? ' · device ' + dev.slice(0, 8) : '') + (trusted ? ' · known device' : ''));
        const left = failedFrom(dev, trusted);
        return out(left === null ? { ok: false, error: 'pin' } : left > 0 ? { ok: false, error: 'pin', left } : { ok: false, error: 'locked_device', minutes: LOCK_MINUTES });
      }
      if (dev) CacheService.getScriptCache().remove('fails:' + dev);
      const sh = SpreadsheetApp.getActive().getSheetByName('Users'); const col = headerMap(sh); if (col.last_login) sh.getRange(u.row, col.last_login).setValue(thaiNow());
      logAccess(u, 'login', '', '');
      return out({ ok: true, token: newSession(u), user_id: u.user_id, name: u.name, role: u.role, idle_minutes: IDLE_MINUTES, dt: trusted ? b.dt : newDevicePass() });
    }
    const s0 = session(b.token); if (!s0) return out({ ok: false, error: 'session' });
    const live = users().find(x => x.user_id === s0.user_id && x.active);
    if (!live) { CacheService.getScriptCache().remove('s:' + b.token); logAccess(s0, 'session_revoked', '', 'user removed or suspended'); return out({ ok: false, error: 'session' }); }
    const s = { user_id: live.user_id, name: live.name, role: live.role };
    if (b.action === 'ping') return out({ ok: true });
    // Save now, send later (test v8, 14 Dec 2026). A phone with no signal keeps scans, plate checks and violation
    // reports and sends them when the signal is back. Each one carries client_id, so one that reached the Sheet but
    // whose answer was lost is not saved twice, and saved_at, the time the guard saved it, which goes in the row.
    if (QUEUED.indexOf(b.action) >= 0 && b.client_id) {
      const seen = CacheService.getScriptCache().get('cid:' + String(b.client_id).slice(0, 40));
      if (seen) return out(JSON.parse(seen));
      const r = queuedAction(b, s);
      if (r.ok) CacheService.getScriptCache().put('cid:' + String(b.client_id).slice(0, 40), JSON.stringify(r), 21600);
      if (r.ok && savedAt(b) && Date.now() - savedAt(b) > 120000) logAccess(s, 'sent_late', b.serial || (b.fields || {}).serial || '', b.action + ' | saved on phone ' + thaiNow(savedAt(b)));
      return out(r);
    }
    // Photo library (test v10): one line here, the rest is in its own block below.
    if (LIB_ACTIONS.indexOf(b.action) >= 0) return out(libAction(b, s));
    if (b.action === 'photo') return out(b.field || b.small ? getTagFieldPhoto(b, s) : getPhoto(b, s));
    if (b.action === 'data') return out(getData(s));
    if (b.action === 'log') { logAccess(s, 'view', b.serial, b.detail || ''); return out({ ok: true }); }
    // Plate checks (11 Dec 2026): guards and the office record every check, the list is open to every signed-in role.
    // Plate reading (13 Dec 2026): a match carries the plate photo and what the phone read; a skip carries a reason.
    if (b.action === 'plateCheck') return out(queuedAction(b, s));
    if (b.action === 'plateChecks') return out(listPlateChecks(s));
    if (b.action === 'teachLetters') return s.role === 'office' ? out(teachLetters(b, s)) : out({ ok: false, error: 'office only' });
    if (b.action === 'importLetters') return s.role === 'office' ? out(importLetters(b, s)) : out({ ok: false, error: 'office only' });
    // Scan log (11 Dec 2026): every tag opened or not found, for the scan list and its report.
    if (b.action === 'scan') return out(queuedAction(b, s));
    if (b.action === 'scans') return out(listScans(s));
    if (b.action === 'scanHistory') return out(scanHistory(b, s));
    if (b.action === 'scanReport') return out(scanReport(b, s));
    if (b.action === 'vioReport') return (s.role === 'office' || s.role === 'committee') ? out(vioReport(b, s)) : out({ ok: false, error: 'office only' });
    if (b.action === 'scanExport') return out(scanExport(b, s));
    // Swap the photos of a violation already saved, e.g. for clearer ones from the camera roll. Old files stay in Drive.
    if (b.action === 'replaceVioPhotos') return (s.role === 'office' || s.role === 'guard') ? out(replaceVioPhotos(b, s)) : out({ ok: false, error: 'office only' });
    if (b.action === 'checkPhoto') return out(getCheckPhoto(b, s));
    // Remove records (11 Dec 2026): office only. Rows stay in the sheet, marked removed with who, when and why, and
    // drop out of every list, report and export. Photos stay in Drive.
    if (b.action === 'editScan') {
      if (s.role !== 'office') { logAccess(s, 'denied', '', b.action); return out({ ok: false, error: 'office only' }); }
      return out(editScan(b, s));
    }
    if (b.action === 'removeScan' || b.action === 'removeCheck') {
      if (s.role !== 'office') { logAccess(s, 'denied', '', b.action); return out({ ok: false, error: 'office only' }); }
      const bad = confirmPin(b, s, b.action + ' ' + (b.scan_id || b.check_id || '')); if (bad) return out(bad);
      return out(removeRecords(b, s));
    }
    const pinOk = () => { const u = users().find(x => x.user_id === s.user_id && x.active); return !!u && u.pin_hash === hashPin(b.pin || ''); };
    const deny = () => { logAccess(s, 'denied', b.serial || (b.fields || {}).serial || b.room_no || '', b.action); return out({ ok: false, error: 'office only' }); };
    // ค่าปรับนิติ (test v22, 19 Dec 2026): money the juristic office's own mistakes cost, recorded by the committee only,
    // on the desktop page with the PIN. The office sees the list and cannot change it. The only committee write.
    if (b.action === 'saveFine' || b.action === 'dismissFineHint') {
      if (s.role !== 'committee') { logAccess(s, 'denied', b.serial || b.room_no || '', b.action); return out({ ok: false, error: 'committee only' }); }
      if (b.client !== 'desk') return out({ ok: false, error: 'desk only' });
      if (!pinOk()) return out({ ok: false, error: 'pin' });
      return out(b.action === 'saveFine' ? saveFine(b, s) : dismissFineHint(b, s));
    }
    // Desktop office page (office/): office and committee can read, only office can write. Committee is read-only everywhere
    // except ค่าปรับนิติ above.
    if (b.action === 'deskData') return (s.role === 'office' || s.role === 'committee') ? out(getDeskData(s)) : deny();
    if (b.action === 'deskLog') return (s.role === 'office' || s.role === 'committee') ? out(deskLog(b, s)) : deny();
    // Backups (v6): the committee sees the list, only the office backs up or restores (desktop page, PIN again).
    if (b.action === 'backupList') return (s.role === 'office' || s.role === 'committee') ? out(backupList()) : deny();
    // Taught letters on the office page (17 Dec 2026): the committee sees them, only the office changes or deletes.
    if (b.action === 'letterList') return (s.role === 'office' || s.role === 'committee') ? out(letterList()) : deny();
    // Violations are reported from a phone by guards or the office, with at least 1 photo (2 preferred).
    if (b.action === 'addViolation') {
      if (s.role !== 'office' && s.role !== 'guard') return deny();
      return out(queuedAction(b, s));
    }
    // Registry changes (tag status, units, plates, follow-ups) come only from the desktop office page.
    const DESK = ['updateTag', 'updateUnit', 'savePlate', 'saveOpenItem', 'removeDeskRecord', 'restoreDeskRecord', 'addSerials', 'backupNow', 'backupRestore', 'editLetters', 'moveTagPerson', 'markReview'];
    if (DESK.indexOf(b.action) >= 0) {
      if (s.role !== 'office') return deny();
      if (b.client !== 'desk') { logAccess(s, 'denied', b.serial || b.room_no || '', b.action + ' from phone'); return out({ ok: false, error: 'desk only' }); }
      if (!pinOk()) return out({ ok: false, error: 'pin' });
      if (b.action === 'editLetters' && (Array.isArray(b.changes) ? b.changes : []).some(x => x && !x.to)) {
        const bad = confirmPin(b, s, 'letter removal'); if (bad) return out(bad);
      }
      if (b.action === 'removeDeskRecord' || b.action === 'backupRestore') {
        const what = b.action === 'backupRestore' ? 'backupRestore' : String(b.room_no || b.item_id || '').trim() + ' ' + b.kind + ' removal';
        const bad = confirmPin(b, s, what); if (bad) return out(bad);
      }
      if (b.action === 'updateTag') return out(updateTag(b, s));
      if (b.action === 'updateUnit') return out(updateUnit(b, s));
      if (b.action === 'savePlate') return out(savePlate(b, s));
      if (b.action === 'saveOpenItem') return out(saveOpenItem(b, s));
      if (b.action === 'removeDeskRecord') return out(removeDeskRecord(b, s));
      if (b.action === 'restoreDeskRecord') return out(restoreDeskRecord(b, s));
      if (b.action === 'addSerials') return out(addSerials(b, s));
      if (b.action === 'editLetters') return out(editLetters(b, s));
      if (b.action === 'moveTagPerson') return out(moveTagPerson(b, s));
      if (b.action === 'markReview') return out(markReview(b, s));
      if (b.action === 'backupNow') { const r = runBackup('manual', s.name, { dataOnly: true, haveLock: true }); if (r.data) logAccess(s, 'backup', '', r.data.name); return out(r.data ? { ok: true, backup: r.data } : { ok: false, error: r.errors.join(' · ') }); }
      if (b.action === 'backupRestore') return out(restoreBackup(b.id, s));
    }
    const OFFICE = ['updateViolation', 'listUsers', 'setPin', 'setActive', 'addUser', 'reinvite', 'cancelInvite'];
    if (OFFICE.indexOf(b.action) >= 0) {
      if (s.role !== 'office') { logAccess(s, 'denied', b.serial || (b.fields || {}).serial, b.action); return out({ ok: false, error: 'office only' }); }
      if (b.action === 'listUsers') return out({ ok: true, users: users().map(u => ({ user_id: u.user_id, name: u.name, role: u.role, active: u.active, last_login: u.last_login, pending: !!u.invite_hash, invite_exp: u.invite_exp ? thaiDate(u.invite_exp) : '', expired: !!u.invite_hash && u.invite_exp < Date.now() })) });
      const u = users().find(x => x.user_id === s.user_id && x.active);
      if (!u || u.pin_hash !== hashPin(b.pin || '')) return out({ ok: false, error: 'pin' });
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
// The person on a ป้าย comes from its room (Units), never from the ป้าย itself (field clean-up step 3, 18 Dec 2026).
// These old Tags columns are not written any more. Rows that still hold values move to the room with moveTagPerson.
// The columns stay in the Sheet for now (app/logic.js reads them, joinUnit fills them from the room).
const TAG_PERSON = ['resident_name', 'phone', 'phone_2', 'line_id', 'lease_end'];
function updateTag(b, s) {
  // New Tags columns (เลขบนป้ายส้ม, 18 Dec 2026) are added the first time a ป้าย is saved after a script update.
  const sh = ensureCols(SpreadsheetApp.getActive().getSheetByName('Tags'), TAG_EXTRA.map(d => d[0]), TAG_EXTRA.map(d => d[1])); const col = headerMap(sh);
  const serials = sh.getRange(3, col.serial, sh.getLastRow() - 2, 1).getValues().map(r => String(r[0]).trim());
  const i = serials.indexOf(String(b.serial).trim()); if (i < 0) return { ok: false, error: 'serial not found' };
  const row = i + 3, written = [], changes = [];
  b.fields = Object.assign({}, b.fields || {});
  const fieldErr = checkTagFields(b.fields); if (fieldErr) return { ok: false, error: fieldErr };
  const retErr = tagReturn(sh, col, row, b.fields, s); if (retErr) return { ok: false, error: retErr };
  if ('plate_letters' in b.fields || 'plate_number' in b.fields) b.fields.plate = [b.fields.plate_letters, b.fields.plate_number].filter(x => String(x || '').trim()).join(' ');
  const ruleErr = checkTagRules(sh, col, row, String(b.serial).trim(), b.fields);
  if (ruleErr) { logAccess(s, 'edit_refused', b.serial, ruleErr); return { ok: false, error: ruleErr }; }
  if (b.photo_b64) {
    const d = new Date(); const stamp = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
    const file = photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(b.photo_b64), 'image/jpeg', b.serial + '_' + stamp + '.jpg'));
    b.fields = Object.assign({}, b.fields, { vehicle_photo: file.getUrl() });
  }
  const stBefore = col.tag_status ? String(sh.getRange(row, col.tag_status).getDisplayValue()).trim() : '';
  Object.keys(b.fields || {}).forEach(k => {
    if (!col[k] || PROTECTED.indexOf(k) >= 0 || TAG_PERSON.indexOf(k) >= 0) return;
    const cell = sh.getRange(row, col[k]); const before = String(cell.getValue()); const after = b.fields[k] == null ? '' : String(b.fields[k]);
    if (before !== after) { cell.setValue(after); written.push(k); changes.push(k + ': "' + before + '" → "' + after + '"'); }
  });
  if (col.updated_at) sh.getRange(row, col.updated_at).setValue(thaiNow());
  if (col.updated_by) sh.getRange(row, col.updated_by).setValue(s.name + ' (' + s.user_id + ')');
  logAccess(s, 'edit', b.serial, changes.join(' | '));
  const room = col.room_no ? String(sh.getRange(row, col.room_no).getDisplayValue()).trim() : '';
  const closed = written.indexOf('returned_on') >= 0 && b.fields.returned_on ? closeChase(room, String(b.serial).trim(), b.fields.returned_on, s) : [];
  // Handed over (รอรับ to ใช้งาน): the room's open แจ้งมารับป้ายใหม่ follow-up is done (P, 19 Dec 2026: "Build it on test").
  const handed = stBefore === 'รอรับ' && written.indexOf('tag_status') >= 0 && String(b.fields.tag_status).trim() === 'ใช้งาน'
    ? closePickup(room, String(b.serial).trim(), s) : [];
  return { ok: true, row, written, closed, handed };
}
// Status list and the return mark (field clean-up step 4). Changes b.fields in place, returns an error or ''.
//  - A status outside TAG_STATUS is refused, unless the row already holds it (an old หมดอายุ stays until changed).
//  - คืนแล้ว from an older page becomes ยกเลิก with today as the return date.
//  - returned_on goes only on a ยกเลิก ป้าย. returned_by is set here, never sent. A ป้าย that leaves ยกเลิก loses both.
function tagReturn(sh, col, row, f, s) {
  const cur = k => col[k] ? String(sh.getRange(row, col[k]).getDisplayValue()).trim() : '';
  delete f.returned_by;
  if ('tag_status' in f) {
    let st = String(f.tag_status == null ? '' : f.tag_status).trim();
    if (st === 'คืนแล้ว') { st = RETURNED_STATUS; if (!String(f.returned_on || '').trim()) f.returned_on = thaiDay(); }
    if (st && TAG_STATUS.indexOf(st) < 0 && st !== cur('tag_status')) return 'สถานะป้ายต้องเลือกจากรายการ (' + TAG_STATUS.join(', ') + ')';
    f.tag_status = st;
  }
  const st = 'tag_status' in f ? f.tag_status : cur('tag_status');
  if ('returned_on' in f) f.returned_on = String(f.returned_on == null ? '' : f.returned_on).trim();
  const ret = 'returned_on' in f ? f.returned_on : cur('returned_on');
  if (ret && st !== RETURNED_STATUS) {
    if (!('returned_on' in f)) { f.returned_on = ''; f.returned_by = ''; return ''; } // the ป้าย left ยกเลิก
    return 'บันทึกวันที่คืนป้ายได้เฉพาะป้ายที่ยกเลิกแล้ว';
  }
  if ('returned_on' in f && f.returned_on !== cur('returned_on')) f.returned_by = f.returned_on ? s.name + ' (' + s.user_id + ')' : '';
  return '';
}
// A returned ป้าย closes the unit's open ตามคืนป้าย follow-ups for it (blank ป้าย or this one). Returns their numbers.
function closeChase(room, serial, day, s) {
  if (!room) return [];
  const sh = ensureTab('OpenItems'), done = [];
  readRows('OpenItems', 'item_id').filter(i => i.room_no === room && i.item_state !== 'ปิด' && issueGroup(i.issue_type) === 'ตามคืนป้าย' && (!i.serial || i.serial === serial)).forEach(i => {
    writeFields(sh, i._row, { item_state: 'ปิด', answer: [i.answer, 'คืนป้าย ' + serial + ' แล้ว ' + day].filter(Boolean).join(' · '), closed_on: thaiNow(), closed_by: s.name + ' (' + s.user_id + ')' }, '', TAB_DEFS.OpenItems.map(d => d[0]));
    logAccess(s, 'edit_item', serial, i.item_id + ' | ปิดเพราะคืนป้ายแล้ว');
    done.push(i.item_id);
  });
  if (done.length) syncPriority([room]);
  return done;
}
// A follow-up for this ป้าย closes. One with no ป้าย number closes only when no other ป้าย of the room still waits
// to be picked up, so a room with two ป้าย รอรับ keeps it until the last one is handed over.
const PICKUP = 'แจ้งมารับป้ายใหม่';
function closePickup(room, serial, s) {
  if (!room) return [];
  const others = readTab('Tags').filter(t => t.room_no === room && t.serial !== serial && String(t.tag_status || '').trim() === 'รอรับ').length;
  const sh = ensureTab('OpenItems'), done = [], day = thaiDay();
  readRows('OpenItems', 'item_id').filter(i => i.room_no === room && i.item_state !== 'ปิด' && issueGroup(i.issue_type) === PICKUP && (i.serial === serial || (!i.serial && !others))).forEach(i => {
    writeFields(sh, i._row, { item_state: 'ปิด', answer: [i.answer, 'มอบป้าย ' + serial + ' แล้ว ' + day].filter(Boolean).join(' · '), closed_on: thaiNow(), closed_by: s.name + ' (' + s.user_id + ')' }, '', TAB_DEFS.OpenItems.map(d => d[0]));
    logAccess(s, 'edit_item', serial, i.item_id + ' | ปิดเพราะมอบป้ายแล้ว');
    done.push(i.item_id);
  });
  if (done.length) syncPriority([room]);
  return done;
}
// Old name, phone, LINE and lease end typed on a ป้าย (3 rows from the first registry, 4 lease ends) move to the
// room (field clean-up step 3). Nothing on the room is replaced:
//  - the same person (a phone or the name matches the room's person on that side): blank boxes of the room are filled
//    (second phone, lease end), the rest goes into the room's หมายเหตุ;
//  - another person, or a lease end that differs: one line in the room's หมายเหตุ keeps what the ป้าย said.
// A lease end equal to the room's is just dropped. Then the person boxes on the ป้าย are cleared.
const digitsOf = p => String(p || '').replace(/\D/g, '');
function tagPersonRows() {
  return readTab('Tags').filter(t => TAG_PERSON.some(k => String(t[k] || '').trim()))
    .map(t => Object.assign({ serial: t.serial, room_no: t.room_no, tag_status: t.tag_status }, ...TAG_PERSON.map(k => ({ [k]: t[k] || '' }))));
}
function moveTagPerson(b, s) {
  const serial = String(b.serial || '').trim(); const t = readTab('Tags').find(x => x.serial === serial);
  if (!t) return { ok: false, error: 'serial not found' };
  const vals = {}; TAG_PERSON.forEach(k => { vals[k] = String(t[k] || '').trim(); });
  if (!TAG_PERSON.some(k => vals[k])) return { ok: true, serial, filled: [], noted: false };
  const room = String(t.room_no || '').trim(); const u = room && unitMap()[room];
  if (!u) return { ok: false, error: 'ป้าย ' + serial + ' ไม่มีห้อง ย้ายข้อมูลไม่ได้' };
  const who = tagSide(serial) === TENANT ? 'tenant' : 'owner', whoTh = who === 'tenant' ? 'ผู้เช่า' : 'เจ้าของ';
  const roomPhones = [u[who + '_phone'], u[who + '_phone_2']].map(digitsOf).filter(Boolean);
  const tagPhones = [vals.phone, vals.phone_2].map(digitsOf).filter(Boolean);
  const squash = x => String(x || '').replace(/\s+/g, '');
  const roomName = personName(u, who);
  const same = tagPhones.some(p => roomPhones.indexOf(p) >= 0) || (!!vals.resident_name && !!roomName && squash(vals.resident_name) === squash(roomName));
  const noPerson = !roomName && !roomPhones.length;
  const fill = {}, note = [];
  if (same || noPerson) {
    // Phones the room does not have yet go into its empty phone boxes, in order.
    const free = [who + '_phone', who + '_phone_2'].filter(k => !digitsOf(u[k]));
    [vals.phone, vals.phone_2].filter(p => digitsOf(p) && roomPhones.indexOf(digitsOf(p)) < 0).forEach(p => {
      const k = free.shift(); if (k) fill[k] = normPhone(p); else note.push('โทร ' + p);
    });
    if (vals.resident_name && !roomName) note.push('ชื่อ ' + vals.resident_name);
  } else {
    if (vals.resident_name) note.push('ชื่อ ' + vals.resident_name);
    [vals.phone, vals.phone_2].filter(Boolean).forEach(p => note.push('โทร ' + p));
  }
  if (vals.line_id) note.push('LINE ' + vals.line_id);
  if (vals.lease_end && vals.lease_end !== String(u.lease_end || '').trim()) {
    if (!String(u.lease_end || '').trim() && who === 'tenant' && u.resident_type === TENANT && (same || noPerson)) fill.lease_end = vals.lease_end;
    else note.push('สิ้นสุดสัญญาเช่า ' + vals.lease_end);
  }
  const stamp = thaiNow().split(' ').slice(0, 3).join(' ');
  if (note.length) {
    const line = 'ข้อมูลเดิมบนป้าย ' + serial + ' (' + (same ? whoTh + 'คนเดียวกับในห้อง' : noPerson ? 'ห้องยังไม่มีชื่อ' + whoTh : 'ไม่ตรงกับ' + whoTh + 'ในห้อง') + ', ย้ายมา ' + stamp + '): ' + note.join(', ');
    fill.notes = String(u.notes || '').trim() ? String(u.notes).trim() + '\n' + line : line;
  }
  const by = s.name + ' (' + s.user_id + ')';
  const usheet = ensureTab('Units');
  const uchanges = Object.keys(fill).length ? writeFields(usheet, u._row, fill, by, Object.keys(fill)) : [];
  const tsh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(tsh); const tchanges = [];
  TAG_PERSON.forEach(k => { if (col[k] && vals[k]) { tsh.getRange(t._row, col[k]).setValue(''); tchanges.push(k + ': "' + vals[k] + '" → ""'); } });
  if (col.updated_at) tsh.getRange(t._row, col.updated_at).setValue(thaiNow());
  if (col.updated_by) tsh.getRange(t._row, col.updated_by).setValue(by);
  if (uchanges.length) logAccess(s, 'edit_unit', '', room + ' | ' + uchanges.join(' | ') + ' (จากป้าย ' + serial + ')');
  logAccess(s, 'edit', serial, tchanges.join(' | ') + ' (ย้ายไปห้อง ' + room + ')');
  return { ok: true, serial, room_no: room, same, filled: Object.keys(fill).filter(k => k !== 'notes'), noted: !!fill.notes };
}
function addViolation(b, s) {
  const photos = (b.photos_b64 || []).filter(Boolean);
  if (photos.length < MIN_VIOLATION_PHOTOS) return { ok: false, error: 'ต้องมีรูปถ่ายอย่างน้อย ' + MIN_VIOLATION_PHOTOS + ' รูป' };
  if (photos.length > MAX_VIOLATION_PHOTOS) return { ok: false, error: 'แนบรูปได้ไม่เกิน ' + MAX_VIOLATION_PHOTOS + ' รูป' };
  const sh = ensureCols(SpreadsheetApp.getActive().getSheetByName('Violations'), ['photos', 'scan_id'], ['รูปถ่าย / Photos', 'การสแกน / Scan']); const col = headerMap(sh);
  const n = Math.max(0, sh.getLastRow() - 2) + 1; const id = 'V' + ('0000' + n).slice(-4);
  const f = Object.assign({}, b.fields || {}); if (!String(f.datetime || '').trim()) f.datetime = thaiNow(savedAt(b)); f.violation_id = id;
  if (!String(f.reported_by || '').trim()) f.reported_by = s.name;
  const stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  f.photos = photos.map((p, k) => photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(p), 'image/jpeg', id + '_' + stamp + '_' + (k + 1) + '.jpg')).getUrl()).join('\n');
  const rowVals = new Array(sh.getLastColumn()).fill('');
  Object.keys(f).forEach(k => { if (col[k]) rowVals[col[k] - 1] = f[k] == null ? '' : String(f[k]); });
  sh.appendRow(rowVals);
  logAccess(s, 'violation', f.serial, id + ' | ' + photos.length + ' photos | ' + Object.keys(f).filter(k => ['violation_id', 'serial', 'photos'].indexOf(k) < 0 && String(f[k]).trim()).map(k => k + ': "' + f[k] + '"').join(' | '));
  return { ok: true, violation_id: id, photos: f.photos };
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

const GUARD_HIDDEN = ['common_fee_status', 'resident_type', 'juristic_priority', 'parking_rent_baht', 'parking_rent_start', 'resident_name', 'phone', 'phone_2', 'phone_of', 'line_id', 'notes', 'lease_end', 'previous_serial', 'issued_by', 'updated_by', 'updated_at'];
function readTab(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
  const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o.serial && !o.removed_at);
}
function getData(s) {
  let tags = readTab('Tags'), vios = readTab('Violations');
  // Join each tag to its unit. A unit in arrears suspends every tag it holds. Guards get only the flag.
  const units = unitMap();
  tags.forEach(t => joinUnit(t, units[t.room_no]));
  // Every unit, so a search by unit or house number shows a status even when the unit holds no tag.
  // Guards get only the unit, the house number and whether parking is suspended (never why, never names or phones).
  const unitList = Object.keys(units).map(k => { const u = units[k]; const o = { room_no: u.room_no, address_no: u.address_no, parking_suspended: u.common_fee_status === ARREARS ? 'ใช่' : '' };
    if (s.role !== 'guard') { o.common_fee_status = u.common_fee_status; o.resident_type = u.resident_type; } return o; });
  if (s.role === 'guard') {
    tags = tags.map(t => { GUARD_HIDDEN.forEach(k => delete t[k]); return t; });
    vios = vios.map(v => ({ serial: v.serial }));
  }
  logAccess(s, 'load_register', '', tags.length + ' tags');
  const out = { ok: true, tags, vios, units: unitList, last_scans: lastScans(s.role === 'guard') };
  // Committee too (18 Dec 2026), so its plate lookup and plate check read as well as a guard's. Committee only reads them.
  if (s.role === 'guard' || s.role === 'office' || s.role === 'committee') out.letters = letterSamples(); // learned plate letters, see saveLetters
  return out;
}

function locked() { return !!CacheService.getScriptCache().get('lock'); }
// Per-phone pause (see DEVICE_MAX_FAILED). dev is the phone's own random id; it proves nothing, it only keeps one
// phone's wrong PINs apart from another's. The device pass is signed with WRITE_KEY, so it can't be made up.
function deviceId(d) { d = String(d || ''); return /^[A-Za-z0-9_-]{8,64}$/.test(d) ? d : ''; }
function devicePassSig(r) { return hashPin('device:' + r).slice(0, 32); }
function newDevicePass() { const r = Utilities.getUuid().replace(/-/g, ''); return 'd1.' + r + '.' + devicePassSig(r); }
function deviceTrusted(dt) { const m = String(dt || '').match(/^d1\.([0-9a-f]{32})\.([0-9a-f]{32})$/); return !!m && devicePassSig(m[1]) === m[2]; }
function deviceLocked(dev) { return !!CacheService.getScriptCache().get('lock:' + dev); }
// Counts a wrong PIN or invite code. Returns how many tries that phone has left, or null for a phone with no id.
function failedFrom(dev, trusted) {
  if (!trusted) failed();
  if (!dev) return null;
  const c = CacheService.getScriptCache(), n = (+c.get('fails:' + dev) || 0) + 1;
  if (n >= DEVICE_MAX_FAILED) { c.put('lock:' + dev, '1', LOCK_MINUTES * 60); c.remove('fails:' + dev); logAccess({ user_id: '?', role: '?' }, 'lockout', '', 'device ' + dev.slice(0, 8) + ' · ' + n + ' failed attempts'); return 0; }
  c.put('fails:' + dev, String(n), LOCK_MINUTES * 60);
  return DEVICE_MAX_FAILED - n;
}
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
// REGISTRY: Units, Plates and OpenItems tabs, orange tags (OR) and the committee's rules (5 Dec 2026)
//
// Units      one row per unit. The owner is always recorded. The tenant is recorded when the unit is rented
//            and the tenant has a vehicle. Each phone cell holds one number, and its column says whose it is.
//            common_fee_status = ค้างชำระค่าส่วนกลาง suspends every tag the unit holds (guards see only "suspended").
//            juristic_priority is a short fixed list of urgent office actions. Details go in OpenItems.
// Tags       one row per tag. Names and phones are not typed here: the app shows the owner for CO, MO and OR,
//            and the tenant for CR and MR, taken from Units. Plates are stored as letters + number + province.
// Plates     plates on file that have no current tag: over-quota plates, removed plates, old first-team stickers.
// OpenItems  follow-ups for the juristic office, each open or closed.
// OR (ป้ายส้ม) is a co-owner's second vehicle, always a motorcycle, rented by the month. Add blank OR serial
//            rows with the menu "Add orange tag (OR) serials".
// Rules are checked when a tag is issued or moved to another unit. Tags already issued are left alone, so old
// tenant tags tolerated until the lease ends stay valid. Registry changes come only from the desktop page office/.
// The word คูปอง is kept for future single-use parking coupons. A parking tag is always ป้าย.
// ─────────────────────────────────────────────────────────────────────────────
const MIN_VIOLATION_PHOTOS = 1, MAX_VIOLATION_PHOTOS = 6; // P, 11 Dec 2026: 1 photo is enough, 2 preferred
const ARREARS = 'ค้างชำระค่าส่วนกลาง', OWNER = 'เจ้าของร่วม', TENANT = 'ผู้เช่า';
const TITLES = ['นาย', 'นาง', 'นางสาว', 'Mr.', 'Mrs.', 'Ms.'];
// Ordered from most to least urgent. A unit shows the most urgent one; every case also has an OpenItems row.
// Follow-up types (field clean-up step 4, 18 Dec 2026): 6 types for daily work, in order of urgency for the unit.
// The 12 old types stay on old rows. OLD_ISSUE says which new type each one counts as.
const PRIORITIES = ['แจ้งมารับป้ายใหม่', 'ตามคืนป้าย', 'แจ้งเจ้าของเรื่องกติกา', 'ยืนยันข้อมูลผู้อยู่อาศัย', 'ตรวจสอบรถและป้าย', 'อื่น ๆ'];
const OLD_ISSUE = { 'ออกป้ายคันแรก': 'แจ้งมารับป้ายใหม่', 'ยืนยันชื่อและเบอร์': 'ยืนยันข้อมูลผู้อยู่อาศัย', 'ยืนยันผู้ครอบครอง': 'ยืนยันข้อมูลผู้อยู่อาศัย',
  'ตรวจสอบป้ายซ้ำ': 'ตรวจสอบรถและป้าย', 'ยืนยันรถและป้ายส้ม': 'ตรวจสอบรถและป้าย', 'หาวันเริ่มเช่า': 'ตรวจสอบรถและป้าย', 'ตรวจทะเบียนกับใบเซ็นรับ': 'ตรวจสอบรถและป้าย',
  'รอป้ายทะเบียนถาวร': 'ตรวจสอบรถและป้าย', 'นิติตรวจทานการจดทะเบียน': 'อื่น ๆ' };
const issueGroup = t => { t = String(t || '').trim(); return PRIORITIES.indexOf(t) >= 0 ? t : OLD_ISSUE[t] || (t ? 'อื่น ๆ' : ''); };
// Plate history states in plain words (field clean-up step 4). Old values on old rows read as the new ones.
const PLATE_STATES = ['รถคันอื่นของห้อง (ไม่มีสิทธิ์จอด)', 'ยังติดสติ๊กเกอร์เก่า', 'เลิกใช้แล้ว'];
const OLD_PLATE_STATE = { 'เกินสิทธิ์': PLATE_STATES[0], 'สติ๊กเกอร์เก่า': PLATE_STATES[1], 'ถอดออกแล้ว': PLATE_STATES[2] };
const plateState = v => { v = String(v || '').trim(); return OLD_PLATE_STATE[v] || v; };
// ป้าย status (field clean-up step 4). หมดอายุ is gone (P: "mostly old stickers"), the date on the ป้าย says when it
// ends. คืนแล้ว is not a status any more (P: "ยกเลิก is a status, คืนแล้ว is an action that may or may not follow
// ยกเลิก"): the return is its own mark, returned_on with returned_by, on a ยกเลิก ป้าย. Old rows keep their old value
// until someone changes it.
const TAG_STATUS = ['ยังไม่ออก', 'รอรับ', 'ใช้งาน', 'สูญหาย', 'ยกเลิก'];
const RETURNED_STATUS = 'ยกเลิก';
const thaiDay = ms => thaiNow(ms).split(' ').slice(0, 3).join(' ');
const TAB_DEFS = {
  Units: [
    ['room_no', 'ยูนิตที่ / Unit'], ['address_no', 'บ้านเลขที่ / House no.'], ['resident_type', 'ผู้อยู่อาศัย / Resident (เจ้าของร่วม·ผู้เช่า)'],
    ['common_fee_status', 'ค่าส่วนกลาง / Common fee (ชำระปกติ·ค้างชำระค่าส่วนกลาง)'], ['developer_owned', 'ห้องโครงการ / Developer-owned (ใช่·ไม่)'],
    ['juristic_priority', 'งานด่วนนิติฯ / Juristic priority'],
    ['owner_title', 'เจ้าของ: คำนำหน้า'], ['owner_first_name', 'เจ้าของ: ชื่อ'], ['owner_last_name', 'เจ้าของ: นามสกุล'], ['owner_company', 'เจ้าของ: นิติบุคคล'],
    ['owner_phone', 'เจ้าของ: โทรศัพท์'], ['owner_phone_2', 'เจ้าของ: โทรศัพท์ 2'],
    ['tenant_title', 'ผู้เช่า: คำนำหน้า'], ['tenant_first_name', 'ผู้เช่า: ชื่อ'], ['tenant_last_name', 'ผู้เช่า: นามสกุล'],
    ['tenant_phone', 'ผู้เช่า: โทรศัพท์'], ['tenant_phone_2', 'ผู้เช่า: โทรศัพท์ 2'], ['lease_end', 'ผู้เช่า: สิ้นสุดสัญญาเช่า'],
    ['notes', 'หมายเหตุ / Notes'], ['updated_by', 'แก้ไขโดย / Updated by'], ['updated_at', 'แก้ไขเมื่อ / Updated at']],
  Plates: [
    ['room_no', 'ยูนิตที่ / Unit'], ['plate_letters', 'หมวดอักษร / Letters'], ['plate_number', 'เลข / Number'], ['plate_province', 'จังหวัด / Province'],
    ['vehicle_class', 'ประเภทรถ / Vehicle (รถยนต์·จักรยานยนต์)'], ['plate_state', 'สถานะ / State (รถคันอื่นของห้อง·ยังติดสติ๊กเกอร์เก่า·เลิกใช้แล้ว)'],
    ['source', 'ที่มา / Source'], ['removed_on', 'วันที่ถอดออก / Removed on'], ['recorded_by', 'บันทึกโดย / Recorded by'], ['recorded_at', 'บันทึกเมื่อ / Recorded at']],
  OpenItems: [
    ['item_id', 'เลขที่ / Item'], ['room_no', 'ยูนิตที่ / Unit'], ['serial', 'เลขป้าย / Tag'], ['issue_type', 'เรื่อง / Issue'],
    ['question', 'ประเด็น / Question'], ['requested_action', 'สิ่งที่ขอให้ดำเนินการ / Action'], ['answer', 'ผลการตรวจสอบ / Answer'],
    ['item_state', 'สถานะ / State (เปิด·ปิด)'], ['opened_on', 'เปิดเมื่อ / Opened'], ['closed_on', 'ปิดเมื่อ / Closed'], ['closed_by', 'ปิดโดย / Closed by'],
    ['photo_ids', 'รูปจากคลังรูป / Library photos']],
  // Past tenants (field clean-up step 5). The script fills it, nobody types here: when a save takes a tenant off a room
  // (move-out, or a different tenant typed over the old one), the old tenant is kept here first, so the room boxes hold
  // only the people living there now.
  Residents: [
    ['res_id', 'เลขที่ / Record'], ['room_no', 'ยูนิตที่ / Unit'], ['address_no', 'บ้านเลขที่ / House no.'], ['role', 'ผู้อยู่อาศัย / Role'],
    ['title', 'คำนำหน้า / Title'], ['first_name', 'ชื่อ / First name'], ['last_name', 'นามสกุล / Last name'],
    ['phone', 'โทรศัพท์ / Phone'], ['phone_2', 'โทรศัพท์ 2 / Phone 2'], ['lease_end', 'สิ้นสุดสัญญาเช่า / Lease end'],
    ['moved_out_on', 'วันที่ย้ายออก / Moved out'], ['recorded_by', 'บันทึกโดย / Recorded by'], ['recorded_at', 'บันทึกเมื่อ / Recorded at']],
};
const TAG_EXTRA = [['plate_letters', 'หมวดอักษร / Plate letters'], ['plate_number', 'เลขทะเบียน / Plate number'], ['plate_temporary', 'ป้ายแดง / Temporary plate (ใช่·ไม่)'],
  ['parking_rent_baht', 'ค่าเช่าจอด/เดือน (บาท) / Parking rent'], ['parking_rent_start', 'วันเริ่มสัญญาเช่าจอด / Rent start'],
  // The number painted on the orange ป้าย in use now (P, 18 Dec 2026: "all OR tags have their own two digit ID").
  // ORxxx stays the register's own number until the orange ป้าย move to QR.
  ['or_tag_no', 'เลขบนป้ายส้ม / Orange tag no. (2 หลัก)'],
  // The ป้าย came back to the office (field clean-up step 4). Set only on a ยกเลิก ป้าย, the person comes from the session.
  ['returned_on', 'วันที่คืนป้าย / Returned on'], ['returned_by', 'รับคืนโดย / Returned to']];
const TYPE_INFO = { CO: ['รถยนต์', OWNER], MO: ['จักรยานยนต์', OWNER], CR: ['รถยนต์', TENANT], MR: ['จักรยานยนต์', TENANT], OR: ['จักรยานยนต์', OWNER] };
const NOT_HELD = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว', 'สูญหาย', 'หมดอายุ'];
const isHeld = st => NOT_HELD.indexOf(String(st || '').trim()) < 0;
const tagSide = serial => (TYPE_INFO[String(serial).slice(0, 2).toUpperCase()] || ['', ''])[1];

function ensureCols(sh, keys, labels) {
  const col = headerMap(sh);
  keys.forEach((k, i) => { if (!col[k]) { const c = sh.getLastColumn() + 1; sh.getRange(1, c).setValue(k); sh.getRange(2, c).setValue(labels[i]).setFontWeight('bold'); } });
  return sh;
}
function ensureTab(name) {
  const ss = SpreadsheetApp.getActive(); const def = TAB_DEFS[name]; let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, def.length).setValues([def.map(d => d[0])]); sh.getRange(2, 1, 1, def.length).setValues([def.map(d => d[1])]).setFontWeight('bold'); sh.setFrozenRows(2); }
  return ensureCols(sh, def.map(d => d[0]), def.map(d => d[1]));
}
function ensureRegistryTabs() {
  Object.keys(TAB_DEFS).forEach(ensureTab);
  ensureCols(SpreadsheetApp.getActive().getSheetByName('Tags'), TAG_EXTRA.map(d => d[0]), TAG_EXTRA.map(d => d[1]));
  ensureCols(SpreadsheetApp.getActive().getSheetByName('Violations'), ['photos'], ['รูปถ่าย / Photos']);
}
function readRows(name, keyField) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o[keyField] && !o.removed_at);
}
function unitMap() { const m = {}; readRows('Units', 'room_no').forEach(u => { m[u.room_no] = u; }); return m; }
const personName = (u, who) => u[who + '_company'] && who === 'owner' ? u.owner_company : [u[who + '_title'], u[who + '_first_name'], u[who + '_last_name']].filter(Boolean).join(' ').replace(/^(นาย|นาง|นางสาว) /, '$1');

// Adds what the app shows from the unit: suspension, and the right person's name and phones for this tag.
function joinUnit(t, u) {
  t.parking_suspended = u && u.common_fee_status === ARREARS ? 'ใช่' : '';
  if (!u) return t;
  t.common_fee_status = u.common_fee_status; t.resident_type = u.resident_type; t.juristic_priority = u.juristic_priority;
  const who = tagSide(t.serial) === TENANT ? 'tenant' : 'owner';
  const name = personName(u, who);
  if (name) t.resident_name = name;
  if (u[who + '_phone'] || u[who + '_phone_2']) { t.phone = u[who + '_phone']; t.phone_2 = u[who + '_phone_2']; }
  t.phone_of = who === 'tenant' ? TENANT : OWNER;
  if (who === 'tenant' && u.lease_end) t.lease_end = u.lease_end;
  return t;
}

// ── Field checks shared by the desktop page and the import ──
const PHONE_RE = /^0\d{8,9}$/;
const normPhone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6) : d.length === 9 ? d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5) : String(p || '').trim(); };
const phoneOk = p => !p || PHONE_RE.test(String(p).replace(/\D/g, ''));
const PLATE_LETTERS_RE = /^\d?[ก-ฮ]{1,3}$/, PLATE_NUMBER_RE = /^\d{1,4}$/;
function checkTagFields(f) {
  if ('plate_letters' in f && f.plate_letters && !PLATE_LETTERS_RE.test(String(f.plate_letters).replace(/\s/g, ''))) return 'หมวดอักษรทะเบียนไม่ถูกต้อง (เช่น 1กข หรือ กข)';
  if ('plate_number' in f && f.plate_number && !PLATE_NUMBER_RE.test(String(f.plate_number).trim())) return 'เลขทะเบียนต้องเป็นตัวเลข 1 ถึง 4 หลัก';
  if ('parking_rent_baht' in f && f.parking_rent_baht && !/^\d+$/.test(String(f.parking_rent_baht).replace(/,/g, ''))) return 'ค่าเช่าจอดต้องเป็นตัวเลข';
  if ('or_tag_no' in f && f.or_tag_no && !/^\d{1,3}$/.test(String(f.or_tag_no).trim())) return 'เลขบนป้ายส้มต้องเป็นตัวเลข 1 ถึง 3 หลัก';
  return '';
}
function checkUnitFields(u, heldSides) {
  const has = k => String(u[k] || '').trim() !== '';
  if (u.resident_type && [OWNER, TENANT].indexOf(u.resident_type) < 0) return 'ผู้อยู่อาศัยต้องเป็น ' + OWNER + ' หรือ ' + TENANT;
  if (u.common_fee_status && ['ชำระปกติ', ARREARS].indexOf(u.common_fee_status) < 0) return 'สถานะค่าส่วนกลางไม่ถูกต้อง';
  if (u.juristic_priority && PRIORITIES.indexOf(u.juristic_priority) < 0 && !OLD_ISSUE[u.juristic_priority]) return 'งานด่วนนิติฯ ต้องเลือกจากรายการ';
  if (!has('owner_company') && !(has('owner_first_name') && has('owner_last_name'))) return 'ต้องมีชื่อและนามสกุลเจ้าของ หรือชื่อนิติบุคคล';
  const PH = { owner_phone: 'เจ้าของ', owner_phone_2: 'เจ้าของ 2', tenant_phone: 'ผู้เช่า', tenant_phone_2: 'ผู้เช่า 2' };
  for (const k of Object.keys(PH)) if (!phoneOk(u[k])) return 'โทรศัพท์' + PH[k] + ' ต้องเป็นตัวเลข 9 หรือ 10 หลัก ขึ้นต้นด้วย 0 (1 ช่องต่อ 1 เบอร์)';
  if (heldSides.indexOf(TENANT) >= 0) {
    if (u.resident_type !== TENANT) return 'ห้องนี้มีป้ายผู้เช่าอยู่ ผู้อยู่อาศัยต้องเป็น ' + TENANT;
    if (!has('tenant_first_name') || !has('tenant_last_name')) return 'ผู้เช่ามีรถ ต้องมีชื่อและนามสกุลผู้เช่า';
    if (!has('tenant_phone')) return 'ผู้เช่ามีรถ ต้องมีเบอร์โทรผู้เช่า';
    if (!has('owner_phone')) return 'ห้องให้เช่าที่ผู้เช่ามีรถ ต้องมีเบอร์โทรเจ้าของด้วย';
    if (!has('lease_end')) return 'ผู้เช่ามีรถ ต้องมีวันสิ้นสุดสัญญาเช่า';
  }
  if (heldSides.indexOf(OWNER) >= 0 && u.resident_type === TENANT) return 'ห้องนี้มีป้ายเจ้าของร่วมอยู่ เจ้าของและผู้เช่าอยู่ห้องเดียวกันพร้อมกันไม่ได้';
  return '';
}

// Returns a Thai message when issuing this tag would break a committee rule, else ''.
function checkTagRules(sh, col, row, serial, f) {
  const cur = k => col[k] ? String(sh.getRange(row, col[k]).getDisplayValue()).trim() : '';
  const after = k => (k in f) ? String(f[k] == null ? '' : f[k]).trim() : cur(k);
  const room = after('room_no');
  if (!isHeld(after('tag_status')) || !room) return '';
  if (isHeld(cur('tag_status')) && room === cur('room_no')) return ''; // already issued to this unit
  const type = serial.slice(0, 2).toUpperCase(), side = tagSide(serial);
  const unit = unitMap()[room];
  if (!unit) return 'ไม่พบห้อง ' + room + ' ในแท็บ Units กรุณาเพิ่มข้อมูลห้องก่อน';
  if (unit.common_fee_status === ARREARS) return 'ห้อง ' + room + ' ค้างชำระค่าส่วนกลาง จึงยังออกป้ายจอดรถไม่ได้';
  if (unit.resident_type && unit.resident_type !== side) return 'ห้อง ' + room + ' ผู้อยู่อาศัยคือ' + unit.resident_type + ' จึงออกป้าย ' + type + ' (' + side + ') ไม่ได้';
  const uErr = checkUnitFields(unit, [side]); if (uErr) return 'ข้อมูลห้อง ' + room + ' ยังไม่ครบ: ' + uErr;
  const others = readTab('Tags').filter(t => t.serial !== serial && t.room_no === room && isHeld(t.tag_status));
  const find = list => others.filter(t => list.indexOf(t.serial.slice(0, 2).toUpperCase()) >= 0).map(t => t.serial);
  const say = (list, why) => 'ห้อง ' + room + ' มีป้าย ' + list.join(', ') + ' อยู่แล้ว · ' + why;
  let x;
  if (type === 'CO' || type === 'MO') {
    if ((x = find(['CR', 'MR'])).length) return say(x, 'ห้องหนึ่งใช้สิทธิ์ได้ฝ่ายเดียว (เจ้าของร่วมหรือผู้เช่า)');
    if ((x = find(['CO', 'MO'])).length) return say(x, 'ห้องหนึ่งลงทะเบียนรถได้ 1 คัน คันที่ 2 ต้องเป็นมอเตอร์ไซค์ใช้ป้ายส้ม (OR)');
  }
  if (type === 'CR' || type === 'MR') {
    if ((x = find(['CO', 'MO', 'OR'])).length) return say(x, 'ห้องหนึ่งใช้สิทธิ์ได้ฝ่ายเดียว (เจ้าของร่วมหรือผู้เช่า)');
    if ((x = find(['CR', 'MR'])).length) return say(x, 'ผู้เช่าลงทะเบียนรถได้ 1 คันเท่านั้น');
  }
  if (type === 'OR') {
    if (!find(['CO', 'MO']).length) return 'ป้ายส้ม (OR) ออกได้เฉพาะห้องที่มีป้าย CO หรือ MO ของเจ้าของร่วมอยู่แล้ว';
    if ((x = find(['OR'])).length) return say(x, 'ห้องหนึ่งมีป้ายส้มได้ 1 ป้าย');
    if (!after('parking_rent_start')) return 'ป้ายส้มต้องมีวันเริ่มสัญญาเช่าจอด';
  }
  return '';
}

// งานด่วนนิติฯ is worked out from open follow-ups, never typed (field clean-up step 2, 18 Dec 2026): the most urgent
// open OpenItems issue of the unit, in PRIORITIES order, or blank when the unit has none open.
function topPriorities(items) {
  const open = {};
  items.forEach(i => { if (i.room_no && i.item_state !== 'ปิด') (open[i.room_no] = open[i.room_no] || []).push(issueGroup(i.issue_type)); });
  const out = {}; Object.keys(open).forEach(r => { out[r] = PRIORITIES.find(x => open[r].indexOf(x) >= 0) || ''; });
  return out;
}
// Keeps the Units column in step for people who read the Sheet itself. The page reads the worked-out value.
function syncPriority(rooms) {
  const sh = ensureTab('Units'), col = headerMap(sh); if (!col.juristic_priority) return;
  const top = topPriorities(readRows('OpenItems', 'item_id')), units = unitMap();
  rooms.forEach(r => { const u = units[r]; const want = top[r] || ''; if (u && (u.juristic_priority || '') !== want) sh.getRange(u._row, col.juristic_priority).setValue(want); });
}

// ── Desktop page actions ──
function getDeskData(s) {
  const tags = readTab('Tags'), units = unitMap(), items = readRows('OpenItems', 'item_id'), top = topPriorities(items);
  items.forEach(i => { i.issue_group = issueGroup(i.issue_type); });
  const plates = readRows('Plates', 'room_no'); plates.forEach(p => { p.plate_state = plateState(p.plate_state); });
  Object.keys(units).forEach(k => { units[k].juristic_priority = top[k] || ''; });
  const tagPerson = tagPersonRows();
  tags.forEach(t => joinUnit(t, units[t.room_no]));
  logAccess(s, 'load_desk', '', tags.length + ' tags');
  return { ok: true, units: Object.keys(units).map(k => units[k]), tags, plates, items,
    lists: { priorities: PRIORITIES, old_issue: OLD_ISSUE, plate_states: PLATE_STATES, titles: TITLES, tag_status: TAG_STATUS },
    can_edit: s.role === 'office', residents: residentsOf(), reviews: reviewItems(), review_outcomes: REVIEW_OUTCOMES, fines: fineRows(), fine_hints: safeFineHints(), fine_types: FINE_TYPES, fine_statuses: FINE_STATUSES, tag_person: tagPerson, vios: deskVios(), removed: deskRemoved(), remove_reasons: REMOVE_REASONS, last_scans: lastScans() };
}
// The newest scan of every ป้าย, for the office page (P, 17 Dec 2026: "should show last scanned date and time").
// Scans are added in time order, so the last row for a serial is its newest scan. scan_id lets the page show its photos.
// plate is the plate check made from that scan, if any (ตรง, ไม่ตรง, ไม่ได้ตรวจ). Guards get no names (P, 19 Dec 2026:
// "make it clear in the tag search in app and office portal when the last scan was and the result").
function lastScans(guard) {
  const out = {}, checks = {};
  rowsOf('PlateChecks').forEach(k => { if (k.scan_id) checks[k.scan_id] = k.result; });
  rowsOf('Scans').forEach(x => { if (x.serial) out[x.serial] = Object.assign({ scan_id: x.scan_id, datetime: x.datetime, result: x.result, plate: checks[x.scan_id] || '' }, guard ? {} : { by: x.scanned_by }); });
  return out;
}
function writeFields(sh, row, fields, who, allowed) {
  const col = headerMap(sh), changes = [];
  Object.keys(fields).forEach(k => {
    if (!col[k] || (allowed && allowed.indexOf(k) < 0)) return;
    const cell = sh.getRange(row, col[k]); const before = String(cell.getDisplayValue()); const after = fields[k] == null ? '' : String(fields[k]).trim();
    if (before !== after) { cell.setValue(after); changes.push(k + ': "' + before + '" → "' + after + '"'); }
  });
  if (changes.length && col.updated_by) { sh.getRange(row, col.updated_by).setValue(who); sh.getRange(row, col.updated_at).setValue(thaiNow()); }
  return changes;
}
function updateUnit(b, s) {
  const sh = ensureTab('Units'); const room = String(b.room_no || '').trim(); if (!/^\d+$/.test(room)) return { ok: false, error: 'เลขห้องไม่ถูกต้อง' };
  const units = unitMap(); const cur = units[room] || { room_no: room };
  const f = Object.assign({}, b.fields || {}); delete f.room_no; delete f.updated_by; delete f.updated_at;
  REMOVE_COLS.forEach(d => { delete f[d[0]]; });
  if (!cur._row) {
    if (removedRows('Units').some(x => x.room_no === room)) return { ok: false, error: 'ห้อง ' + room + ' ถูกลบไว้ กู้คืนจากแท็บรายการที่ลบก่อน' };
    if (!/^\d+\/\d+$/.test(String(f.address_no || '').trim())) return { ok: false, error: 'ห้องใหม่ต้องมีบ้านเลขที่ เช่น 3/34' };
    if (Object.keys(units).some(k => units[k].address_no === String(f.address_no).trim())) return { ok: false, error: 'บ้านเลขที่ ' + f.address_no + ' มีอยู่แล้ว' };
  }
  ['owner_phone', 'owner_phone_2', 'tenant_phone', 'tenant_phone_2'].forEach(k => { if (k in f) f[k] = normPhone(f[k]); });
  const next = Object.assign({}, cur, f);
  const held = readTab('Tags').filter(t => t.room_no === room && isHeld(t.tag_status)).map(t => tagSide(t.serial));
  const err = checkUnitFields(next, held); if (err) return { ok: false, error: err };
  // juristic_priority is not typed any more, it follows the open follow-ups (see topPriorities).
  const keys = TAB_DEFS.Units.map(d => d[0]).filter(k => ['room_no', 'updated_by', 'updated_at', 'juristic_priority'].indexOf(k) < 0);
  let row = cur._row;
  if (!row) { sh.appendRow(TAB_DEFS.Units.map(d => d[0] === 'room_no' ? room : '')); row = sh.getLastRow(); }
  const who = s.name + ' (' + s.user_id + ')';
  const past = cur._row ? pastTenant(cur, next) : null;
  if (past) keepPastTenant(cur, past, who);
  const changes = writeFields(sh, row, f, who, keys);
  // A new lease end moves the expiry of the unit's tenant ป้าย (CR, MR) with it, since guard phones read only the ป้าย
  // (field clean-up step 2). The page no longer asks, and the expiry box on those ป้าย is read-only.
  const moved = [];
  const lease = String(f.lease_end || '').trim();
  if (cur._row && changes.some(c => c.indexOf('lease_end:') === 0) && lease) {
    const tsh = SpreadsheetApp.getActive().getSheetByName('Tags');
    readTab('Tags').filter(t => t.room_no === room && isHeld(t.tag_status) && tagSide(t.serial) === TENANT && t.expiry_date !== lease).forEach(t => {
      const c = writeFields(tsh, t._row, { expiry_date: lease }, who, ['expiry_date']);
      if (c.length) { moved.push(t.serial); logAccess(s, 'edit', t.serial, c.join(' | ') + ' (ตามสัญญาเช่าห้อง ' + room + ')'); }
    });
  }
  logAccess(s, 'edit_unit', '', room + ' | ' + changes.join(' | ') + (past ? ' | ผู้เช่าเดิมเก็บไว้ในแท็บ Residents' : ''));
  return { ok: true, room_no: room, written: changes.length, expiry_moved: moved, past_tenant: past ? true : false };
}

// ── Past tenants (field clean-up step 5) ──
// The tenant on a room counts as gone when the save empties both name boxes, or when both the first and the last name
// change to someone else. One changed name alone reads as a typo fix and keeps nothing.
const TEN_KEYS = ['tenant_title', 'tenant_first_name', 'tenant_last_name', 'tenant_phone', 'tenant_phone_2', 'lease_end'];
function pastTenant(cur, next) {
  const v = (o, k) => String(o[k] == null ? '' : o[k]).trim();
  const had = v(cur, 'tenant_first_name') || v(cur, 'tenant_last_name'); if (!had) return null;
  const nf = v(next, 'tenant_first_name'), nl = v(next, 'tenant_last_name');
  const gone = !nf && !nl, other = nf && nl && nf !== v(cur, 'tenant_first_name') && nl !== v(cur, 'tenant_last_name');
  return gone ? 'moved_out' : other ? 'replaced' : null;
}
function keepPastTenant(cur, why, who) {
  const sh = ensureTab('Residents'), v = k => String(cur[k] == null ? '' : cur[k]).trim();
  const ids = readRows('Residents', 'res_id').map(r => parseInt(String(r.res_id).replace(/\D/g, ''), 10) || 0);
  const id = 'R' + ('000' + (Math.max(0, ...ids) + 1)).slice(-4), now = thaiNow();
  const row = { res_id: id, room_no: v('room_no'), address_no: v('address_no'), role: TENANT, title: v('tenant_title'), first_name: v('tenant_first_name'),
    last_name: v('tenant_last_name'), phone: v('tenant_phone'), phone_2: v('tenant_phone_2'), lease_end: v('lease_end'), moved_out_on: thaiDay(), recorded_by: who, recorded_at: now };
  const col = headerMap(sh), vals = new Array(sh.getLastColumn()).fill('');
  Object.keys(row).forEach(k => { if (col[k]) vals[col[k] - 1] = row[k]; });
  // Written as text (leading apostrophe), so a phone keeps its 0 and "3/34" does not turn into a date.
  const r = sh.getLastRow() + 1; if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), 1);
  sh.getRange(r, 1, 1, vals.length).setValues([vals.map(x => /^\d[\d\s\/-]*$/.test(String(x)) ? "'" + x : x)]);
  return id;
}
function residentsOf() {
  return readRows('Residents', 'res_id').map(r => { const o = {}; TAB_DEFS.Residents.forEach(d => { o[d[0]] = r[d[0]] || ''; }); return o; });
}

// ── Sheet tidy (field clean-up step 5), run by P from the Sheet menu. ──
// 1. Labels in row 2 say ป้าย, never บัตร (keys in row 1 stay the same, so nothing that reads the Sheet changes).
// 2. Tabs left over from the first workbook are copied into one file in the backup folder, checked cell by cell,
//    and only then taken out of this Sheet. A backup of the whole Sheet runs first, so the step can be undone.
const OLD_TABS = ['Lists', 'Import report', 'สรุปภาพรวม (Dashboard)', 'รายการรอตรวจสอบ', 'เช่าจอดมอเตอร์ไซค์', 'บันทึกการแก้ไข v8'];
function relabelTabs() {
  const ss = SpreadsheetApp.getActive(), done = [];
  ss.getSheets().forEach(sh => {
    if (OLD_TABS.indexOf(sh.getName()) >= 0 || sh.getLastRow() < 2 || sh.getLastColumn() < 1) return;
    const rg = sh.getRange(2, 1, 1, sh.getLastColumn()), vals = rg.getValues()[0];
    let hit = 0; const out = vals.map(v => { if (typeof v === 'string' && v.indexOf('บัตร') >= 0) { hit++; return v.split('บัตร').join('ป้าย'); } return v; });
    if (hit) { rg.setValues([out]); done.push(sh.getName() + ' ' + hit); }
  });
  return done;
}
function archiveOldTabs(who) {
  const ss = SpreadsheetApp.getActive(), old = ss.getSheets().filter(sh => OLD_TABS.indexOf(sh.getName()) >= 0);
  if (!old.length) return { ok: true, moved: [], file: '' };
  const before = backupData('before', who);
  const copy = SpreadsheetApp.create('Bxt50 แท็บเก่า ' + bkkStamp().replace(':', '.'));
  const blank = copy.getSheets()[0].setName('_blank_' + Date.now()), moved = [], kept = [];
  const grab = sh => sh.getLastRow() ? sh.getRange(1, 1, sh.getLastRow(), Math.max(1, sh.getLastColumn())).getValues() : [];
  old.forEach(sh => {
    const name = sh.getName(), c = sh.copyTo(copy).setName(name);
    if (JSON.stringify(grab(c)) === JSON.stringify(grab(sh))) moved.push(name); else kept.push(name);
  });
  copy.deleteSheet(blank);
  const file = DriveApp.getFileById(copy.getId());
  file.moveTo(backupRoot());
  file.setDescription('แท็บจากไฟล์ทะเบียนเดิม ย้ายออกจากชีตหลักเมื่อ ' + bkkStamp() + ' โดย ' + (who || '') + ' มีข้อมูลส่วนตัวของลูกบ้าน อย่าแชร์');
  moved.forEach(n => ss.deleteSheet(ss.getSheetByName(n)));
  return { ok: true, moved, kept, file: file.getName(), before: before.name };
}
function tidySheetMenu() {
  const ui = SpreadsheetApp.getUi(), old = SpreadsheetApp.getActive().getSheets().map(sh => sh.getName()).filter(n => OLD_TABS.indexOf(n) >= 0);
  const sure = ui.alert('จัดระเบียบชีต', 'แก้หัวคอลัมน์ที่ยังเขียนว่า "บัตร" เป็น "ป้าย"' + (old.length ? '\n\nย้ายแท็บเก่า ' + old.length + ' แท็บไปเก็บในโฟลเดอร์ "' + BACKUP_FOLDER + '": ' + old.join(', ') + '\n\nระบบจะสำรองข้อมูลทั้งชีตไว้ก่อน' : ''), ui.ButtonSet.OK_CANCEL);
  if (sure !== ui.Button.OK) return;
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    ensureRegistryTabs();
    const labels = relabelTabs(), r = archiveOldTabs('เมนูใน Google Sheet');
    ui.alert('จัดระเบียบชีตแล้ว\n\nหัวคอลัมน์ที่แก้: ' + (labels.join(', ') || 'ไม่มี') + (r.moved.length ? '\n\nย้ายแท็บไปไว้ในไฟล์ "' + r.file + '": ' + r.moved.join(', ') : '') + (r.kept && r.kept.length ? '\n\nคัดลอกไม่ครบ จึงยังไม่ได้ลบ: ' + r.kept.join(', ') : ''));
  } finally { lock.releaseLock(); }
}
function savePlate(b, s) {
  const sh = ensureTab('Plates'); const f = Object.assign({}, b.fields || {});
  if (!/^\d+$/.test(String(f.room_no || ''))) return { ok: false, error: 'เลขห้องไม่ถูกต้อง' };
  const e = checkTagFields(f); if (e) return { ok: false, error: e };
  if ('plate_state' in f) f.plate_state = plateState(f.plate_state);
  if (f.plate_state && PLATE_STATES.indexOf(f.plate_state) < 0) return { ok: false, error: 'สถานะทะเบียนต้องเลือกจากรายการ' };
  // A plate marked เลิกใช้แล้ว gets today as its removed date when none is given.
  if (f.plate_state === PLATE_STATES[2] && !String(f.removed_on || '').trim()) {
    const was = +b.row ? (readRows('Plates', 'room_no').find(x => x._row === +b.row) || {}) : {};
    if (!String(was.removed_on || '').trim()) f.removed_on = thaiDay();
  }
  f.recorded_by = s.name + ' (' + s.user_id + ')'; f.recorded_at = thaiNow();
  let row = +b.row || 0;
  if (row && !readRows('Plates', 'room_no').some(x => x._row === row)) return { ok: false, error: 'ไม่พบทะเบียนนี้ อาจถูกลบไปแล้ว กรุณาโหลดใหม่' };
  REMOVE_COLS.forEach(d => { delete f[d[0]]; });
  // The new row carries its room at once: a row of blanks does not count as a row, so getLastRow would point at the
  // row above and the save would write over it (found 18 Dec 2026).
  if (!row) { sh.appendRow(TAB_DEFS.Plates.map(d => d[0] === 'room_no' ? String(f.room_no) : '')); row = sh.getLastRow(); }
  const changes = writeFields(sh, row, f, '', TAB_DEFS.Plates.map(d => d[0]));
  logAccess(s, 'edit_plate', '', f.room_no + ' | ' + changes.join(' | '));
  return { ok: true, row };
}
function saveOpenItem(b, s) {
  const sh = ensureTab('OpenItems'); const f = Object.assign({}, b.fields || {}); const items = readRows('OpenItems', 'item_id');
  let it = f.item_id ? items.find(x => x.item_id === f.item_id) : null;
  if (f.item_id && !it) return { ok: false, error: 'item not found' };
  // Checked before a new row is added, so a refused follow-up leaves no blank row. A new one needs its issue.
  // New follow-ups use the 6 types. An old row may keep its old type (OLD_ISSUE), but cannot take another old one.
  if (f.issue_type && PRIORITIES.indexOf(f.issue_type) < 0 && !(it && OLD_ISSUE[f.issue_type] && f.issue_type === it.issue_type)) return { ok: false, error: 'เรื่องต้องเลือกจากรายการ' };
  if (!it && !String(f.issue_type || '').trim()) return { ok: false, error: 'issue required' };
  if (!it && !/^\d+$/.test(String(f.room_no || '').trim())) return { ok: false, error: 'เลขห้องไม่ถูกต้อง' };
  if (!it) {
    const n = items.reduce((m, x) => Math.max(m, +String(x.item_id).replace(/\D/g, '') || 0), 0) + 1;
    f.item_id = 'OI' + ('000' + n).slice(-4); f.opened_on = thaiNow(); f.item_state = f.item_state || 'เปิด';
    // The new row carries its number at once, so getLastRow finds it (a row of blanks would not count, see savePlate).
    sh.appendRow(TAB_DEFS.OpenItems.map(d => d[0] === 'item_id' ? f.item_id : '')); it = { _row: sh.getLastRow() };
  }
  if (f.item_state === 'ปิด' && (!it.item_state || it.item_state !== 'ปิด')) { f.closed_on = thaiNow(); f.closed_by = s.name + ' (' + s.user_id + ')'; }
  // Reopened: the old close date and closer no longer hold (field clean-up step 2).
  if (f.item_state === 'เปิด' && it.item_state === 'ปิด') { f.closed_on = ''; f.closed_by = ''; }
  // Photos on a follow-up item (P, 17 Dec 2026: "งานติดตามควรแนบรูปได้"): ids of photos in the photo library, up to
  // LIB_MAX. The office uploads new ones to the library first, so every photo has one home.
  if ('photo_ids' in f) {
    const ids = String(f.photo_ids || '').split(/[\s,]+/).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
    if (ids.length > LIB_MAX) return { ok: false, error: 'แนบรูปได้ไม่เกิน ' + LIB_MAX + ' รูป' };
    const live = {}; rowsOf('Photos').forEach(p => { if (p.photo_id && !p.removed_at) live[p.photo_id] = 1; });
    const bad = ids.filter(x => !live[x]); if (bad.length) return { ok: false, error: 'ไม่พบรูป ' + bad.join(', ') + ' ในคลังรูป' };
    f.photo_ids = ids.join(', ');
  }
  const changes = writeFields(sh, it._row, f, '', TAB_DEFS.OpenItems.map(d => d[0]));
  logAccess(s, 'edit_item', f.serial || '', f.item_id + ' | ' + changes.join(' | '));
  syncPriority([String(f.room_no || it.room_no || '').trim()]);
  return { ok: true, item_id: f.item_id };
}

// Menu: adds blank OR serial rows (OR001, OR002, …) after the highest one already in Tags.
function addOrangeSerials() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Add orange tag (OR) serials', 'How many new OR serials?', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const n = parseInt(r.getResponseText(), 10); if (!(n > 0 && n <= 200)) return ui.alert('Type a number from 1 to 200.');
  ensureRegistryTabs(); const sh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(sh);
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

// ─────────────────────────────────────────────────────────────────────────────
// ONE-TIME IMPORT from the office registry workbook, v8 layout (ลิสต์คุณโบว์หลังอัพเดตล่าสุด, 12 Dec 2026)
// 1. In this spreadsheet: File → Import → Upload ทะเบียนรถลูกบ้าน_และสิทธิ์จอดรถ_2569-v8.xlsx → "Insert new sheet(s)".
//    Rename the main tab (ฐานข้อมูลทะเบียนรถลูกบ้าน) to Registry. The clean table v8-units-clean.csv also works as the
//    Registry tab: it has the same headers. Do not import the old review tab (รายการรอตรวจสอบ, 5 Dec 2026): v8 column T
//    (เรื่องที่ยังรอนิติฯ ตอบ) replaces it. A tab named Review is ignored and listed in the report.
// 2. Menu Tag Register → "Import registry: preview". Nothing is written except the "Import report" tab.
// 3. Fix what the report asks in the workbook, import again, and repeat until the report is clean enough.
// 4. Menu → "Import registry: apply". Units, Tags, Plates and OpenItems are filled. Delete the Registry tab after.
// Columns are found by the start of their header text, so their order does not matter. The import stops if a v8
// column is missing, so the older list (ลิสต์คุณโบว์, v7) cannot be imported by mistake.
// v8 columns S to Y:  S สถานะตรวจ v8          not stored (column T says the same thing per unit)
//                     T เรื่องที่ยังรอนิติฯ ตอบ    one open OpenItems row per unit, and the unit's juristic_priority
//                     U สิ่งที่แก้ใน v8           not stored (history stays in the workbook's บันทึกการแก้ไข v8 tab)
//                     V เบอร์เจ้าของร่วม          Units.owner_phone, ahead of column K
//                     W ชื่อผู้เช่า, X เบอร์ผู้เช่า   Units.tenant_title, tenant_first_name, tenant_last_name, tenant_phone(_2)
//                     Y สัญญาเช่าสิ้นสุด          Units.lease_end, and expiry_date and lease_end on the unit's CR and MR tags
// Free-text notes are split into fields. A note part the import does not recognise is kept in notes and listed in the report.
// ─────────────────────────────────────────────────────────────────────────────
const REG_HEAD = { address_no: 'บ้านเลขที่', room_no: 'ยูนิตที่', resident_type: 'สถานะผู้อยู่อาศัย', fee: 'สถานะค่าส่วนกลาง',
  serial: 'นัมเบอร์ป้าย', status: 'สถานะสติ๊กเกอร์', name: 'ชื่อ-นามสกุล', phone: 'เบอร์โทรศัพท์', plate1: 'ทะเบียนรถยนต์', plate2: 'ทะเบียนมอเตอร์ไซค์', rent: 'ค่าเช่าจอด',
  rent_start: 'วันเริ่มสัญญาเช่าจอด', notes: 'หมายเหตุ', check: 'ผลตรวจเทียบ', or_serial: 'เลขป้ายส้ม',
  v8_state: 'สถานะตรวจ v8', open_q: 'เรื่องที่ยังรอนิติฯ ตอบ', v8_change: 'สิ่งที่แก้ใน v8', owner_phone: 'เบอร์เจ้าของร่วม',
  tenant_name: 'ชื่อผู้เช่า', tenant_phone: 'เบอร์ผู้เช่า', lease_end: 'สัญญาเช่าสิ้นสุด' };
const REG_STATUS = { 'อัปเดตแล้ว (ปี 69)': 'ใช้งาน', 'รอดำเนินการ / ยังไม่รับ': 'รอรับ', 'หมดอายุ / ระงับสิทธิ์': 'หมดอายุ', 'ยกเลิก / คืนสติ๊กเกอร์แล้ว': 'ยกเลิก' };
// The office calls v8 ลิสต์คุณโบว์หลังอัพเดตล่าสุด. This text goes in Plates.source and in updated_by.
const REG_SOURCE = 'ลิสต์คุณโบว์หลังอัพเดตล่าสุด';
const REG_SOURCES = [REG_SOURCE, 'ทะเบียน v7']; // a rerun never appends the plates twice
// v8 column T is free text. Each part (split on " / ") is matched to a fixed issue. The first match in this list wins
// for the part, and the most urgent of the unit's issues becomes its juristic_priority. Text that matches nothing
// keeps a blank issue and is listed in the report.
const V8_ISSUES = [[/ป้ายแดง/, 'รอป้ายทะเบียนถาวร'], [/ป้ายส้ม|คันที่ 2/, 'ยืนยันรถและป้ายส้ม'], [/วันเริ่มเช่า/, 'หาวันเริ่มเช่า'],
  [/แจ้งเจ้าของเรื่องกติกา/, 'แจ้งเจ้าของเรื่องกติกา'], [/อยู่กับห้องไหน|ใช้ป้ายไหน/, 'ตรวจสอบป้ายซ้ำ'], [/ใครอยู่/, 'ยืนยันผู้ครอบครอง'],
  [/ชื่อ|เบอร์|สิ้นสุดสัญญา/, 'ยืนยันชื่อและเบอร์'], [/ทะเบียน|ใบเซ็นรับ|สมุดออกป้าย/, 'ตรวจทะเบียนกับใบเซ็นรับ']];
const v8Issues = text => String(text || '').split(' / ').map(part => (V8_ISSUES.find(x => x[0].test(part)) || [null, ''])[1]);
// "31 ต.ค. 2570" → "31 ต.ค. 70", the form the app and the office page use.
const shortBE = v => String(v || '').trim().replace(/^(\d{1,2} \S+) 25(\d\d)$/, '$1 $2');
// "3/34 ห้อง 303" for anything the office reads.
const unitLabel = (house, room) => house && room ? house + ' ห้อง ' + room : house || room || '';
function importRegistryPreview() { importRegistry(false); }
function importRegistryApply() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('Import registry', 'Write the registry into Units, Tags, Plates and OpenItems? Run the preview first and check the "Import report" tab.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  importRegistry(true);
}

// Splits a written plate like "1 กข 1234", "1กข1234" or "กข 123" into letters and number.
function splitPlate(raw) {
  const t = String(raw || '').replace(/\s+/g, '').replace(/-/g, '');
  if (!t) return null;
  const m = t.match(/^(\d?[ก-ฮ]{1,3})(\d{1,4})$/);
  return m ? { plate_letters: m[1], plate_number: m[2] } : { raw: String(raw).trim() };
}
// Splits "นางสาว ชื่อ นามสกุล", "น.ส ชื่อ นามสกุล" or a company name into fields.
function splitName(raw) {
  const t = String(raw || '').replace(/\s+/g, ' ').trim(); if (!t) return { incomplete: true };
  if (/^(บริษัท|บจก|ห้างหุ้นส่วน|หจก)/.test(t)) return { company: t };
  const m = t.match(/^(นางสาว|น\.ส\.?|นาย|นาง)\s*(.*)$/);
  const title = m ? (m[1].indexOf('น.ส') === 0 ? 'นางสาว' : m[1]) : '';
  const parts = (m ? m[2] : t).split(' ').filter(Boolean);
  return { title, first: parts[0] || '', last: parts.slice(1).join(' '), incomplete: !title || parts.length < 2 };
}
// Reads a sheet tab whose header row holds `anchor`, mapping columns by the start of their header text.
function readRegTab(name, anchor, heads) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh) return null;
  const all = sh.getDataRange().getDisplayValues();
  const hr = all.findIndex(r => r.some(c => String(c).trim() === anchor)); if (hr < 0) return { error: 'no header row with ' + anchor + ' in ' + name };
  const head = all[hr].map(c => String(c).replace(/\s+/g, ' ').trim()); const ci = {};
  Object.keys(heads).forEach(k => { ci[k] = head.findIndex(h => [].concat(heads[k]).some(x => h.indexOf(x) === 0)); });
  return { rows: all.slice(hr + 1), get: (r, k) => ci[k] < 0 ? '' : String(r[ci[k]] || '').trim(), missing: Object.keys(ci).filter(k => ci[k] < 0) };
}

function planRegistry() {
  const reg = readRegTab('Registry', 'ยูนิตที่', REG_HEAD);
  if (!reg) return { error: 'No tab named "Registry". Import the registry main tab into this spreadsheet and name it Registry.' };
  if (reg.error) return { error: reg.error };
  const need = ['address_no', 'room_no', 'resident_type', 'fee', 'serial', 'status', 'name', 'phone', 'plate1', 'plate2', 'rent', 'rent_start', 'notes', 'check', 'or_serial'];
  const needV8 = ['v8_state', 'open_q', 'owner_phone', 'tenant_name', 'tenant_phone', 'lease_end'];
  const miss = need.filter(k => reg.missing.indexOf(k) >= 0); if (miss.length) return { error: 'Registry columns not found: ' + miss.map(k => REG_HEAD[k]).join(', ') };
  const missV8 = needV8.filter(k => reg.missing.indexOf(k) >= 0);
  if (missV8.length) return { error: 'The Registry tab is not ' + REG_SOURCE + ' (v8). Columns not found: ' + missV8.map(k => REG_HEAD[k]).join(', ') };
  const g = reg.get; const rows = reg.rows.filter(r => /^\d+$/.test(g(r, 'room_no')));

  const P = { units: [], tags: [], plates: [], items: [], problems: [], info: [], v8: { open: 0, changed: 0, lease: {} } };
  if (SpreadsheetApp.getActive().getSheetByName('Review')) P.info.push(['', 'ไม่ได้ใช้แท็บ Review (รายการรอตรวจสอบ 5 ธ.ค. 69) เพราะคอลัมน์ T ของ' + REG_SOURCE + 'ใช้แทนแล้ว ลบแท็บนี้ได้']);
  const pendingOR = [], pendingFirst = [];
  const count = {}; rows.forEach(r => [g(r, 'serial'), g(r, 'or_serial')].forEach(x => { x = x.toUpperCase().replace(/\s+/g, ''); if (x) count[x] = (count[x] || 0) + 1; }));
  const byRoom = {};
  rows.forEach(r => {
    const room = g(r, 'room_no'), house = g(r, 'address_no');
    const pri = [], notesLeft = [], item = (issue, question, state, answer) => P.items.push({ room_no: room, serial: '', issue_type: issue, question, requested_action: '', answer: answer || '', item_state: state || 'เปิด' });
    // v8 column T holds the questions still open with the office. A rule below that finds the same issue for this unit
    // only raises its priority, so the office does not get the same question twice.
    const openQ = g(r, 'open_q'), openIssues = openQ ? v8Issues(openQ) : [];
    const flag = (issue, question) => { pri.push(issue); if (openIssues.indexOf(issue) < 0) item(issue, question); };
    if (openQ) {
      openIssues.filter(Boolean).forEach(x => pri.push(x));
      const top = PRIORITIES.find(x => openIssues.map(issueGroup).indexOf(x) >= 0) || '';
      item(top, openQ);
      P.v8.open++;
      if (openIssues.indexOf('') >= 0) P.info.push([unitLabel(house, room), 'เรื่องที่ยังรอนิติฯ ตอบ (คอลัมน์ T) มีบางส่วนที่ไม่ตรงกับเรื่องในรายการ บันทึกเป็นเรื่องเปิดโดยเว้นช่องเรื่องไว้: "' + openQ + '"']);
    }
    if (g(r, 'v8_change')) P.v8.changed++;
    const tenantUnit = g(r, 'resident_type') === TENANT, arrears = g(r, 'fee') === ARREARS;
    const u = { room_no: room, address_no: house, resident_type: g(r, 'resident_type'), common_fee_status: g(r, 'fee'), developer_owned: 'ไม่' };

    // Name and phones. v7 has one name and one phone per unit, recorded as the owner's.
    const nm = splitName(g(r, 'name'));
    if (nm.company) u.owner_company = nm.company; else { u.owner_title = nm.title || ''; u.owner_first_name = nm.first || ''; u.owner_last_name = nm.last || ''; }
    if (nm.incomplete) flag('ยืนยันชื่อและเบอร์', 'ชื่อเจ้าของในทะเบียนไม่ครบ (คำนำหน้า ชื่อ หรือนามสกุล): "' + g(r, 'name') + '"');
    const isPhone = x => /^0\d{8,9}$/.test(x.replace(/\D/g, '')), digits = x => String(x).replace(/\D/g, '');
    const phoneList = col => g(r, col).split(/[,/]/).map(x => x.trim()).filter(Boolean);
    const phoneParts = phoneList('phone');
    const kPhones = phoneParts.filter(isPhone).map(normPhone), phoneText = phoneParts.filter(x => !isPhone(x));
    const vPhones = phoneList('owner_phone').filter(isPhone).map(normPhone), xPhones = phoneList('tenant_phone').filter(isPhone).map(normPhone);
    // Column V is the owner's number the office confirmed in v8. Column K is the v7 number, which is sometimes the
    // tenant's (then it is also in column X). K is used for the owner only when V is empty.
    const kLeft = kPhones.filter(x => xPhones.map(digits).indexOf(digits(x)) < 0);
    const phones = vPhones.length ? vPhones : kLeft;
    if (vPhones.length) kLeft.filter(x => vPhones.map(digits).indexOf(digits(x)) < 0).forEach(x => P.problems.push([unitLabel(house, room), 'เบอร์ ' + x + ' ในคอลัมน์ K ไม่ตรงกับเบอร์เจ้าของร่วม (คอลัมน์ V) หรือเบอร์ผู้เช่า (คอลัมน์ X) ไม่ได้นำเข้า ถ้ายังใช้อยู่ให้เพิ่มเองที่หน้าทะเบียน']));
    u.owner_phone = phones[0] || ''; u.owner_phone_2 = phones[1] || '';
    if (phones.length > 2) P.problems.push([unitLabel(house, room), 'มีเบอร์เจ้าของมากกว่า 2 เบอร์ เก็บได้ 2 เบอร์แรก']);
    // Tenant (columns W, X, Y)
    const tn = g(r, 'tenant_name') ? splitName(g(r, 'tenant_name')) : null;
    if (tn) { u.tenant_title = tn.title || ''; u.tenant_first_name = tn.first || tn.company || ''; u.tenant_last_name = tn.last || ''; }
    u.tenant_phone = xPhones[0] || ''; u.tenant_phone_2 = xPhones[1] || '';
    if (xPhones.length > 2) P.problems.push([unitLabel(house, room), 'มีเบอร์ผู้เช่ามากกว่า 2 เบอร์ เก็บได้ 2 เบอร์แรก']);
    u.lease_end = shortBE(g(r, 'lease_end'));
    if (u.lease_end) P.v8.lease[room] = u.lease_end;
    if (!tenantUnit && (tn || xPhones.length || u.lease_end)) P.info.push([unitLabel(house, room), 'ห้องเจ้าของร่วมมีข้อมูลผู้เช่าในคอลัมน์ W ถึง Y นำเข้าไว้ที่ข้อมูลผู้เช่าของห้อง']);
    // A tenant with a vehicle needs a name, a phone and a lease end. Column T usually asks for these already.
    if (tenantUnit && (!tn || tn.incomplete || !xPhones.length)) flag('ยืนยันชื่อและเบอร์', 'ห้องให้เช่า: ยังไม่มีชื่อ นามสกุล หรือเบอร์ผู้เช่าครบ (ผู้เช่าที่มีรถต้องมีชื่อ เบอร์ และวันสิ้นสุดสัญญา)');

    // Tag status (a "not collected" remark may sit in the phone or notes column)
    const serial = g(r, 'serial').toUpperCase().replace(/\s+/g, ''), orSerial = g(r, 'or_serial').toUpperCase().replace(/\s+/g, '');
    const rawStatus = g(r, 'status'); let status = REG_STATUS[rawStatus] || (serial ? 'ใช้งาน' : '');
    if (rawStatus && !REG_STATUS[rawStatus]) P.problems.push([house, 'สถานะ "' + rawStatus + '" ไม่รู้จัก ใช้ ใช้งาน']);
    const notCollected = t => /ยังไม่ได้รับ|^รอรับ$/.test(t);
    phoneText.forEach(t => { if (notCollected(t)) status = serial ? 'รอรับ' : status; else notesLeft.push(t); });

    // Notes (column P), split on |
    const plates = [], rentNote = { yes: false }; let firstMoto = false;
    const addPlates = (txt, cls, state, removed) => txt.split(/,/).map(x => x.trim()).filter(x => x && x !== '-').forEach(x => {
      const sp = splitPlate(x) || {}; plates.push({ room_no: room, plate_letters: sp.plate_letters || '', plate_number: sp.plate_number || '', plate_province: '', vehicle_class: cls, plate_state: state, source: REG_SOURCE, removed_on: removed || '' });
      if (sp.raw) P.problems.push([house, 'ทะเบียน "' + x + '" แยกหมวดและเลขไม่ได้ (บันทึกใน Plates โดยว่างไว้)']);
    });
    g(r, 'notes').split('|').map(x => x.trim()).filter(Boolean).forEach(t => {
      let m;
      if (/^ห้องโครงการ/.test(t)) u.developer_owned = 'ใช่';
      else if (/ใช้สิทธิ์คันที่ 2 เช่าจอดมอเตอร์ไซค์/.test(t)) rentNote.yes = true;
      else if (/^ใช้สิทธิ์คันที่ 1 เป็นรถมอเตอร์ไซค์/.test(t)) firstMoto = true;
      else if ((m = t.match(/^ข้อมูลเดิมมีทะเบียนรถยนต์เกินสิทธิ์:\s*(.*)$/))) addPlates(m[1], 'รถยนต์', 'เกินสิทธิ์');
      else if ((m = t.match(/^ข้อมูลเดิมมีทะเบียนมอเตอร์ไซค์เพิ่ม:\s*(.*)$/))) addPlates(m[1], 'จักรยานยนต์', 'เกินสิทธิ์');
      else if ((m = t.match(/^นำ\s*(.+?)\s*ออกจากระบบแล้ว\s*\(([^)]*)\)/))) addPlates(m[1], '', 'ถอดออกแล้ว', m[2]);
      else if (/^คันที่ 2 เช่าจอด:/.test(t)) { if (!g(r, 'plate2')) notesLeft.push(t); }
      else if (/^ค้างค่าส่วนกลาง$/.test(t)) { /* Units.common_fee_status holds this */ }
      else if (/^ค้างค่าส่วนกลาง/.test(t)) item('ตามคืนป้าย', t + ' (มติ 5 ธ.ค. 69: บันทึกป้ายไว้ และระงับสิทธิ์จนกว่าจะชำระ)');
      else if (notCollected(t)) { if (serial) status = 'รอรับ'; else notesLeft.push(t); }
      else notesLeft.push(t);
    });

    // Sign-off check (column Q)
    const check = g(r, 'check'); let temporary = '';
    check.split('|').map(x => x.trim()).filter(Boolean).forEach(t => {
      if (/^ใบเซ็นรับ: ลายมืออ่านได้ว่า/.test(t)) item('ตรวจทะเบียนกับใบเซ็นรับ', t, 'ปิด', 'คงข้อมูลตามทะเบียน');
      else if (/^แก้ไขแล้ว:/.test(t)) item('ตรวจทะเบียนกับใบเซ็นรับ', t, 'ปิด', 'แก้ไขแล้ว');
      else if (/ป้ายแดง/.test(t)) { temporary = 'ใช่'; flag('รอป้ายทะเบียนถาวร', t); }
      // 5 Dec follow-ups: v8 settled them or carried them into column T, so each one is kept as a closed item.
      else if (/^ติดตาม:/.test(t)) item(/ซ้ำ/.test(t) ? 'ตรวจสอบป้ายซ้ำ' : /ยังไม่รับ/.test(t) ? 'แจ้งมารับป้ายใหม่' : /เจ้าของร่วม|ชื่อ/.test(t) ? 'ยืนยันผู้ครอบครอง' : 'ตรวจทะเบียนกับใบเซ็นรับ', t.replace(/^ติดตาม:\s*/, ''), 'ปิด', openQ ? 'เรื่องที่ยังค้างอยู่ย้ายไปที่เรื่องเปิดของห้องนี้ (' + REG_SOURCE + ' คอลัมน์ T)' : 'แก้แล้วใน' + REG_SOURCE);
      else item('ตรวจทะเบียนกับใบเซ็นรับ', t, 'ปิด', 'หมายเหตุจากการตรวจเทียบ');
    });

    // Tags
    const p1 = splitPlate(g(r, 'plate1')), p2 = splitPlate(g(r, 'plate2'));
    const plateFields = sp => sp && !sp.raw ? { plate_letters: sp.plate_letters, plate_number: sp.plate_number, plate: sp.plate_letters + ' ' + sp.plate_number } : { plate_letters: '', plate_number: '', plate: sp && sp.raw && sp.raw !== '-' ? sp.raw : '' };
    if (p1 && p1.raw && p1.raw !== '-') P.problems.push([house, 'ทะเบียนคันที่ 1 "' + p1.raw + '" แยกหมวดและเลขไม่ได้']);
    const okSerial = serial && /^(CO|MO|CR|MR)\d{3}$/.test(serial) && count[serial] === 1;
    if (serial && !/^(CO|MO|CR|MR)\d{3}$/.test(serial)) P.problems.push([house, 'เลขป้าย ' + serial + ' ไม่ตรงรูปแบบ CO/MO/CR/MR + 3 หลัก']);
    if (serial && count[serial] > 1) flag('ตรวจสอบป้ายซ้ำ', serial + ' อยู่ในทะเบียนมากกว่า 1 ห้อง ยังไม่นำเข้าจนกว่าจะแก้');
    if (okSerial) {
      P.tags.push({ serial, fields: Object.assign({ room_no: room, address_no: house, tag_status: status, vehicle_no: '1', plate_temporary: temporary }, plateFields(p1), { notes: notesLeft.join(' | ') }) });
      if (arrears && isHeld(status)) P.info.push([house, 'ค้างชำระค่าส่วนกลาง ถือ ' + serial + ' · บันทึกไว้ และแอปแสดงว่าระงับสิทธิ์']);
    } else if (!serial) {
      if (p1 && !p1.raw && !arrears && !rawStatus) {
        // Column L is the unit's first-vehicle entitlement (P, 6 Dec 2026). With no new tag yet, the import gives
        // it the next blank CO/MO/CR/MR serial, active, so guards find it by plate. The office still hands over the sticker.
        // A unit that rents an orange tag but never had a first tag gets รอรับ: it must collect both before parking (P, 5 Dec 2026).
        pendingFirst.push({ house, room, moto: firstMoto, tenant: tenantUnit, pf: plateFields(p1), temporary, note: notesLeft.join(' | '), wait: !!g(r, 'rent') });
        flag('แจ้งมารับป้ายใหม่', 'ทะเบียนคันที่ 1 ใช้งานแล้ว แต่ยังใช้สติ๊กเกอร์เก่า แจ้งให้มารับป้ายใหม่ตามเลขที่ระบบออกให้');
      } else if (g(r, 'plate1') && g(r, 'plate1') !== '-') {
        addPlates(g(r, 'plate1'), '', 'สติ๊กเกอร์เก่า');
        if (!arrears) flag('แจ้งมารับป้ายใหม่', 'มีทะเบียนรถแต่ไม่มีป้ายใหม่ (น่าจะเป็นสติ๊กเกอร์เก่าจากนิติฯ ชุดแรก) ตรวจว่ายังใช้งานอยู่หรือไม่ และแจ้งให้มารับป้ายใหม่เพื่อจอดต่อ');
        else item('แจ้งมารับป้ายใหม่', 'มีทะเบียนรถแต่ไม่มีป้ายใหม่ และค้างชำระค่าส่วนกลาง ต้องชำระก่อนรับป้าย');
      } else if (rawStatus) flag('แจ้งมารับป้ายใหม่', 'มีสถานะสติ๊กเกอร์ "' + rawStatus + '" แต่ไม่มีเลขป้าย');
    }

    // Second vehicle (orange tag) and the rental note
    const paysRent = !!g(r, 'rent');
    if (paysRent) {
      if (!/^(CO|MO)/.test(serial)) flag('ออกป้ายคันแรก', arrears ? 'มีป้ายส้มแต่ไม่มีป้าย CO หรือ MO และค้างชำระค่าส่วนกลาง ยังออกป้ายคันแรกและเลขป้ายส้มไม่ได้จนกว่าจะชำระ' : 'จ่ายค่าเช่าจอดมอเตอร์ไซค์ แต่ไม่มีป้าย CO หรือ MO สำหรับรถคันแรก ต้องออกป้ายคันแรก');
      // Orange tags in use today carry no QR and no number. The import gives each one the next OR serial,
      // so it can be looked up by plate now and reissued with a QR later (P, 6 Dec 2026).
      // A unit in arrears gets no OR serial until it pays (P, 13 Dec 2026). Its plate is kept and the office gets an item.
      if (!orSerial && arrears) {
        addPlates(g(r, 'plate2'), 'จักรยานยนต์', 'สติ๊กเกอร์เก่า');
        item('แจ้งมารับป้ายใหม่', 'ค้างชำระค่าส่วนกลาง จึงยังไม่ออกเลขป้ายส้ม (OR) ให้ เมื่อชำระแล้วให้ออกเลข OR (เมนู Add orange tag (OR) serials) และแจ้งให้มารับป้ายส้มใหม่');
        P.info.push([house, 'ค้างชำระค่าส่วนกลาง ไม่ออกเลขป้ายส้ม (OR) ให้ บันทึกทะเบียนรถคันที่ 2 ไว้ใน Plates']);
      } else if (!orSerial) pendingOR.push({ house, room, status: /^(CO|MO)/.test(serial) ? 'ใช้งาน' : 'รอรับ', rent: g(r, 'rent').replace(/,/g, ''), start: g(r, 'rent_start'), pf: plateFields(p2) });
      if (g(r, 'rent_start') && !/\d/.test(g(r, 'rent_start'))) flag('หาวันเริ่มเช่า', 'วันเริ่มเช่าจอดเขียนว่า "' + g(r, 'rent_start') + '" ไม่มีวันที่และปี');
    } else if (rentNote.yes) {
      if (tenantUnit) flag('แจ้งเจ้าของเรื่องกติกา', 'ห้องผู้เช่ามีหมายเหตุว่าใช้สิทธิ์คันที่ 2 ซึ่งกติกาไม่อนุญาต แจ้งเจ้าของว่าผู้เช่ามีรถได้ 1 คัน และเจ้าของกับผู้เช่าอยู่ห้องเดียวกันพร้อมกันไม่ได้');
      else flag('ยืนยันรถและป้ายส้ม', 'หมายเหตุว่าเช่าจอดมอเตอร์ไซค์คันที่ 2 แต่ไม่มีทะเบียนหรือค่าเช่า ตรวจว่าเป็นห้องเจ้าของร่วม มีสติ๊กเกอร์เก่าหรือป้ายส้มหรือไม่ และขอทะเบียนรถคันแรกและมอเตอร์ไซค์คันที่ 2');
    }
    if (orSerial) {
      if (!/^OR\d{3}$/.test(orSerial)) P.problems.push([house, 'เลขป้ายส้ม ' + orSerial + ' ไม่ตรงรูปแบบ OR + 3 หลัก']);
      else if (count[orSerial] > 1) flag('ตรวจสอบป้ายซ้ำ', orSerial + ' อยู่ในทะเบียนมากกว่า 1 ห้อง');
      else P.tags.push({ serial: orSerial, fields: Object.assign({ room_no: room, address_no: house, tag_status: status || 'รอรับ', vehicle_no: '2', parking_rent_baht: g(r, 'rent').replace(/,/g, ''), parking_rent_start: g(r, 'rent_start'), plate_temporary: '' }, plateFields(p2), { notes: '' }) });
    }

    // Plates that match the unit's current tag are not "on file without a tag".
    // A listed extra plate that is the same as a plate now on this unit's tag is not kept twice.
    const current = [p1, orSerial || paysRent ? p2 : null].filter(x => x && !x.raw).map(x => x.plate_letters + x.plate_number);
    plates.filter(x => x.plate_state === 'สติ๊กเกอร์เก่า' || current.indexOf(x.plate_letters + x.plate_number) < 0).forEach(x => P.plates.push(x));
    u.juristic_priority = PRIORITIES.find(x => pri.map(issueGroup).indexOf(x) >= 0) || '';
    u.notes = serial ? '' : notesLeft.join(' | ');
    if (notesLeft.length) P.info.push([house, 'หมายเหตุที่แยกเป็นช่องไม่ได้ เก็บไว้ใน notes: "' + notesLeft.join(' | ') + '"']);
    P.units.push(u); byRoom[room] = u;
  });

  // Serials for orange tags that have none: after the highest OR in the registry or in Tags.
  const tagRows = readTab('Tags');
  // First-vehicle plates (column L) that have no new tag: the next blank serial of the right type.
  const pool = {};
  tagRows.filter(t => /^(CO|MO|CR|MR)\d{3}$/.test(t.serial) && !t.room_no && !isHeld(t.tag_status) && !count[t.serial]).map(t => t.serial).sort().forEach(sn => (pool[sn.slice(0, 2)] = pool[sn.slice(0, 2)] || []).push(sn));
  pendingFirst.forEach(o => {
    const ty = (o.moto ? 'M' : 'C') + (o.tenant ? 'R' : 'O');
    const had = tagRows.find(t => t.serial.slice(0, 2) === ty && t.room_no === o.room && String(t.vehicle_no) !== '2' && !count[t.serial]);
    const sn = had ? had.serial : (pool[ty] || []).shift();
    if (!sn) {
      // Keep the plate so guards can still find the unit by it. A rerun after blank serials are added gives it a tag.
      P.plates.push({ room_no: o.room, plate_letters: o.pf.plate_letters || '', plate_number: o.pf.plate_number || '', plate_province: o.pf.plate_province || '', vehicle_class: o.moto ? 'จักรยานยนต์' : 'รถยนต์', plate_state: 'สติ๊กเกอร์เก่า', source: REG_SOURCE, removed_on: '' });
      P.problems.push([o.house, 'ไม่มีเลข ' + ty + ' ว่างในแท็บ Tags สำหรับทะเบียนคันที่ 1 ' + o.pf.plate + ' บันทึกทะเบียนไว้ใน Plates เป็นสติ๊กเกอร์เก่า เพิ่มเลขป้ายว่างในแท็บ Tags แล้วนำเข้าอีกครั้งเพื่อออกป้าย']);
      return;
    }
    P.tags.push({ serial: sn, fields: Object.assign({ room_no: o.room, address_no: o.house, tag_status: o.wait ? 'รอรับ' : 'ใช้งาน', vehicle_no: '1', plate_temporary: o.temporary }, o.pf, { notes: o.note }) });
    P.info.push([o.house, 'ทะเบียนคันที่ 1 ' + o.pf.plate + ' ยังไม่มีป้ายใหม่ ออกเลข ' + sn + (o.wait ? ' (รอรับ: ต้องมารับป้ายคันแรกและป้ายส้มก่อนจอด)' : ' (ใช้งาน)')]);
  });

  // Blank OR rows already in Tags are used first.
  const freeOR = tagRows.filter(t => /^OR\d{3}$/.test(t.serial) && !t.room_no && !isHeld(t.tag_status) && !count[t.serial]).map(t => t.serial).sort();
  let orMax = Object.keys(count).concat(tagRows.map(t => t.serial)).reduce((m, x) => { const k = /^OR(\d{3})$/.exec(x); return k ? Math.max(m, +k[1]) : m; }, 0);
  pendingOR.forEach(o => {
    // A rerun keeps the serial the unit already got.
    const had = tagRows.find(t => /^OR\d{3}$/.test(t.serial) && t.room_no === o.room && !count[t.serial]);
    const sn = had ? had.serial : freeOR.shift() || 'OR' + ('00' + (++orMax)).slice(-3);
    P.tags.push({ serial: sn, fields: Object.assign({ room_no: o.room, address_no: o.house, tag_status: o.status, vehicle_no: '2', parking_rent_baht: o.rent, parking_rent_start: o.start, plate_temporary: '' }, o.pf, { notes: '' }) });
    P.info.push([o.house, 'ป้ายส้มเดิมไม่มี QR และไม่มีเลข ออกเลข ' + sn + ' ให้ (' + o.status + ')']);
  });

  // Tenant tags (CR, MR) expire on the lease end in column Y. Without a lease end they stay open-ended (P, 12 Dec 2026).
  P.tags.forEach(t => { const e = P.v8.lease[t.fields.room_no]; if (e && /^(CR|MR)/.test(t.serial)) Object.assign(t.fields, { expiry_date: e, lease_end: e }); });
  P.tags.filter(t => /^(CR|MR)/.test(t.serial) && isHeld(t.fields.tag_status) && !P.v8.lease[t.fields.room_no]).forEach(t => P.info.push([unitLabel(t.fields.address_no, t.fields.room_no), t.serial + ' เป็นป้ายผู้เช่าแต่ยังไม่มีวันสิ้นสุดสัญญาเช่า (คอลัมน์ Y) ป้ายจึงยังไม่มีวันหมดอายุ']));
  return P;
}

function importRegistry(apply) {
  const ss = SpreadsheetApp.getActive(); const ui = SpreadsheetApp.getUi();
  const P = planRegistry(); if (P.error) return ui.alert(P.error);
  ensureRegistryTabs();
  const unitsSh = ss.getSheetByName('Units'), tagsSh = ss.getSheetByName('Tags'), platesSh = ss.getSheetByName('Plates'), itemsSh = ss.getSheetByName('OpenItems');
  const units = unitMap(); const tags = {}; readTab('Tags').forEach(t => { tags[t.serial] = t; });
  const platesDone = readRows('Plates', 'room_no').some(x => REG_SOURCES.indexOf(x.source) >= 0), itemsDone = readRows('OpenItems', 'item_id').length > 0;
  const report = [];
  const label = {}; P.units.forEach(u => { label[u.address_no] = unitLabel(u.address_no, u.room_no); label[u.room_no] = label[u.address_no]; });
  const lab = x => label[x] || x;
  P.units.forEach(u => Object.keys(u).forEach(k => { const before = units[u.room_no] ? String(units[u.room_no][k] || '') : ''; if (before !== String(u[k] || '')) report.push(['แก้ไข', 'Units', u.room_no, k, before, u[k]]); }));
  P.tags.forEach(t => Object.keys(t.fields).forEach(k => { const before = tags[t.serial] ? String(tags[t.serial][k] || '') : ''; if (before !== String(t.fields[k] || '')) report.push([tags[t.serial] ? 'แก้ไข' : 'เพิ่มใหม่', 'Tags', t.serial, k, before, t.fields[k]]); }));
  Object.keys(tags).forEach(sn => { if (isHeld(tags[sn].tag_status) && !P.tags.some(t => t.serial === sn)) P.problems.push([tags[sn].address_no || tags[sn].room_no || '', sn + ' ใช้งานอยู่ในแท็บ Tags แต่ไม่มีในทะเบียน']); });
  const counts = REG_SOURCE + ' (v8) · Units ' + P.units.length + ' · Tags ' + P.tags.length + ' · Plates ' + (platesDone ? 'skipped (already imported)' : P.plates.length) + ' · OpenItems ' + (itemsDone ? 'skipped (tab not empty)' : P.items.length + ' (' + P.items.filter(i => i.item_state === 'เปิด').length + ' open, ' + P.v8.open + ' from column T)') + ' · column U change notes not stored: ' + P.v8.changed + ' units';
  let rep = ss.getSheetByName('Import report'); if (!rep) rep = ss.insertSheet('Import report'); rep.clear();
  const outRows = [['รายการ', 'แท็บ', 'ห้อง/เลขป้าย', 'ช่อง', 'ค่าเดิม', 'ค่าใหม่ / รายละเอียด'], ['สรุป', '', '', '', '', counts]]
    .concat(P.problems.map(x => ['ต้องแก้', 'Registry', lab(x[0]), '', '', x[1]]), P.info.map(x => ['แจ้งให้ทราบ', 'Registry', lab(x[0]), '', '', x[1]]), report);
  rep.getRange(1, 1, outRows.length, 6).setValues(outRows); rep.getRange(1, 1, 1, 6).setFontWeight('bold'); rep.setFrozenRows(1);
  const summary = (apply ? 'Imported. ' : 'Preview only, nothing written. ') + counts + '. ' + P.problems.length + ' to fix, ' + report.length + ' field changes. See the "Import report" tab.';
  if (!apply) return ui.alert(summary);

  const who = 'import ' + REG_SOURCE, stamp = thaiNow();
  // Units: rewrite the whole block (the tab holds no formulas).
  const ucols = headerMap(unitsSh); const width = unitsSh.getLastColumn();
  const existing = unitsSh.getLastRow() > 2 ? unitsSh.getRange(3, 1, unitsSh.getLastRow() - 2, width).getValues() : [];
  const rowOf = {}; existing.forEach((r, i) => { rowOf[String(r[ucols.room_no - 1]).trim()] = i; });
  P.units.forEach(u => {
    let i = rowOf[u.room_no]; if (i === undefined) { i = existing.length; existing.push(new Array(width).fill('')); rowOf[u.room_no] = i; }
    Object.assign(u, { updated_by: who, updated_at: stamp }); Object.keys(u).forEach(k => { if (ucols[k]) existing[i][ucols[k] - 1] = u[k]; });
  });
  if (existing.length) unitsSh.getRange(3, 1, existing.length, width).setValues(existing);
  // Tags: write only changed cells, so any formulas in other columns stay.
  const tcol = headerMap(tagsSh);
  P.tags.forEach(t => {
    const f = Object.assign({}, t.fields, { updated_by: who, updated_at: stamp });
    if (tags[t.serial]) Object.keys(f).forEach(k => { if (tcol[k] && String(tags[t.serial][k] || '') !== String(f[k] || '')) tagsSh.getRange(tags[t.serial]._row, tcol[k]).setValue(f[k]); });
    else tagsSh.appendRow(newTagRow(tcol, tagsSh.getLastColumn(), t.serial, f));
  });
  // Plates and OpenItems: appended once.
  const append = (sh, def, list) => { if (!list.length) return; const keys = def.map(d => d[0]); sh.getRange(sh.getLastRow() + 1, 1, list.length, keys.length).setValues(list.map(o => keys.map(k => o[k] || ''))); };
  if (!platesDone) append(platesSh, TAB_DEFS.Plates, P.plates.map(x => Object.assign(x, { recorded_by: who, recorded_at: stamp })));
  if (!itemsDone) append(itemsSh, TAB_DEFS.OpenItems, P.items.map((x, i) => Object.assign(x, { item_id: 'OI' + ('000' + (i + 1)).slice(-4), opened_on: stamp, closed_on: x.item_state === 'ปิด' ? stamp : '', closed_by: x.item_state === 'ปิด' ? who : '' })));
  logAccess({ user_id: 'import', name: who, role: 'office' }, 'import_registry', '', counts);
  ui.alert(summary);
}

// ─────────────────────────────────────────────────────────────────────────────
// PLATE CHECKS (11 Dec 2026, test copy first). After a scan, a guard or the office says whether the plate on the car
// matches the plate on file. Both answers go in the PlateChecks tab. A mismatch is also a violation with photos,
// and its row here points to that violation. Port to register/apps-script.gs before the live app gets the feature.
// ─────────────────────────────────────────────────────────────────────────────
const PLATECHECK_DEF = [['check_id', 'เลขที่ / ID'], ['datetime', 'วัน-เวลา / Date-time'], ['serial', 'เลขป้าย / Tag'], ['room_no', 'เลขห้อง / Unit'],
  ['address_no', 'บ้านเลขที่ / House no.'], ['registered_plate', 'ทะเบียนที่ลงไว้ / Plate on file'], ['seen_plate', 'ทะเบียนที่พบ / Plate seen'],
  ['result', 'ผลตรวจ / Result'], ['violation_id', 'เลขที่การกระทำผิด / Violation'], ['photos', 'รูปถ่าย / Photos'], ['checked_by', 'ผู้ตรวจ / Checked by'], ['scan_id', 'การสแกน / Scan'],
  ['read_plate', 'ทะเบียนที่ระบบอ่านได้ / Plate read from photo'], ['read_method', 'ได้ทะเบียนจาก / Plate from'], ['skip_reason', 'เหตุที่ไม่ได้ตรวจ / Not checked because']];
// Results: ตรง, ไม่ตรง (also a violation), ไม่ได้ตรวจ (no car to check, with a reason). read_method: สแกนสด (live camera), อ่านจากรูป, พิมพ์เอง, เลือกจากรายการ.
const PLATE_SKIP_REASONS = ['ไม่มีรถจอดอยู่', 'ถ่ายรูปไม่ได้'], PLATE_READ_METHODS = ['สแกนสด', 'อ่านจากรูป', 'พิมพ์เอง', 'เลือกจากรายการ'];
function plateReadFields(r) {
  r = r || {}; const m = String(r.method || '');
  return { read_plate: String(r.read || '').slice(0, 30), read_method: PLATE_READ_METHODS.indexOf(m) >= 0 ? m : '' };
}
function plateCheckAction(b, s) {
  if (b.result === 'ไม่ได้ตรวจ') {
    if (PLATE_SKIP_REASONS.indexOf(String(b.skip_reason || '')) < 0) return { ok: false, error: 'เลือกเหตุที่ไม่ได้ตรวจ' };
    return addPlateCheck(b.serial, 'ไม่ได้ตรวจ', '', '', '', s, b.scan_id, Object.assign({ skip_reason: b.skip_reason }, savedAt(b) ? { datetime: thaiNow(savedAt(b)) } : {}));
  }
  // A match needs the plate photo, so every saved check can be looked at again.
  const photos = (b.photos_b64 || []).filter(Boolean).slice(0, 1);
  if (!photos.length) return { ok: false, error: 'ต้องมีรูปทะเบียนรถ 1 รูป' };
  // Guards and the office report a plate that does not match as a violation (addViolation). The committee reports no
  // violations, so its mismatch is saved as a check with the photo and the plate seen, for the office to follow up.
  const mismatch = b.result === 'ไม่ตรง';
  if (mismatch && s.role !== 'committee') return { ok: false, error: 'ทะเบียนไม่ตรงต้องแจ้งเป็นความผิด' };
  const serial = String(b.serial || '').trim().toUpperCase(), stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  const urls = photos.map((p, k) => photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(p), 'image/jpeg', 'plate_' + serial + '_' + stamp + '_' + (k + 1) + '.jpg')).getUrl()).join('\n');
  if (mismatch) return addPlateCheck(serial, 'ไม่ตรง', String(b.seen || '').slice(0, 30), '', urls, s, b.scan_id, Object.assign(plateReadFields({ read: b.read, method: b.method }), savedAt(b) ? { datetime: thaiNow(savedAt(b)) } : {}));
  const res = addPlateCheck(serial, 'ตรง', String(b.seen || '').slice(0, 30), '', urls, s, b.scan_id, Object.assign(plateReadFields({ read: b.read, method: b.method }), savedAt(b) ? { datetime: thaiNow(savedAt(b)) } : {}));
  if (res.ok && Array.isArray(b.letters) && b.letters.length) res.learned = saveLetters(b.letters, serial, String(b.seen || ''), s);
  return res;
}

// ── Letter learning (P, 13 Dec 2026) ─────────────────────────────────────────
// Plates squash tall Thai letters (ฎ ฐ ญ ป ฟ ...) and the phone's reader gets them wrong. When a guard confirms that
// the plate on the car is the ป้าย's registered plate, the phone sends the shape of each letter (a 32 x 40 grid of
// dark and light cells, 320 hex characters, one letter only, never the plate or the photo) labelled with the
// registered letter. They are kept in the LetterSamples tab and sent to every guard and office phone with the
// register, so a letter one phone learned is read right on all of them. Only shapes whose letters match the ป้าย's
// registered plate letter for letter are kept, and only the newest LETTER_KEEP of each letter.
const LETTER_KEEP = 12;
const LETTER_DEF = [['datetime', 'วัน-เวลา / Date-time'], ['letter', 'ตัวอักษร / Letter'], ['shape', 'รูปตัวอักษร / Shape'], ['ratio', 'กว้างต่อสูง / Width-height'], ['checked_by', 'ผู้ตรวจ / Checked by'], ['source', 'ที่มา / Source']];
function letterTab() {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName('LetterSamples');
  if (!sh) { sh = ss.insertSheet('LetterSamples'); sh.getRange(1, 1, 1, LETTER_DEF.length).setValues([LETTER_DEF.map(d => d[0])]); sh.getRange(2, 1, 1, LETTER_DEF.length).setValues([LETTER_DEF.map(d => d[1])]); sh.setFrozenRows(2); }
  return ensureCols(sh, LETTER_DEF.map(d => d[0]), LETTER_DEF.map(d => d[1]));
}
function plateLetters(p) {
  const n = String(p || '').replace(/[๐-๙]/g, d => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d)).replace(/[^0-9ก-ฮ]/g, '');
  const m = n.match(/^\d?([ก-ฮ]{1,3})\d{1,4}$/); return m ? m[1] : '';
}
function saveLetters(list, serial, seen, s) {
  const tag = readTab('Tags').find(t => t.serial === serial) || {};
  const reg = plateLetters(tag.plate || [tag.plate_letters, tag.plate_number].filter(Boolean).join(''));
  // The guard confirmed this plate, so the plate seen must be the registered one, and the letters must line up.
  if (!reg || plateLetters(seen) !== reg || list.length !== reg.length) return 0;
  const ok = list.every((x, i) => x && x.ch === reg[i] && letterShapeOk(x));
  if (!ok) return 0;
  storeLetters(list, s, 'ตรวจป้าย');
  logAccess(s, 'letters_learned', serial, list.map(x => x.ch).join(''));
  return list.length;
}
// Shapes are 32 x 40 cells (320 hex characters) from build 24. Older 16 x 20 shapes are no longer sent to phones.
const LETTER_HEX = 320;
function letterShapeOk(x) { return new RegExp('^[0-9a-f]{' + LETTER_HEX + '}$').test(String(x.g)) && +x.ar > 0.05 && +x.ar < 5; }
// Teach letters (P, 13 Dec 2026): the office teaches letters from any plate, also one not in the register. Only the
// letter and its shape come in, at most 3 (a plate has 1 to 3 letters). No photo, no plate, no check record.
// A digit is taken too (build 27): a leading digit cut out as a letter is taught as that digit.
function teachLetters(b, s) {
  const list = Array.isArray(b.letters) ? b.letters.slice(0, 3) : [];
  if (!list.length) return { ok: false, error: 'ไม่มีตัวอักษรให้บันทึก' };
  if (!list.every(x => x && /^[0-9ก-ฮ]$/.test(String(x.ch)) && letterShapeOk(x))) return { ok: false, error: 'ใส่ได้ช่องละ 1 ตัว (ก-ฮ หรือ 0-9)' };
  storeLetters(list, s, 'สอน');
  logAccess(s, 'letters_taught', '', list.map(x => x.ch).join(''));
  return { ok: true, learned: list.length };
}
// Import letters (P, 13 Dec 2026: "bring character recognition training data there as well"). The letters taught on
// the test site live in that phone's copy of the test data. The office saves them there as a file (บันทึกเป็นไฟล์ on
// the teach-letters screen) and loads the file here on the live app. Only letters and shapes, never a photo or a
// plate. Each shape is checked like a taught one, a shape already in the tab is skipped, rows are written in one go,
// and the newest LETTER_KEEP of each letter are kept. Source column: นำเข้า.
function importLetters(b, s) {
  const list = Array.isArray(b.letters) ? b.letters.slice(0, 500) : [];
  if (!list.length) return { ok: false, error: 'ไม่มีตัวอักษรในไฟล์' };
  const good = list.filter(x => x && /^[0-9ก-ฮ]$/.test(String(x.ch)) && letterShapeOk(x));
  const have = {}; letterSamples().forEach(x => { have[x.ch + '|' + x.g] = 1; });
  const fresh = good.filter(x => { const k = x.ch + '|' + x.g; if (have[k]) return false; have[k] = 1; return true; });
  if (fresh.length) {
    const sh = letterTab(), col = headerMap(sh), now = thaiNow(), w = sh.getLastColumn();
    const rows = fresh.map(x => { const row = new Array(w).fill(''); const f = { datetime: now, letter: x.ch, shape: x.g, ratio: Math.round(+x.ar * 100) / 100, checked_by: s.name, source: 'นำเข้า' };
      Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; }); return row; });
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, w).setValues(rows);
    storeLetters([], s, 'นำเข้า'); // trims each letter to the newest LETTER_KEEP
  }
  logAccess(s, 'letters_imported', '', fresh.length + ' new of ' + list.length);
  return { ok: true, added: fresh.length, skipped: list.length - fresh.length, letters: letterSamples() };
}
// Taught letters on the office page (P, 17 Dec 2026: "move the trained alphabet view and edits to the office page").
// letterList gives every shape kept, with when, by whom and how it came in (ตรวจป้าย, สอน or นำเข้า). editLetters
// changes the letter a shape is kept as ({ ch, g, to }) or deletes the shape ({ ch, g, to: '' }, PIN typed again like
// every removal). A shape is named by its letter and its 320-character shape, since one letter never keeps the same
// shape twice. A shape moved to a letter that already has it is deleted instead, and the newest LETTER_KEEP of each
// letter are kept afterwards. Only letters and shapes are in this tab, never a photo or a plate.
function letterList() {
  const sh = SpreadsheetApp.getActive().getSheetByName('LetterSamples');
  if (!sh || sh.getLastRow() < 3) return { ok: true, keep: LETTER_KEEP, letters: [] };
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(), k = vals[0], ix = n => k.indexOf(n);
  const li = ix('letter'), si = ix('shape');
  return { ok: true, keep: LETTER_KEEP, letters: vals.slice(2).filter(r => r[si].length === LETTER_HEX && /^[0-9a-f]+$/.test(r[si]) && r[li])
    .map(r => ({ ch: r[li], g: r[si], ar: +r[ix('ratio')] || 1, at: r[ix('datetime')] || '', by: r[ix('checked_by')] || '', source: r[ix('source')] || '' })) };
}
function editLetters(b, s) {
  const list = Array.isArray(b.changes) ? b.changes.slice(0, 300) : [];
  const okCh = c => /^[0-9ก-ฮ]$/.test(String(c));
  if (!list.length) return { ok: false, error: 'ไม่มีการแก้ไข' };
  if (!list.every(x => x && okCh(x.ch) && new RegExp('^[0-9a-f]{' + LETTER_HEX + '}$').test(String(x.g)) && (!x.to || okCh(x.to)))) return { ok: false, error: 'ใส่ได้ช่องละ 1 ตัว (ก-ฮ หรือ 0-9)' };
  const sh = letterTab(), col = headerMap(sh), vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
  const li = vals[0].indexOf('letter'), si = vals[0].indexOf('shape'), used = {}, drop = [], moved = [], gone = [];
  const have = {}; vals.slice(2).forEach(r => { have[r[li] + '|' + r[si]] = 1; });
  let missing = 0;
  list.forEach(x => {
    const r = vals.findIndex((v, i) => i >= 2 && !used[i] && v[li] === x.ch && v[si] === x.g);
    if (r < 0) { missing++; return; }
    used[r] = 1;
    if (!x.to || have[x.to + '|' + x.g]) { drop.push(r + 1); gone.push(x.ch); return; }
    if (x.to === x.ch) return;
    sh.getRange(r + 1, col.letter).setValue(x.to); have[x.to + '|' + x.g] = 1; delete have[x.ch + '|' + x.g]; moved.push(x.ch + '>' + x.to);
  });
  drop.sort((a, z) => z - a).forEach(r => sh.deleteRow(r)); // highest row first, so earlier deletes do not move later ones
  if (moved.length) storeLetters([], s, ''); // keeps the newest LETTER_KEEP of each letter
  logAccess(s, 'letters_edited', '', 'changed ' + moved.length + (moved.length ? ' ' + moved.join(' ') : '') + ' | deleted ' + gone.length + (gone.length ? ' ' + gone.join('') : '') + (missing ? ' | not found ' + missing : ''));
  return { ok: true, changed: moved.length, deleted: gone.length, missing, ...letterList() };
}
function storeLetters(list, s, source) {
  const sh = letterTab(), col = headerMap(sh), now = thaiNow();
  list.forEach(x => { const row = new Array(sh.getLastColumn()).fill(''); const f = { datetime: now, letter: x.ch, shape: x.g, ratio: Math.round(+x.ar * 100) / 100, checked_by: s.name, source };
    Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; }); sh.appendRow(row); });
  // Keep the newest LETTER_KEEP of each letter.
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(), li = vals[0].indexOf('letter'), seenN = {}, drop = [];
  for (let r = vals.length - 1; r >= 2; r--) { const ch = vals[r][li]; seenN[ch] = (seenN[ch] || 0) + 1; if (seenN[ch] > LETTER_KEEP) drop.push(r + 1); }
  drop.forEach(r => sh.deleteRow(r)); // drop is highest row first, so earlier deletes do not move later ones
}
function letterSamples() {
  const sh = SpreadsheetApp.getActive().getSheetByName('LetterSamples'); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(), k = vals[0];
  const li = k.indexOf('letter'), si = k.indexOf('shape'), ri = k.indexOf('ratio');
  return vals.slice(2).filter(r => r[si].length === LETTER_HEX && /^[0-9a-f]+$/.test(r[si]) && r[li]).map(r => ({ ch: r[li], g: r[si], ar: +r[ri] || 1 }));
}
function plateCheckTab() {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName('PlateChecks');
  if (!sh) { sh = ss.insertSheet('PlateChecks'); sh.getRange(1, 1, 1, PLATECHECK_DEF.length).setValues([PLATECHECK_DEF.map(d => d[0])]); sh.getRange(2, 1, 1, PLATECHECK_DEF.length).setValues([PLATECHECK_DEF.map(d => d[1])]); sh.setFrozenRows(2); }
  return ensureCols(sh, PLATECHECK_DEF.map(d => d[0]), PLATECHECK_DEF.map(d => d[1]));
}
function addPlateCheck(serial, result, seen, violationId, photos, s, scanId, extra) {
  serial = String(serial || '').trim().toUpperCase(); if (!serial) return { ok: false, error: 'serial' };
  const tag = readTab('Tags').find(t => t.serial === serial) || {};
  const sh = plateCheckTab(); const col = headerMap(sh);
  const id = 'PC' + ('0000' + (Math.max(0, sh.getLastRow() - 2) + 1)).slice(-4);
  const plate = tag.plate || [tag.plate_letters, tag.plate_number].filter(Boolean).join(' ');
  const f = { check_id: id, datetime: thaiNow(), serial, room_no: tag.room_no || '', address_no: tag.address_no || '', registered_plate: [plate, tag.plate_province].filter(Boolean).join(' '),
    seen_plate: seen || '', result, violation_id: violationId || '', photos: photos || '', checked_by: s.name, scan_id: scanId || '' };
  Object.assign(f, extra || {});
  const row = new Array(sh.getLastColumn()).fill(''); Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; });
  sh.appendRow(row);
  logAccess(s, 'plate_check', serial, id + ' | ' + result);
  return { ok: true, check_id: id, datetime: f.datetime };
}
function listPlateChecks(s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('PlateChecks'); if (!sh || sh.getLastRow() < 3) return { ok: true, checks: [] };
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0];
  const checks = vals.slice(2).map(r => { const o = {}; keys.forEach((k, j) => { o[k] = String(r[j]).trim(); }); o.photo_count = o.photos ? o.photos.split('\n').filter(Boolean).length : 0; delete o.photos; return o; }).filter(o => !o.removed_at).reverse().slice(0, 500);
  return { ok: true, checks };
}
function getCheckPhoto(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('PlateChecks'); if (!sh) return { ok: false, error: 'no checks' };
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const k = vals[0];
  const r = vals.slice(2).find(x => x[k.indexOf('check_id')] === String(b.check_id)); if (!r) return { ok: false, error: 'not found' };
  const url = String(r[k.indexOf('photos')] || '').split('\n').filter(Boolean)[+b.n || 0]; const m = url && url.match(/[-\w]{25,}/); if (!m) return { ok: false, error: 'no photo' };
  const blob = DriveApp.getFileById(m[0]).getBlob();
  logAccess(s, 'view_photo', r[k.indexOf('serial')], String(b.check_id));
  return { ok: true, data: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}

// ─────────────────────────────────────────────────────────────────────────────
// SCAN LOG (11 Dec 2026, test copy first). Each tag a person opens, or a number that is not in the register,
// is one row in Scans with the result shown on screen at that moment. Plate checks and violations made from that
// screen carry its scan_id, so one scan's report can list everything that happened. Port with PLATE CHECKS.
// ─────────────────────────────────────────────────────────────────────────────
const SCAN_DEF = [['scan_id', 'เลขที่ / ID'], ['datetime', 'วัน-เวลา / Date-time'], ['serial', 'เลขป้าย / Tag'], ['room_no', 'เลขห้อง / Unit'], ['address_no', 'บ้านเลขที่ / House no.'],
  ['registered_plate', 'ทะเบียนที่ลงไว้ / Plate on file'], ['tag_status', 'สถานะในทะเบียน / Tag status'], ['result', 'ผล / Result'], ['result_text', 'ข้อความที่แสดง / Shown'],
  ['source', 'วิธี / Source'], ['scanned_by', 'ผู้สแกน / Scanned by'], ['role', 'บทบาท / Role']];
function simpleTab(name, def) {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, def.length).setValues([def.map(d => d[0])]); sh.getRange(2, 1, 1, def.length).setValues([def.map(d => d[1])]); sh.setFrozenRows(2); }
  return ensureCols(sh, def.map(d => d[0]), def.map(d => d[1]));
}
function rowsOf(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map(r => { const o = {}; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => !o.removed_at);
}
function addScan(b, s) {
  const serial = String(b.serial || '').trim().toUpperCase().slice(0, 40); if (!serial) return { ok: false, error: 'serial' };
  const tag = readTab('Tags').find(t => t.serial === serial) || {};
  const sh = simpleTab('Scans', SCAN_DEF); const col = headerMap(sh);
  const id = 'SC' + ('00000' + (Math.max(0, sh.getLastRow() - 2) + 1)).slice(-5);
  const plate = tag.plate || [tag.plate_letters, tag.plate_number].filter(Boolean).join(' ');
  const result = !tag.serial ? 'ไม่พบ' : (b.ok ? 'ผ่าน' : 'ไม่ผ่าน');
  const f = { scan_id: id, datetime: thaiNow(savedAt(b)), serial, room_no: tag.room_no || '', address_no: tag.address_no || '', registered_plate: [plate, tag.plate_province].filter(Boolean).join(' '),
    tag_status: tag.tag_status || '', result, result_text: String(b.text || '').slice(0, 200), source: b.camera ? 'สแกน QR' : 'พิมพ์เลขป้าย', scanned_by: s.name, role: s.role };
  const row = new Array(sh.getLastColumn()).fill(''); Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; });
  sh.appendRow(row);
  return { ok: true, scan_id: id, datetime: f.datetime };
}
function listScans(s) {
  const checks = rowsOf('PlateChecks'), vios = rowsOf('Violations');
  const scans = rowsOf('Scans').reverse().slice(0, 500).map(x => {
    const c = checks.filter(k => k.scan_id === x.scan_id).pop();
    const v = vios.filter(k => k.scan_id === x.scan_id);
    // The office page's scan table and reports also show the plate check and the offenses (17 Dec 2026). No photos
    // here: the page asks for those one scan at a time (scanReport).
    return { ...x, plate_result: c ? c.result : '', offenses: v.length, seen_plate: c ? c.seen_plate || '' : '', read_plate: c ? c.read_plate || '' : '', read_method: c ? c.read_method || '' : '',
      skip_reason: c ? c.skip_reason || '' : '', violation_ids: v.map(k => k.violation_id).join(', '), violation_types: v.map(k => k.type).join(', '),
      violation_notes: v.map(k => k.notes).filter(Boolean).join(' | '), resolved: v.map(k => k.resolved).join(', '),
      photo_count: v.reduce((n, k) => n + String(k.photos || '').split('\n').filter(Boolean).length, c && c.result === 'ตรง' ? String(c.photos || '').split('\n').filter(Boolean).length : 0) };
  });
  return { ok: true, scans };
}
// Every scan of one ป้าย, one room or one plate, newest first, with the plate check and violations each scan led to
// (P, 19 Dec 2026: "on the unit info, tag info, license plate info page, add option to view history of all scans").
// Not capped at 500 like the scan list. A plate matches the plate on file at the scan, or the plate seen or read in
// its plate check, by letters and number only (no province). Guards get no names, as with lastScans.
const plateKey = v => { const m = String(v || '').match(/(\d?[ก-ฮ]{1,3})\s*(\d{1,4})/); return m ? m[1] + m[2] : ''; };
function scanHistory(b, s) {
  const serial = String(b.serial || '').trim().toUpperCase(), room = String(b.room_no || '').trim(), plate = plateKey(b.plate);
  if (!serial && !room && !plate) return { ok: false, error: 'serial' };
  const byScan = {}, vioBy = {}, guard = s.role === 'guard';
  rowsOf('PlateChecks').forEach(k => { if (k.scan_id) byScan[k.scan_id] = k; });
  rowsOf('Violations').forEach(v => { if (v.scan_id) (vioBy[v.scan_id] = vioBy[v.scan_id] || []).push(v); });
  const hit = x => { const c = byScan[x.scan_id] || {};
    return serial ? x.serial === serial : room ? x.room_no === room : plateKey(x.registered_plate) === plate || plateKey(c.seen_plate) === plate || plateKey(c.read_plate) === plate; };
  const scans = rowsOf('Scans').filter(hit).reverse().map(x => {
    const c = byScan[x.scan_id] || {}, v = vioBy[x.scan_id] || [];
    const o = { scan_id: x.scan_id, datetime: x.datetime, serial: x.serial, room_no: x.room_no, address_no: x.address_no, registered_plate: x.registered_plate, result: x.result,
      result_text: x.result_text, source: x.source, plate_result: c.result || '', seen_plate: c.seen_plate || '', skip_reason: c.skip_reason || '', offenses: v.length,
      violation_types: v.map(k => k.type).filter(Boolean).join(', ') };
    if (!guard) Object.assign(o, { scanned_by: x.scanned_by, role: x.role });
    return o;
  });
  logAccess(s, 'view', serial, 'scan history ' + (serial || (room && 'room ' + room) || 'plate ' + plate) + ' · ' + scans.length);
  return { ok: true, scans };
}
// ── Records that contradict each other (P, 19 Dec 2026: "when the same license plate or tag number appear in records
// that seem unrelated or contradictory ... raise a pop up or message to review"). Worked out on every office load from
// the tabs themselves, nothing is stored but the office's "ตรวจแล้ว" mark (Reviews tab). A mark is for the facts in
// the key, so the same plate turning up somewhere new comes back as a new item. Plates compare by letters and number.
const REVIEW_DEF = [['review_key', 'รายการ / Item'], ['outcome', 'ผลการตรวจ / Outcome'], ['reviewed_by', 'ตรวจโดย / Reviewed by'], ['reviewed_at', 'ตรวจเมื่อ / Reviewed at']];
const REVIEW_OUTCOMES = ['ข้อมูลถูกต้องแล้ว ไม่ต้องแก้', 'แก้ข้อมูลแล้ว', 'ส่งต่อให้ตรวจสอบเพิ่ม'];
const PRIMARY = /^(CO|MO|CR|MR)/;
const seenPlateOf = notes => { const m = String(notes || '').match(/ทะเบียนที่พบ ([^·(]+)/); return m ? plateKey(m[1]) : ''; };
const tagPlateKey = t => plateKey([t.plate_letters, t.plate_number].filter(Boolean).join(' ') || t.plate);
function thaiMs(v) {
  const m = String(v || '').trim().match(/^(\d{1,2}) (\S+) (\d{2,4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?/); if (!m) return 0;
  const mo = TH_MONTHS.indexOf(m[2]); if (mo < 0) return 0;
  const y = +m[3] < 100 ? 2500 + +m[3] - 543 : +m[3] - 543;
  return new Date(y, mo, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
}
function reviewItems() {
  const tags = readTab('Tags'), units = unitMap(), out = [], done = {};
  rowsOf('Reviews').forEach(r => { if (r.review_key) done[r.review_key] = r; });
  const add = (kind, ids, text, room, serial) => { const key = kind + '|' + ids.filter(Boolean).sort().join('|'); if (!done[key] && !out.some(x => x.key === key)) out.push({ key, kind, text, room: room || '', serial: serial || '' }); };
  const room = r => r ? 'ห้อง ' + r : 'ไม่มีห้อง';
  const held = tags.filter(t => isHeld(t.tag_status)), byPlate = {};
  held.forEach(t => { const k = tagPlateKey(t); if (k.length >= 3) (byPlate[k] = byPlate[k] || []).push(t); });
  // 1. The same plate on more than one ป้าย in use.
  Object.keys(byPlate).forEach(k => { const ts = byPlate[k]; if (ts.length > 1) add('plate_two_tags', ts.map(t => t.serial).concat(k),
    'ทะเบียน ' + (ts[0].plate || k) + ' อยู่บนป้ายที่ใช้งาน ' + ts.length + ' ใบ: ' + ts.map(t => t.serial + ' (' + room(t.room_no) + ')').join(', '), ts[0].room_no, ts[0].serial); });
  // 2. More than one main vehicle (CO, MO, CR, MR) in use for one room (one registered vehicle per unit).
  const byRoom = {}; held.forEach(t => { if (t.room_no && PRIMARY.test(t.serial)) (byRoom[t.room_no] = byRoom[t.room_no] || []).push(t); });
  Object.keys(byRoom).forEach(r => { const ts = byRoom[r]; if (ts.length > 1) add('unit_two_primary', ts.map(t => t.serial).concat('room' + r),
    'ห้องนี้มีป้ายรถคันหลักใช้งาน ' + ts.length + ' ใบ: ' + ts.map(t => t.serial + ' ' + (t.plate || '')).join(', ') + ' (ห้องละ 1 คัน)', r, ts[0].serial); });
  // 3. An orange ป้าย in use while the room has no CO or MO in use (OR is the owner's second vehicle).
  held.filter(t => /^OR/.test(t.serial) && t.room_no && !held.some(x => x.room_no === t.room_no && /^(CO|MO)/.test(x.serial)))
    .forEach(t => add('or_without_primary', [t.serial, 'room' + t.room_no], 'ป้ายส้ม ' + t.serial + ' ใช้งานอยู่ แต่ห้องนี้ไม่มีป้าย CO หรือ MO ที่ใช้งาน', t.room_no, t.serial));
  // 4. A ป้าย in use or waiting with no room.
  held.filter(t => !t.room_no).forEach(t => add('tag_no_room', [t.serial], 'ป้าย ' + t.serial + ' สถานะ' + t.tag_status + ' แต่ไม่ได้อยู่กับห้องใด', '', t.serial));
  // 5. A tenant ป้าย (CR, MR) in use in a room whose resident is the co-owner.
  held.filter(t => /^(CR|MR)/.test(t.serial) && units[t.room_no] && units[t.room_no].resident_type === OWNER)
    .forEach(t => add('owner_room_tenant_tag', [t.serial, 'room' + t.room_no], 'ห้องนี้เป็นเจ้าของร่วม แต่ป้ายผู้เช่า ' + t.serial + ' ยังใช้งานอยู่', t.room_no, t.serial));
  // 6. A ป้าย that is cancelled, lost or not issued, scanned after its status last changed (someone still uses it).
  const last = lastScans(false);
  tags.filter(t => !isHeld(t.tag_status) && last[t.serial]).forEach(t => {
    const sc = thaiMs(last[t.serial].datetime), ch = thaiMs(t.updated_at);
    if (sc && (!ch || sc > ch)) add('dead_tag_scanned', [t.serial, last[t.serial].scan_id], 'ป้าย ' + t.serial + ' สถานะ' + (t.tag_status || 'ยังไม่ออก') + ' แต่ถูกสแกนเมื่อ ' + last[t.serial].datetime + (ch ? ' หลังเปลี่ยนสถานะ (' + t.updated_at + ')' : ''), t.room_no, t.serial);
  });
  // 7. A plate kept in the plate history of more than one room.
  const histBy = {}; readRows('Plates', 'room_no').forEach(p => { const k = plateKey([p.plate_letters, p.plate_number].join(' ')); if (k.length >= 3) (histBy[k] = histBy[k] || new Set()).add(p.room_no); });
  Object.keys(histBy).forEach(k => { const rs = [...histBy[k]]; if (rs.length > 1) add('plate_many_rooms', rs.map(r => 'room' + r).concat(k), 'ทะเบียน ' + k + ' อยู่ในประวัติทะเบียนของ ' + rs.length + ' ห้อง: ' + rs.map(room).join(', '), rs[0], ''); });
  // 8. A plate seen with no ป้าย (or not matching), that is now registered on a ป้าย in use.
  // 9. A violation recorded on one ป้าย whose plate seen belongs to a ป้าย in use of another room.
  rowsOf('Violations').forEach(v => {
    if (!v.violation_id) return; const k = seenPlateOf(v.notes); if (k.length < 3 || !byPlate[k]) return;
    const owners = byPlate[k].filter(t => t.serial !== v.serial); if (!owners.length) return;
    const own = tags.find(t => t.serial === v.serial);
    if (!v.serial) add('seen_now_registered', [v.violation_id, owners[0].serial], 'แจ้ง ' + v.violation_id + ' (' + (v.datetime || '') + ') พบรถทะเบียน ' + k + ' ไม่มีป้าย ตอนนี้ทะเบียนนี้ลงไว้กับป้าย ' + owners[0].serial + ' (' + room(owners[0].room_no) + ')', owners[0].room_no, owners[0].serial);
    else if (!own || own.room_no !== owners[0].room_no) add('vio_plate_other_tag', [v.violation_id, owners[0].serial], 'แจ้ง ' + v.violation_id + ' บันทึกกับป้าย ' + v.serial + (own ? ' (' + room(own.room_no) + ')' : '') + ' แต่ทะเบียนที่พบ ' + k + ' เป็นของป้าย ' + owners[0].serial + ' (' + room(owners[0].room_no) + ')', own ? own.room_no : owners[0].room_no, v.serial);
  });
  // 10. A plate check that did not match, where the plate on the car is registered on another ป้าย in use (ป้าย swapped).
  rowsOf('PlateChecks').filter(c => c.result === 'ไม่ตรง').forEach(c => {
    const k = plateKey(c.seen_plate); if (k.length < 3 || !byPlate[k]) return;
    const owner = byPlate[k].find(t => t.serial !== c.serial); if (!owner) return;
    add('check_plate_other_tag', [c.check_id, owner.serial], 'ตรวจป้าย ' + c.serial + ' (' + room(c.room_no) + ') เมื่อ ' + c.datetime + ' รถทะเบียน ' + k + ' ซึ่งลงไว้กับป้าย ' + owner.serial + ' (' + room(owner.room_no) + ')', c.room_no, c.serial);
  });
  return out;
}
function markReview(b, s) {
  const key = String(b.review_key || '').trim(), outcome = String(b.outcome || '').trim(); // not b.key, which is the script key
  if (!key || key.length > 300) return { ok: false, error: 'key' };
  if (REVIEW_OUTCOMES.indexOf(outcome) < 0) return { ok: false, error: 'เลือกผลการตรวจจากรายการ' };
  if (!reviewItems().some(x => x.key === key)) return { ok: false, error: 'ไม่พบรายการนี้ อาจแก้ไปแล้ว' };
  const sh = simpleTab('Reviews', REVIEW_DEF), col = headerMap(sh), r = sh.getLastRow() + 1;
  const row = new Array(sh.getLastColumn()).fill(''); [['review_key', key], ['outcome', outcome], ['reviewed_by', s.name + ' (' + s.user_id + ')'], ['reviewed_at', thaiNow()]].forEach(([k, v]) => { if (col[k]) row[col[k] - 1] = v; });
  if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), 1);
  sh.getRange(r, 1, 1, row.length).setValues([row]);
  logAccess(s, 'review', '', key + ' | ' + outcome);
  return { ok: true };
}
// ── ค่าปรับนิติ (test v22, 19 Dec 2026). P: "figure out where to add ค่าปรับนิติ for mistakes juristics made that cost
// money, such as issuing tags with wrong plate number or wrong type of tag, etc." then "Build it on test": a page under
// การชำระเงิน, one row per mistake, committee records and edits, office view-only. Set values plus a note only for อื่น ๆ.
const FINE_DEF = [['fine_id', 'เลขที่ / ID'], ['date', 'วันที่ / Date'], ['room_no', 'ห้อง / Room'], ['serial', 'เลขป้าย / Serial'], ['fine_type', 'ประเภทความผิดพลาด / Mistake type'], ['amount_baht', 'จำนวนเงิน (บาท) / Amount (THB)'], ['fine_status', 'สถานะ / Status'], ['note', 'รายละเอียด / Note'], ['hint_key', 'มาจากรายการที่ระบบพบ / From hint'], ['recorded_by', 'บันทึกโดย / Recorded by'], ['recorded_at', 'บันทึกเมื่อ / Recorded at'], ['updated_by', 'แก้ไขโดย / Updated by'], ['updated_at', 'แก้ไขเมื่อ / Updated at']];
const FINE_TYPES = ['ออกป้ายผิดทะเบียน', 'ออกป้ายผิดประเภท', 'ออกป้ายซ้ำหรือผิดห้อง', 'ข้อมูลผิดทำให้ต้องออกป้ายใหม่', 'อื่น ๆ'];
const FINE_STATUSES = ['บันทึกแล้ว', 'แจ้งนิติแล้ว', 'เรียกเก็บแล้ว', 'ยกเลิก (บันทึกผิด)'];
const FINE_HINT_DONE = 'ไม่ใช่ความผิดของนิติ';
function fineRows() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Fines'); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o.fine_id);
}
function saveFine(b, s) {
  const f = b.fields || {}, val = k => String(f[k] == null ? '' : f[k]).trim();
  const type = val('fine_type'), st = val('fine_status') || FINE_STATUSES[0], note = val('note'), amt = val('amount_baht').replace(/,/g, '');
  if (FINE_TYPES.indexOf(type) < 0) return { ok: false, error: 'เลือกประเภทความผิดพลาดจากรายการ' };
  if (FINE_STATUSES.indexOf(st) < 0) return { ok: false, error: 'เลือกสถานะจากรายการ' };
  if (!/^\d+(\.\d{1,2})?$/.test(amt) || +amt > 1000000) return { ok: false, error: 'ใส่จำนวนเงินเป็นตัวเลข (บาท)' };
  if (type === 'อื่น ๆ' && !note) return { ok: false, error: 'ประเภท อื่น ๆ ต้องมีรายละเอียด' };
  if (note.length > 200) return { ok: false, error: 'รายละเอียดยาวเกิน 200 ตัวอักษร' };
  const date = val('date') || thaiDay();
  if (!thaiMs(date)) return { ok: false, error: 'วันที่อ่านไม่ได้ ใช้แบบ 19 ธ.ค. 69' };
  const room = val('room_no'), serial = val('serial').toUpperCase();
  if (room && !unitMap()[room]) return { ok: false, error: 'ไม่พบห้อง ' + room };
  if (serial && !readTab('Tags').some(t => t.serial === serial)) return { ok: false, error: 'ไม่พบป้าย ' + serial };
  if (!room && !serial) return { ok: false, error: 'ระบุห้องหรือเลขป้าย' };
  const hint = val('hint_key');
  const sh = simpleTab('Fines', FINE_DEF), col = headerMap(sh), rows = fineRows();
  const fields = { date, room_no: room, serial, fine_type: type, amount_baht: amt, fine_status: st, note: type === 'อื่น ๆ' || note ? note : '' };
  const id = String(b.fine_id || '').trim();
  if (id) {
    const r = rows.find(x => x.fine_id === id); if (!r) return { ok: false, error: 'ไม่พบรายการ ' + id };
    const changes = [];
    Object.keys(fields).forEach(k => { if (col[k] && String(r[k] || '') !== String(fields[k])) { changes.push(k + ': "' + (r[k] || '') + '" → "' + fields[k] + '"'); sh.getRange(r._row, col[k]).setValue(fields[k]); } });
    if (!changes.length) return { ok: true, fine_id: id, unchanged: true };
    if (col.updated_by) sh.getRange(r._row, col.updated_by).setValue(s.name + ' (' + s.user_id + ')');
    if (col.updated_at) sh.getRange(r._row, col.updated_at).setValue(thaiNow());
    logAccess(s, 'edit_fine', serial, id + ' | ' + changes.join(' | '));
    return { ok: true, fine_id: id };
  }
  if (hint && rows.some(x => x.hint_key === hint)) return { ok: false, error: 'รายการนี้บันทึกเป็นค่าปรับไปแล้ว' };
  const n = rows.reduce((m, x) => Math.max(m, +(String(x.fine_id).match(/\d+/) || [0])[0]), 0) + 1;
  const newId = 'JF' + String(n).padStart(4, '0'), r = sh.getLastRow() + 1;
  const all = Object.assign({ fine_id: newId, hint_key: hint, recorded_by: s.name + ' (' + s.user_id + ')', recorded_at: thaiNow() }, fields);
  const row = new Array(sh.getLastColumn()).fill(''); Object.keys(all).forEach(k => { if (col[k]) row[col[k] - 1] = all[k]; });
  if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), 1);
  sh.getRange(r, 1, 1, row.length).setValues([row]);
  logAccess(s, 'add_fine', serial, newId + ' | ' + [room, type, amt + ' บาท'].filter(Boolean).join(' | '));
  return { ok: true, fine_id: newId };
}
function dismissFineHint(b, s) {
  const key = String(b.hint_key || '').trim();
  if (!key || !fineHints().some(h => h.key === key)) return { ok: false, error: 'ไม่พบรายการนี้ อาจบันทึกไปแล้ว' };
  const sh = simpleTab('Reviews', REVIEW_DEF), col = headerMap(sh), r = sh.getLastRow() + 1;
  const row = new Array(sh.getLastColumn()).fill(''); [['review_key', 'fine|' + key], ['outcome', FINE_HINT_DONE], ['reviewed_by', s.name + ' (' + s.user_id + ')'], ['reviewed_at', thaiNow()]].forEach(([k, v]) => { if (col[k]) row[col[k] - 1] = v; });
  if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), 1);
  sh.getRange(r, 1, 1, row.length).setValues([row]);
  logAccess(s, 'review', '', 'fine|' + key + ' | ' + FINE_HINT_DONE);
  return { ok: true };
}
// Changes in the edit log that may be the office's mistakes, for the committee to look at: a plate fixed by a letter or
// two after the ป้าย was given out, a ป้าย moved from one room to another, and a ป้าย cancelled then another given to the
// same room within 30 days. Hints already recorded as a fine or marked not a mistake are left out.
function editDist(a, b) {
  const d = []; for (let i = 0; i <= a.length; i++) { d[i] = [i]; for (let j = 1; j <= b.length; j++) d[i][j] = i ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : j; }
  return d[a.length][b.length];
}
function safeFineHints() { try { return fineHints(); } catch (e) { return []; } }
function fineHints() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Access'); if (!sh || sh.getLastRow() < 3) return [];
  const last = sh.getLastRow(), first = Math.max(3, last - LOG_READ + 1);
  const vals = sh.getRange(first, 1, last - first + 1, 7).getDisplayValues();
  const tags = readTab('Tags'), tagOf = {}; tags.forEach(t => { tagOf[t.serial] = t; });
  const done = {}; rowsOf('Reviews').forEach(r => { if (/^fine\|/.test(r.review_key)) done[r.review_key.slice(5)] = 1; });
  fineRows().forEach(r => { if (r.hint_key) done[r.hint_key] = 1; });
  const out = [], cancels = [], DAY = 86400000, typeOf = x => String(x || '').slice(0, 2).toUpperCase();
  const add = (kind, at, serial, room, text, type) => { const key = kind + '|' + serial + '|' + at; if (!done[key]) out.push({ key, kind, at, serial, room, text, fine_type: type }); };
  vals.forEach(r => {
    if (String(r[4]).trim() !== 'edit') return;
    const at = String(r[0]), ms = thaiMs(at), serial = String(r[5]).trim(), ch = {};
    String(r[6]).split(' | ').forEach(x => { const m = x.match(/^(\w+): "(.*)" → "(.*)"$/); if (m) ch[m[1]] = [m[2].trim(), m[3].trim()]; });
    const t = tagOf[serial] || {};
    const room = ch.room_no ? ch.room_no[1] || ch.room_no[0] : t.room_no || '';
    const lt = ch.plate_letters || [t.plate_letters || '', t.plate_letters || ''], nm = ch.plate_number || [t.plate_number || '', t.plate_number || ''];
    if ((ch.plate_letters || ch.plate_number) && lt[0] && nm[0] && lt[1] && nm[1]) {
      const a = lt[0] + nm[0], c = lt[1] + nm[1], dist = editDist(a, c);
      if (dist > 0 && dist <= 2) add('plate_fix', at, serial, room, 'ป้าย ' + serial + ' แก้ทะเบียน ' + lt[0] + ' ' + nm[0] + ' เป็น ' + lt[1] + ' ' + nm[1] + ' (ต่างกัน ' + dist + ' ตัว) อาจออกป้ายผิดทะเบียน', 'ออกป้ายผิดทะเบียน');
    }
    if (ch.room_no && ch.room_no[0] && ch.room_no[1] && ch.room_no[0] !== ch.room_no[1])
      add('moved_room', at, serial, ch.room_no[1], 'ป้าย ' + serial + ' ย้ายจากห้อง ' + ch.room_no[0] + ' ไปห้อง ' + ch.room_no[1], 'ออกป้ายซ้ำหรือผิดห้อง');
    if (ch.tag_status && ch.tag_status[1] === 'ยกเลิก' && room) cancels.push({ ms, serial, room });
    const issued = (ch.tag_status && ['รอรับ', 'ใช้งาน'].indexOf(ch.tag_status[1]) >= 0 && ['', 'ยังไม่ออก'].indexOf(ch.tag_status[0]) >= 0) || (ch.room_no && !ch.room_no[0] && ch.room_no[1]);
    if (issued && room && ms) {
      const c = cancels.filter(x => x.room === room && x.serial !== serial && ms - x.ms >= 0 && ms - x.ms <= 30 * DAY).pop();
      if (c) { const days = Math.round((ms - c.ms) / DAY), other = typeOf(c.serial) !== typeOf(serial);
        add('reissue', at, serial, room, 'ห้อง ' + room + ' ยกเลิกป้าย ' + c.serial + ' แล้วออกป้าย ' + serial + ' แทน ภายใน ' + days + ' วัน' + (other ? ' (เปลี่ยนประเภทป้าย)' : ''), other ? 'ออกป้ายผิดประเภท' : 'ข้อมูลผิดทำให้ต้องออกป้ายใหม่'); }
    }
  });
  return out.reverse();
}
function photoData(url) {
  const m = String(url || '').match(/[-\w]{25,}/); if (!m) return '';
  try { const blob = DriveApp.getFileById(m[0]).getBlob(); return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()); } catch (e) { return ''; }
}
// The photos of one violation, for the office page's violation report (17 Dec 2026). Up to 4, like scanReport.
function vioReport(b, s) {
  const v = rowsOf('Violations').find(x => x.violation_id === String(b.violation_id)); if (!v) return { ok: false, error: 'not found' };
  const photos = String(v.photos || '').split('\n').filter(Boolean).slice(0, 4).map(photoData).filter(Boolean);
  logAccess(s, 'view_report', v.serial || '', v.violation_id);
  return { ok: true, violation_id: v.violation_id, photos };
}
function scanReport(b, s) {
  const scan = rowsOf('Scans').find(x => x.scan_id === String(b.scan_id)); if (!scan) return { ok: false, error: 'not found' };
  const check = rowsOf('PlateChecks').filter(k => k.scan_id === scan.scan_id).pop() || null;
  const vios = rowsOf('Violations').filter(v => v.scan_id === scan.scan_id);
  const urls = []; vios.forEach(v => String(v.photos || '').split('\n').filter(Boolean).forEach(u => urls.push(u)));
  // A matched plate check has its own plate photo. Show it first (a ไม่ตรง check shares the violation's photos).
  if (check && check.result === 'ตรง') String(check.photos || '').split('\n').filter(Boolean).reverse().forEach(u => urls.unshift(u));
  const photos = urls.slice(0, 4).map(photoData).filter(Boolean);
  if (check) delete check.photos;
  logAccess(s, 'view_report', scan.serial, scan.scan_id);
  return { ok: true, scan, check, violations: vios.map(v => ({ violation_id: v.violation_id, type: v.type, notes: v.notes, resolved: v.resolved, datetime: v.datetime, edited_at: v.edited_at || v.updated_at || '', edited_by: v.edited_by || v.updated_by || '', photo_count: String(v.photos || '').split('\n').filter(Boolean).length })), photos, photo_total: urls.length };
}

function replaceVioPhotos(b, s) {
  const photos = (b.photos_b64 || []).filter(Boolean);
  if (photos.length < MIN_VIOLATION_PHOTOS) return { ok: false, error: 'ต้องมีรูปถ่ายอย่างน้อย ' + MIN_VIOLATION_PHOTOS + ' รูป' };
  if (photos.length > MAX_VIOLATION_PHOTOS) return { ok: false, error: 'แนบรูปได้ไม่เกิน ' + MAX_VIOLATION_PHOTOS + ' รูป' };
  const sh = SpreadsheetApp.getActive().getSheetByName('Violations'); const col = headerMap(sh);
  const ids = sh.getRange(3, col.violation_id, Math.max(1, sh.getLastRow() - 2), 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(b.violation_id)); if (i < 0) return { ok: false, error: 'not found' };
  const stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  const urls = photos.map((p, k) => photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(p), 'image/jpeg', b.violation_id + '_' + stamp + '_r' + (k + 1) + '.jpg')).getUrl()).join('\n');
  sh.getRange(i + 3, col.photos).setValue(urls);
  const pc = SpreadsheetApp.getActive().getSheetByName('PlateChecks');
  if (pc && pc.getLastRow() > 2) { const pcol = headerMap(pc); const v = pc.getRange(3, pcol.violation_id, pc.getLastRow() - 2, 1).getValues(); v.forEach((r, j) => { if (String(r[0]) === String(b.violation_id)) pc.getRange(j + 3, pcol.photos).setValue(urls); }); }
  logAccess(s, 'replace_photos', '', b.violation_id + ' | ' + photos.length + ' photos');
  return { ok: true, count: photos.length };
}

// Line list for the Excel export: one row per scan with its plate check and violations, and up to 4 photos per scan.
// b.today limits it to scans made today (Bangkok time). Photos come as data so the phone can embed them.
function scanExport(b, s) {
  const checks = rowsOf('PlateChecks'), vios = rowsOf('Violations');
  const today = thaiNow().split(' ').slice(0, 3).join(' ');
  let scans = rowsOf('Scans'); if (b.today) scans = scans.filter(x => x.datetime.split(' ').slice(0, 3).join(' ') === today);
  scans = scans.slice(-300);
  const rows = scans.map(x => {
    const c = checks.filter(k => k.scan_id === x.scan_id).pop() || {};
    const v = vios.filter(k => k.scan_id === x.scan_id);
    const urls = []; v.forEach(k => String(k.photos || '').split('\n').filter(Boolean).forEach(u => urls.push(u)));
    if (c.result === 'ตรง') String(c.photos || '').split('\n').filter(Boolean).reverse().forEach(u => urls.unshift(u));
    return { ...x, plate_result: c.result || '', seen_plate: c.seen_plate || '', read_plate: c.read_plate || '', read_method: c.read_method || '', skip_reason: c.skip_reason || '', violation_ids: v.map(k => k.violation_id).join(', '),
      violation_types: v.map(k => k.type).join(', '), violation_notes: v.map(k => k.notes).filter(Boolean).join(' | '),
      resolved: v.map(k => k.resolved).join(', '), photo_urls: urls, photos: b.photos === false ? [] : urls.slice(0, 4).map(photoData) };
  });
  logAccess(s, 'export_scans', '', rows.length + ' scans');
  return { ok: true, rows, today };
}

// ─────────────────────────────────────────────────────────────────────────────
// Remove records (11 Dec 2026, test copy). Marks rows removed instead of deleting them, so the sheet keeps the
// history and the office can undo it by clearing removed_at. Port to register/apps-script.gs with the rest.
// removeScan: the scan, its plate checks and its violations. removeCheck: the plate check and the violation it raised.
// ─────────────────────────────────────────────────────────────────────────────
const REMOVE_REASONS = ['ทดสอบระบบ', 'บันทึกซ้ำ', 'บันทึกผิด'];
// PIN to confirm a removal (P, 14 Dec 2026: "a guardrail for deleting data ... requirement of PIN for confirmation").
// Every removal (removeScan, removeCheck, removeDeskRecord) and a backup restore needs the person's own PIN typed again
// in the confirm box, sent as confirm_pin. The office page keeps the sign-in PIN for its other saves, and that one does
// not count here. A wrong PIN is logged as pin_wrong. After CONFIRM_PIN_TRIES wrong PINs in a row the person is signed
// out (error pin_signout, so the page does not sign straight back in) and has to sign in again, which has its own
// pause for wrong PINs.
const CONFIRM_PIN_TRIES = 3;
function confirmPin(b, s, what) {
  const typed = String(b.confirm_pin || '').trim();
  if (!typed) return { ok: false, error: 'confirm_pin', left: CONFIRM_PIN_TRIES };
  const u = users().find(x => x.user_id === s.user_id && x.active);
  const c = CacheService.getScriptCache(), k = 'cpin:' + s.user_id;
  if (u && /^\d{4}$/.test(typed) && u.pin_hash === hashPin(typed)) { c.remove(k); return null; }
  const n = (+c.get(k) || 0) + 1;
  logAccess(s, 'pin_wrong', b.serial || '', what + ' | wrong PIN ' + n + '/' + CONFIRM_PIN_TRIES);
  if (n >= CONFIRM_PIN_TRIES) {
    c.remove(k); if (b.token) c.remove('s:' + b.token);
    logAccess(s, 'session_revoked', '', 'wrong PIN ' + n + ' times when confirming ' + what);
    return { ok: false, error: 'pin_signout' };
  }
  c.put(k, String(n), LOCK_MINUTES * 60);
  return { ok: false, error: 'confirm_pin', left: CONFIRM_PIN_TRIES - n };
}
const REMOVE_COLS = [['removed_at', 'ลบเมื่อ / Removed at'], ['removed_by', 'ลบโดย / Removed by'], ['remove_reason', 'เหตุผลที่ลบ / Reason']];
function markRemoved(name, match, s, reason) {
  const sh0 = SpreadsheetApp.getActive().getSheetByName(name); if (!sh0 || sh0.getLastRow() < 3) return [];
  const sh = ensureCols(sh0, REMOVE_COLS.map(d => d[0]), REMOVE_COLS.map(d => d[1])); const col = headerMap(sh);
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  const done = [], now = thaiNow(), by = s.name + ' (' + s.user_id + ')';
  vals.slice(2).forEach((r, i) => {
    const o = {}; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); });
    if (o.removed_at || !match(o)) return;
    sh.getRange(i + 3, col.removed_at).setValue(now); sh.getRange(i + 3, col.removed_by).setValue(by); sh.getRange(i + 3, col.remove_reason).setValue(reason);
    done.push(o);
  });
  return done;
}
function removeRecords(b, s) {
  const reason = String(b.reason || '').trim();
  if (REMOVE_REASONS.indexOf(reason) < 0) return { ok: false, error: 'reason' };
  let scans = [], checks = [], vios = [];
  if (b.action === 'removeScan') {
    const id = String(b.scan_id || '').trim(); if (!id) return { ok: false, error: 'scan_id' };
    scans = markRemoved('Scans', o => o.scan_id === id, s, reason);
    if (!scans.length) return { ok: false, error: 'not found' };
    checks = markRemoved('PlateChecks', o => o.scan_id === id, s, reason);
    vios = markRemoved('Violations', o => o.scan_id === id, s, reason);
  } else {
    const id = String(b.check_id || '').trim(); if (!id) return { ok: false, error: 'check_id' };
    checks = markRemoved('PlateChecks', o => o.check_id === id, s, reason);
    if (!checks.length) return { ok: false, error: 'not found' };
    const vid = checks[0].violation_id;
    if (vid) vios = markRemoved('Violations', o => o.violation_id === vid, s, reason);
  }
  const ids = [].concat(scans.map(x => x.scan_id), checks.map(x => x.check_id), vios.map(x => x.violation_id));
  logAccess(s, 'remove', (scans[0] || checks[0] || {}).serial || '', ids.join(', ') + ' | ' + reason);
  return { ok: true, removed: ids };
}

// ─────────────────────────────────────────────────────────────────────────────
// Edit records (11 Dec 2026, test copy). Office only. Fixes the plate check and the violations of one scan.
// Each changed row gets edited_at, edited_by and a line in edit_log ("field: before → after"), and the access log
// gets the same. Port to register/apps-script.gs with the rest.
// ─────────────────────────────────────────────────────────────────────────────
const EDIT_COLS = [['edited_at', 'แก้ไขล่าสุด / Edited at'], ['edited_by', 'แก้ไขโดย / Edited by'], ['edit_log', 'ประวัติการแก้ไข / Edit log']];
function editRow(name, match, fields, allowed, s) {
  const sh0 = SpreadsheetApp.getActive().getSheetByName(name); if (!sh0 || sh0.getLastRow() < 3) return null;
  const sh = ensureCols(sh0, EDIT_COLS.map(d => d[0]), EDIT_COLS.map(d => d[1])); const col = headerMap(sh);
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  const i = vals.slice(2).findIndex(r => { const o = {}; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return !o.removed_at && match(o); });
  if (i < 0) return null;
  const row = i + 3, changes = [];
  allowed.forEach(k => {
    if (!(k in fields) || !col[k]) return;
    const cell = sh.getRange(row, col[k]); const before = String(cell.getValue()).trim(); const after = String(fields[k] == null ? '' : fields[k]).trim().slice(0, 500);
    if (before !== after) { cell.setValue(after); changes.push(k + ': "' + before + '" → "' + after + '"'); }
  });
  if (changes.length) {
    const now = thaiNow(); sh.getRange(row, col.edited_at).setValue(now); sh.getRange(row, col.edited_by).setValue(s.name + ' (' + s.user_id + ')');
    const logCell = sh.getRange(row, col.edit_log); const old = String(logCell.getValue() || '');
    logCell.setValue((old ? old + '\n' : '') + now + ' ' + s.name + ': ' + changes.join(' | '));
  }
  return changes;
}
function editScan(b, s) {
  const id = String(b.scan_id || '').trim();
  const scan = rowsOf('Scans').find(x => x.scan_id === id); if (!scan) return { ok: false, error: 'not found' };
  const log = [], yes = v => /^(ใช่|yes|y|true|1)$/i.test(String(v || '').trim());
  // Check every violation before writing anything, so a refused edit leaves the sheet as it was.
  // Live (13 Dec 2026): closing a violation here follows the same rule as the ปิดเรื่อง button (updateViolation):
  // a closing note is required, and closed_by and closed_at are filled in. Reopening clears them.
  const vios = rowsOf('Violations'), plan = [];
  for (const v of (b.violations || [])) {
    if ('resolved' in v && ['ใช่', 'ไม่'].indexOf(v.resolved) < 0) return { ok: false, error: 'resolved' };
    if ('type' in v && !String(v.type || '').trim()) return { ok: false, error: 'type' };
    const cur = vios.find(o => o.violation_id === String(v.violation_id || '') && o.scan_id === id);
    if (!cur) return { ok: false, error: 'violation not found' };
    const closing = 'resolved' in v && !yes(cur.resolved) && yes(v.resolved), reopening = 'resolved' in v && yes(cur.resolved) && !yes(v.resolved);
    if (closing && !String(v.close_note || '').trim()) return { ok: false, error: 'close_note' };
    plan.push({ v, closing, reopening });
  }
  if (b.check) {
    const c = b.check; if (c.result && ['ตรง', 'ไม่ตรง'].indexOf(c.result) < 0) return { ok: false, error: 'result' };
    if (c.result === 'ตรง') c.seen_plate = '';
    const ch = editRow('PlateChecks', o => o.check_id === String(c.check_id || ''), c, ['result', 'seen_plate'], s);
    if (ch === null) return { ok: false, error: 'check not found' };
    ch.forEach(x => log.push(c.check_id + ' ' + x));
  }
  if (plan.some(p => p.closing || p.reopening)) {
    const sh = SpreadsheetApp.getActive().getSheetByName('Violations');
    ensureCols(sh, ['close_note', 'closed_by', 'closed_at'], [VIO_EXTRA.close_note, VIO_EXTRA.closed_by, VIO_EXTRA.closed_at]);
  }
  const who = s.name + ' (' + s.user_id + ')', now = thaiNow();
  for (const p of plan) {
    const v = p.v, f = { ...v };
    if (p.closing) Object.assign(f, { close_note: String(v.close_note).trim(), closed_by: who, closed_at: now });
    else delete f.close_note;
    if (p.reopening) Object.assign(f, { closed_by: '', closed_at: '' });
    const ch = editRow('Violations', o => o.violation_id === String(v.violation_id || '') && o.scan_id === id, f, ['type', 'notes', 'resolved', 'close_note', 'closed_by', 'closed_at'], s);
    if (ch === null) return { ok: false, error: 'violation not found' };
    ch.forEach(x => log.push(v.violation_id + ' ' + x));
    if (p.closing) logAccess(s, 'close_violation', scan.serial, v.violation_id + ' | ' + String(v.close_note).trim());
  }
  if (log.length) logAccess(s, 'edit_scan', scan.serial, id + ' | ' + log.join(' | '));
  return { ok: true, changed: log.length };
}

// ─────────────────────────────────────────────────────────────────────────────
// Office portal (13 Dec 2026, test copy first). Read-outs and removals for the desktop page (office/).
// Rows are never deleted. A removal marks the row with removed_at, removed_by and remove_reason (same columns as the
// scan records), the row drops out of every list, and the office can restore it from the portal or by clearing
// removed_at in the sheet. Every change is logged in Access, which the portal reads back as the change log.
// ─────────────────────────────────────────────────────────────────────────────
const LOG_ACTIONS = ['edit', 'edit_unit', 'edit_plate', 'edit_item', 'close_violation', 'edit_violation', 'edit_scan', 'remove', 'remove_record', 'restore_record', 'add_serials', 'backup', 'restore_backup', 'pin_wrong', 'add_fine', 'edit_fine'];
const LOG_READ = 5000, LOG_KEEP = 1500;
function deskLog(b, s) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Access'); if (!sh || sh.getLastRow() < 3) return { ok: true, log: [] };
  const last = sh.getLastRow(), first = Math.max(3, last - LOG_READ + 1);
  const vals = sh.getRange(first, 1, last - first + 1, 7).getDisplayValues();
  const tagRoom = {}; readTab('Tags').forEach(t => { tagRoom[t.serial] = t.room_no; });
  const itemRoom = {}; readRows('OpenItems', 'item_id').concat(removedRows('OpenItems')).forEach(i => { itemRoom[i.item_id] = i.room_no; });
  const want = String(b.room_no || '').trim();
  const log = [];
  for (let i = vals.length - 1; i >= 0 && log.length < LOG_KEEP; i--) {
    const r = vals[i], action = String(r[4]).trim(); if (LOG_ACTIONS.indexOf(action) < 0) continue;
    const serial = String(r[5]).trim(), detail = String(r[6]), rooms = [];
    const add = x => { x = String(x || '').trim(); if (/^\d+$/.test(x) && rooms.indexOf(x) < 0) rooms.push(x); };
    const head = detail.split(' | ')[0].trim();
    if (['edit_unit', 'edit_plate', 'remove_record', 'restore_record', 'pin_wrong'].indexOf(action) >= 0) add(head.split(' ')[0]);
    if (action === 'edit_item') add(itemRoom[head]);
    if (serial) serial.split(',').forEach(x => add(tagRoom[x.trim()]));
    (detail.match(/room_no: "(\d*)" → "(\d*)"/g) || []).forEach(m => { const x = m.match(/"(\d*)" → "(\d*)"/); add(x[1]); add(x[2]); });
    if (want && rooms.indexOf(want) < 0) continue;
    log.push({ at: String(r[0]), user_id: String(r[1]), name: String(r[2]), action, serial, detail, rooms });
  }
  return { ok: true, log, more: first > 3 };
}
function removedRows(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name); if (!sh || sh.getLastRow() < 3) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  return vals.slice(2).map((r, i) => { const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); }); return o; }).filter(o => o.removed_at);
}
function deskRemoved() { return { units: removedRows('Units'), plates: removedRows('Plates'), items: removedRows('OpenItems') }; }
// Every violation, those with no ป้าย number too (script v11 on test, 17 Dec 2026). Before this the list read the tab
// with readTab, which keeps only rows that have a ป้าย number, so reports of cars with no ป้าย were saved but never shown.
function deskVios() {
  return rowsOf('Violations').filter(v => v.violation_id).map(v => ({ violation_id: v.violation_id, serial: v.serial, datetime: v.datetime, type: v.type, notes: v.notes, reported_by: v.reported_by,
    resolved: v.resolved, close_note: v.close_note || '', closed_by: v.closed_by || '', closed_at: v.closed_at || '', photo_count: String(v.photos || '').split('\n').filter(Boolean).length }));
}
// Marks (or clears) the removed columns on the rows that match. match gets the row object with _row.
function setRemoved(name, match, s, reason, restore) {
  const sh0 = SpreadsheetApp.getActive().getSheetByName(name); if (!sh0 || sh0.getLastRow() < 3) return [];
  const sh = ensureCols(sh0, REMOVE_COLS.map(d => d[0]), REMOVE_COLS.map(d => d[1])); const col = headerMap(sh);
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues(); const keys = vals[0].map(k => String(k).trim());
  const now = thaiNow(), by = s.name + ' (' + s.user_id + ')', done = [];
  vals.slice(2).forEach((r, i) => {
    const o = { _row: i + 3 }; keys.forEach((k, j) => { if (k) o[k] = String(r[j]).trim(); });
    if (!!o.removed_at !== !!restore || !match(o)) return;
    sh.getRange(o._row, col.removed_at).setValue(restore ? '' : now); sh.getRange(o._row, col.removed_by).setValue(restore ? '' : by); sh.getRange(o._row, col.remove_reason).setValue(restore ? '' : reason);
    done.push(o);
  });
  return done;
}
const plateLabel = p => [p.plate_letters, p.plate_number].filter(Boolean).join(' ') + (p.plate_province ? ' ' + p.plate_province : '');
function removeDeskRecord(b, s) {
  const reason = String(b.reason || '').trim(); if (REMOVE_REASONS.indexOf(reason) < 0) return { ok: false, error: 'กรุณาเลือกเหตุผลที่ลบ' };
  const kind = String(b.kind || '');
  if (kind === 'unit') {
    const room = String(b.room_no || '').trim(); if (!unitMap()[room]) return { ok: false, error: 'ไม่พบห้องนี้ อาจถูกลบไปแล้ว' };
    const held = readTab('Tags').filter(t => t.room_no === room && isHeld(t.tag_status)).map(t => t.serial);
    if (held.length) return { ok: false, error: 'ห้อง ' + room + ' ยังมีป้าย ' + held.join(', ') + ' อยู่ เปลี่ยนสถานะป้ายหรือย้ายป้ายก่อน' };
    const u = setRemoved('Units', o => o.room_no === room, s, reason);
    const p = setRemoved('Plates', o => o.room_no === room, s, reason), it = setRemoved('OpenItems', o => o.room_no === room, s, reason);
    logAccess(s, 'remove_record', '', room + ' | unit ' + (u[0] || {}).address_no + (p.length ? ' + ' + p.length + ' plates' : '') + (it.length ? ' + ' + it.length + ' items' : '') + ' | ' + reason);
    return { ok: true, removed: u.length + p.length + it.length };
  }
  if (kind === 'plate') {
    const row = +b.row || 0, room = String(b.room_no || '').trim();
    const done = setRemoved('Plates', o => o._row === row && o.room_no === room, s, reason);
    if (!done.length) return { ok: false, error: 'ไม่พบทะเบียนนี้ อาจถูกลบไปแล้ว กรุณาโหลดใหม่' };
    logAccess(s, 'remove_record', '', room + ' | plate ' + plateLabel(done[0]) + ' | ' + reason);
    return { ok: true, removed: 1 };
  }
  if (kind === 'item') {
    const id = String(b.item_id || '').trim();
    const done = setRemoved('OpenItems', o => o.item_id === id, s, reason);
    if (!done.length) return { ok: false, error: 'ไม่พบงานติดตามนี้ อาจถูกลบไปแล้ว' };
    syncPriority([done[0].room_no]);
    logAccess(s, 'remove_record', done[0].serial || '', done[0].room_no + ' | item ' + id + ' | ' + reason);
    return { ok: true, removed: 1 };
  }
  return { ok: false, error: 'kind' };
}
function restoreDeskRecord(b, s) {
  const kind = String(b.kind || '');
  if (kind === 'unit') {
    const room = String(b.room_no || '').trim();
    if (unitMap()[room]) return { ok: false, error: 'มีห้อง ' + room + ' อยู่ในทะเบียนแล้ว กู้คืนซ้ำไม่ได้' };
    const gone = removedRows('Units').filter(o => o.room_no === room); if (!gone.length) return { ok: false, error: 'ไม่พบห้องที่ลบไว้' };
    const at = gone[gone.length - 1].removed_at;
    const u = setRemoved('Units', o => o.room_no === room && o._row === gone[gone.length - 1]._row, s, '', true);
    const p = setRemoved('Plates', o => o.room_no === room && o.removed_at === at, s, '', true), it = setRemoved('OpenItems', o => o.room_no === room && o.removed_at === at, s, '', true);
    logAccess(s, 'restore_record', '', room + ' | unit ' + (u[0] || {}).address_no + (p.length ? ' + ' + p.length + ' plates' : '') + (it.length ? ' + ' + it.length + ' items' : ''));
    return { ok: true, restored: u.length + p.length + it.length };
  }
  if (kind === 'plate') {
    const row = +b.row || 0;
    const gone = removedRows('Plates').find(o => o._row === row); if (!gone) return { ok: false, error: 'ไม่พบทะเบียนที่ลบไว้' };
    if (!unitMap()[gone.room_no]) return { ok: false, error: 'ห้อง ' + gone.room_no + ' ถูกลบอยู่ กู้คืนห้องก่อน' };
    const done = setRemoved('Plates', o => o._row === row, s, '', true);
    logAccess(s, 'restore_record', '', done[0].room_no + ' | plate ' + plateLabel(done[0]));
    return { ok: true, restored: 1 };
  }
  if (kind === 'item') {
    const id = String(b.item_id || '').trim();
    const gone = removedRows('OpenItems').find(o => o.item_id === id); if (!gone) return { ok: false, error: 'ไม่พบงานติดตามที่ลบไว้' };
    if (!unitMap()[gone.room_no]) return { ok: false, error: 'ห้อง ' + gone.room_no + ' ถูกลบอยู่ กู้คืนห้องก่อน' };
    setRemoved('OpenItems', o => o.item_id === id, s, '', true);
    syncPriority([gone.room_no]);
    logAccess(s, 'restore_record', gone.serial || '', gone.room_no + ' | item ' + id);
    return { ok: true, restored: 1 };
  }
  return { ok: false, error: 'kind' };
}
// New blank ป้าย serials (status ยังไม่ออก, no unit), numbered after the highest of that type. Up to 20 at a time.
function addSerials(b, s) {
  const type = String(b.type || '').toUpperCase(), n = parseInt(b.count, 10);
  if (!TYPE_INFO[type]) return { ok: false, error: 'ประเภทป้ายต้องเป็น CO, MO, CR, MR หรือ OR' };
  if (!(n >= 1 && n <= 20)) return { ok: false, error: 'เพิ่มได้ครั้งละ 1 ถึง 20 เลข' };
  const sh = SpreadsheetApp.getActive().getSheetByName('Tags'); const col = headerMap(sh);
  const all = sh.getLastRow() >= 3 ? sh.getRange(3, col.serial, sh.getLastRow() - 2, 1).getDisplayValues().map(r => String(r[0]).trim()) : [];
  const re = new RegExp('^' + type + '(\\d{3})$');
  const max = all.reduce((m, x) => { const g = x.match(re); return g ? Math.max(m, +g[1]) : m; }, 0);
  if (max + n > 999) return { ok: false, error: 'เลขป้าย ' + type + ' เกิน 999' };
  const rows = [], made = [];
  for (let i = 1; i <= n; i++) { const serial = type + ('00' + (max + i)).slice(-3); made.push(serial); rows.push(newTagRow(col, sh.getLastColumn(), serial, Object.assign({ tag_status: 'ยังไม่ออก' }, type === 'OR' ? { vehicle_no: '2' } : {}))); }
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  logAccess(s, 'add_serials', made.join(','), made[0] + ' ถึง ' + made[made.length - 1]);
  return { ok: true, serials: made };
}

// ─────────────────────────────────────────────────────────────────────────────
// Photo library (P, 17 Dec 2026: "phone apps can save photos which are held in the database and the office can view
// them and add to any record", "photos can be contributed from any scanner user, not just guards"). Test script v10.
//
// Phone    anyone signed in (guard, office, committee) sends up to LIB_MAX photos at a time from the คลังรูป screen,
//          each with a kind (รถทั้งคัน, ทะเบียนรถ, ป้ายแบบเก่า, ป้ายแบบใหม่, อื่น ๆ) and, for the whole set, the plate,
//          the room and the ป้าย number seen if the person knows them. No PIN, since it only adds photos.
// Office   the office page lists the library (office and committee), shows small copies first and the full photo on
//          request, and attaches a photo to a field of a ป้าย: รูปรถ (vehicle_photo), รูปป้ายทะเบียน (plate_photo) or
//          รูปป้ายเดิม (old_tag_photo). Attaching writes the photo's Drive link into that cell, like a photo sent
//          with the record, so one photo can serve more than one record. Only the office attaches (PIN, desk page).
// Remove   only the office, with a reason and the PIN typed again. The row is marked removed and the file stays in
//          Drive, like every other removal. A photo already attached to a ป้าย stays on that ป้าย.
// Storage  each photo is a Drive file in the photo folder (about 1280 px) plus a small copy (about 240 px) for the
//          list. The Photos tab keeps one row per photo, never the image itself.
// ─────────────────────────────────────────────────────────────────────────────
const LIB_DEF = [['photo_id', 'เลขที่รูป / Photo ID'], ['set_id', 'ชุด / Set'], ['taken_at', 'วัน-เวลา / Date-time'], ['taken_by', 'ผู้ส่ง / Sent by'], ['role', 'บทบาท / Role'],
  ['kind', 'รูปของ / Kind'], ['plate', 'ทะเบียนที่ระบุ / Plate'], ['room_no', 'เลขห้องที่ระบุ / Unit'], ['serial_seen', 'เลขป้ายที่เห็น / Tag seen'],
  ['file', 'ไฟล์รูป / Photo file'], ['thumb', 'รูปย่อ / Thumbnail'], ['removed_at', 'ลบเมื่อ / Removed at'], ['removed_by', 'ลบโดย / Removed by'], ['remove_reason', 'เหตุผลที่ลบ / Reason']];
const LIB_KINDS = ['รถทั้งคัน', 'ทะเบียนรถ', 'ป้ายแบบเก่า', 'ป้ายแบบใหม่', 'อื่น ๆ'];
const LIB_MAX = 6, LIB_THUMBS_MAX = 60;
// The ป้าย fields a library photo can go into. vehicle_photo is the registry photo the app already shows.
const LIB_TAG_FIELDS = [['vehicle_photo', 'รูปรถ / Vehicle photo'], ['plate_photo', 'รูปป้ายทะเบียน / Plate photo'], ['old_tag_photo', 'รูปป้ายเดิม / Old tag photo']];
const LIB_REMOVE_REASONS = ['ถ่ายผิด / ไม่ชัด', 'ซ้ำกับรูปอื่น', 'ไม่เกี่ยวกับรถในโครงการ', 'มีข้อมูลส่วนตัวที่ไม่ควรเก็บ', 'อื่น ๆ'];
const LIB_ACTIONS = ['addLibPhotos', 'libPhotos', 'libThumbs', 'libPhoto', 'attachLibPhoto', 'removeLibPhoto'];
const libTab = () => simpleTab('Photos', LIB_DEF);
const fileId = url => { const m = String(url || '').match(/[-\w]{25,}/); return m ? m[0] : ''; };
const libClean = { plate: v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 30), room_no: v => String(v || '').replace(/\D/g, '').slice(0, 6), serial_seen: v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) };
// One router line calls this. Roles and the PIN are checked here, so the rest of doPost is unchanged.
function libAction(b, s) {
  const reader = s.role === 'office' || s.role === 'committee';
  const officeDesk = () => { if (s.role !== 'office') return 'office only'; if (b.client !== 'desk') return 'desk only'; const u = users().find(x => x.user_id === s.user_id && x.active); return !u || u.pin_hash !== hashPin(b.pin || '') ? 'pin' : ''; };
  if (b.action === 'addLibPhotos') return addLibPhotos(b, s);
  if (!reader) { logAccess(s, 'denied', '', b.action); return { ok: false, error: 'office only' }; }
  if (b.action === 'libPhotos') return libPhotos(s);
  if (b.action === 'libThumbs') return libThumbs(b);
  if (b.action === 'libPhoto') return libPhoto(b, s);
  const bad = officeDesk(); if (bad) { if (bad !== 'pin') logAccess(s, 'denied', b.serial || '', b.action); return { ok: false, error: bad }; }
  if (b.action === 'attachLibPhoto') return attachLibPhoto(b, s);
  if (b.action === 'removeLibPhoto') { const no = confirmPin(b, s, 'photo removal ' + (b.photo_id || '')); if (no) return no; return removeLibPhoto(b, s); }
  return { ok: false, error: 'unknown action' };
}
function addLibPhotos(b, s) {
  const list = (Array.isArray(b.photos) ? b.photos : []).filter(p => p && p.b64);
  if (!list.length) return { ok: false, error: 'ไม่มีรูป' };
  if (list.length > LIB_MAX) return { ok: false, error: 'ส่งได้ครั้งละไม่เกิน ' + LIB_MAX + ' รูป' };
  if (list.some(p => LIB_KINDS.indexOf(p.kind) < 0)) return { ok: false, error: 'เลือกว่าเป็นรูปของอะไร' };
  const sh = libTab(), col = headerMap(sh), folder = photoFolder();
  const n0 = Math.max(0, sh.getLastRow() - 2), stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  const when = thaiNow(savedAt(b)), ids = [];
  const meta = { plate: libClean.plate(b.plate), room_no: libClean.room_no(b.room_no), serial_seen: libClean.serial_seen(b.serial_seen) };
  const rows = list.map((p, i) => {
    const id = 'PH' + ('00000' + (n0 + i + 1)).slice(-5); ids.push(id);
    const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.b64), 'image/jpeg', 'lib_' + id + '_' + stamp + '.jpg'));
    const thumb = p.thumb_b64 ? folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.thumb_b64), 'image/jpeg', 'lib_' + id + '_small.jpg')) : null;
    const f = Object.assign({ photo_id: id, set_id: 'PH' + ('00000' + (n0 + 1)).slice(-5), taken_at: when, taken_by: s.name + ' (' + s.user_id + ')', role: s.role, kind: p.kind,
      file: file.getUrl(), thumb: thumb ? thumb.getUrl() : '' }, meta);
    const row = new Array(sh.getLastColumn()).fill(''); Object.keys(f).forEach(k => { if (col[k]) row[col[k] - 1] = f[k]; });
    return row;
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  logAccess(s, 'library_add', meta.serial_seen, ids.join(',') + ' | ' + list.map(p => p.kind).join(', ') + (meta.plate ? ' | plate "' + meta.plate + '"' : '') + (meta.room_no ? ' | room ' + meta.room_no : ''));
  return { ok: true, photo_ids: ids, taken_at: when };
}
// Where each library photo is in use, found from the ป้าย photo cells, so it is always current.
function libUses() {
  const by = {};
  rowsOf('Tags').forEach(t => LIB_TAG_FIELDS.forEach(([k]) => { const id = fileId(t[k]); if (id) (by[id] = by[id] || []).push({ serial: t.serial, field: k }); }));
  // Follow-up items keep library photo ids (17 Dec 2026).
  const fileOf = {}; rowsOf('Photos').forEach(p => { if (p.photo_id) fileOf[p.photo_id] = fileId(p.file); });
  rowsOf('OpenItems').forEach(i => String(i.photo_ids || '').split(/[\s,]+/).filter(Boolean).forEach(x => { const id = fileOf[x]; if (id) (by[id] = by[id] || []).push({ serial: i.item_id, field: 'item' }); }));
  return by;
}
function libPhotos(s) {
  const uses = libUses();
  const photos = rowsOf('Photos').filter(p => p.photo_id && !p.removed_at).reverse().map(p => ({ photo_id: p.photo_id, set_id: p.set_id, taken_at: p.taken_at, taken_by: p.taken_by, role: p.role, kind: p.kind,
    plate: p.plate, room_no: p.room_no, serial_seen: p.serial_seen, has_thumb: !!fileId(p.thumb), used: uses[fileId(p.file)] || [] }));
  return { ok: true, photos, kinds: LIB_KINDS, fields: LIB_TAG_FIELDS.map(([k, l]) => ({ k, label: l.split(' / ')[0] })), remove_reasons: LIB_REMOVE_REASONS, max: LIB_MAX };
}
function libThumbs(b) {
  const want = (Array.isArray(b.ids) ? b.ids : []).slice(0, LIB_THUMBS_MAX).map(String), thumbs = {};
  rowsOf('Photos').forEach(p => { if (want.indexOf(p.photo_id) >= 0) thumbs[p.photo_id] = photoData(p.thumb || p.file); });
  return { ok: true, thumbs };
}
function libPhoto(b, s) {
  const p = rowsOf('Photos').find(x => x.photo_id === String(b.photo_id)); if (!p) return { ok: false, error: 'not found' };
  const data = photoData(p.file); if (!data) return { ok: false, error: 'no photo' };
  logAccess(s, 'view_photo', p.serial_seen || '', p.photo_id);
  return { ok: true, data };
}
function attachLibPhoto(b, s) {
  const field = String(b.field || ''); if (!LIB_TAG_FIELDS.some(([k]) => k === field)) return { ok: false, error: 'ช่องรูปไม่ถูกต้อง' };
  const p = b.clear ? null : rowsOf('Photos').find(x => x.photo_id === String(b.photo_id));
  if (!b.clear && !p) return { ok: false, error: 'not found' };
  const sh = ensureCols(SpreadsheetApp.getActive().getSheetByName('Tags'), LIB_TAG_FIELDS.map(d => d[0]), LIB_TAG_FIELDS.map(d => d[1])), col = headerMap(sh);
  const serials = sh.getRange(3, col.serial, sh.getLastRow() - 2, 1).getValues().map(r => String(r[0]).trim());
  const i = serials.indexOf(String(b.serial || '').trim()); if (i < 0) return { ok: false, error: 'serial not found' };
  const cell = sh.getRange(i + 3, col[field]), before = String(cell.getValue()), after = p ? p.file : '';
  if (before !== after) {
    cell.setValue(after);
    if (col.updated_at) sh.getRange(i + 3, col.updated_at).setValue(thaiNow());
    if (col.updated_by) sh.getRange(i + 3, col.updated_by).setValue(s.name + ' (' + s.user_id + ')');
  }
  logAccess(s, p ? 'attach_photo' : 'detach_photo', b.serial, field + (p ? ' ← ' + p.photo_id : '') + (before ? ' | was ' + (fileId(before) || before) : ''));
  return { ok: true, serial: b.serial, field, photo_id: p ? p.photo_id : '' };
}
function removeLibPhoto(b, s) {
  const reason = String(b.reason || '').trim(); if (LIB_REMOVE_REASONS.indexOf(reason) < 0) return { ok: false, error: 'เลือกเหตุผล' };
  const sh = libTab(), col = headerMap(sh);
  const ids = sh.getRange(3, col.photo_id, Math.max(1, sh.getLastRow() - 2), 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(b.photo_id)); if (i < 0) return { ok: false, error: 'not found' };
  if (String(sh.getRange(i + 3, col.removed_at).getValue())) return { ok: false, error: 'not found' };
  sh.getRange(i + 3, col.removed_at).setValue(thaiNow()); sh.getRange(i + 3, col.removed_by).setValue(s.name + ' (' + s.user_id + ')'); sh.getRange(i + 3, col.remove_reason).setValue(reason);
  logAccess(s, 'remove', '', 'photo ' + b.photo_id + ' | ' + reason);
  return { ok: true };
}
// The photo in one ป้าย field (vehicle_photo when none is named). small: true sends the library's small copy if the
// photo came from the library, for the office page's photo boxes.
function getTagFieldPhoto(b, s) {
  const field = LIB_TAG_FIELDS.some(([k]) => k === b.field) ? b.field : 'vehicle_photo';
  const t = rowsOf('Tags').find(x => x.serial === String(b.serial || '').trim()); if (!t) return { ok: false, error: 'serial not found' };
  const id = fileId(t[field]); if (!id) return { ok: false, error: 'no photo' };
  const lib = rowsOf('Photos').find(p => fileId(p.file) === id) || null;
  const data = (b.small && lib && lib.thumb && photoData(lib.thumb)) || photoData(t[field]); if (!data) return { ok: false, error: 'no photo' };
  if (!b.small) logAccess(s, 'view_photo', t.serial, field);
  return { ok: true, data, photo_id: lib ? lib.photo_id : '' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Backups (14 Dec 2026, P: "daily backups of the entire system including all codes and databases", "with an easy way
// to recover"). Script v6.
//
// Every night at about 3:00 (Bangkok) the trigger made by "Tag Register → Backups: turn on daily backup" runs
// dailyBackup(), as the account that turned it on. Everything goes to one private folder in that account's Drive,
// "Bxt50 Tags สำรองข้อมูล", which is never shared:
//   ฐานข้อมูล  a Google Sheet copy of every tab (values, formats, notes), one per backup. The file description holds
//              the kind, who started it, row counts per tab and the script version. No script code or Script
//              Properties go into the copy (a new Sheet, tabs copied one by one), so WRITE_KEY is never copied.
//   รูปถ่าย    one copy of every photo in the photo folder, named by the original file ID, made once and kept.
//   โค้ด       a zip of the GitHub repository (app, office portal, script source), saved only when main has changed.
// Kept: every backup from the last 30 days, then the first backup of each month for 12 months. Older ones go to
// Drive's trash (which keeps them 30 more days). Photos are never pruned. The newest code zip is always kept.
//
// Restore (office portal tab สำรองข้อมูล, or the sheet menu "Backups: restore"): first makes a "ก่อนกู้คืน" backup
// of the register as it is now, so a restore can itself be undone, then writes every tab from the chosen backup back
// into this same Sheet. The Sheet, the web app address and the photo folder stay the same, so nothing needs
// redeploying. Users (staff and PIN hashes) and Access (the change log) are left as they are now, so a restore never
// brings back a removed staff member or an old PIN, and the log keeps a line for the restore itself. Photos the
// restored rows point to that were trashed are taken out of the trash, and ones deleted for good are copied back from
// รูปถ่าย, with their links updated.
// ─────────────────────────────────────────────────────────────────────────────
const BACKUP_FOLDER = 'Bxt50 Tags สำรองข้อมูล';
const BACKUP_SUB = { data: 'ฐานข้อมูล', photos: 'รูปถ่าย', code: 'โค้ด' };
const BACKUP_KEEP_DAYS = 30, BACKUP_KEEP_MONTHS = 12, BACKUP_HOUR = 3;
const BACKUP_KINDS = { daily: 'รายวัน', manual: 'สั่งสำรอง', before: 'ก่อนกู้คืน' };
const BACKUP_KEEP_TABS = ['Users', 'Access'];          // never overwritten by a restore (unless the tab is gone)
const BACKUP_SKIP_TABS = ['Import report'];            // scratch tabs, not worth keeping
const CODE_REPO = 'PHemarajata/bxt50-tags';
const SCRIPT_V = 22; // test copy: 22 = ค่าปรับนิติ, the juristic office's mistakes that cost money, recorded by the committee, with hints from the edit log (19 Dec 2026), 21 = records that contradict each other listed for review, with a ตรวจแล้ว mark (19 Dec 2026), 20 = scan history of one ป้าย, room or plate (19 Dec 2026), 19 = handing over a ป้าย closes the room's แจ้งมารับป้ายใหม่ follow-up (19 Dec 2026), 18 = committee plate checks saved with their photo, a committee mismatch saved as a check, last scan and its plate check result in the phone register and the office search (19 Dec 2026), 17 = past tenants kept in a Residents tab, labels say ป้าย, Sheet menu item that moves the old workbook tabs out (19 Dec 2026), 16 = ป้าย status list without หมดอายุ and คืนแล้ว, a separate return mark (returned_on) that closes ตามคืนป้าย, 6 follow-up types, plate states in plain words (18 Dec 2026), 15 = the person on a ป้าย comes only from its room, old ป้าย name and phone rows move to the room (18 Dec 2026), 14 = field clean-up (งานด่วนนิติฯ from open follow-ups, tenant ป้าย expiry follows the lease, reopened follow-ups lose the close date, เลขบนป้ายส้ม) (18 Dec 2026), 13 = learned plate letters go to committee sign-ins too (18 Dec 2026), 7 = per-phone sign-in pause, 8 = save now, send later, 9 = PIN to confirm a removal (14 Dec 2026), 10 = photo library (17 Dec 2026), 11 = the office list shows violations with no ป้าย number (17 Dec 2026), 12 = review follow-up type, photos on follow-ups, violation report photos (17 Dec 2026). Live is 11.

function backupRoot() {
  const id = PROPS.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder(BACKUP_FOLDER);
  f.setDescription('สำรองข้อมูลระบบป้ายจอดรถ Brixton Phahol 50 อย่าแชร์โฟลเดอร์นี้ มีข้อมูลส่วนตัวของลูกบ้าน');
  PROPS.setProperty('BACKUP_FOLDER_ID', f.getId());
  return f;
}
function backupSub(key) {
  const root = backupRoot(), it = root.getFoldersByName(BACKUP_SUB[key]);
  return it.hasNext() ? it.next() : root.createFolder(BACKUP_SUB[key]);
}
const bkkStamp = (d, fmt) => Utilities.formatDate(d || new Date(), 'Asia/Bangkok', fmt || 'yyyy-MM-dd HH:mm');

// Copies every tab into a new Google Sheet in ฐานข้อมูล. Call with the script lock held, so the copy is consistent.
function backupData(kind, who) {
  const ss = SpreadsheetApp.getActive(), stamp = bkkStamp();
  const copy = SpreadsheetApp.create('Bxt50 ฐานข้อมูล ' + stamp.replace(':', '.') + ' ' + BACKUP_KINDS[kind]);
  const blank = copy.getSheets()[0].setName('_blank_' + Date.now()), counts = {};
  ss.getSheets().forEach(sh => {
    const name = sh.getName(); if (BACKUP_SKIP_TABS.indexOf(name) >= 0) return;
    sh.copyTo(copy).setName(name);
    counts[name] = Math.max(0, sh.getLastRow() - 2);
  });
  copy.deleteSheet(blank);
  const file = DriveApp.getFileById(copy.getId());
  file.moveTo(backupSub('data'));
  // Names of the Script Properties only, never their values (WRITE_KEY salts every PIN hash).
  file.setDescription(JSON.stringify({ kind, at: stamp, by: who || '', counts, script_v: SCRIPT_V, props: PROPS.getKeys().sort() }));
  return { id: file.getId(), name: file.getName(), at: stamp, kind, counts };
}

// One copy of each photo, made once. Picks up where it stopped if a run takes too long.
function backupPhotos() {
  let folder; try { folder = photoFolder(); } catch (e) { return { ok: true, copied: 0, note: 'no photo folder' }; }
  const dest = backupSub('photos'), since = PROPS.getProperty('BACKUP_PHOTOS_SINCE'), start = new Date();
  const it = since ? folder.searchFiles("modifiedDate > '" + since + "'") : folder.getFiles();
  let copied = 0, done = true;
  while (it.hasNext()) {
    if (Date.now() - start.getTime() > 4 * 60 * 1000) { done = false; break; }
    const f = it.next(); if (f.isTrashed() || dest.getFilesByName(f.getId()).hasNext()) continue;
    f.makeCopy(f.getId(), dest); copied++;
  }
  if (done) PROPS.setProperty('BACKUP_PHOTOS_SINCE', new Date(start.getTime() - 60 * 60 * 1000).toISOString().slice(0, 19));
  return { ok: true, copied, done };
}

// A zip of the repository's main branch, only when it changed since the last zip.
function backupCode() {
  const get = url => UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'bxt50-backup' } });
  const r = get('https://api.github.com/repos/' + CODE_REPO + '/commits/main');
  if (r.getResponseCode() !== 200) throw new Error('GitHub ' + r.getResponseCode());
  const sha = JSON.parse(r.getContentText()).sha, short = String(sha).slice(0, 7), dest = backupSub('code');
  const files = dest.getFiles();
  while (files.hasNext()) { const f = files.next(); if (!f.isTrashed() && f.getName().indexOf(short) >= 0) return { ok: true, sha: short, saved: false }; }
  const z = get('https://codeload.github.com/' + CODE_REPO + '/zip/' + sha);
  if (z.getResponseCode() !== 200) throw new Error('GitHub zip ' + z.getResponseCode());
  const f = dest.createFile(z.getBlob().setName('Bxt50 โค้ด ' + bkkStamp(null, 'yyyy-MM-dd') + ' ' + short + '.zip'));
  f.setDescription(JSON.stringify({ sha, at: bkkStamp() }));
  return { ok: true, sha: short, saved: true };
}

// Keeps the last 30 days and the first file of each of the last 12 months. The newest file always stays.
function pruneBackups(folder) {
  const now = Date.now(), list = [], it = folder.getFiles();
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) list.push(f); }
  list.sort((a, b) => a.getDateCreated() - b.getDateCreated());
  const firstOfMonth = {}, cutoffMonth = new Date(); cutoffMonth.setMonth(cutoffMonth.getMonth() - BACKUP_KEEP_MONTHS);
  list.forEach(f => { const m = bkkStamp(f.getDateCreated(), 'yyyy-MM'); if (!firstOfMonth[m]) firstOfMonth[m] = f.getId(); });
  let trashed = 0;
  list.forEach((f, i) => {
    if (i === list.length - 1) return;
    const age = (now - f.getDateCreated().getTime()) / 86400000;
    if (age <= BACKUP_KEEP_DAYS) return;
    if (firstOfMonth[bkkStamp(f.getDateCreated(), 'yyyy-MM')] === f.getId() && f.getDateCreated() >= cutoffMonth) return;
    f.setTrashed(true); trashed++;
  });
  return trashed;
}

// Run by the nightly trigger. Data first (with the lock), then photos and code. A failure is recorded for the portal
// and thrown at the end, so Google also emails the account that owns the trigger.
// "Back up now" from the office portal runs inside a request that already holds the lock, and copies the register only
// (dataOnly), so other phones are not kept waiting. Photos and code are picked up by the next nightly run.
function dailyBackup() { return runBackup('daily', 'ระบบ (อัตโนมัติ)'); }
function runBackup(kind, who, opt) {
  opt = opt || {};
  const res = { at: bkkStamp(), kind, errors: [] };
  const lock = opt.haveLock ? null : LockService.getScriptLock(); if (lock) lock.waitLock(60000);
  try { res.data = backupData(kind, who); } catch (e) { res.errors.push('ฐานข้อมูล: ' + e.message); }
  finally { if (lock) lock.releaseLock(); }
  if (res.data) PROPS.setProperty('BACKUP_LAST_OK', JSON.stringify({ at: res.at, ms: Date.now(), name: res.data.name }));
  if (opt.dataOnly) return res;
  try { res.pruned = pruneBackups(backupSub('data')) + pruneBackups(backupSub('code')); } catch (e) { res.errors.push('ลบไฟล์เก่า: ' + e.message); }
  try { res.photos = backupPhotos(); } catch (e) { res.errors.push('รูปถ่าย: ' + e.message); }
  try { res.code = backupCode(); } catch (e) { res.errors.push('โค้ด: ' + e.message); }
  PROPS.setProperty('BACKUP_LAST', JSON.stringify({ at: res.at, ms: Date.now(), kind, ok: !res.errors.length && !!res.data, errors: res.errors, name: res.data ? res.data.name : '', photos: res.photos ? res.photos.copied : 0, code: res.code ? res.code.sha : '' }));
  if (kind === 'daily' && res.errors.length) throw new Error('Backup: ' + res.errors.join(' · '));
  return res;
}

function backupList() {
  const it = backupSub('data').getFiles(), list = [];
  while (it.hasNext()) {
    const f = it.next(); if (f.isTrashed()) continue;
    let d = {}; try { d = JSON.parse(f.getDescription() || '{}'); } catch (e) {}
    list.push({ id: f.getId(), name: f.getName(), at: d.at || bkkStamp(f.getDateCreated()), ms: f.getDateCreated().getTime(), kind: d.kind || '', kind_th: BACKUP_KINDS[d.kind] || '', by: d.by || '', counts: d.counts || {} });
  }
  list.sort((a, b) => b.ms - a.ms);
  const ss = SpreadsheetApp.getActive(), now = {};
  ss.getSheets().forEach(sh => { if (BACKUP_SKIP_TABS.indexOf(sh.getName()) < 0) now[sh.getName()] = Math.max(0, sh.getLastRow() - 2); });
  const parse = k => { try { return JSON.parse(PROPS.getProperty(k) || 'null'); } catch (e) { return null; } };
  return { ok: true, backups: list, now, last: parse('BACKUP_LAST'), last_ok: parse('BACKUP_LAST_OK'), on: !!PROPS.getProperty('BACKUP_ON'), keep_days: BACKUP_KEEP_DAYS, keep_months: BACKUP_KEEP_MONTHS, keep_tabs: BACKUP_KEEP_TABS };
}

// Writes the chosen backup back into this Sheet. Call with the script lock held.
function restoreBackup(id, who) {
  let file; try { file = DriveApp.getFileById(String(id || '')); } catch (e) { return { ok: false, error: 'ไม่พบไฟล์สำรองนี้' }; }
  const dataId = backupSub('data').getId(), parents = file.getParents(); let inFolder = false;
  while (parents.hasNext()) if (parents.next().getId() === dataId) inFolder = true;
  if (!inFolder || file.isTrashed()) return { ok: false, error: 'ไฟล์นี้ไม่ได้อยู่ในโฟลเดอร์สำรองข้อมูล' };
  const before = backupData('before', who.name);
  const src = SpreadsheetApp.openById(file.getId()), ss = SpreadsheetApp.getActive(), restored = [], kept = [];
  src.getSheets().forEach(from => {
    const name = from.getName(); let to = ss.getSheetByName(name);
    if (OLD_TABS.indexOf(name) >= 0 && !to) return;   // tabs moved out by the Sheet tidy stay out
    if (BACKUP_KEEP_TABS.indexOf(name) >= 0 && to && to.getLastRow() >= 3) { kept.push(name); return; }
    if (!to) to = ss.insertSheet(name);
    const vals = from.getLastRow() ? from.getRange(1, 1, from.getLastRow(), Math.max(1, from.getLastColumn())).getValues() : [];
    const fmts = vals.length ? from.getRange(1, 1, vals.length, vals[0].length).getNumberFormats() : [];
    to.clearContents();
    if (vals.length) {
      if (to.getMaxRows() < vals.length) to.insertRowsAfter(to.getMaxRows(), vals.length - to.getMaxRows());
      if (to.getMaxColumns() < vals[0].length) to.insertColumnsAfter(to.getMaxColumns(), vals[0].length - to.getMaxColumns());
      writeAsIs(to.getRange(1, 1, vals.length, vals[0].length), vals, fmts);
    }
    restored.push(name);
  });
  const untouched = ss.getSheets().map(sh => sh.getName()).filter(n => restored.indexOf(n) < 0 && kept.indexOf(n) < 0 && BACKUP_SKIP_TABS.indexOf(n) < 0);
  let photos = { ok: 0, untrashed: 0, copied: 0, missing: 0 };
  try { photos = repairPhotos(restored); } catch (e) { photos.error = e.message; }
  logAccess(who, 'restore_backup', '', file.getName() + ' | ก่อนกู้คืน: ' + before.name);
  return { ok: true, name: file.getName(), before: before.name, restored, kept, untouched, photos };
}

// Writes values back exactly as they were read. Sheets reads a written string the way it reads typing, so "0812345678",
// "303" or "3/34" would turn into a number or a date. Those strings go in with a leading apostrophe (kept as text,
// not shown, not part of the value), unless the cell is formatted as plain text already. The number formats of the
// backup go back too, so dates and amounts look the same.
const LOOKS_TYPED = /^\s*([=+@-]|[\d\s.,\/:%฿$()-]+$|true\s*$|false\s*$)/i;
function writeAsIs(range, vals, fmts) {
  if (fmts && fmts.length) range.setNumberFormats(fmts);
  range.setValues(vals.map((r, i) => r.map((v, j) => typeof v === 'string' && v !== '' && LOOKS_TYPED.test(v) && !(fmts && fmts[i] && fmts[i][j] === '@') ? "'" + v : v)));
}
// Photos the restored rows point to: take trashed ones out of the trash, copy back ones deleted for good.
function repairPhotos(tabs) {
  const ss = SpreadsheetApp.getActive(), re = /drive\.google\.com\/file\/d\/([-\w]{20,})/g, ids = {}, res = { ok: 0, untrashed: 0, copied: 0, missing: 0 };
  tabs.forEach(n => { const sh = ss.getSheetByName(n); if (!sh || !sh.getLastRow()) return; sh.getDataRange().getValues().forEach(r => r.forEach(v => { String(v).replace(re, (m, id) => { ids[id] = 1; return m; }); })); });
  const swap = {}; let bak = null, dest = null;
  Object.keys(ids).forEach(id => {
    try { const f = DriveApp.getFileById(id); if (!f.isTrashed()) { res.ok++; return; } f.setTrashed(false); res.untrashed++; return; } catch (e) {}
    bak = bak || backupSub('photos'); const it = bak.getFilesByName(id);
    if (!it.hasNext()) { res.missing++; return; }
    dest = dest || photoFolder(); swap[id] = it.next().makeCopy(id, dest).getId(); res.copied++;
  });
  if (res.copied) tabs.forEach(n => {
    const sh = ss.getSheetByName(n); if (!sh || !sh.getLastRow()) return;
    const rg = sh.getDataRange(), vals = rg.getValues(); let hit = false;
    const out = vals.map(r => r.map(v => { if (typeof v !== 'string' || v.indexOf('drive.google.com') < 0) return v; const nv = v.replace(re, (m, id) => swap[id] ? m.replace(id, swap[id]) : m); if (nv !== v) hit = true; return nv; }));
    if (hit) writeAsIs(rg, out, rg.getNumberFormats());
  });
  return res;
}

// ── Sheet menu (for P, in the Sheet itself) ──
function setupBackups() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyBackup').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(BACKUP_HOUR).inTimezone('Asia/Bangkok').create();
  PROPS.setProperty('BACKUP_ON', bkkStamp());
  const r = runBackup('manual', 'ตั้งค่าสำรองข้อมูล');
  const ui = (() => { try { return SpreadsheetApp.getUi(); } catch (e) { return null; } })();
  const msg = 'เปิดสำรองข้อมูลอัตโนมัติแล้ว ทุกวันประมาณ ' + BACKUP_HOUR + ':00 น. เก็บในโฟลเดอร์ "' + BACKUP_FOLDER + '" ใน Google Drive ของบัญชีนี้' + (r.errors.length ? '\n\nสำรองครั้งแรกมีปัญหา: ' + r.errors.join(' · ') : '\n\nสำรองครั้งแรกเสร็จแล้ว: ' + r.data.name);
  if (ui) ui.alert(msg);
  return r;
}
function backupNowMenu() {
  const r = runBackup('manual', 'เมนูใน Google Sheet');
  SpreadsheetApp.getUi().alert(r.errors.length ? 'สำรองข้อมูลมีปัญหา: ' + r.errors.join(' · ') : 'สำรองข้อมูลแล้ว: ' + r.data.name);
}
function restoreMenu() {
  const ui = SpreadsheetApp.getUi(), list = backupList().backups.slice(0, 20);
  if (!list.length) { ui.alert('ยังไม่มีข้อมูลสำรอง'); return; }
  const p = ui.prompt('กู้คืนข้อมูล', 'พิมพ์หมายเลขของข้อมูลสำรองที่ต้องการ\n\n' + list.map((b, i) => (i + 1) + '. ' + b.at + ' ' + b.kind_th).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return;
  const pick = list[parseInt(p.getResponseText(), 10) - 1]; if (!pick) { ui.alert('ไม่มีหมายเลขนี้'); return; }
  const sure = ui.alert('กู้คืนข้อมูลจาก ' + pick.at, 'ทุกแท็บจะกลับไปเป็นเหมือนเวลานั้น ยกเว้น Users และ Access ระบบจะสำรองข้อมูลตอนนี้ไว้ก่อน จึงย้อนกลับได้', ui.ButtonSet.OK_CANCEL);
  if (sure !== ui.Button.OK) return;
  const lock = LockService.getScriptLock(); lock.waitLock(60000);
  let r; try { r = restoreBackup(pick.id, { user_id: 'sheet', name: 'เมนูใน Google Sheet', role: 'office' }); } finally { lock.releaseLock(); }
  ui.alert(r.ok ? 'กู้คืนแล้ว จาก ' + r.name + '\nข้อมูลก่อนกู้คืนเก็บไว้ที่ ' + r.before : 'กู้คืนไม่สำเร็จ: ' + r.error);
}
