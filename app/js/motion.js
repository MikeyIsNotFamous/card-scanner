/* Follows how the page moves from one video frame to the next (shift, turn, zoom), so tags stay on the
   cards while the slower recognition runs. Lucas-Kanade on a tiny grey copy of the picture. */
const S = 112; let c, x, w = 0, h = 0, prev = null, like = 1, A = [1, 0, 0, 0];       // A: [a, b, tx, ty] maps first frame -> now, in video pixels
export const reset = () => { prev = null; A = [1, 0, 0, 0]; };
export const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[1] * q[0] + p[0] * q[1], p[0] * q[2] - p[1] * q[3] + p[2], p[1] * q[2] + p[0] * q[3] + p[3]];
export const inv = p => { const d = p[0] * p[0] + p[1] * p[1], a = p[0] / d, b = -p[1] / d; return [a, b, -(a * p[2] - b * p[3]), -(b * p[2] + a * p[3])]; };
export const now = () => A;
function half(p) { const W = p.w >> 1, H = p.h >> 1, o = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = 2 * j * p.w + 2 * i; o[j * W + i] = (p.d[k] + p.d[k + 1] + p.d[k + p.w] + p.d[k + p.w + 1]) / 4; } return { d: o, w: W, h: H }; }
export function step(video, box) {                    // box: area the cards cover, in video pixels
  const vw = video.videoWidth, vh = video.videoHeight, k = S / Math.min(vw, vh), W = Math.round(vw * k) & ~3, H = Math.round(vh * k) & ~3;
  if (!c || w !== W || h !== H) { c = document.createElement('canvas'); c.width = w = W; c.height = h = H; x = c.getContext('2d', { willReadFrequently: true }); prev = null; }
  x.drawImage(video, 0, 0, W, H); const p = x.getImageData(0, 0, W, H).data, g = new Float32Array(W * H); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = p[j] * .3 + p[j + 1] * .59 + p[j + 2] * .11;
  const l0 = { d: g, w: W, h: H }, l1 = half(l0), cur = [l0, l1, half(l1)];
  if (prev && box) {
    // Cards near or past the edge leave nothing to compare, so look at the whole picture instead
    box = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(vw, box[2]), Math.min(vh, box[3])]; if (box[2] - box[0] < vw * .2 || box[3] - box[1] < vh * .15) box = [vw * .1, vh * .1, vw * .9, vh * .9];
    let T = [1, 0, 0, 0], good = true, res = 0, plain = false;                // prev -> now, in small-image pixels around the box centre
    const cx = (box[0] + box[2]) / 2 * k, cy = (box[1] + box[3]) / 2 * k;
    for (let L = 2; L >= 0 && good; L--) {
      const f = 1 << L, P = prev[L], C = cur[L], pw = P.w, X0 = Math.max(1, Math.floor(box[0] * k / f)), X1 = Math.min(pw - 2, Math.ceil(box[2] * k / f)), Y0 = Math.max(1, Math.floor(box[1] * k / f)), Y1 = Math.min(P.h - 2, Math.ceil(box[3] * k / f)), sp = L ? 1 : 2; if (X1 - X0 < 5 || Y1 - Y0 < 5) continue;
      for (let it = 0; it < 4; it++) {
        const M = new Float64Array(16), b = new Float64Array(4); let n = 0, sp0 = 0, sc0 = 0, spp = 0, scc = 0, spc = 0;
        for (let j = Y0; j <= Y1; j += sp) for (let i = X0; i <= X1; i += sp) {
          const u = i * f - cx, v = j * f - cy, qx = (T[0] * u - T[1] * v + T[2] + cx) / f, qy = (T[1] * u + T[0] * v + T[3] + cy) / f; if (qx < 0 || qy < 0 || qx >= pw - 1 || qy >= P.h - 1) continue;
          const xi = qx | 0, yi = qy | 0, fx = qx - xi, fy = qy - yi, m = yi * pw + xi, o = j * pw + i, val = (C.d[m] * (1 - fx) + C.d[m + 1] * fx) * (1 - fy) + (C.d[m + pw] * (1 - fx) + C.d[m + pw + 1] * fx) * fy, e = P.d[o] - val, gx = (P.d[o + 1] - P.d[o - 1]) / 2 / f, gy = (P.d[o + pw] - P.d[o - pw]) / 2 / f, wt = 1 / (1 + Math.abs(e) / 12);
          const J = [gx * u + gy * v, -gx * v + gy * u, gx, gy]; n++; { const a0 = P.d[o]; sp0 += a0; sc0 += val; spp += a0 * a0; scc += val * val; spc += a0 * val; } for (let r = 0; r < 4; r++) { b[r] += wt * J[r] * e; for (let s = r; s < 4; s++) M[r * 4 + s] += wt * J[r] * J[s]; }
        }
        if (n < 40) { good = false; break; } plain = spp - sp0 * sp0 / n < 16 * n && scc - sc0 * sc0 / n < 16 * n && Math.abs(sp0 - sc0) < 30 * n; res = (spc - sp0 * sc0 / n) / Math.sqrt((spp - sp0 * sp0 / n) * (scc - sc0 * sc0 / n) + 1); for (let r = 0; r < 4; r++) { M[r * 5] = M[r * 5] * 1.001 + (r < 2 ? 50 : .5); for (let s = 0; s < r; s++) M[r * 4 + s] = M[s * 4 + r]; }
        for (let r = 0; r < 4; r++) for (let s = r + 1; s < 4; s++) { const q = M[s * 4 + r] / M[r * 5]; for (let t = r; t < 4; t++) M[s * 4 + t] -= q * M[r * 4 + t]; b[s] -= q * b[r]; }
        const d = [0, 0, 0, 0]; for (let r = 3; r >= 0; r--) { let s = b[r]; for (let t = r + 1; t < 4; t++) s -= M[r * 4 + t] * d[t]; d[r] = s / M[r * 5]; } for (let r = 0; r < 4; r++) T[r] += d[r]; if (Math.abs(d[2]) + Math.abs(d[3]) < .02) break;
      }
    }
    like = plain ? 1 : good ? res : 0;   // a bare wall or table has no detail to match, but it has not changed either
    if (good && Math.hypot(T[0] - 1, T[1]) < .15 && Math.hypot(T[2], T[3]) < S * .3) { const X = cx / k, Y = cy / k, tx = T[2] / k, ty = T[3] / k; A = mul([T[0], T[1], X + tx - T[0] * X + T[1] * Y, Y + ty - T[1] * X - T[0] * Y], A); }
  }
  else like = 1;
  prev = cur; return like;                             // 1 = same scene as the last frame, near 0 = a different picture
}
