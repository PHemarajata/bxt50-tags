// Helpers a guard can turn on (P, 14 Dec 2026: "options for guard to turn on assisting functions"). Test site build 44.
// The button "ตัวช่วย" on the scan screen opens a short list of switches. Each phone keeps its own choice
// (localStorage), so a guard who needs them turns them on once on the gate phone:
//   สั่นเมื่อแสดงผล   buzz when the verdict shows (on unless turned off): 1 short = จอดได้, 3 long = ห้ามจอด
//   เสียงเตือน        a beep: 1 high = จอดได้, 3 low = ห้ามจอด, 2 = ตรวจทะเบียนต่อ
//   อ่านผลออกเสียง     the phone says the verdict word in Thai (จอดได้, ห้ามจอด ...). Never the reason a ป้าย is
//                     suspended, which guards don't see.
//   ตัวหนังสือใหญ่     the whole app one size larger, and the verdict block larger still
//   ภาษามลายู         a Malay line under the Thai verdict, for guards who speak Patani Malay (Yawi). Written in
//                     Rumi (Latin letters). The words need checking by a guard who speaks it before going live.
//                     With อ่านผลออกเสียง also on, the phone says it in Malay after Thai, if it has a Malay voice.
// Sound needs a tap on the page first (phone browsers block sound until then), so the beep starts with the first tap.

const KEY = 'bxt-helpers';
const DEF = { buzz: true, beep: false, voice: false, big: false, malay: false };
// Standard Malay, Rumi. To be checked by a Patani Malay speaker.
export const MALAY = { ok: 'Boleh letak kenderaan', bad: 'Tidak boleh letak kenderaan', check: 'Periksa nombor plat', skip: 'Plat tidak diperiksa' };
const TONES = { ok: [[880, 0.18]], bad: [[220, 0.32], [220, 0.32], [220, 0.32]], check: [[520, 0.15], [520, 0.15]], skip: [[440, 0.15]] };
const LIST = [
  ['buzz', 'สั่นเมื่อแสดงผล', 'สั้น 1 ครั้ง = จอดได้ · ยาว 3 ครั้ง = ห้ามจอด'],
  ['beep', 'เสียงเตือน', 'เสียงสูง 1 ครั้ง = จอดได้ · เสียงต่ำ 3 ครั้ง = ห้ามจอด'],
  ['voice', 'อ่านผลออกเสียง', 'โทรศัพท์พูดผล เช่น "จอดได้" หรือ "ห้ามจอด"'],
  ['big', 'ตัวหนังสือใหญ่', 'ขยายทั้งแอปให้อ่านง่ายขึ้น'],
  ['malay', 'ภาษามลายู · Bahasa Melayu', 'เพิ่มคำภาษามลายูใต้ผล'],
];

export function readHelpers() { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (e) { return { ...DEF }; } }

export const withHelpers = Base => class extends Base {
  componentDidMount() {
    if (super.componentDidMount) super.componentDidMount();
    this.setState({ helpers: readHelpers() }, () => this.applyBig());
    // Phone browsers allow sound only after a tap. Wake the sound on the first tap after the beep is turned on.
    this.wakeAudio = () => { const a = this.audio; if (a && a.state === 'suspended') a.resume().catch(() => {}); };
    window.addEventListener('pointerdown', this.wakeAudio, { passive: true, capture: true });
  }
  componentWillUnmount() {
    if (super.componentWillUnmount) super.componentWillUnmount();
    window.removeEventListener('pointerdown', this.wakeAudio, { capture: true });
  }
  helper(k) { return (this.state.helpers || readHelpers())[k]; }
  setHelper(k, on) {
    const h = { ...(this.state.helpers || readHelpers()), [k]: on };
    try { localStorage.setItem(KEY, JSON.stringify(h)); } catch (e) {}
    this.setState({ helpers: h }, () => {
      this.applyBig();
      // Try it at once, so the guard hears or feels what was turned on.
      if (on && k === 'beep') { this.audioCtx(); this.beep('ok'); }
      if (on && k === 'voice') this.say('ok');
      if (on && k === 'buzz') { try { navigator.vibrate && navigator.vibrate([80]); } catch (e) {} }
    });
  }
  applyBig() {
    const root = document.getElementById('root'); if (!root) return;
    root.style.zoom = this.helper('big') ? '1.15' : '';
  }
  audioCtx() {
    if (!this.audio) { const C = window.AudioContext || window.webkitAudioContext; if (C) try { this.audio = new C(); } catch (e) {} }
    if (this.audio && this.audio.state === 'suspended') this.audio.resume().catch(() => {});
    return this.audio;
  }
  beep(kind) {
    const a = this.audioCtx(); if (!a) return;
    let t = a.currentTime + 0.02;
    (TONES[kind] || []).forEach(([f, d]) => {
      try {
        const o = a.createOscillator(), g = a.createGain();
        o.frequency.value = f; o.type = 'square'; g.gain.value = 0.18;
        o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + d);
      } catch (e) {}
      t += d + 0.12;
    });
  }
  say(kind) {
    const ss = window.speechSynthesis, U = window.SpeechSynthesisUtterance; if (!ss || !U) return;
    const VERDICT_WORD = { ok: 'จอดได้', bad: 'ห้ามจอด', check: 'ตรวจทะเบียนต่อ', skip: 'ไม่ได้ตรวจทะเบียน' };
    try {
      ss.cancel();
      const th = new U(VERDICT_WORD[kind] || ''); th.lang = 'th-TH'; th.rate = 0.95; ss.speak(th);
      if (this.helper('malay') && MALAY[kind]) {
        const voices = (ss.getVoices && ss.getVoices()) || [];
        if (!voices.length || voices.some(x => /^ms/i.test(x.lang))) { const ms = new U(MALAY[kind]); ms.lang = 'ms-MY'; ms.rate = 0.95; ss.speak(ms); }
      }
    } catch (e) {}
  }
  verdictSignal(v) {
    if (this.helper('buzz')) super.verdictSignal(v);
    if (this.helper('beep')) this.beep(v.kind);
    if (this.helper('voice')) this.say(v.kind);
  }
  renderVals() {
    const v = super.renderVals(), S = this.state, h = S.helpers || readHelpers();
    const out = { ...v };
    if (v.verdict) out.verdict = { ...v.verdict, big: !!h.big, alt: h.malay ? MALAY[v.verdict.kind] : false };
    out.openHelpers = S.role && v.isScan ? () => this.setState({ helpOpen: !S.helpOpen }) : false;
    out.helpersOn = LIST.filter(([k]) => k !== 'buzz' && h[k]).length;
    out.helpers = S.role && S.helpOpen && v.isScan ? {
      close: () => this.setState({ helpOpen: false }),
      items: LIST.map(([k, label, sub]) => ({ k, label, sub, on: !!h[k], flip: () => this.setHelper(k, !h[k]) })),
    } : false;
    return out;
  }
};
