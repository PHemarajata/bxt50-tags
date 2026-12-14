# Test system (not the live app)

This folder is a separate copy of the app for trying the whole flow on a phone. It is served at
https://phemarajata.github.io/bxt50-tags/test/ and the desktop office page at `/test/office/`.

It never contacts the live Apps Script or the live Google Sheet. `config.js` points at `https://test.invalid/`,
and `mock/backend.js` catches those calls and runs the real Apps Script code (`mock/apps-script.gs`, a copy of
`register/apps-script.gs`, live version 4 of 13 Dec 2026 plus the office portal actions below, so version 5, and the backups below, version 6) inside the browser, with `mock/gas-shim.js`
standing in for SpreadsheetApp, CacheService, DriveApp and the rest. Each phone keeps its own copy of the test
data. The purple bar at the top has a button that starts the data over.

The app and office page here are a snapshot of draft PR 6 (registry desk), with one fix in `app/main.js`: the app
waits for the script check before loading, so reopening it with a saved sign-in shows the register instead of the
sample list. The live app has the same problem and needs the same fix.

Build 31 (P's wish list item 4, 14 Dec 2026) closes the last way the sample list could still appear: a saved sign-in
whose script check fails when the app reopens (no internet, script down). The app now checks once more, and if the
database still can't be reached it shows "โหลดทะเบียนไม่สำเร็จ" with an empty register, and typing or scanning a ป้าย
says the register isn't loaded instead of "ไม่พบ" or "ยังไม่ออกป้าย". To try it, tap "จำลองเน็ตหลุด" in the purple bar
(it stays on across reopening), close and reopen the app, then tap it again and press "โหลดใหม่".

## Office portal

Build 32 (P, 13 Dec 2026: "adding, deleting, editing registration and all associated data fields", a fuller page than
the phone app). `/test/office/` is now the office portal. Same PINs as the phone app: the office edits, the committee
reads everything and changes nothing, guards cannot sign in. Tabs:

- ห้องและป้าย: search by room, house number, name, phone, ป้าย or plate, with filters (resident type, has or lacks a
  ป้าย, ป้าย waiting to be picked up, arrears, open follow-ups, missing data, juristic priority). A unit opens with every
  field of the unit, its ป้าย and cars, plates on file, follow-ups, violations and its own change history. "+ เพิ่มห้อง"
  adds a unit (room and house number required, a house number already in use is refused).
- ป้ายทั้งหมด: every ป้าย with type and status filters, how many blank numbers are left of each type, and
  "เพิ่มเลขป้ายว่าง" to add the next 1 to 20 blank numbers of a type after a new print run.
- ทะเบียนในประวัติ, งานติดตาม, ความผิด: lists across all units. Violations can be closed with a note or opened again.
  New violation reports still come only from a phone, because they need a photo.
- ประวัติการแก้ไข: who changed what and when, read from the Access tab, with field names in Thai and old → new values.
- รายการที่ลบ: removed units, plates on file and follow-ups, with who removed them, when and why, and a restore button.

Nothing is deleted. Removing a unit, a plate on file or a follow-up asks for confirmation and one of the set reasons
(ทดสอบระบบ, บันทึกซ้ำ, บันทึกผิด), then marks the row removed. A unit can only be removed when it holds no ป้าย, and
its plates on file and follow-ups are removed with it (and come back with it). A ป้าย is never removed: setting its
status to ยกเลิก, คืนแล้ว or สูญหาย asks for confirmation first. A ป้าย recorded on the wrong unit can be moved to
another unit, and the script checks the rules for the new unit. Leaving a unit or a tab with unsaved changes asks first.

New script actions (office or committee, from this page only): `deskLog`, `removeDeskRecord`, `restoreDeskRecord`,
`addSerials`. `deskData` also returns violations (photo counts, no photo links) and removed rows. The page checks the
script version and, on version 4, hides removal, history and new numbers and says the script needs deploying.

To open the test office page on a computer, the computer needs the test key once. On a phone that already opens the
test site, "ส่งลิงก์ไปคอมพิวเตอร์" in the purple bar (build 33) shares or copies the office page link with that phone's
saved key, to send to the computer. The button shows only when the phone has the key.

## Backups and restore

Build 39 (P, 14 Dec 2026: "add daily backups of the entire system including all codes and databases", "with an easy
way to recover"). Script version 6, in `mock/apps-script.gs` only for now. The live script and office page are unchanged
until P says yes.

What the live script will do, once P turns it on from the Sheet menu (Tag Register → Backups: turn on daily backup):

- Every night at about 03:00 (Bangkok) it copies every tab of the register into a new Google Sheet in a private folder,
  "Bxt50 Tags สำรองข้อมูล", in the Drive of the account that turned it on. Nothing in that folder is shared. The copy is
  made tab by tab into a new Sheet, so no script code and no Script Properties go with it. `WRITE_KEY` is never copied.
  The backup's description lists the Script Property names only, with row counts and the script version.
- It copies each new photo from the photo folder once, into the same backup folder, named by the photo's file ID.
- It saves a zip of this repository (app, office portal, script source) when main has changed since the last zip.
- It keeps every backup from the last 30 days, then the first one of each month for 12 months. Older ones go to Drive's
  trash, which keeps them 30 more days. Photos are kept. The newest code zip is always kept.
- If a run fails, the สำรองข้อมูล tab shows it, and Google emails the account that owns the trigger.

The office portal has a new tab, สำรองข้อมูล. Everyone who can open the portal sees the backups, the last nightly run
and the row counts now. Only the office can press สำรองข้อมูลตอนนี้ (copies the register right away, for example before
a big change) or กู้คืน on a backup. A restore asks first, with the row counts now and in the backup side by side. Then
it backs up the register as it is now (kind ก่อนกู้คืน), and writes every tab of the chosen backup back into the same
Sheet, so the web app address, the photo folder and the phones keep working with nothing to redeploy. It does not touch
Users (staff and PINs) or Access (the change log), so a restore never brings back an old PIN or a removed staff member,
and the log keeps a line for the backup and the restore. To undo a restore, restore the ก่อนกู้คืน backup. Photos the
restored rows point to are taken out of Drive's trash, or copied back from the backup folder if they were deleted for
good, with their links updated. P can also restore from the Sheet itself (Tag Register → Backups: restore), for a day
when the web app is down.

On the test site, backups live in the phone's or computer's own test storage, next to the test photos. The first time the
test site opens, backups are turned on, and the first opening on each later day stands in for the nightly run. The code
backup saves a small stand-in file, not the repository. เริ่มข้อมูลใหม่ in the purple bar clears the backups too.

`tools/backup-check.js` runs the whole flow in Node with no real data (backup, a refused restore from outside the
folder, a committee refusal, a restore with a deleted photo, an undo, the 30-day and monthly pruning):
`node test/tools/backup-check.js`.

## Test data

Built from the v8 registry (11 Dec 2026: v7 plus the office answers and the ป้าย issuance ledger) with the real
import code: 258 units, 105 tags, the plates on file and the follow-up items. v8 has tenant names and phones in
columns V to X, and `make-test.js` scrubs those too. Owner and tenant names and every phone number are replaced with test values. Plates and unit
numbers are real, so `mock/seed.enc` is encrypted (AES-GCM). It opens only with the key at the end of the link
given to P (`#k=...`). The key is not in this repository. Never commit the workbook, `seed.json` or the key.

Test cases added on top of the real data: orange tags OR001 to OR004, spare tags to issue (CO100, OR004), and three
violations with test photos. Every real tag keeps its real status (P, 12 Dec 2569): no made-up lost or cancelled tags.
Tenant tags expire on the real lease end from v8 column Y, and stay open-ended where the lease end is still missing.

Test PINs: 1111 guard, 2222 juristic office, 3333 committee.

## Quick offense reports

After a scan, guards and the office get a card with the plate on file for that ป้าย and the plate check (see Plate
reading below). A plate mismatch opens the violation form with the type set to ทะเบียนรถไม่ตรงกับที่ลงทะเบียน, the plate
photo attached and the plate seen filled in. The note saved reads "ทะเบียนที่ลงไว้ ... · ทะเบียนที่พบ ...". Three more
one-tap offenses sit under it. Every report needs at least 1 photo, and the form suggests a second (P, 11 Dec 2026). Photos can come from the camera or the
camera roll, and a saved report's photos can be replaced from its scan report screen. Add more types in `OFFENSES` in `app/offense.js`.
The committee sees none of this.

Every plate check is saved in a PlateChecks tab, matches included. A mismatch row also points to its violation and photos.
The scan screen has a button for the list of all checks (every role), with filters and the photos on tap. The script
side is in `mock/apps-script.gs` (actions plateCheck, plateChecks, checkPhoto) and still needs porting to the live script.

## Plate reading

P, 13 Dec 2026: plate recognition with a required check against the register (`app/plate.js`, `app/plate-core.js`).
After a guard opens a ป้าย that should be on a car, the guard photographs the car's plate ("ถ่ายรูปทะเบียนรถ", camera or
camera roll). The phone reads the plate and compares it with the plate on file:

- ตรง: "✓ ยืนยัน ทะเบียนตรง" saves the check with the photo.
- ใกล้เคียง (same number, letters the reader often mixes up, or one digit off): the guard looks and picks ตรง or ไม่ตรง.
- ไม่ตรง: the two closest plates in the register show with their ป้าย and room, so the guard can tap the right one.
  "ไม่ตรง แจ้งความผิด" opens the violation form. A read that is exactly another car's plate counts as ไม่ตรง.

Live scan (P, 13 Dec 2026): "สแกนทะเบียนรถ" opens the camera like the QR scanner. The phone keeps reading frames on its
own and stops when two frames in a row give the same plate, or at once when it reads the ป้าย's own registered plate.
That frame is kept as the plate photo, and the comparison shows right away. The camera screen has a torch button
(when the phone allows it), "ถ่ายรูปแทน" for a still photo, and ยกเลิก. Checks made this way save the method สแกนสด.

Letter learning (P, 13 Dec 2026): plates squash Thai letters that reach above or below the line in print (ฎ ฏ ฐ ญ ฤ ป ฝ ฟ
ฬ), and the phone's Thai model reads them wrong. Each read also cuts every letter out as a small shape (32 x 40 cells,
one letter, never the whole plate or the photo). When a guard saves ตรง and the plate text equals the ป้าย's registered
plate, those shapes go with the check, labelled with the registered letters. The script checks they line up with the
registered plate, keeps the newest 12 of each letter in a LetterSamples tab, and sends them to guard and office
phones with the register. Reading then tries the learned shapes before the Thai model, so a letter fixed once is read
right on every phone. A shape is only used when it is clearly closer to one learned letter than to any other. The
register check also treats a tall letter read as another letter as close (ใกล้เคียง), not a different plate. In the
test system each browser has its own copy of the data, so learning is shared between phones only once this is live.
Tried on drawn letters squashed like a plate's, not yet on real plates.

Teach letters (P, 13 Dec 2026): the office can also teach letters from any plate, also one that is not in the
register, apart from ป้าย checks. The scan screen has "สอนตัวอักษรให้ตัวอ่านทะเบียน" (office only). Scan or photograph
a plate, and each letter cut out is shown as its shape with the letter read under it. Fix any letter read wrong, leave a
box empty to skip a cut-out that is not a letter, and save. Only the letter and its shape go to the LetterSamples tab
(source column สอน, letters from checks say ตรวจป้าย), with no photo, no plate and no check record. The same cap of 12 per
letter applies. The screen also lists how many shapes each letter has. Guards do not see it, so only the office decides
what a letter is.

Build 24 (P, 13 Dec 2026, after trying build 23): the teach camera no longer snaps by itself. It shows what it sees,
and the office taps ถ่าย when the plate is framed. Letter shapes went from 16 x 20 to 32 x 40 cells, because 16 x 20 was
too coarse for Thai letters' small loops and tails. Shapes saved by build 23 or earlier are ignored, so those letters
have to be taught again. On drawn letters at 32 x 40, with 3 shapes per letter, 161 of 164 were read right and none
wrong.

Build 25 (P, 13 Dec 2026: build 24 did not load): every file the page loads carries the build number (`?v=25`, with
an import map for the app's modules), so a phone loads one build as a whole. Before this, a phone could keep some files
from the last build for a few minutes after an update and mix them with new ones, which can break a screen.

Build 26 (P, 13 Dec 2026, after trying build 25 on picture plates such as ฎป 5511 and 3ขค 1111): the live camera
reads only what is inside the orange frame (before, it read the whole picture, so it could lock on to something above
the frame). The frame is a plate's shape, centred, with clear corners and a darker surround. Each cut-out keeps only
what sits on the character line, so the plate's border, the province line and a picture background are dropped.
Characters that touch are split. A narrow character in the number is read as 1, because the reader drops 1s in a row
(1111). A leading 3 that the reader takes for ง or ร is read as 3. On made-up camera shots of the two plates, 2 of 12
were read right before and 6 of 12 after, 9 of 12 once the letters were taught. ฎ is still often read as ฏ until it is
taught.

Build 27 (P, 13 Dec 2026): on the teach-letters screen a cut-out can be marked as a digit. When the reader cuts out a
leading digit as a letter (a 3 taken for ง), type the digit under it and save. A shape taught as a digit is only used
to decide the leading digit of a 3-character group, and is never read as a letter.

Build 28 (P, 13 Dec 2026, motorcycle plates read badly, mostly on the teach-letters screen): the reader now looks for
a motorcycle plate's two big rows as a pair (2 or 3 letters on top, 1 to 4 digits below, the province between). Before,
it needed a row of at least 3 characters, so on short plates such as กค 45 it took the province line instead. Plate
first and teaching look for a car's row and a motorcycle's rows in the same read, and a car's long row still wins over
a pair. A letter left blank is tried once more as a one-word line (ง, ผ). On made-up camera shots of 8 motorcycle
plates, twice: 1 of 16 read right before, 13 of 16 after.

Plate first (P, 13 Dec 2026, for night shifts when the plate is easier to read than the QR): the scan screen
has "เริ่มจากสแกนทะเบียนรถ (กลางคืน)" (live scan, or "หรือถ่ายรูปทะเบียนแทน" for a photo). After the plate is read, the
QR scanner opens on its own. The guard corrects the plate text if needed, and must then scan the ป้าย's QR or type its
number. The app does not show which ป้าย the register links to that plate, and search
by plate is hidden until the ป้าย is confirmed, so the guard has to read the ป้าย on the car. The ป้าย screen then
opens with the comparison already made, and the check is saved as usual.

The guard can always correct the plate text. Each check saves what the phone read, the plate used and how it was
got (อ่านจากรูป, พิมพ์เอง, เลือกจากรายการ). For guards the check is required: "สแกนป้ายถัดไป" and the back button wait
until it is saved. When there is no car to check, "ไม่มีรถให้ตรวจ" saves the result ไม่ได้ตรวจ with a reason
(ไม่มีรถจอดอยู่ or ถ่ายรูปไม่ได้). The office gets the same card but is not forced. Tags not on a car (ยังไม่ออก, ยกเลิก,
คืนแล้ว) or with no plate on file are not forced either.

Reading runs on the phone with Tesseract.js 5.1.1 and its Thai model (Apache-2.0, files and licenses in
`vendor/tesseract/`, about 5 MB downloaded on first use, then cached). No photo goes to a reading service. The reader
finds the plate's big character row, reads the number with a digit list and the letters one at a time. On made-up plate
images the number came out right about 92% of the time and the whole plate about 40%, so about 79% of true plates pass
as ตรง or ใกล้เคียง without typing, and no wrong plate passed as ตรง. It has not been tried on real plates yet.

Script side (`mock/apps-script.gs`, to port to the live script): action plateCheck now takes result (ตรง or ไม่ได้ตรวจ),
seen, read, method, skip_reason and photos_b64 (required for ตรง). addViolation takes plate_read. PlateChecks gains
the columns read_plate, read_method and skip_reason. The checks list has a ไม่ได้ตรวจ filter, and the scan report and
Excel export show the new fields.

## Scan list and reports

Every tag opened from the scan screen, and every number not found, is saved in a Scans tab with the result shown at
that moment. Plate checks and violations made from that screen carry its scan_id. "รายการสแกนทั้งหมด" lists the scans.
Tapping one draws a one-page report image (`app/scans.js`). Phones that can share files open the share sheet at once
("Save Image" puts it in Photos), others download it as a file. The screen shows the real PNG, so pressing and holding it
also offers "Save to Photos", with buttons for both ways.

## Excel export

On the scan list, "สร้างไฟล์ Excel" builds an .xlsx on the phone (`app/export.js`, ExcelJS 4.4.0 MIT in `vendor/`, loaded
only when used): one row per scan with result, plate check and offenses, and up to 4 photos embedded as thumbnails beside the
row. Rows link to the full photos when they have real web addresses (live system, Drive). Then "แชร์ไฟล์" opens the phone's
share sheet, or "บันทึกไฟล์" saves it. Script action `scanExport`.

## Sign-in time

P, 13 Dec 2026: staff stay signed in for 60 minutes. The clock counts time with no activity (a tap, a key or a scroll),
so anyone using the app all shift is never asked again, and a phone left alone for an hour asks for the PIN. The
number lives in one place, `IDLE_MINUTES` in `mock/apps-script.gs`. The script sends it at sign-in, and the phone app
and the office page both use it, so they always match. The 12-hour cap since sign-in (`SESSION_HOURS`) is unchanged.
A phone already signed in may ask for the PIN once more after this build loads, then keeps 60. The live script still says 5 until this
is ported.

## Back and forward

Build 34 (P's wish list item 5, 14 Dec 2026). Before this, the phone's back gesture and every "← กลับ" went to the
scanner, so someone reading the scan list lost their place. Now a bar under the header has "‹" (back) and "›"
(forward), each naming the screen it goes to, such as "‹ รายการสแกน" or "CO001 ›". The app keeps the screens moved
through since the scanner, so back returns to the previous screen with the list's filter and scroll as they were, and
forward returns to the screen just left. The phone's back gesture and the browser's back button do the same as "‹",
close the plate camera or the screen light first, and stay on the scanner instead of leaving the app.
Forward never reopens a ป้าย from the scanner (that would log a second scan and ask for a second plate check) and
never reopens a form. A guard still has to finish the plate check before leaving a ป้าย, with the bar too.
The code is in `app/nav.js`, and the bar in `app/view.js`.

## Home screen

Build 35 (P's wish list item 6, 14 Dec 2026) has the same home screen setup as the live install PR, so it can be tried
here first. On Android (Chrome) tap ⋮ then "Add to Home screen" or "Install app". On iPhone (Safari) tap Share then
"Add to Home Screen". The test app is named "ทดสอบ B50" so it is not mixed up with the live one. It opens full screen
with no browser buttons, so the "‹ ›" bar is the way back. `sw.js` here is a copy of the live one with its own cache
names.

On iPhone the home screen app keeps its own storage, apart from Safari, so build 35 asked for the test key again (P,
14 Dec 2026). From build 38 the address in a browser tab keeps `#k=` with the key, and the test manifest has no
`start_url`, so "Add to Home Screen" takes the key along and the app opens with it. An icon added before build 38 still
asks: delete it and add it again from Safari, or paste the key once. To paste it, in Safari tap the purple bar's
"ส่งลิงก์ไปคอมพิวเตอร์", choose Copy, and paste the whole link into the box (the box now says this in the home screen app).

## Unsaved forms and pull-to-refresh

Build 36 (P's wish list item 7, 14 Dec 2026). A violation form with anything entered and not saved (a photo, a changed
field, the PIN or the tick) asks "ทิ้งข้อมูลที่ยังไม่ได้บันทึกหรือไม่" before "← กลับ", the "‹" bar, the phone's back
gesture or the sign-out button leaves it. Reloading or closing the tab asks too. A saved form, or one opened and not
touched, leaves without asking. Pulling the page down at the top no longer reloads it. To try it: open a ป้าย, tap
"บันทึกการกระทำผิด", take a photo, then tap "← กลับ". Then pull the page down from the top on any screen.

## Sign in on the 4th digit

Build 37 (P's wish list item 8, 14 Dec 2026). The sign-in screen signs in as soon as the 4th PIN digit is typed, with no
need to tap "เข้าใช้งาน" (the button still works). A wrong PIN empties the box as before, so the next 4 digits are a new
try. The boxes for setting a new PIN do not do this.

## Version

## Photo storage

Test photos are kept in the phone's IndexedDB (`bxt-test:photos`), not localStorage. Phone browsers give localStorage
about 5 MB, a few photos fill it, and build 16 and earlier then dropped every photo the next time the app opened.
Build 17 moves any photos still in localStorage into IndexedDB. A red line under the purple bar means the phone
refused to store a photo.

## Removing records

Office only. On a scan report, "ลบรายการสแกนนี้" removes the scan, its plate check and its violations. On the plate
check list, "ลบ" removes the check and the violation it raised. A reason is required (ทดสอบระบบ, บันทึกซ้ำ, บันทึกผิด).
Rows are not deleted. They get `removed_at`, `removed_by` and `remove_reason`, drop out of every list, report and
export, and can be brought back by clearing `removed_at`. Actions `removeScan` and `removeCheck` are only in
`mock/apps-script.gs` so far.

## Editing records

Office only. On a scan report, "แก้ไขข้อมูล" fixes the plate check (ตรง/ไม่ตรง, plate seen) and each violation
(type, details, closed or not). The plate check list has an "แก้ไข" button that opens the same form. Only changed
fields are sent. Each changed row gets `edited_at`, `edited_by` and a line in `edit_log` with the old and new value,
and the report image shows who edited it and when. Action `editScan` is only in `mock/apps-script.gs` so far.

The purple bar shows `BUILD` from `mock/backend.js`. Raise it with every change so an old cached build is easy to spot.
Raise `?v=` in `index.html` and `office/index.html` (every line, the import maps too) to the same number.

## Flashlight

"เปิดไฟฉาย" on the scan screen stops the scanner and turns on the phone flash through a background camera stream
(the torch setting, `app/light.js`). Where the browser cannot do that, the screen turns white with the tag number box on it.

## Rebuilding

From this folder, with `out/` holding the workbook and three test photos (`out/photo1.jpg` to `photo3.jpg`):

    python3 tools/xlsx2json.py v8.xlsx out/v7.json
    TAGS_CSV=../demo/tags-demo.csv WRITE_KEY=bxt50-test-only node tools/build-seed.js mock/apps-script.gs out/v7.json out/raw.json
    WRITE_KEY=bxt50-test-only node tools/make-test.js mock/apps-script.gs out/raw.json out/v7.json out/seed.json out/cases.json
    node tools/encrypt.js out/seed.json mock/seed.enc out/test-key.txt   # put the existing key in out/test-key.txt first, or P's link stops working
    node tools/qr-sheet.js out/cases.json ../vendor/qrcode-generator-1.4.4.min.js qr

`make-test.js` stops with a count of any real name or phone left in the data. It must say 0 for both.
The QR codes hold only the tag number (for example `CO076`), which is what the scanner looks for.

## Catching up with live

Build 40 (P, 14 Dec 2026: "put the two features on live but not test"). The test app now has the two things the live app
had and the test copy did not: closing and editing a violation from the phone (office only, closing needs a note,
`app/vio-edit.js`), and the "เชื่อมต่อฐานข้อมูลไม่ได้" box on the sign-in screen when the database can't be reached
(with "ตรวจสอบอีกครั้ง"), instead of falling back to sample PINs. `app/main.js`, `view.js`, `registry.js`, `scans.js` and
`nav.js` are the live copies.

## Big verdict

Build 41 (P, 14 Dec 2026: "big verdict screen"). The top of the ป้าย screen is now one large coloured block with a
drawn mark and one or two words, readable at arm's length: green ✓ จอดได้, amber ↓ ตรวจทะเบียนต่อ (guard still has
to check the plate), red ✕ ห้ามจอด (suspended, expired, lost, cancelled, returned, not issued, not picked up, or the
plate on the car does not match), grey ไม่ได้ตรวจทะเบียน (a reason was recorded instead). The line under it is the
ป้าย status as before, so guards still see only ระงับสิทธิ์จอด, never why. The phone buzzes when a verdict shows (one
short buzz for green, three long for red, where the phone allows it). `app/verdict.js`.

## Sign-in pause per phone

Build 42 (P, 14 Dec 2026: "sign in pause specific to persons making wrong entries"). Script version 7, in
`mock/apps-script.gs` only. Sign-in is by PIN alone, so the script can't tell who typed a wrong PIN, only which phone
did. Each phone and computer now sends a random id it keeps. After 5 wrong PINs, only that phone waits 15 minutes,
and the message says so ("เครื่องอื่นยังเข้าใช้ได้ตามปกติ"). Each wrong PIN says how many tries are left. After its
first good sign-in a phone also keeps a device pass signed by the script. The old all-devices pause (10 wrong PINs from
anywhere) now applies only to phones with no pass, so a stranger with the link can no longer lock out the guards'
phones. To try it: type 5 wrong PINs on one phone, then sign in on another. `app/device.js`, `office/desk.js`.

## Save now, send later

Build 43 (P, 14 Dec 2026: "save now send later"). Script version 8, in `mock/apps-script.gs` only. When a scan, plate
check or violation report can't reach the database, the phone keeps it (IndexedDB, so violation photos fit) and the
guard carries on. A yellow bar under the header says how many wait, and they go by themselves, oldest first, when
the signal is back. "ส่งตอนนี้" sends at once. Each one goes only while the guard who saved it is signed in, and the
Sheet row gets the time the guard saved it. Each carries a one-time id, so one that reached the Sheet but lost its
answer is not saved twice. A violation needs the guard's PIN, which is kept in memory only, never in the phone's
storage. If the app was closed in between, or the PIN was wrong, the bar asks for the PIN again. One the script
refuses stays in the bar with the reason and can be deleted (two taps). A report sent more than 2 minutes after it
was saved adds a `sent_late` line to Access. To try it: tap "จำลองเน็ตหลุด" in the purple bar, scan a ป้าย, do the
plate check or report a violation, then tap the button again to turn it off. `app/outbox.js`.

## Helpers a guard can turn on

Build 44 (P, 14 Dec 2026: "options for guard to turn on assisting functions"). The button "ตัวช่วย" on the scan screen
opens five switches, kept per phone: buzz when the verdict shows (on unless turned off), a beep (1 high = จอดได้, 3
low = ห้ามจอด), the phone saying the verdict word in Thai, the whole app one size larger, and a Malay line under the
verdict for guards who speak Patani Malay (Yawi). The Malay is standard Malay in Latin letters (Boleh letak
kenderaan, Tidak boleh letak kenderaan, Periksa nombor plat, Plat tidak diperiksa) and needs checking by a guard
who speaks it before it goes live. With the spoken verdict also on, the phone says it in Malay after Thai if it has a
Malay voice. The phone never says why a ป้าย is suspended. Each switch plays or buzzes once when turned on, so the
guard knows it works. `app/helpers.js`.

## Fewer typing mistakes and duplicate plates (office page)

Build 45 (P, 14 Dec 2026: "Fewer typing mistakes and dup plate warning for registration"). Office page only
(`office/plate-check.js`). Wherever the office types a plate (a ป้าย, a new ป้าย, a plate in a unit's plate history):
the province box offers the 77 provinces and fixes short forms (กทม → กรุงเทพมหานคร), the plate boxes change Thai
digits to 0-9 and drop spaces and dashes, and a yellow note under the form warns about a plate that doesn't look
like a Thai plate (an optional digit and 1 to 3 Thai letters, then 1 to 4 digits), a province not on the list, and a
plate already on a ป้าย in use or in a plate history (not marked ถอดออกแล้ว), naming the unit and room. Saving still
works after one more tap on "บันทึกทั้งที่มีคำเตือน", since a car can really move between units. To try it: open
3/29 ห้อง 236 and add plate 5ขท 3459 to its plate history (it is also on ป้าย CO084 of 3/190 ห้อง 707).

## Tenant ป้าย ending soon (office page)

Build 46. The office page has a tab ป้ายผู้เช่าใกล้หมด and a count at the top. It lists tenant ป้าย (CR, MR) that still read ใช้งาน or รอรับ, in three groups.

- หมดอายุแล้ว: the end date has passed but the ป้าย is still in use.
- หมดภายใน 30 วัน: ends in the next 30 days.
- ไม่มีวันหมดอายุ: neither the ป้าย nor the unit has a date. Guard phones treat these as good until the end of the ป้าย year.

The end date is the earlier of the ป้าย's วันหมดอายุป้าย and the unit's สิ้นสุดสัญญาเช่า, so a lease that ends first still shows. Guard phones read only the ป้าย's date, so a row that takes its date from the lease says so. Clicking a row opens the unit, where the office extends the ป้าย or changes its status when the tenant moves out. The logic is in `office/ending.js`.

To try it: open the test office page, sign in as office, and open the tab. In the test database CR006 (3/50 ห้อง 319) ends 31 ธ.ค. 69, and eight tenant ป้าย have no date.
