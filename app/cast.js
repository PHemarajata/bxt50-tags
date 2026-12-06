// Committee pets for the scanner app, from the Brixton Pet & Play design system (components/artwork/cast.js).
// Design system rules kept here:
//   - one pet per screen, and a different pet on each screen at any moment
//   - the seven pets are drawn in different styles, so two of them never share a screen
//   - no accidental clipping: every cut shows the whole figure and its white keyline
//
// Review of 6 December 2026: all 103 cuts in the design system were checked by eye and by script.
// Left out: toom/hero (see-through chest, ears and tail cut off at the edge), makuea-mangkood/hello
// (the orange cat's face is missing), meow/notice (see-through board), khaitoon/parcel (stray blob),
// and every head-only cut (head-*): they end in a ragged neck with white blobs, and khaitoon/head-surprised
// shows a third ear. The cuts shipped in assets/cast/ were cleaned with
// the same steps for every pet: loose specks and ghost pixels removed, keyline corners rounded, 220 px tall.
// Mali & Khanom were retired on 9 October 2026 and are not used here.

export const CAST = [
  { key: 'khaitoon', th: 'ไข่ตุ๋น', owner: 'khun Fern' },
  { key: 'jeed', th: 'จี๊ด', owner: 'khun Fern' },
  { key: 'makuea-mangkood', th: 'มะเขือ & มังคุด', owner: 'khun Benz' },
  { key: 'jujee', th: 'จู๋จี๋', owner: 'P' },
  { key: 'raptor', th: 'Raptor', owner: 'khun Eye' },
  { key: 'toom', th: 'ตู้ม', owner: 'khun Fern' },
  { key: 'meow', th: 'เหมียว', owner: 'P' },
];

// The app's screens, in the order pets are handed out.
// recordOk / recordBad are the two faces of the tag result screen (valid vs. suspended, expired, lost or cancelled).
export const SCREENS = ['login', 'scan', 'recordOk', 'recordBad', 'history', 'users', 'edit'];

// The pose each pet uses on each screen, picked by hand so every pet has a pose that fits every screen:
// a wave or a front view to welcome, a peek or a small full-body pose under the scanner, a warm pose
// for a valid tag, a raised paw, a notice, a blank sign or a pet turning away for a tag with a problem, a notice for
// history, a standing pose for the user list and a cleaning or repair pose for the edit form.
export const POSES = {
  "khaitoon":         { login: 'hello', scan: 'hello', recordOk: 'hero', recordBad: 'notice', history: 'notice', users: 'hero', edit: 'clean' },
  "jeed":             { login: 'hello', scan: 'parcel', recordOk: 'hero', recordBad: 'notice', history: 'notice', users: 'hero', edit: 'clean' },
  "makuea-mangkood":  { login: 'front', scan: 'peek', recordOk: 'love', recordBad: 'sign', history: 'sign', users: 'hero', edit: 'clean' },
  "jujee":            { login: 'hello', scan: 'peek', recordOk: 'love', recordBad: 'sign', history: 'sign', users: 'hero', edit: 'clean' },
  "raptor":           { login: 'front', scan: 'side', recordOk: 'front', recordBad: 'back', history: 'clean', users: 'hero', edit: 'repair' },
  "toom":             { login: 'side', scan: 'walk', recordOk: 'play', recordBad: 'back', history: 'roll', users: 'side', edit: 'walk' },
  "meow":             { login: 'hello', scan: 'sit', recordOk: 'sit', recordBad: 'stop', history: 'sign', users: 'hero', edit: 'clean' },
};

/** One pet per screen for line-up number `seq`. Screen i gets pet (seq + i) mod 7, so the seven screens
 *  always show all seven pets, and each new line-up moves every pet on to the next screen. */
export function castFor(seq = 0) {
  const out = {};
  SCREENS.forEach((screen, i) => {
    const c = CAST[(seq + i) % CAST.length], pose = POSES[c.key][screen];
    out[screen] = { key: c.key, pose, th: c.th, name: `${c.key}-${pose}`, src: `assets/cast/${c.key}/${pose}.webp` };
  });
  return out;
}

// The line-up moves on each time a person opens a new screen or a new tag record,
// and the count is kept on the phone so the next visit carries on where this one stopped.
const SEQ_KEY = 'bxt-cast-seq';
let seq = Number((() => { try { return localStorage.getItem(SEQ_KEY); } catch { return 0; } })()) || 0;
let lastPage = null;
export function castForPage(page) {
  if (page !== lastPage) {
    if (lastPage !== null) { seq = (seq + 1) % 7000; try { localStorage.setItem(SEQ_KEY, String(seq)); } catch {} }
    lastPage = page;
  }
  return castFor(seq);
}
