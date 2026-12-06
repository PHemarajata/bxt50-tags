// ─────────────────────────────────────────────────────────────────────────────
// Registry rules in the phone app (5 Dec 2026). Added on top of app/logic.js as a subclass, like the
// other features, so logic.js stays as it came from Claude Design (apart from the word ป้าย).
//
//   go()         accepts orange tag codes (OR + 3 digits) as well as CO, MO, CR and MR
//   status()     a unit in arrears shows ระงับสิทธิ์จอด on every tag it holds. Guards never see why.
//                A tag issued but not yet collected (รอรับ) does not allow parking yet.
//   renderVals() no tag registration or editing on a phone: the office does that on the desktop page
//                (office/). Guards and the office report violations here, with at least 2 photos.
//                The committee only views.
//   post()       sends the violation photos with addViolation.
// ─────────────────────────────────────────────────────────────────────────────
import { LISTS } from './logic.js';

const MIN_PHOTOS = 2, MAX_PHOTOS = 6;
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
        const why = this.state.role !== 'guard' && r.common_fee_status ? 'ห้องนี้' + r.common_fee_status + ' ' : '';
        return { text: 'ระงับสิทธิ์จอด', color: '#B3261E', bg: '#FDECEA', sub: why + 'ป้ายนี้ยังไม่มีสิทธิ์จอดในโครงการ กรุณาแจ้งสำนักงานนิติฯ', ok: false };
      }
      if (s === 'รอรับ') return { text: 'รอรับป้าย', color: '#9A5B00', bg: '#FFF3DC', sub: 'ออกป้ายแล้วแต่ยังไม่ได้มารับ จึงยังไม่มีสิทธิ์จอด', ok: false };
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
        if (photos.length < MIN_PHOTOS) return { ok: false, error: 'ต้องมีรูปถ่ายอย่างน้อย ' + MIN_PHOTOS + ' รูปต่อเหตุการณ์' };
        body = { ...body, photos_b64: photos };
      }
      return super.post(body);
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state, role = S.role, rec = v.rec || {};
      const isOR = (rec.serial || '').startsWith('OR');
      // Record screen: say whose phone it is, show a motorbike for orange tags, and keep the
      // second-vehicle flag to the rent actually recorded.
      const rows = (v.rows || []).map(r => r.label === 'โทรศัพท์' && rec.phone_of ? { ...r, label: 'โทรศัพท์ (' + rec.phone_of + ')' }
        : r.label === 'รถ' && isOR ? { ...r, icon: 'bike' } : r);
      // Every role sees the phone numbers on file, and is told plainly when there is none (P, 6 Dec 2026).
      if (v.isRecord && rec.serial) {
        const phoneLabel = 'โทรศัพท์' + (rec.phone_of ? ' (' + rec.phone_of + ')' : '');
        const mono = "'JetBrains Mono',monospace";
        const at = rows.findIndex(r => r.label === phoneLabel);
        const room = rows.findIndex(r => r.label === 'เลขห้อง');
        let pos = at >= 0 ? at : room >= 0 ? room + 1 : rows.length;
        if (at < 0) rows.splice(pos, 0, { label: phoneLabel, icon: 'phone', value: 'ไม่มีเบอร์ในทะเบียน · แจ้งสำนักงานนิติฯ', font: 'inherit', tel: false });
        if (rec.phone_2 && !rows.some(r => r.label === 'โทรศัพท์สำรอง')) rows.splice(pos + 1, 0, { label: 'โทรศัพท์สำรอง', icon: 'phone', value: rec.phone_2, font: mono, tel: 'tel:' + rec.phone_2.replace(/[^\d+]/g, '') });
      }
      let feeFlag = v.feeFlag;
      if (feeFlag && !rec.second_vehicle_fee_paid_through) feeFlag = false;
      if (feeFlag) feeFlag = { ...feeFlag, text: feeFlag.text.replace('รถคันที่ 2', isOR ? 'ป้ายส้ม' : 'รถคันที่ 2').replace('ค่าธรรมเนียม', 'ค่าเช่าจอด') };
      // Violation form: photos, at least 2.
      const isVioNew = !!v.isEdit && S.editKind === 'vio';
      const photos = S.vioPhotos || [];
      const needMore = isVioNew && photos.length < MIN_PHOTOS;
      return {
        ...v, rows, feeFlag,
        canEditTag: false,
        canReport: role === 'office' || role === 'guard',
        deskNote: role === 'office' ? 'ออกป้ายหรือแก้ไขข้อมูลป้าย ทำได้ที่หน้าสำนักงานบนคอมพิวเตอร์ (office/)' : false,
        deskUrl: 'office/',
        isVioNew, vioPhotos: photos.map((src, i) => ({ src, remove: () => this.setState({ vioPhotos: (this.state.vioPhotos || []).filter((_, j) => j !== i) }) })),
        vioPhotoNote: 'ถ่ายรูปเหตุการณ์อย่างน้อย ' + MIN_PHOTOS + ' รูป ให้เห็นรถ ทะเบียน และจุดที่ทำผิด · มีแล้ว ' + photos.length + ' รูป',
        vioPhotoColor: needMore ? '#B3261E' : '#1B7F3B',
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
