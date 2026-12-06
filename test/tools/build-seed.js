// Builds the test spreadsheet: runs the real apps-script.gs import on v7, then strips personal data.
const fs = require('fs');
const { loadScript } = require('../test/mock/gas-shim.js');
const [,, gsPath, v7Path, outPath] = process.argv;
const src = fs.readFileSync(gsPath, 'utf8');
const v7 = JSON.parse(fs.readFileSync(v7Path, 'utf8'));
const csv = fs.readFileSync(process.env.TAGS_CSV, 'utf8').split('\n').slice(0, 2).map(l => l.split(','));
const VIO = [['violation_id', 'serial', 'datetime', 'type', 'notes', 'reported_by', 'resolved', 'photos'],
  ['เลขที่ / ID', 'เลขป้าย / Tag', 'วัน-เวลา / Date-time', 'ประเภท / Type', 'รายละเอียด / Details', 'ผู้รายงาน / Reported by', 'ปิดเรื่องแล้ว / Resolved', 'รูปถ่าย / Photos']];
const state = { sheets: [{ name: 'Tags', data: csv }, { name: 'Violations', data: VIO }, { name: 'Registry', data: v7.Registry }, { name: 'Review', data: v7.Review }] };
const env = loadScript(src, { state, props: { WRITE_KEY: process.env.WRITE_KEY, PHOTO_FOLDER_ID: 'test' } });
env.api.setup();
env.api.importRegistry(true);
const ss = env.ss;
['Registry', 'Review', 'Import report'].forEach(n => { const s = ss.getSheetByName(n); if (s) ss.deleteSheet(s); });
fs.writeFileSync(outPath, JSON.stringify({ state: ss.toJSON(), files: env.files }));
const tags = env.api.readTab('Tags'), units = env.api.readRows('Units', 'room_no');
console.log('units', units.length, 'tags', tags.length, 'plates', env.api.readRows('Plates', 'room_no').length, 'items', env.api.readRows('OpenItems', 'item_id').length);
const arrears = new Set(units.filter(u => u.common_fee_status === 'ค้างชำระค่าส่วนกลาง').map(u => u.room_no));
const by = {}; tags.forEach(t => { const k = t.serial.slice(0, 2) + ' ' + t.tag_status + (arrears.has(t.room_no) ? ' ARREARS' : ''); (by[k] = by[k] || []).push(t.serial + '@' + t.address_no); });
Object.keys(by).sort().forEach(k => console.log(k, by[k].length, by[k].slice(0, 6).join(' ')));
