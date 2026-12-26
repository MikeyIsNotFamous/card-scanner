/* Reads the label of a graded slab: finds the lines of text, reads them, then works out company, grade and cert number.
   Loaded by the scanner's worker. Text models: PaddleOCR PP-OCRv5 mobile (Apache 2.0). */
self.Label = (() => {
  const W = 640, H = 352, MEAN = [.485, .456, .406], SD = [.229, .224, .225]; let det, rec, chars;
  async function load(ort, get, opt) { const [d, r, c] = await Promise.all([get('models/text_find.onnx', 'arrayBuffer'), get('models/text_read.onnx', 'arrayBuffer'), get('models/text_chars.json', 'json')]); chars = ['', ...c, ' ']; det = await ort.InferenceSession.create(d, opt); rec = await ort.InferenceSession.create(r, opt); }
  /* px: RGBA, W x H, the squared-up area above the card */
  async function lines(ort, px) {
    const n = W * H, f = new Float32Array(n * 3); for (let i = 0, j = 0; i < n; i++, j += 4) for (let c = 0; c < 3; c++) f[i + n * c] = (px[j + 2 - c] / 255 - MEAN[c]) / SD[c];
    const m = Object.values(await det.run({ x: new ort.Tensor('float32', f, [1, 3, H, W]) }))[0].data, seen = new Uint8Array(n), st = [], boxes = [];
    for (let s = 0; s < n; s++) {
      if (seen[s] || m[s] < .3) continue; let x0 = W, y0 = H, x1 = 0, y1 = 0, a = 0, t = 0; st.push(s); seen[s] = 1;
      while (st.length) { const p = st.pop(), x = p % W, y = p / W | 0; a++; t += m[p]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const q of [x ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y ? p - W : -1, y < H - 1 ? p + W : -1]) if (q >= 0 && !seen[q] && m[q] >= .3) { seen[q] = 1; st.push(q); } }
      const w = x1 - x0 + 1, h = y1 - y0 + 1; if (a < 40 || t / a < .55 || h < 5) continue; const d = w * h * 1.6 / (2 * (w + h));
      boxes.push([Math.max(0, x0 - d), Math.max(0, y0 - d), Math.min(W, x1 + 1 + d), Math.min(H, y1 + 1 + d)]);
    }
    const out = []; for (const b of boxes.sort((a, b) => a[1] - b[1]).slice(0, 14)) { const r = await read(ort, px, b); if (r.p > .5 && r.t) out.push({ ...r, x: (b[0] + b[2]) / 2 / W, y: (b[1] + b[3]) / 2 / H, h: b[3] - b[1] }); } return out;
  }
  async function read(ort, px, [x0, y0, x1, y1]) {
    const h = 48, w = Math.max(48, Math.min(640, Math.ceil((x1 - x0) / (y1 - y0) * h / 8) * 8)), n = w * h, f = new Float32Array(n * 3), kx = (x1 - x0) / w, ky = (y1 - y0) / h;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const X = Math.max(0, Math.min(W - 1.01, x0 + (x + .5) * kx - .5)), Y = Math.max(0, Math.min(H - 1.01, y0 + (y + .5) * ky - .5)), a = X | 0, b = Y | 0, u = X - a, v = Y - b, p = (b * W + a) * 4, q = p + W * 4;
      for (let c = 0; c < 3; c++) { const k = 2 - c; f[i + n * c] = ((px[p + k] * (1 - u) + px[p + 4 + k] * u) * (1 - v) + (px[q + k] * (1 - u) + px[q + 4 + k] * u) * v) / 127.5 - 1; }
    }
    const o = Object.values(await rec.run({ x: new ort.Tensor('float32', f, [1, 3, h, w]) }))[0], [, T, C] = o.dims, d = o.data; let t = '', last = 0, s = 0, k = 0;
    for (let i = 0; i < T; i++) { let b = 0, v = -1; for (let c = 0; c < C; c++) if (d[i * C + c] > v) { v = d[i * C + c]; b = c; } if (b && b !== last) { t += chars[b] ?? ''; s += v; k++; } last = b; }
    return { t: t.trim(), p: k ? s / k : 0 };
  }
  const WORDS = [[/GEM\s*-?\s*M(IN)?T|PRISTINE|BLACK LABEL|PERFECT/, 10], [/NM\s*[-\/]\s*MI?N?T|NEAR MINT\s*[-\/]\s*MINT/, 8], [/EX\s*-\s*MT|EX\/NM/, 6], [/VG\s*-\s*EX/, 4], [/^NM\b|NEAR MINT/, 7], [/\bMINT\b/, 9], [/^EX\b|EXCELLENT\b/, 5], [/^VG\b|VERY GOOD/, 3], [/^GOOD\b/, 2], [/^PR\b|^POOR\b/, 1]];
  const digits = s => s.replace(/[OoQD]/g, '0').replace(/[Il|]/g, '1');
  /* -> { by, n, cert, text } or null when it does not look like a graded label */
  function parse(L) {
    const up = L.map(l => ({ ...l, u: l.t.toUpperCase().trim() })), all = up.map(l => l.u).join(' | ');
    const has = r => r.test(all), sub = ['CENTERING', 'CORNERS', 'EDGES', 'SURFACE'].filter(w => all.includes(w)).length;
    let cert = null; for (const l of up) for (const m of digits(l.u.replace(/\s+/g, '')).matchAll(/(?<!\d)\d{6,13}(?!\d)/g)) if (!cert || m[0].length > cert.length) cert = m[0];
    const other = has(/\b(CCC|PCA|AURA|ARS|SFG|SGS|GRAAD|GMA|HGA|AGS|MNT|PGS|EGS|AP GRADING)\b/);
    let by = has(/BECK[EA]T|\bBGS\b|\bBVG\b/) || (sub > 1 && !other && !has(/\bCGC\b/)) ? 'BGS' : has(/\bA?CGC\b|CERTIFIED GUARANTY/) ? 'CGC' : has(/\bTA[GC]\b|TAGGRADING/) ? 'TAG' : has(/\bSGC\b/) ? 'SGC' : has(/(^|\| )ACE( GRADING)?( \||$)/) ? 'ACE' : has(/\bPSA\b/) ? 'PSA' : null;
    const word = up.map(l => { const w = WORDS.find(w => w[0].test(l.u)); return w && { n: w[1], y: l.y, x: l.x, t: l.u }; }).filter(Boolean);
    const num = up.flatMap(l => { const m = l.u.replace(/\s+/g, '').replace(',', '.').match(/^(?:GEMM(?:IN)?T|PRISTINE|MINT|NM-MT\+?|NM\+?|EX-MT\+?|EX\+?|VG-EX\+?|VG\+?|GOOD\+?|PR|GRADE)?(10|[1-9](?:\.5)?)(?:\.0)?$/); return m ? [{ n: +m[1], x: l.x, y: l.y, h: l.h }] : []; });
    // Some logos are holograms or drawings that read as nothing, so the way the label is written has to do
    const year = up.some(l => /^(19|20)\d\d\s*[A-Z]/.test(l.u)), poke = up.some(l => /(^(19|20)\d\d\s*|^)(POKEMON (?!CENTER)|P\.?M\.?|NINTENDO)/.test(l.u));
    if (!by && !other && word.length) by = year && cert && cert.length < 8 && !poke ? 'ACE' : poke || (year && cert?.length > 7 && cert.length < 10) ? 'PSA' : null;
    if (!by && !other) return null;
    let n = null; const w = word.find(w => w.x > .5) || word[0];
    if (by === 'PSA') { const c = num.filter(v => v.x > .6); n = c.find(v => w && Math.floor(v.n) === w.n)?.n ?? w?.n ?? c[0]?.n ?? null; }
    else if (num.length) { const c = [...num].sort((a, b) => b.h - a.h); n = (w && c.find(v => v.h > c[0].h * .6 && Math.abs(v.n - w.n) <= 1) || c[0]).n; }
    else if (w) n = w.n;
    return { by: by || 'Other', n, cert, text: up.map(l => l.t).join(' ') };
  }
  return { W, H, BOX: [-.18, 1.18, -.52, .02], load, lines, parse, get ready() { return !!rec; } };
})();
