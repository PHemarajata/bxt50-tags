// ─────────────────────────────────────────────────────────────────────────────
// Phone navigation and camera safety (6 Dec 2026, from P's test on an iPhone).
//
//   Rescan       the result screen has a large "สแกนป้ายถัดไป" button that goes straight back to the
//                scanner and opens the camera, so nobody needs the browser's back button.
//   Camera       the camera is switched off when the page is hidden or put in the back/forward cache, and
//                when its track ends. Before this, coming back with back or forward could show the dark
//                scanner box with the scan line moving but no picture (iOS keeps the old state, not the camera).
//
// Back and forward (P's wish list item 5, live build 32, 14 Dec 2026, tried first as test site build 34). Before this, the browser's back button
// and every "← กลับ" went to the scanner, so a guard reading the scan list lost their place.
//   Path         the app keeps the screens a person moved through since the scanner: for example
//                scanner > scan list > scan report, or scanner > plate check list > CO001 > form.
//                The scanner is the start of every path, so back never leaves the app.
//   Bar          a bar under the header has "‹ ย้อนกลับ" and "ไปต่อ ›", each naming the screen it goes to.
//                Back returns to the previous screen at the same place in the list (same filter, same scroll).
//                Forward returns to the screen just left with back.
//   Phone back   the phone's back gesture and the browser's back button do the same as "‹ ย้อนกลับ". On the
//                scanner they stay put. They also close the plate camera or the screen light first if it is open.
//   Limits       forward never reopens a ป้าย from the scanner (that would log a second scan and ask for a second
//                plate check) and never reopens a form (a saved form could be saved twice). A guard's plate
//                check still has to be done before leaving a ป้าย, with the bar too (app/plate.js).
//   Browser forward is not used: the app keeps one extra history entry so the back gesture lands inside it,
//   and that entry clears the browser's own forward list. The "ไปต่อ ›" button does that job.
// ─────────────────────────────────────────────────────────────────────────────
const NAMES = { scan: 'หน้าสแกน', edit: 'แบบฟอร์ม', users: 'จัดการผู้ใช้', history: 'ประวัติการกระทำผิด', scans: 'รายการสแกน',
  scanReport: 'รายงานสแกน', checks: 'รายการตรวจทะเบียน', teach: 'สอนตัวอักษร' };
const MAX_PATH = 30;
const keyOf = p => p && [p.screen, p.serial || '', p.kind || '', p.rid || ''].join('|');
// Screens that the forward button may not reopen (see Limits above).
const noForward = (from, to) => to.screen === 'edit' || (to.screen === 'record' && from.screen === 'scan');

export function withNav(Base) {
  return class extends Base {
    componentDidMount() {
      super.componentDidMount();
      this.navPath = []; this.navPos = -1;
      try { history.replaceState({ bxt: 'base' }, ''); } catch (e) {}
      this.trap();
      this.onPop = () => {
        // Stay in the app: put back the entry the browser just took away.
        this.navDepth = 0; this.trap();
        if (!this.state.role) return;
        if (this.state.plateCam && this.stopPlateCam) { this.stopPlateCam(); return; }
        if (this.state.light && this.lightOff) { this.lightOff(); return; }
        this.navBack();
      };
      this.camOff = () => { if (this.stream || this.state.cam === 'on') this.stopCam(); };
      this.onShow = e => { if (e.persisted) this.camOff(); };
      this.onVis = () => { if (document.visibilityState === 'hidden') this.camOff(); };
      this.onNavScroll = () => { const p = this.navPath[this.navPos]; if (p && !this.navMoving) p.y = window.scrollY; };
      window.addEventListener('popstate', this.onPop);
      window.addEventListener('pagehide', this.camOff);
      window.addEventListener('pageshow', this.onShow);
      document.addEventListener('visibilitychange', this.onVis);
      window.addEventListener('scroll', this.onNavScroll, { passive: true });
      this.navTrack();
    }
    componentWillUnmount() {
      super.componentWillUnmount();
      window.removeEventListener('popstate', this.onPop);
      window.removeEventListener('pagehide', this.camOff);
      window.removeEventListener('pageshow', this.onShow);
      document.removeEventListener('visibilitychange', this.onVis);
      window.removeEventListener('scroll', this.onNavScroll);
    }
    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      this.trap();
      this.navTrack();
    }
    // While someone is signed in, keep one extra history entry so the back button lands inside the app.
    trap() {
      if (this.state.role && !this.navDepth) { try { history.pushState({ bxt: 'app' }, ''); this.navDepth = 1; } catch (e) {} }
    }

    // ── the path ────────────────────────────────────────────────────────────
    navPlace() {
      const S = this.state; if (!S.role) return null;
      const p = { screen: S.screen || 'scan', y: 0 };
      if (p.screen === 'record' || p.screen === 'edit') p.serial = S.serial || '';
      if (p.screen === 'edit') p.kind = S.editKind || '';
      if (p.screen === 'scanReport') p.rid = this.navRid || '';
      return p;
    }
    // Called after every render: notes where the person is now. A move made by the app's own buttons is added
    // to the path. A move to the screen just behind (an old "← กลับ" button, a form that saved and went back to
    // its ป้าย) counts as going back, so the path never holds the same two screens one after the other.
    navTrack() {
      const now = this.navPlace();
      if (!now) { this.navPath = []; this.navPos = -1; return; }
      const cur = this.navPath[this.navPos];
      if (cur && keyOf(cur) === keyOf(now)) return;
      if (this.navMoving) { this.navMoving = false; }
      const prev = this.navPath[this.navPos - 1], next = this.navPath[this.navPos + 1];
      if (prev && keyOf(prev) === keyOf(now)) this.navPos--;
      else if (next && keyOf(next) === keyOf(now)) this.navPos++;
      else { this.navPath = this.navPath.slice(0, this.navPos + 1).concat(now); this.navPos = this.navPath.length - 1; }
      // The scanner is the start of every path.
      if (now.screen === 'scan') { this.navPath = this.navPath.slice(this.navPos); this.navPos = 0; }
      if (this.navPath.length > MAX_PATH) { const cut = this.navPath.length - MAX_PATH; this.navPath = this.navPath.slice(cut); this.navPos = Math.max(0, this.navPos - cut); }
      // A form left behind is not offered again by forward.
      const here = this.navPath[this.navPos], ahead = this.navPath[this.navPos + 1];
      if (here && ahead && noForward(here, ahead)) this.navPath = this.navPath.slice(0, this.navPos + 1);
      this.setState(st => (st.navV === keyOf(here) + this.navPath.length + ':' + this.navPos ? null : { navV: keyOf(here) + this.navPath.length + ':' + this.navPos }));
    }
    navLeave() {
      // A guard has to finish the plate check before leaving a ป้าย (app/plate.js).
      if (this.platePending && this.platePending()) { this.setState({ prBlock: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); return false; }
      return true;
    }
    navBack() {
      if (this.navPos <= 0) { if (this.state.screen !== 'scan' && this.navLeave()) this.navGo({ screen: 'scan', y: 0 }); return; }
      if (!this.navLeave()) return;
      this.navGo(this.navPath[this.navPos - 1]);
    }
    navForward() {
      const to = this.navPath[this.navPos + 1];
      if (!to || !this.navLeave()) return;
      this.navGo(to);
    }
    // Opens a screen on the path again, keeping the list's filter and scroll. Lists are reloaded quietly in the
    // background, so a change made on a report shows without a spinner.
    navGo(p) {
      const S = this.state, y = p.y || 0;
      this.navMoving = true;
      if (S.screen === 'scan' && p.screen !== 'scan') this.stopCam();
      const scroll = () => requestAnimationFrame(() => window.scrollTo(0, y));
      switch (p.screen) {
        case 'scan': this.stopCam(); this.setState({ screen: 'scan', serial: null, lookupError: '', manual: '' }, scroll); break;
        case 'record': this.setState({ screen: 'record', serial: p.serial }, scroll); break;
        case 'edit': this.setState({ screen: 'edit', serial: p.serial }, scroll); break;
        case 'users': this.openUsers(); break;
        case 'scanReport': this.navRid = p.rid; this.openReport(p.rid, false, true); break;
        case 'scans': case 'checks': {
          const list = p.screen, have = list === 'scans' ? S.scans : S.checks;
          if (!have) { if (list === 'scans') this.openScans(); else this.openChecks(); break; }
          this.setState({ screen: list, rm: null, rmDone: '' }, scroll);
          this.post({ action: list === 'scans' ? 'scans' : 'plateChecks' })
            .then(j => { if (j && j.ok && this.state.screen === list) this.setState(list === 'scans' ? { scans: j.scans } : { checks: j.checks }); }).catch(() => {});
          break;
        }
        default: this.setState({ screen: p.screen }, scroll);
      }
    }
    async openReport(scanId, ...rest) { this.navRid = scanId; return super.openReport(scanId, ...rest); }

    async startCam(ref, onCode) {
      await super.startCam(ref, onCode);
      // If the camera stops by itself (another app took it, the phone locked), show the tap-to-scan button again.
      const track = this.stream && this.stream.getVideoTracks()[0];
      if (track) track.addEventListener('ended', () => this.camOff());
    }
    navName(p) { return !p ? '' : p.screen === 'record' ? p.serial : (NAMES[p.screen] || ''); }
    renderVals() {
      const v = super.renderVals();
      const rescan = () => { this.setState({ screen: 'scan', serial: null, lookupError: '', manual: '' }, () => this.startCam()); };
      const out = { ...v, rescan, back: rescan };
      if (this.state.role && this.navPath) {
        const pos = this.navPos, prev = pos > 0 ? this.navPath[pos - 1] : (this.state.screen !== 'scan' ? { screen: 'scan' } : null), next = this.navPath[pos + 1];
        out.navBar = (prev || next) ? {
          back: () => this.navBack(), canBack: !!prev, backLabel: prev ? '‹ ' + this.navName(prev) : '‹ ย้อนกลับ',
          fwd: () => this.navForward(), canFwd: !!next, fwdLabel: next ? this.navName(next) + ' ›' : 'ไปต่อ ›',
        } : false;
        // The scan report's own back button goes back along the path too, so it returns to the list it came from.
        if (v.reportView && prev && (prev.screen === 'scans' || prev.screen === 'checks')) out.reportView = { ...v.reportView, back: () => this.navBack() };
      }
      return out;
    }
  };
}
