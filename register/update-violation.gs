/**
 * updateViolation: lets the juristic office close or edit one row in the Violations tab.
 * Called by app/vio-edit.js with:
 *   { key, token, action: 'updateViolation', violation_id: 'V0002', serial: 'CO002', pin: '1234',
 *     fields: { type, notes, datetime, reported_by, resolved, close_note } }
 * Returns { ok: true, violation_id, row } or { ok: false, error: 'office only' | 'pin' | 'not found' | 'session' | ... }
 *
 * HOW TO ADD IT (the main script is not in this repo, so two lines must be connected by hand):
 *   1. Paste this whole file below the existing code in apps-script.gs.
 *   2. In doPost, next to the line that handles 'addViolation', add:
 *        if (body.action === 'updateViolation') return out_(updateViolation_(body, user));
 *      using the same names that the 'addViolation' line uses for the reply helper (out_ here)
 *      and for the signed-in user, after the same session and PIN checks addViolation gets.
 *   3. Deploy → Manage deployments → edit → New version. The URL stays the same.
 *
 * GUESSES (check against the real script):
 *   - `user` has .role ('office' | 'committee' | 'guard'), .name and .user_id, and the PIN in body.pin
 *     has already been checked against that user, as for addViolation.
 *   - The tab is named 'Violations' and has a header row of English keys that includes violation_id.
 *     If the row under it holds Thai labels (like the Tags tab), new columns get a Thai label there too.
 *   - Five columns are added at the right end the first time they are needed:
 *     close_note, closed_by, closed_at, updated_by, updated_at.
 */
var VIO_TAB_ = 'Violations';
var VIO_EDITABLE_ = ['type', 'notes', 'datetime', 'reported_by', 'resolved', 'close_note'];
var VIO_EXTRA_ = { close_note: 'บันทึกการปิดเรื่อง', closed_by: 'ปิดเรื่องโดย', closed_at: 'วันที่ปิดเรื่อง', updated_by: 'แก้ไขล่าสุดโดย', updated_at: 'แก้ไขล่าสุดเมื่อ' };
var VIO_MONTHS_ = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];

function updateViolation_(body, user) {
  if (!user || user.role !== 'office') return { ok: false, error: 'office only' };
  var id = String(body.violation_id || '').trim();
  var f = body.fields || {};
  if (!id) return { ok: false, error: 'missing violation_id' };

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName(VIO_TAB_);
    if (!sh) return { ok: false, error: 'no ' + VIO_TAB_ + ' tab' };

    // Find the header row (the one with violation_id) in the first three rows.
    var top = sh.getRange(1, 1, Math.min(3, sh.getLastRow()), sh.getLastColumn()).getValues();
    var hr = -1;
    for (var i = 0; i < top.length; i++) if (top[i].map(String).indexOf('violation_id') >= 0) { hr = i; break; }
    if (hr < 0) return { ok: false, error: 'violation_id column not found' };
    var headers = top[hr].map(function (h) { return String(h).trim(); });
    var idCol = headers.indexOf('violation_id');
    var labelRow = (hr + 1 < top.length && !/^V\d+/.test(String(top[hr + 1][idCol]))) ? hr + 2 : 0;

    // Add any missing audit columns at the right end.
    Object.keys(VIO_EXTRA_).forEach(function (k) {
      if (headers.indexOf(k) >= 0) return;
      var c = headers.length + 1;
      sh.getRange(hr + 1, c).setValue(k);
      if (labelRow) sh.getRange(labelRow, c).setValue(VIO_EXTRA_[k]);
      headers.push(k);
    });

    // Find the row by violation_id.
    var first = (labelRow || hr + 1) + 1;
    if (sh.getLastRow() < first) return { ok: false, error: 'not found' };
    var ids = sh.getRange(first, idCol + 1, sh.getLastRow() - first + 1, 1).getValues();
    var r = -1;
    for (var j = 0; j < ids.length; j++) if (String(ids[j][0]).trim() === id) { r = first + j; break; }
    if (r < 0) return { ok: false, error: 'not found' };

    var row = sh.getRange(r, 1, 1, headers.length).getValues()[0];
    var col = function (k) { return headers.indexOf(k); };
    if (body.serial && col('serial') >= 0 && String(row[col('serial')]).trim() !== String(body.serial).trim()) return { ok: false, error: 'not found' };

    var isYes = function (v) { return /^(ใช่|yes|y|true|1)$/i.test(String(v || '').trim()); };
    var wasOpen = !isYes(row[col('resolved')]);
    var cur = function (k) { return f[k] !== undefined ? String(f[k]) : String(col(k) >= 0 ? row[col(k)] : ''); };
    if (/^อื่น/.test(cur('type')) && !cur('notes').trim()) return { ok: false, error: 'กรุณาระบุรายละเอียดสำหรับ "อื่น ๆ"' };
    if (wasOpen && isYes(cur('resolved')) && !cur('close_note').trim()) return { ok: false, error: 'กรุณาบันทึกการปิดเรื่อง' };

    // Write only the cells that change, so dates, formulas and other columns in the row are left alone.
    // The app sends only the fields the office changed.
    var put = {};
    VIO_EDITABLE_.forEach(function (k) { if (col(k) >= 0 && f[k] !== undefined) put[k] = String(f[k]).trim(); });
    var stamp = vioThaiNow_();
    var who = user.name || user.user_id || '';
    var resolvedNow = put.resolved !== undefined ? isYes(put.resolved) : !wasOpen;
    if (wasOpen && resolvedNow) { put.closed_by = who; put.closed_at = stamp; }
    if (!wasOpen && !resolvedNow) { put.closed_by = ''; put.closed_at = ''; } // reopened
    put.updated_by = who;
    put.updated_at = stamp;
    Object.keys(put).forEach(function (k) { sh.getRange(r, col(k) + 1).setValue(put[k]); });
    return { ok: true, violation_id: id, row: r };
  } finally {
    lock.releaseLock();
  }
}

// "5 ธ.ค. 69 19:05" in Bangkok time, the same style the app uses for violation dates.
function vioThaiNow_() {
  var tz = 'Asia/Bangkok', d = new Date();
  var day = +Utilities.formatDate(d, tz, 'd'), m = +Utilities.formatDate(d, tz, 'M'), y = +Utilities.formatDate(d, tz, 'yyyy') + 543;
  return day + ' ' + VIO_MONTHS_[m - 1] + ' ' + String(y).slice(2) + ' ' + Utilities.formatDate(d, tz, 'HH:mm');
}
