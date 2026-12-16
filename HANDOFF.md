# BXT50 Tags — session handoff / pick-up note

**Why this file exists:** work sessions on this system have occasionally been lost after a
restart. This note is the durable breadcrumb so a fresh session (or a new maintainer) can pick
up. **Read this first.** Account-specific migration details (emails, recovery status) are kept
out of this public repo on purpose — those live with the owner (P) and in a local note.

_Last updated: 2026-12-16._

---

## What the project is

"BXT50 Tags" = the parking-tag system for the condo. Currently runs on P's own Google + GitHub
accounts; a handover to a role-based account the staff control is planned (details with P).

- **Live app:** `https://phemarajata.github.io/bxt50-tags/` — static files, GitHub Pages, no build.
- Guards' phones + the office portal read/write a **private Google Sheet** through an Apps
  Script web app, via the `/exec` URL in `config.js` (`scriptUrl`).
- See `docs/technical.md` and `docs/admin.md` for the architecture and routine admin.

## Three separable pieces (they do NOT all have to move together)

1. **Frontend** — static files on GitHub Pages.
2. **Private Sheet + its bound Apps Script web app** — the owner's Google account. Phones +
   office portal reach it via `scriptUrl` in `config.js`. **Transferring Sheet ownership can
   change that `/exec` URL → needs a `config.js` edit (a live change: owner's OK + verify).**
3. **Nightly backup** (trigger + a Drive folder) — owned by whoever ran "turn on daily backup".

**Key coupling:** backups are tied to the web-app owner. Both the nightly trigger AND the
office portal's backup tab (which runs through the web app = the Sheet owner) use one shared
`BACKUP_FOLDER_ID`. If the trigger runs as a different account than the web app, they fight
over that pointer and office-portal backup/restore breaks. So **backup ownership moves together
with Sheet ownership at full cutover — not before.** Current decision: **stage now, move
backups at cutover.**

## Cutover checklist (LATER — all wait for the owner's explicit go; live changes)

- ⚠️ **Keep the serving repo public** — free GitHub Pages only serves public repos, and the
  nightly code backup fetches the repo unauthenticated (private → 404). The repo holds no
  resident PII and `writeKey` is not a secret, so public is expected.
- ⚠️ **Set the new account's recovery (phone + email) to the staff's at cutover.**
- Transfer the Sheet to the new account; new owner re-authorizes and re-runs "turn on daily
  backup". **Delete the old account's `dailyBackup` trigger the same sitting (daytime, before
  the ~3am run)** so the two never both fire.
- If the `/exec` URL changes after transfer → update `scriptUrl` in `config.js`, redeploy, and
  verify guards' phones + office portal.
- Move the repo to the new GitHub account, update `CODE_REPO` in `register/apps-script.gs` +
  redeploy. Data/photo backups don't touch GitHub.
- `WRITE_KEY` in Script Properties travels with the bound script — **never change it.**

## config.js (public values, served to the browser)

`scriptUrl` (`/exec`), `writeKey` (not a secret — PINs + a 15-min lockout protect the data),
`tagYear`, `demoData` (keep `false` on the live site). Change a value, commit, and Pages serves
it in ~1 minute.

**Never commit here:** account passwords, recovery phone/email, resident PII, the registry
spreadsheet, photos, or backup copies.

## How to resume cleanly in a fresh session

1. Read this file; then get the account-specific migration state from P (and the local note).
2. Confirm which step is current (e.g. whether the new account has been added as a Sheet Editor).
3. For anything live (Sheet transfer, `config.js` edit, deleting the backup trigger), get P's
   explicit go-ahead and verify after.
