// ─────────────────────────────────────────────────────────────────────────────
// Keep a copy of report photos on the phone (P, 16 Dec 2026: "all photos taken for the app to be automatically saved
// in the phone's camera roll so we can still attach the photos later if something goes wrong with the app"; P chose
// both a save button and save now send later, 17 Dec 2026).
//
// A web page can't put photos in the camera roll without a tap, so this is one button. It opens the phone's share
// menu with the photos, and บันทึกรูปภาพ (Save Images) puts them in the camera roll. Where the phone can't share
// files, each photo is downloaded instead. Nothing leaves the phone here. The photos are made into files from the
// pictures already in the form, with no wait first, because the phone only opens the share menu straight after a tap.
// ─────────────────────────────────────────────────────────────────────────────

const pad = n => ('0' + n).slice(-2);

// data:image/jpeg;base64,... or bare base64 → File
export function photoFile(src, name) {
  const s = String(src || ''), b64 = s.includes(',') ? s.split(',')[1] : s;
  const type = (s.match(/^data:([^;,]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type });
}

export function photoNames(n, tag, when = new Date()) {
  const stamp = when.getFullYear() + pad(when.getMonth() + 1) + pad(when.getDate()) + '-' + pad(when.getHours()) + pad(when.getMinutes());
  const base = 'bxt50-' + (String(tag || '').replace(/[^A-Za-z0-9]/g, '') || 'photo') + '-' + stamp;
  return Array.from({ length: n }, (_, i) => base + '-' + (i + 1) + '.jpg');
}

// Returns 'shared', 'downloaded', 'cancelled' or 'none'.
export async function keepPhotos(srcs, tag) {
  const list = (srcs || []).filter(Boolean);
  if (!list.length) return 'none';
  const names = photoNames(list.length, tag);
  const files = list.map((s, i) => photoFile(s, names[i]));
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  if (nav.canShare && nav.share && nav.canShare({ files })) {
    try { await nav.share({ files, title: names[0].replace(/-1\.jpg$/, '') }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  files.forEach(f => {
    const url = URL.createObjectURL(f), a = document.createElement('a');
    a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  return 'downloaded';
}
