# Brixton Phahol 50 vehicle tag scanner

Web app for guards, the juristic office and committee members to scan the QR on a parking tag, check its status, register vehicles and record violations. It runs on GitHub Pages at https://phemarajata.github.io/bxt50-tags/ and reads and writes the private Google Sheet only through the Apps Script web app, after someone signs in with a personal PIN.

Version 2 (October 2026) moves the app out of Claude Design into plain files and adds the committee members' pets from the Brixton Pet & Play design system. The app logic is the same code as before.

## What is in this folder

| Path | What it is |
| --- | --- |
| `index.html` | The page GitHub Pages serves. Loads everything below. |
| `config.js` | Settings: Apps Script URL, write key, tag year, demo mode, invite address. |
| `app/logic.js` | All app behaviour (sign-in, PIN lockout, scanning, Apps Script calls, saving). Copied unchanged from the Claude Design file of 15 Oct 2026. The only change since is wording: บัตร became ป้าย (5 Dec 2026). |
| `app/view.js` | The screens, written as HTML-like templates. Edit here to change wording or layout. |
| `app/registry.js` | Registry rules on the phone app: suspended tags (guards see only "ระงับสิทธิ์จอด", never the reason), รอรับ status, OR tags, no tag edits on phones, and violation photos (at least 1, 2 preferred, camera or camera roll). |
| `office/` | Desktop page for the juristic office (edit) and the committee (read only), served at `/office/`. Units, tags, plates and follow-up items. It refuses screens narrower than 900 px. |
| `app/cast.js` | Which committee pet appears on which screen. |
| `app/icons.js` | The icons the app uses, from the design system's icon set. |
| `app/main.js`, `app/runtime.js` | Start-up code. Rarely needs changes. |
| `app/app.css` | A few app-wide styles. |
| `ds/` | Design system tokens and the JetBrains Mono font, copied unchanged. |
| `assets/` | Brixton logo and the pet artwork (resized WebP copies of the design system cuts). |
| `vendor/` | React 18.3.1, htm, qrcode-generator and jsQR, pinned and stored here so the app never depends on an outside server staying up. |
| `register/apps-script.gs` | The Apps Script backend (v3) that reads and writes the Google Sheet, copied from the live script on 5 Dec 2026. The write key and photo folder ID live in Script Properties (`WRITE_KEY`, `PHOTO_FOLDER_ID`), not in this file. After editing, paste it into the Apps Script editor and deploy a new version. |
| `demo/tags-demo.csv` | Seven sample serials with no personal data, used only in demo mode. |
| `guide/` | The Thai user guide (A4, three sections: office, committee, guard). Served at `/guide/`. |

There is no build step. Every file is served as it is.

## Updating the app

1. Edit the file on GitHub (open it, click the pencil) or upload a replacement with "Add file → Upload files".
2. Commit. The site updates within about a minute.
3. On a phone, close and reopen the app to load the new version.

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
