// ─────────────────────────────────────────────────────────────────────────────
// The daily report as a PDF file made by the page itself (P, 17 Dec 2026: a PDF saved from the browser's print box
// "cannot be highlighted with Preview in mac and cannot be marked and save in acrobat").
// The page builds the file with pdfmake (MIT license, ../vendor/pdfmake-0.2.23.min.js) and Sarabun
// (SIL Open Font License, ../ds/fonts/Sarabun-Report-*.ttf), so every PDF has the same real, selectable text
// whichever browser or computer makes it. The two Sarabun files carry one change, made by tools/sarabun-report-font.py:
// the sara aa that comes out of a sara am has its own glyph, so a PDF reader copies "ำ" and "า" correctly.
// pdfmake breaks lines only at spaces, and Thai has none between words, so the page breaks each cell into lines
// itself, at word ends (Intl.Segmenter), measuring with the same font.
// No imports, so the page and its tests load it the same way.
// ─────────────────────────────────────────────────────────────────────────────
const LIB = '../vendor/pdfmake-0.2.23.min.js';
const FONTS = { normal: 'Sarabun-Report-Regular.ttf', bold: 'Sarabun-Report-Bold.ttf' };
const FONT_DIR = '../ds/fonts/';
const FAMILY = 'SarabunReport';
export const PAGE = { w: 841.89, h: 595.28, margin: 28 }; // A4 across, 10 mm margins
const NAVY = '#0C2340', ORANGE = '#E8762B', LINE = '#C9CFDA';
export const SIZE = 9, PAD = 4;

let loading = null;
const loadLib = () => window.pdfMake ? Promise.resolve() : (loading = loading || new Promise((res, rej) => {
  const sc = document.createElement('script'); sc.src = LIB; sc.onload = res; sc.onerror = () => { loading = null; rej(new Error('lib')); }; document.head.appendChild(sc);
}));

const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
let fontsReady = null;
// The font files go to pdfmake (as its file list) and to the page (to measure text the same way the PDF draws it).
const loadFonts = () => fontsReady = fontsReady || (async () => {
  const vfs = {}, faces = [];
  for (const [w, file] of Object.entries(FONTS)) {
    const r = await fetch(FONT_DIR + file); if (!r.ok) throw new Error('font');
    const buf = await r.arrayBuffer(); vfs[file] = b64(buf);
    const face = new FontFace(FAMILY, buf, { weight: w === 'bold' ? '700' : '400' }); await face.load(); document.fonts.add(face); faces.push(face);
  }
  window.pdfMake.vfs = Object.assign({}, window.pdfMake.vfs || {}, vfs);
  window.pdfMake.fonts = Object.assign({}, window.pdfMake.fonts || {}, { [FAMILY]: { normal: FONTS.normal, bold: FONTS.bold, italics: FONTS.normal, bolditalics: FONTS.bold } });
})().catch(e => { fontsReady = null; throw e; });

// Text width in points, measured on a canvas with the report font.
const canvasMeasure = () => {
  const ctx = document.createElement('canvas').getContext('2d');
  return (text, size, bold) => { ctx.font = (bold ? '700 ' : '400 ') + size + 'px ' + FAMILY; return ctx.measureText(text).width; };
};

// Breaks text into lines no wider than width, at word ends. A word longer than the line is split between letters
// (never between a letter and its vowel or tone mark).
const segmenter = gran => { try { return new Intl.Segmenter('th', { granularity: gran }); } catch (e) { return null; } };
const WORDS = segmenter('word'), GRAPHEMES = segmenter('grapheme');
const pieces = (t, seg) => seg ? [...seg.segment(t)].map(x => x.segment) : t.split(/(\s+)/).filter(Boolean);
// Words, keeping runs like 08:10, 3/34 or V0101 whole (a break only at a space or next to Thai letters).
const THAI = /[\u0E00-\u0E7F]/;
const words = t => pieces(t, WORDS).reduce((out, w) => {
  const last = out[out.length - 1];
  if (last && !/\s$/.test(last) && !/^\s/.test(w) && !THAI.test(last.slice(-1)) && !THAI.test(w[0])) out[out.length - 1] = last + w; else out.push(w);
  return out;
}, []);
export function wrapText(text, width, measure, size, bold) {
  const out = [];
  String(text == null ? '' : text).split(/\r?\n/).forEach(para => {
    let line = '';
    const push = () => { out.push(line.replace(/\s+$/, '')); line = ''; };
    for (const w of words(para)) {
      if (measure(line + w, size, bold) <= width) { line += w; continue; }
      if (line.trim()) push(); else line = '';
      if (/^\s+$/.test(w)) continue;
      if (measure(w, size, bold) <= width) { line = w; continue; }
      for (const g of (GRAPHEMES ? pieces(w, GRAPHEMES) : [...w])) {
        if (line && measure(line + g, size, bold) > width) push();
        line += g;
      }
    }
    push();
  });
  return out.join('\n');
}

// Column widths in points from the Excel widths (w), after a narrow # column.
export function colWidths(cols) {
  const room = PAGE.w - PAGE.margin * 2 - 22 - (cols.length + 1) * PAD * 2;
  const sum = cols.reduce((a, c) => a + (c.w || 14), 0);
  return [22].concat(cols.map(c => Math.floor(room * (c.w || 14) / sum)));
}

// The document for pdfmake. sections: [{ title, cols: [{ label, w }], rows: [[text...]], pics?: { rowIndex: [dataUrl] } }].
export function dayPdfDef({ name, by, stamp, note, summary, sections }, measure) {
  const fit = (t, w, bold, size) => wrapText(t, Math.max(10, w - PAD * 2) * 0.97, measure, size || SIZE, bold);
  const layout = { hLineColor: () => LINE, vLineColor: () => LINE, hLineWidth: () => 0.6, vLineWidth: () => 0.6,
    paddingLeft: () => PAD, paddingRight: () => PAD, paddingTop: () => 2, paddingBottom: () => 2 };
  const head = (t, w) => ({ text: fit(t, w, true), bold: true, color: '#FFFFFF', fillColor: NAVY });
  const body = PAGE.w - PAGE.margin * 2;
  const content = [
    { columns: [
      { width: '*', stack: [{ text: 'BRIXTON PHAHOL 50 · ทะเบียนป้ายจอดรถ', color: ORANGE, bold: true, fontSize: 8, characterSpacing: 0.5 },
        { text: fit(name, body * 0.62, true, 16), bold: true, fontSize: 16, color: NAVY }] },
      { width: 'auto', text: 'สร้างเมื่อ ' + stamp + (by ? ' · โดย ' + by : ''), fontSize: 8, color: '#5B6B85', margin: [0, 14, 0, 0] }] },
    { canvas: [{ type: 'line', x1: 0, y1: 0, x2: body, y2: 0, lineWidth: 2, lineColor: ORANGE }], margin: [0, 4, 0, 8] },
  ];
  if (note) content.push({ table: { widths: [body - PAD * 2 - 2], body: [[{ stack: [{ text: 'บันทึกส่งเวร', bold: true }, { text: fit(note, body - 4) }] }]] },
    layout: { ...layout, hLineColor: () => ORANGE, vLineColor: () => ORANGE }, margin: [0, 0, 0, 8] });
  if (summary && summary.length) content.push({ table: { widths: [110, 420], body: summary.map(([k, v]) => [head(k, 110), { text: fit(v, 420) }]) }, layout, margin: [0, 0, 0, 6] });
  sections.forEach(s => {
    content.push({ text: s.title + ' (' + s.rows.length + ')', bold: true, fontSize: 12, color: NAVY, margin: [0, 10, 0, 4] });
    if (!s.rows.length) { content.push({ text: 'ไม่มี' }); return; }
    const widths = colWidths(s.cols);
    const rows = [[head('#', widths[0])].concat(s.cols.map((c, i) => head(c.label, widths[i + 1])))];
    s.rows.forEach((r, n) => {
      rows.push([{ text: String(n + 1) }].concat(r.map((c, i) => ({ text: fit(c, widths[i + 1]) }))));
      const pics = (s.pics && s.pics[n]) || [];
      if (pics.length) rows.push([{ text: '' }, { colSpan: s.cols.length, columns: pics.map(src => ({ image: src, fit: [150, 96], width: 156 })).concat([{ width: '*', text: '' }]), columnGap: 6 }]
        .concat(s.cols.slice(1).map(() => ({}))));
    });
    content.push({ table: { headerRows: 1, dontBreakRows: true, widths, body: rows }, layout });
  });
  return {
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [PAGE.margin, PAGE.margin, PAGE.margin, PAGE.margin + 8],
    info: { title: name, creator: 'Brixton Phahol 50 ทะเบียนป้ายจอดรถ' },
    defaultStyle: { font: FAMILY, fontSize: SIZE, color: NAVY, lineHeight: 1.15 },
    footer: (page, pages) => ({ text: name + ' · หน้า ' + page + '/' + pages, fontSize: 7, color: '#5B6B85', alignment: 'right', margin: [PAGE.margin, 6, PAGE.margin, 0] }),
    content,
  };
}

// A photo as a JPEG of at most 900 px across, so the file stays small and pdfmake can read it (it takes JPEG and PNG).
const toJpeg = src => new Promise(res => {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 900 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    try { res(c.toDataURL('image/jpeg', 0.82)); } catch (e) { res(''); }
  };
  img.onerror = () => res('');
  img.src = src;
});

// Makes the PDF file. Returns a Blob.
export async function buildDayPdf(report) {
  await loadLib(); await loadFonts();
  const sections = [];
  for (const s of report.sections) {
    if (!s.pics) { sections.push(s); continue; }
    const pics = {};
    for (const [n, list] of Object.entries(s.pics)) pics[n] = (await Promise.all(list.map(toJpeg))).filter(Boolean);
    sections.push({ ...s, pics });
  }
  const def = dayPdfDef({ ...report, sections }, canvasMeasure());
  return new Promise((res, rej) => { try { window.pdfMake.createPdf(def).getBlob(res); } catch (e) { rej(e); } });
}
