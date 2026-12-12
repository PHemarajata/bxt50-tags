# Test system (not the live app)

This folder is a separate copy of the app for trying the whole flow on a phone. It is served at
https://phemarajata.github.io/bxt50-tags/test/ and the desktop office page at `/test/office/`.

It never contacts the live Apps Script or the live Google Sheet. `config.js` points at `https://test.invalid/`,
and `mock/backend.js` catches those calls and runs the real Apps Script code (`mock/apps-script.gs`, a copy of
`register/apps-script.gs` from the registry build of 5 Dec 2026) inside the browser, with `mock/gas-shim.js`
standing in for SpreadsheetApp, CacheService, DriveApp and the rest. Each phone keeps its own copy of the test
data. The purple bar at the top has a button that starts the data over.

The app and office page here are a snapshot of draft PR 6 (registry desk), with one fix in `app/main.js`: the app
waits for the script check before loading, so reopening it with a saved sign-in shows the register instead of the
sample list. The live app has the same problem and needs the same fix.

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

After a scan, guards and the office get a card with the plate on file for that ป้าย. "ตรงกัน" saves nothing.
"ไม่ตรง ถ่ายรูป" opens the camera, then the violation form with the type set to ทะเบียนรถไม่ตรงกับที่ลงทะเบียน, the photo
attached and a box for the plate seen. The note saved reads "ทะเบียนที่ลงไว้ ... · ทะเบียนที่พบ ...". Three more
one-tap offenses sit under it. Every report needs at least 1 photo, and the form suggests a second (P, 11 Dec 2026). Photos can come from the camera or the
camera roll, and a saved report's photos can be replaced from its scan report screen. Add more types in `OFFENSES` in `app/offense.js`.
The committee sees none of this.

Every plate check is saved in a PlateChecks tab, matches included. A mismatch row also points to its violation and photos.
The scan screen has a button for the list of all checks (every role), with filters and the photos on tap. The script
side is in `mock/apps-script.gs` (actions plateCheck, plateChecks, checkPhoto) and still needs porting to the live script.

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
