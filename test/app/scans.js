// ─────────────────────────────────────────────────────────────────────────────
// Scan list and scan reports (P, 11 Dec 2026). Added on top of withOffense.
//
// Every tag opened from the scan screen (camera or typed), and every number not found in the register, is saved
// as one scan with the result shown at that moment. Plate checks and violations made from that record screen carry
// the scan's id. "รายการสแกนทั้งหมด" on the scan screen lists the scans. Tapping one builds a one-page report image
// (result, time, ป้าย, unit, plate check, offenses, photos) and saves it to the phone at once. The report also stays
// on screen, so it can be pressed and held to keep it in Photos, or shared.
// ─────────────────────────────────────────────────────────────────────────────

// Same resizing as the other photos: longest side 1280 px, JPEG quality 0.72.
async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

import { buildScanWorkbook } from './export.js';
import { LISTS } from './logic.js';

const NAVY = '#0C2340', ORANGE = '#E8762B', GREEN = '#1B7F3B', RED = '#B3261E', GREY = '#5B6B85';
// A valid ป้าย with a plate mismatch or an offense is not a clean pass, so it gets its own amber label.
const resultOf = (result, issue) => result === 'ผ่าน' && issue ? ['ป้ายใช้ได้ · มีเรื่องแจ้ง', '#9A5B00', '#FFF3DC'] : (RESULT[result] || [result, GREY, '#EEF1F6']);
const RESULT = { 'ผ่าน': ['ผ่าน · ป้ายใช้ได้', GREEN, '#E4F4E8'], 'ไม่ผ่าน': ['ไม่ผ่าน', RED, '#FDECEA'], 'ไม่พบ': ['ไม่พบในทะเบียน', RED, '#FDECEA'] };

export function withScans(Base) {
  return class extends Base {
    go(serial, camera) {
      this.goCamera = !!camera;
      const r = super.go(serial, camera);
      if (r === false && this.state.role) {
        // A number that is not in the register is a failed scan too. The camera reads the same code many times a
        // second, so the same number is logged once per 15 seconds.
        const s = String(serial || '').toUpperCase().replace(/\s+/g, '').slice(0, 40), now = Date.now();
        if (s && !(this.lastMiss && this.lastMiss.s === s && now - this.lastMiss.t < 15000)) {
          this.lastMiss = { s, t: now };
          this.post({ action: 'scan', serial: s, ok: false, text: 'ไม่พบเลขป้าย ' + s + ' ในทะเบียน', camera: !!camera }).catch(() => {});
        }
      }
      return r;
    }

    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      const S = this.state;
      // Log a scan when the record screen opens from the scan screen (not when coming back from a form).
      if (S.screen === 'record' && S.serial && prevState.screen === 'scan' && S.role) {
        const st = this.status(this.record(S.serial) || {});
        this.scanId = null;
        this.scanWait = this.post({ action: 'scan', serial: S.serial, ok: !!st.ok, text: [st.text, st.sub].filter(Boolean).join(' · '), camera: !!this.goCamera })
          .then(j => { if (j && j.ok) this.scanId = j.scan_id; }).catch(() => {});
      }
    }

    async post(body) {
      if (body && (body.action === 'plateCheck' || body.action === 'addViolation') && this.state.screen !== 'scans') {
        if (this.scanWait) await this.scanWait;
        if (this.scanId) body = body.action === 'plateCheck' ? { ...body, scan_id: this.scanId } : { ...body, fields: { ...(body.fields || {}), scan_id: this.scanId } };
      }
      return super.post(body);
    }

    async openScans() {
      this.stopCam && this.stopCam();
      this.setState({ screen: 'scans', scans: null, scansErr: '', scanFilter: 'all', rm: null, rmDone: '' });
      try { const j = await this.post({ action: 'scans' }); this.setState({ scans: j && j.ok ? j.scans : [], scansErr: j && j.ok ? '' : 'โหลดไม่สำเร็จ' }); }
      catch (e) { this.setState({ scans: [], scansErr: 'โหลดไม่สำเร็จ' }); }
    }

    // quiet: build the report without saving it to the phone (after an edit, or when opened only to edit).
    async openReport(scanId, keepMsg, quiet, thenEdit) {
      this.setState(st => ({ screen: 'scanReport', report: null, reportImg: null, reportErr: '', reportSaved: '', vioMsg: keepMsg ? st.vioMsg : {}, ed: null, edDone: keepMsg ? st.edDone : '' }));
      try {
        const j = await this.post({ action: 'scanReport', scan_id: scanId });
        if (!j || !j.ok) throw new Error('load');
        const blob = await drawReport(j);
        // A data URL, not a blob URL, so pressing and holding the image on an iPhone offers "Save to Photos".
        const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
        const name = 'scan-' + j.scan.scan_id + '-' + j.scan.serial + '.png';
        const file = new File([blob], name, { type: 'image/png' });
        const canShare = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
        this.setState({ report: j, reportImg: url, reportFile: file, reportName: name, reportCanShare: canShare }, () => {
          // Phones that can share files get the share sheet straight away ("Save Image" puts it in Photos).
          // If the phone blocks it because the tap was too long ago, the button below does the same.
          if (thenEdit) this.openScanEdit();
          else if (!quiet) { if (canShare) this.shareReport(true); else this.saveReport(); }
        });
      } catch (e) { this.setState({ reportErr: 'สร้างรายงานไม่สำเร็จ' }); }
    }

    // Saves the image as a file (Downloads on Android and computers, Files > Downloads on iPhone).
    saveReport() {
      const S = this.state; if (!S.reportImg) return;
      const a = document.createElement('a'); a.href = S.reportImg; a.download = S.reportName; document.body.appendChild(a); a.click(); a.remove();
      this.setState({ reportSaved: 'บันทึกเป็นไฟล์แล้ว (' + S.reportName + ')' });
    }

    async shareReport(auto) {
      const S = this.state; if (!S.reportFile) return;
      try { await navigator.share({ files: [S.reportFile] }); this.setState({ reportSaved: 'ส่งรูปรายงานแล้ว' }); }
      catch (e) { if (!auto && e && e.name !== 'AbortError') this.saveReport(); }
    }

    // Excel line list. Building takes a moment, so sharing is a second tap (phones only open the share sheet from a tap).
    async buildExport() {
      const today = (this.state.exportRange || 'today') === 'today';
      this.setState({ exp: { busy: true, msg: 'กำลังรวบรวมข้อมูลและรูป…' } });
      try {
        const j = await this.post({ action: 'scanExport', today });
        if (!j || !j.ok) throw new Error('load');
        if (!j.rows.length) { this.setState({ exp: { msg: today ? 'วันนี้ยังไม่มีการสแกน' : 'ยังไม่มีการสแกน' } }); return; }
        this.setState({ exp: { busy: true, msg: 'กำลังสร้างไฟล์ Excel ' + j.rows.length + ' รายการ…' } });
        const d = new Date(), pad = n => ('0' + n).slice(-2), stamp = (d.getFullYear() + 543) + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
        const name = 'scans-' + (today ? stamp : 'all-' + stamp) + '.xlsx';
        const blob = await buildScanWorkbook(j.rows, name);
        const file = new File([blob], name, { type: blob.type });
        const canShare = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
        this.setState({ exp: { file, name, canShare, msg: 'ไฟล์พร้อมแล้ว: ' + name + ' · ' + j.rows.length + ' รายการ · ' + Math.max(1, Math.round(blob.size / 1024)) + ' KB' } });
      } catch (e) { this.setState({ exp: { msg: 'สร้างไฟล์ไม่สำเร็จ ' + (e.message === 'lib' ? '(โหลดตัวสร้าง Excel ไม่ได้ ตรวจอินเทอร์เน็ต)' : ''), err: true } }); }
    }
    async shareExport() {
      const x = this.state.exp || {}; if (!x.file) return;
      try { await navigator.share({ files: [x.file], title: x.name }); } catch (e) { if (e && e.name !== 'AbortError') this.saveExport(); }
    }
    saveExport() {
      const x = this.state.exp || {}; if (!x.file) return;
      const url = URL.createObjectURL(x.file); const a = document.createElement('a'); a.href = url; a.download = x.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // Edit the plate check and violations of one scan. Office only. Only changed fields are sent.
    openScanEdit() {
      const j = this.state.report; if (!j) return;
      const c = j.check;
      this.setState({ edDone: '', ed: { busy: false, msg: '',
        check: c ? { check_id: c.check_id, result: c.result, seen_plate: c.seen_plate || '' } : null,
        vios: (j.violations || []).map(v => ({ violation_id: v.violation_id, type: v.type, notes: v.notes || '', resolved: v.resolved === 'ใช่' ? 'ใช่' : 'ไม่', close_note: '' })) } });
    }
    setEd(fn) { this.setState(st => ({ ed: fn({ ...st.ed, msg: '' }) })); }
    async saveScanEdit() {
      const S = this.state, e = S.ed, j = S.report; if (!e || e.busy || !j) return;
      const body = { action: 'editScan', scan_id: j.scan.scan_id };
      if (e.check && j.check) {
        const c = {}; if (e.check.result !== j.check.result) c.result = e.check.result;
        if (e.check.result === 'ไม่ตรง' && e.check.seen_plate.trim() !== (j.check.seen_plate || '')) c.seen_plate = e.check.seen_plate.trim();
        if (Object.keys(c).length) body.check = { check_id: e.check.check_id, ...c };
      }
      body.violations = e.vios.map(v => { const o = (j.violations || []).find(x => x.violation_id === v.violation_id) || {}; const c = {};
        ['type', 'notes', 'resolved'].forEach(k => { if (String(v[k]).trim() !== String(o[k] || (k === 'resolved' ? 'ไม่' : '')).trim()) c[k] = String(v[k]).trim(); });
        // Closing needs a note, the same as the ปิดเรื่อง button on the ป้าย screen (live, 13 Dec 2026).
        if (c.resolved === 'ใช่') c.close_note = String(v.close_note || '').trim();
        return Object.keys(c).length ? { violation_id: v.violation_id, ...c } : null; }).filter(Boolean);
      if (body.violations.some(v => v.resolved === 'ใช่' && !v.close_note)) { this.setState({ ed: { ...e, msg: 'กรุณาบันทึกการปิดเรื่อง เช่น แจ้งเจ้าของแล้ว ย้ายรถแล้ว' } }); return; }
      if (!body.check && !body.violations.length) { this.setState({ ed: { ...e, msg: 'ยังไม่มีอะไรเปลี่ยน' } }); return; }
      this.setState({ ed: { ...e, busy: true, msg: '' } });
      try {
        const r = await this.post(body);
        if (!r || !r.ok) throw new Error(r && r.error === 'office only' ? 'แก้ไขได้เฉพาะสำนักงานนิติฯ' : r && r.error === 'close_note' ? 'กรุณาบันทึกการปิดเรื่อง เช่น แจ้งเจ้าของแล้ว ย้ายรถแล้ว' : 'บันทึกไม่สำเร็จ ลองอีกครั้ง');
        this.setState({ edDone: 'บันทึกการแก้ไขแล้ว ' + r.changed + ' รายการ และสร้างรายงานใหม่แล้ว' });
        await this.openReport(j.scan.scan_id, true, true);
        this.load && this.load();
      } catch (err) { this.setState({ ed: { ...e, busy: false, msg: err.message } }); }
    }

    // Remove a scan (with its plate check and violations) or one plate check. Office only. The sheet keeps the rows,
    // marked removed with who, when and why, so nothing is lost for good. The person types their PIN again to confirm
    // (test script v9, P 14 Dec 2026). Three wrong PINs sign them out.
    openRemove(kind, id) { this.setState({ rm: { kind, id, reason: '', pin: '', busy: false, msg: '' } }); }
    async doRemove() {
      const r = this.state.rm; if (!r || !r.reason || !/^\d{4}$/.test(r.pin || '') || r.busy) return;
      this.setState({ rm: { ...r, busy: true, msg: '' } });
      try {
        const body = r.kind === 'scan' ? { action: 'removeScan', scan_id: r.id, reason: r.reason } : { action: 'removeCheck', check_id: r.id, reason: r.reason };
        const j = await this.post({ ...body, confirm_pin: r.pin });
        if (j && j.error === 'pin_signout') { this.setState({ rm: null }); this.logout('ใส่ PIN ยืนยันการลบผิด 3 ครั้ง ระบบออกจากระบบให้แล้ว กรุณาใส่ PIN อีกครั้ง'); return; }
        if (j && j.error === 'confirm_pin') { this.setState({ rm: { ...r, pin: '', busy: false, msg: 'PIN ไม่ถูกต้อง ยังไม่ได้ลบ' + (j.left > 0 && j.left < 3 ? ' (ใส่ได้อีก ' + j.left + ' ครั้ง)' : '') } }); return; }
        if (!j || !j.ok) throw new Error(j && j.error === 'office only' ? 'ลบได้เฉพาะสำนักงานนิติฯ' : 'ลบไม่สำเร็จ ลองอีกครั้ง');
        const note = 'ลบแล้ว: ' + j.removed.join(', ') + ' (' + r.reason + ')';
        if (r.kind === 'scan') await this.openScans(); else await this.openChecks();
        this.setState({ rm: null, rmDone: note });
        this.load && this.load();
      } catch (e) { this.setState({ rm: { ...r, busy: false, msg: e.message } }); }
    }

    // Replaces every photo of one violation with the ones picked (camera roll or camera), then redraws the report.
    async replacePhotos(id, e) {
      const files = Array.from(e.target.files || []).slice(0, 6); e.target.value = '';
      if (!files.length) return;
      const set = msg => this.setState(st => ({ vioMsg: { ...(st.vioMsg || {}), [id]: msg } }));
      set(['กำลังอัปโหลด ' + files.length + ' รูป…', '#5B6B85']);
      try {
        const photos = []; for (const f of files) photos.push((await shrink(f)).split(',')[1]);
        const j = await this.post({ action: 'replaceVioPhotos', violation_id: id, photos_b64: photos });
        if (!j || !j.ok) throw new Error((j && j.error) || 'save');
        const scanId = this.state.report && this.state.report.scan.scan_id;
        await this.openReport(scanId, true);
        set(['เปลี่ยนรูปแล้ว ' + j.count + ' รูป และสร้างรายงานใหม่แล้ว', '#1B7F3B']);
      } catch (err) { set(['เปลี่ยนรูปไม่สำเร็จ ' + (err.message || ''), '#B3261E']); }
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state;
      const isScans = !!S.role && S.screen === 'scans', isReport = !!S.role && S.screen === 'scanReport';
      const all = S.scans || [], f = S.scanFilter || 'all';
      const shown = all.filter(x => f === 'all' || (f === 'fail' ? x.result !== 'ผ่าน' : f === 'issue' ? (x.plate_result === 'ไม่ตรง' || +x.offenses > 0) : x.result === 'ผ่าน' && x.plate_result !== 'ไม่ตรง' && !(+x.offenses > 0)));
      const fails = all.filter(x => x.result !== 'ผ่าน').length;
      const scansView = isScans ? {
        loading: S.scans == null, error: S.scansErr || false, empty: S.scans != null && shown.length === 0,
        summary: 'ทั้งหมด ' + all.length + ' ครั้ง · ผ่าน ' + (all.length - fails) + ' · ไม่ผ่าน ' + fails,
        filters: [['all', 'ทั้งหมด'], ['fail', 'ไม่ผ่าน'], ['issue', 'มีเรื่องแจ้ง'], ['ok', 'ผ่าน']].map(([id, label]) => ({ label, pick: () => this.setState({ scanFilter: id }), bg: f === id ? NAVY : '#fff', fg: f === id ? '#fff' : NAVY })),
        list: shown.map(x => {
          const issue = x.plate_result === 'ไม่ตรง' || +x.offenses > 0;
          const r = resultOf(x.result, issue);
          const issues = [x.plate_result === 'ไม่ตรง' && 'ทะเบียนไม่ตรง', +x.offenses > 0 && 'แจ้งการกระทำผิด ' + x.offenses + ' เรื่อง'].filter(Boolean);
          return { serial: x.serial, datetime: x.datetime, result: r[0], color: r[1], unit: x.room_no ? 'ห้อง ' + x.room_no + (x.address_no ? ' · บ้านเลขที่ ' + x.address_no : '') : '—',
            by: (x.source || '') + ' · ' + (x.scanned_by || ''), tags: issues.join(' · '), hasTags: issues.length > 0, plateOk: x.plate_result === 'ตรง' ? '✓ ทะเบียนตรง' : false, open: () => this.openReport(x.scan_id) };
        }),
      } : false;
      // Remove panel, shared by the report screen and the plate check list.
      const canRemove = S.role === 'office';
      const rmFor = (kind, id, what) => {
        if (!canRemove) return false;
        const r = S.rm && S.rm.kind === kind && S.rm.id === id ? S.rm : null;
        if (!r) return { open: false, start: () => this.openRemove(kind, id), label: kind === 'scan' ? 'ลบรายการสแกนนี้' : 'ลบ' };
        return { open: true, what, reasons: ['ทดสอบระบบ', 'บันทึกซ้ำ', 'บันทึกผิด'].map(x => ({ label: x, pick: () => this.setState({ rm: { ...r, reason: x, msg: '' } }), bg: r.reason === x ? RED : '#fff', fg: r.reason === x ? '#fff' : RED })),
          pin: r.pin || '', setPin: v => this.setState({ rm: { ...r, pin: String(v).replace(/\D/g, '').slice(0, 4), msg: '' } }),
          ready: !!r.reason && /^\d{4}$/.test(r.pin || '') && !r.busy, busy: r.busy, go: () => this.doRemove(), cancel: () => this.setState({ rm: null }), msg: r.msg || false };
      };
      if (v.checksView) {
        v.checksView.done = S.rmDone || false;
        v.checksView.list = v.checksView.list.map(x => ({ ...x, edit: canRemove && x.scanId ? () => this.openReport(x.scanId, false, true, true) : false, rm: rmFor('check', x.checkId, 'การตรวจ ' + x.checkId + (x.violationId ? ' และเรื่องแจ้ง ' + x.violationId : '') + ' จะไม่แสดงในรายการ รายงาน และไฟล์ Excel') }));
      }
      const ex = S.exp || {}, range = S.exportRange || 'today';
      const exportView = isScans ? {
        ranges: [['today', 'เฉพาะวันนี้'], ['all', 'ทั้งหมด']].map(([id, label]) => ({ label, pick: () => this.setState({ exportRange: id, exp: null }), bg: range === id ? NAVY : '#fff', fg: range === id ? '#fff' : NAVY })),
        build: () => this.buildExport(), busy: !!ex.busy, notBusy: !ex.busy, msg: ex.msg || false, msgColor: ex.err ? RED : ex.file ? GREEN : GREY,
        ready: !!ex.file, canShare: !!ex.canShare, share: () => this.shareExport(), save: () => this.saveExport(),
      } : false;
      if (scansView) scansView.done = S.rmDone || false;
      const rs = S.report && S.report.scan;
      const ed = S.ed, chip = (on, c) => ({ bg: on ? c : '#fff', fg: on ? '#fff' : c });
      const editView = isReport && canRemove && S.report ? (ed ? {
        open: true, busy: ed.busy, msg: ed.msg || false, save: () => this.saveScanEdit(), cancel: () => this.setState({ ed: null }),
        check: ed.check ? {
          id: ed.check.check_id, bad: ed.check.result === 'ไม่ตรง', seen: ed.check.seen_plate,
          setSeen: e => { const val = e.target.value; this.setEd(x => ({ ...x, check: { ...x.check, seen_plate: val } })); },
          results: [['ตรง', '✓ ตรงกัน', GREEN], ['ไม่ตรง', '✗ ไม่ตรง', RED]].map(([val, label, c]) => ({ label, ...chip(ed.check.result === val, c), pick: () => this.setEd(x => ({ ...x, check: { ...x.check, result: val } })) })),
        } : false,
        vios: ed.vios.map((v, i) => { const upd = f => this.setEd(x => ({ ...x, vios: x.vios.map((y, k) => k === i ? { ...y, ...f } : y) }));
          return { id: v.violation_id, type: v.type, types: LISTS.violation_type.includes(v.type) ? LISTS.violation_type : [v.type, ...LISTS.violation_type],
            setType: e => upd({ type: e.target.value }), notes: v.notes, setNotes: e => upd({ notes: e.target.value }),
            needNote: v.resolved === 'ใช่' && ((S.report.violations || []).find(x => x.violation_id === v.violation_id) || {}).resolved !== 'ใช่',
            closeNote: v.close_note, setCloseNote: e => upd({ close_note: e.target.value }),
            states: [['ไม่', 'ยังไม่ปิดเรื่อง', ORANGE], ['ใช่', 'ปิดเรื่องแล้ว', GREEN]].map(([val, label, c]) => ({ label, ...chip(v.resolved === val, c), pick: () => upd({ resolved: val }) })) }; }),
      } : { open: false, start: () => this.openScanEdit() }) : false;
      const reportView = isReport ? {
        edit: editView, edDone: S.edDone || false,
        rm: rs ? rmFor('scan', rs.scan_id, 'การสแกน ' + rs.scan_id + [(S.report.check ? ' การตรวจทะเบียน' : ''), ((S.report.violations || []).length ? ' และเรื่องแจ้ง ' + S.report.violations.map(x => x.violation_id).join(', ') : '')].join('') + ' จะไม่แสดงในรายการ รายงาน และไฟล์ Excel') : false,
        loading: !S.reportImg && !S.reportErr, error: S.reportErr || false, img: S.reportImg || false,
        saved: S.reportSaved || false, canShare: !!S.reportCanShare,
        hint: S.reportCanShare ? 'แตะ "บันทึกลงรูปภาพ" แล้วเลือก "บันทึกรูปภาพ" (Save Image) หรือกดค้างที่รูปแล้วเลือก "บันทึกไปยังรูปภาพ"' : 'กดค้างที่รูปแล้วเลือก "บันทึกไปยังรูปภาพ" หรือแตะ "บันทึกเป็นไฟล์"',
        save: () => this.saveReport(),
        vios: S.report && (S.role === 'guard' || S.role === 'office') ? (S.report.violations || []).map(x => { const m = (S.vioMsg || {})[x.violation_id];
          return { id: x.violation_id, type: x.type, count: x.photo_count, pick: e => this.replacePhotos(x.violation_id, e), msg: m ? m[0] : false, msgColor: m ? m[1] : '' }; }) : [],
        share: () => this.shareReport(false), back: () => this.openScans(),
      } : false;
      return { ...v, isScans, isReport, scansView, reportView, exportView, openScans: () => this.openScans() };
    }
  };
}

// ── Report image ──
async function drawReport(j) {
  const sc = j.scan, chk = j.check, vios = j.violations || [];
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const mono = "'JetBrains Mono', monospace";
  try { await document.fonts.ready; } catch (e) {}
  const imgs = await Promise.all((j.photos || []).map(src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; })));
  const W = 1080, P = 56;
  const c = document.createElement('canvas'), g = c.getContext('2d');
  // Lay out once to measure the height, then draw for real.
  const run = draw => {
    let y = 0;
    const text = (t, x, size, color, weight, family, maxW) => {
      g.font = (weight || 400) + ' ' + size + 'px ' + (family || font); g.fillStyle = color || NAVY;
      const words = String(t).split(/(\s+)/); let line = '', lines = [];
      words.forEach(w => { const test = line + w; if (maxW && g.measureText(test).width > maxW && line.trim()) { lines.push(line); line = w.trimStart(); } else line = test; });
      lines.push(line); lines.forEach((l, i) => { if (draw) g.fillText(l.trim(), x, y + size + i * size * 1.35); });
      return lines.length * size * 1.35;
    };
    // Header
    if (draw) { g.fillStyle = NAVY; g.fillRect(0, 0, W, 150); g.fillStyle = ORANGE; g.fillRect(0, 150, W, 8); }
    y = 34; text('รายงานการสแกนป้ายจอดรถ', P, 40, '#fff', 800);
    y = 92; text('Brixton Pet & Play Phahol 50 · ระบบทดสอบ', P, 26, ORANGE, 600);
    y = 200;
    // Serial and result
    text('เลขป้าย', P, 24, GREY); y += 34;
    y += text(sc.serial, P, 84, NAVY, 800, mono) + 10;
    const r = resultOf(sc.result, (chk && chk.result === 'ไม่ตรง') || vios.length > 0);
    g.font = '800 40px ' + font; const rw = g.measureText(r[0]).width + 60;
    if (draw) { g.fillStyle = r[2]; roundRect(g, P, y, rw, 72, 36); g.fill(); g.fillStyle = r[1]; g.fillText(r[0], P + 30, y + 50); }
    y += 92;
    if (sc.result_text) y += text(sc.result_text, P, 28, NAVY, 400, null, W - 2 * P) + 16;
    // Facts
    const rows = [['วัน-เวลา', sc.datetime], ['ผู้สแกน', [sc.scanned_by, sc.source].filter(Boolean).join(' · ')], ['เลขห้อง / บ้านเลขที่', [sc.room_no, sc.address_no].filter(Boolean).join(' · ') || '—'],
      ['ทะเบียนที่ลงไว้', sc.registered_plate || '—'], ['สถานะในทะเบียน', sc.tag_status || '—'], ['เลขที่การสแกน', sc.scan_id]];
    rows.forEach(([k, val]) => {
      if (draw) { g.strokeStyle = 'rgba(12,35,64,.15)'; g.beginPath(); g.moveTo(P, y + 4); g.lineTo(W - P, y + 4); g.stroke(); }
      y += 14; text(k, P, 24, GREY); y += 30; y += text(val, P, 34, NAVY, 700, /ทะเบียน|เลขที่/.test(k) ? mono : null, W - 2 * P) + 10;
    });
    // Plate check
    y += 20; text('ตรวจทะเบียนรถ', P, 30, NAVY, 800); y += 50;
    if (!chk) y += text('ไม่ได้ตรวจ', P, 30, GREY);
    else if (chk.result === 'ตรง') y += text('✓ ทะเบียนตรงกับที่ลงไว้ (' + chk.datetime + ')' + (chk.read_method ? ' · ได้ทะเบียนจาก: ' + chk.read_method : ''), P, 30, GREEN, 700, null, W - 2 * P);
    else if (chk.result === 'ไม่ได้ตรวจ') y += text('ไม่ได้ตรวจ: ' + (chk.skip_reason || 'ไม่ระบุเหตุ') + ' (' + chk.datetime + ')', P, 30, GREY, 700, null, W - 2 * P);
    else { y += text('✗ ทะเบียนไม่ตรง (' + chk.datetime + ')', P, 30, RED, 800); y += text('ทะเบียนที่พบ: ' + (chk.seen_plate || 'ดูในรูป'), P, 30, RED, 700, null, W - 2 * P); }
    if (chk && chk.edited_at) y += text('แก้ไขโดย ' + chk.edited_by + ' เมื่อ ' + chk.edited_at, P, 22, GREY, 400, null, W - 2 * P);
    // Offenses
    y += 30; text('การกระทำผิดที่แจ้ง', P, 30, NAVY, 800); y += 50;
    if (!vios.length) y += text('ไม่มี', P, 30, GREY);
    vios.forEach(v => {
      y += text('• ' + v.type + ' (' + v.violation_id + ', ' + v.datetime + ')', P, 28, RED, 700, null, W - 2 * P);
      if (v.notes) y += text(v.notes, P + 28, 26, NAVY, 400, null, W - 2 * P - 28);
      y += text((v.resolved === 'ใช่' ? 'ปิดเรื่องแล้ว' : 'ยังไม่ปิดเรื่อง') + ' · รูป ' + v.photo_count + ' รูป' + (v.edited_at ? ' · แก้ไขโดย ' + v.edited_by + ' เมื่อ ' + v.edited_at : ''), P + 28, 24, GREY, 400, null, W - 2 * P - 28) + 8;
    });
    // Photos, two per row
    const ph = imgs.filter(Boolean);
    if (ph.length) {
      y += 24; text('รูปถ่าย' + (j.photo_total > ph.length ? ' (' + ph.length + ' จาก ' + j.photo_total + ' รูป)' : ''), P, 30, NAVY, 800); y += 50;
      const cw = (W - 2 * P - 20) / 2, ch = cw * 3 / 4;
      ph.forEach((im, i) => {
        const x = P + (i % 2) * (cw + 20), yy = y + Math.floor(i / 2) * (ch + 20);
        if (draw) { const s = Math.max(cw / im.width, ch / im.height), sw = cw / s, sh = ch / s; g.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, yy, cw, ch); }
      });
      y += Math.ceil(ph.length / 2) * (ch + 20);
    }
    // Footer
    y += 30; if (draw) { g.fillStyle = '#EEF1F6'; g.fillRect(0, y, W, 90); }
    y += 26; text('สร้างรายงานเมื่อ ' + new Date().toLocaleString('th-TH') + ' · ข้อมูลทดสอบ ไม่ใช่ของจริง', P, 22, GREY);
    return y + 64;
  };
  c.width = W; c.height = 4000; const H = run(false);
  c.height = Math.ceil(H); g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height); g.textBaseline = 'alphabetic'; run(true);
  return new Promise(res => c.toBlob(res, 'image/png'));
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
