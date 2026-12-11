// Turns the imported v7 data into the test set: strips names and phones, adds test cases, users and violations.
const fs = require('fs');
const { loadScript } = require('../mock/gas-shim.js');
const [,, gsPath, rawPath, v7Path, outPath, casesPath] = process.argv;
const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8')), v7 = JSON.parse(fs.readFileSync(v7Path, 'utf8'));
const env = loadScript(fs.readFileSync(gsPath, 'utf8'), { state: raw.state, props: { WRITE_KEY: process.env.WRITE_KEY, PHOTO_FOLDER_ID: 'test' } });
const ss = env.ss, A = env.api;
const tab = n => ss.getSheetByName(n);
const cols = n => A.headerMap(tab(n));
const pad4 = n => ('0000' + n).slice(-4);
const TH = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const thai = d => d.getDate() + ' ' + TH[d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(2);
const days = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };

// 1. Collect every real name and phone in v7, then scrub them from every cell.
const names = new Set(), phones = new Set();
const addName = s => { s = String(s || '').replace(/\s+/g, ' ').trim(); if (!s || /^(นาย|นาง|นางสาว)$/.test(s)) return; names.add(s); s.replace(/^(นางสาว|น\.ส\.?|นาย|นาง|บริษัท|Mr\.|Mrs\.|Ms\.)\s*/, '').split(' ').forEach(w => { if (w.length >= 3 && !/^(จำกัด|มหาชน|บริษัท|นาย|นาง|นางสาว|คุณ|Mr\.?|Mrs\.?|Ms\.?|Miss)$/.test(w)) names.add(w); }); };
// v8 adds owner phone (col V), tenant name (W) and tenant phone (X). Any phone-shaped number in any cell counts too.
v7.Registry.slice(4).forEach(r => { addName(r[9]); addName(r[22]); [10, 21, 23].forEach(c => String(r[c] || '').split(/[,/]/).forEach(p => { const d = p.replace(/\D/g, ''); if (d.length >= 8) phones.add(d); })); r.forEach(c => (String(c || '').match(/0\d[\d\- ]{7,11}\d/g) || []).forEach(m => { const d = m.replace(/\D/g, ''); if (d.length >= 9) phones.add(d); })); });
v7.Review.slice(4).forEach(r => addName(r[3]));
const gsText = fs.readFileSync(gsPath, 'utf8');
[...names].forEach(n => { if (n.indexOf(' ') < 0 && gsText.includes(n)) names.delete(n); }); // ordinary words such as ถาวร
const nameList = [...names].sort((a, b) => b.length - a.length);
const scrub = v => {
  if (typeof v !== 'string' || !v) return v;
  let s = v; nameList.forEach(n => { if (s.includes(n)) s = s.split(n).join('[ชื่อ]'); });
  s = s.replace(/0\d[\d\- ]{7,11}\d/g, m => (phones.has(m.replace(/\D/g, '')) || m.replace(/\D/g, '').length >= 9 ? '[เบอร์]' : m));
  phones.forEach(p => { if (s.includes(p)) s = s.split(p).join('[เบอร์]'); });
  return s;
};
ss.getSheets().forEach(sh => sh.data.forEach(row => row.forEach((v, i) => { row[i] = scrub(v); })));
tab('Access').data.length = 2;

// 2. Fake names and phones on Units. Empty stays empty, so incomplete records still look incomplete.
const U = cols('Units'), urows = tab('Units').data;
const unitRow = room => urows.find((r, i) => i >= 2 && String(r[U.room_no - 1]) === String(room));
urows.slice(2).forEach(r => {
  const g = k => String(r[U[k] - 1] || ''), set = (k, v) => { r[U[k] - 1] = v; };
  const room = g('room_no');
  if (g('owner_company')) set('owner_company', 'บริษัท ทดสอบ จำกัด');
  if (g('owner_first_name')) set('owner_first_name', 'ทดสอบ');
  if (g('owner_last_name')) set('owner_last_name', 'เจ้าของห้อง' + room);
  if (g('owner_phone')) set('owner_phone', '080-000-' + pad4(room));
  if (g('owner_phone_2')) set('owner_phone_2', '080-100-' + pad4(room));
  ['tenant_first_name', 'tenant_last_name', 'tenant_phone', 'tenant_phone_2'].forEach(k => { if (g(k)) set(k, ''); });
});

// 3. Test cases on top of the real layout.
const T = cols('Tags'), trows = tab('Tags').data;
const tagRow = s => trows.find((r, i) => i >= 2 && r[T.serial - 1] === s);
const setTag = (s, f) => { const r = tagRow(s); Object.keys(f).forEach(k => { r[T[k] - 1] = f[k]; }); };
const addTag = (s, f) => { trows.push(A.newTagRow(T, trows[0].length, s, f)); };
const next = p => { let n = 0; trows.slice(2).forEach(r => { const m = String(r[T.serial - 1]).match(new RegExp('^' + p + '(\\d{3})$')); if (m) n = Math.max(n, +m[1]); }); return p + ('00' + (n + 1)).slice(-3); };
const unitOf = s => String(tagRow(s)[T.room_no - 1]);
const addrOf = s => String(tagRow(s)[T.address_no - 1]);
const tenant = (room, leaseEnd) => { const r = unitRow(room); Object.assign(r, { [U.tenant_title - 1]: 'นางสาว', [U.tenant_first_name - 1]: 'ทดสอบ', [U.tenant_last_name - 1]: 'ผู้เช่าห้อง' + room, [U.tenant_phone - 1]: '081-000-' + pad4(room), [U.lease_end - 1]: leaseEnd }); };
const today = thai(days(0));
const cases = [];
const add = (serial, title, expect, roles) => cases.push({ serial, title, expect, roles: roles || '' });

add('CO002', 'รถยนต์เจ้าของ ปกติ', 'ป้ายใช้ได้ (สีเขียว)');
// OR on a unit that rents a second motorbike and already holds CO
const rentUnits = urows.slice(2).filter(r => r[U.common_fee_status - 1] === 'ชำระปกติ' && r[U.juristic_priority - 1] !== 'ตรวจสอบป้ายซ้ำ').map(r => String(r[U.room_no - 1]));
const v7rent = v7.Registry.slice(4).filter(r => r[13] && r[2]);
const pick = pre => v7rent.find(r => String(r[6]).startsWith(pre) && rentUnits.includes(String(r[2])));
const plateOf = raw => { const m = String(raw).replace(/\s+/g, '').match(/^(\d?[ก-ฮ]{1,3})(\d{1,4})$/); return m ? { plate_letters: m[1], plate_number: m[2], plate: m[1] + ' ' + m[2] } : {}; };
const orCo = pick('CO'), orMo = pick('MO');
const or1 = next('OR'); addTag(or1, Object.assign({ room_no: orCo[2], address_no: orCo[1], tag_status: 'ใช้งาน', vehicle_no: '2', issue_date: today, parking_rent_baht: '1000', parking_rent_start: '1 ธ.ค. 69', second_vehicle_fee_paid_through: '31 ธ.ค. 69', notes: 'ป้ายทดสอบ' }, plateOf(orCo[12])));
add(orCo[6], 'รถยนต์เจ้าของ ห้องที่เช่าจอดมอเตอร์ไซค์คันที่ 2', 'ป้ายใช้ได้');
add(or1, 'ป้ายส้ม (มอเตอร์ไซค์คันที่ 2 เช่าจอด) ห้องเดียวกับ ' + orCo[6], 'ป้ายใช้ได้ และวันที่ชำระค่าเช่าจอดถึง');
const or2 = next('OR'); addTag(or2, Object.assign({ room_no: orMo[2], address_no: orMo[1], tag_status: 'ใช้งาน', vehicle_no: '2', issue_date: today, parking_rent_baht: '1000', parking_rent_start: '1 ธ.ค. 69', second_vehicle_fee_paid_through: '31 ธ.ค. 69', notes: 'ป้ายทดสอบ' }, plateOf(orMo[12])));
add(orMo[6], 'มอเตอร์ไซค์เจ้าของ (คันแรก)', 'ป้ายใช้ได้');
add(or2, 'ป้ายส้ม ห้องเดียวกับ ' + orMo[6], 'ป้ายใช้ได้');
// 3/161: MO and OR issued but not collected yet (P, 5 Dec)
const r161 = v7.Registry.slice(4).find(r => r[1] === '3/161');
const mo161 = next('MO'), or3 = next('OR');
// v8 gives 3/161 its CO070 from the issuance ledger, so the MO is added only when the unit has no first tag yet.
if (!trows.slice(2).some(r => r[T.room_no - 1] == r161[2] && /^(CO|MO)/.test(r[T.serial - 1]))) addTag(mo161, { room_no: r161[2], address_no: '3/161', tag_status: 'รอรับ', vehicle_no: '1', notes: 'ป้ายทดสอบ' });
addTag(or3, Object.assign({ room_no: r161[2], address_no: '3/161', tag_status: 'รอรับ', vehicle_no: '2', parking_rent_baht: '1000', parking_rent_start: '1 ธ.ค. 69', notes: 'ป้ายทดสอบ' }, plateOf(r161[12])));
add(or3, 'ป้ายส้มที่ออกแล้วแต่ยังไม่มารับ (3/161)', 'รอรับป้าย (สีส้ม) ยังไม่มีสิทธิ์จอด');
// Arrears: suspended
const arrears = urows.slice(2).filter(r => r[U.common_fee_status - 1] === 'ค้างชำระค่าส่วนกลาง').map(r => String(r[U.room_no - 1]));
const susCO = trows.slice(2).find(r => String(r[T.serial - 1]).startsWith('CO') && arrears.includes(String(r[T.room_no - 1])))[T.serial - 1];
const susCR = trows.slice(2).find(r => String(r[T.serial - 1]).startsWith('CR') && arrears.includes(String(r[T.room_no - 1])));
add(susCO, 'ห้องค้างชำระค่าส่วนกลาง', 'ระงับสิทธิ์จอด (สีแดง) รปภ. ไม่เห็นเหตุผล นิติฯ และกรรมการเห็นว่าค้างชำระ');
// Not collected
const waitCO = trows.slice(2).find(r => String(r[T.serial - 1]).startsWith('CO') && r[T.tag_status - 1] === 'รอรับ')[T.serial - 1];
add(waitCO, 'ป้ายที่ออกแล้วแต่ยังไม่มารับ', 'รอรับป้าย (สีส้ม)');
// Tenants: valid, near expiry, expired
const crs = trows.slice(2).filter(r => String(r[T.serial - 1]).startsWith('CR') && !arrears.includes(String(r[T.room_no - 1])) && r[T.tag_status - 1] === 'ใช้งาน').map(r => r[T.serial - 1]);
const [crOk, crNear, crOld] = crs;
const exp = { [crOk]: thai(days(200)), [crNear]: thai(days(20)), [crOld]: thai(days(-10)) };
[crOk, crNear, crOld].forEach(s => { setTag(s, { expiry_date: exp[s], lease_end: exp[s] }); tenant(unitOf(s), exp[s]); });
if (susCR) tenant(String(susCR[T.room_no - 1]), thai(days(150)));
add(crOk, 'รถยนต์ผู้เช่า สัญญายังเหลือนาน', 'ป้ายใช้ได้ แสดงชื่อและเบอร์ผู้เช่า (ไม่ใช่ รปภ.)');
add(crNear, 'รถยนต์ผู้เช่า ใกล้หมดอายุ (อีก 20 วัน)', 'ป้ายใกล้หมดอายุ (สีเหลือง)');
add(crOld, 'รถยนต์ผู้เช่า หมดอายุแล้ว 10 วัน', 'ป้ายหมดอายุ (สีแดง)');
const mrOk = trows.slice(2).find(r => String(r[T.serial - 1]).startsWith('MR') && r[T.tag_status - 1] === 'ใช้งาน');
if (mrOk) { const e = thai(days(120)); setTag(mrOk[T.serial - 1], { expiry_date: e }); tenant(String(mrOk[T.room_no - 1]), e); add(mrOk[T.serial - 1], 'มอเตอร์ไซค์ผู้เช่า', 'ป้ายใช้ได้'); }
// Lost and cancelled
const plainCO = trows.slice(2).filter(r => String(r[T.serial - 1]).startsWith('CO') && r[T.tag_status - 1] === 'ใช้งาน' && !arrears.includes(String(r[T.room_no - 1])) && ![orCo[6], 'CO002'].includes(r[T.serial - 1])).map(r => r[T.serial - 1]);
const lost = plainCO[plainCO.length - 1], cancelled = plainCO[plainCO.length - 2];
setTag(lost, { tag_status: 'สูญหาย', notes: 'ทดสอบ: แจ้งหาย ' + today });
setTag(cancelled, { tag_status: 'ยกเลิก', notes: 'ทดสอบ: ยกเลิกป้าย ' + today });
add(lost, 'ป้ายที่แจ้งหาย', 'แจ้งหาย (สีแดง)');
add(cancelled, 'ป้ายที่ยกเลิกแล้ว', 'ยกเลิกแล้ว (สีแดง)');
// Spare tags the office can issue on the desktop page
const spareCO = next('CO'); addTag(spareCO, { tag_status: 'ยังไม่ออก', vehicle_no: '1' });
const spareOR = next('OR'); addTag(spareOR, { tag_status: 'ยังไม่ออก', vehicle_no: '2' });
add(spareCO, 'ป้ายเปล่าที่ยังไม่ได้ออก (ให้นิติฯ ลองออกป้ายบนหน้าสำนักงาน)', 'ยังไม่ออกป้าย (สีเทา)');
add(spareOR, 'ป้ายส้มเปล่าที่ยังไม่ได้ออก', 'ยังไม่ออกป้าย (สีเทา)');
cases.push({ serial: 'CO999', title: 'เลขป้ายที่ไม่มีในทะเบียน', expect: 'ไม่พบเลขป้าย CO999 ในทะเบียน', roles: '' });

// 4. Test users and violations, through the real script.
[['รปภ. ทดสอบ', 'guard', '1111'], ['นิติฯ ทดสอบ', 'office', '2222'], ['กรรมการ ทดสอบ', 'committee', '3333']].forEach(([name, role, pin]) => {
  const r = A.addUser({ name, role, new_pin: pin }, { user_id: 'setup', name: 'setup', role: 'office' }); if (!r.ok) throw new Error(JSON.stringify(r));
});
const photo = n => fs.readFileSync(__dirname + '/../out/photo' + n + '.jpg').toString('base64');
const login = env.call('login', { pin: '1111' }); if (!login.ok) throw new Error(JSON.stringify(login));
const vio = (serial, type, notes, ps) => { const r = env.call('addViolation', { token: login.token, pin: '1111', fields: { serial, type, notes, resolved: 'ไม่' }, photos_b64: ps }); if (!r.ok) throw new Error(JSON.stringify(r)); };
vio('CO002', 'จอดรถกีดขวางผู้อื่น', 'ทดสอบ: ขวางทางลาด', [photo(1), photo(2)]);
vio('CO002', 'จอดรถในช่องจอด EV โดยไม่ได้ชาร์จ', 'ทดสอบ', [photo(2), photo(3)]);
vio(susCO, 'จอดรถในที่ห้ามจอด', 'ทดสอบ', [photo(1), photo(3)]);
cases.find(c => c.serial === 'CO002').expect += ' มีประวัติทำผิด 2 ครั้ง';
tab('Access').data.length = 2;
for (const k of Object.keys(env.cache)) delete env.cache[k];

// 5. Check that no real name or phone survived.
const text = JSON.stringify(ss.toJSON());
const leftN = nameList.filter(n => n.length >= 3 && text.includes(n) && !/^(ทดสอบ|นางสาว|นาย|นาง)$/.test(n));
const leftP = [...phones].filter(p => text.replace(/\D/g, ' ').split(/\s+/).includes(p) || text.includes(p.slice(0, 3) + '-' + p.slice(3, 6) + '-' + p.slice(6)));
console.log('names left:', leftN.length, leftN.slice(0, 10), 'phones left:', leftP.length);
fs.writeFileSync(outPath, JSON.stringify({ state: ss.toJSON(), files: env.files, builtAt: new Date().toISOString() }));
fs.writeFileSync(casesPath, JSON.stringify(cases, null, 1));
console.log(cases.map(c => c.serial + '  ' + c.title).join('\n'));
