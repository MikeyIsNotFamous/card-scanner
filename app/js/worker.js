/* Finds, tracks and identifies cards off the main thread. */
importScripts('../vendor/ort.wasm.min.js', 'label.js', 'square.js');
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('../vendor/', self.location.href).href;
const DW = 288, DH = 512, ST = 8, GW = DW / ST, GH = DH / ST, EW = 160, EH = 224;
let det, emb, cond, idx, rows, spec, N, DIM, cfg, tracks = [], nextId = 1, frameNo = 0;
const dc = new OffscreenCanvas(DW, DH), dx = dc.getContext('2d', { willReadFrequently: true });
const levels = [1, 2, 4].map(() => { const c = new OffscreenCanvas(4, 4); return { c, x: c.getContext('2d', { willReadFrequently: true }), d: null }; });

async function init(base) {
  const get = async (u, t) => { const r = await fetch(base + u); if (!r.ok) throw Error(u + ' ' + r.status); return r[t](); };
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const [d, e, b, r, c, sp] = await Promise.all([get('models/detect.onnx', 'arrayBuffer'), get('models/embed.onnx', 'arrayBuffer'), get('models/index.bin', 'arrayBuffer'), get('models/index_rows.bin', 'arrayBuffer'), get('models/config.json', 'json'), get('models/special.bin', 'arrayBuffer')]);
  cfg = c; idx = new Int8Array(b); rows = new Int32Array(r); spec = new Uint8Array(sp); DIM = c.dim; N = rows.length;
  det = await ort.InferenceSession.create(d, o); emb = await ort.InferenceSession.create(e, o);
  const off = w => e => console.warn(w, 'is off:', e.message);
  extras = Label.load(ort, get, o).catch(off('Slab reading')).then(async () => { cond = await ort.InferenceSession.create(await get('models/condition.onnx', 'arrayBuffer'), o); }).catch(off('Condition check'));
}
let extras;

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
  for (const d of ds) if (!d.used) tracks.push({ id: nextId++, q: d.q, c: d.c, sz: d.sz, miss: 0, seen: 1, hit: true, looks: 0, reads: [], worn: [], sum: new Float32Array(DIM), n: 0, bad: 0, last: 0, lock: null, turn: 0 });
}

/* ---------- identifying ---------- */
const wide = q => Math.min(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[6], q[5] - q[7]));
function warp(bmp, q, turn, OW = EW, OH = EH, [u0, u1, v0, v1] = [0, 1, 0, 1]) {
  const w = wide(q) * (u1 - u0), li = w > OW * 3 ? 2 : w > OW * 1.5 ? 1 : 0, L = levels[li], k = 1 << li;
  if (!L.d) { const W = Math.round(bmp.width / k), H = Math.round(bmp.height / k); if (L.c.width !== W || L.c.height !== H) { L.c.width = W; L.c.height = H; } L.x.imageSmoothingQuality = 'high'; L.x.drawImage(bmp, 0, 0, W, H); L.d = L.x.getImageData(0, 0, W, H); }
  return Square.cut(L.d, (turn ? [...q.slice(4), ...q.slice(0, 4)] : q).map(v => v / k), OW, OH, [u0, u1, v0, v1]);
}
/* A point given in card units, in frame pixels */
function at(q, turn, u, v) { if (turn) { u = 1 - u; v = 1 - v; } const T = [q[0] + (q[2] - q[0]) * u, q[1] + (q[3] - q[1]) * u], B = [q[6] + (q[4] - q[6]) * u, q[7] + (q[5] - q[7]) * u]; return [T[0] + (B[0] - T[0]) * v, T[1] + (B[1] - T[1]) * v]; }

/* ---------- slab labels and wear ---------- */
const SLAB = [-.18, 1.18, -.52, 1.1], SW = 340, SH = 570, PAD = .023;
/* Is this card in a graded slab? Looks above the card, where every company puts its label. */
async function readLabel(t, bmp) {
  const corners = [[0, -.32], [1, -.32]].map(([u, v]) => at(card(t), t.turn, u, v)), mid = at(card(t), t.turn, .5, -.25);
  if (corners.some(([x, y]) => x < -t.sz * .06 || y < -t.sz * .06 || x > bmp.width + t.sz * .06 || y > bmp.height)) return false;               // label is out of view, wait for it
  if (tracks.some(o => o !== t && o.miss < 2 && Math.hypot(o.c[0] - mid[0], o.c[1] - mid[1]) < o.sz * .62)) { t.looks = 9; return false; }   // another card sits there: a binder page
  t.looks++; const L = await Label.lines(ort, warp(bmp, card(t), t.turn, Label.W, Label.H, Label.BOX)), r = Label.parse(L); if (!r) return true;
  t.reads.push(r); const top = l => { const n = {}; let b = null; for (const v of l) if (v != null) { n[v] = (n[v] || 0) + 1; if (b == null || n[v] > n[b]) b = v; } return b; }, by = top(t.reads.map(r => r.by)), same = t.reads.filter(r => r.by === by), certs = same.map(r => r.cert);
  t.slab = { by, n: top(same.map(r => r.n)), cert: top(certs) }; t.sure = t.slab.n != null && certs.filter(c => c && c === t.slab.cert).length > 1; t.fresh = true; return true;
}
async function wear(px, w, h) {
  const n = w * h, f = new Float32Array(n * 3); for (let i = 0, j = 0; i < n; i++, j += 4) { f[i] = px[j] / 255; f[i + n] = px[j + 1] / 255; f[i + 2 * n] = px[j + 2] / 255; }
  const o = await cond.run({ image: new ort.Tensor('float32', f, [1, 3, h, w]) }); return { s: [...o.score.data], map: o.map.data, dims: o.map.dims };
}
const quick = async (t, bmp) => { t.worn.push((await wear(warp(bmp, card(t), t.turn, 224, 320, [-PAD, 1 + PAD, -PAD * .7, 1 + PAD * .7]), 224, 320)).s); if (t.worn.length === 3) { t.wear = t.worn[0].map((_, i) => (t.worn[0][i] + t.worn[1][i] + t.worn[2][i]) / 3); t.fresh = true; } };
/* One slow job at a time, with a pause after each, and only once the view has settled and every card in it has its price */
let rest = 0;
async function extra(bmp) {
  const page = !few(); if (frameNo < rest || tracks.some(t => t.hit && !t.lock && t.seen < (page ? 25 : 5)) || (page && tracks.some(t => t.hit && t.seen < 12))) return; rest = frameNo + (page ? 4 : 2);
  for (const t of tracks) {
    if (!t.lock || t.bad || !t.hit) continue; const w = wide(t.q);
    if (Label.ready && w > 110 && !t.sure && t.looks < (t.reads.length ? 5 : 2) && await readLabel(t, bmp)) return;
    if (cond && !t.slab && w > 150 && t.worn.length < 3 && (t.looks > 1 || !Label.ready)) return quick(t, bmp);
  }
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
/* In a slab the finder can settle on the rim around the card. fit is how much to pull the outline in. */
const FITS = [0, .045, .085], card = t => { if (!t.fit) return t.q; const [x, y] = centre(t.q), k = 1 - 2 * t.fit; return t.q.map((v, i) => i & 1 ? y + (v - y) * k : x + (v - x) * k); };
const few = () => tracks.filter(t => t.hit).length < 5;   // slabs are too big for a binder page of them to be in view
async function tune(t, bmp) { let b = -1, f = 0; const old = t.fit; for (const x of FITS) { t.fit = x; const s = search(await embed(warp(bmp, card(t), t.turn)), 1)[0][0]; if (s > b + .02) { b = s; f = x; } } t.fit = f; if (f !== old) { t.sum.fill(0); t.n = 0; } }
async function identify(t, bmp) {
  t.last = frameNo; t.tries = t.lock ? 0 : (t.tries || 0) + 1; if (t.tries % 6 === 3 && few()) await tune(t, bmp); const px = warp(bmp, card(t), t.turn), v = await embed(px);
  if (t.lock) {                                    // still the same card, or was the page turned?
    if (simTo(v, t.lock.i) >= cfg.keep) { t.bad = 0; return; }
    t.bad++;                                       // hide the price until this is settled
    const top = search(v, 1)[0]; if ((top[1] === t.lock.i || top[0] < cfg.sure) && t.bad < 5) return;
    t.id = nextId++; t.lock = null; t.looks = 0; t.reads = []; t.worn = []; t.slab = t.wear = t.sure = null; t.sum.fill(0); t.n = 0; t.bad = 0;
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
/* A close-up photo of one side: square the card up from the on-screen guide, then look for wear */
const unit = v => { let m = 0; for (const x of v) m += x * x; m = Math.sqrt(m) || 1; return v.map(x => x / m); }, backness = v => { const u = unit(v); return Math.max(...cfg.backs.map(b => b.reduce((a, x, i) => a + x * u[i], 0))); };
async function judge({ judge: b, guide, pid }) {
  await extras; if (!cond) throw Error('condition check not loaded');
  const L = levels[0]; if (L.c.width !== b.width || L.c.height !== b.height) { L.c.width = b.width; L.c.height = b.height; } L.x.drawImage(b, 0, 0); const img = L.x.getImageData(0, 0, b.width, b.height); L.d = null; b.close();
  let q = Square.refine(img, guide, .1); q = q && (Square.refine(img, q, .05) || q); if (!q) return postMessage({ judged: { found: false } });
  const a = await embed(Square.cut(img, q, EW, EH)), t = [...q.slice(4), ...q.slice(0, 4)], c = await embed(Square.cut(img, t, EW, EH)), back = Math.max(backness(a), backness(c)), A = search(a, 1)[0], B = search(c, 1)[0], best = B[0] > A[0] ? B : A;
  const isBack = back > .55 && back > best[0], mine = isBack ? 1 : Math.max(...rows.reduce((l, r, i) => (r === pid && l.push(simTo(a, i), simTo(c, i)), l), [-1])); if (!isBack && Math.max(best[0], mine) < .4) return postMessage({ judged: { found: false } });
  const pw = 448, ph = 640, px = Square.cut(img, !isBack && B[0] > A[0] + .12 && B[0] > .5 ? t : q, pw, ph, [-PAD, 1 + PAD, -PAD * .7, 1 + PAD * .7]); let glare = 0, sharp = 0, n = 0;
  for (let y = 24; y < ph - 24; y += 2) for (let x = 24; x < pw - 24; x += 2) { const i = (y * pw + x) * 4, g = j => px[j] + 2 * px[j + 1] + px[j + 2]; if (px[i] > 251 && px[i + 1] > 251 && px[i + 2] > 251) glare++; sharp += Math.abs(4 * g(i) - g(i - 4) - g(i + 4) - g(i - pw * 4) - g(i + pw * 4)) / 4; n++; }
  const o = await wear(px, pw, ph); postMessage({ judged: { found: true, q, w: wide(q), isBack, other: !isBack && best[0] >= cfg.sure && mine < best[0] - .12, glare: glare / n, sharp: sharp / n, centre: Square.centring(img, q), score: o.s, map: [...o.map], dims: o.dims, px, pw, ph } }, [px.buffer]);
}
self.onmessage = async ({ data: m }) => {
  try {
    if (m.init) { await init(m.init); return postMessage({ ready: true, n: N }); }
    if (m.reset) { tracks = []; return; } if (m.judge) return await judge(m);
    const t0 = performance.now(), b = m.frame; frameNo++; for (const l of levels) l.d = null;
    associate(await detect(b)); const t1 = performance.now();
    // new cards first, then re-check known ones in turn, within a time budget
    const inside = t => t.q.every((v, i) => v > -t.sz * .12 && v < (i & 1 ? b.height : b.width) + t.sz * .12);
    const todo = tracks.filter(t => t.hit && inside(t)).sort((a, b) => (!!a.lock - !!b.lock) || a.last - b.last), out = [], px = []; let n = 0;
    for (const t of todo) {
      if (n && performance.now() - t1 > (t.lock ? 30 : 110)) break; if (t.lock && !t.bad && frameNo - t.last < 6) continue;
      n++; const was = t.lock; await identify(t, b); if (t.lock && t.lock !== was) { out.push({ id: t.id, row: rows[t.lock.i], score: t.lock.score, alts: t.lock.alts, px: t.lock.px }); px.push(t.lock.px.buffer); delete t.lock.px; }
    }
    await extra(b); const more = []; for (const t of tracks) if (t.fresh && t.lock) { t.fresh = false; const m = { id: t.id, row: rows[t.lock.i], slab: t.slab, sure: t.sure, wear: t.wear }; if (t.slab) { m.px = warp(b, card(t), t.turn, SW, SH, SLAB); m.w = SW; m.h = SH; px.push(m.px.buffer); } more.push(m); }
    b.close(); postMessage({ frame: true, w: m.w, h: m.h, tracks: tracks.filter(t => t.seen > 1 || t.lock).map(t => ({ id: t.id, q: t.q, row: t.lock && !t.bad ? rows[t.lock.i] : -1, miss: t.miss, slab: t.slab && { by: t.slab.by, n: t.slab.n } })), found: out, more, ms: [t1 - t0, performance.now() - t1] }, px);
  } catch (e) { m.frame?.close?.(); if (m.judge) return postMessage({ judged: { error: String(e && e.message || e) } }); postMessage({ error: String(e && e.message || e), fatal: !!m.init }); }
};
