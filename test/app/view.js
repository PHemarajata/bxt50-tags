// ─────────────────────────────────────────────────────────────────────────────
// Screens of the tag scanner app. This is the markup of "Tag Scanner App.dc.html"
// rewritten as htm (HTML-like templates for React, no build step). Same structure,
// same styles, same Thai copy. `v` is whatever AppLogic.renderVals() returns.
//
// Template rules if you edit this file:
//   ${v.x}                         insert a value (was {{ x }})
//   ${when(v.x, () => html`…`)}    show only if truthy (was <sc-if>)
//   ${each(v.list, t => html`…`)}  repeat (was <sc-for>)
//   style="…"                      plain CSS text; ${…} can sit inside it
//   class="hov-accent"             orange button hover (was style-hover)
// The committee pets come from app/cast.js; see <${Pet}> below.
// ─────────────────────────────────────────────────────────────────────────────
import { Icon } from './icons.js';
import { castForPage } from './cast.js';

// React needs style objects; templates are easier to read with CSS text. Convert once, cache.
const styleCache = new Map();
function toStyle(css) {
  let o = styleCache.get(css);
  if (o) return o;
  o = {};
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim(), val = decl.slice(i + 1).trim();
    if (!prop) continue;
    o[prop.startsWith('--') ? prop : prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = val;
  }
  styleCache.set(css, o);
  return o;
}
function h(type, props, ...children) {
  if (props) {
    if (typeof props.style === 'string') props = { ...props, style: toStyle(props.style) };
    if (props.class) { props = { ...props, className: props.class }; delete props.class; }
  }
  return React.createElement(type, props, ...children);
}
export const html = htm.bind(h);
const when = (c, f) => (c ? f() : null);
const each = (list, f) => (list || []).map((x, i) => React.createElement(React.Fragment, { key: i }, f(x, i)));

const I = (name, size, opt = {}) => html`<${Icon} name=${name} size=${size} stroke=${opt.stroke ?? 1.75} color=${opt.color ?? 'currentColor'} />`;

// A committee pet. Height is fixed and width follows, so the whole cut (white keyline included)
// always sits inside its container. Decorative: the name is in alt for screen readers.
// `css` is extra CSS text (named css, not style, so it is not converted to an object on the way in).
function Pet({ p, height, css = '' }) {
  if (!p) return null;
  return html`<img src=${p.src} alt=${p.th} title=${p.th} draggable="false"
    style="height:${height}px;width:auto;max-width:45%;object-fit:contain;flex-shrink:0;user-select:none;pointer-events:none;${css}" />`;
}

// Shared input styles from the original markup (kept verbatim so the look does not drift).
const S_FIELD = "width:100%;min-width:0;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:46px";
const S_BACK = "align-self:flex-start;background:transparent;border:0;padding:4px 0;color:#0C2340;font-weight:700;font-size:14px;cursor:pointer;min-height:32px";
const S_ERR = "color:#B3261E;font-size:13px;font-weight:700";

// Office only. Fix the plate check and the violations of one scan.
const S_CHIP = (x, c) => `background:${x.bg};color:${x.fg};border:1px solid ${c};border-radius:99px;padding:6px 12px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px`;
const S_EDFIELD = "font-size:15px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:44px;width:100%;box-sizing:border-box;font-family:inherit";
function EditBox({ e }) {
  if (!e.open) return html`<button onClick=${e.start} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">แก้ไขข้อมูล (ผลตรวจทะเบียน การกระทำผิด)</button>`;
  return html`<div style="background:#fff;border:1px solid #0C2340;border-top:4px solid #E8762B;border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:10px">
    <div style="font-size:16px;font-weight:800;color:#0C2340">แก้ไขข้อมูล</div>
    ${e.check ? html`<div style="display:flex;flex-direction:column;gap:6px">
      <div style="font-size:14px;font-weight:800;color:#0C2340">ตรวจทะเบียนรถ · ${e.check.id}</div>
      <div style="display:flex;gap:6px">${e.check.results.map(x => html`<button onClick=${x.pick} style=${S_CHIP(x, x.bg === '#fff' ? x.fg : x.bg)}>${x.label}</button>`)}</div>
      ${e.check.bad ? html`<input value=${e.check.seen} onInput=${e.check.setSeen} placeholder="ทะเบียนที่พบ เช่น 4ขก 1859" style=${S_EDFIELD} />` : ''}
    </div>` : ''}
    ${e.vios.map(v => html`<div style="display:flex;flex-direction:column;gap:6px;border-top:1px solid rgba(12,35,64,.12);padding-top:10px">
      <div style="font-size:14px;font-weight:800;color:#0C2340">การกระทำผิด · ${v.id}</div>
      <select value=${v.type} onChange=${v.setType} style=${S_EDFIELD}>${v.types.map(t => html`<option value=${t}>${t}</option>`)}</select>
      <textarea value=${v.notes} onInput=${v.setNotes} rows="3" placeholder="รายละเอียด" style=${S_EDFIELD}></textarea>
      <div style="display:flex;gap:6px">${v.states.map(x => html`<button onClick=${x.pick} style=${S_CHIP(x, x.bg === '#fff' ? x.fg : x.bg)}>${x.label}</button>`)}</div>
      ${v.needNote ? html`<input value=${v.closeNote} onInput=${v.setCloseNote} placeholder="บันทึกการปิดเรื่อง เช่น แจ้งเจ้าของแล้ว ย้ายรถแล้ว" style=${S_EDFIELD} />` : ''}
    </div>`)}
    ${!e.check && !e.vios.length ? html`<div style="font-size:13px;color:#5B6B85">การสแกนนี้ไม่มีผลตรวจทะเบียนหรือการกระทำผิดให้แก้ไข</div>` : ''}
    <div style="font-size:12px;color:#5B6B85">ระบบเก็บค่าเดิม ผู้แก้ไข และเวลาไว้ในชีต</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button onClick=${e.cancel} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">ยกเลิก</button>
      <button onClick=${e.save} disabled=${e.busy} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">${e.busy ? 'กำลังบันทึก…' : 'บันทึกการแก้ไข'}</button>
    </div>
    ${e.msg ? html`<div style=${S_ERR}>${e.msg}</div>` : ''}
  </div>`;
}

// Office only. Pick a reason, then confirm. The rows stay in the sheet, marked removed.
function RemoveBox({ r }) {
  if (!r.open) return html`<button onClick=${r.start} style="align-self:flex-start;background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:4px;padding:6px 12px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${r.label}</button>`;
  return html`<div style="background:#FDECEA;border:1px solid #B3261E;border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:8px">
    <div style="font-size:14px;font-weight:800;color:#B3261E">ลบรายการ</div>
    <div style="font-size:13px;color:#13233B">${r.what} ระบบยังเก็บประวัติไว้ในชีต</div>
    <div style="font-size:13px;font-weight:700;color:#13233B">เหตุผล</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px">
      ${r.reasons.map(x => html`<button onClick=${x.pick} style="background:${x.bg};color:${x.fg};border:1px solid #B3261E;border-radius:99px;padding:6px 12px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${x.label}</button>`)}
    </div>
    <label style="font-size:13px;font-weight:700;color:#13233B;display:flex;flex-direction:column;gap:4px">ใส่ PIN ของคุณเพื่อยืนยัน
      <input type="password" inputmode="numeric" autocomplete="off" maxlength="4" data-confirm-pin value=${r.pin} onInput=${e => r.setPin(e.target.value)}
        style="max-width:140px;font-size:20px;letter-spacing:6px;padding:8px 10px;border:1px solid #B3261E;border-radius:4px" /></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button onClick=${r.cancel} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">ยกเลิก</button>
      <button onClick=${r.go} disabled=${!r.ready} style="background:${r.ready ? '#B3261E' : '#E8A9A4'};color:#fff;border:0;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:${r.ready ? 'pointer' : 'default'};min-height:44px">${r.busy ? 'กำลังลบ…' : 'ยืนยันลบ'}</button>
    </div>
    ${r.msg ? html`<div style=${S_ERR}>${r.msg}</div>` : ''}
  </div>`;
}


// The mark in the big verdict block (app/verdict.js): drawn, not an emoji, so it looks the same on every phone.
const VerdictMark = m => html`
  <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true" style="flex-shrink:0">
    <circle cx="44" cy="44" r="40" fill="#fff" fillOpacity=".22" stroke="#fff" strokeWidth="5" />
    ${m === 'ok' ? html`<path d="M25 45 L39 59 L64 31" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />`
      : m === 'no' ? html`<path d="M29 29 L59 59 M59 29 L29 59" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" />`
      : m === 'down' ? html`<path d="M44 22 V60 M28 46 L44 62 L60 46" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />`
      : html`<path d="M27 44 H61" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" />`}
  </svg>`;

export function view(v) {
  const page = ['isLogin','isScan','isRecord','isHistory','isUsers','isEdit','isChecks','isScans','isReport','isTeach','isLookup','isPhotoLib'].find(k => v[k]) + ':' + (v.rec?.serial || '');
  const cast = castForPage(page);
  return html`
<div style="max-width:430px;margin:0 auto;min-height:100vh;background:#EEF1F6;display:flex;flex-direction:column;position:relative;box-shadow:0 0 0 1px rgba(12,35,64,.12)">
${when(v.lightBar, () => html`
  <div style="position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom));z-index:9000;display:flex;align-items:center;gap:10px;background:#E8762B;color:#fff;border-radius:99px;padding:8px 8px 8px 16px;font-weight:800;font-size:14px;box-shadow:0 6px 20px rgba(12,35,64,.3);white-space:nowrap">
    ${I('zap', 18, { color: '#fff', stroke: 2 })}${v.lightBar.text}
    <button onClick=${v.lightBar.off} style="background:#fff;color:#0C2340;border:0;border-radius:99px;padding:6px 14px;font-weight:800;font-size:14px;cursor:pointer;min-height:36px">ปิดไฟ</button>
  </div>`)}
${when(v.lightScreen, () => html`
  <div style="position:fixed;inset:0;z-index:9500;background:#fff;display:flex;flex-direction:column;justify-content:flex-end;padding:20px 20px calc(20px + env(safe-area-inset-bottom));gap:10px">
    <div style="font-size:13px;color:#5B6B85;text-align:center">${v.lightScreen.note}</div>
    <div style="display:flex;gap:8px">
      <input value=${v.lightScreen.manual} onChange=${v.lightScreen.setManual} onKeyDown=${v.lightScreen.keyDown} placeholder="พิมพ์เลขป้าย เช่น CO001" style="flex:1;min-width:0;font-family:'JetBrains Mono',monospace;font-size:18px;padding:10px 12px;border:2px solid #0C2340;border-radius:4px;background:#fff;color:#0C2340;min-height:52px;text-transform:uppercase" />
      <button onClick=${v.lightScreen.lookup} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:0 18px;font-weight:800;cursor:pointer;min-height:52px">ค้นหา</button>
    </div>
    ${when(v.lookupError, () => html`<div style="color:#B3261E;font-size:14px;font-weight:700">${v.lookupError}</div>`)}
    <button onClick=${v.lightScreen.off} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">ปิดไฟหน้าจอ</button>
  </div>`)}

<div style="background:#0C2340;color:#fff;padding:14px 18px 12px;display:flex;align-items:center;gap:12px">
  <img src="assets/brixton-logo.png" alt="Brixton" style="height:34px;width:auto;flex-shrink:0;filter:brightness(0) invert(1)" />
  <div style="flex:1;min-width:0;margin-left:10px">
    <div style="font-weight:800;font-size:16px;line-height:1.2">ทะเบียนป้ายจอดรถ</div>
    <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.06em;color:#E8762B;margin-top:2px">${v.clock}</div>
  </div>
  ${when(v.role, () => html`
    <button onClick=${v.logout} style="display:flex;align-items:center;gap:6px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:99px;padding:6px 10px 6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px">
      ${v.userLabel}
      ${I('door-open', 16, { stroke: 2 })}
    </button>`)}
</div>
<div style="height:3px;background:linear-gradient(90deg,#E8762B 0 115px,#16304F 115px)"></div>
${when(v.navBar, () => html`
  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 12px;background:#fff;border-bottom:1px solid rgba(12,35,64,.12)">
    <button onClick=${v.navBar.back} disabled=${!v.navBar.canBack} style="flex:1;min-width:0;text-align:left;background:transparent;border:0;padding:6px 4px;color:${v.navBar.canBack ? '#0C2340' : '#B8C0CC'};font-weight:800;font-size:14px;cursor:${v.navBar.canBack ? 'pointer' : 'default'};min-height:40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${v.navBar.backLabel}</button>
    <button onClick=${v.navBar.fwd} disabled=${!v.navBar.canFwd} style="flex:1;min-width:0;text-align:right;background:transparent;border:0;padding:6px 4px;color:${v.navBar.canFwd ? '#0C2340' : '#B8C0CC'};font-weight:800;font-size:14px;cursor:${v.navBar.canFwd ? 'pointer' : 'default'};min-height:40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${v.navBar.fwdLabel}</button>
  </div>`)}
${when(v.outbox, () => html`
  <div data-outbox style="background:#FFF3DC;border-bottom:1px solid #F0D29A;padding:8px 12px;display:flex;flex-direction:column;gap:6px;color:#5A3600">
    <div style="display:flex;align-items:center;gap:8px">
      <div style="flex:1;min-width:0;font-weight:800;font-size:14px">${v.outbox.head}</div>
      ${when(v.outbox.canSend || v.outbox.sending, () => html`
        <button onClick=${v.outbox.send} disabled=${v.outbox.sending} style="background:#0C2340;color:#fff;border:0;border-radius:99px;padding:6px 14px;font-weight:800;font-size:13px;cursor:pointer;min-height:36px;white-space:nowrap">${v.outbox.sending ? 'กำลังส่ง…' : 'ส่งตอนนี้'}</button>`)}
    </div>
    ${when(v.outbox.list, () => html`<div style="font-size:12px;color:#7A5A20">${v.outbox.list}</div>`)}
    ${when(v.outbox.needPin, () => html`
      <div style="display:flex;flex-direction:column;gap:6px;background:#fff;border-radius:6px;padding:8px">
        <div style="font-size:13px;font-weight:700;color:#0C2340">${v.outbox.needPin.text}</div>
        <div style="display:flex;gap:8px">
          <input type="password" inputmode="numeric" autocomplete="off" aria-label="PIN" value=${v.outbox.needPin.pin} onChange=${v.outbox.needPin.setPin} placeholder="PIN 4 หลัก" style="flex:1;min-width:0;font-size:18px;padding:8px 10px;border:2px solid #0C2340;border-radius:4px;min-height:44px" />
          <button onClick=${v.outbox.needPin.go} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:0 16px;font-weight:800;cursor:pointer;min-height:44px">ส่ง</button>
        </div>
      </div>`)}
    ${v.outbox.failed.map(f => html`
      <div style="display:flex;align-items:center;gap:8px;background:#FDECEA;border-radius:6px;padding:6px 8px">
        <div style="flex:1;min-width:0;font-size:13px;font-weight:700;color:#B3261E">${f.text}</div>
        <button onClick=${f.drop} style="background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:99px;padding:4px 10px;font-weight:800;font-size:12px;cursor:pointer;min-height:32px;white-space:nowrap">${f.dropLabel}</button>
      </div>`)}
    ${(v.outbox.keep || []).map(k => html`
      <button data-out-keep onClick=${k.go} style="display:flex;align-items:center;gap:6px;align-self:flex-start;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:99px;padding:4px 12px;font-weight:800;font-size:12px;cursor:pointer;min-height:32px">${I('download', 14, { stroke: 2 })}${k.label}</button>`)}
    ${when(v.outbox.others, () => html`<div style="font-size:12px;color:#7A5A20">${v.outbox.others}</div>`)}
    ${when(v.outbox.msg, () => html`<div style="font-size:13px;font-weight:700">${v.outbox.msg}</div>`)}
  </div>`)}

${when(v.isLogin, () => html`
<div style="padding:24px 20px 32px;display:flex;flex-direction:column;gap:18px;flex:1">
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">SIGN IN</div>
      <div style="font-size:24px;font-weight:800;color:#0C2340;line-height:1.2;margin-top:4px">รหัส PIN <span style="color:#E8762B">ส่วนตัว</span></div>
      <div style="font-size:14px;color:#5B6B85;margin-top:6px;line-height:1.5">รหัสประจำตัวที่สำนักงานนิติฯ ออกให้ · การเข้าใช้ทุกครั้งถูกบันทึก</div>
    </div>
    <${Pet} p=${cast.login} height=${104} />
  </div>
  ${when(v.loginNotice, () => html`
    <div style="background:#FFF3DC;border:1px solid #F0D29A;border-left:5px solid #9A5B00;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#5A3600">${v.loginNotice}</div>`)}
  ${when(v.outboxNote, () => html`
    <div data-outbox-note style="background:#E9ECF2;border-left:5px solid #5B6B85;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#0C2340">${v.outboxNote}</div>`)}
  ${when(v.connError, () => html`
    <div role="alert" style="display:flex;flex-direction:column;gap:10px;background:#FDECEA;border:1px solid #F3B8B2;border-left:5px solid #B3261E;border-radius:4px;padding:12px 14px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#B3261E">NOT CONNECTED</div>
      <div style="font-size:14px;font-weight:700;color:#7A1C14;line-height:1.5">${v.connError}</div>
      <button onClick=${v.reping} style="align-self:flex-start;background:#B3261E;color:#fff;border:0;border-radius:4px;padding:8px 16px;font-weight:800;font-size:14px;cursor:pointer;min-height:40px">ตรวจสอบอีกครั้ง</button>
    </div>`)}
  ${when(v.redeemMode, () => html`
  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px">
    <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#E8762B">FIRST-TIME · INVITE</div>
    <div style="font-size:14px;color:#13233B;line-height:1.5">1 · สแกน QR คำเชิญจากผู้ที่ให้สิทธิ์ หรือพิมพ์รหัสเชิญ 6 ตัว<br />2 · ตั้ง PIN 4 หลักของท่านเอง (ห้ามซ้ำกับผู้อื่น และห้ามบอกผู้อื่น)</div>
    <div style="position:relative;background:#0C2340;border-radius:4px;aspect-ratio:1/1;overflow:hidden;display:${v.invCamDisplay}">
      ${v.inviteVideo}
      <div style="position:absolute;inset:18%;border:2px solid rgba(255,255,255,.7);border-radius:6px;pointer-events:none"></div>
      <button onClick=${v.stopInviteCam} style="position:absolute;right:8px;top:8px;background:rgba(12,35,64,.8);color:#fff;border:1px solid rgba(255,255,255,.4);border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px">ปิดกล้อง</button>
    </div>
    ${when(v.invCamOff, () => html`
      <button onClick=${v.scanInvite} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#0C2340;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">
        ${I('qr-code', 20, { color: '#fff', stroke: 2 })}สแกน QR คำเชิญ
      </button>`)}
    <input value=${v.inviteCode} onChange=${v.setInviteCode} placeholder="รหัสเชิญ 6 ตัว" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:22px;letter-spacing:.25em;text-align:center;padding:8px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:50px;text-transform:uppercase" />
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <input type="password" inputMode="numeric" maxLength=${4} value=${v.rPin} onChange=${v.setRPin} placeholder="PIN ใหม่" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:20px;letter-spacing:.3em;text-align:center;padding:8px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:50px" />
      <input type="password" inputMode="numeric" maxLength=${4} value=${v.rPin2} onChange=${v.setRPin2} placeholder="ยืนยัน PIN" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:20px;letter-spacing:.3em;text-align:center;padding:8px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:50px" />
    </div>
    ${when(v.pinError, () => html`<div style=${S_ERR}>${v.pinError}</div>`)}
    <button onClick=${v.redeem} disabled=${v.rBusy} class="hov-accent" style="background:#E8762B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:16px;cursor:pointer;min-height:48px">${v.rLabel}</button>
  </div>`)}
  ${when(v.loginMode, () => html`
  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-left:5px solid #0C2340;border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px">
    <input type="password" inputMode="numeric" maxLength=${4} value=${v.pin} onChange=${v.setPin} onKeyDown=${v.pinKey} placeholder="••••" autoFocus=${true} style="font-family:'JetBrains Mono',monospace;font-size:28px;letter-spacing:.4em;text-align:center;padding:10px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;width:100%;box-sizing:border-box;min-height:56px" />
    ${when(v.pinError, () => html`<div style=${S_ERR}>${v.pinError}</div>`)}
    <button onClick=${v.submitPin} disabled=${v.loggingIn} class="hov-accent" style="background:#E8762B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:16px;cursor:pointer;min-height:48px">${v.loginLabel}</button>
  </div>`)}
  <button onClick=${v.toggleRedeem} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:4px;padding:12px;font-weight:700;font-size:14px;cursor:pointer;min-height:48px">
    ${I(v.redeemToggleIcon, 18, { stroke: 2 })}${v.redeemToggleLabel}
  </button>
  <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:#5B6B85">
    <span style="width:8px;height:8px;border-radius:99px;background:${v.scriptColor};flex-shrink:0"></span><span style="flex:1">${v.scriptText}</span>
    <button onClick=${v.reping} style="background:transparent;border:1px solid rgba(12,35,64,.25);border-radius:99px;padding:4px 12px;font-size:12px;cursor:pointer;color:#0C2340;min-height:28px;white-space:nowrap">ตรวจสอบอีกครั้ง</button>
  </div>
  ${when(v.needsManualUser, () => html`
    <div style="background:#FFF3DC;border:1px solid #F0D29A;border-left:5px solid #9A5B00;border-radius:4px;padding:12px 14px;font-size:13px;color:#5A3600;line-height:1.6">
      <b>ยังไม่มีผู้ใช้ในแท็บ Users</b> — เพิ่มบัญชีสำนักงานนิติฯ คนแรกในชีต: user_id <span style="font-family:'JetBrains Mono',monospace">OF01</span> · ชื่อ · role <span style="font-family:'JetBrains Mono',monospace">office</span> · พิมพ์ PIN 4 หลักในช่อง set_pin · active ใช่ → เมนู <b>Tag Register → Hash pending PINs</b> แล้วกดโหลดใหม่<br />หรือวาง register/apps-script.gs ล่าสุด (v3) แล้ว deploy เวอร์ชันใหม่ เพื่อสร้างบัญชีแรกจากหน้านี้ได้เลย
    </div>`)}
  ${when(v.needsBootstrap, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:10px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#E8762B">FIRST-TIME SETUP</div>
      <div style="font-size:14px;color:#13233B;line-height:1.5">ฐานข้อมูลเชื่อมต่อแล้วแต่ยังไม่มีผู้ใช้ — สร้างบัญชีสำนักงานนิติฯ คนแรก (ต้องใช้ Write key ที่ตั้งไว้ใน config.js; ทำได้ครั้งเดียว)</div>
      <input value=${v.bf.name || ''} onChange=${v.setB.name} placeholder="ชื่อ-สกุล" style=${S_FIELD} />
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <input type="password" inputMode="numeric" maxLength=${4} value=${v.bf.new_pin || ''} onChange=${v.setB.new_pin} placeholder="PIN 4 หลัก" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:18px;letter-spacing:.3em;text-align:center;padding:8px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:46px" />
        <input type="password" inputMode="numeric" maxLength=${4} value=${v.bf.new_pin2 || ''} onChange=${v.setB.new_pin2} placeholder="ยืนยัน PIN" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:18px;letter-spacing:.3em;text-align:center;padding:8px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:46px" />
      </div>
      <button onClick=${v.bootstrap} disabled=${v.bBusy} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">${v.bLabel}</button>
    </div>`)}
  ${when(v.demoLogin, () => html`
    <div style="font-size:12px;color:#5B6B85;line-height:1.6;background:#FFF3DC;border-radius:4px;padding:8px 12px">โหมดทดลอง (ยังไม่เชื่อมสคริปต์): PIN 1111 = รปภ. · 2222 = สำนักงานนิติฯ · 3333 = กรรมการ</div>`)}
  <div style="margin-top:auto;font-size:12px;color:#5B6B85;line-height:1.5">นิติบุคคลอาคารชุด บริกซ์ตัน เพ็ท แอนด์ เพลย์ พหล 50 สเตชั่น · 065-472-1182</div>
</div>`)}

${when(v.isScan, () => html`
<div style="padding:18px 20px 28px;display:flex;flex-direction:column;gap:14px;flex:1">
  ${when(v.savedNote, () => html`<div data-saved-note style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:15px;font-weight:800;color:#145A2B">✓ ${v.savedNote}</div>`)}
  ${when(v.plateFirst && !v.plateFirst.active, () => html`
    <button onClick=${v.plateFirst.live} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#E8762B;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">
      ${I('camera', 20, { stroke: 2 })}เริ่มจากสแกนทะเบียนรถ (กลางคืน)
    </button>
    <label style="font-size:13px;color:#0C2340;text-decoration:underline;cursor:pointer;align-self:center;margin-top:-6px">
      หรือถ่ายรูปทะเบียนแทน
      <input type="file" accept="image/*" capture="environment" onChange=${v.plateFirst.onPhoto} style="display:none" />
    </label>
    ${when(v.plateFirst.noTagPhoto, () => html`
      <label data-no-tag-photo style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:6px;padding:8px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px;text-align:center">
        ${v.plateFirst.noTagBusy || 'รถไม่มีป้าย แจ้งเลย (ถ่ายรูปทะเบียน)'}
        <input type="file" accept="image/*" capture="environment" onChange=${v.plateFirst.noTagPhoto} style="display:none" />
      </label>`)}
    ${when(v.plateFirst.noPlatePhoto, () => html`
      <label data-no-plate-photo style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:6px;padding:8px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px;text-align:center;margin-top:-6px">
        ไม่มีทะเบียน ไม่มีป้าย แจ้งเลย (ถ่ายรูปรถ)
        <input type="file" accept="image/*" capture="environment" onChange=${v.plateFirst.noPlatePhoto} style="display:none" />
      </label>`)}`)}
  ${when(v.plateFirst && v.plateFirst.active, () => html`
    <div style="background:#fff;border:2px solid #E8762B;border-radius:6px;padding:10px 12px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div style="font-size:13px;font-weight:800;color:#0C2340">ขั้นที่ 1 · ทะเบียนรถ</div>
        <button onClick=${v.plateFirst.cancel} style="background:none;border:0;color:#5B6B85;font-size:13px;text-decoration:underline;cursor:pointer;padding:4px">ยกเลิก</button>
      </div>
      ${when(v.plateFirst.busy, () => html`<div style="background:#F7F8FB;color:#5B6B85;border-radius:4px;padding:10px 12px;font-weight:700;font-size:15px">${v.plateFirst.busy}</div>`)}
      ${when(v.plateFirst.done, () => html`
        ${when(v.plateFirst.done.photo, () => html`<img src=${v.plateFirst.done.photo} alt="รูปทะเบียน" style="width:100%;max-height:160px;object-fit:contain;background:#0C2340;border-radius:4px" />`)}
        ${when(v.plateFirst.done.note, () => html`<div style="font-size:13px;font-weight:700;color:#9A5B00">${v.plateFirst.done.note}</div>`)}
        <input value=${v.plateFirst.done.read} onChange=${v.plateFirst.done.setRead} placeholder="เช่น 1กข 1234" style="font-size:22px;font-weight:800;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:52px;font-family:'JetBrains Mono',monospace" />
        ${when(v.plateFirst.done.inRegister, () => html`<div data-in-register style="font-size:13px;color:#5B6B85"><span style=${v.plateFirst.done.inRegisterOk ? 'color:#1B7F3B;font-weight:800;font-size:16px' : ''}>${v.plateFirst.done.inRegister}</span> · แก้ได้ถ้าอ่านผิด</div>`)}
        <button onClick=${v.plateFirst.rescan} style="background:none;border:0;color:#0C2340;font-size:13px;text-decoration:underline;cursor:pointer;align-self:flex-start;padding:2px 0">สแกนทะเบียนใหม่</button>
        ${when(v.plateFirst.done.teach, () => html`
          <div data-pf-teach style="display:flex;flex-direction:column;gap:8px">
            ${when(v.plateFirst.done.teach.cuts.length, () => html`
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                ${each(v.plateFirst.done.teach.cuts, c => html`
                  <div style="display:flex;flex-direction:column;align-items:center;gap:4px">
                    <svg viewBox=${c.box} width="40" height="50" style="background:#fff;border:1px solid rgba(12,35,64,.3);border-radius:4px"><path d=${c.path} fill="#0C2340" /></svg>
                    <b style="font-size:18px;color:#0C2340">${c.ch}</b>
                  </div>`)}
              </div>`)}
            ${when(v.plateFirst.done.teach.teachNote, () => html`<div style="font-size:13px;color:#13233B">${v.plateFirst.done.teach.teachNote}</div>`)}
            ${when(v.plateFirst.done.teach.canTeach, () => html`<button onClick=${v.plateFirst.done.teach.teach} style="background:#1B7F3B;color:#fff;border:0;border-radius:4px;padding:10px;font-weight:800;font-size:15px;cursor:pointer;min-height:44px">${v.plateFirst.done.teach.teachLabel}</button>`)}
            ${when(v.plateFirst.done.teach.toTeach, () => html`<button onClick=${v.plateFirst.done.teach.toTeach} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:8px;font-weight:800;font-size:14px;cursor:pointer;min-height:40px">ไปหน้าสอนตัวอักษร</button>`)}
            ${when(v.plateFirst.done.teach.done, () => html`<div style="font-size:14px;font-weight:700;color:#145A2B">${v.plateFirst.done.teach.done}</div>`)}
            ${when(v.plateFirst.done.teach.msg, () => html`<div style=${S_ERR}>${v.plateFirst.done.teach.msg}</div>`)}
          </div>`)}
        <div style="background:#FFF1D6;color:#0C2340;border-radius:4px;padding:10px 12px;font-weight:800;font-size:15px">ขั้นที่ 2 · สแกน QR บนป้าย หรือพิมพ์เลขป้ายที่เห็นบนรถคันนี้</div>
        <div data-pf-serial style="display:flex;gap:8px">
          <input value=${v.plateFirst.done.serial} onInput=${v.plateFirst.done.setSerial} onKeyDown=${v.plateFirst.done.serialKey} placeholder="เลขป้าย เช่น CO001" style="flex:1;min-width:0;font-family:'JetBrains Mono',monospace;font-size:16px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:48px;text-transform:uppercase" />
          <button onClick=${v.plateFirst.done.checkSerial} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:0 14px;font-weight:800;cursor:pointer;min-height:48px">ตรวจป้ายนี้</button>
        </div>
        ${when(v.plateFirst.done.noTag, () => html`<button data-no-tag onClick=${v.plateFirst.done.noTag} style="background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:4px;padding:10px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">${v.plateFirst.done.noTagLabel}</button>`)}`)}
    </div>`)}
  <div data-qr-box style="position:relative;margin-top:${cast.scan.pose === 'peek' ? 34 : 0}px">
    ${when(cast.scan.pose === 'peek', () => html`<${Pet} p=${cast.scan} height=${52} css="position:absolute;right:18px;bottom:calc(100% - 8px);z-index:2;max-width:none" />`)}
    <div style="position:relative;background:#0C2340;border-radius:4px;aspect-ratio:1/1;overflow:hidden;display:flex;align-items:center;justify-content:center">
      ${v.video}
      <div style="position:absolute;inset:18%;border:2px solid rgba(255,255,255,.7);border-radius:6px;pointer-events:none"></div>
      ${when(v.camOn, () => v.scanLine)}
      ${when(v.camMsg, () => html`
        <div style="position:absolute;left:0;right:0;bottom:0;background:rgba(12,35,64,.82);color:#fff;font-size:13px;padding:10px 14px;text-align:center;line-height:1.4">${v.camMsg}</div>`)}
      ${when(v.camIdle, () => html`
        <button onClick=${v.startCam} style="position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;gap:10px;background:transparent;border:0;color:#fff;cursor:pointer;padding:20px">
          ${I('qr-code', 56, { stroke: 1.5 })}
          <span style="font-weight:800;font-size:16px">แตะเพื่อเปิดกล้องสแกน QR</span>
        </button>`)}
    </div>
  </div>
  ${when(v.lightBtn, () => html`
    <button onClick=${v.lightBtn} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#FFF3DC;color:#0C2340;border:1px solid #E8762B;border-radius:4px;padding:11px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">
      ${I('zap', 18, { stroke: 2 })}เปิดไฟฉาย (ปิดกล้องสแกน แล้วพิมพ์เลขป้าย)
    </button>`)}
  ${when(cast.scan.pose !== 'peek', () => html`<div style="display:flex;justify-content:flex-end;margin-top:-6px"><${Pet} p=${cast.scan} height=${64} /></div>`)}
  <div style="display:flex;gap:8px">
    <input value=${v.manual} onChange=${v.setManual} onKeyDown=${v.manualKey} placeholder="หรือพิมพ์เลขป้าย เช่น CO001" style="flex:1;min-width:0;font-family:'JetBrains Mono',monospace;font-size:16px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:48px;text-transform:uppercase" />
    <button onClick=${v.lookupManual} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:0 18px;font-weight:800;cursor:pointer;min-height:48px">ค้นหา</button>
  </div>
  ${when(v.lookupError, () => html`
    <div style="background:#FDECEA;border:1px solid #F3B8B2;border-left:5px solid #B3261E;border-radius:4px;padding:10px 12px;font-size:14px;color:#7A1C14;font-weight:700">${v.lookupError}</div>`)}
  ${when(v.canSearch, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:10px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">SEARCH REGISTER</div>
      <input value=${v.query} onChange=${v.setQuery} placeholder=${v.searchPh || "ทะเบียนรถ · เลขห้อง · ชื่อ"} style="font-size:15px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:44px" />
      ${each(v.results, t => html`
        <button onClick=${t.open} style="display:flex;align-items:center;gap:10px;background:#F7F8FB;border:1px solid rgba(12,35,64,.1);border-left:4px solid ${t.color};border-radius:4px;padding:10px 12px;text-align:left;cursor:pointer;min-height:48px">
          <span style="font-family:'JetBrains Mono',monospace;font-weight:700;color:#0C2340;min-width:56px">${t.serial}</span>
          <span style="flex:1;font-size:14px;color:#13233B">${t.line}${t.scan ? html`<span data-last-scan style="display:block;font-size:12px;color:#5B6B85;margin-top:2px">${t.scan}</span>` : ''}</span>
          <span style="font-size:11px;font-weight:700;color:${t.color}">${t.statusText}</span>
        </button>`)}
    </div>`)}
  ${when(v.welcome, () => html`
    <div style="display:flex;align-items:center;gap:10px;background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">
      <span style="flex:1">${v.welcome}</span>
      <button onClick=${v.closeWelcome} style="background:transparent;border:0;color:#145A2B;font-size:18px;cursor:pointer;min-width:32px;min-height:32px">×</button>
    </div>`)}
  ${when(v.openHelpers, () => html`
    <button onClick=${v.openHelpers} data-helpers-btn style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #7A1FA2;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('volume-2', 18, { stroke: 2 })}ตัวช่วย: เสียง · ตัวใหญ่ · ภาษามลายู${v.helpersOn ? ' (เปิด ' + v.helpersOn + ')' : ''}
    </button>`)}
  ${when(v.helpers, () => html`
    <div data-helpers style="background:#fff;border:1px solid rgba(12,35,64,.2);border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:2px">
      ${v.helpers.items.map(it => html`
        <button onClick=${it.flip} role="switch" aria-checked=${it.on ? 'true' : 'false'} data-helper=${it.k} style="display:flex;align-items:center;gap:12px;background:transparent;border:0;border-bottom:1px solid rgba(12,35,64,.08);padding:10px 2px;text-align:left;cursor:pointer;min-height:56px;color:#0C2340">
          <span style="flex:1;min-width:0"><span style="display:block;font-weight:800;font-size:16px">${it.label}</span><span style="display:block;font-size:12px;color:#5B6B85">${it.sub}</span></span>
          <span style="flex-shrink:0;width:52px;height:30px;border-radius:99px;background:${it.on ? '#1B7F3B' : '#B8C0CC'};position:relative;transition:background .15s">
            <span style="position:absolute;top:3px;left:${it.on ? 25 : 3}px;width:24px;height:24px;border-radius:50%;background:#fff;transition:left .15s"></span>
          </span>
        </button>`)}
      <button onClick=${v.helpers.close} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:10px;font-weight:800;font-size:15px;cursor:pointer;min-height:44px;margin-top:6px">เสร็จ</button>
    </div>`)}
  ${when(v.isScan, () => html`
    <button onClick=${v.openScans} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #0C2340;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('qr-code', 18, { stroke: 2 })}รายการสแกนทั้งหมด
    </button>`)}
  ${when(v.isScan, () => html`
    <button onClick=${v.openChecks} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #1B7F3B;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('id-card', 18, { stroke: 2 })}รายการตรวจทะเบียนรถทั้งหมด
    </button>`)}
  ${when(v.openLookup, () => html`
    <button onClick=${v.openLookup} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #E8762B;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('id-card', 18, { stroke: 2 })}สแกนทะเบียนรถ หาเลขป้าย
    </button>`)}
  ${when(v.openTeach, () => html`
    <button onClick=${v.openTeach} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #5B6B85;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('id-card', 18, { stroke: 2 })}สอนตัวอักษรให้ตัวอ่านทะเบียน
    </button>`)}
  ${when(v.openPhotoLib, () => html`
    <button onClick=${v.openPhotoLib} data-open-photolib style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #C2410C;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('camera', 18, { stroke: 2 })}คลังรูป ส่งรูปให้สำนักงาน
    </button>`)}
  ${when(v.canSearch, () => html`
    <button onClick=${v.openHistory} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-top:4px solid #E8762B;border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('clipboard-list', 18, { stroke: 2 })}ประวัติการกระทำผิดทั้งหมด · ${v.openVioCount} เรื่องค้าง
    </button>`)}
  ${when(v.canEdit, () => html`
    <button onClick=${v.openUsers} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:4px;padding:11px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">
      ${I('key-round', 18, { stroke: 2 })}จัดการผู้ใช้และรหัส PIN
    </button>`)}
  ${when(v.demoChips, () => html`
    <div style="display:flex;flex-direction:column;gap:8px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">DEMO · SIMULATE SCAN</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${each(v.demoChips, d => html`
          <button onClick=${d.go} style="font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:700;background:#fff;border:1px solid rgba(12,35,64,.25);border-radius:99px;padding:8px 14px;color:#0C2340;cursor:pointer;min-height:36px">${d.serial}</button>`)}
      </div>
    </div>`)}
  <div style="margin-top:auto;display:flex;flex-direction:column;gap:6px;font-size:12px;color:#5B6B85">
    <div style="display:flex;align-items:center;gap:8px">
      <span style="width:8px;height:8px;border-radius:99px;background:${v.syncColor};flex-shrink:0"></span><span style="flex:1">${v.syncText}<br />${v.idleNote}</span>
      <button onClick=${v.reload} style="margin-left:auto;background:transparent;border:1px solid rgba(12,35,64,.25);border-radius:99px;padding:4px 12px;font-size:12px;cursor:pointer;color:#0C2340;min-height:28px">โหลดใหม่</button>
    </div>
    <div style="display:flex;align-items:center;gap:8px">
      <span style="width:8px;height:8px;border-radius:99px;background:${v.scriptColor};flex-shrink:0"></span>${v.scriptText}
    </div>
  </div>
</div>`)}

${when(v.isRecord, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.back} style=${S_BACK}>← สแกนใหม่</button>

  ${when(v.verdict, () => html`
    <div role="status" aria-live="assertive" data-verdict=${v.verdict.kind} style="background:${v.verdict.bg};color:${v.verdict.fg};border-radius:10px;padding:18px 16px;display:flex;align-items:center;gap:16px;min-height:132px;box-shadow:0 6px 22px rgba(12,35,64,.18)">
      ${VerdictMark(v.verdict.mark)}
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px">
        <div style="font-size:${v.verdict.big ? 52 : 40}px;font-weight:900;line-height:1.05">${v.verdict.word}</div>
        ${when(v.verdict.alt, () => html`<div style="font-size:20px;font-weight:800;opacity:.95">${v.verdict.alt}</div>`)}
        <div style="font-size:${v.verdict.big ? 22 : 18}px;font-weight:800;line-height:1.25">${v.verdict.line}</div>
        ${when(v.verdict.sub, () => html`<div style="font-size:${v.verdict.big ? 18 : 15}px;font-weight:600;opacity:.92;line-height:1.35">${v.verdict.sub}</div>`)}
      </div>
    </div>`)}

  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid ${v.st.color};border-radius:4px;padding:16px;box-shadow:0 6px 22px rgba(12,35,64,.07);display:flex;flex-direction:column;gap:12px">
    <div style="display:flex;align-items:flex-start;gap:12px">
      <div style="flex:1;min-width:0">
        <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.12em;color:#5B6B85">${v.rec.tag_type} · ${v.rec.vehicle_class} · ${v.rec.owner_type}</div>
        <div style="font-family:'JetBrains Mono',monospace;font-size:34px;font-weight:700;color:#0C2340;line-height:1.1">${v.rec.serial}</div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;background:${v.st.bg};color:${v.st.color};border-radius:99px;padding:6px 12px;font-weight:800;font-size:13px;white-space:nowrap">
        <span style="width:8px;height:8px;border-radius:99px;background:${v.st.color}"></span>${v.st.text}
      </div>
    </div>
    <div style="display:flex;align-items:flex-end;gap:10px;border-top:1px dashed rgba(12,35,64,.2);padding-top:10px">
      <div style="flex:1;min-width:0;font-size:14px;color:#13233B;align-self:center">${v.st.sub}</div>
      <${Pet} p=${v.st.ok ? cast.recordOk : cast.recordBad} height=${72} />
    </div>
    ${when(v.feeFlag, () => html`
      <div style="display:flex;align-items:center;gap:8px;background:${v.feeFlag.bg};color:${v.feeFlag.fg};border-radius:4px;padding:8px 10px;font-size:13px;font-weight:700">
        ${I('wallet', 18, { stroke: 2 })}${v.feeFlag.text}
      </div>`)}
  </div>

  ${when(v.quickCheck, () => html`
    <div style="background:#fff;border:2px solid #0C2340;border-radius:6px;padding:10px 12px;display:flex;flex-direction:column;gap:8px">
      ${when(v.plateRead, () => html`
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="font-size:13px;font-weight:800;color:#0C2340">ทะเบียนที่ลงไว้กับป้ายนี้${v.plateRead.required ? html` <span style="color:#B3261E">· ต้องตรวจ</span>` : ''}</div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:24px;font-weight:800;color:#0C2340;line-height:1.2">${v.plateRead.registered}</div>
        </div>
        ${when(v.plateRead.block, () => html`
          <div style="background:#FDECEA;color:#B3261E;border-left:5px solid #B3261E;border-radius:4px;padding:10px 12px;font-weight:800;font-size:14px">${v.plateRead.block}</div>`)}
        ${when(v.plateRead.doneText, () => html`
          <div style="background:#F7F8FB;color:${v.plateRead.doneColor};border-radius:4px;padding:10px 12px;font-weight:800;font-size:15px">${v.plateRead.doneText}</div>`)}
        ${when(v.plateRead.busy, () => html`
          <div style="background:#F7F8FB;color:#5B6B85;border-radius:4px;padding:10px 12px;font-weight:700;font-size:15px">${v.plateRead.busy}</div>`)}
        ${when(v.plateRead.result, () => html`
          <div style="display:flex;flex-direction:column;gap:8px">
            ${when(v.plateRead.result.photo, () => html`<img src=${v.plateRead.result.photo} alt="รูปทะเบียน" style="width:100%;max-height:200px;object-fit:contain;background:#0C2340;border-radius:4px" />`)}
            ${when(v.plateRead.result.note, () => html`<div style="font-size:13px;font-weight:700;color:#9A5B00">${v.plateRead.result.note}</div>`)}
            <label style="display:flex;flex-direction:column;gap:4px">
              ${when(v.plateRead.result.first, () => html`<span style="font-size:12px;font-weight:700;color:#E8762B">${v.plateRead.result.first}</span>`)}
              <span style="font-size:12px;color:#5B6B85">ทะเบียนบนรถ · ${v.plateRead.result.how}</span>
              <input value=${v.plateRead.result.read} onChange=${v.plateRead.result.setRead} placeholder="เช่น 1กข 1234" style="font-size:22px;font-weight:800;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:52px;font-family:'JetBrains Mono',monospace" />
            </label>
            <div style="background:${v.plateRead.result.lookBg};color:${v.plateRead.result.lookColor};border-radius:4px;padding:10px 12px;font-weight:800;font-size:15px">${v.plateRead.result.lookText}</div>
            ${when(v.plateRead.result.hasClosest, () => html`
              <div style="font-size:12px;color:#5B6B85">ทะเบียนในระบบที่ใกล้ที่สุด (แตะถ้าเป็นทะเบียนของรถคันนี้)</div>
              ${each(v.plateRead.result.closest, x => html`
                <button onClick=${x.pick} style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:6px;padding:8px 12px;cursor:pointer;min-height:48px;text-align:left">
                  <span style="font-family:'JetBrains Mono',monospace;font-size:18px;font-weight:800">${x.plate}</span><span style="font-size:13px;color:#5B6B85">${x.line}</span>
                </button>`)}`)}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              ${when(v.plateRead.result.canMatch, () => html`
                <button onClick=${v.plateRead.result.onMatch} disabled=${v.plateRead.result.saving} style="background:#1B7F3B;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">${v.plateRead.result.saving ? 'กำลังบันทึก…' : v.plateRead.result.matchLabel}</button>`)}
              ${when(v.plateRead.result.canReport, () => html`
                <button onClick=${v.plateRead.result.onReport} style="background:#B3261E;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">${v.plateRead.result.reportLabel || '✗ ไม่ตรง แจ้งความผิด'}</button>`)}
            </div>
          </div>`)}
        ${when(v.plateRead.canTake, () => html`
          <button onClick=${v.plateRead.live} style="display:flex;align-items:center;justify-content:center;gap:8px;background:#0C2340;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:17px;cursor:pointer;min-height:56px">
            ${I('camera', 22, { stroke: 2 })}${v.plateRead.liveLabel}
          </button>
          <div style="display:flex;justify-content:center;gap:18px">
            <label style="font-size:13px;color:#0C2340;text-decoration:underline;cursor:pointer">
              ถ่ายรูปแทน
              <input type="file" accept="image/*" capture="environment" onChange=${v.plateRead.onPhoto} style="display:none" />
            </label>
            <label style="font-size:13px;color:#0C2340;text-decoration:underline;cursor:pointer">
              เลือกรูปจากคลังรูปภาพ
              <input type="file" accept="image/*" onChange=${v.plateRead.onPhoto} style="display:none" />
            </label>
          </div>`)}
        ${when(v.plateRead.canSkip, () => html`
          <button onClick=${v.plateRead.toggleSkip} style="background:none;border:0;color:#5B6B85;font-size:13px;text-decoration:underline;cursor:pointer;align-self:center;padding:4px">ไม่มีรถให้ตรวจ</button>
          ${when(v.plateRead.skipOpen, () => html`
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
              ${each(v.plateRead.skips, x => html`<button onClick=${x.pick} style="background:#F7F8FB;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:6px;padding:8px;font-weight:700;font-size:14px;cursor:pointer;min-height:48px">${x.label}</button>`)}
            </div>`)}`)}
`)}
      <div style="font-size:13px;font-weight:800;color:#0C2340;margin-top:2px">${v.quickCheck.othersHead}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
        ${each(v.quickCheck.others, o => o.tap ? html`
          <button onClick=${o.tap} style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:6px;padding:8px 4px;font-weight:700;font-size:13px;cursor:pointer;min-height:64px;box-sizing:border-box;line-height:1.2">
            ${I(o.icon, 20, { stroke: 2 })}${o.label}
          </button>` : html`
          <label style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:6px;padding:8px 4px;font-weight:700;font-size:13px;cursor:pointer;min-height:64px;box-sizing:border-box;line-height:1.2">
            ${I(o.icon, 20, { stroke: 2 })}${o.label}
            <input type="file" accept="image/*" capture="environment" onChange=${o.pick} style="display:none" />
          </label>`)}
      </div>
      ${when(v.quickCheck.msg, () => html`<div style="color:#B3261E;font-size:13px;font-weight:700">${v.quickCheck.msg}</div>`)}
    </div>`)}

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    ${each(v.approvals, a => html`
      <div style="background:${a.bg};border:1px solid ${a.bd};border-radius:4px;padding:12px;display:flex;align-items:center;gap:10px;color:${a.fg}">
        ${I(a.icon, 22, { stroke: 2 })}
        <div><div style="font-weight:800;font-size:14px;line-height:1.2">${a.title}</div><div style="font-size:12px;opacity:.9">${a.sub}</div></div>
      </div>`)}
  </div>
  ${when(v.photoLoading, () => html`<div style="width:100%;aspect-ratio:4/3;border-radius:4px;border:1px dashed rgba(12,35,64,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#5B6B85">กำลังโหลดรูป…</div>`)}
  ${when(v.photoUrl, () => html`
    <img src=${v.photoUrl} alt="รถ" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.16);background:#fff" />`)}

  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-radius:4px;overflow:hidden">
    ${each(v.rows, r => html`
      <div style="display:flex;align-items:center;gap:12px;padding:11px 14px;border-bottom:1px dashed rgba(12,35,64,.14)">
        ${I(r.icon, 18, { color: '#5B6B85' })}
        <div style="flex:1;min-width:0">
          <div style="font-size:11px;color:#5B6B85">${r.label}</div>
          <div style="font-size:16px;font-weight:700;color:#0C2340;word-break:break-word;font-family:${r.font}">${r.value}</div>
        </div>
        ${when(r.tel, () => html`
          <a href=${r.tel} style="display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:99px;background:#0C2340;color:#fff;text-decoration:none">
            ${I('phone', 18, { color: '#fff', stroke: 2 })}
          </a>`)}
      </div>`)}
  </div>

  ${when(v.scanHist, () => html`
    <div style="display:flex;flex-direction:column;gap:6px" data-scan-hist>
      <button onClick=${v.scanHist.toggle} data-scan-hist-btn style="align-self:flex-start;background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:4px;padding:8px 12px;font-weight:700;font-size:14px;cursor:pointer;min-height:40px">${v.scanHist.label}</button>
      ${when(v.scanHist.loading, () => html`<div style="font-size:13px;color:#5B6B85">กำลังโหลดประวัติการสแกน…</div>`)}
      ${when(v.scanHist.msg, () => html`<div style="font-size:13px;color:#B3261E">${v.scanHist.msg}</div>`)}
      ${when(v.scanHist.none, () => html`<div style="font-size:13px;color:#5B6B85" data-scan-hist-none>ยังไม่เคยสแกน</div>`)}
      ${each(v.scanHist.rows, x => html`
        <div data-scan-hist-row=${x.id} style="background:#F7F8FB;border-left:4px solid ${x.color};border-radius:4px;padding:8px 10px;font-size:13px;color:#13233B">${x.text}${x.extra ? html`<div style="color:#B3261E;font-size:12px">${x.extra}</div>` : ''}</div>`)}
    </div>`)}

  ${when(v.isGuard, () => html`
    <div style="background:#0C2340;border-left:6px solid #E8762B;border-radius:5px;padding:14px 16px;color:#fff;display:flex;flex-direction:column;gap:6px;font-size:14px;line-height:1.55">
      <div style="font-weight:800">ข้อแนะนำสำหรับ รปภ.</div>
      <div>หากป้ายใช้ไม่ได้ หรือต้องการติดต่อเจ้าของรถ กรุณาติดต่อสำนักงานนิติบุคคล</div>
      <a href="tel:0654721182" style="font-family:'JetBrains Mono',monospace;color:#E8762B;font-weight:700;text-decoration:none">065-472-1182</a>
    </div>`)}

  ${when(v.showViolations, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div style="font-weight:800;color:#0C2340">ประวัติการกระทำผิด</div>
        <div style="font-family:'JetBrains Mono',monospace;font-size:12px;color:#E8762B;font-weight:700">${v.vioCount} ครั้ง</div>
      </div>
      ${each(v.vios, x => html`
        <div style="border-left:5px solid ${x.color};background:#F7F8FB;border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:3px">
          <div style="display:flex;justify-content:space-between;gap:8px"><span style="font-weight:800;color:#0C2340">${x.type}</span><span style="font-family:'JetBrains Mono',monospace;font-size:12px;color:#5B6B85">${x.datetime}</span></div>
          <div style="font-size:13px;color:#13233B">${x.line}</div>
          ${when(x.closedLine, () => html`<div style="font-size:12px;color:#145A2B">${x.closedLine}</div>`)}
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="flex:1;font-size:12px;font-weight:700;color:${x.color}">${x.state}${x.id ? ' · ' + x.id : ''}</span>
            ${when(x.canClose, () => html`
              <button onClick=${x.close} style="background:#1B7F3B;color:#fff;border:0;border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px;white-space:nowrap">ปิดเรื่อง</button>`)}
            ${when(x.canAct, () => html`
              <button onClick=${x.edit} style="background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px;white-space:nowrap">แก้ไข</button>`)}
          </div>
        </div>`)}
      ${when(v.noVios, () => html`<div style="font-size:14px;color:#5B6B85">— ไม่มีรายการ</div>`)}
    </div>`)}

  ${when(v.canEditTag || v.canReport, () => html`
    <div style="display:flex;gap:8px">
      ${when(v.canEditTag, () => html`
      <button onClick=${v.openEdit} style="flex:1;display:flex;align-items:center;justify-content:center;gap:8px;background:#0C2340;color:#fff;border:0;border-radius:4px;padding:13px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">
        ${I('file-text', 18, { color: '#fff', stroke: 2 })}${v.editBtnLabel}
      </button>`)}
      ${when(v.canReport, () => html`
      <button onClick=${v.openVio} style="flex:1;display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:13px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">
        ${I('triangle-alert', 18, { stroke: 2 })}บันทึกการกระทำผิด
      </button>`)}
    </div>`)}
  ${when(v.deskNote, () => html`
    <div style="font-size:13px;color:#5B6B85;text-align:center">${v.deskNote}</div>`)}
  ${when(v.canEdit, () => html`
    <a href=${v.sheetRowUrl} target="_blank" rel="noopener" style="align-self:center;font-size:12px;color:#5B6B85;text-decoration:underline">เปิดแถวนี้ใน Google Sheets</a>`)}
  ${when(v.rescan, () => html`
    <button onClick=${v.rescan} style="position:sticky;bottom:calc(12px + env(safe-area-inset-bottom));margin-top:4px;display:flex;align-items:center;justify-content:center;gap:10px;background:#E8762B;color:#fff;border:0;border-radius:6px;padding:16px;font-weight:800;font-size:17px;cursor:pointer;min-height:56px;box-shadow:0 6px 20px rgba(12,35,64,.25)">
      ${I('qr-code', 22, { color: '#fff', stroke: 2 })}สแกนป้ายถัดไป
    </button>`)}
</div>`)}

${v.photoLibScreen || null}
${when(v.isLookup, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.lookupView.back} style=${S_BACK}>← กลับ</button>
  ${when(v.savedNote, () => html`<div data-saved-note style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:15px;font-weight:800;color:#145A2B">✓ ${v.savedNote}</div>`)}
  <div>
    <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">PLATE LOOKUP</div>
    <div style="font-size:22px;font-weight:800;color:#0C2340">หา<span style="color:#E8762B">เลขป้าย</span>จากทะเบียนรถ</div>
    <div style="font-size:13px;color:#5B6B85">${v.lookupView.intro}</div>
  </div>
  ${when(v.lookupView.done, () => html`<div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.lookupView.done}</div>`)}
  ${when(!v.lookupView.result && !v.lookupView.busy, () => html`
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button onClick=${v.lookupView.live} style="background:#E8762B;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">สแกนทะเบียนรถ</button>
      <label style="display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:6px;font-weight:800;font-size:15px;min-height:52px;cursor:pointer;text-align:center">
        ถ่ายรูป
        <input type="file" accept="image/*" capture="environment" onChange=${v.lookupView.onPhoto} style="display:none" />
      </label>
    </div>`)}
  ${when(v.lookupView.busy, () => html`<div style="font-size:14px;font-weight:700;color:#5B6B85">${v.lookupView.busy}</div>`)}
  ${when(v.lookupView.result, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:10px">
      ${when(v.lookupView.result.photo, () => html`<img src=${v.lookupView.result.photo} alt="รูปทะเบียน" style="width:100%;max-height:160px;object-fit:contain;background:#0C2340;border-radius:4px" />`)}
      <input value=${v.lookupView.result.read} onInput=${v.lookupView.result.setRead} placeholder="เช่น 1กข 1234" style="font-size:22px;font-weight:800;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:52px;font-family:'JetBrains Mono',monospace" />
      <div style="font-size:13px;color:#5B6B85">${v.lookupView.result.how}</div>
      ${when(v.lookupView.result.cuts.length, () => html`
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          ${each(v.lookupView.result.cuts, c => html`
            <div style="display:flex;flex-direction:column;align-items:center;gap:4px">
              <svg viewBox=${c.box} width="48" height="60" style="background:#fff;border:1px solid rgba(12,35,64,.3);border-radius:4px"><path d=${c.path} fill="#0C2340" /></svg>
              <b style="font-size:20px;color:#0C2340">${c.ch}</b>
            </div>`)}
        </div>`)}
      ${when(v.lookupView.result.teachNote, () => html`<div style="font-size:13px;color:#13233B">${v.lookupView.result.teachNote}</div>`)}
      ${when(v.lookupView.result.canTeach, () => html`<button onClick=${v.lookupView.result.teach} style="background:#1B7F3B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">${v.lookupView.result.teachLabel}</button>`)}
      ${when(v.lookupView.result.toTeach, () => html`<button onClick=${v.lookupView.result.toTeach} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">ไปหน้าสอนตัวอักษร</button>`)}
      <div data-lk-serial style="background:#FFF1D6;border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:6px">
        <div style="font-size:14px;font-weight:800;color:#0C2340">สแกน QR ไม่ได้? พิมพ์เลขป้ายที่เห็นบนรถคันนี้</div>
        <div style="display:flex;gap:8px">
          <input value=${v.lookupView.result.serial} onInput=${v.lookupView.result.setSerial} onKeyDown=${v.lookupView.result.serialKey} placeholder="เช่น CO001" style="flex:1;min-width:0;font-family:'JetBrains Mono',monospace;font-size:16px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:48px;text-transform:uppercase" />
          <button onClick=${v.lookupView.result.checkSerial} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:0 14px;font-weight:800;cursor:pointer;min-height:48px">ตรวจป้ายนี้</button>
        </div>
        <div style="font-size:12px;color:#5B6B85">ระบบเปิดป้ายนั้นแล้วเทียบกับทะเบียนในช่อง เหมือนสแกน QR หลังทะเบียน</div>
      </div>
      ${when(v.lookupView.result.hitHead, () => html`<div style="font-size:13px;font-weight:700;color:#0C2340">${v.lookupView.result.hitHead}</div>`)}
      ${each(v.lookupView.result.hits, h => html`
        <button onClick=${h.open} style="display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;background:${h.bg};border:0;border-left:5px solid ${h.color};border-radius:4px;padding:10px 12px;cursor:pointer">
          <span style="font-family:'JetBrains Mono',monospace;font-size:28px;font-weight:800;color:#0C2340">${h.serial}</span>
          <span style="font-size:15px;font-weight:800;color:${h.color}">${h.status}</span>
          <span style="font-size:13px;color:#13233B">${h.line}</span>
          <span style="font-size:12px;color:#5B6B85;text-decoration:underline">เปิดป้ายนี้</span>
        </button>
        ${when(h.report.length, () => html`<div style="display:flex;flex-direction:column;gap:6px;margin-top:-4px">
          <div style="font-size:13px;font-weight:700;color:#B3261E">แจ้งความผิด ป้าย ${h.serial} (แนบรูปที่สแกนให้แล้ว)</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            ${each(h.report, x => html`<button onClick=${x.pick} style="background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:4px;padding:8px 6px;font-weight:700;font-size:14px;cursor:pointer;min-height:44px">${x.label}</button>`)}
          </div>
        </div>`)}`)}
      ${when(v.lookupView.result.none, () => html`<div style="background:#FDECEA;border-left:5px solid #B3261E;border-radius:4px;padding:10px 12px;font-size:15px;font-weight:800;color:#B3261E">${v.lookupView.result.none}</div>`)}
      ${when(v.lookupView.result.noneNote, () => html`<div style="font-size:13px;color:#5B6B85">${v.lookupView.result.noneNote}</div>`)}
      ${when(v.lookupView.result.noTag, () => html`<button data-no-tag onClick=${v.lookupView.result.noTag} style="background:#fff;color:#B3261E;border:1px solid #B3261E;border-radius:4px;padding:10px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">รถคันนี้ไม่มีป้าย แจ้งเลย</button>`)}
      ${when(v.lookupView.result.near.length, () => html`
        <div style="display:flex;flex-direction:column;gap:6px">
          <div style="font-size:13px;color:#5B6B85">ทะเบียนใกล้เคียงในระบบ แตะถ้าเป็นคันนี้</div>
          ${each(v.lookupView.result.near, x => html`
            <button onClick=${x.pick} style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#F7F8FB;border:1px solid rgba(12,35,64,.2);border-radius:4px;padding:8px 10px;cursor:pointer;text-align:left">
              <b style="font-size:16px;color:#0C2340">${x.plate}</b><span style="font-size:13px;color:#5B6B85">${x.line}</span>
            </button>`)}
        </div>`)}
      <button onClick=${v.lookupView.result.again} style="background:#E8762B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">สแกนคันถัดไป</button>
    </div>`)}
  ${when(v.lookupView.msg, () => html`<div style=${S_ERR}>${v.lookupView.msg}</div>`)}
</div>`)}

${when(v.isTeach, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.teachView.back} style=${S_BACK}>← กลับ</button>
  <div>
    <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">TEACH LETTERS</div>
    <div style="font-size:22px;font-weight:800;color:#0C2340">สอน<span style="color:#E8762B">ตัวอักษร</span></div>
    <div style="font-size:13px;color:#5B6B85">สแกนทะเบียนรถคันไหนก็ได้ ไม่ต้องมีในระบบ ดูตัวอักษรใต้แต่ละรูป แก้ถ้าผิด แล้วบันทึก ระบบเก็บเฉพาะรูปตัวอักษร ไม่เก็บรูปถ่าย ไม่เก็บทะเบียน และไม่บันทึกเป็นการตรวจ</div>
  </div>
  ${when(v.teachView.done, () => html`<div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.teachView.done}</div>`)}
  ${when(!v.teachView.result && !v.teachView.busy, () => html`
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button onClick=${v.teachView.live} style="background:#E8762B;color:#fff;border:0;border-radius:6px;padding:10px 8px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">สแกนทะเบียนรถ</button>
      <label style="display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:6px;font-weight:800;font-size:15px;min-height:52px;cursor:pointer;text-align:center">
        ถ่ายรูป
        <input type="file" accept="image/*" capture="environment" onChange=${v.teachView.onPhoto} style="display:none" />
      </label>
    </div>`)}
  ${when(v.teachView.busy, () => html`<div style="font-size:14px;font-weight:700;color:#5B6B85">${v.teachView.busy}</div>`)}
  ${when(v.teachView.result, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:10px">
      <div style="font-size:13px;color:#5B6B85">ระบบอ่านได้ <b style="color:#0C2340;font-size:15px">${v.teachView.result.plate}</b></div>
      ${when(v.teachView.result.note, () => html`<div style=${S_ERR}>${v.teachView.result.note}</div>`)}
      ${when(v.teachView.result.canSave, () => html`<div style="display:flex;flex-direction:column;gap:10px">
        <div style="font-size:13px;color:#13233B">ตัวอักษรที่ตัดออกมา ใส่ตัวที่ถูกใต้แต่ละรูป ถ้ารูปเป็นตัวเลข ใส่ตัวเลขได้ ช่องที่เว้นว่างจะไม่บันทึก</div>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          ${each(v.teachView.result.cuts, c => html`
            <div style="display:flex;flex-direction:column;align-items:center;gap:6px">
              <svg viewBox=${c.box} width="80" height="100" style="background:#fff;border:1px solid rgba(12,35,64,.3);border-radius:4px"><path d=${c.path} fill="#0C2340" /></svg>
              <input value=${c.ch} onInput=${c.set} maxlength="2" style="width:80px;box-sizing:border-box;text-align:center;font-size:24px;font-weight:800;padding:6px;border:1px solid rgba(12,35,64,.3);border-radius:4px;color:#0C2340" />
            </div>`)}
        </div>
        <button onClick=${v.teachView.result.save} style="background:#1B7F3B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">${v.teachView.result.saveLabel}</button>
      </div>`)}
      <button onClick=${v.teachView.result.again} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">สแกนใหม่</button>
    </div>`)}
  ${when(v.teachView.msg, () => html`<div style=${S_ERR}>${v.teachView.msg}</div>`)}
  ${when(v.teachView.learned.length, () => html`
    <div style="display:flex;flex-direction:column;gap:6px">
      <div style="font-size:13px;font-weight:700;color:#0C2340">ตัวอักษรที่ระบบจำรูปได้แล้ว (จำนวนรูป) แตะเพื่อดูรูปที่สอนไว้</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${each(v.teachView.learned, x => html`<button data-letter=${x.ch} onClick=${x.look} style="background:${x.on ? '#0C2340' : '#fff'};border:1px solid rgba(12,35,64,.25);border-radius:99px;padding:4px 10px;font-size:14px;font-weight:700;color:${x.on ? '#fff' : '#0C2340'};cursor:pointer;min-height:32px">${x.ch} ${x.n}</button>`)}
      </div>
      ${when(v.teachView.review, () => html`
        <div data-letter-review style="background:#F7F8FB;border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:15px;color:#0C2340">รูปที่สอนไว้ของตัว ${v.teachView.review.ch} (ใหม่สุดก่อน)</b>
            <button onClick=${v.teachView.review.close} style="background:none;border:0;color:#5B6B85;font-size:13px;text-decoration:underline;cursor:pointer;padding:4px">ปิด</button></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${each(v.teachView.review.shapes, c => html`<svg viewBox=${c.box} width="40" height="50" style="background:#fff;border:1px solid rgba(12,35,64,.3);border-radius:4px"><path d=${c.path} fill="#0C2340" /></svg>`)}
          </div>
          <div style="font-size:12px;color:#5B6B85">${v.teachView.review.note}</div>
        </div>`)}
    </div>`)}
  <div style="display:flex;flex-direction:column;gap:6px;border-top:1px solid rgba(12,35,64,.12);padding-top:12px">
    <div style="font-size:13px;font-weight:700;color:#0C2340">ย้ายตัวอักษรที่สอนไว้ไปอีกระบบ</div>
    <div style="font-size:12px;color:#5B6B85">บันทึกเป็นไฟล์ในเครื่องที่สอนไว้ แล้วเปิดแอปอีกระบบ (ระบบจริงหรือระบบทดสอบ) เข้าหน้านี้ แล้วกด นำเข้าจากไฟล์ ไฟล์มีแค่รูปตัวอักษร ไม่มีรูปถ่ายหรือทะเบียน</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button onClick=${v.teachView.exportLetters || undefined} disabled=${!v.teachView.exportLetters} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px 6px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px;opacity:${v.teachView.exportLetters ? 1 : .45}">บันทึกเป็นไฟล์</button>
      <label style="display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;font-weight:800;font-size:14px;min-height:44px;cursor:pointer;text-align:center">
        ${v.teachView.importing ? 'กำลังนำเข้า…' : 'นำเข้าจากไฟล์'}
        <input type="file" accept=".json,application/json" onChange=${v.teachView.importLetters} style="display:none" />
      </label>
    </div>
  </div>
</div>`)}

${when(v.isScans, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.back} style=${S_BACK}>← กลับ</button>
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">SCANS</div>
      <div style="font-size:22px;font-weight:800;color:#0C2340">รายการ<span style="color:#E8762B">สแกนทั้งหมด</span></div>
      <div style="font-size:13px;color:#5B6B85">${v.scansView.summary}</div>
    </div>
    <${Pet} p=${cast.history} height=${76} />
  </div>
  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #1B7F3B;border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:10px">
    <div style="font-weight:800;color:#0C2340">ส่งออกรายการสแกนเป็น Excel (พร้อมรูป)</div>
    <div style="display:flex;gap:8px">
      ${each(v.exportView.ranges, f => html`
        <button onClick=${f.pick} style="background:${f.bg};color:${f.fg};border:1px solid #0C2340;border-radius:99px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${f.label}</button>`)}
    </div>
    ${when(v.exportView.notBusy, () => html`
      <button onClick=${v.exportView.build} style="background:#1B7F3B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">สร้างไฟล์ Excel</button>`)}
    ${when(v.exportView.msg, () => html`<div style="font-size:13px;font-weight:700;color:${v.exportView.msgColor}">${v.exportView.msg}</div>`)}
    ${when(v.exportView.ready, () => html`
      <div style="display:grid;grid-template-columns:${v.exportView.canShare ? '1fr 1fr' : '1fr'};gap:8px">
        ${when(v.exportView.canShare, () => html`
        <button onClick=${v.exportView.share} style="background:#0C2340;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">แชร์ไฟล์ (LINE, อีเมล ฯลฯ)</button>`)}
        <button onClick=${v.exportView.save} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">บันทึกไฟล์</button>
      </div>`)}
  </div>
  ${when(v.scansView.done, () => html`<div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.scansView.done}</div>`)}
  <div style="font-size:13px;color:#13233B">แตะรายการเพื่อดูรายงาน ระบบจะบันทึกรูปรายงานลงเครื่องให้ทันที</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px">
    ${each(v.scansView.filters, f => html`
      <button onClick=${f.pick} style="background:${f.bg};color:${f.fg};border:1px solid #0C2340;border-radius:99px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${f.label}</button>`)}
  </div>
  ${when(v.scansView.loading, () => html`<div style="font-size:14px;color:#5B6B85">กำลังโหลด…</div>`)}
  ${when(v.scansView.error, () => html`<div style=${S_ERR}>${v.scansView.error}</div>`)}
  ${each(v.scansView.list, x => html`
    <button onClick=${x.open} style="border:1px solid rgba(12,35,64,.12);border-left:5px solid ${x.color};background:#fff;border-radius:4px;padding:11px 12px;display:flex;flex-direction:column;gap:4px;text-align:left;cursor:pointer;box-shadow:0 4px 16px rgba(12,35,64,.06)">
      <div style="display:flex;justify-content:space-between;gap:8px;width:100%"><span style="font-family:'JetBrains Mono',monospace;font-weight:700;font-size:16px;color:#0C2340">${x.serial}</span><span style="font-family:'JetBrains Mono',monospace;font-size:12px;color:#5B6B85">${x.datetime}</span></div>
      <div style="font-weight:800;color:${x.color};font-size:15px">${x.result}</div>
      <div style="font-size:13px;color:#13233B">${x.unit}</div>
      ${when(x.hasTags, () => html`<div style="font-size:13px;font-weight:700;color:#B3261E">${x.tags}</div>`)}
      ${when(x.plateOk, () => html`<div style="font-size:13px;font-weight:700;color:#1B7F3B">${x.plateOk}</div>`)}
      <div style="font-size:12px;color:#5B6B85">${x.by}</div>
    </button>`)}
  ${when(v.scansView.empty, () => html`<div style="font-size:14px;color:#5B6B85">— ยังไม่มีรายการ</div>`)}
</div>`)}

${when(v.isReport, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.reportView.back} style=${S_BACK}>← กลับ</button>
  ${when(v.reportView.loading, () => html`<div style="font-size:14px;color:#5B6B85">กำลังสร้างรายงาน…</div>`)}
  ${when(v.reportView.error, () => html`<div style=${S_ERR}>${v.reportView.error}</div>`)}
  ${when(v.reportView.saved, () => html`
    <div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.reportView.saved}</div>`)}
  ${when(v.reportView.edDone, () => html`
    <div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.reportView.edDone}</div>`)}
  ${when(v.reportView.img && v.reportView.edit, () => html`<${EditBox} e=${v.reportView.edit} />`)}
  ${when(v.reportView.img, () => html`
    <div style="display:flex;flex-direction:column;gap:8px">
      ${when(v.reportView.canShare, () => html`
      <button onClick=${v.reportView.share} style="background:#1B7F3B;color:#fff;border:0;border-radius:4px;padding:14px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px">บันทึกลงรูปภาพ</button>`)}
      <button onClick=${v.reportView.save} style="background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">บันทึกเป็นไฟล์</button>
      <div style="font-size:13px;color:#5B6B85">${v.reportView.hint}</div>
    </div>
    ${each(v.reportView.vios, x => html`
      <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-left:5px solid #B3261E;border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:8px">
        <div style="font-size:14px;font-weight:800;color:#0C2340">เปลี่ยนรูปของ ${x.id} · ${x.type}</div>
        <div style="font-size:12px;color:#5B6B85">รูปที่เลือกจะแทนรูปเดิมทั้งหมด (${x.count} รูป) เลือกได้ 1 ถึง 6 รูป แนะนำ 2 รูป</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <label style="display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px 6px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px;box-sizing:border-box">
            เลือกจากคลังภาพ<input type="file" accept="image/*" multiple onChange=${x.pick} style="display:none" /></label>
          <label style="display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:10px 6px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px;box-sizing:border-box">
            ถ่ายรูปใหม่<input type="file" accept="image/*" capture="environment" multiple onChange=${x.pick} style="display:none" /></label>
        </div>
        ${when(x.msg, () => html`<div style="font-size:13px;font-weight:700;color:${x.msgColor}">${x.msg}</div>`)}
      </div>`)}
    <img src=${v.reportView.img} alt="รายงานการสแกน" style="width:100%;border-radius:4px;border:1px solid rgba(12,35,64,.16);background:#fff;-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto" />
  `)}
  ${when(v.reportView.rm, () => html`<${RemoveBox} r=${v.reportView.rm} />`)}
</div>`)}

${when(v.isChecks, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.back} style=${S_BACK}>← กลับ</button>
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#1B7F3B">PLATE CHECKS</div>
      <div style="font-size:22px;font-weight:800;color:#0C2340">รายการ<span style="color:#E8762B">ตรวจทะเบียนรถ</span></div>
      <div style="font-size:13px;color:#5B6B85">${v.checksView.summary}</div>
    </div>
    <${Pet} p=${cast.history} height=${76} />
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:8px">
    ${each(v.checksView.filters, f => html`
      <button onClick=${f.pick} style="background:${f.bg};color:${f.fg};border:1px solid #0C2340;border-radius:99px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${f.label}</button>`)}
  </div>
  ${when(v.checksView.loading, () => html`<div style="font-size:14px;color:#5B6B85">กำลังโหลด…</div>`)}
  ${when(v.checksView.error, () => html`<div style=${S_ERR}>${v.checksView.error}</div>`)}
  ${when(v.checksView.done, () => html`<div style="background:#E4F4E8;border-left:5px solid #1B7F3B;border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:#145A2B">${v.checksView.done}</div>`)}
  ${each(v.checksView.list, x => html`
    <div style="border:1px solid rgba(12,35,64,.12);border-left:5px solid ${x.color};background:#fff;border-radius:4px;padding:11px 12px;display:flex;flex-direction:column;gap:4px;box-shadow:0 4px 16px rgba(12,35,64,.06)">
      <div style="display:flex;justify-content:space-between;gap:8px"><button onClick=${x.open} style="background:transparent;border:0;padding:0;font-family:'JetBrains Mono',monospace;font-weight:700;font-size:16px;color:#0C2340;text-decoration:underline;cursor:pointer">${x.serial}</button><span style="font-family:'JetBrains Mono',monospace;font-size:12px;color:#5B6B85">${x.datetime}</span></div>
      <div style="font-weight:800;color:${x.color};font-size:15px">${x.result}</div>
      <div style="font-size:13px;color:#13233B">${x.unit}</div>
      <div style="font-size:13px;color:#13233B">ทะเบียนที่ลงไว้ <span style="font-family:'JetBrains Mono',monospace;font-weight:700">${x.registered}</span></div>
      ${when(x.seen, () => html`<div style="font-size:13px;color:#B3261E">ทะเบียนที่พบ <span style="font-family:'JetBrains Mono',monospace;font-weight:700">${x.seen}</span></div>`)}
      <div style="font-size:12px;color:#5B6B85">${x.by}</div>
      ${when(x.photoBtns.length, () => html`
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${each(x.photoBtns, b => html`<button onClick=${b.show} style="background:#fff;border:1px solid #0C2340;border-radius:99px;padding:4px 12px;font-size:12px;font-weight:700;color:#0C2340;cursor:pointer;min-height:30px">${b.label}</button>`)}
        </div>`)}
      ${when(x.photos.length, () => html`
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          ${each(x.photos, src => html`<img src=${src} alt="รูปถ่าย" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.16)" />`)}
        </div>`)}
      ${when(x.edit, () => html`<button onClick=${x.edit} style="align-self:flex-start;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:6px 12px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">แก้ไข</button>`)}
      ${when(x.rm, () => html`<${RemoveBox} r=${x.rm} />`)}
    </div>`)}
  ${when(v.checksView.empty, () => html`<div style="font-size:14px;color:#5B6B85">— ยังไม่มีรายการ</div>`)}
</div>`)}

${when(v.isHistory, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.back} style=${S_BACK}>← กลับ</button>
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">VIOLATIONS · ${v.histTotal}</div>
      <div style="font-size:22px;font-weight:800;color:#0C2340">ประวัติ<span style="color:#E8762B">การกระทำผิด</span></div>
    </div>
    <${Pet} p=${cast.history} height=${76} />
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:8px">
    ${each(v.histFilters, f => html`
      <button onClick=${f.pick} style="background:${f.bg};color:${f.fg};border:1px solid #0C2340;border-radius:99px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;min-height:34px">${f.label}</button>`)}
  </div>
  <select value=${v.histType} onChange=${v.setHistType} style="font-size:15px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:46px;width:100%;box-sizing:border-box">
    ${(v.histTypes || []).map(t => html`<option key=${t.value} value=${t.value}>${t.label}</option>`)}
  </select>
  ${each(v.histList, x => html`
    <button onClick=${x.open} style="border:1px solid rgba(12,35,64,.12);border-left:5px solid ${x.color};background:#fff;border-radius:4px;padding:11px 12px;display:flex;flex-direction:column;gap:4px;text-align:left;cursor:pointer;box-shadow:0 4px 16px rgba(12,35,64,.06)">
      <div style="display:flex;justify-content:space-between;gap:8px;width:100%"><span style="font-family:'JetBrains Mono',monospace;font-weight:700;color:#0C2340">${x.serial}</span><span style="font-family:'JetBrains Mono',monospace;font-size:12px;color:#5B6B85">${x.datetime}</span></div>
      <div style="font-weight:800;color:#0C2340;font-size:15px;line-height:1.35">${x.type}</div>
      <div style="font-size:13px;color:#13233B">${x.line}</div>
      <div style="font-size:12px;font-weight:700;color:${x.color}">${x.state}</div>
    </button>`)}
  ${when(v.histEmpty, () => html`<div style="font-size:14px;color:#5B6B85">— ไม่มีรายการ</div>`)}
</div>`)}

${when(v.isUsers, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.back} style=${S_BACK}>← กลับ</button>
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">USERS · OFFICE ONLY</div>
      <div style="font-size:22px;font-weight:800;color:#0C2340">จัดการ<span style="color:#E8762B">ผู้ใช้</span></div>
    </div>
    <${Pet} p=${cast.users} height=${76} />
  </div>
  ${when(v.invite, () => html`
    <div style="background:#0C2340;border-left:6px solid #E8762B;border-radius:5px;padding:16px;display:flex;flex-direction:column;gap:12px;color:#fff;align-items:center;text-align:center">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#E8762B">${v.invite.kind}</div>
      <div style="font-weight:800;font-size:17px">${v.invite.name} · ${v.invite.roleTh}</div>
      <div style="background:#fff;border-radius:4px;padding:10px;line-height:0"><img src=${v.invite.qr} alt="QR" style="width:180px;height:180px;image-rendering:pixelated" /></div>
      <div style="font-size:13px;color:rgba(255,255,255,.8);line-height:1.5">ให้ผู้ใช้ใหม่สแกน QR นี้ หรือส่งลิงก์ให้ทาง LINE<br />แล้วตั้ง PIN 4 หลักด้วยตนเอง</div>
      <div style="font-family:'JetBrains Mono',monospace;font-size:28px;font-weight:700;letter-spacing:.2em;color:#fff">${v.invite.code}</div>
      <div style="font-size:12px;color:rgba(255,255,255,.7)">ใช้ได้ครั้งเดียว · หมดอายุ ${v.invite.expires}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%">
        <button onClick=${v.shareInvite} style="background:#E8762B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:14px;cursor:pointer;min-height:46px">ส่งทาง LINE / แชร์</button>
        <button onClick=${v.copyInvite} style="background:transparent;color:#fff;border:1px solid rgba(255,255,255,.4);border-radius:4px;padding:12px;font-weight:700;font-size:14px;cursor:pointer;min-height:46px">${v.copyLabel}</button>
      </div>
      <button onClick=${v.closeInvite} style="background:transparent;border:0;color:rgba(255,255,255,.75);font-size:13px;text-decoration:underline;cursor:pointer;min-height:32px">เสร็จแล้ว</button>
    </div>`)}
  ${when(v.usersMsg, () => html`
    <div style="background:${v.usersMsg.bg};border-left:5px solid ${v.usersMsg.fg};border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:${v.usersMsg.fg}">${v.usersMsg.text}</div>`)}
  <div style="background:#0C2340;border-left:6px solid #E8762B;border-radius:5px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;color:#fff">
    <span style="font-size:12px;color:rgba(255,255,255,.75)">PIN ของท่าน (${v.userLabel}) — ใช้ยืนยันทุกการเปลี่ยนแปลงในหน้านี้</span>
    <input type="password" inputMode="numeric" maxLength=${4} value=${v.uf.my_pin || ''} onChange=${v.setU.my_pin} placeholder="••••" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:20px;letter-spacing:.4em;text-align:center;padding:8px;border:1px solid rgba(255,255,255,.3);border-radius:4px;background:rgba(255,255,255,.08);color:#fff;min-height:46px" />
  </div>
  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:10px">
    <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">INVITE NEW USER</div>
    <input value=${v.uf.name || ''} onChange=${v.setU.name} placeholder="ชื่อ-สกุล" style=${S_FIELD} />
    <select value=${v.uf.role || 'guard'} onChange=${v.setU.role} style=${S_FIELD}>
      <option value="guard">รปภ.</option><option value="office">สำนักงานนิติฯ</option><option value="committee">กรรมการ</option>
    </select>
    <button onClick=${v.submitUser} disabled=${v.uBusy} class="hov-accent" style="background:#E8762B;color:#fff;border:0;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px">${v.uSubmitLabel}</button>
  </div>
  <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-radius:4px;overflow:hidden">
    ${each(v.userList, u => html`
      <div style="display:flex;align-items:center;gap:8px;padding:11px 14px;border-bottom:1px dashed rgba(12,35,64,.14);opacity:${u.op}">
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;color:#0C2340;font-size:15px">${u.name}</div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#5B6B85">${u.user_id} · ${u.roleTh}</div>
          <div style="font-size:12px;font-weight:700;color:${u.stateColor}">${u.stateTh}</div>
        </div>
        <button onClick=${u.reset} style="background:#0C2340;color:#fff;border:0;border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px;white-space:nowrap">${u.resetLabel}</button>
        <button onClick=${u.toggle} style="background:#fff;color:#0C2340;border:1px solid rgba(12,35,64,.3);border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:32px">${u.toggleLabel}</button>
      </div>`)}
    ${when(v.usersEmpty, () => html`<div style="padding:14px;font-size:14px;color:#5B6B85">${v.usersEmptyText}</div>`)}
  </div>
  <div style="font-size:12px;color:#5B6B85;line-height:1.5">ผู้ใช้ตั้ง PIN เองผ่านคำเชิญ — สำนักงานไม่ทราบ PIN ของผู้อื่น · ลืม PIN ให้กด "รีเซ็ต PIN" แล้วส่งคำเชิญใหม่ · ทุกรายการถูกบันทึกในแท็บ Access</div>
</div>`)}

${when(v.isEdit, () => html`
<div style="padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;flex:1">
  <button onClick=${v.backToRecord} style=${S_BACK}>← กลับ</button>
  <div style="display:flex;align-items:flex-end;gap:12px">
    <div style="flex:1;min-width:0">
      <div style="font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.14em;color:#E8762B">${v.editEyebrow}</div>
      <div style="font-size:22px;font-weight:800;color:#0C2340"><span style="font-family:'JetBrains Mono',monospace">${v.rec.serial}</span> · ${v.editTitle}</div>
    </div>
    <${Pet} p=${cast.edit} height=${76} />
  </div>
  <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:#5B6B85">
    <span style="width:8px;height:8px;border-radius:99px;background:${v.scriptColor};flex-shrink:0"></span>${v.scriptText}
  </div>
  ${when(v.quickForm, () => html`
    <div style="background:#FDECEA;border-left:6px solid #B3261E;border-radius:5px;padding:14px;display:flex;flex-direction:column;gap:10px">
      ${when(v.quickForm.label, () => html`<div style="font-weight:800;font-size:17px;color:#B3261E">${v.quickForm.label}</div>`)}
      ${when(v.quickForm.photoNote, () => html`<div style="font-size:14px;font-weight:700;color:${v.quickForm.photoColor}">${v.quickForm.photoNote}</div>`)}
      ${when(v.quickForm.plate, () => html`
        <div style="font-size:13px;color:#13233B">ทะเบียนที่ลงไว้: <span style="font-family:'JetBrains Mono',monospace;font-weight:800">${v.quickForm.registered}</span></div>
        <label style="display:flex;flex-direction:column;gap:4px">
          <span style="font-size:12px;color:#5B6B85">ทะเบียนที่เห็นบนรถ</span>
          <input value=${v.quickForm.seenPlate} onInput=${v.quickForm.setSeen} placeholder="เช่น 1กข 1234" style="font-size:18px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#fff;color:#0C2340;min-height:48px;font-family:'JetBrains Mono',monospace" />
        </label>
        ${when(v.quickForm.verdict, () => html`<div data-plate-verdict style="font-size:14px;font-weight:800;color:${v.quickForm.verdictColor}">${v.quickForm.verdict}</div>`)}
        <button onClick=${v.quickForm.toggleNone} role="checkbox" aria-checked=${v.quickForm.seenNone ? 'true' : 'false'} data-seen-none style="display:flex;align-items:center;gap:8px;background:transparent;border:0;padding:4px 0;cursor:pointer;color:#0C2340;font-size:14px;text-align:left">
          <span style="width:22px;height:22px;border:2px solid #0C2340;border-radius:4px;display:flex;align-items:center;justify-content:center;background:${v.quickForm.seenNone ? '#0C2340' : '#fff'};color:#fff;font-weight:800">${v.quickForm.seenNone ? '✓' : ''}</span>
          ${v.quickForm.noneLabel || 'มองไม่เห็นทะเบียน (ถูกบังหรือไม่มีแผ่นทะเบียน)'}
        </button>
        ${when(v.quickForm.vehicle, () => html`
          <div data-vehicle-pick style="display:flex;flex-direction:column;gap:8px">
            <div style="font-size:12px;color:#5B6B85">ประเภทรถ</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">${each(v.quickForm.vehicle.kinds, k => html`
              <button onClick=${k.pick} data-kind=${k.label} aria-pressed=${k.on ? 'true' : 'false'} style="background:${k.on ? '#0C2340' : '#fff'};color:${k.on ? '#fff' : '#0C2340'};border:1px solid #0C2340;border-radius:99px;padding:8px 14px;font-size:15px;font-weight:700;cursor:pointer;min-height:44px">${k.label}</button>`)}</div>
            <div style="font-size:12px;color:#5B6B85">สีรถ</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">${each(v.quickForm.vehicle.colors, c => html`
              <button onClick=${c.pick} data-color=${c.label} aria-pressed=${c.on ? 'true' : 'false'} style="background:${c.on ? '#0C2340' : '#fff'};color:${c.on ? '#fff' : '#0C2340'};border:1px solid #0C2340;border-radius:99px;padding:6px 12px;font-size:14px;font-weight:700;cursor:pointer;min-height:40px">${c.label}</button>`)}</div>
            <div style="font-size:12px;color:#5B6B85">${v.quickForm.vehicle.note}</div>
          </div>`)}
        ${when(v.quickForm.need, () => html`<div style="font-size:13px;font-weight:700;color:#B3261E">${v.quickForm.need}</div>`)}`)}
    </div>`)}
  ${each(v.sections, sec => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #0C2340;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:12px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">${sec.title}</div>
      ${each(sec.fields, f => html`
        <label style="display:flex;flex-direction:column;gap:4px">
          <span style="font-size:12px;color:#5B6B85">${f.label}</span>
          ${when(f.isSelect, () => html`
            <select value=${f.value} onChange=${f.set} style="font-size:16px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:48px">
              ${(f.options || []).map(o => html`<option key=${o} value=${o}>${o}</option>`)}
            </select>`)}
          ${when(f.isText, () => html`
            <input value=${f.value} onChange=${f.set} placeholder=${f.ph} inputMode=${f.mode} style="font-size:16px;padding:10px 12px;border:1px solid rgba(12,35,64,.3);border-radius:4px;background:#F7F8FB;color:#0C2340;min-height:48px;font-family:${f.font}" />`)}
        </label>`)}
    </div>`)}
  ${when(v.isTagEdit, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:10px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">PHOTO</div>
      <div style="font-size:13px;color:#13233B">${v.photoReq}ถ่ายด้านหน้าหรือด้านหลังรถ ให้เห็นป้ายทะเบียนชัดเจน</div>
      ${when(v.photoPreview, () => html`
        <img src=${v.photoPreview} alt="รูปรถ" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.16)" />`)}
      <label style="display:flex;align-items:center;justify-content:center;gap:8px;background:#0C2340;color:#fff;border-radius:4px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px;box-sizing:border-box">
        ${I('cctv', 18, { color: '#fff', stroke: 2 })}${v.photoBtn}
        <input type="file" accept="image/*" capture="environment" onChange=${v.onPhoto} style="display:none" />
      </label>
    </div>`)}
  ${when(v.isVioNew, () => html`
    <div style="background:#fff;border:1px solid rgba(12,35,64,.16);border-top:4px solid #E8762B;border-radius:4px;padding:14px;display:flex;flex-direction:column;gap:10px">
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.14em;color:#5B6B85">PHOTOS</div>
      <div style="font-size:13px;font-weight:700;color:${v.vioPhotoColor}">${v.vioPhotoNote}</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">
        ${each(v.vioPhotos, p => html`
          <div style="position:relative"><img src=${p.src} alt="รูปเหตุการณ์" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:4px;border:1px solid rgba(12,35,64,.16)" />
            <button onClick=${p.remove} aria-label="ลบรูป" style="position:absolute;top:4px;right:4px;width:28px;height:28px;border-radius:99px;border:0;background:rgba(12,35,64,.8);color:#fff;font-size:16px;cursor:pointer">×</button></div>`)}
      </div>
      ${when(v.canAddVioPhoto, () => html`
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <label style="display:flex;align-items:center;justify-content:center;gap:8px;background:#0C2340;color:#fff;border-radius:4px;padding:12px 6px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px;box-sizing:border-box">
          ${I('cctv', 18, { color: '#fff', stroke: 2 })}ถ่ายรูป
          <input type="file" accept="image/*" capture="environment" multiple onChange=${v.onVioPhoto} style="display:none" />
        </label>
        <label style="display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;color:#0C2340;border:1px solid #0C2340;border-radius:4px;padding:12px 6px;font-weight:800;font-size:15px;cursor:pointer;min-height:48px;box-sizing:border-box">
          เลือกจากคลังภาพ
          <input type="file" accept="image/*" multiple onChange=${v.onVioPhoto} style="display:none" />
        </label>
      </div>
      <div style="font-size:12px;color:#5B6B85">แตะ × บนรูปเพื่อลบ แล้วถ่ายใหม่หรือเลือกรูปอื่นแทนได้</div>`)}
      ${when(v.keepVio, () => html`
        <button data-keep-photos onClick=${v.keepVio.go} style="display:flex;align-items:center;justify-content:center;gap:8px;background:${v.keepVio.done ? '#E4F4E8' : '#fff'};color:${v.keepVio.done ? '#145A2B' : '#0C2340'};border:1px solid ${v.keepVio.done ? '#1B7F3B' : '#0C2340'};border-radius:4px;padding:10px;font-weight:800;font-size:14px;cursor:pointer;min-height:44px">
          ${I('download', 18, { stroke: 2 })}${v.keepVio.label}
        </button>
        <div style="font-size:12px;color:#5B6B85">${v.keepVio.note}</div>`)}
    </div>`)}
  <div style="background:#0C2340;border-left:6px solid #E8762B;border-radius:5px;padding:14px;display:flex;flex-direction:column;gap:12px;color:#fff">
    <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer">
      <input type="checkbox" checked=${v.confirmChecked} onChange=${v.toggleConfirm} style="width:22px;height:22px;margin:2px 0 0;accent-color:#E8762B;flex-shrink:0" />
      <span style="font-size:14px;line-height:1.5">ข้าพเจ้าได้ตรวจสอบแล้วว่าข้อมูลข้างต้นถูกต้องตามความรู้และเอกสารที่ได้รับ และรับทราบว่าการแก้ไขจะถูกบันทึกพร้อมชื่อผู้แก้ไขและเวลา</span>
    </label>
    <div style="display:flex;flex-direction:column;gap:6px">
      <span style="font-size:12px;color:rgba(255,255,255,.75)">ยืนยันรหัส PIN ${v.roleLabel} อีกครั้ง</span>
      <input type="password" inputMode="numeric" maxLength=${4} value=${v.confirmPin} onChange=${v.setConfirmPin} placeholder="••••" style="width:100%;min-width:0;box-sizing:border-box;font-family:'JetBrains Mono',monospace;font-size:22px;letter-spacing:.4em;text-align:center;padding:8px;border:1px solid rgba(255,255,255,.3);border-radius:4px;background:rgba(255,255,255,.08);color:#fff;min-height:48px" />
    </div>
  </div>
  ${when(v.saveMsg, () => html`
    <div style="background:${v.saveMsg.bg};border-left:5px solid ${v.saveMsg.fg};border-radius:4px;padding:10px 12px;font-size:14px;font-weight:700;color:${v.saveMsg.fg}">${v.saveMsg.text}</div>`)}
  <button onClick=${v.save} disabled=${v.saveDisabled} class="hov-accent" style="display:flex;align-items:center;justify-content:center;gap:8px;background:#E8762B;color:#fff;border:0;border-radius:4px;padding:14px;font-weight:800;font-size:16px;cursor:pointer;min-height:52px;opacity:${v.saveOpacity}">${v.saveLabel}</button>
</div>`)}

${when(v.plateCam, () => html`
<div style="position:fixed;inset:0;z-index:60;background:#000;display:flex;flex-direction:column">
  <div style="position:relative;flex:1;overflow:hidden">
    <video ref=${v.plateCam.ref} autoplay muted playsinline style="width:100%;height:100%;object-fit:cover"></video>
    <div ref=${v.plateCam.frameRef} style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(84%, ${Math.round(62 * v.plateCam.aspect)}vh);aspect-ratio:${v.plateCam.aspect};border:4px solid #E8762B;border-radius:10px;box-shadow:0 0 0 2000px rgba(0,0,0,.55)">
      <div style="position:absolute;left:-4px;top:-4px;width:26px;height:26px;border-left:6px solid #fff;border-top:6px solid #fff;border-top-left-radius:10px"></div>
      <div style="position:absolute;right:-4px;top:-4px;width:26px;height:26px;border-right:6px solid #fff;border-top:6px solid #fff;border-top-right-radius:10px"></div>
      <div style="position:absolute;left:-4px;bottom:-4px;width:26px;height:26px;border-left:6px solid #fff;border-bottom:6px solid #fff;border-bottom-left-radius:10px"></div>
      <div style="position:absolute;right:-4px;bottom:-4px;width:26px;height:26px;border-right:6px solid #fff;border-bottom:6px solid #fff;border-bottom-right-radius:10px"></div>
      <div style="position:absolute;left:0;right:0;top:100%;margin-top:10px;text-align:center;color:#fff;font-weight:700;font-size:14px;text-shadow:0 1px 3px #000">อ่านเฉพาะในกรอบ · ให้ป้ายทะเบียนเต็มกรอบ</div>
    </div>
    <div style="position:absolute;left:0;right:0;top:16px;text-align:center;color:#fff;font-weight:800;font-size:17px;padding:0 16px;text-shadow:0 1px 3px #000">${v.plateCam.msg}</div>
  </div>
  <div style="display:flex;gap:10px;padding:12px 14px 22px;background:#0C2340">
    ${when(v.plateCam.snap, () => html`<button onClick=${v.plateCam.snap} style="flex:1.4;background:#E8762B;color:#fff;border:0;border-radius:6px;font-weight:800;font-size:17px;min-height:52px;cursor:pointer">ถ่าย</button>`)}
    ${when(v.plateCam.canTorch, () => html`<button onClick=${v.plateCam.torch} style="flex:1;background:#fff;color:#0C2340;border:0;border-radius:6px;font-weight:800;font-size:15px;min-height:52px;cursor:pointer">${v.plateCam.torchLabel}</button>`)}
    <label style="flex:1;display:flex;align-items:center;justify-content:center;background:#fff;color:#0C2340;border-radius:6px;font-weight:800;font-size:15px;min-height:52px;cursor:pointer;text-align:center">
      ถ่ายรูปแทน
      <input type="file" accept="image/*" capture="environment" onChange=${v.plateCam.onPhoto} style="display:none" />
    </label>
    <button onClick=${v.plateCam.close} style="flex:1;background:none;color:#fff;border:1px solid #fff;border-radius:6px;font-weight:800;font-size:15px;min-height:52px;cursor:pointer">ยกเลิก</button>
  </div>
</div>`)}
</div>`;
}
