// Starts the app: the logic (unchanged from Claude Design) plus the screens in view.js.
import { AppLogic } from './logic.js';
import { view } from './view.js';
import { withRegistry } from './registry.js';
import { withNav } from './nav.js';
import { withViolationEdit } from './vio-edit.js';
import { withOffense } from './offense.js';
import { withScans } from './scans.js';
import { withLight } from './light.js';
import { withPlateRead } from './plate.js';
import { withVerdict } from './verdict.js';
import { withOutbox } from './outbox.js';
import { withHelpers } from './helpers.js';
import { withNoTag } from './notag.js';
import { withSaveFlow } from './saveflow.js';
import { withPhotoLib } from './photolib.js';
import { deviceFields, keepDevicePass, signInError } from './device.js';
import CONFIG from '../config.js';

// Lowest Apps Script version (v in its doGet reply) that has every action this build uses.
const MIN_SCRIPT_V = 4;

// Thai copy for the connection error. Shown on the login screen when the Apps Script cannot be reached.
const CONN_ERR = {
  checking: 'กำลังตรวจสอบการเชื่อมต่อฐานข้อมูล… กรุณารอสักครู่แล้วลองอีกครั้ง',
  bad: 'เชื่อมต่อฐานข้อมูลไม่ได้ ตอนนี้จึงยังเข้าใช้งานไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด "ตรวจสอบอีกครั้ง" หากยังไม่ได้ กรุณาแจ้งสำนักงานนิติฯ',
  old: 'สคริปต์ฐานข้อมูลเป็นเวอร์ชันเก่า ตอนนี้จึงยังเข้าใช้งานไม่ได้ กรุณาแจ้งสำนักงานนิติฯ ให้ deploy สคริปต์เวอร์ชันใหม่',
  none: 'ยังไม่ได้ตั้งค่าที่อยู่ฐานข้อมูล (scriptUrl ใน config.js) กรุณาแจ้งสำนักงานนิติฯ',
};
const SCRIPT_TEXT = {
  bad: 'ฐานข้อมูลไม่ตอบสนอง',
  old: 'สคริปต์เป็นเวอร์ชันเก่า — ต้อง deploy เวอร์ชันใหม่',
  none: 'ยังไม่ได้ตั้งค่าฐานข้อมูล',
};

// Sign in as soon as the 4th PIN digit is typed (P's wish list item 8, tried first as test site build 37, 14 Dec 2026).
// The "เข้าใช้งาน" button and the Enter key still work. A wrong PIN empties the box as before, so the next 4 digits are
// a new try. Only the sign-in box does this, not the boxes for setting a new PIN.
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
// withViolationEdit adds closing and editing a violation, office only (app/vio-edit.js).
// withOffense adds the plate check and one-tap offense reports on the record screen (app/offense.js).
// withScans saves every scan, makes a report image for each one and the Excel export (app/scans.js, app/export.js).
// withLight adds the flashlight mode on the scan screen (app/light.js).
// withPlateRead reads the plate and checks it against the ป้าย's plate. Guards must do it before the next scan
// (app/plate.js). It sits outside withNav so it can hold the next-scan and back buttons.
// These four came from the test site (/test/, builds 11 to 29), where P tried them on a phone.
// withVerdict puts the big จอดได้ / ห้ามจอด block on top of the ป้าย screen (app/verdict.js, test build 41).
// withNoTag reports a car with no ป้าย (app/notag.js, test build 51). withSaveFlow saves a violation report faster,
// saves on the 4th PIN digit and goes back to scanning after a save (app/saveflow.js, test build 51).
class App extends withPhotoLib(withHelpers(withVerdict(withSaveFlow(withNoTag(withPlateRead(withViolationEdit(withNav(withLight(withScans(withOffense(withRegistry(withOutbox(AppLogic))))))))))))) {
  // Sample records and the test PINs 1111/2222/3333 appear only when demo mode is switched on on purpose:
  // ?demo=1 in the address (training and guide screenshots) or demoData: true in config.js.
  // Otherwise an unreachable Apps Script shows a connection error instead of sample data.
  demoOn() { return this.guideDemo() || this.props.demoData === true; }
  demo() { return this.demoOn() && this.state.script !== 'ok'; }

  componentDidMount() {
    super.componentDidMount();
    // A session saved by an earlier demo visit has no token. Drop it rather than show the scan screen with no data.
    const u = this.state.user;
    if (u && !u.token && !this.demoOn()) this.logout();
  }

  // Never show the sample register as if it were real (P's wish list item 4, tried on the test site build 31, 14 Dec 2026).
  // With a saved sign-in, a reopen whose script check failed used to load demo/tags-demo.csv, so a real ป้าย such as
  // CO001 read as not issued. Now the app checks the script once more, and if it still can't reach it, it keeps the
  // register empty (or keeps the real one it already had) and says the register did not load.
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

  async login() {
    if (this.demoOn() || this.state.script === 'ok') return super.login();
    if (!/^\d{4}$/.test(this.state.pin)) return super.login();
    // Not connected: check once more, then sign in for real or explain why not. Never fall back to test PINs.
    this.setState({ loggingIn: true, pinError: '' });
    await this.pingScript();
    if (this.state.script === 'ok') { this.setState({ loggingIn: false }); return super.login(); }
    this.setState({ loggingIn: false, pin: '', pinError: 'เข้าใช้งานไม่ได้ในขณะนี้ เพราะเชื่อมต่อฐานข้อมูลไม่ได้' });
  }

  renderVals() {
    const v = withAutoPin(this, super.renderVals());
    if (this.demoOn()) return v;
    const s = this.state.script || 'none';
    const down = s !== 'ok';
    return {
      ...v,
      demoLogin: false,
      demoChips: false,
      connError: v.isLogin && down && s !== 'checking' ? (CONN_ERR[s] || CONN_ERR.bad) : false,
      scriptText: SCRIPT_TEXT[s] || v.scriptText,
      pinError: v.pinError && String(v.pinError).replace(' — ใช้ PIN ทดลองไปก่อน', ' — กรุณาแจ้งสำนักงานนิติฯ ให้ deploy สคริปต์เวอร์ชันใหม่'),
    };
  }

  componentDidUpdate(prevProps, prevState) {
    super.componentDidUpdate(prevProps, prevState);
    // Start each new screen at the top (a tag result opened from low on the page used to open scrolled down).
    const S = this.state;
    if (prevState.screen !== S.screen || prevState.serial !== S.serial || prevState.role !== S.role) window.scrollTo(0, 0);
  }
  // Wait for the script check to reach this.state before load() reads it. Without this, a phone that reopens the
  // app with a saved sign-in loads before the check lands, and shows the sample list instead of the register.
  async pingScript() {
    await super.pingScript();
    await new Promise(r => this.setState({}, r));
    // The scan log, plate checks and letter learning need script version 4 (Dec 2026). An older script would leave
    // guards stuck at the required plate check, so treat it as out of date and say so on the sign-in screen.
    if (this.state.script === 'ok' && !(+this.state.scriptV >= MIN_SCRIPT_V)) await new Promise(r => this.setState({ script: 'old' }, r));
  }
  // Sign-out time: the script's current IDLE_MINUTES (60, P, 13 Dec 2026) wins over the number saved at sign-in, so a
  // phone that signed in under an older script (5 minutes) moves to the new time without signing in again.
  idleMin() { return (this.state.script === 'ok' && +this.state.idleMin) || super.idleMin(); }
  // Per-phone sign-in pause (app/device.js, test build 42): sign-ins carry this phone's id and pass, and a refused
  // sign-in says how many tries this phone has left, or that only this phone has to wait.
  async post(body) {
    const signIn = body && (body.action === 'login' || body.action === 'redeem');
    const j = await super.post(signIn ? { ...body, ...deviceFields() } : body);
    if (signIn) { keepDevicePass(j); const msg = signInError(j); if (msg) throw new Error(msg); }
    return j;
  }
  render() { return view(this.renderVals()); }
}

ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App, CONFIG));
