/* What today's cards were worth over the past year, from one small file of past prices. */
import * as cat from './catalog.js'; import { appraise } from './value.js';
let T; const load = () => T ??= fetch('data/trend.json').then(r => r.ok ? r.json() : Promise.reject(Error('no trend file'))).catch(e => { T = null; throw e; });
const back = (asof, d) => new Date(new Date(asof) - d * 864e5).toISOString().slice(0, 10);
/* -> { line: [[date, value]...], moves(days) } */
export async function trends(cards) {
  const t = await load(), n = t.ago.length, sum = new Float64Array(n + 1), rows = [];
  for (const c of cards) {
    const now = appraise(c).v; if (now == null) continue; const raw = cat.price(c.pid, c.fin), old = c.custom == null && raw ? t.t[c.pid]?.[c.fin] : null, k = raw ? now / raw : 1, v = Array(n + 1).fill(now);   // a graded or worn copy is assumed to have moved in step with the card
    if (old) for (let i = n - 1; i >= 0; i--) v[i] = old[i] ? old[i] * k : v[i + 1]; v.forEach((x, i) => sum[i] += x * c.qty); rows.push({ c, now, v, had: old });
  }
  return { line: [...t.ago.map((d, i) => [back(t.asof, d), sum[i]]), [cat.asof, sum[n]]], moves(days) {
    const i = t.ago.indexOf(days), m = new Map(); for (const r of rows) if (r.had?.[i]) { const d = r.now - r.v[i], k = `${r.c.pid}:${r.c.fin}:${r.c.grade ? r.c.grade.by + r.c.grade.n : r.c.cond}`; if (Math.abs(d) >= .5) m.has(k) || m.set(k, { c: r.c, now: r.now, d, pct: d / r.v[i] * 100 }); }
    const l = [...m.values()]; return { up: l.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 5), down: l.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 5) }; } };
}
