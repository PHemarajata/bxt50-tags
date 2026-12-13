// ─────────────────────────────────────────────────────────────────────────────
// Plate reading with a registry check (P, 13 Dec 2026). Added on top of every other feature, test copy first.
//
// After a guard scans a ป้าย that should be on a car, the guard photographs the car's plate. The phone reads the
// plate from the photo and compares it with the plate on file for that ป้าย:
//   ตรง           same plate. The guard confirms and the check is saved with the photo.
//   ใกล้เคียง      same number and letters the reader often mixes up (or one digit off). The guard looks and decides.
//   ไม่ตรง        different plate. The two closest plates in the register are shown, with their ป้าย and room,
//                and the guard can tap one if that is the car's real plate. Reporting it opens the violation form
//                with the plate photo attached and the plate seen filled in.
// The guard can always fix the plate text by hand. What the reader saw, and whether it was typed or picked, is saved.
//
// The check is required for guards: the next-scan button and the back button wait until the check is saved.
// If there is no car to check, the guard picks a reason (ไม่มีรถจอดอยู่ / ถ่ายรูปไม่ได้) and that is saved instead.
// The office gets the same card but may skip it. The committee sees none of it.
//
// Reading happens on the phone (Tesseract OCR 5, Thai model, files in vendor/tesseract/, Apache-2.0). Photos are not
// sent to any reading service. The first read downloads about 5 MB once; after that the phone keeps the files.
// The image work and the plate matching are in app/plate-core.js.
// ─────────────────────────────────────────────────────────────────────────────
import * as P from './plate-core.js';
import { OFFENSES } from './offense.js';

const NOT_ON_CAR = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว'];
export const SKIP_REASONS = ['ไม่มีรถจอดอยู่', 'ถ่ายรูปไม่ได้'];
const VENDOR = new URL('../vendor/tesseract/', import.meta.url).href;
const GREEN = '#1B7F3B', AMBER = '#9A5B00', RED = '#B3261E', GREY = '#5B6B85';

// ── the OCR engine, loaded once on first use ────────────────────────────────
let engine = null;
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
}
function getEngine() {
  if (!engine) engine = (async () => {
    if (!window.Tesseract) await loadScript(VENDOR + 'tesseract.min.js');
    // OEM 1 = LSTM only, so the smaller core files are enough. The phone keeps the Thai model after the first time.
    return window.Tesseract.createWorker('tha', 1, { workerPath: VENDOR + 'worker.min.js', corePath: VENDOR, langPath: VENDOR, gzip: true });
  })().catch(e => { engine = null; throw e; });
  return engine;
}
function toCanvas(im) {
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  c.getContext('2d').putImageData(new ImageData(im.data, im.width, im.height), 0, 0); return c;
}
async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
}
// One decode gives both the photo to save (longest side 1280, as everywhere else) and the pixels to read (1600).
async function photoAndPixels(file) {
  const bmp = await decode(file);
  const draw = max => { const s = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c; };
  const save = draw(1280).toDataURL('image/jpeg', 0.72), px = draw(1600);
  return { photo: save, pixels: px.getContext('2d').getImageData(0, 0, px.width, px.height) };
}
export async function readPlateFromFile(file, moto) {
  const { photo, pixels } = await photoAndPixels(file);
  const w = await getEngine();
  const ocr = async (im, psm, wl) => { await w.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: wl }); const d = (await w.recognize(toCanvas(im))).data; return { text: d.text, conf: d.confidence }; };
  const r = await P.readPlate(pixels, ocr, { moto });
  return { photo, ...r };
}

const isMoto = serial => /^(MO|MR|OR)/.test(String(serial || ''));
const regOf = rec => [rec.plate, rec.plate_province].filter(Boolean).join(' ');

export function withPlateRead(Base) {
  return class extends Base {
    componentDidMount() {
      super.componentDidMount();
      // The browser back button waits for the plate check too (withNav set up this.onPop).
      if (this.onPop) {
        const inner = this.onPop;
        window.removeEventListener('popstate', inner);
        this.onPop = e => { if (this.platePending()) { this.navDepth = 0; this.trap && this.trap(); this.setState({ prBlock: true }); return; } inner(e); };
        window.addEventListener('popstate', this.onPop);
      }
    }

    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      const S = this.state;
      // A new ป้าย, or back to the scanner, starts a new check. A plate photo taken first (plate-first) belongs to
      // the ป้าย the guard then confirmed, so it stays.
      if (prevState.serial !== S.serial || (S.screen === 'scan' && prevState.screen !== 'scan')) {
        const keep = S.pr && S.pr.serial === S.serial && S.screen === 'record';
        if ((S.pr && !keep) || S.prDone || S.prBlock || S.prSkip) this.setState({ pr: keep ? S.pr : null, prDone: null, prBlock: false, prSkip: false });
      }
    }

    plateRec() {
      const S = this.state; if (!S.serial) return null;
      const rec = this.record(S.serial); if (!rec || !rec.serial) return null;
      return rec;
    }
    // Guards must finish the plate check before they leave a ป้าย that should be on a car and has a plate on file.
    platePending() {
      const S = this.state, rec = this.plateRec();
      if (S.role !== 'guard' || S.screen !== 'record' || !rec) return false;
      if (NOT_ON_CAR.includes((rec.tag_status || '').trim()) || !P.normPlate(rec.plate)) return false;
      return !S.prDone;
    }

    async onPlatePhoto(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      const serial = this.state.serial;
      this.setState({ pr: { serial, phase: window.Tesseract ? 'reading' : 'loading', photo: '', read: '', ocr: '', method: '' }, prBlock: false, prSkip: false, quickMsg: '' });
      try {
        const r = await readPlateFromFile(f, isMoto(serial));
        if (this.state.serial !== serial) return;
        this.setState({ pr: { serial, phase: 'done', photo: r.photo, read: r.norm ? r.plate : '', ocr: r.norm ? r.plate : '', found: r.found, method: r.norm ? 'อ่านจากรูป' : 'พิมพ์เอง' } });
      } catch (err) {
        // The photo still counts: the guard can type the plate.
        let photo = '';
        try { photo = (await photoAndPixels(f)).photo; } catch (e2) {}
        if (this.state.serial !== serial) return;
        this.setState({ pr: { serial, phase: 'done', photo, read: '', ocr: '', method: 'พิมพ์เอง', failed: true } });
      }
    }

    // ── Plate first (P, 13 Dec 2026): at night the plate is easier to photograph than the QR on the ป้าย. The guard
    // photographs the plate from the scan screen, then must still confirm the ป้าย by scanning its QR or typing its
    // number. Only then does the app compare the two. The ป้าย number the register gives for that plate is not shown
    // before that, so the guard has to read the ป้าย itself.
    async onPlateFirst(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      if (this.stopCam) this.stopCam();
      this.setState({ pf: { phase: window.Tesseract ? 'reading' : 'loading', photo: '', read: '', ocr: '', method: '' }, lookupError: '' });
      try {
        // The ป้าย is not known yet, so try a car plate first and a two-row motorcycle plate if that finds nothing.
        let r = await readPlateFromFile(f, false);
        if (!r.norm) { const m = await readPlateFromFile(f, true); if (m.norm) r = m; }
        this.setState({ pf: { phase: 'done', photo: r.photo, read: r.norm ? r.plate : '', ocr: r.norm ? r.plate : '', found: r.found, method: r.norm ? 'อ่านจากรูป' : 'พิมพ์เอง' } });
      } catch (err) {
        let photo = '';
        try { photo = (await photoAndPixels(f)).photo; } catch (e2) {}
        this.setState({ pf: { phase: 'done', photo, read: '', ocr: '', method: 'พิมพ์เอง', failed: true } });
      }
    }
    setFirstText(val) {
      this.setState(st => ({ pf: st.pf && { ...st.pf, read: val, method: st.pf.ocr && P.normPlate(val) === P.normPlate(st.pf.ocr) ? 'อ่านจากรูป' : 'พิมพ์เอง' }, lookupError: '' }));
    }
    go(serial, ...rest) {
      const pf = this.state.pf;
      if (pf && pf.phase !== 'done') return false;
      if (pf && P.normPlate(pf.read).length < 2) { this.setState({ lookupError: 'พิมพ์ทะเบียนรถที่เห็นก่อน แล้วจึงสแกนหรือพิมพ์เลขป้าย' }); return false; }
      const r = super.go(serial, ...rest);
      if (r !== false && pf) this.setState(st => ({ pr: { ...pf, serial: st.serial, first: true }, pf: null }));
      return r;
    }

    setPlateText(val) {
      this.setState(st => ({ pr: st.pr && { ...st.pr, read: val, method: P.normPlate(val) === P.normPlate(st.pr.ocr) && st.pr.ocr ? 'อ่านจากรูป' : 'พิมพ์เอง' } }));
    }
    pickPlate(plate) { this.setState(st => ({ pr: st.pr && { ...st.pr, read: P.prettyPlate(P.normPlate(plate)), method: 'เลือกจากรายการ' } })); }

    async saveCheck(result, reason) {
      const S = this.state, pr = S.pr || {}, serial = S.serial;
      if (S.prSaving) return;
      this.setState({ prSaving: true, quickMsg: '' });
      const body = result === 'ไม่ได้ตรวจ'
        ? { action: 'plateCheck', serial, result, skip_reason: reason }
        : { action: 'plateCheck', serial, result, seen: pr.read, read: pr.ocr, method: pr.method, photos_b64: pr.photo ? [pr.photo.split(',')[1]] : [] };
      try {
        const j = await this.post(body);
        this.setState(j && j.ok ? { prSaving: false, prDone: result, prBlock: false, prSkip: false, plateOk: result === 'ตรง' ? serial : S.plateOk } : { prSaving: false, quickMsg: (j && j.error) || 'บันทึกไม่สำเร็จ ลองอีกครั้ง' });
      } catch (e) { this.setState({ prSaving: false, quickMsg: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    // Mismatch: the violation form, like the quick report in offense.js, with the plate photo and the plate seen.
    reportPlate() {
      const S = this.state, pr = S.pr || {}, rec = this.plateRec() || {};
      const o = OFFENSES.find(x => x.plate);
      this.openEdit('vio');
      this.setState(st => ({ form: { ...st.form, type: o.type }, vioPhotos: pr.photo ? [pr.photo] : [], quick: { ...o, registered: regOf(rec) }, seenPlate: pr.read || '', quickMsg: '' }));
    }

    async post(body) {
      const S = this.state, pr = S.pr;
      if (body && body.action === 'addViolation' && S.quick && S.quick.plate && pr && pr.serial === S.serial) body = { ...body, plate_read: { read: pr.ocr || '', method: pr.method || '' } };
      const j = await super.post(body);
      if (body && body.action === 'addViolation' && j && j.ok && S.quick && S.quick.plate) this.setState({ prDone: 'ไม่ตรง', prBlock: false });
      return j;
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, rec = v.rec || {};
      const pending = this.platePending();
      const guard = fn => fn && (() => { if (this.platePending()) { this.setState({ prBlock: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); } else return fn(); });
      const out = { ...v, rescan: guard(v.rescan), back: guard(v.back) };
      const pf = S.pf;
      const canFirst = (S.role === 'guard' || S.role === 'office') && v.isScan;
      out.plateFirst = canFirst ? {
        onPhoto: e => this.onPlateFirst(e),
        active: !!pf,
        busy: pf && pf.phase !== 'done' ? (pf.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
        done: pf && pf.phase === 'done' ? {
          photo: pf.photo || false, read: pf.read, setRead: e => this.setFirstText(e.target.value),
          note: pf.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ พิมพ์ทะเบียนที่เห็น' : !pf.read ? 'อ่านทะเบียนไม่ได้ พิมพ์ทะเบียนที่เห็น หรือถ่ายใหม่' : false,
          inRegister: !pf.read ? false : (S.tags || []).some(t => P.normPlate(t.plate) && P.normPlate(t.plate) === P.normPlate(pf.read)) ? 'ทะเบียนนี้มีในระบบ' : 'ไม่พบทะเบียนนี้ในระบบ',
        } : false,
        cancel: () => this.setState({ pf: null, lookupError: '' }),
      } : false;
      // While a plate-first check waits for its ป้าย, the ป้าย has to come from the QR or the number on it,
      // not from a search by plate.
      if (pf) { out.canSearch = false; out.demoChips = false; out.results = []; }
      if (!v.quickCheck || !v.quickCheck.showCheck) return { ...out, plateRead: false };

      const registered = regOf(rec), pr = S.pr && S.pr.serial === rec.serial ? S.pr : null;
      const done = S.prDone;
      const all = (S.tags || []).filter(t => P.normPlate(t.plate).length >= 3).map(t => ({ plate: t.plate, serial: t.serial, room_no: t.room_no }));
      const m = pr && pr.phase === 'done' ? P.matchRegistry(pr.read, rec.plate, all) : null;
      const look = !m ? null : {
        match: { text: '✓ ตรงกับทะเบียนที่ลงไว้', color: GREEN, bg: '#E4F4E8' },
        near: { text: 'ใกล้เคียง ดูด้วยตาว่าตรงไหม', color: AMBER, bg: '#FFF1D6' },
        mismatch: { text: '✗ ไม่ตรงกับทะเบียนที่ลงไว้', color: RED, bg: '#FDECEA' },
        none: { text: 'อ่านไม่ได้ พิมพ์ทะเบียนที่เห็น หรือถ่ายใหม่', color: GREY, bg: '#F7F8FB' },
      }[m.result];
      const plateRead = {
        registered: registered || 'ไม่มีทะเบียนในระบบ',
        required: pending,
        block: pending && S.prBlock ? 'ต้องตรวจทะเบียนรถคันนี้ก่อน จึงจะสแกนป้ายถัดไปได้' : false,
        doneText: done ? { 'ตรง': '✓ ทะเบียนตรง · บันทึกแล้ว', 'ไม่ตรง': '✗ ทะเบียนไม่ตรง · แจ้งแล้ว', 'ไม่ได้ตรวจ': 'ไม่ได้ตรวจทะเบียน · บันทึกเหตุผลแล้ว' }[done] : false,
        doneColor: done === 'ตรง' ? GREEN : done === 'ไม่ตรง' ? RED : GREY,
        canTake: !done && !(pr && pr.phase !== 'done'),
        takeLabel: pr ? 'ถ่ายใหม่' : 'ถ่ายรูปทะเบียนรถ',
        onPhoto: e => this.onPlatePhoto(e),
        busy: pr && pr.phase !== 'done' ? (pr.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
        result: !done && m ? {
          photo: pr.photo || false,
          note: pr.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ พิมพ์ทะเบียนที่เห็น' : pr.found === false ? 'หาป้ายทะเบียนในรูปไม่เจอ ถ่ายใกล้ขึ้น หรือพิมพ์ทะเบียนที่เห็น' : false,
          read: pr.read, setRead: e => this.setPlateText(e.target.value),
          first: pr.first ? 'ถ่ายทะเบียนก่อน แล้วยืนยันเลขป้าย ' + rec.serial : false,
          how: pr.method === 'อ่านจากรูป' ? 'ระบบอ่านจากรูป แก้ได้ถ้าอ่านผิด' : pr.method === 'เลือกจากรายการ' ? 'เลือกจากรายการ' : pr.ocr ? 'แก้จากที่ระบบอ่านได้ (' + pr.ocr + ')' : 'พิมพ์เอง',
          lookText: look.text, lookColor: look.color, lookBg: look.bg,
          closest: m.result === 'match' ? [] : m.closest.map(x => ({
            plate: P.prettyPlate(P.normPlate(x.plate)), line: 'ป้าย ' + x.serial + (x.room_no ? ' · ห้อง ' + x.room_no : '') + (x.serial === rec.serial ? ' · ป้ายนี้' : ''),
            pick: () => this.pickPlate(x.plate),
          })),
          hasClosest: m.result !== 'match' && m.closest.length > 0,
          canMatch: m.result === 'match' || m.result === 'near',
          matchLabel: m.result === 'near' ? '✓ ตรง (ดูแล้ว)' : '✓ ยืนยัน ทะเบียนตรง',
          onMatch: () => this.saveCheck('ตรง'),
          canReport: m.result !== 'match' && m.result !== 'none',
          onReport: () => this.reportPlate(),
          saving: !!S.prSaving,
        } : false,
        canSkip: pending && !(pr && pr.phase !== 'done'),
        skipOpen: !!S.prSkip,
        toggleSkip: () => this.setState(st => ({ prSkip: !st.prSkip })),
        skips: SKIP_REASONS.map(r => ({ label: r, pick: () => this.saveCheck('ไม่ได้ตรวจ', r) })),
      };
      return { ...out, plateRead };
    }
  };
}
