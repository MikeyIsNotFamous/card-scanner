/* Stores live shares. Binders arrive encrypted and the key stays in the links, so this service cannot read them.
   Owner secrets and link tokens are stored only as hashes. */
import { sold } from './sold.js'; import { cert } from './psa.js';
const ORIGINS = ['https://mikeyisnotfamous.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'], MAXDATA = 600_000, MAXPEOPLE = 50, MAXSHARES = 5000;
const ID = /^[\w-]{22}$/, HASH = /^[0-9a-f]{64}$/, DATA = /^[\w-]{30,}$/;
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname.split('/').slice(1), key = (req.headers.get('authorization') || '').replace(/^Bearer /, ''), db = env.DB;
  if (p[0] === 'p' && p.length === 2 && req.method === 'GET') return ORIGINS.includes(req.headers.get('origin')) ? sold(p[1], url.searchParams.get('v'), env) : [403];
  if (p[0] === 'c' && p.length === 2 && req.method === 'GET') return ORIGINS.includes(req.headers.get('origin')) ? cert(p[1], env) : [403];
  if (!ID.test(key)) return [401];
  const me = await sha(key), now = Date.now();
  if (p[0] === 'v' && p.length === 1 && req.method === 'GET') {              // someone opening their link
    const r = await db.prepare('SELECT s.rev, s.updated, p.seen FROM people p JOIN shares s ON s.id = p.share WHERE p.hash = ?').bind(me).first(); if (!r) return [410];
    const today = new Date(now).toISOString().slice(0, 10); if (r.seen !== today) await db.prepare('UPDATE people SET seen = ? WHERE hash = ?').bind(today, me).run();
    if (+url.searchParams.get('rev') === r.rev) return [200, { rev: r.rev, updated: r.updated }];
    const d = await db.prepare('SELECT s.rev, s.updated, s.data FROM people p JOIN shares s ON s.id = p.share WHERE p.hash = ?').bind(me).first(); return d ? [200, d] : [410];
  }
  if (p[0] !== 's' || !ID.test(p[1] || '')) return [404];
  const id = p[1];
  if (p.length === 2 && (req.method === 'POST' || req.method === 'PUT')) {
    if (+req.headers.get('content-length') > MAXDATA) return [413]; const data = await req.text(); if (data.length > MAXDATA) return [413]; if (!DATA.test(data)) return [400];
    if (req.method === 'PUT') { const r = await db.prepare('UPDATE shares SET data = ?, updated = ?, rev = rev + 1 WHERE id = ? AND owner = ? RETURNING rev').bind(data, now, id, me).first(); return r ? [200, r] : [410]; }
    const r = await db.prepare('INSERT INTO shares (id, owner, rev, data, updated) SELECT ?, ?, 1, ?, ? WHERE (SELECT COUNT(*) FROM shares) < ? ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated = excluded.updated, rev = rev + 1 WHERE owner = excluded.owner RETURNING rev').bind(id, me, data, now, MAXSHARES).first();
    return r ? [200, r] : [403];
  }
  if (!await db.prepare('SELECT 1 FROM shares WHERE id = ? AND owner = ?').bind(id, me).first()) return [410];
  if (p.length === 2 && req.method === 'GET') return [200, { people: (await db.prepare('SELECT hash, seen FROM people WHERE share = ?').bind(id).all()).results }];
  if (p.length === 2 && req.method === 'DELETE') { await db.batch([db.prepare('DELETE FROM people WHERE share = ?').bind(id), db.prepare('DELETE FROM shares WHERE id = ?').bind(id)]); return [200, {}]; }
  if (p.length === 3 && HASH.test(p[2])) {
    if (req.method === 'DELETE') { await db.prepare('DELETE FROM people WHERE hash = ? AND share = ?').bind(p[2], id).run(); return [200, {}]; }
    if (req.method === 'PUT') { const r = await db.prepare('INSERT INTO people (hash, share, made) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM people WHERE share = ?) < ? ON CONFLICT (hash) DO UPDATE SET made = made WHERE share = excluded.share RETURNING hash').bind(p[2], id, now, id, MAXPEOPLE).first(); return r ? [200, {}] : [403]; }
  }
  return [404];
}
export default {
  async fetch(req, env) {
    const o = req.headers.get('origin'), h = { 'cache-control': 'no-store', 'content-type': 'application/json', 'x-content-type-options': 'nosniff', vary: 'origin' };
    if (ORIGINS.includes(o)) Object.assign(h, { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    let s, b;
    try { if (env.LIMIT && !(await env.LIMIT.limit({ key: req.headers.get('cf-connecting-ip') || 'local' })).success) s = 429; else [s, b] = await route(req, env); } catch (e) { console.error(e.message); s = 500; }
    return new Response(JSON.stringify(b || {}), { status: s, headers: h });
  },
};
