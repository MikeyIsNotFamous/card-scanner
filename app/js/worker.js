/* Finds, tracks and identifies cards off the main thread. */
importScripts('../vendor/ort.wasm.min.js', 'label.js', 'square.js');
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('../vendor/', self.location.href).href;
const SHORT = 288, LONG = 512, ST = 8, EW = 160, EH = 224;
let det, emb, cond, idx, rows, spec, N, DIM, cfg, tracks = [], nextId = 1, frameNo = 0;
const pads = {}, pad = (w, h) => pads[w + 'x' + h] ||= new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
const levels = [1, 2, 4].map(() => { const c = new OffscreenCanvas(4, 4); return { c, x: c.getContext('2d', { willReadFrequently: true }), d: null }; });

async function init(base) {
  const get = async (u, t) => { const r = await fetch(base + u); if (!r.ok) throw Error(u + ' ' + r.status); return r[t](); };
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const [d, e, b, r, c, sp] = await Promise.all([get('models/detect.onnx', 'arrayBuffer'), get('models/embed.onnx', 'arrayBuffer'), get('models/index.bin', 'arrayBuffer'), get('models/index_rows.bin', 'arrayBuffer'), get('models/config.json', 'json'), get('models/special.bin', 'arrayBuffer')]);
  cfg = c; idx = new Int8Array(b); rows = new Int32Array(r); spec = new Uint8Array(sp); DIM = c.dim; N = rows.length;
  det = await ort.InferenceSession.create(d, o); emb = await ort.InferenceSession.create(e, o);
  const off = w => e => console.warn(w, 'is off:', e.message);
  twins = Promise.all([get('models/detail.onnx', 'arrayBuffer'), get('models/twins.bin', 'arrayBuffer'), get('models/first.onnx', 'arrayBuffer')]).then(async ([d, b, f]) => { const net = await ort.InferenceSession.create(d, o); TW.mark = await ort.InferenceSession.create(f, o); openTwins(b); TW.net = net; }).catch(off('Look-alike check'));
  extras = twins.then(() => Label.load(ort, get, o)).catch(off('Slab reading')).then(async () => { cond = await ort.InferenceSession.create(await get('models/condition.onnx', 'arrayBuffer'), o); }).catch(off('Condition check'));
}
let extras, twins;

/* ---------- finding cards ---------- */
/* One look for cards. side: turn the picture a quarter first, because the finder only gets the corners right on roughly upright cards. */
async function look(bmp, W, H, side, k = 1) {
  const bw = side ? bmp.height : bmp.width, bh = side ? bmp.width : bmp.height, s = Math.min(W / bw, H / bh) * k, ox = (W - bw * s) / 2, oy = (H - bh * s) / 2, x = pad(W, H), GW = W / ST, GH = H / ST;
  x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'medium'; side ? x.setTransform(0, s, -s, 0, ox + s * bmp.height, oy) : x.setTransform(s, 0, 0, s, ox, oy); x.drawImage(bmp, 0, 0);
  const p = x.getImageData(0, 0, W, H).data, n = W * H, f = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 4) { f[i] = p[j] / 255; f[i + n] = p[j + 1] / 255; f[i + 2 * n] = p[j + 2] / 255; }
  const out = await det.run({ image: new ort.Tensor('float32', f, [1, 3, H, W]) }), h = out.heat.data, c = out.corners.data, G = GW * GH, r = [];
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const k = y * GW + x, v = h[k]; if (v < cfg.detect) continue;
    let peak = true;
    for (let a = -1; a < 2 && peak; a++) for (let b = -1; b < 2; b++) { const X = x + b, Y = y + a; if (X >= 0 && Y >= 0 && X < GW && Y < GH && h[Y * GW + X] > v) { peak = false; break; } }
    if (!peak) continue;
    const q = []; for (let i = 0; i < 4; i++) { const X = ((c[2 * i * G + k] + x + .5) * ST - ox) / s, Y = ((c[(2 * i + 1) * G + k] + y + .5) * ST - oy) / s; side ? q.push(Y, bmp.height - X) : q.push(X, Y); }
    const sz = size(q); if (sz * s > 18) r.push({ q, v, c: centre(q), sz, side });
  }
  r.sort((a, b) => b.v - a.v);
  return r.filter((a, i) => !r.slice(0, i).some(b => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < .45 * Math.min(a.sz, b.sz)));
}
/* Cards in a video frame. The second, turned look only runs when the first sees nothing or a sideways card is being followed. */
async function detect(bmp) {
  const tall = bmp.height >= bmp.width, A = await look(bmp, tall ? SHORT : LONG, tall ? LONG : SHORT, 0); if (A.length && !tracks.some(t => t.side && t.miss < 6)) return A;
  const B = await look(bmp, tall ? LONG : SHORT, tall ? SHORT : LONG, 1), near = (a, b) => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < .5 * Math.max(a.sz, b.sz), out = [];
  for (const a of A) { const b = B.find(b => near(a, b)), t = b && tracks.reduce((m, t) => near(t, a) && (!m || Math.hypot(t.c[0] - a.c[0], t.c[1] - a.c[1]) < Math.hypot(m.c[0] - a.c[0], m.c[1] - a.c[1])) ? t : m, null); out.push(t?.side ? b : a); }
  return [...out, ...B.filter(b => !A.some(a => near(a, b)))];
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
  for (const [, t, d] of pairs) { if (t.hit || d.used) continue; t.hit = d.used = true; if (d.side !== t.was) { t.was = d.side; if (!t.lock) { t.sum.fill(0); t.n = 0; } } t.q = d.q; t.c = d.c; t.sz = d.sz; t.miss = 0; t.seen++; }
  for (const t of tracks) if (!t.hit) { t.miss++; t.c = [t.c[0] + sh[0], t.c[1] + sh[1]]; t.q = t.q.map((v, i) => v + sh[i & 1]); }
  tracks = tracks.filter(t => t.miss < 6);
  for (const d of ds) if (!d.used) tracks.push({ id: nextId++, q: d.q, c: d.c, sz: d.sz, miss: 0, seen: 1, hit: true, looks: 0, reads: [], worn: [], sum: new Float32Array(DIM), n: 0, bad: 0, last: 0, lock: null, turn: 0, side: d.side, was: d.side, fail: 0 });
}

/* ---------- identifying ---------- */
const wide = q => Math.min(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[6], q[5] - q[7]));
function pixels(bmp, li) { const L = levels[li], k = 1 << li; if (!L.d) { const W = Math.round(bmp.width / k), H = Math.round(bmp.height / k); if (L.c.width !== W || L.c.height !== H) { L.c.width = W; L.c.height = H; } L.x.imageSmoothingQuality = 'high'; L.x.drawImage(bmp, 0, 0, W, H); L.d = L.x.getImageData(0, 0, W, H); } return L.d; }
function warp(bmp, q, turn, OW = EW, OH = EH, [u0, u1, v0, v1] = [0, 1, 0, 1]) {
  const w = wide(q) * (u1 - u0), li = w > OW * 3 ? 2 : w > OW * 1.5 ? 1 : 0, k = 1 << li;
  return Square.cut(pixels(bmp, li), (turn ? [...q.slice(4), ...q.slice(0, 4)] : q).map(v => v / k), OW, OH, [u0, u1, v0, v1]);
}
/* A point given in card units, in frame pixels */
function at(q, turn, u, v) { if (turn) { u = 1 - u; v = 1 - v; } const T = [q[0] + (q[2] - q[0]) * u, q[1] + (q[3] - q[1]) * u], B = [q[6] + (q[4] - q[6]) * u, q[7] + (q[5] - q[7]) * u]; return [T[0] + (B[0] - T[0]) * v, T[1] + (B[1] - T[1]) * v]; }

/* ---------- telling look-alikes apart ---------- */
/* Stamped and plain, reprint and original: one sharper look at the card, compared with its look-alikes only in the few spots where their pictures differ.
   It costs about as much as half a frame, once or twice per card. twins.bin is made by pipeline/twins.py. */
const TW = { net: null }, CW = 320, CH = 448, GX = CW / 16, GY = CH / 16, MP = 48, SPOTS = [[9, 222], [42, 378], [253, 21]];   // where western cards print the 1st Edition mark: under the art, bottom of a trainer, top of an energy
function openTwins(b) {
  const [n, g, K, D] = new Int32Array(b, 0, 4), group = new Uint16Array(b, 16, n), c = 16 + 2 * (n + n % 2), slot = new Int32Array(n).fill(-1), members = Array.from({ length: g }, () => []); if (n !== N) throw Error('made for another index');
  let k = 0; for (let i = 0; i < n; i++) if (group[i] !== 65535) { slot[i] = k++; members[group[i]].push(i); } if (b.byteLength !== c + 2 * g * K + k * K * D / 2) throw Error('incomplete file');
  Object.assign(TW, { K, D, group, slot, members, cells: new Uint16Array(b, c, g * K), feat: new Uint8Array(b, c + 2 * g * K) });
}
function shown(i) { const n = TW.K * TW.D, o = TW.slot[i] * n / 2, f = new Float32Array(n); for (let j = 0; j < n; j += 2) { const v = TW.feat[o + j / 2]; f[j] = ((v & 15) - 8) / 10; f[j + 1] = ((v >> 4) - 8) / 10; } return f; }
/* t.ev: what has been seen so far of this card. The first look also fixes which cards it is compared with. */
async function compare(t, bmp, v) {
  const top = search(v, 1)[0], g = TW.group[top[1]], n = CW * CH, px = warp(bmp, card(t), t.turn, CW, CH), x = new Float32Array(n * 3), { K, D } = TW;
  if (!t.ev || t.ev.g !== g) { const c = g === 65535 ? [top[1]] : TW.members[g].filter(i => simTo(v, i) > top[0] - .15); t.ev = { g, looks: 0, first: 0, c, f: c.length > 1 ? c.map(shown) : [], n: c.map(() => new Float32Array(K)) }; }
  const e = t.ev; if (e.c.length < 2 && !e.c.some(i => spec[i] & 2)) { e.looks++; return; }
  for (let i = 0, j = 0; i < n; i++, j += 4) { x[i] = px[j] / 255; x[i + n] = px[j + 1] / 255; x[i + 2 * n] = px[j + 2] / 255; }
  if (e.c.some(i => spec[i] & 2)) {
    const p = new Float32Array(3 * 3 * MP * MP); let j = 0; for (const [l, u] of SPOTS) for (let c = 0; c < 3; c++) for (let y = u; y < u + MP; y++) for (let z = l; z < l + MP; z++) p[j++] = x[c * n + y * CW + z];
    e.first += Math.max(...(await TW.mark.run({ image: new ort.Tensor('float32', p, [3, 3, MP, MP]) })).first.data);
  }
  e.looks++; if (e.c.length < 2) return; const q = (await TW.net.run({ image: new ort.Tensor('float32', x, [1, 3, CH, CW]) })).cells.data, G = GX * GY;
  for (let k = 0; k < K; k++) { const at = TW.cells[g * K + k], cx = at % GX, cy = (at - cx) / GX; for (let c = 0; c < e.c.length; c++) { let b = -1; for (let y = Math.max(0, cy - 1); y <= Math.min(GY - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(GX - 1, cx + 1); x++) { let s = 0; for (let d = 0; d < D; d++) s += q[d * G + y * GX + x] * e.f[c][k * D + d]; if (s > b) b = s; } e.n[c][k] += b; } }
}
/* Rule out the look-alikes. The price never waits for this: a close call is shown at once, looked at again in the next frames, and corrected if needed. */
const tidy = l => l.map(([s, i, kin]) => [rows[i], +s.toFixed(3), ...(kin ? [1] : [])]), ruled = (t, v, top) => { const r = settle(t.ev, v), l = r.order.slice(0, 8).map(i => [simTo(v, i), i, 1]); return { i: r.i, first: r.first, sure: t.ev.c.length < 2 ? null : r.by >= cfg.twin.sure, alts: tidy([...l, ...top.filter(a => !l.some(b => b[1] === a[1]))].slice(0, 8)) }; };
async function versus(t, bmp, top) { if (!TW.net || wide(t.q) < 90) return; await compare(t, bmp, t.sum); Object.assign(t.lock, ruled(t, t.sum, top)); }
const doubt = t => TW.net && t.lock && !t.bad && wide(t.q) >= 90 && (!t.ev || t.lock.sure === false) && (!t.ev || t.ev.looks < 4 || wide(t.q) > t.lock.w * 1.4);
/* The card that beats every look-alike by most, and by how much. Little evidence leans to the ordinary printing. */
function settle(e, v) {
  const C = e.c, n = C.length, w = cfg.twin, { K, D } = TW, first = e.first / e.looks, own = C.map(i => w.w * simTo(v, i) - (spec[i] & 1 ? w.plain : 0) + (spec[i] & 2 ? w.first * Math.max(0, Math.min(6, first)) : 0)), least = new Float32Array(n).fill(99), d = new Float32Array(K), ord = [...d.keys()];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    for (let k = 0; k < K; k++) { let s = 0; for (let j = k * D; j < k * D + D; j++) { const z = e.f[a][j] - e.f[b][j]; s += z * z; } d[k] = s; } ord.sort((x, y) => d[y] - d[x]);
    let s = 0; for (let j = 0; j < w.cells; j++) s += e.n[a][ord[j]] - e.n[b][ord[j]]; s = s * w.scale / e.looks + own[a] - own[b]; least[a] = Math.min(least[a], s); least[b] = Math.min(least[b], -s);
  }
  const order = C.map((_, i) => i).sort((a, b) => least[b] - least[a]), best = order[0]; return { i: C[best], by: least[best], order: order.map(k => C[k]), close: order.slice(1).filter(k => least[k] > -w.sure).map(k => C[k]), first: first > w.seen };
}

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
function prefer(top) { const s = top[0][0]; let k = 0, b = -1; top.forEach(([v, i], j) => { const x = v - (spec[i] & 1 ? cfg.special : 0); if (v > s - cfg.special && x > b) { b = x; k = j; } }); if (k) top.unshift(...top.splice(k, 1)); return top; }
const simTo = (v, i) => { let s = 0, m = 0; for (let j = 0; j < DIM; j++) { s += v[j] * idx[i * DIM + j]; m += v[j] * v[j]; } return s * cfg.scale / Math.sqrt(m); };
/* In a slab the finder can settle on the rim around the card. fit is how much to pull the outline in. */
const FITS = [0, .045, .085], card = t => { if (!t.fit) return t.q; const [x, y] = centre(t.q), k = 1 - 2 * t.fit; return t.q.map((v, i) => i & 1 ? y + (v - y) * k : x + (v - x) * k); };
const few = () => tracks.filter(t => t.hit).length < 5;   // slabs are too big for a binder page of them to be in view
async function tune(t, bmp) { let b = -1, f = 0; const old = t.fit; for (const x of FITS) { t.fit = x; const s = search(await embed(warp(bmp, card(t), t.turn)), 1)[0][0]; if (s > b + .02) { b = s; f = x; } } t.fit = f; if (f !== old) { t.sum.fill(0); t.n = 0; } }
async function identify(t, bmp) {
  const again = doubt(t); t.last = frameNo; t.tries = t.lock ? 0 : (t.tries || 0) + 1; if (t.tries % 6 === 3 && few()) await tune(t, bmp); let px = warp(bmp, card(t), t.turn), v = await embed(px);
  if (t.lock) {                                    // still the same card, or was the page turned?
    if (simTo(v, t.lock.i) >= cfg.keep) { t.bad = 0; if (again) { if (t.ev?.looks > 3) t.ev = null; /* it came closer: start over with the sharper view */ t.lock = { ...t.lock, px, w: wide(t.q) }; await versus(t, bmp, []); } return; }
    t.bad++;                                       // hide the price until this is settled
    const top = search(v, 1)[0]; if ((top[1] === t.lock.i || top[0] < cfg.sure) && t.bad < 5) return;
    t.id = nextId++; t.lock = null; t.looks = 0; t.reads = []; t.worn = []; t.slab = t.wear = t.sure = null; t.sum.fill(0); t.n = 0; t.bad = 0; t.ev = null;
  }
  let one = search(v);
  if (one[0][0] < cfg.maybe) { const px2 = warp(bmp, card(t), t.turn ^ 1), v2 = await embed(px2), o = search(v2); if (o[0][0] > one[0][0] + .05 && o[0][0] >= cfg.maybe) { t.turn ^= 1; t.sum.fill(0); t.n = 0; px = px2; v = v2; one = o; } }   // upside down?
  if (one[0][0] < cfg.maybe) { t.bad++; if (++t.fail % 3 === 0) t.side = t.fail < 15 ? +!t.side : 0; return; }   // neither way up fits: try it as a sideways card
  for (let j = 0; j < DIM; j++) t.sum[j] += v[j]; t.n++;
  const top = prefer(search(t.sum)), agree = one[0][1] === top[0][1] || one[0][0] - simTo(v, top[0][1]) < .03;
  if (!agree) { if (++t.bad > 3) { t.sum.fill(0); t.n = 0; t.bad = 0; } return; }
  if ((one[0][0] >= cfg.sure && t.n >= 2) || (t.n >= 4 && top[0][0] >= cfg.sure)) {
    t.bad = t.fail = 0; t.side = t.was; t.lock = { i: top[0][1], score: top[0][0], alts: tidy(top), px, first: false, w: wide(t.q) }; await versus(t, bmp, top);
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
/* For cards we could not name: is this a full card, or the back of one, or a scrap cut off by the edge of the photo or lying on another card? */
function whole(k, list, b) {
  if (backness(k.v) > .55) return false; const m = k.sz * .1; if (k.q.some((v, i) => v < -m || v > (i & 1 ? b.height : b.width) + m)) return false;
  const best = Math.max(0, ...list.filter(o => o.s >= cfg.sure).map(o => o.sz)); if (k.sz < best * .5) return false;
  return !list.some(o => within(k.c, o.q));
}
const within = ([x, y], q) => { let c = false; for (let i = 0, j = 6; i < 8; j = i, i += 2) if (q[i + 1] > y !== q[j + 1] > y && x < (q[j] - q[i]) * (y - q[i + 1]) / (q[j + 1] - q[i + 1]) + q[i]) c = !c; return c; };
/* Every card in one photo. No second frame to fall back on, so it looks at several sizes and both ways round. */
async function still({ still: b }) {
  await extras; await twins; for (const l of levels) l.d = null; const r = Math.min(b.width, b.height) / Math.max(b.width, b.height), dim = k => { const l = LONG * k, s = Math.max(SHORT / 2, Math.ceil(l * r / 32) * 32); return b.height >= b.width ? [s, l] : [l, s]; }, all = [], P = [[1, 0], [1, 1], [2, 0], [2, 1], [1, 0, .6], [1, 1, .6]];
  for (const [i, [k, side, zoom]] of P.entries()) { postMessage({ step: ['find', i, P.length] }); const [w, h] = dim(k); all.push(...await look(b, side ? h : w, side ? w : h, side, zoom)); }
  all.sort((x, y) => y.v - x.v); const G = []; for (const d of all) { const g = G.find(g => Math.hypot(g[0].c[0] - d.c[0], g[0].c[1] - d.c[1]) < .4 * Math.min(g[0].sz, d.sz) && d.sz / g[0].sz < 1.7 && g[0].sz / d.sz < 1.7); g ? g.push(d) : G.push([d]); }
  const kept = []; let spent = 0;
  for (const [i, g] of G.entries()) {
    postMessage({ step: ['name', i, G.length] }); let best = null; const tries = [g.filter(d => !d.side), g.filter(d => d.side)], row = [0, 1, 2].flatMap(n => tries.map(t => t[n])).filter(Boolean);
    const test = async (q, side) => { for (const turn of [0, 1]) { const px = warp(b, q, turn), v = await embed(px), s = search(v, 1)[0][0]; if (!best || s > best.s) best = { s, v, q, turn, px, side }; } };
    for (const d of row) { await test(d.q, d.side); if (best.s > .8) break; }
    if (best.s < .8 && best.s > .35) { const q = Square.refine(pixels(b, 0), best.q, .1); if (q) await test(q, best.side); for (const f of FITS.slice(1)) if (best.s < .7) await test(card({ q: best.q, fit: f }), best.side); }
    if (best.s < cfg.sure) {                           // still unclear: zoom in on just this spot and look again
      const [cx, cy] = centre(best.q), z = size(best.q); for (const m of [2, 3.2]) { const e = Math.round(z * m), x0 = Math.round(cx - e / 2), y0 = Math.round(cy - e / 2), c = new OffscreenCanvas(e, e); c.getContext('2d').drawImage(b, -x0, -y0); for (const side of [0, 1]) for (const d of (await look(c, 320, 320, side)).filter(d => Math.hypot(d.c[0] - e / 2, d.c[1] - e / 2) < z * .5).slice(0, 2)) if (best.s < .8) await test(d.q.map((v, i) => v + (i & 1 ? y0 : x0)), side); }
      // or the outline is a little off: nudge its tilt and size while the match keeps getting better. Asks for a stronger match, since it tried more.
      const before = best, t0 = performance.now(); if (spent < 2500 && whole({ ...best, c: centre(best.q), sz: size(best.q) }, [], b)) for (const start of [before, ...[0, 1].filter(x => x !== before.side).flatMap(x => g.filter(d => d.side === x).slice(0, 1))]) for (let n = 0, now = { s: 0, q: start.q, side: start.side }; n < 4 && best.s < .8 && spent + performance.now() - t0 < 2500; n++) {
        const was = best; best = now; for (const [a, k] of [[.1, 1], [-.1, 1], [.2, 1], [-.2, 1], [0, 1.09], [0, .92]]) { const [x, y] = centre(now.q), C = Math.cos(a) * k, D = Math.sin(a) * k; await test([0, 2, 4, 6].flatMap(i => { const X = now.q[i] - x, Y = now.q[i + 1] - y; return [x + X * C - Y * D, y + X * D + Y * C]; }), now.side); }
        const better = best.s > now.s + .01; now = best; if (was.s >= best.s) best = was; if (!better) break;
      }
      spent += performance.now() - t0; if (best !== before && best.s < cfg.sure + .04) best = before;
    }
    kept.push({ ...best, c: centre(best.q), sz: size(best.q), heat: g[0].v });
  }
  kept.sort((x, y) => y.s - x.s); const list = []; for (const k of kept) if ((k.s >= cfg.maybe || k.heat > .6) && !list.some(o => Math.hypot(o.c[0] - k.c[0], o.c[1] - k.c[1]) < .5 * Math.max(o.sz, k.sz)) && (k.s >= cfg.sure || whole(k, list, b))) list.push({ ...k, miss: 0, looks: 0, reads: [] });
  list.sort((x, y) => x.c[1] - y.c[1]); for (let i = 0; i < list.length;) { let j = i + 1; while (j < list.length && list[j].c[1] - list[i].c[1] < list[i].sz * .45) j++; list.splice(i, j - i, ...list.slice(i, j).sort((x, y) => x.c[0] - y.c[0])); i = j; }   // reading order
  tracks = list; const out = [], bufs = [];
  for (const [i, t] of list.entries()) {
    const known = t.s >= cfg.maybe, top = known ? prefer(search(t.v)) : []; let sure, first = false;
    let alts = tidy(top), row = known ? rows[top[0][1]] : -1; if (known && TW.net && wide(t.q) > 90) { await compare(t, b, t.v); const r = ruled(t, t.v, top); ({ sure, first, alts } = r); row = rows[r.i]; }
    if (known && Label.ready && wide(t.q) > 110) { postMessage({ step: ['read', i, list.length] }); await readLabel(t, b); }
    const o = { q: t.q, row, sure, first, score: t.s, alts, px: t.px, slab: t.slab?.n != null ? t.slab : null }; if (o.slab) { o.pic = warp(b, card(t), t.turn, SW, SH, SLAB); o.w = SW; o.h = SH; bufs.push(o.pic.buffer); } bufs.push(o.px.buffer); out.push(o);
  }
  const cases = list.filter(t => t.slab).map(t => [[-.18, -.52], [1.18, -.52], [1.18, 1.1], [-.18, 1.1]].flatMap(([u, v]) => at(card(t), t.turn, u, v))), cards = out.filter((o, i) => o.score >= cfg.sure || !cases.some(q => within(list[i].c, q)));   // a slab's label is not a card
  tracks = []; for (const l of levels) l.d = null; b.close(); postMessage({ looked: { cards } }, bufs);
}
/* One job at a time, in the order they arrive */
let line = Promise.resolve(); self.onmessage = e => { line = line.then(() => handle(e)); };
async function handle({ data: m }) {
  try {
    if (m.init) { nextId = m.first || 1; await init(m.init); return postMessage({ ready: true, n: N }); }
    if (m.reset) { tracks = []; return; } if (m.judge) return await judge(m); if (m.still) return await still(m);
    const t0 = performance.now(), b = m.frame; frameNo++; for (const l of levels) l.d = null;
    associate(await detect(b)); const t1 = performance.now();
    // new cards first, then re-check known ones in turn, within a time budget
    const inside = t => t.q.every((v, i) => v > -t.sz * .12 && v < (i & 1 ? b.height : b.width) + t.sz * .12);
    const todo = tracks.filter(t => t.hit && inside(t)).sort((a, b) => (!!a.lock - !!b.lock) || a.last - b.last), out = [], px = []; let n = 0;
    for (const t of todo) {
      if (n && performance.now() - t1 > (t.lock ? 30 : 110)) break; if (t.lock && !t.bad && frameNo - t.last < (doubt(t) ? 1 : 6)) continue;
      n++; const was = t.lock; await identify(t, b); if (t.lock && t.lock !== was) { if (was && was.i === t.lock.i && was.sure === t.lock.sure && was.first === t.lock.first) continue; out.push({ id: t.id, was: was ? rows[was.i] : undefined, row: rows[t.lock.i], score: t.lock.score, alts: t.lock.alts, sure: t.lock.sure, first: t.lock.first, px: t.lock.px }); px.push(t.lock.px.buffer); delete t.lock.px; }
    }
    await extra(b); const more = []; for (const t of tracks) if (t.fresh && t.lock) { t.fresh = false; const m = { id: t.id, row: rows[t.lock.i], slab: t.slab, sure: t.sure, wear: t.wear }; if (t.slab) { m.px = warp(b, card(t), t.turn, SW, SH, SLAB); m.w = SW; m.h = SH; px.push(m.px.buffer); } more.push(m); }
    b.close(); postMessage({ frame: true, w: m.w, h: m.h, tracks: tracks.filter(t => t.seen > 1 || t.lock).map(t => ({ id: t.id, q: t.q, row: t.lock && !t.bad ? rows[t.lock.i] : -1, first: !!t.lock?.first, miss: t.miss, slab: t.slab && { by: t.slab.by, n: t.slab.n } })), found: out, more, ms: [t1 - t0, performance.now() - t1] }, px);
  } catch (e) { m.frame?.close?.(); const said = { error: String(e && e.message || e) }; if (m.judge) return postMessage({ judged: said }); if (m.still) { tracks = []; return postMessage({ looked: said }); } postMessage({ error: String(e && e.message || e), fatal: !!m.init }); }
}
