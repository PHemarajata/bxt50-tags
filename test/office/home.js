// Home page of the office portal (P, 18 Dec 2026: "a home page with only buttons with graphics and maybe dashboard
// above or below the buttons. clicking into the buttons show more options of tasks").
// The portal opens here after sign-in. On it: a small search box, the งานวันนี้ figures that ask for action, and five
// big picture tiles, one per group. A tile opens its group page (#group=office), which lists the group's jobs as tiles.
// A job tile opens its step form or its page. Finishing or cancelling a step form goes back to the group page.
// Every job is a step form (P, 18 Dec 2026, after build 65: "no save button, we don't have province info, forms are
// confusing with the one line, what do we put in the box?"). One question per screen, each box says what to type
// with an example under it, and the last screen says in one sentence what will be saved and what the guard will see,
// with one big save button. No province anywhere in the step forms, the office does not have it.
// The forms save with the same script actions as the unit page (updateUnit, updateTag, savePlate, saveOpenItem) and
// keep every check it has: plate needed unless ป้ายแดง (A6), plate warnings, tenant ป้าย end with the lease (A8),
// the ค่าส่วนกลาง step said in plain words (A10), and the script's own order (a ป้าย out of use before the unit changes).
// desk.js passes in its own helpers, as with office/photos.js, and owns the navigation (Back, history, the PIN box).
// The committee sees the tiles, the search and the figures. The job tiles that change data are greyed, office only.
const { useState, useMemo, useEffect } = React;

const norm = s => String(s || '').toLowerCase().replace(/[\s·\-.]/g, '');
const phoneOk = p => /^0\d{8,9}$/.test(String(p || '').replace(/\D/g, ''));
const lettersOk = s => /^\d?[ก-ฮ]{1,3}$/.test(String(s || '').replace(/\s/g, ''));
const numberOk = s => /^\d{1,4}$/.test(String(s || '').trim());
const filled = v => String(v || '').trim() !== '';
// Statuses the guard phone treats as off the car (app/registry.js), the rest of a unit in arrears read ระงับสิทธิ์จอด.
const ON_CAR_OFF = ['', 'ยังไม่ออก', 'สูญหาย', 'ยกเลิก', 'คืนแล้ว'];
const onCar = t => ON_CAR_OFF.indexOf(String(t.tag_status || '').trim()) < 0;
const PAID = 'ชำระปกติ';
const CHASE = 'ตามคืนป้าย';
// The return is a mark on a ยกเลิก ป้าย, not a status (field clean-up step 4, P: "ยกเลิก is a status, คืนแล้ว is an
// action that may or may not follow ยกเลิก"). The script closes the unit's open ตามคืนป้าย follow-up when it is set.
const CANCELLED = 'ยกเลิก';
const returned = t => filled(t.returned_on) || String(t.tag_status || '').trim() === 'คืนแล้ว';
const PLATE_GONE = 'เลิกใช้แล้ว';
const addNote = (old, line, sep) => [String(old || '').trim(), line].filter(Boolean).join(sep);

// Job names, for the buttons and the breadcrumb.
export const JOB_TITLES = { issue: 'ออกป้ายใหม่', handover: 'มอบป้ายที่รอรับ', movein: 'ผู้เช่าย้ายเข้า', renew: 'ต่อสัญญาเช่า', moveout: 'ผู้เช่าย้ายออก',
  car: 'เปลี่ยนรถ', lost: 'ป้ายหาย', return: 'คืนป้าย', sold: 'ขายห้อง', arrears: 'ค้างชำระ', paid: 'ชำระแล้ว' };

// The five groups and their tiles (P, 18 Dec 2026). A tile is [key, icon, opts]: job opens a step form, or the ป้ายส้ม
// form, tab a page (blank: with no unit chosen). office: greyed for the committee. portal: only with script v5, as the
// menu. sub: a two to four word grey line. Icons are Lucide glyphs in app/icons.js.
export const GROUPS = [
  ['office', 'บริการหน้าเคาน์เตอร์', 'users', [
    ['issue', 'key-round', { job: 1, sub: 'รถเจ้าของร่วม' }], ['handover', 'hand-helping', { job: 1, sub: 'มารับป้าย' }],
    ['movein', 'user-round-plus', { job: 1, sub: 'บันทึกผู้เช่า' }], ['renew', 'calendar-clock', { job: 1, sub: 'เลื่อนวันสิ้นสุด' }],
    ['moveout', 'user-round-minus', { job: 1, sub: 'คืนป้ายผู้เช่า' }], ['car', 'car', { job: 1, sub: 'ทะเบียนใหม่' }],
    ['lost', 'search-x', { job: 1, sub: 'หายหรือชำรุด' }], ['return', 'undo-2', { job: 1, sub: 'เลิกใช้ป้าย' }],
    ['or', 'bike', { or: 1, office: 1, label: 'ป้ายส้ม', sub: 'มอเตอร์ไซค์คันที่ 2' }], ['sold', 'handshake', { job: 1, sub: 'เจ้าของใหม่' }]]],
  ['money', 'การชำระเงิน', 'wallet', [
    ['arrears', 'badge-alert', { job: 1, sub: 'ระงับป้ายของห้อง' }], ['paid', 'badge-check', { job: 1, sub: 'ยกเลิกการระงับ' }],
    ['fines', 'receipt', { tab: 'fines', label: 'ค่าปรับนิติ', sub: 'นิติฯ ทำผิดพลาด' }]]],
  ['guard', 'รายงาน รปภ.', 'cctv', [
    ['vios', 'triangle-alert', { tab: 'vios', label: 'ความผิด' }], ['items', 'list-todo', { tab: 'items', label: 'งานติดตาม' }],
    ['day', 'calendar-days', { tab: 'day', label: 'สรุปประจำวัน' }]]],
  ['reg', 'จัดการข้อมูลทะเบียนและป้าย', 'clipboard-list', [
    ['units', 'building-2', { tab: 'units', label: 'ห้องและป้าย' }], ['fix', 'file-pen-line', { tab: 'fix', label: 'ข้อมูลที่ต้องแก้' }],
    ['wrong', 'pencil', { tab: 'units', blank: 1, office: 1, label: 'แก้รายการที่บันทึกผิด' }], ['serials', 'square-plus', { tab: 'tags', office: 1, label: 'เพิ่มเลขป้าย' }],
    ['tags', 'tags', { tab: 'tags', label: 'ป้ายทั้งหมด' }], ['plates', 'history', { tab: 'plates', label: 'ทะเบียนรถในประวัติ' }]]],
  ['sys', 'ตั้งค่าระบบ', 'settings', [
    ['users', 'key-round', { tab: 'users', office: 1, label: 'ผู้ใช้งาน', sub: 'เพิ่ม รีเซ็ต PIN ระงับ' }], ['backup', 'database-backup', { tab: 'backup', label: 'สำรองข้อมูล' }], ['letters', 'type', { tab: 'letters', label: 'ตัวอักษรที่สอน' }],
    ['photos', 'images', { tab: 'photos', label: 'คลังรูป' }], ['scans', 'scan-line', { tab: 'scans', label: 'ประวัติการสแกน' }],
    ['log', 'file-clock', { tab: 'log', label: 'ประวัติการแก้ไข', portal: 1 }], ['removed', 'trash-2', { tab: 'removed', label: 'รายการที่ลบ', portal: 1 }]]]];
export const GROUP_TITLES = Object.fromEntries(GROUPS.map(([g, title]) => [g, title]));
// The group a step form belongs to, for the way back from it.
export const groupOf = job => (GROUPS.find(([, , , tiles]) => tiles.some(([k, , o]) => k === job && o.job)) || [null])[0];

export function makeHome(h) {
  const { Icon, html, call, errText, unitLabel, Msg, Field, PlateWarn, plateOk, plateWarnings, held, type, TYPE_TH, pillCls, scanWhen, scanResult, scanTone,
    phoneDate, thaiShort, today, useDirty, ownerName, tenantName, houseNo, roomSort, ARREARS, OWNER, TENANT, tagYear, cleanLetters, cleanNumber } = h;
  const yearEnd = () => '31 ธ.ค. ' + String(+(tagYear || 2570)).slice(2);
  const tagsOf = (data, room) => room ? data.tags.filter(x => x.room_no === room).sort((a, b) => (held(b) - held(a)) || a.serial.localeCompare(b.serial)) : [];
  const plateOf = t => [t.plate_letters, t.plate_number].filter(Boolean).join(' ') || (t.plate_temporary === 'ใช่' ? 'ป้ายแดง' : 'ยังไม่มีทะเบียน');
  const midnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  // What the guard phone shows for a ป้าย, the same order as app/registry.js and app/logic.js (status()).
  function guardSees(t, u, st) {
    st = String(st == null ? t.tag_status : st).trim();
    if (u && u.common_fee_status === ARREARS && ON_CAR_OFF.indexOf(st) < 0) return 'ระงับสิทธิ์จอด';
    if (st === 'รอรับ') return 'รอรับป้าย';
    if (!st || st === 'ยังไม่ออก') return 'ยังไม่ออกป้าย';
    if (st === 'สูญหาย') return 'แจ้งหาย';
    if (st === 'ยกเลิก') return 'ยกเลิกแล้ว';
    if (st === 'คืนแล้ว') return 'คืนป้ายแล้ว';
    const exp = phoneDate(t.expiry_date) || new Date(+(tagYear || 2570) - 543, 11, 31);
    const days = Math.round((exp - midnight()) / 86400000);
    return days < 0 ? 'ป้ายหมดอายุ' : days <= 30 ? 'ป้ายใกล้หมดอายุ' : 'ป้ายใช้ได้';
  }

  // Search over units: room, house number, ป้าย number, plate (on a ป้าย or in the plate history), name, phone.
  // Exact room, house number and ป้าย number come first.
  function searchUnits(data, q, keep) {
    const qn = norm(q).replace(/^ห้อง/, '');
    if (!qn) return [];
    const tagsBy = {}, platesBy = {};
    data.tags.forEach(t => { if (t.room_no) (tagsBy[t.room_no] = tagsBy[t.room_no] || []).push(t); });
    (data.plates || []).forEach(p => { (platesBy[p.room_no] = platesBy[p.room_no] || []).push(p); });
    const pk = p => norm((p.plate_letters || '') + (p.plate_number || '')) || norm(p.plate);
    const out = [];
    data.units.forEach(u => {
      if (keep && !keep(u)) return;
      const tags = (tagsBy[u.room_no] || []).slice().sort((a, b) => (held(b) - held(a)) || a.serial.localeCompare(b.serial));
      let s = 9;
      if (norm(u.room_no) === qn || norm(u.address_no) === qn || tags.some(t => norm(t.serial) === qn)) s = 0;
      else if (tags.some(t => pk(t) && pk(t).includes(qn))) s = 1;
      else if (norm(u.room_no).startsWith(qn) || norm(u.address_no).includes(qn) || tags.some(t => norm(t.serial).includes(qn))) s = 2;
      else if ((platesBy[u.room_no] || []).some(p => pk(p) && pk(p).includes(qn)) || [ownerName(u), tenantName(u), u.owner_phone, u.tenant_phone].some(x => x && norm(x).includes(qn))) s = 3;
      if (s < 9) out.push({ u, tags, s });
    });
    return out.sort((a, b) => a.s - b.s || houseNo(a.u.address_no) - houseNo(b.u.address_no) || roomSort(a.u, b.u));
  }
  // scans (the home search only): the last scan of each ป้าย in use, when and what came of it (P, 19 Dec 2026).
  const ScanLine = ({ t, x }) => html`<span class="hit-scan small" data-hit-scan=${t.serial}>${t.serial}: ${x
    ? html`สแกนล่าสุด ${scanWhen(x)} <span class=${'pill ' + scanTone(x)}>${scanResult(x) || '—'}</span>` : 'ยังไม่เคยสแกน'}</span>`;
  function UnitHits({ rows, onPick, sel, attr, max = 12, scans }) {
    return html`<div class="unit-hits">
      ${rows.slice(0, max).map(({ u, tags }) => html`<button type="button" key=${u.room_no} class=${'unit-hit' + (sel === u.room_no ? ' on' : '')} ...${{ [attr]: u.room_no }} onClick=${() => onPick(u.room_no)}>
        <b>${unitLabel(u)}</b><span class="hit-tags">${tags.length ? tags.map(t => html`<span class=${pillCls(t)}>${t.serial}</span>`) : html`<span class="small">ยังไม่มีป้าย</span>`}</span>
        <span class="small">${ownerName(u) || 'ไม่มีชื่อเจ้าของ'}${u.resident_type === TENANT ? ' · ผู้เช่า ' + (tenantName(u) || '—') : ''}${u.common_fee_status === ARREARS ? ' · ค้างชำระค่าส่วนกลาง' : ''}</span>${scans && tags.some(held) ? html`<span class="hit-scans">${tags.filter(held).map(t => html`<${ScanLine} t=${t} x=${scans[t.serial]} />`)}</span>` : ''}</button>`)}
      ${rows.length > max ? html`<div class="small">และอีก ${rows.length - max} ห้อง พิมพ์ให้ละเอียดขึ้น</div>` : ''}</div>`;
  }

  // ── Pieces of a step screen ──
  // A box with a label that says what to type, and an example under it.
  const Box = ({ label, eg, k, f, set, mono, clean, w, attr }) => html`<label class=${'f box ' + (w || '')}>${label}<input class=${mono ? 'mono' : ''} value=${f[k] ?? ''} ...${attr ? { [attr]: '' } : {}}
      onChange=${e => set({ ...f, [k]: clean ? clean(e.target.value) : e.target.value })} />${eg ? html`<span class="eg">${eg}</span>` : ''}</label>`;
  const Eg = ({ children }) => html`<p class="eg">${children}</p>`;
  // The unit search in every step form: "ห้องไหน?" with the example line, then the results.
  function UnitPick({ data, room, onPick, keep, none }) {
    const [q, setQ] = useState('');
    const rows = useMemo(() => searchUnits(data, q, keep), [data, q]);
    return html`<div class="unit-pick">
      <label class="f box ask-label">ห้องไหน?<input data-unit-pick-q value=${q} autofocus onChange=${e => setQ(e.target.value)} />
        <span class="eg">พิมพ์เลขห้อง เช่น 303 หรือบ้านเลขที่ เช่น 3/34</span></label>
      ${q.trim() ? rows.length ? html`<${UnitHits} rows=${rows} sel=${room} attr="data-unit-pick" onPick=${r => { setQ(''); onPick(r); }} />`
        : html`<p class="small" data-unit-pick-none>${none || 'ไม่พบห้องที่ตรงกับ'} "${q}"</p>` : ''}
    </div>`;
  }
  const UnitCard = ({ u, tags, children }) => html`<div class="unit-sum" data-unit-sum=${u.room_no}><b>${unitLabel(u)}</b>
    <span class="small">${ownerName(u) || 'ไม่มีชื่อเจ้าของ'} · ${u.resident_type || 'ยังไม่ระบุผู้อยู่อาศัย'}${u.resident_type === TENANT && tenantName(u) ? ' (' + tenantName(u) + ')' : ''}</span>
    <span>${tags.filter(held).map(t => html`<span class=${pillCls(t)}>${t.serial} ${t.tag_status}</span>`)}${!tags.some(held) ? html`<span class="small">ไม่มีป้ายที่ใช้อยู่</span>` : ''}</span>${children}</div>`;
  const Choice = ({ value, set, opts, attr }) => html`<div class="choice">${opts.map(([v, label, sub, off]) => html`<button type="button" key=${v} class=${'choice-btn' + (value === v ? ' on' : '')} ...${{ [attr]: v }}
    aria-pressed=${value === v ? 'true' : 'false'} disabled=${!!off} onClick=${() => set(v)}><b>${label}</b>${sub ? html`<span class="small">${sub}</span>` : ''}</button>`)}</div>`;
  const Sentence = ({ children }) => html`<p class="wiz-sentence" data-wiz-sentence>${children}</p>`;
  const TagPick = ({ tags, serial, set }) => html`<${Choice} value=${serial} set=${set} attr="data-wiz-tag"
    opts=${tags.map(t => [t.serial, t.serial, plateOf(t) + ' · ' + t.tag_status + (t.tag_status === CANCELLED && !returned(t) ? ' ยังไม่ได้คืน' : '')])} />`;

  // ── Step form shell: title, step dots, the one question, Back and Next. The last step has the one big save button. ──
  // list: [{ id, label, q, body, why }]. why says in a light grey line why Next waits, and keeps Next off.
  function Steps({ id, title, list, nav, save, saveLabel, busy, msg, done, danger }) {
    const at = Math.max(0, Math.min(nav.at, list.length - 1)), s = list[at], last = at === list.length - 1;
    useEffect(() => { if (done && nav.finished) nav.finished(); }, [!!done]);
    return html`<div class="card wiz" data-wizard=${id}>
      <div class="wiz-head"><h2>${title}</h2>
        ${done ? '' : html`<ol class="wiz-dots" aria-label=${'ขั้นที่ ' + (at + 1) + ' จาก ' + list.length}>${list.map((x, i) => html`<li key=${i} class=${i === at ? 'on' : i < at ? 'past' : ''} title=${x.label}></li>`)}</ol>
          <span class="small wiz-count">ขั้นที่ ${at + 1} จาก ${list.length}</span>`}</div>
      ${done ? html`<div class="wiz-done" data-wiz-done>${done}</div>` : html`<div class="wiz-body" data-wiz-step=${at} data-wiz-id=${s.id}>
        ${s.q ? html`<h3 class="ask-q" data-ask-q>${s.q}</h3>` : ''}${s.body}</div>`}
      ${!done && s.why ? html`<p class="wiz-why" data-wiz-why>${s.why}</p>` : ''}
      <${Msg} m=${msg} />
      <div class="actions wiz-actions">
        ${done ? html`<button class="primary" data-wiz-home onClick=${() => nav.close(true)}>${nav.homeLabel || 'กลับหน้าแรก'}</button>` : html`
          <button data-wiz-back disabled=${busy} onClick=${() => nav.back()}>← ย้อนกลับ</button>
          <button class="link-btn" data-wiz-cancel disabled=${busy} onClick=${() => nav.close(false)}>ยกเลิก</button><span class="sp"></span>
          ${last ? html`<button class=${'big-save ' + (danger ? 'danger' : 'accent')} data-wiz-save disabled=${busy || !!s.why} onClick=${save}>${busy ? 'กำลังบันทึก…' : saveLabel}</button>`
            : html`<button class="primary" data-wiz-next disabled=${!!s.why} onClick=${() => nav.next(at + 1)}>ถัดไป →</button>`}`}
      </div>
    </div>`;
  }
  // Runs saves one after another and stops at the first refusal. Returns true when all went through.
  async function runAll(list, setMsg) {
    for (const [body, fail] of list) {
      try { const j = await call(body); if (!j.ok) { setMsg({ ok: false, text: fail + errText(j.error, j) }); return false; } }
      catch (e) { setMsg({ ok: false, text: fail + errText(e.message) }); return false; }
    }
    return true;
  }
  // A save and its done screen, the same for every job.
  function useJob(id, dirtyNow) {
    const [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [done, setDone] = useState(null);
    useDirty('wiz:' + id, !!dirtyNow && !done);
    const run = async (list, reload, doneBody) => {
      setBusy(true); setMsg(null);
      const ok = await runAll(list, setMsg);
      await reload(); setBusy(false);
      if (ok) setDone(doneBody);
      return ok;
    };
    return { busy, msg, done, run, setMsg };
  }
  const Done = ({ say, room, u, openUnit, children }) => html`<${Sentence}>บันทึกแล้ว: ${say}</${Sentence}>${children}
    <button data-wiz-open onClick=${() => openUnit(room)}>เปิด ${unitLabel(u, room)}</button>`;

  // Missing owner name or phone, asked on its own screen (the script refuses a unit save without the owner's name,
  // and a unit whose tenant has a car without the owner's phone).
  const ownerNeeds = (u, phone) => ({ name: !filled(u.owner_company) && !(filled(u.owner_first_name) && filled(u.owner_last_name)), phone: !!phone && !filled(u.owner_phone) });
  const ownerFixOk = (need, f) => (!need.name || (filled(f.owner_first_name) && filled(f.owner_last_name))) && (!need.phone || phoneOk(f.owner_phone));
  const ownerFixFields = (need, f) => Object.assign({}, need.name ? { owner_first_name: f.owner_first_name.trim(), owner_last_name: f.owner_last_name.trim() } : {}, need.phone ? { owner_phone: f.owner_phone } : {});
  const ownerStep = (need, f, setF) => ({ id: 'owner', label: 'เจ้าของร่วม',
    q: need.name && need.phone ? 'ชื่อและเบอร์โทรของเจ้าของร่วม?' : need.name ? 'ชื่อเจ้าของร่วม?' : 'เบอร์โทรของเจ้าของร่วม?',
    body: html`<div data-owner-fix><p class="small">ห้องนี้ยังไม่มีข้อมูลนี้ ต้องมีก่อนจึงบันทึกได้</p><div class="ask-row">
      ${need.name ? html`<${Box} label="ชื่อเจ้าของ" eg="เช่น สมชาย" k="owner_first_name" f=${f} set=${setF} /><${Box} label="นามสกุลเจ้าของ" eg="เช่น ใจดี" k="owner_last_name" f=${f} set=${setF} />` : ''}
      ${need.phone ? html`<${Box} label="โทรศัพท์เจ้าของ" eg="ตัวเลข 9 หรือ 10 หลัก เช่น 0812345678" k="owner_phone" f=${f} set=${setF} mono=${true} />` : ''}</div></div>`,
    why: ownerFixOk(need, f) ? '' : need.phone && filled(f.owner_phone) && !phoneOk(f.owner_phone) ? 'เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9 หรือ 10 หลัก' : 'ใส่ให้ครบทุกช่อง' });
  const blankOwner = { owner_first_name: '', owner_last_name: '', owner_phone: '' };

  // Vehicle, ป้าย number, plate, colour and status, shared by the jobs that issue a ป้าย.
  const blankTag = () => ({ kind: '', serial: '', plate_letters: '', plate_number: '', plate_temporary: '', colour: '', tag_status: '' });
  const freeOf = (data, pfx) => data.tags.filter(t => !t.room_no && !held(t) && type(t) === pfx).map(t => t.serial).sort();
  const SerialBig = ({ data, pfx, t, setT }) => {
    const free = freeOf(data, pfx);
    return free.length ? html`<div class="serial-box"><span class="small">หยิบป้ายที่พิมพ์เลขนี้</span><div class="big-serial mono" data-wiz-serial-big>${t.serial}</div>
        ${free.length > 1 ? html`<label class="f serial-pick">หรือเลือกเลขอื่น<select data-wiz-serial value=${t.serial} onChange=${e => setT({ ...t, serial: e.target.value })}>${free.map(x => html`<option value=${x}>${x}</option>`)}</select></label>`
          : html`<input type="hidden" data-wiz-serial value=${t.serial} />`}</div>`
      : html`<p class="msg bad" data-wiz-no-free>ไม่มีเลขป้าย ${pfx} ว่าง เพิ่มเลขป้ายได้ที่ หน้าแรก › จัดการข้อมูลทะเบียนและป้าย › เพิ่มเลขป้าย</p>`;
  };
  const plateIn = t => filled(t.plate_letters) && filled(t.plate_number);
  const red = t => t.plate_temporary === 'ใช่';
  // A plate is needed unless the car still has a red plate (review A6). Format checked here so the script does not refuse late.
  const plateWhy = t => red(t) && !filled(t.plate_letters) && !filled(t.plate_number) ? ''
    : !plateIn(t) ? 'ใส่หมวดอักษรและเลขทะเบียน ถ้ารถยังไม่มีทะเบียน ให้ติ๊ก "รถยังใช้ป้ายแดง"'
    : !lettersOk(t.plate_letters) ? 'หมวดอักษรไม่ถูกต้อง ใส่ตัวเลขได้ 1 ตัว ตามด้วยอักษรไทย 1 ถึง 3 ตัว เช่น 1กข' : !numberOk(t.plate_number) ? 'เลขทะเบียนต้องเป็นตัวเลข 1 ถึง 4 หลัก' : '';
  function PlateBoxes({ t, setT, warn }) {
    return html`<div><div class="ask-row">
      <${Box} label="หมวดอักษร" eg="เช่น 1กข หรือ กข" k="plate_letters" f=${t} set=${setT} mono=${true} clean=${cleanLetters} />
      <${Box} label="เลขทะเบียน" eg="ตัวเลข 1 ถึง 4 หลัก เช่น 1234" k="plate_number" f=${t} set=${setT} mono=${true} clean=${cleanNumber} /></div>
      <label class="inline tick"><input type="checkbox" data-wiz-red checked=${red(t)} onChange=${e => setT({ ...t, plate_temporary: e.target.checked ? 'ใช่' : '' })} /> รถยังใช้ป้ายแดง (ยังไม่มีทะเบียน)</label>
      <${PlateWarn} w=${warn} /></div>`;
  }
  const plateStep = (t, setT, warn, q) => ({ id: 'plate', label: 'ทะเบียนรถ', q: q || 'ทะเบียนรถคันนี้?', body: html`<${PlateBoxes} t=${t} setT=${setT} warn=${warn} />`, why: plateWhy(t) });
  const colourStep = (t, setT) => ({ id: 'colour', label: 'สีรถ', q: 'รถสีอะไร?',
    body: html`<div class="ask-row"><${Box} label="สีรถ" eg="เช่น ขาว ดำ เทา ถ้าไม่ทราบ เว้นว่างได้" k="colour" f=${t} set=${setT} /></div>`, why: '' });
  const statusStep = (t, setT, u, expiry) => ({ id: 'status', label: 'มอบป้าย', q: 'มอบป้ายให้แล้วหรือยัง?',
    body: html`<${Choice} value=${t.tag_status} set=${v => setT({ ...t, tag_status: v })} attr="data-wiz-status" opts=${[
      ['ใช้งาน', 'มอบป้ายให้แล้ววันนี้', 'รปภ. สแกนแล้วจะเห็น: ' + guardSees({ expiry_date: expiry || '' }, u, 'ใช้งาน')],
      ['รอรับ', 'ยังไม่ได้มารับ', 'รปภ. สแกนแล้วจะเห็น: รอรับป้าย (ยังจอดไม่ได้)']]} />`,
    why: !t.tag_status ? 'เลือกข้อใดข้อหนึ่ง' : '' });
  const okStep = (body, extra) => ({ id: 'ok', label: 'ยืนยัน', q: 'ถูกต้องไหม?', body: html`${body}${extra || ''}`, why: '' });
  const tagFields = (u, t, expiry) => {
    const f = { room_no: u.room_no, address_no: u.address_no, tag_status: t.tag_status, plate_letters: t.plate_letters, plate_number: t.plate_number,
      colour: t.colour, issue_date: today(), vehicle_no: '1' };
    if (red(t)) f.plate_temporary = 'ใช่';
    if (expiry) f.expiry_date = expiry;
    return f;
  };
  const plateSay = t => plateIn(t) ? 'ทะเบียน ' + t.plate_letters + ' ' + t.plate_number : 'รถป้ายแดง (ยังไม่มีทะเบียน)';
  const sees = s => html` รปภ. สแกนแล้วจะเห็น: <b>${s}</b>`;

  // ── ออกป้ายใหม่ (P1): owner CO or MO. ──
  function IssueWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [o, setO] = useState(blankOwner), [t, setT] = useState(blankTag);
    const u = unitOf[room], tags = tagsOf(data, room);
    const heldOwn = tags.filter(x => held(x) && /^(CO|MO)/.test(x.serial)), heldTen = tags.filter(x => held(x) && /^(CR|MR)/.test(x.serial));
    const need = u ? ownerNeeds(u, true) : {};
    const block = !u ? '' : u.common_fee_status === ARREARS ? 'ห้องนี้ค้างชำระค่าส่วนกลาง ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ (หน้าแรก › การชำระเงิน › ชำระแล้ว)'
      : u.resident_type === TENANT || heldTen.length ? 'ห้องนี้ผู้อยู่อาศัยคือผู้เช่า ป้าย CO และ MO เป็นของเจ้าของร่วม ถ้าผู้เช่ามีรถ ใช้ "ผู้เช่าย้ายเข้า" ถ้าผู้เช่าย้ายออกแล้ว ทำ "ผู้เช่าย้ายออก" ก่อน'
      : heldOwn.length ? 'ห้องนี้มีป้าย ' + heldOwn.map(x => x.serial).join(', ') + ' อยู่แล้ว ห้องหนึ่งลงทะเบียนรถได้ 1 คัน มอเตอร์ไซค์คันที่ 2 ใช้ป้ายส้ม' : '';
    const job = useJob('issue', !!room && !block);
    const warn = t.serial ? plateWarnings(t, data, { room_no: room, serial: t.serial }, unitLabel) : [];
    const expiry = yearEnd();
    const pfx = t.kind ? t.kind + 'O' : '';
    const say = u && html`ออกป้าย <b>${t.serial}</b> (${TYPE_TH[pfx] || ''}) ให้ <b>${unitLabel(u)}</b> ${plateSay(t)}${t.colour ? ' สี' + t.colour : ''} หมดอายุ ${expiry}${sees(guardSees({ expiry_date: expiry }, u, t.tag_status))}`;
    const save = async () => {
      if (!(await plateOk(warn))) return;
      const fix = Object.assign(ownerFixFields(need, o), u.resident_type ? {} : { resident_type: OWNER });
      const list = [];
      if (Object.keys(fix).length) list.push([{ action: 'updateUnit', room_no: room, fields: fix }, 'บันทึกข้อมูลเจ้าของไม่สำเร็จ ยังไม่ได้ออกป้าย: ']);
      list.push([{ action: 'updateTag', serial: t.serial, fields: tagFields(u, t, expiry) }, 'ออกป้ายไม่สำเร็จ: ']);
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const pickKind = k => { const free = freeOf(data, k + 'O'); setT({ ...t, kind: k, serial: free[0] || '' }); };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); job.setMsg(null); }} />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />${block ? html`<div class="msg bad" data-wiz-block>${block}</div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : block ? 'ห้องนี้ออกป้ายใหม่ไม่ได้' : '' },
      ...(u && !block && (need.name || need.phone) ? [ownerStep(need, o, setO)] : []),
      { id: 'kind', label: 'ประเภทรถ', q: 'รถยนต์หรือจักรยานยนต์?', body: html`<${Choice} value=${t.kind} set=${pickKind} attr="data-wiz-kind" opts=${[['C', 'รถยนต์', 'ป้าย CO'], ['M', 'จักรยานยนต์', 'ป้าย MO']]} />
          ${t.kind ? html`<${SerialBig} data=${data} pfx=${pfx} t=${t} setT=${setT} />` : ''}`,
        why: !t.kind ? 'เลือกประเภทรถ' : !t.serial ? 'ไม่มีเลขป้ายว่าง' : '' },
      plateStep(t, setT, warn), colourStep(t, setT), statusStep(t, setT, u, expiry),
      okStep(html`<${Sentence}>${say}</${Sentence}>`, Object.keys(ownerFixFields(need, o)).length ? html`<p class="small">บันทึกข้อมูลเจ้าของที่ใส่ไว้ให้ห้องนี้ด้วย</p>` : '')];
    return html`<${Steps} id="issue" title="ออกป้ายใหม่" list=${list} nav=${nav} save=${save} saveLabel="บันทึก ออกป้าย" ...${job} />`;
  }

  // ── มอบป้ายที่รอรับ (P2): pick the ป้าย, check the plate against the car, set ใช้งาน. ──
  function HandoverWiz({ data, unitOf, reload, nav, openUnit }) {
    const [q, setQ] = useState(''), [serial, setSerial] = useState(''), [checked, setChecked] = useState(false), [t, setT] = useState(blankTag);
    const job = useJob('handover', !!serial);
    const qn = norm(q).replace(/^ห้อง/, '');
    const waiting = data.tags.filter(x => x.room_no && x.tag_status === 'รอรับ')
      .filter(x => !qn || norm([x.serial, x.plate_letters, x.plate_number, unitLabel(unitOf[x.room_no], x.room_no), x.room_no, ownerName(unitOf[x.room_no] || {}), tenantName(unitOf[x.room_no] || {})].join(' ')).includes(qn))
      .sort((a, b) => a.serial.localeCompare(b.serial));
    const tag = data.tags.find(x => x.serial === serial), u = tag && unitOf[tag.room_no];
    const noPlate = tag && !(filled(tag.plate_letters) && filled(tag.plate_number)) && tag.plate_temporary !== 'ใช่';
    const warn = noPlate && plateIn(t) ? plateWarnings(t, data, { room_no: tag.room_no, serial }, unitLabel) : [];
    // The script closes the room's open แจ้งมารับป้ายใหม่ follow-ups on this save (test script v19): one for this ป้าย,
    // and one with no ป้าย number once no other ป้าย of the room waits. The sentence names them first.
    const othersWait = tag ? data.tags.some(x => x.room_no === tag.room_no && x.serial !== serial && x.tag_status === 'รอรับ') : false;
    const pickups = tag ? (data.items || []).filter(i => i.room_no === tag.room_no && i.item_state !== 'ปิด' && (i.issue_group || i.issue_type) === 'แจ้งมารับป้ายใหม่'
      && (i.serial === serial || (!i.serial && !othersWait))) : [];
    const say = tag && html`มอบป้าย <b>${serial}</b> ให้ <b>${unitLabel(u, tag.room_no)}</b> ${noPlate ? plateSay(t) : 'ทะเบียน ' + plateOf(tag)} สถานะเปลี่ยนจากรอรับเป็นใช้งาน${sees(guardSees(tag, u, 'ใช้งาน'))}${pickups.length ? html` <span data-handover-closes>ปิดงานติดตาม "แจ้งมารับป้ายใหม่" ของห้องนี้ให้ด้วย (${pickups.map(x => x.item_id).join(', ')})</span>` : ''}`;
    const save = async () => {
      if (!(await plateOk(warn))) return;
      const fields = { tag_status: 'ใช้งาน' };
      if (noPlate) { Object.assign(fields, { plate_letters: t.plate_letters, plate_number: t.plate_number }); if (red(t)) fields.plate_temporary = 'ใช่'; }
      await job.run([[{ action: 'updateTag', serial, fields }, 'มอบป้ายไม่สำเร็จ: ']], reload, html`<${Done} say=${say} room=${tag.room_no} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'tag', label: 'ป้าย', body: html`<div>
        <label class="f box ask-label">ป้ายไหน?<input data-handover-q value=${q} onChange=${e => setQ(e.target.value)} />
          <span class="eg">พิมพ์เลขป้าย ห้อง หรือทะเบียน เช่น CO012 หรือ 303 หรือกดเลือกจากรายการ</span></label>
        ${waiting.length ? html`<div class="unit-hits">${waiting.slice(0, 30).map(x => html`<button type="button" key=${x.serial} class=${'unit-hit' + (x.serial === serial ? ' on' : '')} data-handover=${x.serial}
            onClick=${() => { if (x.serial !== serial) { setSerial(x.serial); setChecked(false); setT(blankTag()); } nav.next(1); }}>
            <b class="mono">${x.serial}</b><span>${unitLabel(unitOf[x.room_no], x.room_no)}</span><span class="small">${plateOf(x)}${x.colour ? ' · ' + x.colour : ''}</span></button>`)}</div>`
          : html`<p class="small" data-handover-none>${q ? 'ไม่พบป้ายรอรับที่ตรงกับ "' + q + '"' : 'ไม่มีป้ายที่รอรับ'}</p>`}</div>`,
        why: !tag ? 'เลือกป้าย' : '' },
      ...(noPlate ? [plateStep(t, setT, warn, 'ป้ายนี้ยังไม่มีทะเบียนรถ ทะเบียนรถที่มารับ?')] : []),
      { id: 'check', label: 'ตรวจทะเบียน', q: 'ทะเบียนรถที่มารับตรงกับป้ายนี้ไหม?', body: tag && html`<div>
          <div class="plate-check" data-handover-plate><span class="small">ทะเบียนที่ลงไว้กับป้าย ${serial}</span><b>${noPlate ? plateOf(t) : plateOf(tag)}</b><span>${[tag.colour, tag.make].filter(Boolean).join(' · ')}</span></div>
          <label class="inline tick"><input type="checkbox" data-handover-check checked=${checked} onChange=${e => setChecked(e.target.checked)} /> ตรวจแล้ว ตรงกัน</label>
          ${noPlate ? '' : html`<${Eg}>ถ้าไม่ตรง กด "ยกเลิก" แล้วใช้ "เปลี่ยนรถ"</${Eg}>`}</div>`,
        why: !checked ? 'ติ๊กเมื่อตรวจแล้วว่าตรงกัน' : '' },
      okStep(html`<${Sentence}>${say}</${Sentence}>`, u && u.common_fee_status === ARREARS ? html`<p class="small warn-text">ห้องนี้ค้างชำระค่าส่วนกลาง ป้ายจะยังขึ้นว่าระงับสิทธิ์จอดจนกว่าจะชำระ</p>` : '')];
    return html`<${Steps} id="handover" title="มอบป้ายที่รอรับ" list=${list} nav=${nav} save=${save} saveLabel="บันทึก มอบป้ายแล้ว" ...${job} />`;
  }

  // ── ผู้เช่าย้ายเข้า (P3): tenant on the unit, then optionally a CR or MR ending on the lease end. ──
  function MoveInWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState('');
    const blankTen = { tenant_title: '', tenant_first_name: '', tenant_last_name: '', tenant_phone: '', lease_end: '', ...blankOwner };
    const [f, setF] = useState(blankTen), [give, setGive] = useState(''), [t, setT] = useState(blankTag);
    const u = unitOf[room], tags = tagsOf(data, room);
    const pick = r => {
      setRoom(r); job.setMsg(null); setGive(''); setT(blankTag());
      const x = unitOf[r];
      // A unit already set to ผู้เช่า keeps what was typed before, so a half done move-in can be finished.
      setF(x && x.resident_type === TENANT ? { ...blankTen, ...Object.fromEntries(['tenant_title', 'tenant_first_name', 'tenant_last_name', 'tenant_phone', 'lease_end'].map(k => [k, x[k] || ''])) } : blankTen);
    };
    const heldOwn = tags.filter(x => held(x) && /^(CO|MO|OR)/.test(x.serial)), heldTen = tags.filter(x => held(x) && /^(CR|MR)/.test(x.serial));
    const need = u ? ownerNeeds(u, true) : {};
    // The script refuses ผู้เช่า while an owner ป้าย is held. Say what to do first instead.
    const block = !u ? '' : heldOwn.length ? html`ห้องนี้ยังมีป้ายเจ้าของร่วม ${heldOwn.map(x => x.serial + ' (' + x.tag_status + ')').join(', ')} ห้องหนึ่งใช้สิทธิ์จอดได้ฝ่ายเดียว
        ทำ "คืนป้าย" ให้ป้ายนี้ก่อน แล้วกลับมาทำ "ผู้เช่าย้ายเข้า"
        <div style="margin-top:6px"><button data-wiz-open-block onClick=${() => nav.open('return')}>ไปที่ คืนป้าย</button></div>`
      : heldTen.length ? 'ห้องนี้มีป้ายผู้เช่า ' + heldTen.map(x => x.serial).join(', ') + ' อยู่แล้ว ถ้าเป็นผู้เช่าคนเดิม ใช้ "ต่อสัญญาเช่า" ถ้าเปลี่ยนผู้เช่า ทำ "ผู้เช่าย้ายออก" ก่อน' : '';
    // A blocked unit has nothing typed to lose, so its buttons leave without asking.
    const job = useJob('movein', !!room && !block);
    const arrears = u && u.common_fee_status === ARREARS;
    const lease = phoneDate(f.lease_end), expiry = lease ? thaiShort(lease) : '';
    const issuing = give === 'C' || give === 'M';
    const warn = issuing && t.serial ? plateWarnings(t, data, { room_no: room, serial: t.serial }, unitLabel) : [];
    const name = [f.tenant_title, f.tenant_first_name, f.tenant_last_name].filter(Boolean).join(' ');
    const say = u && html`บันทึกผู้เช่า <b>${name}</b> ที่ <b>${unitLabel(u)}</b> สัญญาเช่าสิ้นสุด ${expiry}
      ${!issuing ? html` ยังไม่ออกป้าย รถของผู้เช่ายังไม่มีสิทธิ์จอด` : html` และออกป้าย <b>${t.serial}</b> ${plateSay(t)} หมดอายุ ${expiry} (ตามวันสิ้นสุดสัญญาเช่า)${sees(guardSees({ expiry_date: expiry }, u, t.tag_status))}`}`;
    const save = async () => {
      if (issuing && !(await plateOk(warn))) return;
      const fields = Object.assign({ resident_type: TENANT, tenant_title: f.tenant_title, tenant_first_name: f.tenant_first_name.trim(), tenant_last_name: f.tenant_last_name.trim(), tenant_phone: f.tenant_phone, lease_end: expiry }, ownerFixFields(need, f));
      const list = [[{ action: 'updateUnit', room_no: room, fields }, 'บันทึกผู้เช่าไม่สำเร็จ ยังไม่ได้ออกป้าย: ']];
      if (issuing) list.push([{ action: 'updateTag', serial: t.serial, fields: tagFields(u, t, expiry) }, 'บันทึกผู้เช่าแล้ว แต่ออกป้ายไม่สำเร็จ: ']);
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const setGiveTo = v => { setGive(v); if (v === 'no') setT(blankTag()); else { const free = freeOf(data, v + 'R'); setT({ ...blankTag(), kind: v, serial: free[0] || '' }); } };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${pick} />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />${block ? html`<div class="msg bad" data-wiz-block>${block}</div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : block ? 'ทำตามข้อความสีแดงก่อน' : '' },
      { id: 'name', label: 'ชื่อผู้เช่า', q: 'ผู้เช่าชื่ออะไร?', body: html`<div class="ask-row">
          <label class="f box">คำนำหน้า<select value=${f.tenant_title} onChange=${e => setF({ ...f, tenant_title: e.target.value })}>${['', ...((data.lists && data.lists.titles) || [])].map(x => html`<option value=${x}>${x || '—'}</option>`)}</select><span class="eg">ไม่ต้องเลือกก็ได้</span></label>
          <${Box} label="ชื่อผู้เช่า" eg="เช่น สมใจ" k="tenant_first_name" f=${f} set=${setF} /><${Box} label="นามสกุลผู้เช่า" eg="เช่น ใจดี" k="tenant_last_name" f=${f} set=${setF} /></div>`,
        why: !filled(f.tenant_first_name) || !filled(f.tenant_last_name) ? 'ใส่ชื่อและนามสกุลผู้เช่า' : '' },
      { id: 'phone', label: 'เบอร์ผู้เช่า', q: 'เบอร์โทรของผู้เช่า?', body: html`<div class="ask-row"><${Box} label="โทรศัพท์ผู้เช่า" eg="ตัวเลข 9 หรือ 10 หลัก เช่น 0812345678" k="tenant_phone" f=${f} set=${setF} mono=${true} /></div>`,
        why: !phoneOk(f.tenant_phone) ? 'เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9 หรือ 10 หลัก' : '' },
      { id: 'lease', label: 'สัญญาเช่า', q: 'สัญญาเช่าสิ้นสุดวันไหน?', body: html`<div class="ask-row"><${Field} label="วันสิ้นสุดสัญญาเช่า" k="lease_end" form=${f} set=${setF} /></div>
          <${Eg}>ดูจากสัญญาเช่า กดช่องแล้วเลือกวันจากปฏิทิน ป้ายผู้เช่าจะหมดอายุวันเดียวกัน</${Eg}>`,
        why: !lease ? 'เลือกวันสิ้นสุดสัญญาเช่า' : '' },
      ...(u && !block && (need.name || need.phone) ? [ownerStep(need, f, setF)] : []),
      { id: 'give', label: 'ป้ายผู้เช่า', q: 'ออกป้ายให้รถของผู้เช่าเลยไหม?', body: html`<div>
        <${Choice} value=${give} attr="data-wiz-give" set=${setGiveTo}
          opts=${[['C', 'รถยนต์', 'ออกป้าย CR', arrears], ['M', 'จักรยานยนต์', 'ออกป้าย MR', arrears], ['no', 'ยังไม่ออกป้าย', 'บันทึกเฉพาะผู้เช่า']]} />
        ${arrears ? html`<p class="small warn-text" data-wiz-arrears>ห้องนี้ค้างชำระค่าส่วนกลาง ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ บันทึกเฉพาะผู้เช่าได้</p>` : ''}
        ${issuing ? html`<${SerialBig} data=${data} pfx=${give + 'R'} t=${t} setT=${setT} /><p class="small">ป้ายหมดอายุ ${expiry} (ตามวันสิ้นสุดสัญญาเช่า)</p>` : ''}</div>`,
        why: !give ? 'เลือกข้อใดข้อหนึ่ง' : issuing && !t.serial ? 'ไม่มีเลขป้ายว่าง' : '' },
      ...(issuing ? [plateStep(t, setT, warn), colourStep(t, setT), statusStep(t, setT, u, expiry)] : []),
      okStep(html`<${Sentence}>${say}</${Sentence}>`, Object.keys(ownerFixFields(need, f)).length ? html`<p class="small">บันทึกข้อมูลเจ้าของที่ใส่ไว้ให้ห้องนี้ด้วย</p>` : '')];
    return html`<${Steps} id="movein" title="ผู้เช่าย้ายเข้า" list=${list} nav=${nav} save=${save} saveLabel="บันทึก ผู้เช่าย้ายเข้า" ...${job} />`;
  }

  // ── ต่อสัญญาเช่า (P4): one date, written to the unit's lease end and to the expiry of its tenant ป้าย in use (A8). ──
  function RenewWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [f, setF] = useState({ lease_end: '' });
    const u = unitOf[room], tags = tagsOf(data, room);
    const ten = tags.filter(x => held(x) && /^(CR|MR)/.test(x.serial));
    // What the script asks of a unit whose tenant has a car (checkUnitFields), other than the date asked here.
    const lack = !u ? [] : [[!filled(u.owner_company) && !(filled(u.owner_first_name) && filled(u.owner_last_name)), 'ชื่อเจ้าของ'],
      [ten.length && !(filled(u.tenant_first_name) && filled(u.tenant_last_name)), 'ชื่อผู้เช่า'], [ten.length && !filled(u.tenant_phone), 'เบอร์ผู้เช่า'],
      [ten.length && !filled(u.owner_phone), 'เบอร์เจ้าของ']].filter(x => x[0]).map(x => x[1]);
    const job = useJob('renew', !!room && !lack.length);
    const d = phoneDate(f.lease_end), ends = d ? thaiShort(d) : '';
    const same = d && phoneDate(u && u.lease_end) && +phoneDate(u.lease_end) === +d && ten.every(x => phoneDate(x.expiry_date) && +phoneDate(x.expiry_date) === +d);
    const say = u && html`ต่อสัญญาเช่า <b>${unitLabel(u)}</b>${tenantName(u) ? ' (ผู้เช่า ' + tenantName(u) + ')' : ''} ถึง <b>${ends}</b>
      ${ten.length ? ten.map(x => html` ป้าย <b>${x.serial}</b> หมดอายุ ${ends}${sees(guardSees({ ...x, expiry_date: ends }, u))}`) : ' ห้องนี้ไม่มีป้ายผู้เช่าที่ใช้อยู่ บันทึกเฉพาะวันสิ้นสุดสัญญาเช่า'}`;
    const save = async () => {
      const list = [[{ action: 'updateUnit', room_no: room, fields: { lease_end: ends } }, 'บันทึกวันสิ้นสุดสัญญาเช่าไม่สำเร็จ: ']];
      ten.forEach(x => list.push([{ action: 'updateTag', serial: x.serial, fields: { expiry_date: ends } }, 'บันทึกสัญญาเช่าแล้ว แต่ปรับวันหมดอายุป้าย ' + x.serial + ' ไม่สำเร็จ: ']));
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); setF({ lease_end: '' }); job.setMsg(null); }} keep=${x => x.resident_type === TENANT} none="ไม่พบห้องผู้เช่าที่ตรงกับ" />
          ${u && html`<${UnitCard} u=${u} tags=${tags}><span class="small">สัญญาเช่าตอนนี้สิ้นสุด ${u.lease_end || '—'}</span><//>
            ${lack.length ? html`<div class="msg bad" data-wiz-block>ข้อมูลห้องยังขาด: ${lack.join(', ')} ระบบจะไม่ยอมบันทึก เปิดห้องแล้วเติมก่อน
              <div style="margin-top:6px"><button data-wiz-open-block onClick=${() => openUnit(room)}>เปิด ${unitLabel(u)}</button></div></div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : lack.length ? 'เติมข้อมูลห้องก่อน' : '' },
      { id: 'date', label: 'วันสิ้นสุดใหม่', q: 'สัญญาเช่าใหม่สิ้นสุดวันไหน?', body: html`<div class="ask-row"><${Field} label="วันสิ้นสุดสัญญาเช่าใหม่" k="lease_end" form=${f} set=${setF} /></div>
          <${Eg}>ดูจากสัญญาเช่าฉบับใหม่ กดช่องแล้วเลือกวันจากปฏิทิน${u && u.lease_end ? ' (ตอนนี้ ' + u.lease_end + ')' : ''}</${Eg}>`,
        why: !d ? 'เลือกวันสิ้นสุดสัญญาเช่าใหม่' : d < midnight() ? 'วันที่เลือกผ่านไปแล้ว เลือกวันสิ้นสุดของสัญญาใหม่' : same ? 'เป็นวันเดิมอยู่แล้ว' : '' },
      okStep(html`<${Sentence}>${say}</${Sentence}>`)];
    return html`<${Steps} id="renew" title="ต่อสัญญาเช่า" list=${list} nav=${nav} save=${save} saveLabel="บันทึก ต่อสัญญาเช่า" ...${job} />`;
  }

  // A follow-up asking the office to collect a ป้าย that did not come back (saveOpenItem, issue ตามคืนป้าย).
  const chase = (data, room, t, who) => (data.lists && (data.lists.priorities || []).indexOf(CHASE) >= 0) ? [[{ action: 'saveOpenItem', fields: { room_no: room, serial: t.serial, issue_type: CHASE,
    question: 'ยังไม่ได้คืนป้าย ' + t.serial + (who ? ' ' + who : '') + ' (' + today() + ')', requested_action: 'ตามคืนป้าย ' + t.serial } }, 'เปลี่ยนสถานะป้ายแล้ว แต่เพิ่มงานติดตามตามคืนป้ายไม่สำเร็จ: ']] : [];

  // ── ผู้เช่าย้ายออก (P5): tenant ป้าย out of use first (the script refuses the unit change while one is held), then
  // the unit goes back to เจ้าของร่วม. The tenant boxes are cleared, so the unit does not show up under ข้อมูลที่ต้องแก้,
  // and the past tenant is kept as one line in the unit's หมายเหตุ (review P5 and section 3, there is no Residents tab yet).
  // A ป้าย not returned is set ยกเลิก and gets a ตามคืนป้าย follow-up with the tenant's name and phone. ──
  function MoveOutWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [back, setBack] = useState(''), [o, setO] = useState(blankOwner);
    const u = unitOf[room], tags = tagsOf(data, room);
    // Tenant ป้าย still on a car, also one marked หมดอายุ (guard phones do not read that status).
    const ten = tags.filter(x => onCar(x) && /^(CR|MR)/.test(x.serial));
    const need = u ? ownerNeeds(u, false) : {};
    const job = useJob('moveout', !!room);
    const st = CANCELLED, got = back === 'คืนแล้ว';
    const who = u ? [tenantName(u), u.tenant_phone && 'โทร ' + u.tenant_phone].filter(Boolean).join(' ') : '';
    const say = u && html`ผู้เช่า${tenantName(u) ? ' ' + tenantName(u) : ''} ย้ายออกจาก <b>${unitLabel(u)}</b>
      ${ten.map(x => html` ป้าย <b>${x.serial}</b> ${got ? 'ได้คืนแล้ว ยกเลิกป้าย' : 'ยังไม่ได้คืน ยกเลิกป้าย'}${sees(guardSees(x, u, st))}`)}
      ห้องนี้กลับเป็นเจ้าของร่วม ชื่อและเบอร์ผู้เช่าเก็บไว้ในผู้เช่าเดิมของห้อง${ten.length && back !== 'คืนแล้ว' ? ' และเพิ่มงานติดตาม "ตามคืนป้าย"' : ''}`;
    const save = async () => {
      const list = ten.map(x => [{ action: 'updateTag', serial: x.serial, fields: Object.assign({ tag_status: st, notes: addNote(x.notes, 'ผู้เช่าย้ายออก ' + today() + (got ? '' : ' ไม่ได้คืนป้าย'), ' · ') }, got ? { returned_on: today() } : {}) }, 'เปลี่ยนสถานะป้าย ' + x.serial + ' ไม่สำเร็จ ยังไม่ได้เปลี่ยนห้อง: ']);
      if (!got) ten.forEach(x => list.push(...chase(data, room, x, who && '(ผู้เช่าเดิม ' + who + ')')));
      // Clearing the tenant boxes makes the script keep the old tenant in the Residents tab (field clean-up step 5).
      list.push([{ action: 'updateUnit', room_no: room, fields: Object.assign({ resident_type: OWNER, tenant_title: '', tenant_first_name: '', tenant_last_name: '', tenant_phone: '', tenant_phone_2: '', lease_end: '' },
        ownerFixFields(need, o)) }, ten.length ? 'เปลี่ยนสถานะป้ายแล้ว แต่เปลี่ยนห้องเป็นเจ้าของร่วมไม่สำเร็จ: ' : 'บันทึกไม่สำเร็จ: ']);
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); setBack(''); job.setMsg(null); }} keep=${x => x.resident_type === TENANT} none="ไม่พบห้องผู้เช่าที่ตรงกับ" />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />`}`, why: !u ? 'เลือกห้องก่อน' : '' },
      ...(u && need.name ? [ownerStep(need, o, setO)] : []),
      ...(ten.length ? [{ id: 'back', label: 'คืนป้าย', q: 'ได้ป้ายคืนหรือยัง?', body: html`<div>
          <div class="tag-list">${ten.map(x => html`<span class=${pillCls(x)}>${x.serial} · ${plateOf(x)}</span>`)}</div>
          <${Choice} value=${back} set=${setBack} attr="data-wiz-returned" opts=${[['คืนแล้ว', 'คืนแล้ว', 'ยกเลิกป้าย และบันทึกว่าได้ป้ายคืนวันนี้'], ['ยังไม่คืน', 'ยังไม่คืน', 'ยกเลิกป้าย และเพิ่มงานติดตาม "ตามคืนป้าย"']]} /></div>`,
        why: !back ? 'เลือกข้อใดข้อหนึ่ง' : '' }] : []),
      okStep(html`<${Sentence}>${say}</${Sentence}>`)];
    return html`<${Steps} id="moveout" title="ผู้เช่าย้ายออก" list=${list} nav=${nav} save=${save} saveLabel="บันทึก ผู้เช่าย้ายออก" ...${job} />`;
  }

  // ── เปลี่ยนรถ (P7): a new car keeps the old plate in the plate history (as the ป้าย form does, keepOldPlate), a typo fix
  // does not. A new car also clears the old car's province, make and model, which belonged to the old car. ──
  function CarWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [serial, setSerial] = useState(''), [why, setWhy] = useState(''), [t, setT] = useState(blankTag);
    const u = unitOf[room], tags = tagsOf(data, room), mine = tags.filter(held);
    const tag = mine.find(x => x.serial === serial);
    const job = useJob('car', !!room && mine.length > 0);
    const pickTag = s => { setSerial(s); setWhy(''); setT(blankTag()); };
    const pickWhy = w => { setWhy(w); const x = mine.find(y => y.serial === serial) || {}; setT(w === 'typo' ? { ...blankTag(), plate_letters: x.plate_letters || '', plate_number: x.plate_number || '', plate_temporary: x.plate_temporary === 'ใช่' ? 'ใช่' : '', colour: x.colour || '' } : blankTag()); };
    const warn = tag && plateIn(t) ? plateWarnings(t, data, { room_no: room, serial }, unitLabel) : [];
    const same = tag && (t.plate_letters || '') === (tag.plate_letters || '') && (t.plate_number || '') === (tag.plate_number || '') && red(t) === (tag.plate_temporary === 'ใช่');
    const keep = why === 'new' && tag && filled(tag.plate_number);
    const say = tag && html`${why === 'new' ? 'เปลี่ยนรถ' : 'แก้ทะเบียน'}ของป้าย <b>${serial}</b> ห้อง <b>${unitLabel(u)}</b> จาก ${plateOf(tag)} เป็น <b>${plateSay(t).replace('ทะเบียน ', '')}</b>${t.colour ? ' สี' + t.colour : ''}
      ${keep ? ' ทะเบียนเดิมเก็บไว้ในประวัติทะเบียนของห้อง' : why === 'typo' ? ' ไม่เก็บทะเบียนที่พิมพ์ผิดไว้ในประวัติ' : ''}${sees(guardSees(tag, u))}`;
    const save = async () => {
      if (!(await plateOk(warn))) return;
      const fields = { plate_letters: t.plate_letters, plate_number: t.plate_number, plate_temporary: red(t) ? 'ใช่' : '', colour: t.colour };
      if (why === 'new') Object.assign(fields, { plate_province: '', make: '', model: '' });
      const list = [[{ action: 'updateTag', serial, fields }, 'บันทึกทะเบียนใหม่ไม่สำเร็จ: ']];
      if (keep) list.push([{ action: 'savePlate', fields: { room_no: room, plate_letters: tag.plate_letters || '', plate_number: tag.plate_number || '', plate_province: tag.plate_province || '',
        vehicle_class: type(tag)[0] === 'C' ? 'รถยนต์' : 'จักรยานยนต์', plate_state: PLATE_GONE, source: 'ทะเบียนเดิมของป้าย ' + serial, removed_on: today() } },
        'บันทึกทะเบียนใหม่แล้ว แต่เก็บทะเบียนเดิมไว้ในประวัติไม่สำเร็จ เพิ่มเองได้ที่ทะเบียนรถที่มีในประวัติของห้องนี้: ']);
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); const m = tagsOf(data, r).filter(held); pickTag(m.length === 1 ? m[0].serial : ''); job.setMsg(null); }} />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />${!mine.length ? html`<div class="msg bad" data-wiz-block>ห้องนี้ไม่มีป้ายที่ใช้อยู่ ใช้ "ออกป้ายใหม่" แทน</div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : !mine.length ? 'ห้องนี้ไม่มีป้ายที่ใช้อยู่' : '' },
      { id: 'tag', label: 'ป้าย', q: 'ป้ายใบไหน?', body: html`<${TagPick} tags=${mine} serial=${serial} set=${pickTag} />`, why: !tag ? 'เลือกป้าย' : '' },
      { id: 'why', label: 'เปลี่ยนอะไร', q: 'เปลี่ยนรถคันใหม่ หรือแก้ทะเบียนที่พิมพ์ผิด?', body: html`<${Choice} value=${why} set=${pickWhy} attr="data-wiz-car" opts=${[
          ['new', 'เปลี่ยนรถคันใหม่', 'ทะเบียนเดิมเก็บไว้ในประวัติ'], ['typo', 'แก้ทะเบียนที่พิมพ์ผิด', 'ไม่เก็บทะเบียนเดิม']]} />`, why: !why ? 'เลือกข้อใดข้อหนึ่ง' : '' },
      { ...plateStep(t, setT, warn, why === 'typo' ? 'ทะเบียนที่ถูกต้อง?' : 'ทะเบียนรถคันใหม่?'), why: plateWhy(t) || (same ? 'ทะเบียนนี้เหมือนเดิม' : '') },
      colourStep(t, setT),
      okStep(html`<${Sentence}>${say}</${Sentence}>`)];
    return html`<${Steps} id="car" title="เปลี่ยนรถ" list=${list} nav=${nav} save=${save} saveLabel="บันทึก ทะเบียนใหม่" ...${job} />`;
  }

  // ── ป้ายหาย (P8): the lost ป้าย goes สูญหาย first (one vehicle per unit), then, if asked, the next free number of the
  // same type is issued with the same vehicle data and เลขป้ายเดิม filled. ──
  function LostWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [serial, setSerial] = useState(''), [reason, setReason] = useState(''), [again, setAgain] = useState('');
    const [t, setT] = useState(blankTag);
    const u = unitOf[room], tags = tagsOf(data, room), mine = tags.filter(held);
    const old = mine.find(x => x.serial === serial);
    const job = useJob('lost', !!room && mine.length > 0);
    const ty = old ? type(old) : '', free = ty ? freeOf(data, ty) : [];
    const arrears = u && u.common_fee_status === ARREARS;
    const issuing = again === 'yes';
    const oldNoPlate = old && !(filled(old.plate_letters) && filled(old.plate_number)) && old.plate_temporary !== 'ใช่';
    // Expiry as when issuing: CO and MO the end of the ป้าย year, CR and MR the lease end, else what the old one had.
    const lease = u && phoneDate(u.lease_end);
    const expiry = !old ? '' : /^(CO|MO)/.test(ty) ? yearEnd() : /^(CR|MR)/.test(ty) && lease ? thaiShort(lease) : (old.expiry_date || '');
    const plate = old ? (oldNoPlate ? t : { plate_letters: old.plate_letters || '', plate_number: old.plate_number || '', plate_temporary: old.plate_temporary === 'ใช่' ? 'ใช่' : '' }) : t;
    // The old ป้าย will be สูญหาย when the new one is saved, so it is left out of the duplicate check.
    const data2 = old ? { ...data, tags: data.tags.map(x => x.serial === old.serial ? { ...x, tag_status: 'สูญหาย' } : x) } : data;
    const warn = issuing && t.serial && plateIn(plate) ? plateWarnings(plate, data2, { room_no: room, serial: t.serial }, unitLabel) : [];
    const pickTag = s => { setSerial(s); setAgain(''); setT(blankTag()); };
    const pickAgain = v => { setAgain(v); const f = old ? freeOf(data, type(old)) : []; setT(v === 'yes' ? { ...blankTag(), serial: f[0] || '' } : blankTag()); };
    const say = old && html`แจ้งป้าย <b>${serial}</b> ของ <b>${unitLabel(u)}</b> ${reason === 'ชำรุด' ? 'ชำรุด' : 'หาย'}${sees('แจ้งหาย')} (ป้ายเดิม)
      ${issuing ? html` และออกป้าย <b>${t.serial}</b> แทน ${plateSay(plate)}${old.colour ? ' สี' + old.colour : ''}${expiry ? ' หมดอายุ ' + expiry : ''}${sees(guardSees({ expiry_date: expiry }, u, t.tag_status))} (ป้ายใหม่)` : ' ยังไม่ออกป้ายใหม่ รถคันนี้ยังไม่มีสิทธิ์จอด'}`;
    const save = async () => {
      if (issuing && !(await plateOk(warn))) return;
      const list = [[{ action: 'updateTag', serial, fields: { tag_status: 'สูญหาย', notes: addNote(old.notes, (reason === 'ชำรุด' ? 'ป้ายชำรุด ' : 'แจ้งหาย ') + today() + (issuing ? ' ออกป้าย ' + t.serial + ' แทน' : ''), ' · ') } }, 'แจ้งป้ายหายไม่สำเร็จ: ']];
      if (issuing) {
        const f = { room_no: room, address_no: u.address_no, tag_status: t.tag_status, plate_letters: plate.plate_letters, plate_number: plate.plate_number, plate_province: old.plate_province || '',
          make: old.make || '', model: old.model || '', colour: old.colour || '', fuel: old.fuel || '', issue_date: today(), previous_serial: serial, vehicle_no: old.vehicle_no || (ty === 'OR' ? '2' : '1') };
        if (red(plate)) f.plate_temporary = 'ใช่';
        if (expiry) f.expiry_date = expiry;
        if (ty === 'OR') Object.assign(f, { parking_rent_baht: old.parking_rent_baht || '', parking_rent_start: old.parking_rent_start || '' });
        list.push([{ action: 'updateTag', serial: t.serial, fields: f }, 'แจ้งป้าย ' + serial + ' หายแล้ว แต่ออกป้ายใหม่ไม่สำเร็จ ออกป้ายใหม่ได้ที่ "ออกป้ายใหม่": ']);
      }
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); const m = tagsOf(data, r).filter(held); pickTag(m.length === 1 ? m[0].serial : ''); setReason(''); job.setMsg(null); }} />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />${!mine.length ? html`<div class="msg bad" data-wiz-block>ห้องนี้ไม่มีป้ายที่ใช้อยู่</div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : !mine.length ? 'ห้องนี้ไม่มีป้ายที่ใช้อยู่' : '' },
      { id: 'tag', label: 'ป้าย', q: 'ป้ายใบไหนหายหรือชำรุด?', body: html`<${TagPick} tags=${mine} serial=${serial} set=${pickTag} />`, why: !old ? 'เลือกป้าย' : '' },
      { id: 'reason', label: 'หายหรือชำรุด', q: 'ป้ายหายหรือชำรุด?', body: html`<${Choice} value=${reason} set=${setReason} attr="data-wiz-reason" opts=${[['หาย', 'หาย', 'หาป้ายไม่เจอ'], ['ชำรุด', 'ชำรุด', 'ป้ายเสียหาย ใช้ต่อไม่ได้']]} />
          <${Eg}>ป้ายเดิมจะใช้ไม่ได้อีก รปภ. สแกนแล้วจะเห็น "แจ้งหาย"</${Eg}>`, why: !reason ? 'เลือกข้อใดข้อหนึ่ง' : '' },
      { id: 'again', label: 'ป้ายใหม่', q: 'ออกป้ายใหม่แทนเลยไหม?', body: html`<div>
          <${Choice} value=${again} set=${pickAgain} attr="data-wiz-again" opts=${[['yes', 'ออกป้ายใหม่แทน', 'ข้อมูลรถเหมือนป้ายเดิม', arrears || !free.length], ['no', 'ยังไม่ออก', 'บันทึกเฉพาะป้ายหาย']]} />
          ${arrears ? html`<p class="small warn-text" data-wiz-arrears>ห้องนี้ค้างชำระค่าส่วนกลาง ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ</p>` : !free.length && ty ? html`<p class="small warn-text" data-wiz-no-free>ไม่มีเลขป้าย ${ty} ว่าง เพิ่มเลขป้ายได้ที่ หน้าแรก › จัดการข้อมูลทะเบียนและป้าย › เพิ่มเลขป้าย</p>` : ''}
          ${issuing && ty ? html`<${SerialBig} data=${data} pfx=${ty} t=${t} setT=${setT} />` : ''}</div>`,
        why: !again ? 'เลือกข้อใดข้อหนึ่ง' : issuing && !t.serial ? 'ไม่มีเลขป้ายว่าง' : '' },
      ...(issuing && oldNoPlate ? [plateStep(t, setT, warn, 'ป้ายเดิมไม่มีทะเบียนรถ ทะเบียนรถคันนี้?')] : []),
      ...(issuing ? [{ ...statusStep(t, setT, u, expiry), q: 'มอบป้ายใหม่ให้แล้วหรือยัง?' }] : []),
      okStep(html`<${Sentence}>${say}</${Sentence}>`, issuing && warn.length ? html`<${PlateWarn} w=${warn} />` : '')];
    return html`<${Steps} id="lost" title="ป้ายหาย" list=${list} nav=${nav} save=${save} saveLabel=${issuing ? 'บันทึก ป้ายหายและออกป้ายใหม่' : 'บันทึก ป้ายหาย'} danger=${!issuing} ...${job} />`;
  }

  // ── คืนป้าย (P9): a reason list. Every reason sets ยกเลิก, คืนป้ายแล้ว also sets the return date (field clean-up step 4).
  // A ป้าย already ยกเลิก that comes back later is listed too, with only คืนป้ายแล้ว. The reason goes in the ป้าย's
  // หมายเหตุ, which guards do not see. ──
  const RETURN = [['คืนป้ายแล้ว', 'ยกเลิก', 'ได้ป้ายคืนมาที่สำนักงาน', true], ['ขายรถ', 'ยกเลิก', 'ป้ายไปกับรถ ยกเลิกป้าย'], ['ไม่ได้คืนป้าย', 'ยกเลิก', 'ยกเลิกป้าย และเพิ่มงานติดตาม "ตามคืนป้าย"'], ['ออกผิด', 'ยกเลิก', 'ออกป้ายให้ผิดคันหรือผิดห้อง']];
  const lateBack = t => String(t.tag_status || '').trim() === CANCELLED && !returned(t);
  function ReturnWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [serial, setSerial] = useState(''), [reason, setReason] = useState('');
    const u = unitOf[room], tags = tagsOf(data, room), mine = tags.filter(x => onCar(x) || lateBack(x));
    const tag = mine.find(x => x.serial === serial), late = !!tag && lateBack(tag);
    const job = useJob('return', !!room && mine.length > 0);
    const reasons = late ? RETURN.filter(x => x[3]) : RETURN;
    const r = reasons.find(x => x[0] === reason), st = r ? r[1] : '', back = !!(r && r[3]);
    // An orange ป้าย goes with a CO or MO (committee rule). Retiring the last one leaves the OR on its own.
    const orLeft = tag && /^(CO|MO)/.test(tag.serial) && !mine.some(x => x.serial !== serial && /^(CO|MO)/.test(x.serial)) ? mine.filter(x => /^OR/.test(x.serial) && held(x)) : [];
    const say = tag && (late ? html`ได้ป้าย <b>${serial}</b> ของ <b>${unitLabel(u)}</b> คืนแล้ววันนี้ ป้ายยกเลิกอยู่แล้ว งานติดตาม "ตามคืนป้าย" ของป้ายนี้จะปิดให้เอง`
      : html`เลิกใช้ป้าย <b>${serial}</b> ของ <b>${unitLabel(u)}</b> (${plateOf(tag)}) เหตุผล: ${reason} สถานะเป็น "${st}"${back ? ' ได้ป้ายคืนวันนี้' : ''}${sees(guardSees(tag, u, st))}
      ${reason === 'ไม่ได้คืนป้าย' ? ' และเพิ่มงานติดตาม "ตามคืนป้าย"' : ''}`);
    const save = async () => {
      const fields = Object.assign({ tag_status: st, notes: addNote(tag.notes, (late ? 'คืนป้าย ' : 'เลิกใช้ป้าย: ' + reason + ' ') + today(), ' · ') }, back ? { returned_on: today() } : {});
      const list = [[{ action: 'updateTag', serial, fields }, 'บันทึกไม่สำเร็จ: ']];
      if (reason === 'ไม่ได้คืนป้าย') list.push(...chase(data, room, tag, ''));
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${x => { setRoom(x); const m = tagsOf(data, x).filter(t => onCar(t) || lateBack(t)); setSerial(m.length === 1 ? m[0].serial : ''); setReason(''); job.setMsg(null); }} />
          ${u && html`<${UnitCard} u=${u} tags=${tags} />${!mine.length ? html`<div class="msg bad" data-wiz-block>ห้องนี้ไม่มีป้ายที่ใช้อยู่ หรือป้ายที่ยกเลิกแล้วรอคืน</div>` : ''}`}`,
        why: !u ? 'เลือกห้องก่อน' : !mine.length ? 'ห้องนี้ไม่มีป้ายที่ใช้อยู่' : '' },
      { id: 'tag', label: 'ป้าย', q: 'คืนป้ายใบไหน?', body: html`<${TagPick} tags=${mine} serial=${serial} set=${x => { setSerial(x); setReason(''); }} />`, why: !tag ? 'เลือกป้าย' : '' },
      { id: 'reason', label: 'เหตุผล', q: late ? 'ป้ายนี้ยกเลิกแล้ว ได้ป้ายคืนแล้วใช่ไหม?' : 'ทำไมเลิกใช้ป้าย?', body: html`<${Choice} value=${reason} set=${setReason} attr="data-wiz-reason" opts=${reasons.map(([k, s2, sub, b]) => [k, k, sub + ' (' + s2 + (b ? ' · คืนป้ายแล้ว' : '') + ')'])} />
          ${orLeft.length ? html`<p class="small warn-text" data-wiz-or-left>ป้ายส้ม ${orLeft.map(x => x.serial).join(', ')} ของห้องนี้ใช้คู่กับป้ายนี้ ควรคืนป้ายส้มด้วย</p>` : ''}`,
        why: !reason ? 'เลือกเหตุผล' : '' },
      okStep(html`<${Sentence}>${say}</${Sentence}>`)];
    return html`<${Steps} id="return" title="คืนป้าย" list=${list} nav=${nav} save=${save} saveLabel="บันทึก เลิกใช้ป้าย" danger=${true} ...${job} />`;
  }

  // ── ขายห้อง (P17): new owner, and for each ป้าย in use a forced choice. Retired ป้าย go ยกเลิก before the owner changes.
  // The old owner is kept as one line in the unit's หมายเหตุ. ──
  function SoldWiz({ data, unitOf, reload, nav, openUnit }) {
    const [room, setRoom] = useState(''), [f, setF] = useState({ owner_title: '', ...blankOwner }), [keep, setKeep] = useState({});
    const u = unitOf[room], tags = tagsOf(data, room), mine = tags.filter(held);
    const job = useJob('sold', !!room);
    const allSet = mine.every(x => keep[x.serial]);
    const kept = mine.filter(x => keep[x.serial] === 'keep');
    const orAlone = kept.some(x => /^OR/.test(x.serial)) && !kept.some(x => /^(CO|MO)/.test(x.serial));
    const name = [f.owner_title, f.owner_first_name, f.owner_last_name].filter(Boolean).join(' ');
    const after = u ? { ...u, owner_company: '' } : null;
    const say = u && html`<b>${unitLabel(u)}</b> เปลี่ยนเจ้าของร่วมเป็น <b>${name}</b> โทร ${f.owner_phone}
      ${mine.map(x => keep[x.serial] === 'keep' ? html` ป้าย <b>${x.serial}</b> ให้เจ้าของใหม่ใช้ต่อ${sees(guardSees(x, after))}` : html` ป้าย <b>${x.serial}</b> เลิกใช้${sees(guardSees(x, after, 'ยกเลิก'))}`)}
      ชื่อเจ้าของเดิมเก็บไว้ในหมายเหตุของห้อง`;
    const save = async () => {
      const list = mine.filter(x => keep[x.serial] === 'stop').map(x => [{ action: 'updateTag', serial: x.serial, fields: { tag_status: 'ยกเลิก', notes: addNote(x.notes, 'ขายห้อง เจ้าของใหม่ไม่ใช้ป้ายนี้ ' + today(), ' · ') } }, 'เลิกใช้ป้าย ' + x.serial + ' ไม่สำเร็จ ยังไม่ได้เปลี่ยนเจ้าของ: ']);
      const past = 'เจ้าของเดิม: ' + [ownerName(u), u.owner_phone && 'โทร ' + u.owner_phone].filter(Boolean).join(' ') + ' ขายห้อง ' + today();
      list.push([{ action: 'updateUnit', room_no: room, fields: { owner_title: f.owner_title, owner_first_name: f.owner_first_name.trim(), owner_last_name: f.owner_last_name.trim(), owner_company: '',
        owner_phone: f.owner_phone, owner_phone_2: '', notes: addNote(u.notes, past, '\n') } }, 'บันทึกเจ้าของใหม่ไม่สำเร็จ: ']);
      await job.run(list, reload, html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit} />`);
    };
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); setKeep({}); job.setMsg(null); }} />${u && html`<${UnitCard} u=${u} tags=${tags} />`}`, why: !u ? 'เลือกห้องก่อน' : '' },
      { id: 'name', label: 'ชื่อเจ้าของใหม่', q: 'เจ้าของใหม่ชื่ออะไร?', body: html`<div class="ask-row">
          <label class="f box">คำนำหน้า<select value=${f.owner_title} onChange=${e => setF({ ...f, owner_title: e.target.value })}>${['', ...((data.lists && data.lists.titles) || [])].map(x => html`<option value=${x}>${x || '—'}</option>`)}</select><span class="eg">ไม่ต้องเลือกก็ได้</span></label>
          <${Box} label="ชื่อเจ้าของใหม่" eg="เช่น สมชาย" k="owner_first_name" f=${f} set=${setF} /><${Box} label="นามสกุลเจ้าของใหม่" eg="เช่น ใจดี" k="owner_last_name" f=${f} set=${setF} /></div>`,
        why: !filled(f.owner_first_name) || !filled(f.owner_last_name) ? 'ใส่ชื่อและนามสกุลเจ้าของใหม่' : '' },
      { id: 'phone', label: 'เบอร์เจ้าของใหม่', q: 'เบอร์โทรของเจ้าของใหม่?', body: html`<div class="ask-row"><${Box} label="โทรศัพท์เจ้าของใหม่" eg="ตัวเลข 9 หรือ 10 หลัก เช่น 0812345678" k="owner_phone" f=${f} set=${setF} mono=${true} /></div>`,
        why: !phoneOk(f.owner_phone) ? 'เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9 หรือ 10 หลัก' : '' },
      ...(mine.length ? [{ id: 'tags', label: 'ป้ายของห้อง', q: 'ป้ายของห้องนี้ ให้เจ้าของใหม่ใช้ต่อไหม?', body: html`<div>${mine.map(x => html`<div class="tag-choice" key=${x.serial} data-sold-tag=${x.serial}>
          <b class="mono">${x.serial}</b> <span class="small">${plateOf(x)} · ${x.tag_status}</span>
          <${Choice} value=${keep[x.serial] || ''} set=${v => setKeep({ ...keep, [x.serial]: v })} attr="data-wiz-keep" opts=${[['keep', 'ให้เจ้าของใหม่ใช้ต่อ'], ['stop', 'เลิกใช้ป้ายนี้']]} /></div>`)}</div>`,
        why: !allSet ? 'เลือกให้ครบทุกป้าย' : orAlone ? 'ป้ายส้มต้องใช้คู่กับป้าย CO หรือ MO ถ้าเลิกใช้ CO หรือ MO ต้องเลิกใช้ป้ายส้มด้วย' : '' }] : []),
      okStep(html`<${Sentence}>${say}</${Sentence}>`)];
    return html`<${Steps} id="sold" title="ขายห้อง" list=${list} nav=${nav} save=${save} saveLabel="บันทึก เจ้าของใหม่" ...${job} />`;
  }

  // ── ค้างชำระ / ชำระแล้ว (P6): one box on the unit, said in plain words first (review A10). ──
  function FeeWiz({ data, unitOf, reload, nav, openUnit, to: to0 }) {
    const [room, setRoom] = useState(''), [to, setTo] = useState(to0 || ''), [o, setO] = useState(blankOwner);
    const u = unitOf[room], tags = tagsOf(data, room);
    const job = useJob('fee', !!room);
    const cur = u ? (u.common_fee_status || PAID) : '';
    const need = u ? ownerNeeds(u, false) : {};
    const car = tags.filter(onCar);
    const expired = tags.filter(x => String(x.tag_status || '').trim() === 'หมดอายุ');
    const toArrears = to === ARREARS;
    const list0 = car.map(x => x.serial).join(', ');
    const say = u && (toArrears
      ? html`ตั้ง <b>${unitLabel(u)}</b> เป็นค้างชำระค่าส่วนกลาง ป้ายทุกใบของห้องนี้${list0 ? ' (' + list0 + ')' : ''} จะถูกระงับทันที${sees('ระงับสิทธิ์จอด')} (รปภ. ไม่เห็นเหตุผล) และห้องนี้ออกป้ายใหม่ไม่ได้จนกว่าจะชำระ`
      : html`ตั้ง <b>${unitLabel(u)}</b> เป็นชำระปกติ ยกเลิกการระงับ${list0 ? ' ป้าย ' + car.map(x => x.serial + ' รปภ. สแกนแล้วจะเห็น: ' + guardSees(x, { ...u, common_fee_status: PAID })).join(', ') : ' ห้องนี้ไม่มีป้ายที่ใช้อยู่'}`);
    const save = () => job.run([[{ action: 'updateUnit', room_no: room, fields: Object.assign({ common_fee_status: to }, ownerFixFields(need, o)) }, 'บันทึกไม่สำเร็จ: ']], reload,
      html`<${Done} say=${say} room=${room} u=${u} openUnit=${openUnit}>${!toArrears && expired.length ? html`<p class="msg warn" data-fee-expired-done>ป้าย ${expired.map(x => x.serial).join(', ')} ตั้งสถานะเป็นหมดอายุไว้ ต้องเปลี่ยนสถานะป้ายเองด้วย</p>` : ''}<//>`);
    const list = [
      { id: 'unit', label: 'ห้อง', body: html`<${UnitPick} data=${data} room=${room} onPick=${r => { setRoom(r); job.setMsg(null); }} />
          ${u && html`<${UnitCard} u=${u} tags=${tags}><span class=${'pill ' + (cur === ARREARS ? 'bad' : 'ok')} data-fee-now>ค่าส่วนกลาง: ${cur}</span><//>`}`, why: !u ? 'เลือกห้องก่อน' : '' },
      ...(u && need.name ? [ownerStep(need, o, setO)] : []),
      { id: 'fee', label: 'ค่าส่วนกลาง', q: 'ค่าส่วนกลางของห้องนี้?', body: html`<${Choice} value=${to} set=${setTo} attr="data-wiz-fee" opts=${[[ARREARS, 'ค้างชำระ', 'ป้ายทุกใบของห้องถูกระงับ'], [PAID, 'ชำระปกติ', 'ยกเลิกการระงับ']]} />
          ${u ? html`<p class="small">ตอนนี้: ${cur}</p>` : ''}`,
        why: !to ? 'เลือกข้อใดข้อหนึ่ง' : to === cur ? 'ห้องนี้เป็น "' + cur + '" อยู่แล้ว' : '' },
      okStep(html`<${Sentence}>${say}</${Sentence}>`, !toArrears && expired.length ? html`<p class="msg warn" data-fee-expired>ป้าย ${expired.map(x => x.serial).join(', ')} ตั้งสถานะเป็นหมดอายุไว้ การชำระไม่ได้แก้สถานะป้าย ต้องเปลี่ยนสถานะป้ายเองด้วย (เปิดห้องหลังบันทึก)</p>` : '')];
    return html`<${Steps} id="fee" title=${toArrears ? 'ค้างชำระ' : 'ชำระแล้ว'} list=${list} nav=${nav} save=${save}
      saveLabel=${toArrears ? 'บันทึก ระงับสิทธิ์จอด' : 'บันทึก ชำระแล้ว'} danger=${toArrears} ...${job} />`;
  }

  // ── Home ──
  const JOBS = { issue: [IssueWiz], handover: [HandoverWiz], movein: [MoveInWiz], renew: [RenewWiz], moveout: [MoveOutWiz], car: [CarWiz], lost: [LostWiz],
    return: [ReturnWiz], sold: [SoldWiz], arrears: [FeeWiz, { to: ARREARS }], paid: [FeeWiz, { to: PAID }] };
  const OFFICE = 'เฉพาะสำนักงาน';
  // One picture tile: a large icon, the name, at most a short grey line, and a count badge when something waits.
  const Tile = ({ cls, attr, icon, size, label, sub, n, off, onClick }) => html`<button type="button" class=${'home-tile ' + cls} ...${attr}
    aria-label=${label + (n ? ' ' + n + ' รายการ' : '') + (off ? ' ' + OFFICE : '')} disabled=${!!off} title=${off ? OFFICE : ''} onClick=${onClick}>
    <span class="tile-icon"><${Icon} name=${icon} size=${size} stroke=${1.5} /></span><b class="tile-name">${label}</b>
    ${sub ? html`<span class="tile-sub">${sub}</span>` : ''}${n ? html`<span class="count">${n}</span>` : ''}</button>`;
  // What waits in each group, for the badge on its tile.
  const groupCount = (g, c) => g === 'office' ? c.handover : g === 'money' ? c.money : g === 'guard' ? (c.items || 0) + (c.vios || 0) : g === 'reg' ? c.fix : 0;
  function Home({ data, ro, portal, unitOf, overview, counts, reload, openUnit, go, setOr, job, jobN, nav, group, openGroup }) {
    const [q, setQ] = useState('');
    const rows = useMemo(() => searchUnits(data, q), [data, q]);
    if (job && !ro && JOBS[job]) {
      const [C, extra] = JOBS[job];
      return html`<${C} key=${job + ':' + jobN} data=${data} unitOf=${unitOf} reload=${reload} nav=${nav} openUnit=${openUnit} ...${extra || {}} />`;
    }
    const g = group && GROUPS.find(x => x[0] === group);
    if (g) {
      const tiles = g[3].filter(([, , o]) => !o.portal || portal);
      const jobTile = ([k, icon, o]) => { const off = ro && (o.job || o.office);
        return html`<${Tile} key=${k} cls="job" attr=${{ 'data-home-btn': k }} icon=${icon} size=${48} label=${o.label || JOB_TITLES[k]} sub=${off ? OFFICE : o.sub}
          n=${counts[k]} off=${off} onClick=${() => o.or ? setOr(true) : o.job ? nav.open(k) : go(o.tab, o.blank)} />`; };
      return html`<div class="group-page" data-group-page=${group}><div class="tiles jobs">${tiles.map(jobTile)}</div></div>`;
    }
    return html`<div class="home" data-home>
      <div class="home-search">
        <input data-home-search value=${q} onChange=${e => setQ(e.target.value)} placeholder="ค้นหาห้อง เช่น 303 หรือ 3/34" aria-label="ค้นหาห้อง" />
        ${q.trim() ? html`<div class="home-hits">${rows.length ? html`<${UnitHits} rows=${rows} attr="data-home-result" onPick=${r => openUnit(r)} max=${15} scans=${data.last_scans || {}} />` : html`<p class="small" data-home-none>ไม่พบห้องที่ตรงกับ "${q}"</p>`}</div>` : ''}
      </div>
      ${overview}
      <div class="tiles groups" data-home-tiles>${GROUPS.map(([k, title, icon]) => html`<${Tile} key=${k} cls="group" attr=${{ 'data-home-group': k }} icon=${icon} size=${60}
        label=${title} n=${groupCount(k, counts)} onClick=${() => openGroup(k)} />`)}</div>
    </div>`;
  }
  return { Home, searchUnits, guardSees, JOBS };
}
