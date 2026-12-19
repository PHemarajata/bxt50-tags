// Fewer typing mistakes when the office types a plate (P, 14 Dec 2026: "Fewer typing mistakes and dup plate warning
// for registration"). Test site build 45. Used by desk.js wherever a plate is typed: a ป้าย, a new ป้าย, and a plate
// in a unit's plate history.
//   Province: picked from the list of 77 provinces (the box still takes typing, and the list narrows as you type).
//     Common short forms are put right (กทม → กรุงเทพมหานคร).
//   Format: หมวดอักษร is an optional digit and 1 to 3 Thai letters (1กข, กข), เลขทะเบียน is 1 to 4 digits.
//     Thai digits are changed to 0-9 and spaces and dashes are dropped as you type.
//   Duplicate: a plate already on a ป้าย in use, or in another unit's plate history (not one marked เลิกใช้แล้ว), is
//     named with its unit and room.
// These are warnings. Saving still works, after one more "บันทึกทั้งที่มีคำเตือน" tap, because a car can really move
// between units and the office knows more than the list does.

export const PROVINCES = ['กรุงเทพมหานคร', 'กระบี่', 'กาญจนบุรี', 'กาฬสินธุ์', 'กำแพงเพชร', 'ขอนแก่น', 'จันทบุรี', 'ฉะเชิงเทรา', 'ชลบุรี', 'ชัยนาท',
  'ชัยภูมิ', 'ชุมพร', 'เชียงราย', 'เชียงใหม่', 'ตรัง', 'ตราด', 'ตาก', 'นครนายก', 'นครปฐม', 'นครพนม', 'นครราชสีมา', 'นครศรีธรรมราช', 'นครสวรรค์',
  'นนทบุรี', 'นราธิวาส', 'น่าน', 'บึงกาฬ', 'บุรีรัมย์', 'ปทุมธานี', 'ประจวบคีรีขันธ์', 'ปราจีนบุรี', 'ปัตตานี', 'พระนครศรีอยุธยา', 'พะเยา', 'พังงา',
  'พัทลุง', 'พิจิตร', 'พิษณุโลก', 'เพชรบุรี', 'เพชรบูรณ์', 'แพร่', 'ภูเก็ต', 'มหาสารคาม', 'มุกดาหาร', 'แม่ฮ่องสอน', 'ยโสธร', 'ยะลา', 'ร้อยเอ็ด',
  'ระนอง', 'ระยอง', 'ราชบุรี', 'ลพบุรี', 'ลำปาง', 'ลำพูน', 'เลย', 'ศรีสะเกษ', 'สกลนคร', 'สงขลา', 'สตูล', 'สมุทรปราการ', 'สมุทรสงคราม', 'สมุทรสาคร',
  'สระแก้ว', 'สระบุรี', 'สิงห์บุรี', 'สุโขทัย', 'สุพรรณบุรี', 'สุราษฎร์ธานี', 'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อ่างทอง', 'อำนาจเจริญ',
  'อุดรธานี', 'อุตรดิตถ์', 'อุทัยธานี', 'อุบลราชธานี'];
const SHORT = { 'กทม': 'กรุงเทพมหานคร', 'กทม.': 'กรุงเทพมหานคร', 'กรุงเทพ': 'กรุงเทพมหานคร', 'กรุงเทพฯ': 'กรุงเทพมหานคร', 'อยุธยา': 'พระนครศรีอยุธยา', 'โคราช': 'นครราชสีมา' };

const thDigits = s => String(s || '').replace(/[๐-๙]/g, d => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d));
// Clean a typed plate part: Thai digits to 0-9, no spaces, dashes or dots.
export const cleanLetters = s => thDigits(s).replace(/[\s.\-]/g, '');
export const cleanNumber = s => thDigits(s).replace(/[\s.\-]/g, '');
export const cleanProvince = s => { const t = String(s || '').trim(); return SHORT[t] || t; };
const key = (l, n) => cleanLetters(l) + '|' + String(+cleanNumber(n) || cleanNumber(n));

// f: { plate_letters, plate_number, plate_province }. here: { room_no, serial, row } of the record being saved.
// data: the desk data (tags, plates, units). Returns warnings in plain Thai.
export function plateWarnings(f, data, here, unitLabel) {
  const out = [];
  const l = cleanLetters(f.plate_letters), n = cleanNumber(f.plate_number), p = String(f.plate_province || '').trim();
  if (!l && !n) return out;
  if (l && !/^[0-9]?[ก-ฮ]{1,3}$/.test(l)) out.push('หมวดอักษร "' + l + '" ไม่ใช่รูปแบบทะเบียน (ตัวเลขได้ 1 ตัว ตามด้วยอักษรไทย 1 ถึง 3 ตัว เช่น 1กข)');
  if (n && !/^[0-9]{1,4}$/.test(n)) out.push('เลขทะเบียน "' + n + '" ต้องเป็นตัวเลข 1 ถึง 4 หลัก');
  if (l && !n) out.push('ยังไม่มีเลขทะเบียน');
  if (n && !l) out.push('ยังไม่มีหมวดอักษร');
  if (p && PROVINCES.indexOf(p) < 0) out.push('จังหวัด "' + p + '" ไม่อยู่ในรายชื่อ 77 จังหวัด');
  if (!l || !n) return out;
  const k = key(l, n), units = {};
  (data.units || []).forEach(u => { units[u.room_no] = u; });
  const NOT_HELD = ['ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว', ''];
  // A plate no longer in use: เลิกใช้แล้ว, or ถอดออกแล้ว on rows from before field clean-up step 4 (18 Dec 2026).
  const GONE = ['เลิกใช้แล้ว', 'ถอดออกแล้ว'];
  (data.tags || []).forEach(t => {
    if (!t.room_no || t.serial === here.serial || NOT_HELD.indexOf((t.tag_status || '').trim()) >= 0) return;
    if (key(t.plate_letters, t.plate_number) === k) out.push('ทะเบียนนี้อยู่บนป้าย ' + t.serial + ' ของ ' + unitLabel(units[t.room_no], t.room_no) + ' แล้ว');
  });
  (data.plates || []).forEach(x => {
    if ((here.row && x._row === here.row) || GONE.indexOf(x.plate_state) >= 0 || key(x.plate_letters, x.plate_number) !== k) return;
    if (x.room_no === here.room_no) { if (!here.row && !here.serial) out.push('ทะเบียนนี้มีในประวัติทะเบียนของห้องนี้แล้ว (' + (x.plate_state || 'ไม่มีสถานะ') + ')'); return; }
    out.push('ทะเบียนนี้อยู่ในประวัติทะเบียนของ ' + unitLabel(units[x.room_no], x.room_no) + ' (' + (x.plate_state || 'ไม่มีสถานะ') + ')');
  });
  return out;
}
