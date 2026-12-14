// Per-phone sign-in pause, the phone's side (P, 14 Dec 2026; test site build 42). See DEVICE_MAX_FAILED in
// mock/apps-script.gs. Each phone or computer keeps a random id (sent with every sign-in) and, after its first good
// sign-in, a device pass from the script. Wrong PINs then pause only that phone, and a stranger's wrong PINs can't
// pause a phone that holds a pass. Used by the phone app (app/main.js) and the office page (office/desk.js).
const ID = 'bxt-device', PASS = 'bxt-device-pass';
const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => ('0' + b.toString(16)).slice(-2)).join('');
export function deviceFields() {
  let dev = '';
  try { dev = localStorage.getItem(ID) || ''; if (!/^[A-Za-z0-9_-]{8,64}$/.test(dev)) { dev = rnd(); localStorage.setItem(ID, dev); } } catch (e) { dev = ''; }
  let dt = ''; try { dt = localStorage.getItem(PASS) || ''; } catch (e) {}
  return dt ? { dev, dt } : { dev };
}
export function keepDevicePass(j) { try { if (j && j.ok && j.dt) localStorage.setItem(PASS, j.dt); } catch (e) {} }
// Thai text for a refused sign-in, or '' to leave the old message.
export function signInError(j) {
  if (!j || j.ok) return '';
  if (j.error === 'locked_device') return 'ใส่ PIN ผิดหลายครั้ง เครื่องนี้ต้องรอ ' + (j.minutes || 15) + ' นาที แล้วจึงลองใหม่ได้ เครื่องอื่นยังเข้าใช้ได้ตามปกติ';
  if (j.error === 'pin' && j.left != null) return 'รหัส PIN ไม่ถูกต้อง · ลองได้อีก ' + j.left + ' ครั้ง ก่อนเครื่องนี้ต้องรอ 15 นาที';
  return '';
}
