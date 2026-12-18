// ─────────────────────────────────────────────────────────────────────────────
// Saving a violation report, faster and with fewer steps (P, 17 Dec 2026, tried first as test site build 52).
//
// Faster ("เวลาที่ใช้ในการเซฟ record ช้ามาก"). After the script saved a report, the app used to wait for the whole
// register to load again before it moved on. Now it moves on as soon as the report is saved, and the register
// loads again in the background.
//
// Saves on its own once the PIN is right ("หลังจากพิมพ์ผิด สี่หลักแล้วถ้าถูกให้เซฟอัตโนมัติ"). With the confirm box
// ticked, typing the 4th digit of the PIN saves the report. A wrong PIN clears the box, and the next 4 digits try again.
//
// Back to scanning ("หลังจากเซฟข้อมูลแล้วเด้งไปหน้าสแกนทันที"). After a report is saved, the app goes back to the
// screen the work started from, the QR scanner or the plate lookup, ready for the next car, and says it was saved.
// A guard who still has to check the plate on that ป้าย stays on the ป้าย until the check is done (plate.js).
// ─────────────────────────────────────────────────────────────────────────────
export function withSaveFlow(Base) {
  return class extends Base {
    async save(...a) {
      const S = this.state, vio = S.screen === 'edit' && S.editKind === 'vio';
      if (vio && S.saving) return;
      if (vio) this.loadLater = true;
      try { return await super.save(...a); } finally { this.loadLater = false; }
    }
    load(...a) {
      if (this.loadLater) { this.loadLater = false; setTimeout(() => { super.load(...a); }, 0); return Promise.resolve(); }
      return super.load(...a);
    }

    async post(body) {
      const j = await super.post(body);
      if (body && body.action === 'addViolation' && j && j.ok) this.vioSaved = { id: j.violation_id || '', queued: !!j.queued };
      return j;
    }

    backToScan(note) {
      const from = this.scanFrom === 'lookup' && (this.state.role === 'office' || this.state.role === 'committee') && this.openLookup ? 'lookup' : 'scan';
      const savedNote = note ? { text: note } : null;
      clearTimeout(this.noteTimer); this.noteTimer = setTimeout(() => this.setState({ savedNote: null }), 15000);
      if (from === 'lookup') { this.openLookup(); this.setState({ savedNote }); return; }
      if (this.stopCam) this.stopCam();
      this.setState({ screen: 'scan', serial: null, pf: null, lookupError: '', manual: '', savedNote }, () => { try { this.startCam(); } catch (e) {} });
    }

    componentDidUpdate(prevProps, prevState) {
      if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
      const S = this.state;
      if (S.screen === 'scan' || S.screen === 'lookup') this.scanFrom = S.screen;
      // A report was just saved and the app went back to its ป้าย: go on to the scanner instead.
      if (this.vioSaved && prevState.screen === 'edit' && S.screen === 'record') {
        const sv = this.vioSaved; this.vioSaved = null;
        const pending = this.platePending && this.platePending();
        if (!pending || !S.serial) this.backToScan(sv.queued ? 'เก็บรายงานไว้ในเครื่องแล้ว จะส่งเองเมื่อมีสัญญาณ' : 'บันทึกรายงานแล้ว' + (sv.id ? ' · ' + sv.id : ''));
      }
      if (S.screen !== 'edit' && this.vioSaved && prevState.screen === 'edit' && S.screen !== 'record') this.vioSaved = null;
      // 4th digit of the PIN, box ticked: save.
      if (S.screen === 'edit' && S.editKind === 'vio' && !S.saving && S.confirmChecked && (S.confirmPin || '').length === 4 && (prevState.confirmPin || '').length !== 4) this.save();
      if (S.savedNote && S.screen !== 'scan' && S.screen !== 'lookup') this.setState({ savedNote: null });
    }

    renderVals() {
      const v = super.renderVals();
      return { ...v, savedNote: (this.state.savedNote || {}).text || false };
    }
  };
}
