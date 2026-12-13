// ─────────────────────────────────────────────────────────────────────────────
// Excel line list of scans (P, 11 Dec 2026). From the scan list, "ส่งออก Excel" builds an .xlsx on the phone:
// one row per scan with its result, plate check and reported offenses, and up to 4 photos embedded beside each row.
// Where a photo has a real web address (live system, Google Drive), the row also links to it.
// The file can then be shared through the phone's share sheet (LINE, Mail, Drive, AirDrop and so on) or saved.
// ExcelJS (MIT license, vendor/exceljs-4.4.0.min.js) loads only when someone exports, so the app stays light.
// ─────────────────────────────────────────────────────────────────────────────
const LIB = 'vendor/exceljs-4.4.0.min.js';
let loading = null;
const loadLib = () => window.ExcelJS ? Promise.resolve() : (loading = loading || new Promise((res, rej) => {
  const sc = document.createElement('script'); sc.src = LIB; sc.onload = res; sc.onerror = () => { loading = null; rej(new Error('lib')); }; document.head.appendChild(sc);
}));

// Shrinks a photo for the sheet (longest side 480 px) so a file with many scans stays small enough to send.
const thumb = src => new Promise(res => {
  const im = new Image();
  im.onload = () => { const s = Math.min(1, 480 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res({ data: c.toDataURL('image/jpeg', 0.7), w: c.width, h: c.height }); };
  im.onerror = () => res(null); im.src = src;
});

const RESULT_TEXT = r => r.result === 'ผ่าน' && (r.plate_result === 'ไม่ตรง' || r.violation_ids) ? 'ป้ายใช้ได้ · มีเรื่องแจ้ง' : r.result;

export async function buildScanWorkbook(rows, title) {
  await loadLib();
  const wb = new window.ExcelJS.Workbook(); wb.creator = 'ทะเบียนป้ายจอดรถ'; wb.created = new Date();
  const ws = wb.addWorksheet('รายการสแกน', { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = [
    ['scan_id', 'เลขที่การสแกน', 11], ['datetime', 'วัน-เวลา', 19], ['serial', 'เลขป้าย', 9], ['room_no', 'เลขห้อง', 8], ['address_no', 'บ้านเลขที่', 9],
    ['result', 'ผล', 14], ['result_text', 'ข้อความที่แสดง', 30], ['tag_status', 'สถานะในทะเบียน', 12], ['registered_plate', 'ทะเบียนที่ลงไว้', 14],
    ['plate_result', 'ตรวจทะเบียน', 11], ['seen_plate', 'ทะเบียนที่พบ', 13], ['read_plate', 'ระบบอ่านได้', 13], ['read_method', 'ได้ทะเบียนจาก', 13], ['skip_reason', 'เหตุที่ไม่ได้ตรวจ', 15], ['violation_ids', 'เลขที่การกระทำผิด', 13], ['violation_types', 'ประเภทการกระทำผิด', 28],
    ['violation_notes', 'รายละเอียด', 34], ['resolved', 'ปิดเรื่องแล้ว', 9], ['source', 'วิธี', 11], ['scanned_by', 'ผู้สแกน', 14], ['role', 'บทบาท', 9],
    ['photo_count', 'จำนวนรูป', 8], ['photo_links', 'ลิงก์รูป', 12],
  ];
  const PHOTO_COLS = 4, PW = 160, PH = 120;
  ws.columns = cols.map(([key, header, width]) => ({ key, header, width })).concat(Array.from({ length: PHOTO_COLS }, (_, i) => ({ key: 'p' + i, header: 'รูป ' + (i + 1), width: 23 })));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C2340' } };
  ws.getRow(1).alignment = { vertical: 'middle', wrapText: true }; ws.getRow(1).height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length + PHOTO_COLS } };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const links = (r.photo_urls || []).filter(u => /^https:\/\//.test(u) && !/\/d\/test/.test(u));
    const row = ws.addRow({ ...r, result: RESULT_TEXT(r), photo_count: (r.photo_urls || []).length || '', photo_links: links.length ? { text: 'เปิดรูป (' + links.length + ')', hyperlink: links[0] } : '' });
    row.alignment = { vertical: 'top', wrapText: true };
    const bad = r.result !== 'ผ่าน', issue = r.plate_result === 'ไม่ตรง' || r.violation_ids;
    row.getCell('result').font = { bold: true, color: { argb: bad ? 'FFB3261E' : issue ? 'FF9A5B00' : 'FF1B7F3B' } };
    if (links.length > 1) row.getCell('violation_notes').note = 'ลิงก์รูปทั้งหมด:\n' + links.join('\n');
    const photos = (await Promise.all((r.photos || []).filter(Boolean).map(thumb))).filter(Boolean);
    if (photos.length) row.height = PH * 0.75 + 6;
    photos.forEach((p, k) => {
      const id = wb.addImage({ base64: p.data, extension: 'jpeg' });
      const s = Math.min(PW / p.w, PH / p.h);
      ws.addImage(id, { tl: { col: cols.length + k + 0.05, row: row.number - 1 + 0.05 }, ext: { width: Math.round(p.w * s), height: Math.round(p.h * s) }, editAs: 'oneCell' });
    });
  }
  const info = wb.addWorksheet('ข้อมูลไฟล์');
  info.addRows([['ไฟล์', title], ['สร้างเมื่อ', new Date().toLocaleString('th-TH')], ['จำนวนการสแกน', rows.length], ['หมายเหตุ', 'รูปในชีตเป็นรูปย่อ แตะลิงก์รูปเพื่อดูรูปเต็ม (เฉพาะระบบจริง)']]);
  info.getColumn(1).width = 16; info.getColumn(2).width = 60;
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
