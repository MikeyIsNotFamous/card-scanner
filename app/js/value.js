/* What one copy is worth, given its finish, condition and grade. Anything that sets c.cond or c.grade gets the right price. */
import * as cat from './catalog.js'; import { API } from './live.js';
const EST = [1, .8, .55, .35, .15], WEEK = 7 * 864e5;         // usual share of the near mint price, used when a card has too few sales
let kept = {}; try { kept = JSON.parse(localStorage.sold || '{}'); } catch {}
const failed = new Map(), busy = new Map();
const kind = c => { const n = cat.finishName(c.fin) || ''; return cat.finishes(c.pid).length < 2 ? '' : /reverse/i.test(n) ? 'reverse' : /1st/i.test(n) ? 'first' : ''; };
const key = c => c.pid + (kind(c) ? ':' + kind(c) : ''), named = c => c.grade && c.grade.by !== 'Other';
const wants = c => c.custom == null && (named(c) || (!c.grade && c.cond > 0 && (cat.price(c.pid, c.fin) || 0) >= 5));
/* { v: value, how: market | sold | last | between | near | none | wait | cond | est | own | nil } */
export function appraise(c) {
  if (c.custom != null) return { v: c.custom, how: 'own' };
  const u = cat.price(c.pid, c.fin), d = kept[key(c)];
  if (c.grade) {
    const { by, n } = c.grade, w = by + ' ', hit = d?.g[w + n], at = x => d.g[w + x][0];
    if (d && named(c)) {
      const all = Object.keys(d.g).filter(k => k.startsWith(w)).map(k => +k.slice(w.length)).filter(x => x !== n).sort((x, y) => x - y), firm = all.filter(x => !d.g[w + x][3]);
      const around = l => [l.filter(x => x < n).at(-1), l.find(x => x > n)], [fl, fh] = around(firm), mid = (lo, hi) => ({ v: Math.sqrt(at(lo) * at(hi)), how: 'between', lo, hi, src: 1 });
      // One odd sale should not set the price when well sold grades on both sides disagree with it
      if (hit?.[3] && fl && fh) { const a = Math.min(at(fl), at(fh)), b = Math.max(at(fl), at(fh)); if (hit[0] < a * .7 || hit[0] > b * 1.3) return mid(fl, fh); }
      if (hit) return { v: hit[0], how: hit[3] ? 'last' : 'sold', n: hit[1], days: hit[2], src: 1 };
      if (fl && fh) return mid(fl, fh); const [lo, hi] = around(all); if (lo && hi) return mid(lo, hi);
      if (hi && at(hi) < (u ?? Infinity)) return { v: at(hi), how: 'near', at: hi, src: 1 }; if (lo && at(lo) > (u ?? 0)) return { v: at(lo), how: 'near', at: lo, src: 1 };
    }
    return { v: u, how: d || !named(c) ? 'none' : failed.has(key(c)) || !API ? 'off' : 'wait' };
  }
  if (!c.cond) return { v: u, how: u == null ? 'nil' : 'market' }; if (u == null) return { v: null, how: 'nil' };
  let r = 1, real = 0; for (let i = 1; i <= c.cond; i++) { const x = d?.c[0] && d.c[i] ? d.c[i] / d.c[0] : 0; real = !!x; r = Math.min(r, x || EST[i]); }
  return { v: u * r, how: real ? 'cond' : 'est', pct: Math.round(r * 100), src: real ? 1 : 0 };
}
export const page = c => kept[key(c)]?.url || 'https://www.pokeinvest.io/';
/* Loads what these cards need. Resolves true when a price may have changed. */
export async function ensure(cards) {
  if (!API) return false; const todo = [...new Set(cards.filter(wants).map(key))].filter(k => !(Date.now() - kept[k]?.got < WEEK) && !(Date.now() - failed.get(k) < 60000)); let news = false;
  const one = k => { if (!busy.has(k)) busy.set(k, (async () => { const [id, v] = k.split(':'); try { const r = await fetch(`${API}/p/${id}${v ? '?v=' + v : ''}`, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw Error('sold prices ' + r.status); const j = await r.json(); kept[k] = { g: j.g, c: j.c, url: j.url, got: Date.now() }; failed.delete(k); } catch (e) { failed.set(k, Date.now()); console.warn(e.message); } busy.delete(k); })()); return busy.get(k); };
  await Promise.all([0, 1, 2].map(async () => { while (todo.length) { await one(todo.shift()); news = true; } }));
  if (news) try { localStorage.sold = JSON.stringify(kept); } catch { kept = Object.fromEntries(Object.entries(kept).sort((a, b) => b[1].got - a[1].got).slice(0, 300)); try { localStorage.sold = JSON.stringify(kept); } catch {} }
  return news;
}
