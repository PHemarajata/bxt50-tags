// Big verdict on the ป้าย screen (P, 14 Dec 2026: "big verdict screen"). Test site build 41.
// Before this, whether the car may park was a small 13px label next to the ป้าย number. Now the top of the screen is
// one large coloured block with a big mark and one or two words, so a guard can read it at arm's length, at night,
// or with little Thai reading:
//   green  ✓  จอดได้                 ป้าย usable and (for guards) the plate on the car matches
//   amber  ↓  ตรวจทะเบียนต่อ         ป้าย usable, the required plate check is still to do (guards)
//   red    ✕  ห้ามจอด                ป้าย suspended, expired, lost, cancelled, returned, not issued or not picked up,
//                                    or the plate on the car does not match
//   grey   –  ไม่ได้ตรวจทะเบียน       the guard recorded a reason instead of a plate check (no car, no photo)
// The second line is the ป้าย status as before (ระงับสิทธิ์จอด and so on). Guards still never see why a ป้าย is
// suspended: the line comes from status(), which hides the reason from guards (app/registry.js).
// The phone also buzzes when a verdict first shows: one short buzz for green, three long ones for red. withHelpers
// (app/helpers.js) adds sound and a spoken verdict for guards who turn them on.
export const VERDICT = {
  ok: { word: 'จอดได้', bg: '#1B7F3B', fg: '#fff', mark: 'ok' },
  check: { word: 'ตรวจทะเบียนต่อ', bg: '#C77700', fg: '#fff', mark: 'down' },
  bad: { word: 'ห้ามจอด', bg: '#B3261E', fg: '#fff', mark: 'no' },
  skip: { word: 'ไม่ได้ตรวจทะเบียน', bg: '#5B6B85', fg: '#fff', mark: 'dash' },
};
export const BUZZ = { ok: [80], bad: [300, 120, 300, 120, 300], check: [80, 80, 80], skip: [] };

export const withVerdict = Base => class extends Base {
  verdictOf() {
    const S = this.state;
    if (S.screen !== 'record' || !S.serial) return null;
    const rec = this.record(S.serial); if (!rec || !rec.serial) return null;
    const st = this.status(rec);
    if (!st.ok) return { kind: 'bad', line: st.text, sub: st.sub };
    if (S.prDone === 'ไม่ตรง') return { kind: 'bad', line: 'ทะเบียนรถไม่ตรงกับป้าย', sub: 'แจ้งสำนักงานนิติฯ' };
    if (S.prDone === 'ไม่ได้ตรวจ') return { kind: 'skip', line: st.text, sub: 'บันทึกเหตุผลแล้ว' };
    if (this.platePending && this.platePending()) return { kind: 'check', line: st.text, sub: 'สแกนหรือถ่ายรูปทะเบียนรถคันนี้ด้านล่าง' };
    return { kind: 'ok', line: S.prDone === 'ตรง' ? 'ป้ายใช้ได้ · ทะเบียนตรง' : st.text, sub: st.sub };
  }
  componentDidUpdate(prevProps, prevState) {
    super.componentDidUpdate && super.componentDidUpdate(prevProps, prevState);
    const v = this.verdictOf(), key = v ? this.state.serial + ':' + v.kind : '';
    if (key && key !== this.verdictKey) { this.verdictKey = key; this.verdictSignal && this.verdictSignal(v); }
    if (!v) this.verdictKey = '';
  }
  verdictSignal(v) {
    try { const p = BUZZ[v.kind]; if (p && p.length && navigator.vibrate) navigator.vibrate(p); } catch (e) {}
  }
  renderVals() {
    const out = super.renderVals(), v = this.verdictOf();
    return { ...out, verdict: v ? { ...VERDICT[v.kind], kind: v.kind, line: v.line, sub: v.sub } : false };
  }
};
