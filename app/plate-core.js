// ─────────────────────────────────────────────────────────────────────────────
// Thai plate reading, the part that needs no OCR engine (13 Dec 2026). Works on plain pixel arrays, so the same
// code runs on the phone (canvas ImageData) and in Node for testing.
//
//   findPlate(img)        finds the big line of the plate (number and letters) and the province line under it
//   cropFor(img, box, h)  cuts a box out, makes it grey, scales the letters to about h px tall, black on white
//   parsePlate(text)      turns OCR text into a plate like "1กข 1234"
//   matchRegistry(read, registered, all)   compares the read plate with the ป้าย's plate and finds the 2 closest
//
// Nothing here sends anything anywhere.
// ─────────────────────────────────────────────────────────────────────────────

export const PROVINCES = ['กรุงเทพมหานคร', 'กระบี่', 'กาญจนบุรี', 'กาฬสินธุ์', 'กำแพงเพชร', 'ขอนแก่น', 'จันทบุรี', 'ฉะเชิงเทรา', 'ชลบุรี', 'ชัยนาท',
  'ชัยภูมิ', 'ชุมพร', 'เชียงราย', 'เชียงใหม่', 'ตรัง', 'ตราด', 'ตาก', 'นครนายก', 'นครปฐม', 'นครพนม', 'นครราชสีมา', 'นครศรีธรรมราช', 'นครสวรรค์',
  'นนทบุรี', 'นราธิวาส', 'น่าน', 'บึงกาฬ', 'บุรีรัมย์', 'ปทุมธานี', 'ประจวบคีรีขันธ์', 'ปราจีนบุรี', 'ปัตตานี', 'พระนครศรีอยุธยา', 'พะเยา', 'พังงา',
  'พัทลุง', 'พิจิตร', 'พิษณุโลก', 'เพชรบุรี', 'เพชรบูรณ์', 'แพร่', 'ภูเก็ต', 'มหาสารคาม', 'มุกดาหาร', 'แม่ฮ่องสอน', 'ยโสธร', 'ยะลา', 'ร้อยเอ็ด',
  'ระนอง', 'ระยอง', 'ราชบุรี', 'ลพบุรี', 'ลำปาง', 'ลำพูน', 'เลย', 'ศรีสะเกษ', 'สกลนคร', 'สงขลา', 'สตูล', 'สมุทรปราการ', 'สมุทรสงคราม', 'สมุทรสาคร',
  'สระแก้ว', 'สระบุรี', 'สิงห์บุรี', 'สุโขทัย', 'สุพรรณบุรี', 'สุราษฎร์ธานี', 'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อ่างทอง', 'อำนาจเจริญ', 'อุดรธานี',
  'อุตรดิตถ์', 'อุทัยธานี', 'อุบลราชธานี', 'เบตง'];

export const THAI_LETTERS = 'กขคฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผพฟภมยรลวศษสหฬอฮ', DIGITS = '0123456789';
export const PLATE_CHARS = DIGITS + THAI_LETTERS + ' ';

// ── pixels ──────────────────────────────────────────────────────────────────
// img = { data: RGBA bytes, width, height }. A grey image is { g: Float32Array, width, height }.
export function toGray(img) {
  const { data, width, height } = img, g = new Float32Array(width * height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  return { g, width, height };
}

export function resizeGray(src, w, h) {
  const out = new Float32Array(w * h), sx = src.width / w, sy = src.height / h;
  if (sx >= 1 && sy >= 1) { // area average when shrinking
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx)), y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      let s = 0, n = 0; for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { s += src.g[yy * src.width + xx]; n++; }
      out[y * w + x] = s / n;
    }
  } else { // bilinear when growing
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fx = Math.min(src.width - 1.001, Math.max(0, (x + 0.5) * sx - 0.5)), fy = Math.min(src.height - 1.001, Math.max(0, (y + 0.5) * sy - 0.5));
      const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, W = src.width, G = src.g;
      out[y * w + x] = (G[y0 * W + x0] * (1 - ax) + G[y0 * W + x0 + 1] * ax) * (1 - ay) + (G[(y0 + 1) * W + x0] * (1 - ax) + G[(y0 + 1) * W + x0 + 1] * ax) * ay;
    }
  }
  return { g: out, width: w, height: h };
}

// Dark-on-light mask with a local threshold (Sauvola), so shade across the plate does not break letters.
export function darkMask(gi, win, k = 0.2) {
  const { g, width: W, height: H } = gi, S = new Float64Array((W + 1) * (H + 1)), Q = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let rs = 0, rq = 0; for (let x = 0; x < W; x++) { const v = g[y * W + x]; rs += v; rq += v * v; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + rs; Q[(y + 1) * (W + 1) + x + 1] = Q[y * (W + 1) + x + 1] + rq; } }
  const m = new Uint8Array(W * H), r = Math.max(2, win >> 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1), n = (x1 - x0) * (y1 - y0);
    const s = S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
    const q = Q[y1 * (W + 1) + x1] - Q[y0 * (W + 1) + x1] - Q[y1 * (W + 1) + x0] + Q[y0 * (W + 1) + x0];
    const mean = s / n, sd = Math.sqrt(Math.max(0, q / n - mean * mean));
    m[y * W + x] = g[y * W + x] < mean * (1 + k * (sd / 128 - 1)) && sd > 8 ? 1 : 0;
  }
  return m;
}

export function components(mask, W, H) {
  const lab = new Int32Array(W * H), out = [], st = new Int32Array(W * H);
  let n = 0;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || lab[i]) continue;
    n++; let sp = 0; st[sp++] = i; lab[i] = n;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
    while (sp) {
      const p = st[--sp], x = p % W, y = (p / W) | 0; area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = n; st[sp++] = p - 1; }
      if (x < W - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = n; st[sp++] = p + 1; }
      if (y > 0 && mask[p - W] && !lab[p - W]) { lab[p - W] = n; st[sp++] = p - W; }
      if (y < H - 1 && mask[p + W] && !lab[p + W]) { lab[p + W] = n; st[sp++] = p + W; }
    }
    out.push({ x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
  }
  out.lab = lab; // label of each pixel (1 = out[0])
  return out;
}

// Two characters that touch (blur, or a tightly spaced font on a picture plate) come out as one wide blob. A Thai
// letter or digit is at most about as wide as it is tall, so a blob much wider than the row's height is cut at its
// thinnest columns into as many pieces as fit.
function splitWide(c, h, W) {
  if (!c.m || c.w <= h * 1.2) return [c];
  const n = Math.max(2, Math.round(c.w / (h * 0.8))), col = new Float32Array(c.w);
  for (let x = c.x0; x <= c.x1; x++) { let d = 0; for (let y = c.y0; y <= c.y1; y++) d += c.m[y * W + x]; col[x - c.x0] = d; }
  const cuts = [];
  for (let i = 1; i < n; i++) {
    const at = Math.round(c.w * i / n), lo = Math.max(1, at - Math.round(c.w / n * 0.35)), hi = Math.min(c.w - 2, at + Math.round(c.w / n * 0.35));
    let b = at; for (let x = lo; x <= hi; x++) if (col[x] < col[b]) b = x;
    cuts.push(b);
  }
  const edges = [-1, ...cuts, c.w];
  return edges.slice(1).map((e, i) => { const x0 = c.x0 + edges[i] + 1, x1 = c.x0 + e - (i < cuts.length ? 1 : 0); return { ...c, x0, x1, w: x1 - x0 + 1, cx: (x0 + x1) / 2, area: c.area / n }; }).filter(p => p.w >= 2);
}
// Keeps the parts of a mask that sit on the character line (band y0..y1 in the mask's rows): a part must be mostly
// inside the band and at least a fifth of its height. Lines above and below (plate border, province, a skyline in
// the plate's picture) are dropped.
function onLine(mask, W, H, y0, y1) {
  const bh = Math.max(1, y1 - y0), cs = components(mask, W, H), ok = new Uint8Array(cs.length + 1), keep = new Uint8Array(W * H);
  cs.forEach((k, i) => {
    const ov = Math.min(k.y1 + 1, y1) - Math.max(k.y0, y0);
    ok[i + 1] = ov >= 0.5 * k.h && k.h >= 0.2 * bh && !(k.w > 3 * k.h && k.h < 0.3 * bh) ? 1 : 0;
  });
  for (let i = 0; i < W * H; i++) keep[i] = ok[cs.lab[i]];
  return keep;
}

// Finds the row of big characters (the plate number line). Returns boxes in the image's own pixels, or null.
export function findPlate(img, opt = {}) {
  const full = img.g ? img : toGray(img);
  const s = Math.min(1, 1000 / Math.max(full.width, full.height)), W = Math.round(full.width * s), H = Math.round(full.height * s);
  const gi = s < 1 ? resizeGray(full, W, H) : full;
  const runs = [], keys = new Set();
  for (const win of [Math.round(H / 4), Math.round(H / 8)]) {
    const mk = darkMask(gi, win);
    const cs = components(mk, W, H).map(c => ((c.m = mk), c)).filter(c => c.h >= Math.max(10, H * 0.025) && c.h <= H * 0.75 && c.w <= W * 0.35 && c.w >= 2
      && c.area / (c.w * c.h) > 0.08 && c.area / (c.w * c.h) < 0.95 && c.h / c.w < 8 && c.w / c.h < 2.2
      && !(c.w < c.h * 0.13 && c.area / (c.w * c.h) > 0.55)); // a thin solid bar is the plate's border, not a 1
    for (const seed of cs) {
      // same height and line, or (Thai letters with tails such as ฎ ฐ ญ) same top edge and up to half again as tall
      const row = cs.filter(c => (Math.abs(c.h - seed.h) < seed.h * 0.3 && Math.abs(c.cy - seed.cy) < seed.h * 0.35)
        || (Math.abs(c.y0 - seed.y0) < seed.h * 0.2 && c.h > seed.h * 0.75 && c.h < seed.h * 1.6)).sort((a, b) => a.x0 - b.x0);
      // keep runs of characters with no gap wider than 1.6 character heights (letters to number is about 1)
      const rs = [[row[0]]];
      for (let i = 1; i < row.length; i++) { const r = rs[rs.length - 1]; if (row[i].x0 - r[r.length - 1].x1 > seed.h * 1.6) rs.push([row[i]]); else r.push(row[i]); }
      for (const r of rs) {
        if (!r.includes(seed)) continue;
        const o = { chars: r, h: r.reduce((a, c) => a + c.h, 0) / r.length, x0: Math.min(...r.map(c => c.x0)), x1: Math.max(...r.map(c => c.x1)), y0: Math.min(...r.map(c => c.y0)), y1: Math.max(...r.map(c => c.y1)) };
        o.score = r.length * o.h * o.h; const k = [o.x0, o.y0, o.x1, o.y1].join(',');
        if (!keys.has(k)) { keys.add(k); runs.push(o); }
      }
    }
  }
  // Motorcycle plates have two big rows: letters on top (2 or 3, the first can be a digit), the number at the bottom
  // (1 to 4 digits), and the smaller province line between them. Either row can be short (กค over 45), so the rows are
  // looked for as a pair, not as the longest row (P, 13 Dec 2026: with a row of at least 3 required, the province line
  // won on short motorcycle plates). opt.moto true: the ป้าย is for a motorcycle. 'auto': not known (plate first,
  // teaching), so a pair is taken when there is one and a car's single row otherwise.
  let pair = null;
  if (opt.moto) {
    const ovr = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    for (const a of runs) for (const b of runs) {
      if (a === b || !(a.y1 < b.y0) || a.chars.length < 2 || a.chars.length > 3 || b.chars.length > 4) continue;
      const hm = Math.max(a.h, b.h), gap = b.y0 - a.y1;
      if (Math.min(a.h, b.h) < hm * 0.6 || gap < hm * 0.25 || gap > hm * 1.6) continue; // the province sits in the gap
      if (ovr(a, b) < 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0) || Math.abs((a.x0 + a.x1) - (b.x0 + b.x1)) / 2 > hm * 1.2) continue; // stacked, centred
      const score = (a.chars.length + b.chars.length) * a.h * b.h;
      if (!pair || score > pair.score) pair = { top: a, bot: b, score };
    }
  }
  const single = runs.filter(r => r.chars.length >= 3).sort((a, b) => b.score - a.score)[0];
  // Not known: a car's long row (ฎป 5511) outweighs a pair found inside a picture background.
  if (pair && opt.moto === 'auto' && single && single.score > pair.score) pair = null;
  let best = pair ? pair.top : single;
  if (!best) return null;
  if (!pair) best.chars = best.chars.flatMap(c => splitWide(c, best.h, W));
  const second = pair ? pair.bot : null;
  const k = 1 / s, h = best.h;
  // core: the character line itself (top and bottom of the row), so a crop can drop what lies above or below it,
  // such as the plate's border, the province line or a picture background (P, 13 Dec 2026).
  const box = (x0, y0, x1, y1, r) => {
    const b = { x: Math.max(0, Math.round(x0 * k)), y: Math.max(0, Math.round(y0 * k)), w: Math.round(Math.min(W, x1) * k - Math.max(0, x0) * k), h: Math.round(Math.min(H, y1) * k - Math.max(0, y0) * k) };
    if (r) b.core = { y0: Math.round(r.y0 * k), y1: Math.round((r.y1 + 1) * k) };
    return b;
  };
  // ar: the character's own width to the line's height (a plate's 1 is the only narrow digit, see readPlate).
  const cbox = (c, r) => ({ ...box(c.x0 - r.h * 0.12, r.y0 - r.h * 0.22, c.x1 + r.h * 0.12, r.y1 + r.h * 0.22, r), ar: c.w / Math.max(1, r.y1 - r.y0 + 1) });
  const ubox = (cs, r) => box(Math.min(...cs.map(c => c.x0)) - r.h * 0.2, r.y0 - r.h * 0.22, Math.max(...cs.map(c => c.x1)) + r.h * 0.2, r.y1 + r.h * 0.22, r);
  if (second) {
    const top = best, bot = second;
    top.chars = top.chars.flatMap(c => splitWide(c, top.h, W)); bot.chars = bot.chars.flatMap(c => splitWide(c, bot.h, W));
    return { layout: 'moto', chars: [...top.chars.map(c => cbox(c, top)), ...bot.chars.map(c => cbox(c, bot))], letters: top.chars.map(c => cbox(c, top)),
      number: ubox(bot.chars, bot), numberCount: bot.chars.length, line: ubox(top.chars, top),
      province: box(Math.min(top.x0, bot.x0) - h * 0.5, top.y1 + h * 0.05, Math.max(top.x1, bot.x1) + h * 0.5, bot.y0 - h * 0.05),
      charHeight: Math.round(Math.min(top.h, bot.h) * k), count: top.chars.length + bot.chars.length };
  }
  // Car plates: one big row. Split at the widest gap: letters (with an optional leading digit) left, the number right.
  // A Thai car plate has 1 to 3 characters before the gap and 1 to 4 digits after it.
  const ch = best.chars; let si = -1, gw = -1;
  for (let i = 1; i < ch.length; i++) { const gap = ch[i].x0 - ch[i - 1].x1; if (i <= 3 && ch.length - i <= 4 && gap > gw) { gw = gap; si = i; } }
  const split = gw > h * 0.12 ? si : -1;
  return {
    layout: 'car', chars: ch.map(c => cbox(c, best)),
    letters: split > 0 ? ch.slice(0, split).map(c => cbox(c, best)) : null,
    number: split > 0 ? ubox(ch.slice(split), best) : null,
    numberCount: split > 0 ? ch.length - split : 0,
    line: box(best.x0 - h * 0.45, best.y0 - h * 0.22, best.x1 + h * 0.45, best.y1 + h * 0.22, best),
    province: box(best.x0 - h * 0.6, best.y1 + h * 0.08, best.x1 + h * 0.6, best.y1 + h * 1.15),
    charHeight: Math.round(h * k), count: ch.length,
  };
}

// Cut a box, scale so the characters are about `ch` px tall, stretch contrast, black on white with a margin.
export function cropFor(img, box, scale, gray) {
  const full = img.g ? img : toGray(img);
  const w = Math.max(1, Math.min(box.w, full.width - box.x)), h = Math.max(1, Math.min(box.h, full.height - box.y));
  const c = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) c[y * w + x] = full.g[(box.y + y) * full.width + box.x + x];
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
  const r = resizeGray({ g: c, width: w, height: h }, W, H);
  const M = 16, OW = W + 2 * M, OH = H + 2 * M, out = new Uint8ClampedArray(OW * OH * 4).fill(255);
  if (gray) { // contrast stretch only, keeps thin loops of Thai letters that a threshold can close
    const v = Array.from(r.g).sort((a, b) => a - b), lo = v[Math.floor(v.length * 0.03)], hi = v[Math.floor(v.length * 0.9)], k = 255 / Math.max(1, hi - lo);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = ((y + M) * OW + x + M) * 4, q = Math.max(0, Math.min(255, (r.g[y * W + x] - lo) * k)); out[o] = out[o + 1] = out[o + 2] = q; }
    return { data: out, width: OW, height: OH };
  }
  let m = darkMask(r, Math.max(15, Math.round(H * 0.9)), 0.15);
  if (box.core) m = onLine(m, W, H, Math.round((box.core.y0 - box.y) * H / h), Math.round((box.core.y1 - box.y) * H / h));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) { const o = ((y + M) * OW + x + M) * 4; out[o] = out[o + 1] = out[o + 2] = 0; }
  return { data: out, width: OW, height: OH };
}

// ── learned letters ─────────────────────────────────────────────────────────
// A letter's shape as a grid of dark and light cells (hex) plus its width to height ratio. It is one letter, never
// the plate. Build 24 made the grid finer (P, 13 Dec 2026: 16 x 20 was too coarse for Thai letters' small loops and
// tails). Shapes of another size are ignored, so letters taught on build 23 or earlier have to be taught again.
const SIZES = { 80: [16, 20], 180: [24, 30], 320: [32, 40] };
export let GW = 32, GH = 40;
export const glyphHexLen = () => GW * GH / 4;
export function setGlyphSize(w, h) { GW = w; GH = h; } // tests only
const dims = hex => SIZES[String(hex || '').length] || [GW, GH];
const TALL = 'ฎฏฐญฤปฝฟฬ'; // letters that reach above or below the line in print and are squashed on plates
export function glyphOf(img, box) {
  const full = img.g ? img : toGray(img);
  const bw = Math.min(box.w, full.width - box.x), bh = Math.min(box.h, full.height - box.y);
  if (bw < 4 || bh < 8) return null;
  const c = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) c[y * bw + x] = full.g[(box.y + y) * full.width + box.x + x];
  const H = Math.max(60, GH * 3), W = Math.max(8, Math.round(bw * H / bh)), r = resizeGray({ g: c, width: bw, height: bh }, W, H);
  let m = darkMask(r, Math.max(15, Math.round(H * 0.9)), 0.15);
  if (box.core) m = onLine(m, W, H, Math.round((box.core.y0 - box.y) * H / bh), Math.round((box.core.y1 - box.y) * H / bh));
  // The box has a margin (findPlate's cbox), so neighbours and the plate border can show at its edges.
  const padX = (H / 1.44) * 0.12;
  const cs = components(m, W, H).filter(k => k.area >= 6 && k.cx > padX * 0.7 && k.cx < W - padX * 0.7 && !(k.h <= 3 && k.w > W * 0.5) && !(k.x0 === 0 && k.x1 === W - 1));
  if (!cs.length) return null;
  const main = cs.reduce((a, b) => (b.area > a.area ? b : a));
  const parts = cs.filter(k => k === main || (Math.min(k.x1, main.x1) - Math.max(k.x0, main.x0) > 0.3 * Math.min(k.w, main.w)));
  const ux0 = Math.min(...parts.map(k => k.x0)), ux1 = Math.max(...parts.map(k => k.x1)), uy0 = Math.min(...parts.map(k => k.y0)), uy1 = Math.max(...parts.map(k => k.y1));
  const uw = ux1 - ux0 + 1, uh = uy1 - uy0 + 1;
  if (uh < 8) return null;
  let hex = '';
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx += 4) {
      let nib = 0;
      for (let b = 0; b < 4; b++) {
        const x0 = ux0 + Math.floor((gx + b) * uw / GW), x1 = Math.max(x0 + 1, ux0 + Math.floor((gx + b + 1) * uw / GW));
        const y0 = uy0 + Math.floor(gy * uh / GH), y1 = Math.max(y0 + 1, uy0 + Math.floor((gy + 1) * uh / GH));
        let d = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { d += m[y * W + x]; n++; }
        if (d / n >= 0.3) nib |= 8 >> b;
      }
      hex += nib.toString(16);
    }
  }
  return { g: hex, ar: Math.round(uw / uh * 100) / 100 };
}
// An SVG path of a shape's dark cells (viewBox 0 0 16 20), so the office can see what was cut out.
export function glyphPath(hex) {
  const [w, h] = dims(hex), b = glyphBits(String(hex || '')); let d = '';
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (b[y * w + x]) d += 'M' + x + ' ' + y + 'h1v1h-1z';
  return d;
}
export const glyphBox = hex => dims(hex);
function glyphBits(hex) {
  const [w, h] = dims(hex), b = new Uint8Array(w * h);
  for (let i = 0; i < hex.length; i++) { const v = parseInt(hex[i], 16); for (let k = 0; k < 4; k++) b[i * 4 + k] = (v >> (3 - k)) & 1; }
  return b;
}
export let GROW = { 80: 1, 180: 1, 320: 1 }; // how near (in cells) a stroke may shift and still count as close
function grow(b, w, h) {
  const o = new Uint8Array(b.length), R = GROW[w * h / 4] || 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (b[y * w + x])
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w) o[yy * w + xx] = 1; }
  return o;
}
const bitCache = new Map();
function prep(gl) { let v = bitCache.get(gl.g); if (!v) { const b = glyphBits(gl.g), [w, h] = dims(gl.g); v = { b, gb: grow(b, w, h), n: b.reduce((a, x) => a + x, 0) }; if (bitCache.size > 4000) bitCache.clear(); bitCache.set(gl.g, v); } return v; }
// 0 = same shape. Each cell that differs counts 1, or 0.35 when the other shape has a dark cell right next to it
// (a stroke a little thicker or shifted), over all dark cells. Tried on drawn letters squashed like a plate's, at
// 32 x 40: the same letter scores about 0.013 (0.022 for 9 in 10, up to 0.05 across whole drawn plates), the closest
// other letter mostly 0.03 and up. With 3 shapes per letter, 161 of 164 were read right and none wrong.
export function glyphDist(a, b) {
  if (String(a.g).length !== String(b.g).length) return 1;
  const A = prep(a), B = prep(b); let miss = 0;
  for (let i = 0; i < A.b.length; i++) if (A.b[i] !== B.b[i]) miss += (A.b[i] ? B.gb[i] : A.gb[i]) ? 0.35 : 1;
  return miss / Math.max(1, A.n + B.n);
}
// The learned letter for a shape, or null when no sample is close enough or two letters are about as close.
export const LEARN_MAX = 0.055, LEARN_GAP = 0.01; // tuned for 32 x 40 (build 24)
export function classifyLetter(gl, samples) {
  const best = {};
  for (const s of samples) { if (!s || !s.ch || !s.g || s.g.length !== gl.g.length) continue; const d = glyphDist(gl, s); if (best[s.ch] === undefined || d < best[s.ch]) best[s.ch] = d; }
  const ranked = Object.keys(best).sort((x, y) => best[x] - best[y]);
  if (!ranked.length || best[ranked[0]] > LEARN_MAX) return null;
  if (ranked.length > 1 && best[ranked[1]] - best[ranked[0]] < LEARN_GAP) return null;
  return { ch: ranked[0], d: best[ranked[0]] };
}
// After a confirmed match: pair each letter shape with the registered plate's letter. Nothing when the counts differ.
export function learnSamples(glyphs, registered) {
  const m = normPlate(registered).match(/^\d?([ก-ฮ]{1,3})\d{1,4}$/);
  if (!m || !Array.isArray(glyphs) || glyphs.length !== m[1].length) return [];
  return glyphs.map((gl, i) => (gl && /^[0-9a-f]+$/.test(gl.g) && gl.g.length === glyphHexLen() ? { ch: m[1][i], g: gl.g, ar: gl.ar } : null)).filter(Boolean);
}
// Shapes to learn from a plate the office typed in by hand (plate lookup, P, 16 Dec 2026: "edit misread license
// plate for training"). glyphs are the reader's cut-outs for the letters. The fixed plate gives each one its letter.
// When the reader cut out a leading digit as a letter too (3 cut-outs for 1 digit and 2 letters), the first cut-out
// gets the digit. Any other count does not line up, and nothing is learned ([]).
export function fixSamples(glyphs, plate) {
  const m = normPlate(plate).match(/^(\d?)([ก-ฮ]{1,3})\d{1,4}$/);
  if (!m || !Array.isArray(glyphs) || !glyphs.length) return [];
  const chs = glyphs.length === m[2].length ? m[2].split('') : m[1] && glyphs.length === m[2].length + 1 ? [m[1], ...m[2].split('')] : null;
  if (!chs) return [];
  return glyphs.map((gl, i) => (gl && /^[0-9a-f]+$/.test(gl.g) && gl.g.length === glyphHexLen() ? { ch: chs[i], g: gl.g, ar: gl.ar } : null)).filter(Boolean);
}

// ── reading ─────────────────────────────────────────────────────────────────
// ocr(img, psm, whitelist) → { text, conf } is the OCR engine (Tesseract on the phone, the same in tests).
// opt.moto: true when the ป้าย is for a motorcycle (MO, MR, OR), whose plate has the letters above the number.
// 'auto' when the kind is not known (plate first, teaching): a motorcycle's two rows are taken when found.
// Letters the reader gives for a plate's leading digit (seen on picture plates, P, 13 Dec 2026).
const LOOKS_LIKE = { 'ง': '3', 'ร': '3', 'ว': '2' };
// Returns { found, ok, plate, norm, box }. ok means the text looks like a Thai plate.
export async function readPlate(img, ocr, opt = {}) {
  const g = img.g ? img : toGray(img);
  let f = findPlate(g, opt);
  if (!f && opt.moto) f = findPlate(g, {}); // a motorcycle ป้าย on a car: still read what is there
  if (!f) return { found: false, ok: false, plate: '', norm: '' };
  const sc = 64 / Math.max(8, f.charHeight), first = s => String(s || '').replace(/\s+/g, '').slice(0, 1);
  if (!f.letters) {
    const t = await ocr(cropFor(g, f.line, sc), 7, PLATE_CHARS);
    return { ...parsePlate(t.text), found: true, box: f.line };
  }
  // The number: digits only, as one line. If the count is off, or the 1s are not where the narrow characters are,
  // read each digit on its own. The reader often drops or merges 1s in a row (1111, 5511), so a narrow character is
  // taken as 1 without asking it (P, 13 Dec 2026, picture plates with tightly spaced digits).
  // Narrow means under 0.7 of the widest digit, or under 0.65 of the letters' middle width (for 1111). Both are
  // relative, so a plate shot at an angle, which makes every character narrower, is not read as all 1s.
  const dch = f.chars.slice(f.letters.length), wide = Math.max(...dch.map(c => c.ar || 0));
  const lw = f.letters.map(c => c.ar || 0).sort((a, b) => a - b), mid = lw.length ? lw[lw.length >> 1] : 0;
  const narrow = dch.map(c => c.ar !== undefined && (c.ar < wide * 0.7 || c.ar < mid * 0.65));
  let num = (await ocr(cropFor(g, f.number, sc), 7, DIGITS)).text.replace(/\D/g, '');
  const onesOk = num.length === dch.length && narrow.every((n, i) => !n || num[i] === '1');
  if (num.length !== f.numberCount || !onesOk) {
    // A digit the reader leaves blank is tried once more in grey, then taken from the whole-line read when that read's
    // other digits line up with the wide characters.
    const rest = num.replace(/1/g, ''), wideN = narrow.filter(n => !n).length; let wi = 0; const ds = [];
    for (const [i, c] of dch.entries()) {
      if (narrow[i]) { ds.push('1'); continue; }
      let d = first((await ocr(cropFor(g, c, sc), 10, DIGITS)).text) || first((await ocr(cropFor(g, c, sc, true), 10, DIGITS)).text);
      if (!d && rest.length === wideN) d = rest[wi];
      wi++; ds.push(d || '');
    }
    const n2 = ds.join('');
    if (n2.length === f.numberCount) num = n2;
  }
  // The letters, one at a time. A group of 3 usually starts with a digit (1กข), but old plates have 3 letters.
  // Shapes the office taught as digits (P, 13 Dec 2026: a leading 3 cut out as a letter) only ever decide the leading
  // digit. Letters are matched against taught letters only, so a digit shape never turns into a letter.
  const all = opt.samples || [], digitSamples = all.filter(s => s && /^[0-9]$/.test(s.ch)), letterSamples = all.filter(s => s && /^[ก-ฮ]$/.test(s.ch));
  let lead = '', rest = f.letters;
  if (f.letters.length === 3) {
    const gl0 = digitSamples.length ? glyphOf(g, f.letters[0]) : null, k0 = gl0 ? classifyLetter(gl0, all) : null;
    if (k0 && /^[0-9]$/.test(k0.ch)) { lead = k0.ch; rest = f.letters.slice(1); }
    else {
      const d = await ocr(cropFor(g, f.letters[0], sc), 10, DIGITS), t = await ocr(cropFor(g, f.letters[0], sc), 10, THAI_LETTERS);
      // Car plates with 3 characters before the number start with a digit (1กข to 9ฮฮ), and the reader often takes a
      // 3 for ง or a 1 for ไ, so a digit wins unless the reader is far surer of a letter.
      const dd = first(d.text), tt = first(t.text);
      if (dd && (d.conf >= Math.min(20, t.conf - 40) || LOOKS_LIKE[tt] === dd)) { lead = dd; rest = f.letters.slice(1); }
    }
  }
  // Each letter is also cut out as a small shape (glyphOf). Letters the guards have confirmed before (opt.samples,
  // shared through the Sheet) are tried first, because plates squash tall letters such as ฎ ฐ ญ ป ฟ and the general
  // Thai model reads those wrong. The shapes go back with the result, so a confirmed check can teach the next read.
  // reads[i] is what was read for glyphs[i] (the teach-letters screen shows them side by side).
  let letters = '', learned = 0; const glyphs = [], reads = [];
  for (const c of rest) {
    const gl = glyphOf(g, c), k = gl && letterSamples.length ? classifyLetter(gl, letterSamples) : null;
    // A letter the single-character mode leaves blank (seen with ง and ผ on motorcycle plates) is tried in grey,
    // then as a one-word line, which reads those.
    const ch = k ? k.ch : first((await ocr(cropFor(g, c, sc), 10, THAI_LETTERS)).text) || first((await ocr(cropFor(g, c, sc, true), 10, THAI_LETTERS)).text)
      || first((await ocr(cropFor(g, c, sc), 8, THAI_LETTERS)).text);
    if (k) learned++;
    glyphs.push(gl); reads.push(ch); letters += ch;
  }
  const norm = lead + letters + num;
  return { found: true, ok: /^\d?[ก-ฮ]{1,3}\d{1,4}$/.test(norm), plate: prettyPlate(norm), norm, box: f.line, glyphs, reads, learned };
}

// ── text ────────────────────────────────────────────────────────────────────
const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
// OCR slips that turn a digit into a letter (or back) in places where only one of them can be.
const AS_DIGIT = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', '|': '1', ']': '1', '[': '1', '!': '1', Z: '2', z: '2', S: '5', s: '5', B: '8', G: '6', b: '6', g: '9', q: '9', T: '7' };

export function normPlate(s) {
  return String(s || '').replace(/[๐-๙]/g, d => THAI_DIGITS.indexOf(d)).replace(/[^0-9ก-ฮ]/g, '');
}
export function prettyPlate(n) {
  const m = String(n).match(/^(\d?[ก-ฮ]{1,3})(\d{1,4})$/);
  return m ? m[1] + ' ' + m[2] : n;
}

// Pull the plate out of an OCR line. Returns { plate, norm, ok } where ok means it looks like a Thai plate.
export function parsePlate(text) {
  let t = String(text || '').replace(/[๐-๙]/g, d => THAI_DIGITS.indexOf(d));
  // Thai vowels and tone marks never appear on the number line: drop them (they are OCR noise)
  t = t.replace(/[ะ-ฺเ-๎]/g, '');
  const parts = t.split(/\s+/).filter(Boolean);
  // try "letters number" with the number as the last group of digits
  let best = null;
  const cand = [];
  const flat = parts.join(' ');
  const re = /(\d?)\s*([ก-ฮ]{1,3})\s*([0-9OoDQIl|\]\[!ZzSsBGbgqT]{1,4})(?![0-9])/g;
  let m;
  while ((m = re.exec(flat))) {
    const num = m[3].replace(/./g, c => /\d/.test(c) ? c : (AS_DIGIT[c] || ''));
    if (num.length >= 1 && num[0] !== '0') cand.push({ lead: m[1], letters: m[2], num, at: m.index });
  }
  for (const c of cand) {
    const norm = c.lead + c.letters + c.num, score = c.num.length * 2 + (c.letters.length <= 2 ? 1 : 0) + (c.lead ? 0.5 : 0);
    if (!best || score > best.score) best = { norm, score };
  }
  if (!best) { const n = normPlate(t); return { plate: prettyPlate(n), norm: n, ok: false }; }
  return { plate: prettyPlate(best.norm), norm: best.norm, ok: true };
}

export function parseProvince(text) {
  const t = String(text || '').replace(/[^ก-๛]/g, '');
  if (t.length < 2) return '';
  let best = null;
  for (const p of PROVINCES) { const d = lev(t, p) / Math.max(p.length, t.length); if (!best || d < best.d) best = { p, d }; }
  return best && best.d <= 0.45 ? best.p : '';
}

function lev(a, b) {
  const v = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let p = v[0]; v[0] = i; for (let j = 1; j <= b.length; j++) { const t = v[j]; v[j] = Math.min(v[j] + 1, v[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
  return v[b.length];
}

// Letters OCR often swaps on plates. Swapping these costs less than other changes.
const LOOKALIKE = ['ขช', 'คด', 'คค', 'บป', 'บษ', 'ปษ', 'ผพ', 'พฟ', 'ผฝ', 'ฎฏ', 'ถภ', 'ลส', 'มน', 'ซช', 'ฆม', 'ทห', 'ฑท', 'ฒฆ', 'ฬพ', 'ศส', 'ฐธ', 'ฌญ', 'กถ', 'กภ', 'วจ', 'ดต', 'รจ', 'อฮ', 'อย', 'ฮฐ', 'นฉ', '38', '56', '17', '06', '09', '89', '35'];
const LOOK = new Set(LOOKALIKE.flatMap(p => [p, p[1] + p[0]]));
function cost(a, b) { return a === b ? 0 : LOOK.has(a + b) || (TALL.includes(a) && /[ก-ฮ]/.test(b)) || (TALL.includes(b) && /[ก-ฮ]/.test(a)) ? 0.5 : 1; }
export function plateDistance(a, b) {
  a = normPlate(a); b = normPlate(b);
  const v = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let p = v[0]; v[0] = i; for (let j = 1; j <= b.length; j++) { const t = v[j]; v[j] = Math.min(v[j] + 1, v[j - 1] + 1, p + cost(a[i - 1], b[j - 1])); p = t; } }
  return v[b.length];
}

function splitPlate(n) { const m = normPlate(n).match(/^(\d?[ก-ฮ]*)(\d*)$/); return m ? { letters: m[1], number: m[2] } : { letters: normPlate(n), number: '' }; }

// How a read plate compares with one plate on file. 'match' = same plate. 'near' = same number and letters that OCR
// often confuses (or one digit off with the same letters): the guard must look and decide. 'mismatch' = different.
export function comparePlates(read, registered) {
  const r = splitPlate(read), g = splitPlate(registered);
  if (!r.number && !r.letters) return 'none';
  if (!g.number && !g.letters) return 'mismatch';
  if (r.letters === g.letters && r.number === g.number) return 'match';
  const dl = plateDistance(r.letters, g.letters), dn = plateDistance(r.number, g.number);
  if (dn === 0 && dl <= 1.5) return 'near';
  if (dl === 0 && dn <= 1 && r.number.length === g.number.length) return 'near';
  return 'mismatch';
}
// Distance used to rank registered plates: the number counts more than the letters, because OCR reads digits better.
export function rankDistance(read, plate) {
  const r = splitPlate(read), g = splitPlate(plate);
  return plateDistance(r.number, g.number) * 2 + plateDistance(r.letters, g.letters);
}

// read: what the guard confirmed (or OCR read). registered: the plate on file for the scanned ป้าย.
// all: [{ plate, serial, room_no, ... }] every plate the app knows. Returns how they compare and the 2 closest.
export function matchRegistry(read, registered, all) {
  const r = normPlate(read), g = normPlate(registered);
  let result = comparePlates(r, g);
  // A read that is exactly another car's registered plate is that car, not a near miss of this one.
  if (result === 'near' && (all || []).some(x => { const k = normPlate(x.plate); return k && k === r && k !== g; })) result = 'mismatch';
  const seen = new Set(), closest = [];
  (all || []).filter(x => normPlate(x.plate).length >= 3).map(x => ({ ...x, d: rankDistance(r, x.plate) }))
    .sort((a, b) => a.d - b.d || String(a.serial).localeCompare(String(b.serial)))
    .forEach(x => { const k = normPlate(x.plate); if (r && !seen.has(k) && closest.length < 2 && x.d <= 4) { seen.add(k); closest.push(x); } });
  return { result, read: prettyPlate(r), registered: g ? prettyPlate(g) : '', closest };
}
