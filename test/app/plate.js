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
// The office gets the same card but may skip it. The committee gets it too (P, 19 Dec 2026: committee scans "recorded
// and photos saved like the office user's scan"), and saves a mismatch as a check, since it reports no violations.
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
const ocrWith = w => async (im, psm, wl) => { await w.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: wl }); const d = (await w.recognize(toCanvas(im))).data; return { text: d.text, conf: d.confidence }; };
export async function readPlateFromFile(file, moto, samples) {
  const { photo, pixels } = await photoAndPixels(file);
  const r = await P.readPlate(pixels, ocrWith(await getEngine()), { moto, samples });
  return { photo, ...r };
}

const isMoto = serial => /^(MO|MR|OR)/.test(String(serial || ''));
// The part of the camera picture that sits under the orange frame (P, 13 Dec 2026: the reader looked above the
// frame, because it read the whole picture). The video fills its box with object-fit: cover, so the picture is
// scaled to cover the box and centred, and its edges are cut off. vr and br are the video's and the frame's
// on-screen boxes. A small margin is added, so a plate touching the frame's edge is still read whole.
export function frameCrop(vw, vh, vr, br, margin = 0.04) {
  if (!vw || !vh || !vr || !br || !vr.width || !vr.height || !br.width || !br.height) return null;
  const s = Math.max(vr.width / vw, vr.height / vh), ox = vr.left + (vr.width - vw * s) / 2, oy = vr.top + (vr.height - vh * s) / 2;
  const mx = br.width * margin, my = br.height * margin;
  const x0 = Math.max(0, (br.left - mx - ox) / s), y0 = Math.max(0, (br.top - my - oy) / s);
  const x1 = Math.min(vw, (br.left + br.width + mx - ox) / s), y1 = Math.min(vh, (br.top + br.height + my - oy) / s);
  if (x1 - x0 < 16 || y1 - y0 < 16) return null;
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}
// The frame's shape: a car plate is about 2.2 times as wide as tall, a motorcycle plate about 1.4. When the kind is
// not known (plate first, teaching), a shape in between.
const frameAspect = (target, moto) => (moto ? 1.4 : target === 'pr' ? 2.2 : 1.9);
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
      if (S.plateCam && (prevState.serial !== S.serial || prevState.screen !== S.screen)) this.stopPlateCam();
      // Plate read on the scan screen: bring the QR step into view (P, 17 Dec 2026: "หลังจากสแกนทะเบียนรถเลื่อนขึ้นสแกนคิวอาร์อัตโนมัติ").
      if (S.screen === 'scan' && S.pf && S.pf.phase === 'done' && !(prevState.pf && prevState.pf.phase === 'done')) {
        setTimeout(() => { const el = typeof document !== 'undefined' && document.querySelector('[data-qr-box]'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, 60);
      }
      if (prevState.serial !== S.serial || (S.screen === 'scan' && prevState.screen !== 'scan')) {
        const keep = S.pr && S.pr.serial === S.serial && S.screen === 'record';
        if ((S.pr && !keep) || S.prDone || S.prBlock || S.prSkip) this.setState({ pr: keep ? S.pr : null, prDone: null, prBlock: false, prSkip: false });
      }
    }

    plateInRegister(read) { const k = P.normPlate(read); return !!k && (this.state.tags || []).some(t => P.normPlate(t.plate) === k); }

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
        const r = await readPlateFromFile(f, isMoto(serial), this.letters);
        if (this.state.serial !== serial) return;
        this.setState({ pr: { serial, phase: 'done', photo: r.photo, read: r.norm ? r.plate : '', ocr: r.norm ? r.plate : '', found: r.found, glyphs: r.glyphs, reads: r.reads, method: r.norm ? 'อ่านจากรูป' : 'พิมพ์เอง' } });
      } catch (err) {
        // The photo still counts: the guard can type the plate.
        let photo = '';
        try { photo = (await photoAndPixels(f)).photo; } catch (e2) {}
        if (this.state.serial !== serial) return;
        this.setState({ pr: { serial, phase: 'done', photo, read: '', ocr: '', method: 'พิมพ์เอง', failed: true } });
      }
    }

    // ── Live plate scan (P, 13 Dec 2026): like the QR scanner, the camera stays open and the phone keeps reading
    // frames until it is sure of the plate (see below). That frame is
    // kept as the plate photo. target 'pf' feeds the plate-first panel, 'pr' the plate card on a ป้าย.
    plateVideo(el) { this.pvEl = el; }
    plateFrame(el) { this.pbEl = el; }
    async startPlateCam(target) {
      if (this.pcStream) return;
      if (this.stopCam) this.stopCam();
      const serial = this.state.serial, moto = target === 'pr' && isMoto(serial);
      const aspect = frameAspect(target, moto);
      const set = msg => this.setState({ plateCam: { target, msg, aspect, torch: !!(this.pcTorch && this.pcTorch.on), canTorch: !!this.pcTorch } });
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { this.setState({ plateCam: null, quickMsg: 'เบราว์เซอร์นี้เปิดกล้องไม่ได้ ใช้ถ่ายรูปแทน' }); return; }
      set('กำลังเปิดกล้อง…');
      try {
        this.pcStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      } catch (e) { this.pcStream = null; this.setState({ plateCam: null, quickMsg: 'เปิดกล้องไม่ได้ อนุญาตการใช้กล้องในการตั้งค่าเบราว์เซอร์ หรือใช้ถ่ายรูปแทน' }); return; }
      const track = this.pcStream.getVideoTracks()[0];
      try { const cap = track.getCapabilities ? track.getCapabilities() : {}; this.pcTorch = cap.torch ? { track, on: false } : null; } catch (e) { this.pcTorch = null; }
      const v = this.pvEl; if (!v) { this.stopPlateCam(); return; }
      v.setAttribute('playsinline', ''); v.muted = true; v.srcObject = this.pcStream;
      try { await v.play(); } catch (e) {}
      set(window.Tesseract ? 'เล็งป้ายทะเบียนให้อยู่ในกรอบ' : 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…');
      let ocr;
      try { ocr = ocrWith(await getEngine()); } catch (e) { this.stopPlateCam(); this.setState({ quickMsg: 'โหลดตัวอ่านทะเบียนไม่สำเร็จ ใช้ถ่ายรูปแล้วพิมพ์ทะเบียนแทน' }); return; }
      set('เล็งป้ายทะเบียนให้อยู่ในกรอบ ถือนิ่ง ๆ');
      // Take a read once two frames in a row agree. On a ป้าย, a read that equals its own registered plate is taken at
      // once. A single read that happens to equal some other car's plate is not enough (one wrong digit would do that).
      const own = target === 'pr' ? P.normPlate((this.record(serial) || {}).plate) : '';
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
      const started = Date.now(); let last = '', tries = 0;
      while (this.pcStream) {
        if (v.readyState >= 2 && v.videoWidth) {
          const sc = Math.min(1, (target === 'teach' ? 1920 : 1600) / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * sc); canvas.height = Math.round(v.videoHeight * sc);
          const shotAt = Date.now();
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          // Read only what is inside the orange frame. The whole picture is still kept as the photo.
          let fc = null;
          try { fc = this.pbEl && v.getBoundingClientRect ? frameCrop(v.videoWidth, v.videoHeight, v.getBoundingClientRect(), this.pbEl.getBoundingClientRect()) : null; } catch (e) { fc = null; }
          let r = null;
          try {
            const px = fc ? ctx.getImageData(Math.round(fc.x * sc), Math.round(fc.y * sc), Math.max(1, Math.round(fc.w * sc)), Math.max(1, Math.round(fc.h * sc))) : ctx.getImageData(0, 0, canvas.width, canvas.height);
            // The kind of plate is known only on a ป้าย. Plate first and teaching look for both a car's single row and a
            // motorcycle's two rows in the same read ('auto').
            r = await this.readFrame(px, ocr, target === 'pr' ? moto : 'auto');
          } catch (e) { r = null; }
          tries++;
          if (!this.pcStream) break;
          // Teaching needs letter shapes, so a read that cut out no letters does not count.
          const k = r && r.norm && (target !== 'teach' || (r.glyphs || []).some(Boolean)) ? r.norm : '';
          // Teaching does not snap by itself (P: too quick). The office taps ถ่าย, and the first frame taken after the tap
          // that has letters in it is used.
          const take = target === 'teach' ? !!this.pcSnap && shotAt >= this.pcSnap && !!k : k && k.length >= 3 && (k === last || (own && k === own));
          if (target === 'teach' && this.pcSnap && !k) set('ยังตัดตัวอักษรไม่ได้ ถือนิ่ง ๆ ให้ป้ายเต็มกรอบ');
          if (take) {
            this.pcSnap = 0;
            const save = document.createElement('canvas'), s2 = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
            save.width = Math.round(canvas.width * s2); save.height = Math.round(canvas.height * s2);
            save.getContext('2d').drawImage(canvas, 0, 0, save.width, save.height);
            const shot = { phase: 'done', photo: save.toDataURL('image/jpeg', 0.72), read: r.plate, ocr: r.plate, found: true, glyphs: r.glyphs, reads: r.reads, method: 'สแกนสด' };
            this.stopPlateCam();
            if (target === 'teach') { this.setState({ teach: this.teachOf(r), teachMsg: '' }); return; }
            if (target === 'lk') { if (this.state.screen === 'lookup') this.setState({ lk: shot, lkMsg: '', lkDone: '' }); return; }
            // Plate first: open the QR scanner straight away so the guard only has to point at the ป้าย next.
            if (target === 'pf') this.setState({ pf: shot, lookupError: '' }, () => { if (this.state.screen === 'scan' && this.state.pf) try { this.startCam(); } catch (e) {} });
            else if (this.state.serial === serial) this.setState({ pr: { ...shot, serial }, prBlock: false, prSkip: false, quickMsg: '' });
            return;
          }
          last = k || '';
          if (target === 'teach') { if (!this.pcSnap) set(k ? 'เห็น ' + r.plate + ' · แตะ ถ่าย เมื่อพร้อม' : 'เล็งป้ายทะเบียนให้อยู่ในกรอบ แล้วแตะ ถ่าย'); }
          else set(k ? 'อ่านได้ ' + r.plate + ' · ถือนิ่ง ๆ อีกนิด' : Date.now() - started > 15000 ? 'ยังอ่านไม่ได้ ขยับเข้าใกล้ เปิดไฟฉาย หรือใช้ถ่ายรูปแทน' : 'เล็งป้ายทะเบียนให้อยู่ในกรอบ ถือนิ่ง ๆ');
        }
        await new Promise(res => setTimeout(res, 60));
      }
    }
    readFrame(px, ocr, moto) { return P.readPlate(px, ocr, { moto, samples: this.letters }); }
    stopPlateCam() {
      const st = this.pcStream; this.pcStream = null; this.pcSnap = 0;
      if (st) st.getTracks().forEach(t => t.stop());
      this.pcTorch = null;
      if (this.pvEl) this.pvEl.srcObject = null;
      if (this.state.plateCam) this.setState({ plateCam: null });
    }
    async togglePlateTorch() {
      const t = this.pcTorch; if (!t) return;
      try { await t.track.applyConstraints({ advanced: [{ torch: !t.on }] }); t.on = !t.on; } catch (e) {}
      this.setState(st => ({ plateCam: st.plateCam && { ...st.plateCam, torch: t.on } }));
    }
    componentWillUnmount() { this.stopPlateCam(); if (super.componentWillUnmount) super.componentWillUnmount(); }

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
        // The ป้าย is not known yet, so look for a car's single row and a motorcycle's two rows together.
        let r = await readPlateFromFile(f, 'auto', this.letters);
        if (!r.norm) { const m = await readPlateFromFile(f, true, this.letters); if (m.norm) r = m; }
        this.setState({ pf: { phase: 'done', photo: r.photo, read: r.norm ? r.plate : '', ocr: r.norm ? r.plate : '', found: r.found, glyphs: r.glyphs, reads: r.reads, method: r.norm ? 'อ่านจากรูป' : 'พิมพ์เอง' } });
      } catch (err) {
        let photo = '';
        try { photo = (await photoAndPixels(f)).photo; } catch (e2) {}
        this.setState({ pf: { phase: 'done', photo, read: '', ocr: '', method: 'พิมพ์เอง', failed: true } });
      }
    }
    // A violation opened on a ป้าย whose plate was just read starts with that plate in the seen-plate box.
    openEdit(kind, ...rest) {
      const r = super.openEdit(kind, ...rest);
      const S = this.state, pr = S.pr;
      if (kind === 'vio' && pr && pr.serial === S.serial && pr.read) this.setState({ seenPlate: pr.read });
      return r;
    }
    setFirstText(val) {
      this.setState(st => ({ pf: st.pf && { ...st.pf, taught: false, read: val, method: st.pf.ocr && P.normPlate(val) === P.normPlate(st.pf.ocr) ? (st.pf.method === 'สแกนสด' ? 'สแกนสด' : 'อ่านจากรูป') : 'พิมพ์เอง' }, lookupError: '' }));
    }
    go(serial, ...rest) {
      const pf = this.state.pf;
      if (pf && pf.phase !== 'done') return false;
      if (pf && P.normPlate(pf.read).length < 2) { this.setState({ lookupError: 'พิมพ์ทะเบียนรถที่เห็นก่อน แล้วจึงสแกนหรือพิมพ์เลขป้าย' }); return false; }
      const r = super.go(serial, ...rest);
      if (r !== false && pf) this.setState(st => ({ pr: { ...pf, serial: st.serial, first: true }, pf: null, pfTeachMsg: '', pfTeachDone: '' }));
      return r;
    }

    setPlateText(val) {
      this.setState(st => ({ pr: st.pr && { ...st.pr, read: val, method: P.normPlate(val) === P.normPlate(st.pr.ocr) && st.pr.ocr ? (st.pr.method === 'สแกนสด' ? 'สแกนสด' : 'อ่านจากรูป') : 'พิมพ์เอง' } }));
    }
    pickPlate(plate) { this.setState(st => ({ pr: st.pr && { ...st.pr, read: P.prettyPlate(P.normPlate(plate)), method: 'เลือกจากรายการ' } })); }

    async saveCheck(result, reason) {
      const S = this.state, pr = S.pr || {}, serial = S.serial;
      if (S.prSaving) return;
      this.setState({ prSaving: true, quickMsg: '' });
      const body = result === 'ไม่ได้ตรวจ'
        ? { action: 'plateCheck', serial, result, skip_reason: reason }
        : { action: 'plateCheck', serial, result, seen: pr.read, read: pr.ocr, method: pr.method, photos_b64: pr.photo ? [pr.photo.split(',')[1]] : [] };
      // Letter learning (P, 13 Dec 2026): when the plate on the car is confirmed as the ป้าย's registered plate, the
      // shape of each letter goes with the check, labelled with the registered letter. The Sheet keeps them and every
      // phone gets them with the register, so a letter fixed once is read right on every guard phone.
      const rec = this.plateRec() || {};
      const learn = result === 'ตรง' && pr.glyphs && P.normPlate(pr.read) && P.normPlate(pr.read) === P.normPlate(rec.plate) ? P.learnSamples(pr.glyphs, rec.plate) : [];
      if (learn.length) body.letters = learn;
      try {
        const j = await this.post(body);
        if (j && j.ok && learn.length) this.letters = [...(this.letters || []), ...learn];
        this.setState(j && j.ok ? { prSaving: false, prDone: result, prBlock: false, prSkip: false, plateOk: result === 'ตรง' ? serial : S.plateOk } : { prSaving: false, quickMsg: (j && j.error) || 'บันทึกไม่สำเร็จ ลองอีกครั้ง' });
      } catch (e) { this.setState({ prSaving: false, quickMsg: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    // Mismatch: the violation form, like the quick report in offense.js, with the plate photo and the plate seen.
    reportPlate(id) {
      const S = this.state, pr = S.pr || {}, rec = this.plateRec() || {};
      const o = OFFENSES.find(x => id ? x.id === id : x.plate);
      this.openEdit('vio');
      this.setState(st => ({ form: { ...st.form, type: o.type }, vioPhotos: pr.photo ? [pr.photo] : [], quick: { ...o, registered: regOf(rec) }, seenPlate: pr.read || '', quickMsg: '' }));
    }

    // ── Teach letters (P, 13 Dec 2026): the office can teach the reader from any plate, also one that is not in the
    // register. Scan or photograph a plate, check the letter under each cut-out shape, fix it if it was read wrong,
    // and save. Only the shapes go to the Sheet (LetterSamples, the same tab as letters learned from checks), with no
    // photo, no plate and no check record. A box left empty is not saved, so a cut-out that is not a letter can be
    // skipped.
    openTeach() {
      if (this.stopCam) this.stopCam();
      this.setState({ screen: 'teach', serial: null, teach: null, teachMsg: '', teachDone: '' });
    }
    teachOf(r) {
      const cuts = (r.glyphs || []).map((gl, i) => ({ gl, ch: (r.reads || [])[i] || '' })).filter(c => c.gl);
      return { phase: 'done', plate: r.plate || '', cuts };
    }
    async onTeachPhoto(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      this.setState({ teach: { phase: window.Tesseract ? 'reading' : 'loading', cuts: [] }, teachMsg: '', teachDone: '' });
      try {
        let r = await readPlateFromFile(f, 'auto', this.letters);
        if (!(r.glyphs || []).some(Boolean)) { const m = await readPlateFromFile(f, true, this.letters); if ((m.glyphs || []).some(Boolean)) r = m; }
        this.setState({ teach: this.teachOf(r) });
      } catch (err) { this.setState({ teach: { phase: 'done', plate: '', cuts: [], failed: true } }); }
    }
    setTeachCh(i, val) {
      const ch = String(val || '').replace(/[๐-๙]/g, d => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d)).replace(/[^0-9ก-ฮ]/g, '').slice(-1); // a digit too: a leading 3 can be cut out as a letter
      this.setState(st => ({ teach: st.teach && { ...st.teach, cuts: st.teach.cuts.map((c, j) => (j === i ? { ...c, ch } : c)) }, teachMsg: '' }));
    }
    async saveTeach() {
      const S = this.state, t = S.teach;
      if (!t || S.teachSaving) return;
      const letters = t.cuts.filter(c => c.gl && /^[0-9ก-ฮ]$/.test(c.ch)).map(c => ({ ch: c.ch, g: c.gl.g, ar: c.gl.ar }));
      if (!letters.length) { this.setState({ teachMsg: 'ใส่ตัวอักษรหรือตัวเลขใต้รูปอย่างน้อย 1 ตัว' }); return; }
      this.setState({ teachSaving: true, teachMsg: '' });
      try {
        const j = await this.post({ action: 'teachLetters', letters });
        if (j && j.ok) {
          this.letters = [...(this.letters || []), ...letters];
          this.setState({ teachSaving: false, teach: null, teachDone: 'สอนแล้ว ' + letters.length + ' ตัว: ' + letters.map(x => x.ch).join(' ') });
        } else this.setState({ teachSaving: false, teachMsg: (j && j.error) || 'บันทึกไม่สำเร็จ ลองอีกครั้ง' });
      } catch (e) { this.setState({ teachSaving: false, teachMsg: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    // ── Plate lookup (P, 16 Dec 2026: "a mode where I can just scan the license plate and have it looked up and show
    // the tag number, with opportunity to edit misread license plate for training"). Office only, like teaching: guards
    // still have to read the ป้าย itself (plate first). The camera opens at once. The plate read is looked up in the
    // register as it stands in the box, so fixing a misread plate looks it up again. Nothing is saved for a lookup.
    // บันทึกเพื่อสอนตัวอ่าน sends only the letter shapes, labelled from the plate in the box (LetterSamples, like the
    // teach screen), and only when the plate was fixed by hand or is exactly a registered plate, so a wrong read is
    // never taught as right.
    openLookup() {
      if (this.stopCam) this.stopCam();
      this.setState({ screen: 'lookup', serial: null, lk: null, lkMsg: '', lkDone: '', lkSerial: '', pf: null }, () => this.startPlateCam('lk'));
    }
    async onLookupPhoto(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      this.setState({ lk: { phase: window.Tesseract ? 'reading' : 'loading', photo: '', read: '', ocr: '' }, lkMsg: '', lkDone: '' });
      try {
        let r = await readPlateFromFile(f, 'auto', this.letters);
        if (!r.norm) { const m = await readPlateFromFile(f, true, this.letters); if (m.norm) r = m; }
        this.setState({ lk: { phase: 'done', photo: r.photo, read: r.norm ? r.plate : '', ocr: r.norm ? r.plate : '', found: r.found, glyphs: r.glyphs, reads: r.reads, method: 'อ่านจากรูป' } });
      } catch (err) {
        let photo = '';
        try { photo = (await photoAndPixels(f)).photo; } catch (e2) {}
        this.setState({ lk: { phase: 'done', photo, read: '', ocr: '', failed: true } });
      }
    }
    setLookupText(val) { this.setState(st => ({ lk: st.lk && { ...st.lk, read: val, taught: false }, lkMsg: '', lkDone: '' })); }
    // Teach the reader from a plate just read, before anything else is done with it (P, 17 Dec 2026: "send feedback to
    // train misread plates immediately after scanning before checking QR Or recording violations"). key is 'lk' (the
    // lookup) or 'pf' (plate first). Only the letter shapes are sent, labelled from the plate in the box.
    async teachFrom(key) {
      const S = this.state, rd = S[key], msg = key === 'lk' ? 'lkMsg' : 'pfTeachMsg', done = key === 'lk' ? 'lkDone' : 'pfTeachDone';
      if (!rd || S.teachSaving) return;
      const letters = P.fixSamples(rd.glyphs, rd.read);
      if (!letters.length) return;
      this.setState({ teachSaving: true, [msg]: '' });
      try {
        const j = await this.post({ action: 'teachLetters', letters });
        if (j && j.ok) {
          this.letters = [...(this.letters || []), ...letters];
          this.setState(st => ({ teachSaving: false, [key]: st[key] && { ...st[key], taught: true }, [done]: 'สอนแล้ว ' + letters.length + ' ตัว: ' + letters.map(x => x.ch).join(' ') }));
        } else this.setState({ teachSaving: false, [msg]: (j && j.error) || 'บันทึกไม่สำเร็จ ลองอีกครั้ง' });
      } catch (e) { this.setState({ teachSaving: false, [msg]: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' }); }
    }
    saveLookupTeach() { return this.teachFrom('lk'); }
    // What the teach block shows for a plate read rd: the shapes with the letter each would be taught as, a note, and
    // whether saving is allowed. Saving is allowed only when the plate was fixed by hand or is exactly a registered
    // plate, so a wrong read is never taught as right.
    teachVals(rd, key) {
      const S = this.state, k = P.normPlate(rd.read), fixed = !!k && k !== P.normPlate(rd.ocr);
      const inReg = k.length >= 3 && (S.tags || []).some(t => P.normPlate(t.plate) === k);
      const learn = P.fixSamples(rd.glyphs, rd.read), cutN = (rd.glyphs || []).filter(Boolean).length;
      const canTeach = !rd.taught && learn.length > 0 && (fixed || inReg);
      return {
        cuts: rd.taught ? [] : learn.map(x => ({ path: P.glyphPath(x.g), box: '0 0 ' + P.glyphBox(x.g).join(' '), ch: x.ch })),
        teachNote: !cutN || rd.taught ? false : !learn.length ? 'ตัวอักษรที่ตัดได้ ' + cutN + ' รูป ไม่ตรงกับทะเบียนในช่อง แก้ทีละตัวในหน้าสอนตัวอักษร'
          : !canTeach ? 'ถ้าระบบอ่านผิด แก้ทะเบียนในช่องให้ถูก แล้วบันทึกเพื่อสอนตัวอ่าน' : fixed ? 'ระบบจะจำรูปตัวอักษรตามทะเบียนที่แก้' : 'ทะเบียนตรงกับในระบบ บันทึกรูปตัวอักษรไว้สอนตัวอ่านได้',
        canTeach, teach: () => this.teachFrom(key),
        teachLabel: S.teachSaving ? 'กำลังบันทึก…' : 'บันทึกเพื่อสอนตัวอ่าน',
        toTeach: cutN && !learn.length ? () => this.toTeachScreen(rd) : false,
      };
    }
    // Report a violation from the lookup (P, 16 Dec 2026: "I need this function to also be able to report
    // violations"). It goes on the ป้าย found for the plate, with the lookup photo as the first photo, through the same
    // form as the quick reports on a ป้าย (offense.js): type set, at least 1 photo, PIN to save. o is one of OFFENSES,
    // or null for the form with no type picked (อื่น ๆ and the rest of the list).
    reportFromLookup(serial, o) {
      const lk = this.state.lk || {}, rec = this.record(serial);
      if (!rec) return;
      this.stopPlateCam();
      const registered = regOf(rec);
      this.setState({ serial }, () => {
        this.openEdit('vio');
        this.setState(st => ({ form: o ? { ...st.form, type: o.type } : st.form, vioPhotos: lk.photo ? [lk.photo] : [], quick: o ? { ...o, registered } : null, seenPlate: lk.read || '', seenNone: false, quickMsg: '' }));
      });
    }
    // The cut-outs don't line up with the fixed plate: open them on the teach screen, one box per cut-out.
    toTeachScreen(rd) {
      if (!rd) return;
      this.stopPlateCam(); if (this.stopCam) this.stopCam();
      const cuts = (rd.glyphs || []).map((gl, i) => ({ gl, ch: (rd.reads || [])[i] || '' })).filter(c => c.gl);
      this.setState({ screen: 'teach', pf: null, teach: { phase: 'done', plate: rd.ocr || '', cuts }, teachMsg: '', teachDone: '' });
    }
    lookupToTeach() { this.toTeachScreen(this.state.lk); }
    // The ป้าย number typed from the windshield, when its QR can't be scanned (P, 17 Dec 2026: "report the tag number
    // manually since sometimes the QR is obscured or beneath a very dark windshield. So the same process or workflow as
    // if we were scanning the QR first"). The plate read becomes the plate-first read, and the ป้าย opens with the plate
    // card comparing the two, exactly as after a QR scan.
    checkFromLookup() {
      const S = this.state, lk = S.lk, serial = String(S.lkSerial || '').trim();
      if (!lk || lk.phase !== 'done') return;
      if (!serial) { this.setState({ lkMsg: 'พิมพ์เลขป้ายที่เห็นบนรถก่อน' }); return; }
      if (P.normPlate(lk.read).length < 2) { this.setState({ lkMsg: 'พิมพ์ทะเบียนรถที่เห็นก่อน แล้วจึงพิมพ์เลขป้าย' }); return; }
      const pf = { phase: 'done', photo: lk.photo || '', read: lk.read, ocr: lk.ocr || '', found: lk.found, glyphs: lk.glyphs, reads: lk.reads, taught: lk.taught,
        method: lk.ocr && P.normPlate(lk.read) === P.normPlate(lk.ocr) ? (lk.method || 'อ่านจากรูป') : 'พิมพ์เอง' };
      this.stopPlateCam();
      this.setState({ pf, lookupError: '' }, () => {
        const r = this.go(serial);
        if (r === false) this.setState(st => ({ pf: null, lkMsg: st.lookupError || 'ไม่พบเลขป้ายนี้ในทะเบียน', lookupError: '' }));
        else this.setState({ lk: null, lkSerial: '' });
      });
    }
    lookupVals(S) {
      const lk = S.lk, tags = S.tags || [];
      const view = {
        back: () => { this.stopPlateCam(); this.setState({ screen: 'scan', lk: null }); },
        live: () => { this.setState({ lk: null, lkMsg: '', lkDone: '' }); this.startPlateCam('lk'); },
        onPhoto: e => this.onLookupPhoto(e),
        busy: lk && lk.phase !== 'done' ? (lk.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
        msg: S.lkMsg || false, done: S.lkDone || false, result: false,
        intro: S.role === 'committee' ? 'สแกนทะเบียนรถ ระบบหาเลขป้ายในทะเบียนให้ ถ้าอ่านผิด แก้ทะเบียนในช่อง การค้นหาไม่บันทึกอะไรในระบบ'
          : 'สแกนทะเบียนรถ ระบบหาเลขป้ายในทะเบียนให้ ถ้าอ่านผิด แก้ทะเบียนในช่อง แล้วกดบันทึกเพื่อสอนตัวอ่าน การค้นหาไม่บันทึกอะไรในระบบ',
      };
      if (!lk || lk.phase !== 'done') return view;
      const k = P.normPlate(lk.read), fixed = !!k && k !== P.normPlate(lk.ocr);
      const row = t => { const st = this.status(t); return { serial: t.serial, line: ['ทะเบียน ' + (t.plate || '-'), t.room_no && 'ห้อง ' + t.room_no, t.address_no && 'เลขที่ ' + t.address_no].filter(Boolean).join(' · '), status: st.text, color: st.color, bg: st.bg, open: () => this.go(t.serial),
        report: [...OFFENSES.map(o => ({ label: o.label, pick: () => this.reportFromLookup(t.serial, o) })), { label: 'อื่น ๆ', pick: () => this.reportFromLookup(t.serial, null) }] }; };
      const hits = k.length >= 3 ? tags.filter(t => t.serial && P.normPlate(t.plate) === k) : [];
      // No near-match list (P, 17 Dec 2026: "ไม่ต้องเสนอเลขใกล้เคียง"). The plate in the box is looked up as it stands.
      const near = [];
      view.result = {
        photo: lk.photo || false, read: lk.read, setRead: e => this.setLookupText(e.target.value),
        how: !lk.ocr ? (lk.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ พิมพ์ทะเบียนที่เห็น' : 'อ่านทะเบียนไม่ได้ พิมพ์ทะเบียนที่เห็น หรือสแกนใหม่') : fixed ? 'แก้จากที่ระบบอ่านได้ (' + lk.ocr + ')' : 'ระบบอ่านได้ แก้ได้ถ้าอ่านผิด',
        hits: hits.map(row), hitHead: hits.length ? 'พบในระบบ ' + hits.length + ' ป้าย' : false,
        none: k.length >= 3 && !hits.length ? 'ไม่พบทะเบียนนี้ในระบบ' : false,
        noneNote: k.length >= 3 && !hits.length ? 'ถ้าอ่านผิด แก้ทะเบียนในช่องก่อน ถ้ารถมีป้าย พิมพ์เลขป้ายที่เห็นด้านล่าง ระบบจะเทียบทะเบียนกับป้ายให้' : false,
        near: near.map(x => ({ plate: P.prettyPlate(P.normPlate(x.plate)), line: 'ป้าย ' + x.serial + (x.room_no ? ' · ห้อง ' + x.room_no : ''), pick: () => this.setLookupText(P.prettyPlate(P.normPlate(x.plate))) })),
        // Teaching comes right under the plate, before the ป้าย and the reports.
        ...this.teachVals(lk, 'lk'),
        serial: S.lkSerial || '', setSerial: e => this.setState({ lkSerial: e.target.value, lkMsg: '' }),
        serialKey: e => { if (e.key === 'Enter') this.checkFromLookup(); }, checkSerial: () => this.checkFromLookup(),
        again: () => { this.setState({ lk: null, lkMsg: '', lkDone: '' }); this.startPlateCam('lk'); },
      };
      if (S.role === 'committee') Object.assign(view.result, { cuts: [], teachNote: false, canTeach: false, toTeach: false, hits: view.result.hits.map(h => ({ ...h, report: [] })) });
      return view;
    }

    // Move taught letters between copies of the app (P, 13 Dec 2026: bring the training data from the test site to
    // the live app). บันทึกเป็นไฟล์ saves every learned shape this phone has as a small file (letters and shapes only,
    // no photo, no plate). นำเข้าจากไฟล์ sends such a file to the script, which keeps the shapes it does not have yet.
    async exportLetters() {
      const list = (this.letters || []).filter(x => x && x.ch && x.g).map(x => ({ ch: x.ch, g: x.g, ar: x.ar }));
      if (!list.length) { this.setState({ teachMsg: 'เครื่องนี้ยังไม่มีตัวอักษรที่สอนไว้' }); return; }
      const d = new Date(), pad = n => ('0' + n).slice(-2);
      const name = 'bxt50-letters-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
      const file = new File([JSON.stringify({ kind: 'bxt50-letters', v: 1, saved: d.toISOString(), letters: list })], name, { type: 'application/json' });
      this.setState({ teachDone: 'บันทึกไฟล์ตัวอักษร ' + list.length + ' รูป: ' + name, teachMsg: '' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } }
      catch (e) { if (e && e.name === 'AbortError') return; }
      const url = URL.createObjectURL(file), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    async importLetters(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f || this.state.teachSaving) return;
      let list = [];
      try { const j = JSON.parse(await f.text()); list = j && j.kind === 'bxt50-letters' && Array.isArray(j.letters) ? j.letters : []; } catch (err) { list = []; }
      if (!list.length) { this.setState({ teachMsg: 'ไฟล์นี้ไม่ใช่ไฟล์ตัวอักษร เลือกไฟล์ที่ได้จากปุ่ม บันทึกเป็นไฟล์', teachDone: '' }); return; }
      this.setState({ teachSaving: true, teachMsg: '', teachDone: '' });
      try {
        const j = await this.post({ action: 'importLetters', letters: list });
        if (j && j.ok) {
          if (Array.isArray(j.letters)) this.letters = j.letters;
          this.setState({ teachSaving: false, teachDone: 'นำเข้าแล้ว ' + j.added + ' รูป' + (j.skipped ? ' (ข้าม ' + j.skipped + ' รูปที่มีอยู่แล้วหรือใช้ไม่ได้)' : '') });
        } else this.setState({ teachSaving: false, teachMsg: (j && j.error === 'unknown action') ? 'สคริปต์ยังไม่มีคำสั่งนำเข้า ต้อง deploy สคริปต์เวอร์ชันใหม่ก่อน' : (j && j.error) || 'นำเข้าไม่สำเร็จ ลองอีกครั้ง' });
      } catch (err) { this.setState({ teachSaving: false, teachMsg: 'นำเข้าไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    async post(body) {
      const S = this.state, pr = S.pr;
      const isVio = body && body.action === 'addViolation';
      // A violation on the ป้าย whose plate was just read: say how the plate was read, for the ไม่ตรง check that may go with it.
      if (isVio && pr && pr.serial === S.serial && pr.ocr) body = { ...body, plate_read: { read: pr.ocr || '', method: pr.method || '' } };
      const mismatch = isVio && ((S.quick && S.quick.plate) || this.vioPlate().mismatch);
      const j = await super.post(body);
      if (body && body.action === 'data' && j && j.ok && Array.isArray(j.letters)) this.letters = j.letters;
      if (mismatch && j && j.ok && pr && pr.serial === S.serial) this.setState({ prDone: 'ไม่ตรง', prBlock: false });
      return j;
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, rec = v.rec || {};
      const pending = this.platePending();
      const guard = fn => fn && (() => { if (this.platePending()) { this.setState({ prBlock: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); } else return fn(); });
      const out = { ...v, rescan: guard(v.rescan), back: guard(v.back) };
      out.plateCam = S.plateCam ? {
        msg: S.plateCam.msg, ref: el => this.plateVideo(el), frameRef: el => this.plateFrame(el), aspect: S.plateCam.aspect || 1.9, close: () => this.stopPlateCam(),
        canTorch: S.plateCam.canTorch, torchLabel: S.plateCam.torch ? 'ปิดไฟฉาย' : 'เปิดไฟฉาย', torch: () => this.togglePlateTorch(),
        snap: S.plateCam.target === 'teach' ? () => { this.pcSnap = Date.now(); this.setState(st => ({ plateCam: st.plateCam && { ...st.plateCam, msg: 'กำลังถ่าย…' } })); } : false,
        onPhoto: e => { const tgt = S.plateCam.target; this.stopPlateCam(); return tgt === 'pf' ? this.onPlateFirst(e) : tgt === 'teach' ? this.onTeachPhoto(e) : tgt === 'lk' ? this.onLookupPhoto(e) : this.onPlatePhoto(e); },
      } : false;
      const pf = S.pf;
      // Committee (P, 18 Dec 2026: "add all read-only scans and other database check or lookup to committee users"):
      // plate first, the plate lookup and the plate check on a ป้าย, with nothing saved, no teaching and no reports.
      const viewOnly = S.role === 'committee';
      const canFirst = (S.role === 'guard' || S.role === 'office' || viewOnly) && v.isScan;
      out.plateFirst = canFirst ? {
        onPhoto: e => this.onPlateFirst(e),
        live: () => this.startPlateCam('pf'),
        rescan: () => { this.setState({ pf: null, pfTeachMsg: '', pfTeachDone: '' }); this.startPlateCam('pf'); },
        active: !!pf,
        busy: pf && pf.phase !== 'done' ? (pf.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
        done: pf && pf.phase === 'done' ? {
          photo: pf.photo || false, read: pf.read, setRead: e => this.setFirstText(e.target.value),
          note: pf.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ พิมพ์ทะเบียนที่เห็น' : !pf.read ? 'อ่านทะเบียนไม่ได้ พิมพ์ทะเบียนที่เห็น หรือถ่ายใหม่' : false,
          inRegister: !pf.read ? false : this.plateInRegister(pf.read) ? 'ทะเบียนนี้มีในระบบ' : 'ไม่พบทะเบียนนี้ในระบบ',
          // Shown in bold green when the plate is in the register (P, 17 Dec 2026).
          inRegisterOk: !!pf.read && this.plateInRegister(pf.read),
          // Teaching right after the plate scan, before the ป้าย (office only: the script takes letters from the office).
          teach: S.role === 'office' ? { ...this.teachVals(pf, 'pf'), msg: S.pfTeachMsg || false, done: S.pfTeachDone || false } : false,
          serial: S.manual || '', setSerial: e => this.setState({ manual: e.target.value, lookupError: '' }),
          serialKey: e => { if (e.key === 'Enter') this.go(S.manual); }, checkSerial: () => this.go(S.manual),
        } : false,
        cancel: () => this.setState({ pf: null, lookupError: '', pfTeachMsg: '', pfTeachDone: '' }),
      } : false;
      // While a plate-first check waits for its ป้าย, the ป้าย has to come from the QR or the number on it,
      // not from a search by plate.
      if (pf) { out.canSearch = false; out.demoChips = false; out.results = []; }
      out.openTeach = S.role === 'office' && v.isScan ? () => this.openTeach() : false;
      out.openLookup = (S.role === 'office' || viewOnly) && v.isScan ? () => this.openLookup() : false;
      out.isLookup = (S.role === 'office' || viewOnly) && S.screen === 'lookup';
      if (out.isLookup) out.lookupView = this.lookupVals(S);
      out.isTeach = S.role === 'office' && S.screen === 'teach';
      if (out.isTeach) {
        const t = S.teach, counts = {};
        (this.letters || []).forEach(x => { if (x && x.ch) counts[x.ch] = (counts[x.ch] || 0) + 1; });
        out.teachView = {
          back: () => { this.stopPlateCam(); this.setState({ screen: 'scan', teach: null }); },
          live: () => this.startPlateCam('teach'),
          onPhoto: e => this.onTeachPhoto(e),
          busy: t && t.phase !== 'done' ? (t.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
          done: S.teachDone || false,
          result: t && t.phase === 'done' ? {
            plate: t.plate || '-',
            note: t.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ ลองสแกนใหม่' : !t.cuts.length ? 'ตัดตัวอักษรออกมาไม่ได้ ถ่ายให้ป้ายทะเบียนเต็มกรอบและตรง แล้วลองใหม่' : false,
            cuts: t.cuts.map((c, i) => ({ path: P.glyphPath(c.gl.g), box: '0 0 ' + P.glyphBox(c.gl.g).join(' '), ch: c.ch, set: e => this.setTeachCh(i, e.target.value) })),
            canSave: t.cuts.length > 0,
            save: () => this.saveTeach(),
            saveLabel: S.teachSaving ? 'กำลังบันทึก…' : 'บันทึกตัวอักษร',
            again: () => { this.setState({ teach: null, teachMsg: '' }); this.startPlateCam('teach'); },
          } : false,
          msg: S.teachMsg || false,
          learned: (P.DIGITS + P.THAI_LETTERS).split('').filter(ch => counts[ch]).map(ch => ({ ch, n: counts[ch], on: S.teachLook === ch,
            look: () => this.setState(st => ({ teachLook: st.teachLook === ch ? null : ch })) })),
          // Review what was taught (P, 17 Dec 2026: "รีวิวตัวอักษรที่สอนไปแล้ว"). Tap a letter to see every shape kept
          // for it, newest first, and check that each one really is that letter.
          review: S.teachLook && counts[S.teachLook] ? {
            ch: S.teachLook,
            shapes: (this.letters || []).filter(x => x && x.ch === S.teachLook && x.g).reverse().map(x => ({ path: P.glyphPath(x.g), box: '0 0 ' + P.glyphBox(x.g).join(' ') })),
            note: 'รูปที่ไม่ใช่ตัว ' + S.teachLook + ' จะหลุดออกเองเมื่อสอนตัวนี้ใหม่ครบ 12 รูป (ระบบเก็บ 12 รูปล่าสุดของแต่ละตัว)',
            close: () => this.setState({ teachLook: null }),
          } : false,
          exportLetters: (this.letters || []).length ? () => this.exportLetters() : false,
          importLetters: e => this.importLetters(e),
          importing: !!S.teachSaving && !t,
        };
      }
      // The committee gets the plate check on a ป้าย like the office and the check is saved with its photo (P, 19 Dec
      // 2026). Reporting a violation stays with guards and the office.
      const qc0 = v.quickCheck || (viewOnly && v.isRecord && rec.serial ? { showCheck: !NOT_ON_CAR.includes((rec.tag_status || '').trim()), others: [], viewOnly: true,
        othersHead: 'กรรมการบันทึกผลตรวจทะเบียนได้ ส่วนการแจ้งความผิดทำได้เฉพาะ รปภ. และสำนักงาน' } : false);
      if (qc0 && !v.quickCheck) out.quickCheck = qc0;
      if (!qc0 || !qc0.showCheck) return { ...out, plateRead: false };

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
        doneText: done ? { 'ตรง': '✓ ทะเบียนตรง · บันทึกแล้ว', 'ไม่ตรง': viewOnly ? '✗ ทะเบียนไม่ตรง · บันทึกแล้ว' : '✗ ทะเบียนไม่ตรง · แจ้งแล้ว', 'ไม่ได้ตรวจ': 'ไม่ได้ตรวจทะเบียน · บันทึกเหตุผลแล้ว' }[done] : false,
        doneColor: done === 'ตรง' ? GREEN : done === 'ไม่ตรง' ? RED : GREY,
        canTake: !done && !(pr && pr.phase !== 'done'),
        takeLabel: pr ? 'ถ่ายใหม่' : 'ถ่ายรูปทะเบียนรถ',
        onPhoto: e => this.onPlatePhoto(e),
        live: () => this.startPlateCam('pr'),
        liveLabel: pr ? 'สแกนทะเบียนใหม่' : 'สแกนทะเบียนรถ',
        busy: pr && pr.phase !== 'done' ? (pr.phase === 'loading' ? 'กำลังเตรียมตัวอ่านทะเบียน ครั้งแรกใช้เวลาสักครู่…' : 'กำลังอ่านทะเบียนจากรูป…') : false,
        result: !done && m ? {
          photo: pr.photo || false,
          note: pr.failed ? 'อ่านจากรูปไม่ได้ในเครื่องนี้ พิมพ์ทะเบียนที่เห็น' : pr.found === false ? 'หาป้ายทะเบียนในรูปไม่เจอ ถ่ายใกล้ขึ้น หรือพิมพ์ทะเบียนที่เห็น' : false,
          read: pr.read, setRead: e => this.setPlateText(e.target.value),
          first: pr.first ? 'ถ่ายทะเบียนก่อน แล้วยืนยันเลขป้าย ' + rec.serial : false,
          how: pr.method === 'สแกนสด' ? 'ระบบอ่านจากกล้อง แก้ได้ถ้าอ่านผิด' : pr.method === 'อ่านจากรูป' ? 'ระบบอ่านจากรูป แก้ได้ถ้าอ่านผิด' : pr.method === 'เลือกจากรายการ' ? 'เลือกจากรายการ' : pr.ocr ? 'แก้จากที่ระบบอ่านได้ (' + pr.ocr + ')' : 'พิมพ์เอง',
          lookText: look.text, lookColor: look.color, lookBg: look.bg,
          // No list of near plates (P, 17 Dec 2026). The verdict still says when the read is close to the plate on file.
          closest: [], hasClosest: false,
          canMatch: m.result === 'match' || m.result === 'near',
          matchLabel: m.result === 'near' ? '✓ ตรง (ดูแล้ว)' : '✓ ยืนยัน ทะเบียนตรง',
          onMatch: () => this.saveCheck('ตรง'),
          canReport: m.result !== 'match' && m.result !== 'none',
          onReport: viewOnly ? () => this.saveCheck('ไม่ตรง') : () => this.reportPlate(),
          reportLabel: viewOnly ? '✗ ไม่ตรง บันทึกผล' : '✗ ไม่ตรง แจ้งความผิด',
          saving: !!S.prSaving,
        } : false,
        canSkip: !viewOnly && pending && !(pr && pr.phase !== 'done'),
        skipOpen: !!S.prSkip,
        toggleSkip: () => this.setState(st => ({ prSkip: !st.prSkip })),
        skips: SKIP_REASONS.map(r => ({ label: r, pick: () => this.saveCheck('ไม่ได้ตรวจ', r) })),
      };
      // The other offense buttons use the plate photo already taken, instead of opening the camera again (P, 17 Dec
      // 2026: he had to take the photo again after the plate scan).
      const withPhoto = !viewOnly && pr && pr.phase === 'done' && pr.photo && out.quickCheck && Array.isArray(out.quickCheck.others);
      const quickCheck = withPhoto ? { ...out.quickCheck, othersHead: 'แจ้งเรื่องอื่น (แนบรูปทะเบียนที่ถ่ายไว้แล้ว)', others: out.quickCheck.others.map(o => ({ ...o, tap: () => this.reportPlate(o.id) })) } : out.quickCheck;
      return { ...out, quickCheck, plateRead };
    }
  };
}
