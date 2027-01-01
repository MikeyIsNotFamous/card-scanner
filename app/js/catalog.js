let C, P; const byId = new Map(), hist = new Map();
export let asof = '';
// Usual finish first: a camera cannot see reverse holo reliably, so the user can switch it.
const ORDER = [0, 1, 5, 6, 2, 3, 4];
export async function load() {
  const j = async u => { const r = await fetch(u); if (!r.ok) throw Error(`${u}: ${r.status}`); return r.json(); };
  [C, P] = await Promise.all([j('data/catalog.json'), j('data/prices.json')]); asof = P.asof; C.id.forEach((v, i) => byId.set(v, i));
}
export const idOf = row => C.id[row], count = () => C.id.length;
export function card(id) {
  const i = byId.get(id); if (i === undefined) return { id, name: 'Unknown card', set: '', no: '', lang: '', rarity: '', date: '' };
  const s = C.sets[C.s[i]]; return { id, name: C.n[i], no: C.no[i], set: s[0].replace(/^[A-Za-z0-9+.-]{1,8}: /, ''), lang: s[1], date: s[2], rarity: C.rarities[C.r[i]], img: C.im[i] };
}
/* Cards whose picture is printed sideways */
export const wide = id => /\bBREAK\b|\bLEGEND\b|Legend \(/.test(C.n[byId.get(id)] || '');
export const finishName = f => C.finishes[f];
export const finishes = id => ORDER.filter(f => P.p[id]?.[f]);
export const defaultFinish = (id, first) => finishes(id).find(f => first && (f === 3 || f === 4)) ?? finishes(id)[0] ?? 0;   // first: the camera saw a 1st Edition mark
export const quote = (id, f) => { const q = P.p[id]?.[f]; return q ? { market: q[0], low: q[1], mid: q[2] } : null; };
export const price = (id, f = defaultFinish(id)) => { const q = quote(id, f); return q ? q.market ?? q.mid ?? q.low : null; };
export const thumb = (id, big) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_${big ? 'in_1000x1000' : '200w'}.jpg`;
export async function history(id, f) {
  const k = id % 128; if (!hist.has(k)) hist.set(k, fetch(`data/history/${k}.json`).then(r => r.ok ? r.json() : Promise.reject(Error('no history'))).catch(e => { hist.delete(k); throw e; }));
  const h = await hist.get(k), v = (h.h[id]?.[f] || []).map(([d, m]) => [h.days[d], m]), now = quote(id, f)?.market;
  if (now && (!v.length || v.at(-1)[0] < asof)) v.push([asof, now]); return v;
}
export function find(text, max = 60) {
  const w = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean), out = []; if (!w.length) return out;
  for (let i = 0; i < C.id.length; i++) {
    const s = C.sets[C.s[i]], t = `${C.n[i]} ${C.no[i]} ${s[0]} ${s[1]}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (w.every(x => t.includes(x))) out.push([t.startsWith(w[0]) ? 0 : 1, C.id[i]]); if (out.length > 1500) break;
  }
  return out.sort((a, b) => a[0] - b[0] || (price(b[1]) ?? 0) - (price(a[1]) ?? 0)).slice(0, max).map(x => x[1]);
}
