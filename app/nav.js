// ─────────────────────────────────────────────────────────────────────────────
// Phone navigation and camera safety (6 Dec 2026, from P's test on an iPhone).
//
//   Rescan       the result screen has a large "สแกนป้ายถัดไป" button that goes straight back to the
//                scanner and opens the camera, so nobody needs the browser's back button.
//   Back button  each screen after the scanner gets its own browser history entry. The browser's back
//                button (or a swipe back) moves back inside the app: a form goes back to its result, a result
//                goes back to the scanner, and on the scanner it stays put instead of leaving the app.
//   Camera       the camera is switched off when the page is hidden or put in the back/forward cache, and
//                when its track ends. Before this, coming back with back or forward could show the dark
//                scanner box with the scan line moving but no picture (iOS keeps the old state, not the camera).
// ─────────────────────────────────────────────────────────────────────────────
export function withNav(Base) {
  return class extends Base {
    componentDidMount() {
      super.componentDidMount();
      try { history.replaceState({ bxt: 'base' }, ''); } catch (e) {}
      this.trap();
      this.onPop = () => {
        const S = this.state;
        if (!S.role) return;
        if (S.screen === 'edit' && S.serial) this.setState({ screen: 'record' });
        else if (S.screen !== 'scan') { this.stopCam(); this.setState({ screen: 'scan', serial: null }); }
        // Stay in the app: put back the entry the browser just took away.
        this.navDepth = 0; this.trap();
      };
      this.camOff = () => { if (this.stream || this.state.cam === 'on') this.stopCam(); };
      this.onShow = e => { if (e.persisted) this.camOff(); };
      this.onVis = () => { if (document.visibilityState === 'hidden') this.camOff(); };
      window.addEventListener('popstate', this.onPop);
      window.addEventListener('pagehide', this.camOff);
      window.addEventListener('pageshow', this.onShow);
      document.addEventListener('visibilitychange', this.onVis);
    }
    componentWillUnmount() {
      super.componentWillUnmount();
      window.removeEventListener('popstate', this.onPop);
      window.removeEventListener('pagehide', this.camOff);
      window.removeEventListener('pageshow', this.onShow);
      document.removeEventListener('visibilitychange', this.onVis);
    }
    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      this.trap();
    }
    // While someone is signed in, keep one extra history entry so the back button lands inside the app.
    trap() {
      if (this.state.role && !this.navDepth) { try { history.pushState({ bxt: 'app' }, ''); this.navDepth = 1; } catch (e) {} }
    }
    async startCam(ref, onCode) {
      await super.startCam(ref, onCode);
      // If the camera stops by itself (another app took it, the phone locked), show the tap-to-scan button again.
      const track = this.stream && this.stream.getVideoTracks()[0];
      if (track) track.addEventListener('ended', () => this.camOff());
    }
    renderVals() {
      const v = super.renderVals();
      const rescan = () => { this.setState({ screen: 'scan', serial: null, lookupError: '', manual: '' }, () => this.startCam()); };
      return { ...v, rescan, back: rescan };
    }
  };
}
