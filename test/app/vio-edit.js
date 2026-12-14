// ─────────────────────────────────────────────────────────────────────────────
// Closing and editing a violation (office role only).
//
// app/logic.js stays unchanged. This file adds the feature on top of it as a subclass:
//   openVioEdit(v, closing)   opens the existing edit screen, filled in from one violation row
//   save()                    sends 'updateViolation' for that screen, otherwise does what logic.js does
//   post()                    for 'updateViolation', signs in again with the confirm PIN if the session
//                             ran out, the same way logic.js already does for updateTag and addViolation
//   renderVals()              adds the close and edit buttons to each violation card
//
// The Apps Script side is the updateViolation action in register/apps-script.gs. Until that version is deployed, saving shows a message
// that the script needs updating, and nothing in the sheet changes.
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';

const yes = v => /^(ใช่|yes|y|true|1)$/i.test((v || '').trim());
const SESSION_KEY = () => (/[?&]demo=1/.test(location.search) ? 'bxt-tag-session-guide' : 'bxt-tag-session');
const MSG = {
  warn: text => ({ bg: '#FFF3DC', fg: '#9A5B00', text }),
  bad: text => ({ bg: '#FDECEA', fg: '#B3261E', text }),
  good: text => ({ bg: '#E4F4E8', fg: '#1B7F3B', text }),
};
// Fields the office may change. violation_id, serial and the audit columns are set by the script only.
const EDITABLE = ['type', 'notes', 'datetime', 'reported_by', 'resolved', 'close_note'];

export function withViolationEdit(Base) {
  return class extends Base {
    openVioEdit(v, closing) {
      const form = {};
      EDITABLE.forEach(k => { form[k] = v[k] || ''; });
      if (!LISTS.violation_type.includes(form.type)) form.type = form.type || LISTS.violation_type[LISTS.violation_type.length - 1];
      if (closing) form.resolved = 'ใช่';
      if (!form.resolved) form.resolved = 'ไม่';
      this.setState({ screen: 'edit', editKind: 'vioEdit', vioId: v.violation_id, vioOrig: { ...form, resolved: v.resolved || '' }, vioClosing: !!closing, vioWasOpen: !yes(v.resolved), form, saveMsg: null, saving: false, confirmChecked: false, confirmPin: '', newPhoto: null });
    }

    async save() {
      const S = this.state;
      if (S.editKind !== 'vioEdit') return super.save();
      if (!this.endpoint()) return this.setState({ saveMsg: MSG.warn('ยังไม่ได้ตั้งค่า Apps Script URL') });
      if (S.script !== 'ok') return this.setState({ saveMsg: MSG.warn('บันทึกไม่ได้ในโหมดทดลอง — อัปเดตสคริปต์เป็นเวอร์ชันใหม่ก่อน') });
      const f = S.form || {};
      if (/^อื่น/.test(f.type || '') && !(f.notes || '').trim()) return this.setState({ saveMsg: MSG.warn('กรุณาระบุรายละเอียดสำหรับ "อื่น ๆ"') });
      if (S.vioWasOpen && yes(f.resolved) && !(f.close_note || '').trim()) return this.setState({ saveMsg: MSG.warn('กรุณาบันทึกการปิดเรื่อง เช่น แจ้งเจ้าของแล้ว ย้ายรถแล้ว') });
      if (!S.confirmChecked) return this.setState({ saveMsg: MSG.warn('กรุณาติ๊กยืนยันความถูกต้องของข้อมูล') });
      this.setState({ saving: true, saveMsg: null });
      // Send only what changed, so the script leaves the other cells (and any date formatting) alone.
      const orig = S.vioOrig || {}, fields = {};
      EDITABLE.forEach(k => { const val = (f[k] || '').trim(); if (val !== (orig[k] || '').trim()) fields[k] = val; });
      if (!Object.keys(fields).length) return this.setState({ saveMsg: MSG.warn('ยังไม่มีการเปลี่ยนแปลง') });
      try {
        const j = await this.post({ action: 'updateViolation', violation_id: S.vioId, serial: S.serial, fields, pin: S.confirmPin });
        if (!j.ok) throw new Error({
          pin: 'รหัส PIN ไม่ถูกต้อง',
          'office only': 'เฉพาะสำนักงานนิติฯ เท่านั้นที่แก้ไขได้',
          'unknown action': 'สคริปต์ยังไม่มีคำสั่ง updateViolation — วางโค้ดจาก register/apps-script.gs แล้ว deploy เวอร์ชันใหม่',
          'not found': 'ไม่พบรายการ ' + S.vioId + ' ในชีต (อาจถูกลบหรือเปลี่ยนรหัส)',
        }[j.error] || j.error || 'save failed');
        this.setState({ saving: false, saveMsg: MSG.good((yes(f.resolved) && S.vioWasOpen ? 'ปิดเรื่องแล้ว · ' : 'บันทึกแล้ว · ') + S.vioId) });
        await this.load();
        setTimeout(() => this.setState({ screen: 'record' }), 700);
      } catch (e) {
        this.setState({ saving: false, saveMsg: MSG.bad('บันทึกไม่สำเร็จ: ' + e.message), confirmPin: '' });
      }
    }

    async post(body) {
      if (body.action !== 'updateViolation') return super.post(body);
      const url = this.endpoint(); if (!url) throw new Error('no endpoint');
      const send = b => fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(b) }).then(r => r.json());
      const u = this.state.user || {};
      const j = await send({ key: this.wkey(), token: u.token, ...body });
      if (j.ok || j.error !== 'session') return j;
      // Session ran out while the form was open: sign in again with the PIN just typed, keep the form, retry once.
      const lj = await send({ key: this.wkey(), action: 'login', pin: body.pin });
      if (lj.ok && lj.user_id === u.user_id) {
        const nu = { ...u, token: lj.token, last: Date.now() };
        this.setState({ user: nu }); try { localStorage.setItem(SESSION_KEY(), JSON.stringify(nu)); } catch (e) {}
        return send({ key: this.wkey(), ...body, token: lj.token });
      }
      throw new Error('หมดเวลาใช้งาน — ข้อมูลในฟอร์มยังอยู่ ใส่ PIN แล้วกดบันทึกอีกครั้ง');
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state;
      const office = S.role === 'office';

      // Violation cards on the tag screen: same order as violationsFor(), so index i is the same row.
      if (v.isRecord && S.serial) {
        const raw = this.violationsFor(S.serial);
        v.vios = (v.vios || []).map((x, i) => {
          const r = raw[i] || {};
          const closedLine = [r.close_note, r.closed_by && 'ปิดโดย ' + r.closed_by + (r.closed_at ? ' · ' + r.closed_at : '')].filter(Boolean).join(' · ');
          const can = office && !!r.violation_id;
          return { ...x, id: r.violation_id || '', closedLine, canAct: can, canClose: can && !yes(r.resolved), close: () => this.openVioEdit(r, true), edit: () => this.openVioEdit(r, false) };
        });
      }

      if (v.isEdit && S.editKind === 'vioEdit') {
        const relabel = { 'วัน-เวลา (เว้นว่าง = ตอนนี้)': 'วัน-เวลาที่เกิดเหตุ', 'ผู้รายงาน (เว้นว่าง = ชื่อท่าน)': 'ผู้รายงาน' };
        const sections = (v.sections || []).map(sec => ({ ...sec, fields: sec.fields.map(f => ({ ...f, label: relabel[f.label] || f.label })) }));
        const closeField = {
          label: 'บันทึกการปิดเรื่อง' + (S.vioWasOpen && yes(S.form.resolved) ? ' (จำเป็น)' : ''), value: S.form.close_note || '', isSelect: false, isText: true, options: [],
          ph: 'เช่น แจ้งเจ้าของทาง LINE แล้ว ย้ายรถแล้ว', mode: 'text', font: 'inherit',
          set: e => this.setState({ form: { ...this.state.form, close_note: e.target.value }, saveMsg: null }),
        };
        const st = sections.find(s => s.title === 'STATUS');
        if (st) st.fields = [...st.fields, closeField]; else sections.push({ title: 'STATUS', fields: [closeField] });
        // When closing, show the status block first so the office sees what they are about to change.
        if (S.vioClosing) sections.sort((a, b) => (b.title === 'STATUS') - (a.title === 'STATUS'));
        Object.assign(v, {
          sections,
          editEyebrow: (S.vioClosing ? 'CLOSE VIOLATION · ' : 'EDIT VIOLATION · ') + (S.vioId || ''),
          editTitle: S.vioClosing ? 'ปิดเรื่องการกระทำผิด' : 'แก้ไขการกระทำผิด',
          saveLabel: S.saving ? 'กำลังบันทึก…' : (S.vioClosing ? 'ปิดเรื่องและบันทึก' : 'บันทึกการแก้ไข'),
        });
      }
      return v;
    }
  };
}
