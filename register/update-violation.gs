// updateViolation: lets the juristic office close or edit one row in the Violations tab.
// Fits the live Code.gs (v3, Dec 2026): uses its headerMap, thaiNow and logAccess, and runs inside
// doPost, which already holds the script lock, checks the session and re-verifies the office PIN.
//
// HOW TO ADD IT TO Code.gs
//   1. Paste the function below at the end of Code.gs (for example after addViolation).
//   2. In doPost, add 'updateViolation' to the OFFICE list:
//        const OFFICE = ['updateTag', 'addViolation', 'updateViolation', 'listUsers', ...];
//   3. In doPost, under the addViolation line, add:
//        if (b.action === 'updateViolation') return out(updateViolation(b, s));
//   4. Deploy → Manage deployments → ✎ → Version: New → Deploy. The URL stays the same.
//
// Called by app/vio-edit.js with
//   { key, token, pin, action: 'updateViolation', violation_id: 'V0002', serial: 'CO002',
//     fields: { only the changed ones of type, notes, datetime, reported_by, resolved, close_note } }
// Returns { ok: true, violation_id, row, written } or { ok: false, error }.
//
// The first save adds these columns at the right end of Violations (English key in row 1, Thai label
// in row 2, like the other tabs): close_note, closed_by, closed_at, updated_by, updated_at.
// Each change is also written to the Access tab as action 'edit_violation' or 'close_violation'.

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
