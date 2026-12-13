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
  // Sign-out time: the script's current IDLE_MINUTES (60, P, 13 Dec 2026) wins over the number saved at sign-in, so a
  // phone that signed in under an older script (5 minutes) moves to the new time without signing in again.
  idleMin() { return (this.state.script === 'ok' && +this.state.idleMin) || super.idleMin(); }
  render() { return view(this.renderVals()); }
}

ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App, CONFIG));
