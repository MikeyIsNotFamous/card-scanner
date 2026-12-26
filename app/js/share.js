/* A shared binder travels inside the link itself, after the #, which browsers never send to a server. */
const V = 1, MAX = 20000, by = ['PSA', 'CGC', 'BGS', 'TAG', 'Other', 'SGC', 'ACE'];
const pump = async (bytes, S, cap = Infinity) => {
  const rd = new Blob([bytes]).stream().pipeThrough(S).getReader(), out = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; if ((n += value.length) > cap) { rd.cancel(); throw Error('too big'); } out.push(value); }
  return new Uint8Array(await new Blob(out).arrayBuffer());
};
export async function pack({ id, name, from, cards }) {
  let last = 0; const same = new Map(); for (const x of cards) { const k = JSON.stringify([x.pid, x.fin, x.cond, x.grade && [x.grade.by, x.grade.n], x.custom ?? null]), h = same.get(k); if (h && h.qty + x.qty < 1000) h.qty += x.qty; else same.set(k, { ...x }); }
  const c = [...same.values()].sort((a, b) => a.pid - b.pid).map(c => { const r = [c.pid - last, c.fin, c.qty, c.cond, c.grade ? [by.indexOf(c.grade.by), c.grade.n] : 0, c.custom ?? null]; last = c.pid; while (r.length > 1 && (r.at(-1) === 0 || r.at(-1) === null) && r.length !== 3) r.pop(); return r.length === 3 && r[2] === 1 ? (r[1] ? r.slice(0, 2) : r[0]) : r; });
  const z = await pump(new TextEncoder().encode(JSON.stringify([V, id, name, from, new Date().toISOString().slice(0, 10), c])), new CompressionStream('deflate-raw'));
  let s = ''; for (const b of z) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/* Anything can be in a link, so every field is checked and rebuilt. */
export async function unpack(text) {
  const m = String(text).match(/#b=([\w-]+)/) || String(text).trim().match(/^([\w-]{20,})$/); if (!m) throw Error('not a share link');
  const j = JSON.parse(new TextDecoder().decode(await pump(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), 4e6)));
  if (!Array.isArray(j) || j[0] !== V || !/^[a-z0-9]{4,40}$/.test(j[1]) || !Array.isArray(j[5]) || j[5].length > MAX) throw Error('not a share link');
  const int = (v, lo, hi, d) => Number.isInteger(v) && v >= lo && v <= hi ? v : d, str = (v, d) => typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : d; let last = 0;
  const cards = j[5].map((r, i) => { r = [].concat(r); last += int(r[0], 0, 1e9, 0); const g = Array.isArray(r[4]) && by[r[4][0]] && r[4][1] >= 1 && r[4][1] <= 10 ? { by: by[r[4][0]], n: +r[4][1] } : null; return { id: 's' + i, pid: last, fin: int(r[1], 0, 6, 0), qty: int(r[2], 1, 999, 1), cond: int(r[3], 0, 4, 0), grade: g, custom: typeof r[5] === 'number' && r[5] >= 0 && r[5] < 1e9 ? r[5] : null, added: 0, ro: true }; }).filter(c => c.pid > 0);
  return { id: 'f' + j[1], src: j[1], name: str(j[2], 'Shared binder'), from: str(j[3], 'A friend'), date: /^\d{4}-\d\d-\d\d$/.test(j[4]) ? j[4] : new Date().toISOString().slice(0, 10), shared: true, cards };
}
