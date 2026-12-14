// Tenant ป้าย ending soon (P, 14 Dec 2026: "and then tenant ending soon tag."). Test site build 46. Office page tab
// "ป้ายผู้เช่าใกล้หมด" lists tenant ป้าย (CR, MR) still in use or waiting to be picked up, in three groups:
//   หมดอายุแล้ว       the end date has passed but the ป้าย still reads ใช้งาน or รอรับ
//   หมดภายใน 30 วัน    ends within the next 30 days
//   ไม่มีวันหมดอายุ     neither the ป้าย's วันหมดอายุป้าย nor the unit's สิ้นสุดสัญญาเช่า is filled in. Guard phones
//                     treat these as good until the end of the ป้าย year, so a tenant who moved out keeps parking.
// Guard phones read only the ป้าย's วันหมดอายุป้าย. A row whose date comes from the lease says so, so the office can
// copy the date onto the ป้าย.
// The end date is the earlier of the ป้าย's วันหมดอายุป้าย and the unit's สิ้นสุดสัญญาเช่า, so a lease that ends
// before the ป้าย still shows. When both are filled in and differ, the row says so. Each row opens the unit, where the office extends or ends the ป้าย.
export const SOON_DAYS = 30;
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTHS_LONG = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const NOT_HELD = ['ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว', 'หมดอายุ', ''];

// "31 ธ.ค. 69", "7 พ.ค. 2570", "31 ธันวาคม 2569". Returns a Date at midnight, or null.
export function thaiDate(s) {
  const m = String(s || '').trim().replace(/\s+/g, ' ').match(/^(\d{1,2}) ?([ก-๙.]+) ?(\d{2,4})/);
  if (!m) return null;
  let mo = MONTHS.indexOf(m[2]); if (mo < 0) mo = MONTHS_LONG.indexOf(m[2]); if (mo < 0) mo = MONTHS.indexOf(m[2] + '.');
  if (mo < 0) return null;
  let y = +m[3]; if (y < 100) y += 2500; if (y > 2400) y -= 543;
  const d = new Date(y, mo, +m[1]); return isNaN(d) ? null : d;
}

export function endingList(data, now = new Date()) {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const units = {}; (data.units || []).forEach(u => { units[u.room_no] = u; });
  const rows = (data.tags || []).filter(t => t.room_no && ['CR', 'MR'].indexOf(String(t.serial || '').slice(0, 2)) >= 0 && NOT_HELD.indexOf((t.tag_status || '').trim()) < 0).map(t => {
    const u = units[t.room_no] || { room_no: t.room_no };
    const tagEnd = thaiDate(t.expiry_date), leaseEnd = thaiDate(u.lease_end);
    const end = tagEnd && leaseEnd ? (leaseEnd < tagEnd ? leaseEnd : tagEnd) : tagEnd || leaseEnd;
    const days = end ? Math.round((end - today) / 86400000) : null;
    const group = !end ? 'none' : days < 0 ? 'past' : days <= SOON_DAYS ? 'soon' : '';
    const differ = tagEnd && leaseEnd && +tagEnd !== +leaseEnd;
    return { t, u, end, days, group, differ, from: end && end === tagEnd ? 'ป้าย' : end ? 'สัญญาเช่า' : '' };
  }).filter(r => r.group);
  rows.sort((a, b) => (a.end ? +a.end : Infinity) - (b.end ? +b.end : Infinity));
  return rows;
}
