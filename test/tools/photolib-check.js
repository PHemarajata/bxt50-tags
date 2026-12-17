// Checks the photo library code (mock/apps-script.gs, test v10) in Node against the stand-in Google services.
// No real data: it builds a tiny register, sends photos from a guard and a committee member, then attaches,
// clears and removes them as the office. Run: node test/tools/photolib-check.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const { loadScript } = require('../mock/gas-shim.js');
const src = fs.readFileSync(path.join(__dirname, '../mock/apps-script.gs'), 'utf8');
const env = loadScript(src, { state: { sheets: [{ name: 'Tags', data: [['serial', 'room_no', 'tag_status', 'vehicle_photo', 'updated_at', 'updated_by'], ['เลข', 'ห้อง', 'สถานะ', 'รูป', 'แก้ไข', 'โดย']] }, { name: 'Violations', data: [['violation_id', 'serial', 'photos'], ['เลขที่', 'ป้าย', 'รูป']] }] },
  props: { WRITE_KEY: 'check-only', PHOTO_FOLDER_ID: 'test' } });
env.api.setup();
let r = env.call('bootstrap', { name: 'Office test', new_pin: '2222' }); assert(r.ok, JSON.stringify(r));
const login = pin => env.call('login', { pin }).token;
const tok = login('2222');
assert(env.call('addUser', { token: tok, pin: '2222', name: 'Guard test', role: 'guard', new_pin: '1111' }).ok);
assert(env.call('addUser', { token: tok, pin: '2222', name: 'Committee test', role: 'committee', new_pin: '3333' }).ok);
const gtok = login('1111'), ctok = login('3333');
const tags = env.ss.getSheetByName('Tags');
tags.appendRow(['OR014', '', 'ยังไม่ออก', '', '', '']);
const b64 = 'AQID';

// Any scanner user sends photos: a guard and a committee member. Kind is required, 6 at most.
r = env.call('addLibPhotos', { token: gtok, photos: [{ b64, thumb_b64: b64, kind: 'รถทั้งคัน' }, { b64, thumb_b64: b64, kind: 'ทะเบียนรถ' }, { b64, kind: 'ป้ายแบบเก่า' }], plate: ' 1กข  1234 ', room_no: 'ห้อง 303', serial_seen: 'co-087' });
assert(r.ok, JSON.stringify(r)); assert.deepStrictEqual(r.photo_ids, ['PH00001', 'PH00002', 'PH00003']);
r = env.call('addLibPhotos', { token: ctok, photos: [{ b64, kind: 'อื่น ๆ' }] }); assert(r.ok && r.photo_ids[0] === 'PH00004', JSON.stringify(r));
assert(!env.call('addLibPhotos', { token: gtok, photos: [{ b64, kind: 'อะไรก็ได้' }] }).ok, 'unknown kind refused');
assert(!env.call('addLibPhotos', { token: gtok, photos: Array(7).fill({ b64, kind: 'อื่น ๆ' }) }).ok, 'more than 6 refused');
assert(!env.call('addLibPhotos', { photos: [{ b64, kind: 'อื่น ๆ' }] }).ok, 'needs a sign-in');

// Guards cannot browse. The committee and the office can.
assert.strictEqual(env.call('libPhotos', { token: gtok }).error, 'office only');
r = env.call('libPhotos', { token: ctok }); assert(r.ok && r.photos.length === 4, JSON.stringify(r).slice(0, 300));
assert.strictEqual(r.photos[0].photo_id, 'PH00004', 'newest first');
const p1 = r.photos.find(p => p.photo_id === 'PH00001');
assert.strictEqual(p1.plate, '1กข 1234'); assert.strictEqual(p1.room_no, '303'); assert.strictEqual(p1.serial_seen, 'CO087'); assert.strictEqual(p1.set_id, 'PH00001');
assert.strictEqual(r.photos.find(p => p.photo_id === 'PH00003').set_id, 'PH00001', 'one set per send');
assert.strictEqual(p1.role, 'guard'); assert(p1.has_thumb); assert(!r.photos.find(p => p.photo_id === 'PH00003').has_thumb);
assert.deepStrictEqual(r.fields.map(f => f.k), ['vehicle_photo', 'plate_photo', 'old_tag_photo']);
r = env.call('libThumbs', { token: ctok, ids: ['PH00001', 'PH00003'] }); assert(r.ok && /^data:image\/jpeg;base64,/.test(r.thumbs.PH00001) && r.thumbs.PH00003, JSON.stringify(r).slice(0, 200));
r = env.call('libPhoto', { token: ctok, photo_id: 'PH00002' }); assert(r.ok && r.data, JSON.stringify(r).slice(0, 200));

// Only the office, on the desktop page with its PIN, attaches. The committee is read-only.
const att = (t, o) => env.call('attachLibPhoto', Object.assign({ token: t, client: 'desk' }, o));
assert.strictEqual(att(ctok, { pin: '3333', serial: 'OR014', field: 'plate_photo', photo_id: 'PH00002' }).error, 'office only');
assert.strictEqual(env.call('attachLibPhoto', { token: tok, pin: '2222', serial: 'OR014', field: 'plate_photo', photo_id: 'PH00002' }).error, 'desk only');
assert.strictEqual(att(tok, { pin: '9999', serial: 'OR014', field: 'plate_photo', photo_id: 'PH00002' }).error, 'pin');
assert(!att(tok, { pin: '2222', serial: 'OR014', field: 'notes', photo_id: 'PH00002' }).ok, 'only photo fields');
assert(!att(tok, { pin: '2222', serial: 'XX999', field: 'plate_photo', photo_id: 'PH00002' }).ok, 'unknown serial');
for (const [field, id] of [['vehicle_photo', 'PH00001'], ['plate_photo', 'PH00002'], ['old_tag_photo', 'PH00003']]) {
  r = att(tok, { pin: '2222', serial: 'OR014', field, photo_id: id }); assert(r.ok, JSON.stringify(r));
}
let t = env.api.readTab('Tags').find(x => x.serial === 'OR014');
assert(t.plate_photo && t.old_tag_photo && t.vehicle_photo, JSON.stringify(t)); assert(/Office test/.test(t.updated_by));
r = env.call('libPhotos', { token: tok });
assert.deepStrictEqual(r.photos.find(p => p.photo_id === 'PH00002').used, [{ serial: 'OR014', field: 'plate_photo' }]);
// The ป้าย's own photo boxes: the small copy when the photo came from the library, the full photo otherwise.
r = env.call('photo', { token: tok, serial: 'OR014', field: 'plate_photo', small: true }); assert(r.ok && r.photo_id === 'PH00002', JSON.stringify(r).slice(0, 200));
r = env.call('photo', { token: tok, serial: 'OR014', field: 'old_tag_photo', small: true }); assert(r.ok && r.photo_id === 'PH00003' && r.data, 'no small copy: full photo');
r = env.call('photo', { token: tok, serial: 'OR014' }); assert(r.ok && r.data, 'the old photo call still works');
// Clearing a box.
r = att(tok, { pin: '2222', serial: 'OR014', field: 'old_tag_photo', clear: true }); assert(r.ok, JSON.stringify(r));
t = env.api.readTab('Tags').find(x => x.serial === 'OR014'); assert.strictEqual(t.old_tag_photo, '');

// Removing: office only, a reason from the list and the PIN typed again. The photo stays on the ป้าย it was put on.
const rm = (o) => env.call('removeLibPhoto', Object.assign({ token: tok, pin: '2222', client: 'desk', photo_id: 'PH00002' }, o));
assert.strictEqual(env.call('removeLibPhoto', { token: ctok, pin: '3333', client: 'desk', photo_id: 'PH00002', reason: 'ซ้ำกับรูปอื่น', confirm_pin: '3333' }).error, 'office only');
assert.strictEqual(rm({ reason: 'ซ้ำกับรูปอื่น' }).error, 'confirm_pin');
assert(!rm({ reason: 'อะไรก็ได้', confirm_pin: '2222' }).ok, 'reason from the list');
r = rm({ reason: 'ซ้ำกับรูปอื่น', confirm_pin: '2222' }); assert(r.ok, JSON.stringify(r));
assert(!rm({ reason: 'ซ้ำกับรูปอื่น', confirm_pin: '2222' }).ok, 'already removed');
r = env.call('libPhotos', { token: tok }); assert(r.photos.length === 3 && !r.photos.some(p => p.photo_id === 'PH00002'), 'removed photo leaves the list');
t = env.api.readTab('Tags').find(x => x.serial === 'OR014'); assert(t.plate_photo, 'still on the ป้าย');
// Every step is in the Access log.
const ash = env.ss.getSheetByName('Access'), acts = ash.getRange(3, 5, ash.getLastRow() - 2, 1).getValues().map(r => r[0]);
['library_add', 'attach_photo', 'detach_photo', 'remove', 'view_photo'].forEach(a => assert(acts.indexOf(a) >= 0, 'logged ' + a));
console.log('photo library checks passed');
