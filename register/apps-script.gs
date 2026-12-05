/*
 * register/apps-script.gs
 *
 * PLACEHOLDER. The live Apps Script that serves the private Google Sheet is not in this
 * repository yet. Paste the live source over this file (keep this header if useful) so
 * that every change to the backend is versioned with the app.
 *
 * Do NOT put the shared write key, the sheet ID or any PIN in this file. Read them from
 * Script Properties (Project Settings > Script Properties), for example:
 *   PropertiesService.getScriptProperties().getProperty('WRITE_KEY')
 * If the live script has the key typed in as a constant, replace that line with a
 * property lookup before committing.
 *
 * Everything below is the contract the app expects, worked out from app/logic.js
 * (copied unchanged from the Claude Design export of 15 Oct 2026). Lines marked
 * "inferred" are guesses from how the app uses a value. Check them against the live
 * script when it is pasted in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TRANSPORT
 * ─────────────────────────────────────────────────────────────────────────────
 * Web app deployed as "Execute as: me", "Who has access: Anyone". URL is scriptUrl
 * in config.js.
 *
 * GET  (no parameters), used by pingScript() on every page load:
 *   -> { ok: true, v: <number>, users: <number of users>, idle_minutes: <number> }
 *   v < 2 makes the app show "script is an old version" and fall back to demo PINs.
 *   users === 0 makes the sign-in screen offer the first-user (bootstrap) form.
 *   idle_minutes sets the auto sign-out timer (default 5).
 *
 * POST body is JSON sent as text/plain (avoids a CORS preflight). Every call carries:
 *   key    the shared write key from config.js (public, see README security notes)
 *   token  session token from login (absent before sign-in)
 *   action one of the 14 actions below
 * Every reply is JSON with ok: true or ok: false plus error: '<code>'.
 *
 * Error codes the app checks for by name:
 *   'session'         token missing or expired. App signs out, or for updateTag and
 *                     addViolation it logs in again with the confirm PIN and retries once.
 *   'pin'             wrong PIN, or the account is suspended
 *   'locked'          10 wrong PINs, 15-minute lockout (README)
 *   'unknown action'  script is older than the app
 *   'office only'     the role may not make this change
 *   'invite', 'expired', 'suspended', 'PIN already in use'   (redeem only)
 * Any other error string is shown to the user as it is.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SHEET TABS
 * ─────────────────────────────────────────────────────────────────────────────
 * Tags        Row 1 English keys, row 2 Thai labels, data from row 3. Columns:
 *             serial, tag_type, vehicle_class, owner_type, tag_status, issue_date,
 *             expiry_date, issued_by, previous_serial, room_no, address_no,
 *             resident_name, phone, phone_2, line_id, lease_end, plate,
 *             plate_province, make, model, colour, fuel, vehicle_photo, vehicle_no,
 *             second_vehicle_fee_paid_through, disabled_parking_ok, big_bike_ok,
 *             violation_count, notes, updated_at, updated_by
 *             (same header as demo/tags-demo.csv). Serials look like CO001, CR001,
 *             MO001, MR001 (C/M = car/motorbike, O/R = co-owner/renter).
 *             tag_status values: ยังไม่ออก, ใช้งาน, หมดอายุ, สูญหาย, ยกเลิก, คืนแล้ว
 *             vehicle_photo holds a Google Drive link or file ID (inferred).
 * Violations  violation_id (V0001...), serial, datetime, type, reported_by,
 *             resolved (ใช่/ไม่), notes
 * Users       user_id (OF01, CM01, GD01, or INV-xxxx while an invite is pending),
 *             name, role (guard | office | committee), active, set_pin (plain PIN
 *             typed by hand, hashed by the menu item below), PIN hash, last_login,
 *             invite code and expiry (exact column names unknown)
 * Access log  one row per action 'log' (and probably per login). Tab name unknown.
 *
 * Sheet menu "Tag Register" with "Hash pending PINs", and a setup() function the
 * app tells people to run after pasting a new version (both named in app messages).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ACTIONS (POST)
 * ─────────────────────────────────────────────────────────────────────────────
 *  1. ping          { token }
 *                   Sent at most once a minute while the user is active, to keep the
 *                   session alive. Reply ignored.
 *  2. login         { pin }                     4 digits
 *                   -> { ok, token, user_id, name, role, idle_minutes }
 *                   Errors: pin, locked. Updates last_login (inferred).
 *  3. data          { token }
 *                   -> { ok, tags: [ {<Tags columns>, _row?} ], vios: [ {<Violations columns>} ] }
 *  4. log           { token, serial, detail }   detail = 'role=<role>'
 *                   Writes one access-log row each time a record is opened.
 *  5. photo         { token, serial }
 *                   -> { ok, data: 'data:image/jpeg;base64,...' }  used as <img src>
 *  6. updateTag     { token, serial, pin, fields: {<Tags columns>}, photo_b64? }
 *                   pin re-checks the signer. photo_b64 is a JPEG (max 1280 px) without
 *                   the data: prefix, saved to Drive with the link in vehicle_photo
 *                   (inferred). Sets updated_at, updated_by (inferred).
 *                   -> { ok, row }        row = sheet row number shown to the user
 *                   Errors: pin, office only, session
 *  7. addViolation  { token, pin, fields: { serial, type, notes, datetime, reported_by, resolved } }
 *                   Blank datetime = now, blank reported_by = signer's name.
 *                   -> { ok, violation_id }
 *  8. bootstrap     { user_id: 'OF01', name, new_pin }   no token
 *                   Only allowed while Users is empty. Creates the first office user.
 *  9. redeem        { code, new_pin }                    no token
 *                   code = 6-character invite code. Sets the user's PIN, clears the invite.
 *                   -> { ok, name?, user_id? }
 *                   Errors: invite, expired, suspended, PIN already in use
 * 10. addUser       { token, pin, name, role }           pin = the office user's own PIN
 *                   -> { ok, code, name, role, expires }  expires is display text
 * 11. reinvite      { token, pin, user_id }
 *                   New invite or PIN reset for a user. Same reply as addUser.
 * 12. cancelInvite  { token, pin, user_id }              user_id starts with INV-
 * 13. setActive     { token, pin, user_id, active: true|false }
 * 14. listUsers     { token }
 *                   -> { ok, users: [ { user_id, name, role, active, last_login?,
 *                                       pending?, expired?, invite_exp? } ] }
 */

// Live source goes below this line.
