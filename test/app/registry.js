// ─────────────────────────────────────────────────────────────────────────────
// Registry rules in the phone app (5 Dec 2026). Added on top of app/logic.js as a subclass, like the
// other features, so logic.js stays as it came from Claude Design (apart from the word ป้าย).
//
//   go()         accepts orange tag codes (OR + 3 digits) as well as CO, MO, CR and MR
//   status()     a unit in arrears shows ระงับสิทธิ์จอด on every tag it holds. Guards never see why.
//                A tag issued but not yet collected (รอรับ) does not allow parking yet.
//   renderVals() no tag registration or editing on a phone: the office does that on the desktop page
//                (office/). Guards and the office report violations here, with at least 1 photo (2 preferred), from the camera or the camera roll.
//                The committee only views.
//   post()       sends the violation photos with addViolation.
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';

const MIN_PHOTOS = 1, MAX_PHOTOS = 6, GOOD_PHOTOS = 2; // P, 11 Dec 2026: 1 photo required, 2 preferred
// The last scan of a ป้าย in one line: when, the verdict, and the plate check made from it. Office and committee also see who.
const PLATE_SAID = { 'ตรง': 'ทะเบียนตรง', 'ไม่ตรง': 'ทะเบียนไม่ตรง', 'ไม่ได้ตรวจ': 'ไม่ได้ตรวจทะเบียน' };
function scanLine(x, onCar, who) {
  if (!x || !x.datetime) return onCar ? 'ยังไม่เคยสแกน' : '';
  const when = String(x.datetime).replace(/:\d\d$/, '');
  return ['สแกนล่าสุด ' + when, x.result && 'ผล: ' + x.result, PLATE_SAID[x.plate], who && x.by && 'โดย ' + x.by].filter(Boolean).join(' · ');
}
const WAIT_FG = '#8A6A00', WAIT_BG = '#FFF1B8'; // รอรับ is yellow (committee, 6 Dec 2026)
const yes = v => /^(ใช่|yes|y|true|1)$/i.test((v || '').trim());
const OFF = ['', 'ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว'];
if (!LISTS.tag_status.includes('รอรับ')) LISTS.tag_status.splice(LISTS.tag_status.indexOf('ใช้งาน') + 1, 0, 'รอรับ');

// Same resizing as the tag photo in logic.js: longest side 1280 px, JPEG quality 0.72.
async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

export function withRegistry(Base) {
  return class extends Base {
    go(serial) {
      const up = String(serial || '').toUpperCase().replace(/\s+/g, '');
      const m = up.match(/(?:^|[^A-Z])(OR\d{3})(?![0-9])/) || up.match(/^(OR\d{3})$/);
      return super.go(m && !/[CM][OR]\d{3}/.test(up) ? m[1] : serial);
    }

    status(r) {
      const s = (r.tag_status || '').trim();
      if (yes(r.parking_suspended) && !OFF.includes(s)) {
        // Guards see only that parking is suspended and to contact the office (P, 6 Dec 2026). Never the reason.
        if (this.state.role === 'guard') return { text: 'ระงับสิทธิ์จอด', color: '#B3261E', bg: '#FDECEA', sub: 'ติดต่อสำนักงานนิติฯ', ok: false };
        const why = r.common_fee_status ? 'ห้องนี้' + r.common_fee_status + ' ' : '';
        return { text: 'ระงับสิทธิ์จอด', color: '#B3261E', bg: '#FDECEA', sub: why + 'ป้ายนี้ยังไม่มีสิทธิ์จอดในโครงการ กรุณาแจ้งสำนักงานนิติฯ', ok: false };
      }
      if (s === 'รอรับ') return { text: 'รอรับป้าย', color: WAIT_FG, bg: WAIT_BG, sub: 'ออกป้ายแล้วแต่ยังไม่ได้มารับ จึงยังไม่มีสิทธิ์จอด · ติดต่อสำนักงานนิติฯ', ok: false };
      return super.status(r);
    }

    openEdit(kind) {
      if (kind === 'tag') return; // tags are issued and edited on the desktop page only
      super.openEdit(kind);
      this.setState({ vioPhotos: [] });
    }

    async post(body) {
      if (body && body.action === 'addViolation') {
        const photos = (this.state.vioPhotos || []).map(p => p.split(',')[1]);
        if (photos.length < MIN_PHOTOS) return { ok: false, error: 'ต้องมีรูปถ่ายอย่างน้อย ' + MIN_PHOTOS + ' รูป' };
        body = { ...body, photos_b64: photos };
      }
      const j = await super.post(body);
      if (body && body.action === 'data' && j && j.ok) { this.units = j.units || []; this.lastScans = j.last_scans || {}; }
      // A scan or plate check saved from this phone shows in the search at once, before the register is loaded again.
      if (body && j && j.ok && body.action === 'scan' && body.serial) this.lastScans = { ...(this.lastScans || {}), [body.serial]: { scan_id: j.scan_id, datetime: j.datetime, result: body.ok ? 'ผ่าน' : 'ไม่ผ่าน', plate: '' } };
      if (body && j && j.ok && body.action === 'plateCheck' && body.serial && (this.lastScans || {})[body.serial]) this.lastScans = { ...this.lastScans, [body.serial]: { ...this.lastScans[body.serial], plate: body.result } };
      return j;
    }

    async loadScanHistory(serial) {
      this.setState({ histFor: serial, hist: null, histMsg: '' });
      try { const j = await this.post({ action: 'scanHistory', serial }); this.setState(j && j.ok ? { hist: (j.scans || []).map(x => ({ ...x, plate: x.plate_result, by: x.scanned_by })) } : { hist: [], histMsg: 'โหลดประวัติไม่สำเร็จ' }); }
      catch (e) { this.setState({ hist: [], histMsg: 'โหลดประวัติไม่สำเร็จ ลองอีกครั้ง' }); }
    }

    // Search by unit number, house number, plate or tag number, for every role (committee, 6 Dec 2026).
    // Each ป้าย also says when it was last scanned and what came of it (P, 19 Dec 2026).
    // A number matches the unit or house number exactly, so 229 finds unit 229 and house 3/229, not every plate with 229 in it.
    // Each unit shows one status even when it holds no tag, so a guard always gets an answer.
    unitSearch(raw) {
      const q = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const role = this.state.role, guard = role === 'guard';
      const out = { canSearch: !!role, searchPh: guard ? 'เลขห้อง · บ้านเลขที่ · ทะเบียนรถ' : 'เลขห้อง · บ้านเลขที่ · ทะเบียนรถ · ชื่อ', results: [] };
      if (!q) return out;
      const units = this.units || [], tags = this.state.tags || [];
      const held = t => t.tag_status && !['ยังไม่ออก', 'ยกเลิก', 'คืนแล้ว', 'สูญหาย'].includes(t.tag_status);
      const tagRow = t => { const st = this.status(t); return { serial: t.serial, line: [t.plate, t.room_no && 'ห้อง ' + t.room_no, !guard && t.resident_name].filter(Boolean).join(' · ') || '—', color: st.color, statusText: st.text, open: () => this.go(t.serial),
        scan: scanLine((this.lastScans || {})[t.serial], held(t), !guard) }; };
      const unitRow = u => {
        const mine = tags.filter(t => t.room_no === u.room_no && held(t));
        const sts = mine.map(t => this.status(t));
        let text, color;
        if (yes(u.parking_suspended)) { text = 'ระงับสิทธิ์จอด'; color = '#B3261E'; }
        else if (sts.some(x => x.ok)) { text = 'มีป้ายใช้ได้'; color = '#1B7F3B'; }
        else if (mine.some(t => t.tag_status === 'รอรับ')) { text = 'รอรับป้าย'; color = WAIT_FG; }
        else if (mine.length) { text = sts[0].text; color = sts[0].color; }
        else { text = 'ไม่มีป้ายจอดรถ'; color = '#5B6B85'; }
        const why = !guard && yes(u.parking_suspended) && u.common_fee_status ? u.common_fee_status + ' · ' : '';
        const list = mine.length ? 'ป้าย ' + mine.map(t => t.serial).join(', ') + ' · ' : '';
        return { serial: 'ห้อง ' + u.room_no, line: 'บ้านเลขที่ ' + (u.address_no || '—') + ' · ' + list + why + (sts.some(x => x.ok) && !yes(u.parking_suspended) ? 'จอดได้' : 'ติดต่อสำนักงานนิติฯ'), color, statusText: text, open: mine.length === 1 ? () => this.go(mine[0].serial) : undefined };
      };
      const rows = [];
      if (/^\d{1,4}$/.test(q) || /^3\/\d{1,3}$/.test(q)) {
        const house = q.indexOf('/') > 0 ? q : '3/' + q;
        units.filter(u => u.room_no === q).forEach(u => rows.push(unitRow(u)));
        units.filter(u => u.address_no === house && u.room_no !== q).forEach(u => rows.push(unitRow(u)));
        if (!rows.length) rows.push({ serial: q, line: 'ไม่พบห้องหรือบ้านเลขที่นี้ในทะเบียน', color: '#5B6B85', statusText: 'ไม่พบ' });
        rows.forEach(r => { const u = units.find(x => 'ห้อง ' + x.room_no === r.serial); if (u) tags.filter(t => t.room_no === u.room_no && held(t)).forEach(t => rows.push(tagRow(t))); });
      } else {
        const k = q.replace(/\s/g, '');
        tags.filter(t => [t.plate, t.serial, !guard && t.resident_name].some(x => x && String(x).toLowerCase().replace(/\s/g, '').includes(k))).slice(0, 8).forEach(t => rows.push(tagRow(t)));
        if (!rows.length) rows.push({ serial: '—', line: 'ไม่พบในทะเบียน', color: '#5B6B85', statusText: 'ไม่พบ' });
      }
      out.results = rows.slice(0, 12);
      return out;
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, role = S.role, rec = v.rec || {};
      const isOR = (rec.serial || '').startsWith('OR');
      // Record screen: say whose phone it is, show a motorbike for orange tags, and keep the
      // second-vehicle flag to the rent actually recorded.
      const rows = (v.rows || []).map(r => r.label === 'โทรศัพท์' && rec.phone_of ? { ...r, label: 'โทรศัพท์ (' + rec.phone_of + ')' }
        : r.label === 'รถ' && isOR ? { ...r, icon: 'bike' } : r);
      // Guards see the unit and whether the tag is valid, never names or phone numbers (committee, 6 Dec 2026).
      // The office and committee see every phone on file, and are told plainly when there is none.
      if (role === 'guard') {
        for (let i = rows.length - 1; i >= 0; i--) if (/^โทรศัพท์|^ชื่อ/.test(rows[i].label)) rows.splice(i, 1);
        if (rec.address_no && !rows.some(r => r.label === 'บ้านเลขที่')) { const room = rows.findIndex(r => r.label === 'เลขห้อง'); rows.splice(room >= 0 ? room + 1 : rows.length, 0, { label: 'บ้านเลขที่', icon: 'building-2', value: rec.address_no, font: "'JetBrains Mono',monospace", tel: false }); }
      } else if (v.isRecord && rec.serial) {
        const phoneLabel = 'โทรศัพท์' + (rec.phone_of ? ' (' + rec.phone_of + ')' : '');
        const at = rows.findIndex(r => r.label === phoneLabel);
        const room = rows.findIndex(r => r.label === 'เลขห้อง');
        if (at < 0) rows.splice(room >= 0 ? room + 1 : rows.length, 0, { label: phoneLabel, icon: 'phone', value: 'ไม่มีเบอร์ในทะเบียน', font: 'inherit', tel: false });
      }
      const search = this.unitSearch(S.query);
      // Every scan of this ป้าย, newest first, on a tap (P, 19 Dec 2026: "add option to view history of all scans").
      const histOpen = !!(v.isRecord && rec.serial && S.histFor === rec.serial);
      const scanHist = v.isRecord && rec.serial ? {
        label: histOpen ? 'ซ่อนประวัติการสแกน' : 'ดูประวัติการสแกนป้ายนี้',
        toggle: () => histOpen ? this.setState({ histFor: null }) : this.loadScanHistory(rec.serial),
        open: histOpen, loading: histOpen && !S.hist, msg: histOpen ? S.histMsg || false : false,
        none: histOpen && Array.isArray(S.hist) && !S.hist.length,
        rows: histOpen && Array.isArray(S.hist) ? S.hist.map(x => ({ id: x.scan_id, text: scanLine(x, false, role !== 'guard').replace(/^สแกนล่าสุด /, ''),
          color: x.result === 'ผ่าน' && x.plate_result !== 'ไม่ตรง' ? '#1B7F3B' : '#B3261E', extra: +x.offenses ? 'แจ้งความผิด ' + x.offenses + ' เรื่อง' + (x.violation_types ? ': ' + x.violation_types : '') : '' })) : [],
      } : false;
      let feeFlag = v.feeFlag;
      if (feeFlag && !rec.second_vehicle_fee_paid_through) feeFlag = false;
      if (feeFlag) feeFlag = { ...feeFlag, text: feeFlag.text.replace('รถคันที่ 2', isOR ? 'ป้ายส้ม' : 'รถคันที่ 2').replace('ค่าธรรมเนียม', 'ค่าเช่าจอด') };
      // Violation form: photos, at least 1 (2 preferred).
      const isVioNew = !!v.isEdit && S.editKind === 'vio';
      const photos = S.vioPhotos || [];
      const needMore = isVioNew && photos.length < MIN_PHOTOS;
      return {
        ...v, rows, feeFlag, ...search, scanHist,
        canEditTag: false,
        canReport: role === 'office' || role === 'guard',
        deskNote: role === 'office' ? 'ออกป้ายหรือแก้ไขข้อมูลป้าย ทำได้ที่หน้าสำนักงานบนคอมพิวเตอร์ (office/)' : false,
        deskUrl: 'office/',
        isVioNew, vioPhotos: photos.map((src, i) => ({ src, remove: () => this.setState({ vioPhotos: (this.state.vioPhotos || []).filter((_, j) => j !== i) }) })),
        vioPhotoNote: (photos.length < MIN_PHOTOS ? 'ต้องมีรูปอย่างน้อย 1 รูป' : photos.length < GOOD_PHOTOS ? 'มีรูปแล้ว 1 รูป บันทึกได้เลย (แนะนำ 2 รูป ให้เห็นรถ ทะเบียน และจุดที่ทำผิด)' : 'มีรูปแล้ว ' + photos.length + ' รูป'),
        vioPhotoColor: needMore ? '#B3261E' : photos.length < GOOD_PHOTOS ? '#9A5B00' : '#1B7F3B',
        canAddVioPhoto: photos.length < MAX_PHOTOS,
        onVioPhoto: async e => {
          const files = Array.from((e.target.files) || []); e.target.value = '';
          for (const f of files) {
            if ((this.state.vioPhotos || []).length >= MAX_PHOTOS) break;
            try { const d = await shrink(f); this.setState({ vioPhotos: [...(this.state.vioPhotos || []), d], saveMsg: null }); }
            catch (err) { this.setState({ saveMsg: { bg: '#FDECEA', fg: '#B3261E', text: 'อ่านรูปไม่ได้' } }); }
          }
        },
        saveDisabled: v.saveDisabled || needMore,
        saveOpacity: (v.saveDisabled || needMore) ? 0.5 : 1,
      };
    }
  };
}
