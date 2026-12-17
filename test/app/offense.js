// ─────────────────────────────────────────────────────────────────────────────
// Quick offense reports from the record screen (P, 11 Dec 2026). Added on top of withRegistry.
//
// After a scan, guards and the office see a "ตรวจทะเบียนรถ" card with the plate on file for that ป้าย.
//   ตรงกัน            nothing is saved, the card just turns green so the guard can move on.
//   ไม่ตรง · ถ่ายรูป    opens the phone camera at once. The first photo should be the plate actually on the car.
//                    The violation form then opens with the type already set, that photo attached, a box for
//                    the plate seen, and a note asking for one more photo (the whole car with its ป้าย).
// Below it, one-tap buttons for other common offenses work the same way: camera first, form already filled.
//
// To add an offense type, add one entry to OFFENSES. `type` is the text saved in the Violations tab and must
// also be in LISTS.violation_type (added below when missing). Set `plate: true` only for plate checks.
// The rule of at least 2 photos per event (registry.js and the Apps Script) still applies to every type.
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';
import { normPlate } from './plate-core.js';
import { keepPhotos } from './keep.js';

export const OFFENSES = [
  { id: 'plate', label: 'ทะเบียนไม่ตรง', type: 'ทะเบียนรถไม่ตรงกับที่ลงทะเบียน', icon: 'id-card', plate: true,
    first: 'ได้รูปทะเบียนแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นรถทั้งคันพร้อมป้ายจอดรถ' },
  { id: 'noparking', label: 'จอดในที่ห้ามจอด', type: 'จอดรถในที่ห้ามจอด', icon: 'square-parking',
    first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นจุดที่จอด' },
  { id: 'blocking', label: 'จอดกีดขวาง', type: 'จอดรถกีดขวางผู้อื่น', icon: 'car',
    first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นว่ากีดขวางอะไร' },
  { id: 'ev', label: 'ช่อง EV ไม่ชาร์จ', type: 'จอดรถในช่องจอด EV โดยไม่ได้ชาร์จ', icon: 'plug-zap',
    first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นช่อง EV และสายชาร์จ' },
];
OFFENSES.forEach(o => { if (!LISTS.violation_type.includes(o.type)) LISTS.violation_type.splice(LISTS.violation_type.length - 1, 0, o.type); });

// The first words of a no-plate, no-ป้าย case. The office page lists these cases by them (office/desk.js).
const NO_PLATE_HEAD = 'รถไม่มีทะเบียนและไม่มีป้าย';

// Tags that cannot be on a car right now: no plate check for these.
const NOT_ON_CAR = ['', 'ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว'];

async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

export function withOffense(Base) {
  return class extends Base {
    // Every new violation starts with an empty seen-plate box. The plate screens fill it from their read after this.
    openEdit(kind, ...rest) {
      const r = super.openEdit(kind, ...rest);
      if (kind === 'vio') this.setState({ seenPlate: '', seenNone: false, vioKept: 0, vioKeptHow: '' });
      return r;
    }

    // Every violation carries the plate (P, 17 Dec 2026: "Violations should always include unmatch plate and reporting
    // what was seen and photos"). The person reporting types the plate seen on the car, or ticks that it could not be
    // seen. When the plate seen is not the one on file, a ไม่ตรง plate check goes with the violation, whatever the
    // offense, so the list of plate checks shows it too. Returns { seen, none, registered, mismatch }.
    vioPlate() {
      const S = this.state, rec = this.record(S.serial) || {};
      const seen = String(S.seenPlate || '').trim(), none = !seen && !!S.seenNone;
      const regPlate = rec.plate || [rec.plate_letters, rec.plate_number].filter(Boolean).join(' ');
      const k = normPlate(seen), r = normPlate(regPlate);
      return { seen, none, registered: [regPlate, rec.plate_province].filter(Boolean).join(' '), mismatch: !!k && k !== r, same: !!k && k === r };
    }

    // The button that keeps a copy of the report photos on the phone (keep.js).
    async keepVioPhotos() {
      const photos = this.state.vioPhotos || [];
      if (!photos.length) return;
      const r = await keepPhotos(photos, this.state.serial);
      this.setState({ vioKept: r === 'shared' || r === 'downloaded' ? photos.length : this.state.vioKept || 0, vioKeptHow: r });
    }

    save(...a) {
      const S = this.state;
      if (S.screen === 'edit' && S.editKind === 'vio') { const vp = this.vioPlate(); if (!vp.seen && !vp.none) { this.setState({ saveMsg: { bg: '#FDECEA', fg: '#B3261E', text: 'พิมพ์ทะเบียนที่เห็นบนรถ หรือแตะ มองไม่เห็นทะเบียน' } }); return; } }
      return super.save(...a);
    }

    // Camera first, then the form with the type set and the photo attached.
    async startOffense(o, e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      let photo;
      try { photo = await shrink(f); } catch (err) { this.setState({ quickMsg: 'อ่านรูปไม่ได้ ลองถ่ายใหม่' }); return; }
      const rec = this.record(this.state.serial) || {};
      const registered = [rec.plate, rec.plate_province].filter(Boolean).join(' ');
      this.openEdit('vio');
      this.setState(st => ({ form: { ...st.form, type: o.type }, vioPhotos: [photo], quick: { ...o, registered }, seenPlate: '', quickMsg: '' }));
    }

    // A match is one tap and is saved too, so the list of plate checks shows every check, not only mismatches.
    async saveMatch(serial) {
      if (String(this.state.plateOk || '').startsWith('saving:')) return;
      this.setState({ plateOk: 'saving:' + serial, quickMsg: '' });
      try {
        const j = await this.post({ action: 'plateCheck', serial });
        this.setState(j && j.ok ? { plateOk: serial } : { plateOk: null, quickMsg: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' });
      } catch (e) { this.setState({ plateOk: null, quickMsg: 'บันทึกไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    async openChecks() {
      this.stopCam && this.stopCam();
      this.setState({ screen: 'checks', checks: null, checkFilter: 'all', checkPhotos: {}, rm: null, rmDone: '' });
      try { const j = await this.post({ action: 'plateChecks' }); this.setState({ checks: j && j.ok ? j.checks : [], checksErr: j && j.ok ? '' : 'โหลดไม่สำเร็จ' }); }
      catch (e) { this.setState({ checks: [], checksErr: 'โหลดไม่สำเร็จ' }); }
    }

    async showCheckPhoto(id, n) {
      const k = id + ':' + n; if ((this.state.checkPhotos || {})[k]) return;
      this.setState(st => ({ checkPhotos: { ...st.checkPhotos, [k]: 'loading' } }));
      const j = await this.post({ action: 'checkPhoto', check_id: id, n }).catch(() => null);
      this.setState(st => ({ checkPhotos: { ...st.checkPhotos, [k]: j && j.ok ? j.data : 'error' } }));
    }

    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      const S = this.state;
      if ((S.quick || S.seenPlate || S.seenNone) && S.screen !== 'edit') this.setState({ quick: null, seenPlate: '', seenNone: false });
      if (prevState.serial !== S.serial && S.plateOk) this.setState({ plateOk: null });
    }

    // The plate on file and the plate seen go into the details of every violation, so the office can read the case
    // without the photos. A ไม่ตรง plate check goes with it for the plate offense, and for any other offense when the
    // plate seen is not the one on file.
    async post(body) {
      if (body && body.action === 'addViolation') {
        const q = this.state.quick, f = body.fields || {}, vp = this.vioPlate();
        const seenText = vp.seen || (vp.none ? 'มองไม่เห็นทะเบียน' : 'ดูในรูป');
        // A car with no ป้าย (notag.js) has no plate on file to compare, so no plate check goes with it.
        // A car with no plate and no ป้าย gets its kind and color instead of a plate (notag.js).
        const head = vp.noPlate ? NO_PLATE_HEAD + ' · ' + (vp.kind || 'ไม่ระบุประเภทรถ') + ' · ' + (vp.color ? 'สี' + vp.color : 'ไม่ระบุสี')
          : vp.noTag ? 'รถไม่มีป้าย · ทะเบียนที่พบ ' + seenText + (vp.onFile ? ' · ทะเบียนนี้ลงไว้กับ' + vp.onFile : '')
          : 'ทะเบียนที่ลงไว้ ' + (vp.registered || 'ไม่มีในระบบ') + ' · ทะเบียนที่พบ ' + seenText + (vp.mismatch ? ' (ไม่ตรง)' : vp.same ? ' (ตรง)' : '');
        body = { ...body, fields: { ...f, notes: [head, String(f.notes || '').trim()].filter(Boolean).join(' · ') } };
        if (!vp.noTag && ((q && q.plate) || vp.mismatch)) body.plate_check = { seen: vp.seen };
      }
      return super.post(body);
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, rec = v.rec || {};
      const canReport = !!v.canReport && !!v.isRecord && !!rec.serial;
      const onCar = !NOT_ON_CAR.includes((rec.tag_status || '').trim());
      const registered = [rec.plate, rec.plate_province].filter(Boolean).join(' · ');
      const plateOffense = OFFENSES.find(o => o.plate);
      const pick = o => e => this.startOffense(o, e);
      const quickCheck = canReport ? {
        hasPlate: !!registered, noPlate: !registered,
        registered: registered || 'ไม่มีทะเบียนในระบบ',
        showCheck: onCar,
        ok: S.plateOk === rec.serial,
        notChecked: S.plateOk !== rec.serial && S.plateOk !== 'saving:' + rec.serial,
        onOk: () => this.saveMatch(rec.serial),
        saving: S.plateOk === 'saving:' + rec.serial,
        onMismatch: pick(plateOffense),
        others: OFFENSES.filter(o => !o.plate).map(o => ({ id: o.id, label: o.label, icon: o.icon, pick: pick(o) })),
        othersHead: 'แจ้งเรื่องอื่น (เปิดกล้องทันที)',
        msg: S.quickMsg || false,
      } : false;
      const q = S.quick && v.isVioNew ? S.quick : null;
      const n = (S.vioPhotos || []).length;
      const vp = v.isVioNew ? this.vioPlate() : null;
      const needPlate = !!vp && !vp.seen && !vp.none;
      const quickForm = v.isVioNew ? {
        label: q ? q.label : false,
        photoNote: !q ? false : n >= 2 ? 'มีรูปแล้ว ' + n + ' รูป' : n === 1 ? q.first + ' บันทึกได้เลย · แนะนำ: ' + q.next.replace('ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ', 'ถ่ายอีก 1 รูป ') : 'ต้องมีรูปอย่างน้อย 1 รูป',
        photoColor: n >= 2 ? '#1B7F3B' : n === 1 ? '#9A5B00' : '#B3261E',
        plate: true,
        registered: vp.registered || 'ไม่มีทะเบียนในระบบ',
        seenPlate: S.seenPlate || '',
        setSeen: e => this.setState({ seenPlate: e.target.value, seenNone: false }),
        seenNone: !!S.seenNone && !vp.seen,
        toggleNone: () => this.setState(st => ({ seenNone: !st.seenNone, seenPlate: st.seenNone ? st.seenPlate : '' })),
        verdict: vp.mismatch ? 'ไม่ตรงกับทะเบียนที่ลงไว้ จะบันทึกการตรวจทะเบียนว่าไม่ตรงไปด้วย' : vp.same ? 'ตรงกับทะเบียนที่ลงไว้' : false,
        verdictColor: vp.mismatch ? '#B3261E' : '#1B7F3B',
        need: needPlate ? 'พิมพ์ทะเบียนที่เห็นบนรถ หรือแตะ มองไม่เห็นทะเบียน ก่อนบันทึก' : false,
      } : false;
      const block = needPlate ? { saveDisabled: true, saveOpacity: 0.5 } : {};
      const kept = S.vioKept || 0;
      const keepVio = v.isVioNew && n ? {
        label: kept && kept === n ? 'เก็บรูปไว้ในเครื่องแล้ว ' + kept + ' รูป (เก็บอีกครั้งได้)' : 'เก็บรูปไว้ในเครื่องด้วย (' + n + ' รูป)',
        note: kept && kept === n ? (S.vioKeptHow === 'downloaded' ? 'ดาวน์โหลดรูปไว้แล้ว ดูได้ในไฟล์ดาวน์โหลด' : 'ถ้ากด บันทึกรูปภาพ แล้ว รูปจะอยู่ในอัลบั้มรูป แนบใหม่ได้ถ้าส่งไม่สำเร็จ')
          : kept ? 'เพิ่มรูปหลังเก็บไว้ กดเก็บอีกครั้งเพื่อให้ได้ครบ' : 'เปิดเมนูแชร์ของโทรศัพท์ แล้วกด บันทึกรูปภาพ เพื่อเก็บไว้ในอัลบั้มรูป',
        done: !!kept && kept === n,
        go: () => this.keepVioPhotos(),
      } : false;
      const isChecks = !!S.role && S.screen === 'checks';
      const all = S.checks || [], cf = S.checkFilter || 'all';
      // Three results since plate reading: ตรง, ไม่ตรง, ไม่ได้ตรวจ (no car to check, with a reason).
      const shown = all.filter(c => cf === 'all' || (cf === 'bad' ? c.result === 'ไม่ตรง' : cf === 'skip' ? c.result === 'ไม่ได้ตรวจ' : c.result === 'ตรง'));
      const bad = all.filter(c => c.result === 'ไม่ตรง').length, skipped = all.filter(c => c.result === 'ไม่ได้ตรวจ').length;
      const checksView = isChecks ? {
        loading: S.checks == null, error: S.checksErr || false,
        summary: 'ทั้งหมด ' + all.length + ' ครั้ง · ตรง ' + (all.length - bad - skipped) + ' · ไม่ตรง ' + bad + (skipped ? ' · ไม่ได้ตรวจ ' + skipped : ''),
        empty: S.checks != null && shown.length === 0,
        filters: [['all', 'ทั้งหมด'], ['bad', 'ไม่ตรง'], ['ok', 'ตรง'], ['skip', 'ไม่ได้ตรวจ']].map(([id, label]) => ({ label, pick: () => this.setState({ checkFilter: id }), bg: cf === id ? '#0C2340' : '#fff', fg: cf === id ? '#fff' : '#0C2340' })),
        list: shown.map(c => {
          const isBad = c.result === 'ไม่ตรง', isSkip = c.result === 'ไม่ได้ตรวจ', ps = (S.checkPhotos || {});
          const how = [c.read_plate && 'ระบบอ่านได้ ' + c.read_plate, c.read_method && 'ได้ทะเบียนจาก: ' + c.read_method].filter(Boolean).join(' · ');
          return {
            checkId: c.check_id, violationId: c.violation_id || '', scanId: c.scan_id || '', serial: c.serial, datetime: c.datetime,
            color: isBad ? '#B3261E' : isSkip ? '#5F6B7A' : '#1B7F3B',
            result: isBad ? '✗ ทะเบียนไม่ตรง' : isSkip ? '– ไม่ได้ตรวจ · ' + (c.skip_reason || 'ไม่ระบุเหตุ') : '✓ ทะเบียนตรง' + (how ? ' · ' + how : ''),
            unit: ['ห้อง ' + (c.room_no || '—'), c.address_no && 'บ้านเลขที่ ' + c.address_no].filter(Boolean).join(' · '),
            registered: c.registered_plate || 'ไม่มีในระบบ', seen: isBad ? (c.seen_plate || 'ดูในรูป') : false,
            by: 'ตรวจโดย ' + (c.checked_by || '—') + (c.violation_id ? ' · ' + c.violation_id : ''),
            photoBtns: Array.from({ length: +c.photo_count || 0 }, (_, n) => ({ label: 'รูป ' + (n + 1), show: () => this.showCheckPhoto(c.check_id, n) })),
            photos: Array.from({ length: +c.photo_count || 0 }, (_, n) => ps[c.check_id + ':' + n]).filter(x => x && x !== 'loading' && x !== 'error'),
            open: () => this.go(c.serial),
          };
        }),
      } : false;
      return { ...v, ...block, keepVio, quickCheck, quickForm, isChecks, checksView, openChecks: () => this.openChecks() };
    }
  };
}
