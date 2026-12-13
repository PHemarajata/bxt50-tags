// Renders one PNG card per test tag and an A4 PDF of all cards, using the app's own QR library.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const [,, casesPath, qrLib, outDir] = process.argv;
const cases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
const lib = fs.readFileSync(qrLib, 'utf8');
const color = s => s.startsWith('OR') ? '#E8740C' : s.startsWith('CO') ? '#0C2340' : s.startsWith('MO') ? '#1B7F3B' : s.startsWith('CR') ? '#7A1FA2' : '#A3195B';
const card = (c, i) => `<div class="card" id="c${i}"><div class="top" style="background:${color(c.serial)}">ป้ายทดสอบ · ไม่ใช่ป้ายจริง</div>
<div class="qr" data-v="${c.serial}"></div><div class="sn">${c.serial}</div><div class="t">${c.title}</div><div class="e">ผลที่ควรเห็น: ${c.expect}</div></div>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:A4;margin:10mm}body{margin:0;font-family:Loma,sans-serif;background:#fff}
.grid{display:grid;grid-template-columns:repeat(3,62mm);gap:4mm;justify-content:center}
.card{width:62mm;border:1px solid #bbb;border-radius:3mm;overflow:hidden;break-inside:avoid;padding-bottom:2mm;background:#fff}
.top{color:#fff;font-weight:700;font-size:9pt;text-align:center;padding:1.2mm}
.qr{display:flex;justify-content:center;padding:2mm 0 0}.qr img{width:44mm;height:44mm;image-rendering:pixelated}
.sn{font:800 18pt 'JetBrains Mono',monospace;text-align:center;letter-spacing:1px}
.t{font-size:9pt;font-weight:700;text-align:center;padding:0 2mm;min-height:8mm}.e{font-size:8pt;color:#333;text-align:center;padding:1mm 2mm 0}
</style><script>${lib}</script></head><body><div class="grid">${cases.map(card).join('')}</div>
<script>document.querySelectorAll('.qr').forEach(d=>{const q=qrcode(0,'M');q.addData(d.dataset.v);q.make();d.innerHTML=q.createImgTag(8,32);});</script></body></html>`;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ deviceScaleFactor: 3 });
  await p.setContent(html); await p.waitForTimeout(300);
  await p.pdf({ path: path.join(outDir, 'test-tags-all.pdf'), format: 'A4', printBackground: true });
  for (let i = 0; i < cases.length; i++) await p.locator('#c' + i).screenshot({ path: path.join(outDir, String(i + 1).padStart(2, '0') + '-' + cases[i].serial + '.png') });
  await b.close();
})();
