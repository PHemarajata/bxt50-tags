// Checks the backup and restore code (mock/apps-script.gs, v6) in Node against the stand-in Google services.
// No real data: it builds a tiny register, backs it up, changes it, restores, and checks every step.
// Run: node test/tools/backup-check.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const { loadScript } = require('../mock/gas-shim.js');
const src = fs.readFileSync(path.join(__dirname, '../mock/apps-script.gs'), 'utf8');
const props = { WRITE_KEY: 'check-only', PHOTO_FOLDER_ID: 'test' };
const env = loadScript(src, { state: { sheets: [{ name: 'Tags', data: [['serial', 'room_no', 'tag_status', 'vehicle_photo'], ['เลข', 'ห้อง', 'สถานะ', 'รูป']] }, { name: 'Violations', data: [['violation_id', 'serial', 'photos'], ['เลขที่', 'ป้าย', 'รูป']] }] }, props });
const S = env.services, ss = env.ss;
env.api.setup();
let r = env.call('bootstrap', { name: 'Office test', new_pin: '2222' }); assert(r.ok, JSON.stringify(r));
const login = pin => env.call('login', { pin }).token;
const tok = login('2222');
r = env.call('addUser', { token: tok, pin: '2222', name: 'Committee test', role: 'committee', new_pin: '3333' });
// A photo in the photo folder, linked from a tag and a violation.
const photo = S.DriveApp.getFolderById('test').createFile(S.Utilities.newBlob([1, 2, 3], 'image/jpeg', 'p.jpg'));
const tags = ss.getSheetByName('Tags');
tags.appendRow(['CO001', '303', 'ใช้งาน', photo.getUrl()]); tags.appendRow(['CO002', '304', 'ใช้งาน', '']);
ss.getSheetByName('Violations').appendRow(['V1', 'CO001', photo.getUrl()]);

// Turn on: trigger made, first backup taken with data, photos and code.
const first = env.api.setupBackups();
assert.deepStrictEqual(first.errors, []);
assert.deepStrictEqual(env.triggers, ['dailyBackup']);
assert.strictEqual(first.photos.copied, 1); assert.strictEqual(first.code.saved, true);
const desc = JSON.parse(S.DriveApp.getFileById(first.data.id).getDescription());
assert(desc.props.indexOf('WRITE_KEY') >= 0, 'property names listed');
assert(JSON.stringify(desc).indexOf('check-only') < 0, 'WRITE_KEY value never in the backup');
const copySs = S.SpreadsheetApp.openById(first.data.id);
assert(JSON.stringify(copySs.toJSON()).indexOf('check-only') < 0, 'WRITE_KEY value not in the copied tabs');
assert.deepStrictEqual(copySs.getSheets().map(s => s.getName()).sort(), ss.getSheets().map(s => s.getName()).filter(n => n !== 'Import report').sort());
// Nightly run again: no new photo copies, no new code zip (main unchanged).
const second = env.api.dailyBackup();
assert.strictEqual(second.photos.copied, 0); assert.strictEqual(second.code.saved, false);

// Committee sees the list, cannot back up or restore. Guards see nothing.
const ctok = login('3333');
r = env.call('backupList', { token: ctok }); assert(r.ok && r.backups.length === 2, JSON.stringify(r).slice(0, 200));
assert.strictEqual(r.backups[0].kind, 'daily'); assert.strictEqual(r.now.Tags, 2);
r = env.call('backupNow', { token: ctok, pin: '3333', client: 'desk' }); assert(!r.ok);
r = env.call('backupRestore', { token: ctok, pin: '3333', client: 'desk', id: first.data.id }); assert(!r.ok);
// The office needs the desktop page and its PIN.
r = env.call('backupNow', { token: tok, pin: '2222' }); assert.strictEqual(r.error, 'desk only');
r = env.call('backupNow', { token: tok, pin: '9999', client: 'desk' }); assert.strictEqual(r.error, 'pin');
r = env.call('backupNow', { token: tok, pin: '2222', client: 'desk' }); assert(r.ok && r.backup.kind === 'manual', JSON.stringify(r));

// Damage: a tag changed, a tag row gone, a new staff PIN set, and the photo deleted for good from Drive.
tags.getRange(3, 3).setValue('สูญหาย'); tags.deleteRow(4);
r = env.call('setPin', { token: tok, pin: '2222', user_id: env.call('listUsers', { token: tok }).users.find(u => u.role === 'committee').user_id, new_pin: '4444' }); assert(r.ok, JSON.stringify(r));
delete env.files[photo.getId()];
// A restore from a file outside the backup folder is refused.
r = env.call('backupRestore', { token: tok, pin: '2222', client: 'desk', id: photo.getId() }); assert(!r.ok);
const other = S.SpreadsheetApp.create('not a backup');
r = env.call('backupRestore', { token: tok, pin: '2222', client: 'desk', id: other.getId() }); assert(!r.ok);

r = env.call('backupRestore', { token: tok, pin: '2222', client: 'desk', id: first.data.id });
assert(r.ok, JSON.stringify(r));
assert(r.kept.indexOf('Users') >= 0 && r.kept.indexOf('Access') >= 0, 'Users and Access kept');
assert.strictEqual(r.photos.copied, 1);
const t = env.api.readTab('Tags');
assert.strictEqual(t.length, 2); assert.strictEqual(t[0].tag_status, 'ใช้งาน');
const newId = t[0].vehicle_photo.match(/\/d\/([-\w]+)/)[1];
assert(newId !== photo.getId() && env.files[newId], 'photo copied back and relinked');
assert(String(ss.getSheetByName('Violations').getRange(3, 3).getValue()).indexOf(newId) >= 0, 'violation photo relinked too');
assert(login('4444'), 'new PIN still works after the restore');
const log = ss.getSheetByName('Access').data.map(a => a[4]);
assert(log.indexOf('restore_backup') >= 0 && log.indexOf('backup') >= 0);

// Undo: restore the "ก่อนกู้คืน" backup made just before, and the damaged state comes back.
const list = env.call('backupList', { token: tok }).backups;
const before = list.find(b => b.kind === 'before'); assert(before);
r = env.call('backupRestore', { token: tok, pin: '2222', client: 'desk', id: before.id }); assert(r.ok);
assert.strictEqual(env.api.readTab('Tags')[0].tag_status, 'สูญหาย');
assert.strictEqual(env.api.readTab('Tags').length, 1);

// Pruning: 30 days kept, then the first of each month for 12 months, the newest always kept.
const data = env.api.backupSub('data'), day = 86400000, now = Date.now();
Object.keys(env.files).forEach(k => { if (env.files[k].parents && env.files[k].parents[0] === data.getId()) env.files[k].trashed = true; });
const made = [];
for (let i = 0; i < 420; i++) { const f = S.SpreadsheetApp.create('d' + i); const e = env.files[f.getId()]; e.parents = [data.getId()]; e.created = now - i * day; made.push(e); }
env.api.pruneBackups(data);
const kept = made.filter(e => !e.trashed);
assert(made.slice(0, 30).every(e => !e.trashed), 'last 30 days kept');
const old = kept.filter(e => now - e.created > 30 * day).length;
assert(old >= 10 && old <= 13, 'about one a month for 12 months, kept ' + old);
console.log('backup check passed · monthly kept', old);
