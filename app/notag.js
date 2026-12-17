// ─────────────────────────────────────────────────────────────────────────────
// Cars with no ป้าย (P, 17 Dec 2026, tried first as test site build 52): "ไม่มีวิธีบันทึกเลขทะเบียนรถที่ไม่มีป้าย อยากให้ง่ายและเร็วที่สุด".
// Before this a violation always hung on a ป้าย, so a car with no ป้าย could not be reported at all, with or without
// a plate scan. Now there are three ways in, each one tap:
//   scan screen, no plate scan   รถไม่มีป้าย แจ้งเลย opens the camera. The plate is read from that photo when it can
//                                be, and the form opens with the photo attached and the plate in the box.
//   after a plate scan           รถคันนี้ไม่มีป้าย แจ้งเลย, under the ป้าย number box. Uses the plate photo and read.
//   plate lookup (office)        the same button under the result.
// The report is saved with no ป้าย number, type จอดรถโดยไม่มีป้าย, and details that start "รถไม่มีป้าย · ทะเบียนที่พบ …".
// When the plate is in the register, the details also say which ป้าย and room it belongs to, so the office can ask
// why the ป้าย is not on the car. No plate check goes with it (there is no plate on file to compare).
// The script needs no change: addViolation does not require a ป้าย number.
//
// Cars and motorcycles with no plate and no ป้าย (P, 17 Dec 2026, test site build 57): "Many motorcycles with that
// problem. I want a place to keep records of those cases." One more button on the scan screen,
// ไม่มีทะเบียน ไม่มีป้าย แจ้งเลย, opens the camera and then the same form with มองไม่เห็นทะเบียน already ticked.
// Ticking that box in any no-ป้าย report does the same. The case is saved as its own type, รถไม่มีทะเบียนและไม่มีป้าย,
// with two set values picked by tap (what kind of vehicle, what color), so the office can list and count them.
// Details start "รถไม่มีทะเบียนและไม่มีป้าย · รถจักรยานยนต์ · สีดำ". The office page reads them back in that shape.
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';
import { normPlate, prettyPlate } from './plate-core.js';
import { readPlateFromFile } from './plate.js';

export const NO_TAG = { id: 'notag', label: 'รถไม่มีป้าย', type: 'จอดรถโดยไม่มีป้าย', icon: 'car',
  first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นรถทั้งคันและกระจกหน้าที่ไม่มีป้าย' };
export const NO_PLATE = { id: 'noplate', label: 'รถไม่มีทะเบียนและไม่มีป้าย', type: 'รถไม่มีทะเบียนและไม่มีป้าย', icon: 'car',
  first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นรถทั้งคันและจุดที่จอด' };
export const VEHICLE_KINDS = ['รถจักรยานยนต์', 'รถยนต์', 'รถอื่น ๆ'];
export const VEHICLE_COLORS = ['ดำ', 'ขาว', 'เทา/เงิน', 'แดง', 'น้ำเงิน', 'เขียว', 'เหลือง', 'ส้ม', 'น้ำตาล', 'ชมพู/ม่วง', 'หลายสี'];
[NO_TAG.type, NO_PLATE.type].forEach(t => { if (!LISTS.violation_type.includes(t)) LISTS.violation_type.splice(LISTS.violation_type.length - 1, 0, t); });

export function withNoTag(Base) {
  return class extends Base {
    // Who the plate belongs to in the register, if anyone: " ป้าย CO012 ห้อง 303".
    plateOwner(seen) {
      const k = normPlate(seen); if (k.length < 3) return '';
      const hits = (this.state.tags || []).filter(t => t.serial && normPlate(t.plate) === k);
      return hits.map(t => ' ป้าย ' + t.serial + (t.room_no ? ' ห้อง ' + t.room_no : '')).join(',');
    }

    vioPlate() {
      if (!this.state.vioNoTag) return super.vioPlate();
      const seen = String(this.state.seenPlate || '').trim(), none = !seen && !!this.state.seenNone;
      return { seen, none, registered: '', mismatch: false, same: false, noTag: true, onFile: this.plateOwner(seen),
        noPlate: none, kind: this.state.vioKind || '', color: this.state.vioColor || '' };
    }
    noPlateMissing() {
      const S = this.state;
      if (!S.vioNoTag || !S.seenNone || String(S.seenPlate || '').trim()) return '';
      return !S.vioKind ? 'เลือกประเภทรถ' : !S.vioColor ? 'เลือกสีรถ' : '';
    }
    // Ticking มองไม่เห็นทะเบียน on a no-ป้าย report makes it a no-plate case, and unticking it goes back.
    toggleNoPlate() {
      this.setState(st => {
        const on = !st.seenNone, t = st.form && st.form.type;
        const type = t === NO_TAG.type || t === NO_PLATE.type || !t ? (on ? NO_PLATE.type : NO_TAG.type) : t;
        return { seenNone: on, seenPlate: on ? '' : st.seenPlate, form: { ...st.form, type }, quick: { ...(on ? NO_PLATE : NO_TAG), registered: '' } };
      });
    }
    save(...a) {
      const miss = this.state.screen === 'edit' && this.state.editKind === 'vio' ? this.noPlateMissing() : '';
      if (miss) { this.setState({ saveMsg: { bg: '#FDECEA', fg: '#B3261E', text: miss + ' ก่อนบันทึก' } }); return; }
      return super.save(...a);
    }

    // Open the violation form for a car with no ป้าย, with the plate photo and the plate read (if any).
    reportNoTag(photo, read, noPlate) {
      if (this.stopPlateCam) this.stopPlateCam();
      if (this.stopCam) this.stopCam();
      const c = noPlate ? NO_PLATE : NO_TAG;
      this.setState({ serial: null }, () => {
        this.openEdit('vio');
        this.setState(st => ({ form: { ...st.form, type: c.type }, vioPhotos: photo ? [photo] : [], quick: { ...c, registered: '' }, vioNoTag: true,
          seenPlate: noPlate ? '' : read || '', seenNone: !!noPlate, vioKind: '', vioColor: '', quickMsg: '' }));
      });
    }
    noTagFrom(key) { const rd = this.state[key]; if (rd && rd.phase === 'done') this.reportNoTag(rd.photo || '', rd.read || ''); }
    // No plate to read: the photo goes straight on the form.
    async noPlatePhoto(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      let photo = '';
      try { photo = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); }); } catch (err) {}
      if (!photo) { this.setState({ lookupError: 'อ่านรูปไม่ได้ ลองถ่ายใหม่' }); return; }
      this.reportNoTag(photo, '', true);
    }
    async noTagPhoto(e) {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      this.setState({ noTagBusy: true, lookupError: '' });
      let photo = '', read = '';
      try { const r = await readPlateFromFile(f, 'auto', this.letters); photo = r.photo || ''; read = r.norm ? r.plate : ''; }
      catch (err) { /* reading failed: the photo is still attached below */ }
      if (!photo) { try { photo = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); }); } catch (err) {} }
      this.setState({ noTagBusy: false });
      if (!photo) { this.setState({ lookupError: 'อ่านรูปไม่ได้ ลองถ่ายใหม่' }); return; }
      this.reportNoTag(photo, read);
    }

    async post(body) {
      if (body && body.action === 'addViolation' && this.state.vioNoTag) body = { ...body, fields: { ...(body.fields || {}), serial: '' } };
      return super.post(body);
    }

    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      if (this.state.vioNoTag && this.state.screen !== 'edit') this.setState({ vioNoTag: false, vioKind: '', vioColor: '' });
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, can = S.role === 'guard' || S.role === 'office';
      const out = { ...v };
      if (can && v.plateFirst) {
        const pf = S.pf, read = pf && pf.phase === 'done' ? pf.read : '';
        out.plateFirst = { ...v.plateFirst, noTagPhoto: e => this.noTagPhoto(e), noTagBusy: S.noTagBusy ? 'กำลังอ่านทะเบียนจากรูป…' : false,
          noPlatePhoto: e => this.noPlatePhoto(e) };
        if (v.plateFirst.done) out.plateFirst.done = { ...v.plateFirst.done, noTag: () => this.noTagFrom('pf'), noTagLabel: 'รถคันนี้ไม่มีป้าย แจ้งเลย' + (read ? ' (' + prettyPlate(normPlate(read)) + ')' : '') };
      }
      if (can && v.lookupView && v.lookupView.result) out.lookupView = { ...v.lookupView, result: { ...v.lookupView.result, noTag: () => this.noTagFrom('lk') } };
      if (v.isVioNew && S.vioNoTag && v.quickForm) {
        const vp = this.vioPlate(), miss = this.noPlateMissing();
        out.rec = { ...(v.rec || {}), serial: vp.noPlate ? 'ไม่มีทะเบียน ไม่มีป้าย' : 'ไม่มีป้าย' };
        out.quickForm = { ...v.quickForm, registered: 'ไม่มี (รถไม่มีป้าย)',
          verdict: vp.onFile ? 'ทะเบียนนี้ลงไว้กับ' + vp.onFile + ' แต่ไม่ได้ติดป้าย' : vp.seen && normPlate(vp.seen).length >= 3 ? 'ไม่พบทะเบียนนี้ในระบบ' : false,
          verdictColor: vp.onFile ? '#9A5B00' : '#B3261E',
          noneLabel: 'ไม่มีแผ่นทะเบียน หรือมองไม่เห็นทะเบียน',
          toggleNone: () => this.toggleNoPlate(),
          need: v.quickForm.need || (miss ? miss + ' ก่อนบันทึก' : false),
          vehicle: vp.noPlate ? {
            kinds: VEHICLE_KINDS.map(k => ({ label: k, on: S.vioKind === k, pick: () => this.setState({ vioKind: k }) })),
            colors: VEHICLE_COLORS.map(c => ({ label: c, on: S.vioColor === c, pick: () => this.setState({ vioColor: c }) })),
            note: 'บอกจุดที่จอดได้ในช่องรายละเอียด' } : false };
        if (miss) { out.saveDisabled = true; out.saveOpacity = 0.5; }
      }
      return out;
    }
  };
}
