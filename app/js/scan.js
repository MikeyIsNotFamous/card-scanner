import * as cat from './catalog.js'; import * as motion from './motion.js';
const $ = s => document.querySelector(s), video = $('#cam'), cv = $('#over'), g = cv.getContext('2d');
const CUT = .3; let cutOpen = true, freshAt = 0, size = '', gen = 0, reviving = false, patience = 12000, errs = 0, snap, sx, lastBox = null, cutAt = 0, shotAt = 0, shot = [1, 0, 0, 0], shown = -1, worker, busy = false, running = false, view = new Map(), stream, last = 0, seenAt = 0, on = {}, hot = 50; export const stats = { frames: 0, ms: [], found: [], off: [] };
export const setHot = v => hot = v;
export const boot = handlers => { on = handlers; return spawn(); };
function spawn() {
  const w = worker = new Worker('js/worker.js');
  return new Promise((ok, no) => {
    w.onerror = e => { no(Error(e.message || 'The scanner could not load')); if (gen) revive('crashed'); };
    w.onmessage = ({ data: m }) => { if (w !== worker) return; if (m.ready) { gen++; ok(); } else if (m.step) looking?.step?.(...m.step); else if (m.looked) { const l = looking; looking = null; l?.ok(m.looked); } else if (m.judged || (judging && m.error && !m.fatal)) { const j = judging; judging = null; j?.(m.judged || { error: m.error }); } else if (m.fatal) no(Error(m.error)); else { busy = false; if (m.frame) { errs = 0; frame(m); } else { console.error(m.error); if (++errs > 4) revive('keeps failing'); } } };
    w.postMessage({ init: new URL('.', location.href).href, first: 1 + gen * 1e6 });
  });
}
/* If recognition ever crashes or hangs, start a new copy of it instead of leaving the camera running with no prices */
async function revive(why) {
  if (reviving) return; reviving = true; console.warn('Recognition restarted: ' + why); worker.terminate(); const gone = { error: 'restarted' }; judging?.(gone); looking?.ok(gone); judging = looking = null; view.clear(); patience = Math.min(60000, patience * 1.5);
  try { await spawn(); } catch (e) { console.error(e); on.error?.(e.message); setTimeout(() => { reviving = false; revive('did not start'); }, 5000); return; } busy = false; errs = 0; cutOpen = true; cutAt = 0; reviving = false;
}
/* Find and name every card in one still picture */
let looking = null; export const look = (b, step) => new Promise(ok => { looking?.ok({ error: 'replaced' }); looking = { ok, step }; worker.postMessage({ still: b }, [b]); });
let judging = null; export const judge = (b, guide, pid) => new Promise(r => { judging?.({ error: 'replaced' }); judging = r; worker.postMessage({ judge: b, guide, pid }, [b]); });
export async function start(file) {
  if (file) { video.srcObject = null; video.src = file; video.loop = true; }
  else {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('nocam');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); video.srcObject = stream;
    const t = stream.getVideoTracks()[0]; $('#torch').hidden = !t.getCapabilities?.().torch; t.onended = () => { stop(); on.lost?.(); };
  }
  await video.play(); running = true; seenAt = freshAt = shotAt = performance.now(); lastBox = null; cutOpen = true; shown = -1; motion.reset(); requestAnimationFrame(tick);
}
export function stop() { running = false; stream?.getTracks().forEach(t => t.stop()); stream = null; video.pause(); view.clear(); g.clearRect(0, 0, cv.width, cv.height); worker?.postMessage({ reset: 1 }); $('#torch').hidden = true; $('#torch').classList.remove('on'); }
export const active = () => running;
export async function torch(v) { await stream?.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: v }] }); }
function map() { const W = cv.clientWidth, H = cv.clientHeight, s = Math.max(W / video.videoWidth, H / video.videoHeight); return { s, x: (W - video.videoWidth * s) / 2, y: (H - video.videoHeight * s) / 2, W, H }; }
function frame(m) {
  if (!running || shotAt < cutAt) return; cutOpen = true; const now = performance.now(), ids = new Set(), count = {}; stats.frames++; stats.ms.push(m.ms); if (stats.ms.length > 200) stats.ms.shift();
  const base = motion.inv(shot);
  for (const t of m.tracks) {
    ids.add(t.id); let v = view.get(t.id); if (!v) view.set(t.id, v = { d: null, pid: 0 });
    if (v.d && !t.miss) { const T = motion.mul(motion.now(), base), x = (t.q[0] + t.q[4]) / 2, y = (t.q[1] + t.q[5]) / 2; stats.off.push(Math.hypot(T[0] * x - T[1] * y + T[2] - (v.d[0] + v.d[4]) / 2, T[1] * x + T[0] * y + T[3] - (v.d[1] + v.d[5]) / 2) / Math.hypot(t.q[2] - t.q[0], t.q[3] - t.q[1])); if (stats.off.length > 2000) stats.off.shift(); }
    v.slab = t.slab; v.first = t.first; v.q = t.q; v.base = base; v.miss = t.miss; const pid = t.row >= 0 ? t.row : 0; if (pid !== v.pid) { v.pid = pid; v.lockAt = now; }
    if (pid && !t.miss) count[pid] = (count[pid] || 0) + 1;
  }
  for (const k of view.keys()) if (!ids.has(k)) view.delete(k);
  if (m.tracks.length) seenAt = now;
  for (const f of m.found) { stats.found.push(f.row); on.found(f, new Set(m.tracks.filter(t => t.id !== f.id && !t.miss).map(t => t.row))); }
  for (const x of m.more || []) on.more?.(x); on.count(count); on.idle?.(now - seenAt > 3500);
}
function path(p, r) { g.beginPath(); for (let i = 0; i < 4; i++) { const a = p[(i + 3) % 4], b = p[i], c = p[(i + 1) % 4], la = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, lc = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1, s = [b[0] + (a[0] - b[0]) * r / la, b[1] + (a[1] - b[1]) * r / la], e = [b[0] + (c[0] - b[0]) * r / lc, b[1] + (c[1] - b[1]) * r / lc]; i ? g.lineTo(...s) : g.moveTo(...s); g.quadraticCurveTo(...b, ...e); } g.closePath(); }
export const money = v => v == null ? '—' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let boxes = [];
function tick(now) {
  if (!running) return; requestAnimationFrame(tick);
  if (document.hidden) freshAt = shotAt = now; if (busy && now - shotAt > patience) revive('no answer');
  if (now - freshAt > 5000 && stream) { freshAt = now; return on.stalled?.(); }        // the camera itself froze
  if (!video.videoWidth || video.readyState < 2) return;
  if (video.currentTime !== shown) {
    shown = video.currentTime; freshAt = now; const sz = video.videoWidth + 'x' + video.videoHeight; if (sz !== size) { size = sz; view.clear(); lastBox = null; motion.reset(); cutAt = now; worker.postMessage({ reset: 1 }); }   // the phone was turned
    let bx = null; for (const v of view.values()) if (v.at) for (let i = 0; i < 8; i += 2) { bx ??= [1e9, 1e9, -1e9, -1e9]; bx[0] = Math.min(bx[0], v.at[i]); bx[1] = Math.min(bx[1], v.at[i + 1]); bx[2] = Math.max(bx[2], v.at[i]); bx[3] = Math.max(bx[3], v.at[i + 1]); }
    if (bx) lastBox = bx; const VW = video.videoWidth, VH = video.videoHeight, like = motion.step(video, bx || lastBox || [VW * .1, VH * .1, VW * .9, VH * .9]); if (like < CUT && cutOpen) { view.clear(); lastBox = null; cutOpen = false; cutAt = now;   // then let one look through before starting over again, so this can never go round forever
      worker.postMessage({ reset: 1 }); }
  }
  if (!busy && !reviving && !document.hidden) { busy = true; shot = motion.now(); shotAt = now; const W = video.videoWidth, H = video.videoHeight;   // taken now, so it matches the motion tracker exactly
    if (!snap || snap.width !== W || snap.height !== H) { snap = new OffscreenCanvas(W, H); sx = snap.getContext('2d'); } sx.drawImage(video, 0, 0); const b = snap.transferToImageBitmap(); worker.postMessage({ frame: b, w: W, h: H }, [b]); }
  const dpr = Math.min(3, devicePixelRatio || 1), M = map(); if (cv.width !== Math.round(M.W * dpr) || cv.height !== Math.round(M.H * dpr)) { cv.width = Math.round(M.W * dpr); cv.height = Math.round(M.H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.drawImage(video, M.x, M.y, video.videoWidth * M.s, video.videoHeight * M.s); const dt = Math.min(60, now - last); last = now; const a = 1 - Math.exp(-dt / 38); boxes = []; const labels = [];
  for (const [id, v] of view) {
    if (v.miss > 1) { v.at = null; v.d = null; continue; }
    // where the card is now = where recognition saw it, moved by everything that happened since
    const T = motion.mul(motion.now(), v.base), at = v.at = [0, 2, 4, 6].flatMap(i => [T[0] * v.q[i] - T[1] * v.q[i + 1] + T[2], T[1] * v.q[i] + T[0] * v.q[i + 1] + T[3]]);
    v.e ??= [0, 0, 0, 0, 0, 0, 0, 0]; if (v.d && v.src !== v.q) for (let i = 0; i < 8; i++) v.e[i] = Math.abs(v.d[i] - at[i]) < 400 ? v.d[i] - at[i] : 0; v.src = v.q;   // blend small corrections in, never lag behind real motion
    for (let i = 0; i < 8; i++) v.e[i] *= 1 - a; v.d = at.map((n, i) => n + v.e[i]);
    const p = [0, 2, 4, 6].map(i => [v.d[i] * M.s + M.x, v.d[i + 1] * M.s + M.y]), cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4, cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4, w = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
    const sl = v.pid && v.slab?.n != null ? v.slab : null, pr = v.pid ? on.value ? on.value(v.pid, sl, v.first) : cat.price(v.pid) : null, big = pr >= hot && v.pid, pop = v.pid ? Math.min(1, (now - v.lockAt) / 180) : 0; g.globalAlpha = 1;
    path(p, w * .06); g.lineWidth = big || sl ? 4 : 2; g.strokeStyle = sl ? '#ffd24a' : big ? '#2cf26d' : v.pid ? '#ffffffe6' : '#ffffff66'; g.stroke();
    if (v.pid) { labels.push({ sl, cx, cy, w, pr, big, pop, p, al: g.globalAlpha }); boxes.push({ p, pid: v.pid }); }
  }
  for (const l of labels.sort((x, y) => x.big - y.big)) {
    const e = 1 - (1 - l.pop) ** 3, fs = (l.big ? Math.max(17, Math.min(26, l.w * .22)) : Math.max(11, Math.min(18, l.w * .185))) * (.7 + .3 * e), tx = l.sl && l.pr == null ? '…' : money(l.pr), pre = l.sl ? `${l.sl.by === 'Other' ? 'Graded' : l.sl.by} ${l.sl.n} ` : l.big ? 'Market ' : '';
    g.globalAlpha = e * l.al; g.font = `700 ${fs}px -apple-system,system-ui,sans-serif`; const w1 = g.measureText(tx).width; g.font = `600 ${fs * .68}px -apple-system,system-ui,sans-serif`; const w0 = pre ? g.measureText(pre).width + 3 : 0;
    const w = w0 + w1 + fs * .95, h = fs * 1.6, top = Math.min(...l.p.map(p => p[1])); let x = l.cx - w / 2, y = l.big ? top - h - 8 : l.cy - h / 2; if (l.big) { x = Math.max(8, Math.min(M.W - w - 8, x)); if (y < 60) y = l.cy - h / 2; }
    g.fillStyle = l.sl ? '#ffd24a' : l.big ? '#2cf26d' : '#1b1c1fe8'; g.beginPath(); g.roundRect(x, y, w, h, l.big ? h / 2 : h * .3); g.fill();
    g.textBaseline = 'middle'; g.fillStyle = l.sl ? '#3a2a00' : l.big ? '#06280f' : '#fff'; if (pre) g.fillText(pre, x + fs * .475, y + h / 2 + 1); g.font = `700 ${fs}px -apple-system,system-ui,sans-serif`; g.fillText(tx, x + fs * .475 + w0, y + h / 2 + 1);
  }
  g.globalAlpha = 1;
}
cv.addEventListener('click', e => { for (const b of boxes) { let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const [xi, yi] = b.p[i], [xj, yj] = b.p[j]; if (yi > e.clientY !== yj > e.clientY && e.clientX < (xj - xi) * (e.clientY - yi) / (yj - yi) + xi) c = !c; } if (c) return on.tap(b.pid); } });
