# Brixton Phahol 50 vehicle tag scanner

Web app for guards, the juristic office and committee members to scan the QR on a parking tag, check its status, register vehicles and record violations. It runs on GitHub Pages at https://phemarajata.github.io/bxt50-tags/ and reads and writes the private Google Sheet only through the Apps Script web app, after someone signs in with a personal PIN.

Version 2 (October 2026) moves the app out of Claude Design into plain files and adds the committee members' pets from the Brixton Pet & Play design system. The app logic is the same code as before.

## What is in this folder

| Path | What it is |
| --- | --- |
| `index.html` | The page GitHub Pages serves. Loads everything below. |
| `manifest.webmanifest` | Name, colors and icons used when someone adds the app to a phone home screen. |
| `sw.js` | Service worker. Keeps only the app's own files on the phone, never register data. Offline, it shows `offline.html`. |
| `config.js` | Settings: Apps Script URL, write key, tag year, demo mode, invite address. |
| `app/logic.js` | All app behaviour (sign-in, PIN lockout, scanning, Apps Script calls, saving). Copied unchanged from the Claude Design file of 15 Oct 2026. The only change since is wording: บัตร became ป้าย (5 Dec 2026). |
| `app/view.js` | The screens, written as HTML-like templates. Edit here to change wording or layout. |
| `app/offense.js`, `app/plate.js`, `app/plate-core.js` | Plate check after each scan (required for guards), plate reading on the phone, plate-first start for night shifts, quick offense reports, and the teach-letters screen (office). From the test site, builds 11 to 29. |
| `app/scans.js`, `app/export.js`, `app/light.js` | Scan list and one-page scan reports, the Excel export, office edits and removals of scan records, and the flashlight mode. |
| `app/vio-edit.js` | Closing and editing a violation from the ป้าย screen (office). |
| `app/registry.js` | Registry rules on the phone app: suspended tags (guards see only "ระงับสิทธิ์จอด", never the reason), รอรับ status, OR tags, no tag edits on phones, and violation photos (at least 1, 2 preferred, camera or camera roll). |
| `office/` | Office portal for the juristic office (edit) and the committee (read only), served at `/office/`. Units with every field, add a unit, ป้าย (status, move to another unit, new blank numbers), plates on file, follow-ups, violations, change history and removed records with restore. From the test site, build 32. It refuses screens narrower than 900 px. |
| `app/cast.js` | Which committee pet appears on which screen. |
| `app/icons.js` | The icons the app uses, from the design system's icon set. |
| `app/main.js`, `app/runtime.js` | Start-up code. Rarely needs changes. |
| `app/app.css` | A few app-wide styles. |
| `ds/` | Design system tokens and the JetBrains Mono font, copied unchanged. |
| `assets/icons/` | Home screen icons: จู๋จี๋ holding a sign with a QR code and a car, on navy. |
| `assets/` | Brixton logo and the pet artwork (resized WebP copies of the design system cuts). |
| `vendor/` | React 18.3.1, htm, qrcode-generator, jsQR, ExcelJS 4.4.0 (MIT, loaded only for an export) and Tesseract.js 5.1.1 with its Thai model (Apache-2.0, `vendor/tesseract/`, loaded only when a plate is read), pinned and stored here so the app never depends on an outside server staying up. |
| `register/apps-script.gs` | The Apps Script backend (v6) that reads and writes the Google Sheet. v5 adds the office portal actions (`deskLog`, `removeDeskRecord`, `restoreDeskRecord`, `addSerials`). v6 adds daily backups and restore (`backupList`, `backupNow`, `backupRestore`, and three Sheet menu items). The write key and photo folder ID live in Script Properties (`WRITE_KEY`, `PHOTO_FOLDER_ID`), not in this file. After editing, paste it into the Apps Script editor and deploy a new version. |
| `demo/tags-demo.csv` | Seven sample serials with no personal data, used only in demo mode. |
| `guide/` | The Thai user guide (A4, three sections: office, committee, guard). Served at `/guide/`. |

There is no build step. Every file is served as it is.

## Updating the app

1. Edit the file on GitHub (open it, click the pencil) or upload a replacement with "Add file → Upload files".
2. Commit. The site updates within about a minute.
3. On a phone, close and reopen the app to load the new version.

Every file the page loads carries a build number (`?v=30` in `index.html`, with an import map for the app's modules,
and in `office/index.html`). Raise it in every line with each change, so a phone loads one build as a whole instead of
mixing cached old files with new ones.

Common changes:

- **Apps Script redeployed with a new URL:** change `scriptUrl` in `config.js`.
- **New tag year:** change `tagYear` in `config.js` (co-owner tags expire on 31 December of that BE year).
- **Wording on a screen:** find the Thai text in `app/view.js` and edit it there. Call a parking tag ป้าย, never บัตร or คูปอง (คูปอง is kept for future single-use parking coupons).
- **Behaviour (statuses, required fields, violation types, roles):** these live in `app/logic.js`, near the top (`LISTS`, `TAG_FIELDS`, `VIO_FIELDS`) and in `status()`.

## Registry tabs, desktop page and the one-time import

The Google Sheet is the source of truth. Besides Tags, Violations and Users, the script adds three tabs when you run **Tag Register → Setup tabs**:

- **Units**: one row per unit (room_no, address_no, resident type, common fee status, juristic priority, owner and tenant names, one phone per cell for each side).
- **Plates**: plates with no current tag (over quota, removed, or original first-team stickers).
- **OpenItems**: follow-ups for the juristic office, with answer, open or closed, and who closed it.

Rules the script checks on every tag issue or move: no tag for a unit in arrears, the tag side must match the resident type, one side and one first vehicle per unit, and an orange tag (OR) only for a unit that holds CO or MO, with a rent start date. Tag, unit, plate and item edits are accepted only from the desktop page (`client: 'desk'`) by an office PIN. Violations need at least 1 photo (2 preferred), saved to the photo folder.

To deploy: paste `register/apps-script.gs` into the Apps Script editor, run `setup` once, and deploy a new version. Keep `WRITE_KEY` in Script Properties equal to the current key, or every PIN stops working.

The import reads the office workbook in its v8 layout (ลิสต์คุณโบว์หลังอัพเดตล่าสุด, with columns S to Y). How to bring it in, and where each v8 column goes, is described at the top of the import section in `register/apps-script.gs`. The import stops if the v8 columns are missing, so the older list cannot be imported by mistake. Run **Import registry: preview** first. It writes only an "Import report" tab. Run **apply** only after the office has cleaned up the workbook. Never commit the workbook or any resident data to this repository.

## Features moved from the test site (Dec 2026)

The test site (`/test/`) is where these were built and tried on a phone. `test/README.md` describes each one in detail.
On the live app they work the same way, with these differences: they read and write the real Sheet, the app signs out
after 60 minutes with no activity (`IDLE_MINUTES` in the script, 12-hour cap kept), and closing a violation from the scan
report needs a closing note, the same as the ปิดเรื่อง button on the ป้าย screen.

- Plate check after each scan, required for guards (ตรง, ใกล้เคียง, ไม่ตรง, or ไม่มีรถให้ตรวจ with a reason), with plate reading on the phone, live camera scanning and a plate-first start for night shifts.
- Quick offense reports from the ป้าย screen, at least 1 photo (2 preferred).
- Scan list, one-page scan reports saved to Photos, and the Excel export (สร้างไฟล์ Excel on the scan list).
- Office edits and removals of scan records. Rows are marked removed, never deleted.
- Letter learning: letter shapes from confirmed plate checks and from the teach-letters screen are kept in the LetterSamples tab and shared with every guard and office phone.
- Flashlight mode on the scan screen.

The script creates the new tabs (Scans, PlateChecks, LetterSamples) the first time each is used, and adds new columns
only at the right end of Violations. Existing tabs, rows and PIN hashes are not touched. The app needs script v4 and says
"สคริปต์ฐานข้อมูลเป็นเวอร์ชันเก่า" on the sign-in screen until it is deployed, so deploy the script first.

### Office portal (script v5)

The office portal needs script v5. On v4 the page still edits units and ป้าย, but hides removal, the change history and
new blank numbers, and says the script needs deploying. Nothing is ever deleted: a removal (unit, plate on file or
follow-up) needs one of the set reasons and marks the row with `removed_at`, `removed_by` and `remove_reason`, added as
new columns at the right end of Units, Plates and OpenItems the first time they are used. A unit can only be removed when
it holds no ป้าย, and its plates on file and follow-ups go with it. The office restores rows from the รายการที่ลบ tab, or
by clearing `removed_at` in the sheet. The change history reads the Access tab.

### Daily backups and restore (script v6)

P asked on 14 Dec 2026: "add daily backups of the entire system including all codes and databases", "with an easy way
to recover". Tried first on the test site, build 39.

- Every night at about 03:00 (Bangkok) the script copies every tab of the register into a new Google Sheet in a private
  folder, "Bxt50 Tags สำรองข้อมูล", in the Drive of the account that turned backups on. Nothing in it is shared. The
  copy is made tab by tab into a new Sheet, so no script code and no Script Properties go with it. `WRITE_KEY` is never
  copied. Each backup's description lists the Script Property names only, with row counts and the script version.
- Each new photo is copied once into the same folder, named by the photo's file ID.
- A zip of this repository is saved when main has changed since the last zip.
- Kept: every backup from the last 30 days, then the first of each month for 12 months. Older ones go to Drive's trash.
  Photos are kept. The newest code zip is always kept.
- A failed run shows on the portal's สำรองข้อมูล tab, and Google emails the account that owns the trigger.

The portal tab สำรองข้อมูล shows the backups to the office and the committee. Only the office can back up now or restore
(PIN again). A restore first backs up the register as it is (kind ก่อนกู้คืน, so it can be undone), then writes the
chosen backup's tabs back into the same Sheet. Users (staff and PINs) and Access (the change log) are never rolled back.
Photos the restored rows point to are taken out of the trash or copied back from the backup folder. P can also restore
from the Sheet menu (Tag Register → Backups: restore) when the web app is down.

Turning it on, once, by the Sheet's owner:

1. Paste `register/apps-script.gs` into the Apps Script editor and save.
2. Deploy → Manage deployments → edit the web app → New version → Deploy (same web app address).
3. Reload the Sheet, then Tag Register → Backups: turn on daily backup. Google asks for new permissions (run on a
   schedule, connect to GitHub for the code zip, make files in Drive). It makes the first backup straight away.

Until step 2, the สำรองข้อมูล tab says the script needs version 6, and nothing else on the page changes.

### Moving taught letters between the test site and the live app

Letters taught on the test site live only in that phone's copy of the test data. On the teach-letters screen
(office), **บันทึกเป็นไฟล์** saves every shape the phone has as a small file (letters and shapes only, no photo or
plate). Open the other app on the same phone as an office user, go to the same screen and tap **นำเข้าจากไฟล์**. The
script (action `importLetters`, office only) checks each shape, skips any it already has and keeps the newest 12 of each
letter. Imported rows say นำเข้า in the source column.

## Adding the app to a phone home screen

On Android (Chrome), open the site, tap the ⋮ menu, then "Add to Home screen" or "Install app". On iPhone (Safari), tap Share, then "Add to Home Screen". The app then opens full screen from its own icon. There is no browser back button there, so staff move between screens with the "‹" and "›" bar under the header (Android's own back button does the same).

On iPhone the home screen app keeps its own sign-in, separate from Safari, so staff sign in with their PIN once more after adding it. Invite links still open in Safari, which is fine because the PIN works in both.

The app needs the internet to check tags. With no signal it shows a "no internet" page with a retry button rather than opening an app that cannot check any ป้าย. If you change the list of files in `sw.js`, raise `VERSION` at the top of that file.

## The committee pets

Each screen shows one pet, and the seven screens always show all seven pets. The line-up moves on by one each time a person opens a new screen or a new tag, so every pet takes a turn on every screen. The phone remembers where it stopped. Each pet has a pose picked for each screen in `POSES` in `app/cast.js`: a wave or front view on sign-in, a peek or a small full-body pose under the scanner, a warm pose for a valid tag, a raised paw, notice, blank sign or a pet turning away for a tag with a problem, a notice for history, a standing pose for the user list, and a cleaning or repair pose for the edit form.

| Pet | Owner |
| --- | --- |
| ไข่ตุ๋น, จี๊ด, ตู้ม | khun Fern |
| มะเขือ & มังคุด | khun Benz |
| Raptor | khun Eye |
| จู๋จี๋, เหมียว | P |

To add or swap a pose, copy the cut from the design system (`assets/artwork/cast/<pet>/<pose>.png`), run `python3 tools/clean-cast.py <cut>.png assets/cast/<pet>/<pose>.webp 220` (removes loose specks, rounds the keyline, saves WebP), and set it in `POSES`. Cuts left out after the 6 December 2026 review are listed at the top of `app/cast.js`. Mali and Khanom were retired on 9 October 2026 and are not used.

## Demo and training

- Open `?demo=1` (for example https://phemarajata.github.io/bxt50-tags/?demo=1) for the training mode used in the user guide screenshots. It never contacts the Apps Script.
- If the Apps Script cannot be reached, the live site shows a connection error on the sign-in screen and does not let anyone sign in. It no longer falls back to sample data.
- Demo mode (PIN 1111 guard, 2222 office, 3333 committee, sample records) runs only with `?demo=1` or with `demoData: true` in `config.js`. Leave `demoData` false on the live site.

## User guide

The guide lives at https://phemarajata.github.io/bxt50-tags/guide/. Add `#office`, `#committee` or `#guard` to show (and print) one section only. Each section stands alone, so it can be handed to that group without the others. Print with the button at the top, A4, no margins.

`guide/index.html` is plain HTML with one `<section class="page">` per printed sheet, so small wording changes can be made there directly. Text that runs past the bottom of a page is cut off when printed, so check the page in a browser after editing. Screenshots in `guide/img/` come from `?demo=1` and show only fictional names. Retake them when a screen changes.

## Security notes

- The script URL and write key are in `config.js`, so treat the key as public. Personal PINs and the lockout (15 minutes after 10 wrong attempts) protect the data. The sheet itself stays private.
- No register data is stored in this repository. Everything is loaded through the Apps Script after sign-in.
- Camera scanning needs https, which GitHub Pages provides.
