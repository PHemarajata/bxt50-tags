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
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';
import { normPlate, prettyPlate } from './plate-core.js';
import { readPlateFromFile } from './plate.js';

export const NO_TAG = { id: 'notag', label: 'รถไม่มีป้าย', type: 'จอดรถโดยไม่มีป้าย', icon: 'car',
  first: 'ได้รูปแรกแล้ว', next: 'ถ่ายเพิ่มอีกอย่างน้อย 1 รูป ให้เห็นรถทั้งคันและกระจกหน้าที่ไม่มีป้าย' };
if (!LISTS.violation_type.includes(NO_TAG.type)) LISTS.violation_type.splice(LISTS.violation_type.length - 1, 0, NO_TAG.type);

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
      return { seen, none, registered: '', mismatch: false, same: false, noTag: true, onFile: this.plateOwner(seen) };
    }

    // Open the violation form for a car with no ป้าย, with the plate photo and the plate read (if any).
    reportNoTag(photo, read) {
      if (this.stopPlateCam) this.stopPlateCam();
      if (this.stopCam) this.stopCam();
      this.setState({ serial: null }, () => {
        this.openEdit('vio');
        this.setState(st => ({ form: { ...st.form, type: NO_TAG.type }, vioPhotos: photo ? [photo] : [], quick: { ...NO_TAG, registered: '' }, vioNoTag: true, seenPlate: read || '', seenNone: false, quickMsg: '' }));
      });
    }
    noTagFrom(key) { const rd = this.state[key]; if (rd && rd.phase === 'done') this.reportNoTag(rd.photo || '', rd.read || ''); }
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
      if (this.state.vioNoTag && this.state.screen !== 'edit') this.setState({ vioNoTag: false });
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, can = S.role === 'guard' || S.role === 'office';
      const out = { ...v };
      if (can && v.plateFirst) {
        const pf = S.pf, read = pf && pf.phase === 'done' ? pf.read : '';
        out.plateFirst = { ...v.plateFirst, noTagPhoto: e => this.noTagPhoto(e), noTagBusy: S.noTagBusy ? 'กำลังอ่านทะเบียนจากรูป…' : false };
        if (v.plateFirst.done) out.plateFirst.done = { ...v.plateFirst.done, noTag: () => this.noTagFrom('pf'), noTagLabel: 'รถคันนี้ไม่มีป้าย แจ้งเลย' + (read ? ' (' + prettyPlate(normPlate(read)) + ')' : '') };
      }
      if (can && v.lookupView && v.lookupView.result) out.lookupView = { ...v.lookupView, result: { ...v.lookupView.result, noTag: () => this.noTagFrom('lk') } };
      if (v.isVioNew && S.vioNoTag && v.quickForm) {
        const vp = this.vioPlate();
        out.rec = { ...(v.rec || {}), serial: 'ไม่มีป้าย' };
        out.quickForm = { ...v.quickForm, registered: 'ไม่มี (รถไม่มีป้าย)',
          verdict: vp.onFile ? 'ทะเบียนนี้ลงไว้กับ' + vp.onFile + ' แต่ไม่ได้ติดป้าย' : vp.seen && normPlate(vp.seen).length >= 3 ? 'ไม่พบทะเบียนนี้ในระบบ' : false,
          verdictColor: vp.onFile ? '#9A5B00' : '#B3261E' };
      }
      return out;
    }
  };
}
