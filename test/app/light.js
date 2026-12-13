// ─────────────────────────────────────────────────────────────────────────────
// Flashlight mode (P, 11 Dec 2026). Many windshields are dark tinted and the car park is dark at night, so staff
// need light to read the ป้าย through the glass, then type its number.
//
// "เปิดไฟฉาย" stops the QR scanner and turns on the phone's flash. Browsers can only switch the flash through a
// running camera, so a camera stream stays open in the background with nothing shown and nothing scanned.
// Where the browser cannot switch the flash (older iPhones, some browsers), the screen itself turns white at full size
// as a weaker light, with the tag number box on it. The light goes off with "ปิดไฟ", when the scanner is opened
// again, or when the app is hidden.
// ─────────────────────────────────────────────────────────────────────────────
export function withLight(Base) {
  return class extends Base {
    componentDidMount() {
      if (super.componentDidMount) super.componentDidMount();
      this.lightOffNow = () => this.lightOff();
      this.onLightVis = () => { if (document.visibilityState === 'hidden') this.lightOff(); };
      window.addEventListener('pagehide', this.lightOffNow);
      document.addEventListener('visibilitychange', this.onLightVis);
    }
    componentWillUnmount() {
      if (super.componentWillUnmount) super.componentWillUnmount();
      this.lightOff();
      window.removeEventListener('pagehide', this.lightOffNow);
      document.removeEventListener('visibilitychange', this.onLightVis);
    }

    async lightOn() {
      this.stopCam();
      this.setState({ light: 'starting' });
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no camera');
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        const track = stream.getVideoTracks()[0];
        this.lightStream = stream;
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        // Some phones do not list torch among the capabilities but still accept it, so try it either way.
        await track.applyConstraints({ advanced: [{ torch: true }] });
        const set = track.getSettings ? track.getSettings() : {};
        if (!(caps.torch || set.torch)) throw new Error('no torch');
        this.setState({ light: 'flash' });
      } catch (e) {
        this.stopLightStream();
        this.setState({ light: 'screen' });
      }
    }
    stopLightStream() { if (this.lightStream) { this.lightStream.getTracks().forEach(t => t.stop()); this.lightStream = null; } }
    lightOff() { this.stopLightStream(); if (this.state.light) this.setState({ light: null }); }

    async startCam(ref, onCode) {
      // The scanner needs the camera, so the light goes off first.
      if (this.state.light && (!ref || ref === this.videoRef)) this.lightOff();
      return super.startCam(ref, onCode);
    }

    renderVals() {
      const v = super.renderVals();
      const L = this.state.light;
      const lookup = () => { const s = this.state.manual; if (s && this.go(s) !== false) this.lightOff(); };
      return {
        ...v,
        lightBtn: v.isScan && !L ? () => this.lightOn() : false,
        lightBar: L === 'flash' || L === 'starting' ? { text: L === 'flash' ? 'ไฟฉายเปิดอยู่ (กล้องสแกนปิด)' : 'กำลังเปิดไฟฉาย…', off: () => this.lightOff() } : false,
        lightScreen: L === 'screen' ? { off: () => this.lightOff(), lookup, manual: v.manual, setManual: v.setManual, keyDown: e => { if (e.key === 'Enter') lookup(); },
          note: 'โทรศัพท์นี้เปิดไฟแฟลชจากเว็บไม่ได้ จึงใช้หน้าจอสีขาวแทน เพิ่มความสว่างหน้าจอให้สุด' } : false,
      };
    }
  };
}
