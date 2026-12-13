// Starts the app: the logic (unchanged from Claude Design) plus the screens in view.js.
import { AppLogic } from './logic.js';
import { view } from './view.js';
import { withRegistry } from './registry.js';
import { withNav } from './nav.js';
import { withOffense } from './offense.js';
import { withScans } from './scans.js';
import { withLight } from './light.js';
import { withPlateRead } from './plate.js';
import CONFIG from '../config.js';

// Sign in as soon as the 4th PIN digit is typed (P's wish list item 8, 14 Dec 2026). The "เข้าใช้งาน" button and the
// Enter key still work. A wrong PIN empties the box as before, so the next 4 digits are a new try. Only the sign-in
// box does this, not the boxes for setting a new PIN.
const withAutoPin = (app, v) => (!v.setPin || app.state.role) ? v : {
  ...v,
  setPin: e => {
    v.setPin(e);
    app.setState({}, () => { const S = app.state; if (!S.role && !S.loggingIn && !S.redeemMode && /^\d{4}$/.test(S.pin || '')) app.login(); });
  },
};

// withRegistry adds orange tags, suspension, violation photos, and moves tag editing to the desktop page (app/registry.js).
// withNav adds the rescan button, keeps the browser back button inside the app, and switches the camera off
// when the page is hidden (app/nav.js).
// withOffense adds the plate check and one-tap offense reports on the record screen (app/offense.js).
// withScans saves every scan and makes a report image for each one (app/scans.js).
// withLight adds the flashlight mode on the scan screen (app/light.js).
// withPlateRead reads the plate from a photo and checks it against the ป้าย's plate. Guards must do it before the next
// scan (app/plate.js). It sits outside withNav so it can hold the next-scan and back buttons.
class App extends withPlateRead(withNav(withLight(withScans(withOffense(withRegistry(AppLogic)))))) {
  componentDidUpdate(prevProps, prevState) {
    super.componentDidUpdate(prevProps, prevState);
    // Start each new screen at the top (a tag result opened from low on the page used to open scrolled down).
    const S = this.state;
    if (prevState.screen !== S.screen || prevState.serial !== S.serial || prevState.role !== S.role) window.scrollTo(0, 0);
  }
  // Wait for the script check to reach this.state before load() reads it. Without this, a phone that reopens the
  // app with a saved sign-in loads before the check lands, and shows the sample list instead of the register.
  async pingScript() { await super.pingScript(); await new Promise(r => this.setState({}, r)); }
  // Never show the sample register as if it were real (P's wish list item 4, 13 Dec 2026). With a saved sign-in, a
  // reopen whose script check failed used to load demo/tags-demo.csv, so a real ป้าย such as CO001 read as not issued.
  // Now the app checks the script once more, and if it still can't reach it, it keeps the register empty (or keeps the
  // real one it already had) and says the register did not load. The sample list stays for ?demo=1 only.
  demoOn() { return this.guideDemo() || this.props.demoData === true; }
  async load() {
    if (this.demoOn() || this.state.script === 'ok') return super.load();
    // The first check is still running. componentDidMount loads again once it lands.
    if (this.state.script === 'checking') { this.setState(st => st.sync === 'live' ? null : { sync: 'loading' }); return; }
    const u = this.state.user;
    if (u && u.token) {
      this.setState(st => st.sync === 'live' ? null : { sync: 'loading' });
      await this.pingScript();
      if (this.state.script === 'ok') return super.load();
    }
    this.setState(st => st.sync === 'live' ? { sync: 'error' } : { tags: [], vios: [], sync: u && u.token ? 'error' : 'locked' });
  }
  // With no register loaded, a lookup would say "ไม่พบเลขป้าย" for a real ป้าย. Say the register isn't loaded instead.
  go(serial, ...rest) {
    if (!this.demoOn() && !(this.state.tags || []).length) {
      const msg = this.state.sync === 'loading' ? 'ทะเบียนยังโหลดไม่เสร็จ กรุณารอสักครู่แล้วลองอีกครั้ง'
        : 'ยังโหลดทะเบียนไม่ได้ จึงตรวจป้ายไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด "โหลดใหม่" ด้านล่าง';
      if (this.state.lookupError !== msg) this.setState({ lookupError: msg });
      return false;
    }
    return super.go(serial, ...rest);
  }
  // Sign-out time: the script's current IDLE_MINUTES (60, P, 13 Dec 2026) wins over the number saved at sign-in, so a
  // phone that signed in under an older script (5 minutes) moves to the new time without signing in again.
  idleMin() { return (this.state.script === 'ok' && +this.state.idleMin) || super.idleMin(); }
  renderVals() { return withAutoPin(this, super.renderVals()); }
  render() { return view(this.renderVals()); }
}

ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App, CONFIG));
