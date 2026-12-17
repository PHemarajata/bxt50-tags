// ─────────────────────────────────────────────────────────────────────────────
// Photo library on the phone (P, 17 Dec 2026: "phone apps can save photos which are held in the database and the
// office can view them and add to any record", "photos can be contributed from any scanner user, not just guards").
// Live build 38, needs script v9 (register/apps-script.gs, block "Photo library"). Tried first as test build 55.
//
//   Who      anyone signed in: guard, office and committee. Sending only adds photos, so no PIN is asked.
//   How      the scan screen has คลังรูป ส่งรูปให้สำนักงาน. One button per kind opens the camera (รถทั้งคัน,
//            ทะเบียนรถ, ป้ายแบบเก่า, ป้ายแบบใหม่, อื่น ๆ). Photos from the phone's gallery can be added too, and the
//            kind of each photo can be changed before sending. Up to 6 photos go in one set.
//   Labels   for the whole set, if known: the plate (read from a ทะเบียนรถ photo when the box is empty, and can be
//            fixed by hand), the room and the ป้าย number seen. All optional, set values only, no free text.
//   Sent     each photo is shrunk to about 1280 px, with a small copy of about 240 px for the office's list. The
//            office page (คลังรูป page, same build) shows the library and puts photos into ป้าย fields.
//   Unsaved  photos taken and not sent ask before leaving, like a half-filled form.
// The scan screen button is the only change to app/view.js (plus this screen's name in the page list).
// ─────────────────────────────────────────────────────────────────────────────
import { html } from './view.js';
import { Icon } from './icons.js';
import { normPlate, prettyPlate } from './plate-core.js';
import { readPlateFromFile } from './plate.js';

export const LIB_KINDS = ['รถทั้งคัน', 'ทะเบียนรถ', 'ป้ายแบบเก่า', 'ป้ายแบบใหม่', 'อื่น ๆ'];
const KIND_HINT = { 'รถทั้งคัน': 'ให้เห็นรถทั้งคันและกระจกหน้า', 'ทะเบียนรถ': 'ให้ป้ายทะเบียนเต็มรูปและอ่านได้', 'ป้ายแบบเก่า': 'ป้ายที่ติดรถอยู่ เช่น ป้ายส้มรุ่นเก่า', 'ป้ายแบบใหม่': 'ป้ายรุ่นใหม่ที่มี QR', 'อื่น ๆ': '' };
const LIB_MAX = 6;

async function shrinkTo(file, max, q) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
const I = (name, size, color) => html`<${Icon} name=${name} size=${size} stroke=${2} color=${color || 'currentColor'} />`;
const S_FIELD = "width:100%;min-width:0;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:46px";
const S_BACK = "align-self:flex-start;background:transparent;border:0;padding:4px 0;color:#0C2340;font-weight:700;font-size:14px;cursor:pointer;min-height:32px";

export function withPhotoLib(Base) {
  return class extends Base {
    openPhotoLib() {
      if (this.stopCam) this.stopCam();
      if (this.stopPlateCam) this.stopPlateCam();
      this.setState(st => ({ screen: 'photolib', serial: null, pl: st.pl && st.pl.items.length ? st.pl : { items: [], plate: '', room: '', seen: '' }, plMsg: null }));
    }
    navName(p) { return p && p.screen === 'photolib' ? 'คลังรูป' : super.navName(p); }
    formDirty() {
      const S = this.state;
      if (S.role && S.screen === 'photolib' && S.pl && S.pl.items.length && !S.plSending) return true;
      return super.formDirty();
    }
    plSet(fn) { this.setState(st => ({ pl: fn(st.pl || { items: [], plate: '', room: '', seen: '' }) })); }
    async plAdd(e, kind) {
      const files = [...((e.target && e.target.files) || [])]; e.target.value = '';
      if (!files.length) return;
      const room = LIB_MAX - ((this.state.pl || { items: [] }).items.length);
      if (room <= 0) { this.setState({ plMsg: { bad: true, text: 'ส่งได้ครั้งละไม่เกิน ' + LIB_MAX + ' รูป ส่งชุดนี้ก่อน แล้วถ่ายชุดต่อไป' } }); return; }
      this.setState({ plBusy: 'กำลังเตรียมรูป…', plMsg: null });
      const added = [];
      for (const f of files.slice(0, room)) {
        try { added.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), kind: kind || 'อื่น ๆ', photo: await shrinkTo(f, 1280, 0.72), thumb: await shrinkTo(f, 240, 0.7), file: f }); }
        catch (err) { /* a file that is not a picture is skipped */ }
      }
      this.plSet(pl => ({ ...pl, items: [...pl.items, ...added] }));
      this.setState({ plBusy: false, plMsg: added.length < files.length ? { bad: true, text: files.length > room ? 'เพิ่มได้อีก ' + room + ' รูปในชุดนี้' : 'อ่านรูปบางรูปไม่ได้' } : null });
      // A plate photo fills the plate box when it is still empty.
      const plateShot = added.find(x => x.kind === 'ทะเบียนรถ');
      if (plateShot && !(this.state.pl.plate || '').trim()) this.plRead(plateShot.file);
    }
    async plRead(file) {
      this.setState({ plReading: true });
      try {
        const r = await readPlateFromFile(file, 'auto', this.letters);
        if (r && r.norm && !(this.state.pl.plate || '').trim()) this.plSet(pl => ({ ...pl, plate: prettyPlate(normPlate(r.plate)) || r.plate, plateRead: true }));
      } catch (e) { /* the box stays empty, the person can type the plate */ }
      this.setState({ plReading: false });
    }
    async plSend() {
      const pl = this.state.pl; if (!pl || !pl.items.length || this.state.plSending) return;
      this.setState({ plSending: true, plMsg: null });
      try {
        const j = await this.post({ action: 'addLibPhotos', photos: pl.items.map(x => ({ b64: x.photo.split(',')[1], thumb_b64: x.thumb.split(',')[1], kind: x.kind })),
          plate: pl.plate, room_no: pl.room, serial_seen: pl.seen });
        if (!j || !j.ok) throw new Error(j && j.error === 'unknown action' ? 'สคริปต์ฐานข้อมูลยังไม่รองรับคลังรูป (ต้องเป็นเวอร์ชัน 9 ขึ้นไป)' : (j && j.error) || 'ส่งไม่สำเร็จ');
        const ids = j.photo_ids || [];
        this.setState({ plSending: false, pl: { items: [], plate: '', room: '', seen: '' },
          plMsg: { text: 'ส่งเข้าคลังรูปแล้ว ' + ids.length + ' รูป (' + (ids.length > 1 ? ids[0] + ' ถึง ' + ids[ids.length - 1] : ids[0]) + ') สำนักงานนิติฯ เห็นในเมนูคลังรูป' } });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) {
        this.setState({ plSending: false, plMsg: { bad: true, text: (/fetch|network|load failed/i.test(e.message) ? 'ส่งไม่ได้ ไม่มีสัญญาณ รูปยังอยู่ในหน้านี้ ลองส่งอีกครั้งเมื่อมีสัญญาณ' : e.message === 'no endpoint' ? 'โหมดสาธิตส่งรูปเข้าคลังไม่ได้' : e.message) } });
      }
    }

    renderVals() {
      const v = super.renderVals();
      const S = this.state;
      const out = { ...v, openPhotoLib: v.isScan && S.role ? () => this.openPhotoLib() : false };
      out.isPhotoLib = !!S.role && S.screen === 'photolib';
      if (out.isPhotoLib) out.photoLibScreen = this.plView();
      return out;
    }

    plView() {
      const S = this.state, pl = S.pl || { items: [], plate: '', room: '', seen: '' }, n = pl.items.length, full = n >= LIB_MAX;
      const back = () => { if (this.okToLeave()) { if (n) this.setState({ pl: null }); this.setState({ screen: 'scan', serial: null }); } };
      const set = k => e => { const val = e.target.value; this.plSet(p => ({ ...p, [k]: k === 'room' ? val.replace(/\D/g, '').slice(0, 6) : k === 'seen' ? val.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : val, ...(k === 'plate' ? { plateRead: false } : {}) })); };
      const kindBtn = k => html`<label data-lib-kind=${k} style="display:flex;flex-direction:column;justify-content:center;gap:2px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid ${k === 'ทะเบียนรถ' ? '#E8762B' : k === 'ป้ายแบบเก่า' ? '#C2410C' : '#0C2340'};border-radius:4px;padding:9px 10px;cursor:${full ? 'default' : 'pointer'};min-height:52px;opacity:${full ? .5 : 1}">
        <span style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:14px">${I('camera', 16)}${k}</span>
        ${KIND_HINT[k] ? html`<span style="font-size:11px;color:#5B6B85">${KIND_HINT[k]}</span>` : null}
        <input type="file" accept="image/*" capture="environment" disabled=${full} onChange=${e => this.plAdd(e, k)} style="display:none" /></label>`;
      return html`
<div data-photolib style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${back} style=${S_BACK}>← กลับ</button>
  <div>
    <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">PHOTO LIBRARY</div>
    <div style="font-weight:800;font-size:20px;color:#0C2340">คลังรูป ส่งรูปให้สำนักงาน</div>
    <div style="font-size:13px;color:#5B6B85;margin-top:4px">ถ่ายรูปรถ ทะเบียน หรือป้ายที่เห็น แล้วส่งเข้าคลังรูป สำนักงานนิติฯ เลือกรูปไปใส่ในทะเบียนป้ายได้ ส่งได้ครั้งละ ${LIB_MAX} รูป</div>
  </div>
  ${S.plMsg ? html`<div data-lib-msg style="background:${S.plMsg.bad ? '#FDECEA' : '#E4F4E8'};border-left:5px solid ${S.plMsg.bad ? '#B3261E' : '#1B7F3B'};border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:${S.plMsg.bad ? '#B3261E' : '#145A2B'}">${S.plMsg.bad ? '' : '✓ '}${S.plMsg.text}</div>` : null}
  <div style="font-weight:800;font-size:14px;color:#0C2340">1. ถ่ายรูป เลือกปุ่มตามสิ่งที่ถ่าย</div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">${LIB_KINDS.map(kindBtn)}
    <label style="display:flex;align-items:center;justify-content:center;gap:6px;background:#F7F8FB;color:#0C2340;border:1px dashed rgba(12,35,64,.4);border-radius:4px;padding:9px 10px;cursor:${full ? 'default' : 'pointer'};min-height:52px;font-weight:700;font-size:13px;text-align:center;opacity:${full ? .5 : 1}">
      ${I('camera', 16)}เลือกจากรูปในเครื่อง
      <input type="file" accept="image/*" multiple disabled=${full} onChange=${e => this.plAdd(e, 'อื่น ๆ')} style="display:none" /></label>
  </div>
  ${S.plBusy ? html`<div style="font-size:13px;color:#5B6B85">${S.plBusy}</div>` : null}
  ${n ? html`<div style="display:flex;flex-direction:column;gap:8px">
    ${pl.items.map((x, i) => html`<div key=${x.id} data-lib-item style="display:flex;gap:10px;align-items:center;background:#fff;border:1px solid rgba(12,35,64,.15);border-radius:6px;padding:6px">
      <img src=${x.thumb} alt=${'รูปที่ ' + (i + 1)} style="width:84px;height:64px;object-fit:cover;border-radius:4px;flex-shrink:0;background:#EEF1F6" />
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px">
        <div style="font-size:12px;color:#5B6B85">รูปที่ ${i + 1} เป็นรูปของ</div>
        <select value=${x.kind} onChange=${e => { const k = e.target.value; this.plSet(p => ({ ...p, items: p.items.map(y => y.id === x.id ? { ...y, kind: k } : y) })); if (k === 'ทะเบียนรถ' && !(pl.plate || '').trim()) this.plRead(x.file); }} style=${S_FIELD + ';min-height:40px;padding:6px 8px'}>
          ${LIB_KINDS.map(k => html`<option value=${k}>${k}</option>`)}</select>
      </div>
      <button aria-label=${'เอารูปที่ ' + (i + 1) + ' ออก'} onClick=${() => this.plSet(p => ({ ...p, items: p.items.filter(y => y.id !== x.id) }))} style="background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:99px;width:40px;height:40px;font-weight:800;font-size:16px;cursor:pointer;flex-shrink:0">×</button>
    </div>`)}</div>` : html`<div style="font-size:13px;color:#5B6B85;text-align:center;padding:8px;border:1px dashed rgba(12,35,64,.2);border-radius:6px">ยังไม่มีรูปในชุดนี้</div>`}
  <div style="font-weight:800;font-size:14px;color:#0C2340">2. ถ้ารู้ ใส่ข้อมูลของรถคันนี้ (ไม่ใส่ก็ได้)</div>
  <label style="display:flex;flex-direction:column;gap:4px;font-size:13px;color:#5B6B85">ทะเบียนรถที่เห็น ${S.plReading ? '· กำลังอ่านจากรูป…' : pl.plateRead ? '· อ่านจากรูป ตรวจให้ถูกก่อนส่ง' : ''}
    <input data-lib-plate value=${pl.plate} onChange=${set('plate')} placeholder="เช่น 1กข 1234" style=${S_FIELD + ";font-family:'JetBrains Mono',monospace"} /></label>
  <div style="display:flex;gap:8px">
    <label style="flex:1;display:flex;flex-direction:column;gap:4px;font-size:13px;color:#5B6B85">เลขห้อง
      <input data-lib-room inputmode="numeric" value=${pl.room} onChange=${set('room')} placeholder="เช่น 303" style=${S_FIELD} /></label>
    <label style="flex:1;display:flex;flex-direction:column;gap:4px;font-size:13px;color:#5B6B85">เลขป้ายที่เห็น
      <input data-lib-seen value=${pl.seen} onChange=${set('seen')} placeholder="เช่น OR003" style=${S_FIELD + ";font-family:'JetBrains Mono',monospace;text-transform:uppercase"} /></label>
  </div>
  <button data-lib-send onClick=${() => this.plSend()} disabled=${!n || S.plSending} class="hov-accent" style="display:flex;align-items:center;justify-content:center;gap:8px;background:#E8762B;color:#fff;border:0;border-radius:4px;padding:14px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px;opacity:${!n || S.plSending ? .5 : 1}">
    ${I('file-check', 18, '#fff')}${S.plSending ? 'กำลังส่ง…' : n ? 'ส่ง ' + n + ' รูปเข้าคลังรูป' : 'ถ่ายรูปก่อนส่ง'}</button>
</div>`;
    }
  };
}
