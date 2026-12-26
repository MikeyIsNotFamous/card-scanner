/* Finds, tracks and identifies cards off the main thread. */
importScripts('../vendor/ort.wasm.min.js');
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('../vendor/', self.location.href).href;
const DW = 288, DH = 512, ST = 8, GW = DW / ST, GH = DH / ST, EW = 160, EH = 224;
let det, emb, idx, rows, spec, N, DIM, cfg, tracks = [], nextId = 1, frameNo = 0;
const dc = new OffscreenCanvas(DW, DH), dx = dc.getContext('2d', { willReadFrequently: true });
const levels = [1, 2, 4].map(() => { const c = new OffscreenCanvas(4, 4); return { c, x: c.getContext('2d', { willReadFrequently: true }), d: null }; });

async function init(base) {
  const get = async (u, t) => { const r = await fetch(base + u); if (!r.ok) throw Error(u + ' ' + r.status); return r[t](); };
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const [d, e, b, r, c, sp] = await Promise.all([get('models/detect.onnx', 'arrayBuffer'), get('models/embed.onnx', 'arrayBuffer'), get('models/index.bin', 'arrayBuffer'), get('models/index_rows.bin', 'arrayBuffer'), get('models/config.json', 'json'), get('models/special.bin', 'arrayBuffer')]);
  cfg = c; idx = new Int8Array(b); rows = new Int32Array(r); spec = new Uint8Array(sp); DIM = c.dim; N = rows.length;
  det = await ort.InferenceSession.create(d, o); emb = await ort.InferenceSession.create(e, o);
}

/* ---------- finding cards ---------- */
async function detect(bmp) {
  const s = Math.min(DW / bmp.width, DH / bmp.height), ox = (DW - bmp.width * s) / 2, oy = (DH - bmp.height * s) / 2;
  dx.fillStyle = '#000'; dx.fillRect(0, 0, DW, DH); dx.imageSmoothingQuality = 'medium'; dx.drawImage(bmp, ox, oy, bmp.width * s, bmp.height * s);
  const p = dx.getImageData(0, 0, DW, DH).data, n = DW * DH, f = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 4) { f[i] = p[j] / 255; f[i + n] = p[j + 1] / 255; f[i + 2 * n] = p[j + 2] / 255; }
  const out = await det.run({ image: new ort.Tensor('float32', f, [1, 3, DH, DW]) }), h = out.heat.data, c = out.corners.data, G = GW * GH, r = [];
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const k = y * GW + x, v = h[k]; if (v < cfg.detect) continue;
    let peak = true;
    for (let a = -1; a < 2 && peak; a++) for (let b = -1; b < 2; b++) { const X = x + b, Y = y + a; if (X >= 0 && Y >= 0 && X < GW && Y < GH && h[Y * GW + X] > v) { peak = false; break; } }
    if (!peak) continue;
    const q = []; for (let i = 0; i < 4; i++) q.push(((c[2 * i * G + k] + x + .5) * ST - ox) / s, ((c[(2 * i + 1) * G + k] + y + .5) * ST - oy) / s);
    const sz = size(q); if (sz * s > 18) r.push({ q, v, c: centre(q), sz });
  }
  r.sort((a, b) => b.v - a.v);
  return r.filter((a, i) => !r.slice(0, i).some(b => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < .45 * Math.min(a.sz, b.sz)));
}
const centre = q => [(q[0] + q[2] + q[4] + q[6]) / 4, (q[1] + q[3] + q[5] + q[7]) / 4];
const size = q => { let a = 0; for (let i = 0; i < 8; i += 2) a += q[i] * q[(i + 3) % 8] - q[(i + 2) % 8] * q[i + 1]; return Math.sqrt(Math.abs(a) / 2); };

/* ---------- following cards between frames ---------- */
function associate(ds) {
  // the whole page usually moves together: estimate that shift first
  const live = tracks.filter(t => t.miss < 4); let sh = [0, 0];
  if (live.length && ds.length) {
    let best = -1; const tryShift = (x, y) => { let n = 0; for (const t of live) for (const d of ds) if (Math.hypot(d.c[0] - t.c[0] - x, d.c[1] - t.c[1] - y) < t.sz * .18) { n++; break; } n -= Math.hypot(x, y) / live[0].sz * .3; if (n > best) { best = n; sh = [x, y]; } };
    tryShift(0, 0); for (const t of live) for (const d of ds) { const x = d.c[0] - t.c[0], y = d.c[1] - t.c[1]; if (Math.hypot(x, y) < t.sz * 1.1) tryShift(x, y); }
  }
  const pairs = []; for (const t of tracks) for (const d of ds) { const e = Math.hypot(d.c[0] - t.c[0] - sh[0], d.c[1] - t.c[1] - sh[1]) / t.sz; if (e < .5 && d.sz / t.sz < 1.6 && t.sz / d.sz < 1.6) pairs.push([e, t, d]); }
  pairs.sort((a, b) => a[0] - b[0]); for (const t of tracks) t.hit = false;
  for (const [, t, d] of pairs) { if (t.hit || d.used) continue; t.hit = d.used = true; t.q = d.q; t.c = d.c; t.sz = d.sz; t.miss = 0; t.seen++; }
  for (const t of tracks) if (!t.hit) { t.miss++; t.c = [t.c[0] + sh[0], t.c[1] + sh[1]]; t.q = t.q.map((v, i) => v + sh[i & 1]); }
  tracks = tracks.filter(t => t.miss < 6);
  for (const d of ds) if (!d.used) tracks.push({ id: nextId++, q: d.q, c: d.c, sz: d.sz, miss: 0, seen: 1, hit: true, sum: new Float32Array(DIM), n: 0, bad: 0, last: 0, lock: null, turn: 0 });
}

/* ---------- identifying ---------- */
function warp(bmp, q, turn) {
  const w = Math.min(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[6], q[5] - q[7])), li = w > EW * 3 ? 2 : w > EW * 1.5 ? 1 : 0, L = levels[li], k = 1 << li;
  if (!L.d) { const W = Math.round(bmp.width / k), H = Math.round(bmp.height / k); if (L.c.width !== W || L.c.height !== H) { L.c.width = W; L.c.height = H; } L.x.imageSmoothingQuality = 'high'; L.x.drawImage(bmp, 0, 0, W, H); L.d = L.x.getImageData(0, 0, W, H); }
  if (turn) q = [...q.slice(4), ...q.slice(0, 4)];
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q.map(v => v / k), a1 = x1 - x2, a2 = x3 - x2, a3 = x0 - x1 + x2 - x3, b1 = y1 - y2, b2 = y3 - y2, b3 = y0 - y1 + y2 - y3, D = a1 * b2 - a2 * b1,
    g = (a3 * b2 - a2 * b3) / D, h = (a1 * b3 - a3 * b1) / D, A = x1 - x0 + g * x1, B = x3 - x0 + h * x3, C = y1 - y0 + g * y1, E = y3 - y0 + h * y3, p = L.d.data, W = L.d.width, H = L.d.height, o = new Uint8ClampedArray(EW * EH * 4);
  for (let j = 0, t = 0; j < EH; j++) for (let i = 0; i < EW; i++, t += 4) {
    const u = (i + .5) / EW, v = (j + .5) / EH, z = g * u + h * v + 1; let X = (A * u + B * v + x0) / z - .5, Y = (C * u + E * v + y0) / z - .5;
    X = X < 0 ? 0 : X > W - 1.001 ? W - 1.001 : X; Y = Y < 0 ? 0 : Y > H - 1.001 ? H - 1.001 : Y;
    const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, m = (yi * W + xi) * 4, n = m + W * 4;
    for (let c = 0; c < 3; c++) o[t + c] = (p[m + c] * (1 - fx) + p[m + 4 + c] * fx) * (1 - fy) + (p[n + c] * (1 - fx) + p[n + 4 + c] * fx) * fy;
    o[t + 3] = 255;
  }
  return o;
}
async function embed(px) {
  const n = EW * EH, f = new Float32Array(n * 3); for (let i = 0, j = 0; i < n; i++, j += 4) { f[i] = px[j] / 255; f[i + n] = px[j + 1] / 255; f[i + 2 * n] = px[j + 2] / 255; }
  return (await emb.run({ image: new ort.Tensor('float32', f, [1, 3, EH, EW]) })).vec.data;
}
function search(v, k = 8) {
  let m = 0; for (const x of v) m += x * x; m = Math.sqrt(m) || 1; const q = Float32Array.from(v, x => x / m * cfg.scale), top = [];
  for (let i = 0, o = 0; i < N; i++, o += DIM) {
    let s = 0; for (let j = 0; j < DIM; j += 4) s += q[j] * idx[o + j] + q[j + 1] * idx[o + j + 1] + q[j + 2] * idx[o + j + 2] + q[j + 3] * idx[o + j + 3];
    if (top.length < k || s > top[k - 1][0]) { let p = top.length; while (p && top[p - 1][0] < s) p--; top.splice(p, 0, [s, i]); if (top.length > k) top.pop(); }
  }
  return top;
}
// near-identical pictures: assume the ordinary printing over a stamped or promo one
function prefer(top) { const s = top[0][0]; let k = 0, b = -1; top.forEach(([v, i], j) => { const x = v - (spec[i] ? cfg.special : 0); if (v > s - cfg.special && x > b) { b = x; k = j; } }); if (k) top.unshift(...top.splice(k, 1)); return top; }
const simTo = (v, i) => { let s = 0, m = 0; for (let j = 0; j < DIM; j++) { s += v[j] * idx[i * DIM + j]; m += v[j] * v[j]; } return s * cfg.scale / Math.sqrt(m); };
async function identify(t, bmp) {
  t.last = frameNo; const px = warp(bmp, t.q, t.turn), v = await embed(px);
  if (t.lock) {                                    // still the same card, or was the page turned?
    if (simTo(v, t.lock.i) >= cfg.keep) { t.bad = 0; return; }
    t.bad++;                                       // hide the price until this is settled
    const top = search(v, 1)[0]; if ((top[1] === t.lock.i || top[0] < cfg.sure) && t.bad < 5) return;
    t.id = nextId++; t.lock = null; t.sum.fill(0); t.n = 0; t.bad = 0;
  }
  const one = search(v);
  if (one[0][0] < cfg.maybe) { if (++t.bad % 3 === 0) { t.turn ^= 1; t.sum.fill(0); t.n = 0; } return; }
  for (let j = 0; j < DIM; j++) t.sum[j] += v[j]; t.n++;
  const top = prefer(search(t.sum)), agree = one[0][1] === top[0][1] || one[0][0] - simTo(v, top[0][1]) < .03;
  if (!agree) { if (++t.bad > 3) { t.sum.fill(0); t.n = 0; t.bad = 0; } return; }
  if ((one[0][0] >= cfg.sure && t.n >= 2) || (t.n >= 4 && top[0][0] >= cfg.sure)) {
    t.bad = 0; t.lock = { i: top[0][1], score: top[0][0], alts: top.map(([s, i]) => [rows[i], +s.toFixed(3)]), px };
  }
}
self.onmessage = async ({ data: m }) => {
  try {
    if (m.init) { await init(m.init); return postMessage({ ready: true, n: N }); }
    if (m.reset) { tracks = []; return; }
    const t0 = performance.now(), b = m.frame; frameNo++; for (const l of levels) l.d = null;
    associate(await detect(b)); const t1 = performance.now();
    // new cards first, then re-check known ones in turn, within a time budget
    const inside = t => t.q.every((v, i) => v > -t.sz * .12 && v < (i & 1 ? b.height : b.width) + t.sz * .12);
    const todo = tracks.filter(t => t.hit && inside(t)).sort((a, b) => (!!a.lock - !!b.lock) || a.last - b.last), out = [], px = []; let n = 0;
    for (const t of todo) {
      if (n && performance.now() - t1 > (t.lock ? 30 : 110)) break; if (t.lock && !t.bad && frameNo - t.last < 6) continue;
      n++; const was = t.lock; await identify(t, b); if (t.lock && t.lock !== was) { out.push({ id: t.id, row: rows[t.lock.i], score: t.lock.score, alts: t.lock.alts, px: t.lock.px }); px.push(t.lock.px.buffer); delete t.lock.px; }
    }
    b.close(); postMessage({ frame: true, w: m.w, h: m.h, tracks: tracks.filter(t => t.seen > 1 || t.lock).map(t => ({ id: t.id, q: t.q, row: t.lock && !t.bad ? rows[t.lock.i] : -1, miss: t.miss })), found: out, ms: [t1 - t0, performance.now() - t1] }, px);
  } catch (e) { m.frame?.close?.(); postMessage({ error: String(e && e.message || e), fatal: !!m.init }); }
};
