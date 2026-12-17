// Save now, send later (P, 14 Dec 2026; test site build 43). Parts of the car park have no signal. Before this, a
// scan made there was lost without a word, and a plate check or violation report said "บันทึกไม่สำเร็จ" and the guard
// had to stand and try again. Now a scan, plate check or violation report that can't reach the database is kept on
// the phone (IndexedDB, so violation photos fit) and the guard carries on. A bar under the header says how many are
// waiting, and they go by themselves, oldest first, when the signal is back (every 20 seconds, when the phone says it
// is online again, and after any call that gets through). "ส่งตอนนี้" sends at once.
//
// Rules:
//   Each one keeps who saved it. It goes only while that person is signed in, so a scan is never put under the next
//     guard's name. Each also carries client_id and saved_at: the script (test v8) saves a client_id only once and
//     puts the time the guard saved it in the row, not the time it arrived.
//   A violation report needs the guard's PIN. The PIN is never written to the phone's storage. It stays in memory
//     while the app is open. If the app was closed, or the script says the PIN is wrong, the bar asks for it again.
//   A scan kept on the phone gets a stand-in number (Q...). When it is sent, the plate check and violation made from
//     it get the real scan number before they go.
//   One the script refuses (not a network problem) stays in the bar with the reason, and the guard can delete it.
//
// Placed right above AppLogic in the chain (main.js), so the body is complete (photos, scan_id, plate reading) when
// it is kept, and a kept one is sent exactly as it would have been.

import { keepPhotos } from './keep.js';

const QUEUED = ['scan', 'plateCheck', 'addViolation'];
const LABEL = { scan: 'การสแกน', plateCheck: 'การตรวจทะเบียน', addViolation: 'รายงานความผิด' };
const WAIT_MS = { scan: 6000, plateCheck: 20000, addViolation: 30000 }; // a slow upload is kept, then sent again
const RETRY_MS = 20000;
const STORE = (typeof window !== 'undefined' && window.GasShim ? 'bxt-test:' : 'bxt-') + 'outbox';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 24);

// IndexedDB keeps photos (a violation can carry 6). localStorage only if IndexedDB is missing.
const db = (() => {
  let dbp = null;
  const ok = typeof indexedDB !== 'undefined';
  const open = () => dbp = dbp || new Promise((res, rej) => { const r = indexedDB.open(STORE, 1); r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); }; });
  const tx = (mode, fn) => open().then(d => new Promise((res, rej) => { const t = d.transaction('items', mode), st = t.objectStore('items'); const r = fn(st); t.oncomplete = () => res(r && r.result); t.onerror = t.onabort = () => rej(t.error); }));
  const ls = { get: () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { return []; } }, set: a => { localStorage.setItem(STORE, JSON.stringify(a)); } };
  return {
    all: () => ok ? tx('readonly', st => st.getAll()).then(a => (a || []).sort((x, y) => x.seq - y.seq)) : Promise.resolve(ls.get()),
    put: it => ok ? tx('readwrite', st => st.put(it)) : Promise.resolve(ls.set([...ls.get().filter(x => x.id !== it.id), it].sort((x, y) => x.seq - y.seq))),
    del: id => ok ? tx('readwrite', st => st.delete(id)) : Promise.resolve(ls.set(ls.get().filter(x => x.id !== id))),
  };
})();

const isNetErr = e => !!e && !/^หมดเวลา|no endpoint/.test(String(e.message || ''));
const timeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new TypeError('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });

export const withOutbox = Base => class extends Base {
  componentDidMount() {
    if (super.componentDidMount) super.componentDidMount();
    this.outPins = {}; // violation PINs, in memory only
    this.outItems = [];
    db.all().then(a => { this.outItems = a; this.setState({ outN: a.length }); if (a.length) this.flushOutbox(); }).catch(() => {});
    this.onOnline = () => this.flushOutbox();
    window.addEventListener('online', this.onOnline);
    this.outTimer = setInterval(() => { if (this.outItems.length) this.flushOutbox(); }, RETRY_MS);
  }
  componentWillUnmount() {
    if (super.componentWillUnmount) super.componentWillUnmount();
    window.removeEventListener('online', this.onOnline); clearInterval(this.outTimer);
  }

  async post(body) {
    if (!body || QUEUED.indexOf(body.action) < 0 || !this.state.user) {
      const j = await super.post(body);
      if (this.outItems && this.outItems.length && body && body.action !== 'login' && body.action !== 'redeem') setTimeout(() => this.flushOutbox(), 0);
      return j;
    }
    body = { ...body, client_id: body.client_id || uid(), saved_at: body.saved_at || Date.now() };
    // Keep order: while older ones wait, a new one waits behind them, so a plate check never goes before its scan.
    const mine = this.outItems.filter(x => x.user_id === this.state.user.user_id);
    if (!mine.length && navigator.onLine !== false) {
      try {
        const j = await timeout(super.post(body), WAIT_MS[body.action]);
        return j;
      } catch (e) { if (!isNetErr(e)) throw e; }
    }
    return this.keep(body);
  }

  async keep(body) {
    const u = this.state.user, { pin, key, token, ...rest } = body;
    const it = { id: body.client_id, seq: Date.now() + Math.random(), user_id: u.user_id, user_name: u.name || u.user_id, action: body.action, serial: body.serial || (body.fields || {}).serial || '', body: rest, saved_at: body.saved_at, error: '' };
    if (body.action === 'scan') it.localScan = 'Q' + body.client_id.slice(0, 8).toUpperCase();
    if (body.action === 'addViolation') this.outPins[it.id] = pin;
    try { await db.put(it); } catch (e) { return { ok: false, error: 'เก็บไว้ในเครื่องไม่ได้ (เครื่องเต็ม) ลองอีกครั้งเมื่อมีสัญญาณ' }; }
    this.outItems = [...this.outItems, it];
    this.setState({ outN: this.outItems.length, outMsg: '' });
    if (body.action === 'scan') return { ok: true, queued: true, scan_id: it.localScan };
    if (body.action === 'addViolation') return { ok: true, queued: true, violation_id: 'เก็บไว้ในเครื่อง จะส่งเองเมื่อมีสัญญาณ' };
    return { ok: true, queued: true };
  }

  async flushOutbox(force) {
    const u = this.state.user;
    if (this.outBusy || !u || !u.token || (!force && navigator.onLine === false)) return;
    this.outBusy = true; this.setState({ outSending: true });
    const ids = {}; // stand-in scan number → real one
    let sentAny = false;
    try {
      for (const it of [...this.outItems]) {
        if (it.user_id !== u.user_id) continue;
        if (it.error && !force) continue;
        let body = { ...it.body };
        const fix = v => (v && ids[v]) ? ids[v] : v;
        if (body.scan_id) body.scan_id = fix(body.scan_id);
        if (body.fields && body.fields.scan_id) body.fields = { ...body.fields, scan_id: fix(body.fields.scan_id) };
        if (/^Q[0-9A-F]{8}$/.test(body.scan_id || '') || /^Q[0-9A-F]{8}$/.test((body.fields || {}).scan_id || '')) {
          // Its scan was dropped or still waits: send without the link rather than with a number the Sheet never had.
          if (this.outItems.some(x => x.localScan && x.localScan === (body.scan_id || body.fields.scan_id))) continue;
          if (body.scan_id) body.scan_id = ''; if (body.fields) body.fields = { ...body.fields, scan_id: '' };
        }
        if (it.action === 'addViolation') {
          if (!this.outPins[it.id]) { await this.markOut(it, 'pin'); continue; }
          body.pin = this.outPins[it.id];
        }
        let j;
        try { j = await timeout(super.post(body), WAIT_MS[it.action] * 2); }
        catch (e) { if (isNetErr(e)) break; await this.markOut(it, e.message); continue; }
        if (j && j.error === 'session') break; // signed out: the rest waits for the next sign-in
        if (j && j.ok) {
          sentAny = true;
          if (it.localScan && j.scan_id) {
            ids[it.localScan] = j.scan_id;
            // Rewrite the waiting ones too, in case this run stops before it reaches them.
            for (const o of this.outItems) {
              const b = o.body; let ch = false;
              if (b.scan_id === it.localScan) { b.scan_id = j.scan_id; ch = true; }
              if (b.fields && b.fields.scan_id === it.localScan) { b.fields.scan_id = j.scan_id; ch = true; }
              if (ch) await db.put(o).catch(() => {});
            }
            if (this.scanId === it.localScan) this.scanId = j.scan_id;
          }
          delete this.outPins[it.id];
          await db.del(it.id).catch(() => {});
          this.outItems = this.outItems.filter(x => x.id !== it.id);
          this.setState({ outN: this.outItems.length });
        } else {
          if (j && j.error === 'pin') { delete this.outPins[it.id]; if (force) this.setState({ outMsg: 'PIN ไม่ถูกต้อง ลองอีกครั้ง' }); }
          await this.markOut(it, (j && j.error) || 'ส่งไม่สำเร็จ');
        }
        if (!this.state.user) break; // signed out by the script (session ended)
      }
    } finally {
      this.outBusy = false;
      const sent = this.outItems.length === 0;
      this.setState(st => ({ outSending: false, outN: this.outItems.length, outMsg: sent ? '' : st.outMsg }));
      // Reports sent now show in the ป้าย's history once the register is loaded again.
      if (sentAny && this.state.user) this.load();
    }
  }
  async markOut(it, error) {
    it.error = error === 'pin' ? 'pin' : String(error || '').slice(0, 120);
    await db.put(it).catch(() => {});
    this.outItems = this.outItems.map(x => x.id === it.id ? it : x);
    this.setState({ outN: this.outItems.length });
  }
  async dropOut(id) {
    delete this.outPins[id];
    await db.del(id).catch(() => {});
    this.outItems = this.outItems.filter(x => x.id !== id);
    this.setState({ outN: this.outItems.length, outDrop: null });
  }
  retryOutPin() {
    const pin = this.state.outPin || '';
    if (!/^\d{4}$/.test(pin)) { this.setState({ outMsg: 'PIN ต้องเป็นตัวเลข 4 หลัก' }); return; }
    this.outItems.filter(x => x.action === 'addViolation' && x.error === 'pin' && this.state.user && x.user_id === this.state.user.user_id).forEach(x => { this.outPins[x.id] = pin; x.error = ''; });
    this.setState({ outPin: '', outMsg: '' });
    this.flushOutbox(true);
  }

  renderVals() {
    const v = super.renderVals();
    const S = this.state, items = this.outItems || [];
    if (!items.length) return { ...v, outbox: false, outboxNote: false };
    const u = S.user;
    if (!u) return { ...v, outbox: false, outboxNote: 'มี ' + items.length + ' รายการเก็บไว้ในเครื่องนี้ รอส่ง จะส่งเองหลังเข้าใช้งาน' };
    const mine = items.filter(x => x.user_id === u.user_id), others = items.filter(x => x.user_id !== u.user_id);
    const wait = mine.filter(x => !x.error), needPin = mine.filter(x => x.error === 'pin'), failed = mine.filter(x => x.error && x.error !== 'pin');
    const names = [...new Set(others.map(x => x.user_name))];
    return {
      ...v,
      outboxNote: false,
      outbox: {
        head: wait.length ? 'รอส่ง ' + wait.length + ' รายการ · จะส่งเองเมื่อมีสัญญาณ' : (needPin.length || failed.length) ? 'มีรายการที่ยังส่งไม่ได้' : 'รายการในเครื่องรอเจ้าของเข้าใช้งาน',
        sending: !!S.outSending,
        canSend: !!wait.length && !S.outSending,
        send: () => this.flushOutbox(true),
        msg: S.outMsg || '',
        list: wait.map(x => LABEL[x.action] + (x.serial ? ' ' + x.serial : '')).join(' · '),
        needPin: needPin.length ? {
          text: 'รายงานความผิด ' + needPin.length + ' เรื่องต้องใส่ PIN ของคุณอีกครั้งก่อนส่ง',
          pin: S.outPin || '',
          setPin: e => this.setState({ outPin: String(e.target.value || '').replace(/\D/g, '').slice(0, 4) }),
          go: () => this.retryOutPin(),
        } : false,
        failed: failed.map(x => ({
          text: LABEL[x.action] + (x.serial ? ' ' + x.serial : '') + ' ส่งไม่ได้: ' + x.error,
          dropLabel: S.outDrop === x.id ? 'แตะอีกครั้งเพื่อลบ' : 'ลบรายการนี้',
          drop: () => { if (S.outDrop === x.id) this.dropOut(x.id); else { this.setState({ outDrop: x.id }); setTimeout(() => this.state.outDrop === x.id && this.setState({ outDrop: null }), 4000); } },
        })),
        others: others.length ? 'อีก ' + others.length + ' รายการเป็นของ ' + names.join(', ') + ' จะส่งเมื่อคนนั้นเข้าใช้งานในเครื่องนี้' : '',
        // A report waiting here keeps its photos on the phone (P chose both, 17 Dec 2026): one tap copies them to the
        // camera roll too, so they can be attached again if the report never goes.
        keep: mine.filter(x => x.action === 'addViolation' && ((x.body || {}).photos_b64 || []).length).map(x => ({
          label: 'เก็บรูป ' + x.body.photos_b64.length + ' รูป' + (x.serial ? ' ' + x.serial : '') + ' ไว้ในเครื่อง',
          go: () => keepPhotos(x.body.photos_b64.map(b => 'data:image/jpeg;base64,' + b), x.serial),
        })),
      },
    };
  }
};
