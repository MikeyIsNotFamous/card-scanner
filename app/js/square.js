/* Cutting a card out of a photo, squared up, and finding its exact edges. Loaded by the scanner's worker. */
self.Square = (() => {
  /* img: { data, width, height }, q: 4 corners. box is in card units, 0..1 across and down */
  function cut({ data: p, width: W, height: H }, q, OW, OH, [u0, u1, v0, v1] = [0, 1, 0, 1]) {
    const [x0, y0, x1, y1, x2, y2, x3, y3] = q, a1 = x1 - x2, a2 = x3 - x2, a3 = x0 - x1 + x2 - x3, b1 = y1 - y2, b2 = y3 - y2, b3 = y0 - y1 + y2 - y3, D = a1 * b2 - a2 * b1,
      g = (a3 * b2 - a2 * b3) / D, h = (a1 * b3 - a3 * b1) / D, A = x1 - x0 + g * x1, B = x3 - x0 + h * x3, C = y1 - y0 + g * y1, E = y3 - y0 + h * y3, o = new Uint8ClampedArray(OW * OH * 4);
    for (let j = 0, t = 0; j < OH; j++) for (let i = 0; i < OW; i++, t += 4) {
      const u = u0 + (i + .5) / OW * (u1 - u0), v = v0 + (j + .5) / OH * (v1 - v0), z = g * u + h * v + 1; let X = (A * u + B * v + x0) / z - .5, Y = (C * u + E * v + y0) / z - .5;
      X = X > 0 ? X > W - 1.001 ? W - 1.001 : X : 0; Y = Y > 0 ? Y > H - 1.001 ? H - 1.001 : Y : 0;
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, m = (yi * W + xi) * 4, n = m + W * 4;
      for (let c = 0; c < 3; c++) o[t + c] = (p[m + c] * (1 - fx) + p[m + 4 + c] * fx) * (1 - fy) + (p[n + c] * (1 - fx) + p[n + 4 + c] * fx) * fy;
      o[t + 3] = 255;
    }
    return o;
  }
  /* Steps in colour going inwards from one side. Gives, per slice along the side, the step size at each depth. */
  function steps(px, W, H, side, depth, from = .12, to = .88, N = 24) {
    const across = side & 1 ? H : W, S = [];
    for (let k = 0; k < N; k++) {
      const a = Math.round(across * (from + (to - from) * k / N)), b = Math.max(a + 1, Math.round(across * (from + (to - from) * (k + 1) / N))), m = new Float32Array(depth * 3);
      for (let d = 0; d < depth; d++) for (let i = a; i < b; i++) { const x = side === 0 ? i : side === 1 ? W - 1 - d : side === 2 ? W - 1 - i : d, y = side === 0 ? d : side === 1 ? i : side === 2 ? H - 1 - d : H - 1 - i, t = (y * W + x) * 4; for (let c = 0; c < 3; c++) m[d * 3 + c] += px[t + c]; }
      const g = new Float32Array(depth); for (let d = 1; d < depth - 1; d++) { let s = 0; for (let c = 0; c < 3; c++) s += Math.abs(m[(d + 1) * 3 + c] - m[(d - 1) * 3 + c]); g[d] = Math.min(90, s / (b - a)); } S.push(g);
    }
    return S;
  }
  /* The straight lines that best follow those steps: [strength, depth at start, depth at end] */
  function lines(S, depth, tilt, keep = 4) {
    const N = S.length, all = [];
    for (let a = 1; a < depth - 1; a++) for (let t = -tilt; t <= tilt; t++) { const b = a + t; if (b < 1 || b >= depth - 1) continue; let s = 0, n = 0; for (let k = 0; k < N; k++) { const d = Math.round(a + t * (k + .5) / N), v = Math.max(S[k][d], .7 * S[k][d - 1], .7 * (S[k][d + 1] || 0)); s += Math.sqrt(v); if (v > 9) n++; } all.push([s / N * (n / N) ** 2, a, b]); }
    all.sort((x, y) => y[0] - x[0]); const out = []; for (const l of all) { if (out.every(o => Math.abs(o[1] + o[2] - l[1] - l[2]) > 5)) out.push(l); if (out.length === keep) break; } return out;
  }
  const RATIO = 88 / 63;
  /* Nudges rough corners onto the card's real edges. Returns null when the edges are not clear. */
  function refine(img, q, pad = .1) {
    const W = 448, H = Math.round(W * RATIO), box = [-pad, 1 + pad, -pad * .75, 1 + pad * .75], px = cut(img, q, W, H, box), kx = (1 + 2 * pad) / W, ky = (1 + 1.5 * pad) / H, dx = Math.round(2 * pad / kx), dy = Math.round(1.5 * pad / ky);
    const L = [0, 1, 2, 3].map(s => lines(steps(px, W, H, s, s & 1 ? dx : dy), s & 1 ? dx : dy, 14)); if (L.some(l => !l.length || l[0][0] < 1.6)) return null;
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), w0 = (Math.hypot(q[2] - q[0], q[3] - q[1]) + Math.hypot(q[4] - q[6], q[5] - q[7])) / 2, h0 = (Math.hypot(q[6] - q[0], q[7] - q[1]) + Math.hypot(q[4] - q[2], q[5] - q[3])) / 2;
    let best = null; const mid = l => (l[1] + l[2]) / 2;
    for (const t of L[0]) for (const r of L[1]) for (const b of L[2]) for (const l of L[3]) {
      const w = (1 + 2 * pad - (mid(r) + mid(l)) * kx) * w0, h = (1 + 1.5 * pad - (mid(t) + mid(b)) * ky) * h0, off = Math.abs(Math.log(h / w / RATIO)), out = (mid(t) + mid(b)) / dy + (mid(l) + mid(r)) / dx;
      const s = [t, r, b, l].reduce((a, v, i) => a + v[0] / L[i][0][0], 0) - Math.max(0, off - .012) * 22 - out * .35; if (!best || s > best.s) best = { s, t, r, b, l, off };
    }
    // each line as end points in card units, then corners where they cross
    const { t, r, b, l } = best, F = v => .12 + .76 * v, T = u => [box[0] + u * (1 + 2 * pad), 0], X = f => box[0] + f * (1 + 2 * pad), Y = f => box[2] + f * (1 + 1.5 * pad);
    const ln = { t: [[X(F(0)), box[2] + t[1] * ky], [X(F(1)), box[2] + t[2] * ky]], r: [[box[1] - r[1] * kx, Y(F(0))], [box[1] - r[2] * kx, Y(F(1))]], b: [[X(1 - F(0)), box[3] - b[1] * ky], [X(1 - F(1)), box[3] - b[2] * ky]], l: [[box[0] + l[1] * kx, Y(1 - F(0))], [box[0] + l[2] * kx, Y(1 - F(1))]] };
    const x = ([a, b], [c, d]) => { const D = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]), m = a[0] * b[1] - a[1] * b[0], n = c[0] * d[1] - c[1] * d[0]; return [(m * (c[0] - d[0]) - (a[0] - b[0]) * n) / D, (m * (c[1] - d[1]) - (a[1] - b[1]) * n) / D]; };
    const [x0, y0, x1, y1, x2, y2, x3, y3] = q, a1 = x1 - x2, a2 = x3 - x2, a3 = x0 - x1 + x2 - x3, b1 = y1 - y2, b2 = y3 - y2, b3 = y0 - y1 + y2 - y3, D = a1 * b2 - a2 * b1, g = (a3 * b2 - a2 * b3) / D, h = (a1 * b3 - a3 * b1) / D;
    const out = [x(ln.l, ln.t), x(ln.t, ln.r), x(ln.r, ln.b), x(ln.b, ln.l)].flatMap(([u, v]) => { const z = g * u + h * v + 1; return [((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / z, ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / z]; });
    return best.off < .06 && out.every(Number.isFinite) ? out : null;
  }
  /* How the picture sits inside the border, as [left share, top share] in %, or null when there is no plain border */
  function centring(img, q) {
    const W = 630, H = 880, px = cut(img, q, W, H), D = 72, m = [0, 1, 2, 3].map(s => { const S = steps(px, W, H, s, D, .2, .8), l = lines(S.map(g => { const o = g.slice(); o.fill(0, 0, 9); return o; }), D, 5, 1)[0]; return l && l[0] > 3.2 ? (l[1] + l[2]) / 2 + 1 : 0; });
    if (m.some(v => v < 10) || m[1] + m[3] < 26 || m[0] + m[2] < 26) return null; return [m[3] / (m[1] + m[3]) * 100, m[0] / (m[0] + m[2]) * 100];
  }
  return { cut, refine, centring };
})();
