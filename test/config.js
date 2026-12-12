// TEST SYSTEM settings. This copy never contacts the live Apps Script or Google Sheet.
// test.invalid is caught by mock/backend.js, which runs the Apps Script code in the browser on test data.
export default {
  scriptUrl: 'https://test.invalid/exec',
  writeKey: 'bxt50-test-only',
  tagYear: 2570,
  demoData: false,
  appUrl: 'https://phemarajata.github.io/bxt50-tags/test/',
};
