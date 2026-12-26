/* Shares that keep updating. The binder is encrypted here; the key travels only in the link after the #. */
export const API = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname) ? 'http://127.0.0.1:8787' : 'https://card-scanner-share.mikeyfeigi.workers.dev';   // address of the deployed server/
export const on = !!API;
const b64 = u => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }, raw = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const rnd = () => b64(crypto.getRandomValues(new Uint8Array(16)));
export const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const aes = (k, use) => crypto.subtle.importKey('raw', raw(k), 'AES-GCM', false, [use]);
const seal = async (k, text) => { const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(k, 'encrypt'), new TextEncoder().encode(text))), o = new Uint8Array(12 + c.length); o.set(iv); o.set(c, 12); return b64(o); };
const unseal = async (k, s) => { const u = raw(s); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, await aes(k, 'decrypt'), u.subarray(12))); };
async function call(method, path, auth, body) {
  const r = await fetch(API + path, { method, body, cache: 'no-store', headers: { authorization: 'Bearer ' + auth }, signal: AbortSignal.timeout(15000) });
  if (r.status === 410) return null; if (!r.ok) throw Error('share service ' + r.status); return r.json();
}
export const make = scope => ({ id: 'l' + rnd(), live: true, scope, sid: rnd(), secret: rnd(), key: rnd(), values: true, people: [], sent: '' });
export const start = async (s, text) => call('POST', '/s/' + s.sid, s.secret, await seal(s.key, text));
export const update = async (s, text) => call('PUT', '/s/' + s.sid, s.secret, await seal(s.key, text));
export const stop = s => call('DELETE', '/s/' + s.sid, s.secret);
export const seen = s => call('GET', '/s/' + s.sid, s.secret);
export const invite = async (s, name) => { const token = rnd(), hash = await sha(token); if (!await call('PUT', `/s/${s.sid}/${hash}`, s.secret)) return null; return { token, hash, name }; };
export const remove = (s, p) => call('DELETE', `/s/${s.sid}/${p.hash}`, s.secret);
export const link = (s, p) => new URL('.', location.href).href + `#l=${p.token}.${s.key}`;
export const parse = t => { const m = String(t).match(/#l=([\w-]{22})\.([\w-]{22})(?![\w-])/); return m && { token: m[1], key: m[2] }; };
/* null: access ended. No text: nothing new. */
export async function read(sub, rev = 0) { const r = await call('GET', '/v?rev=' + rev, sub.token); return r && { rev: r.rev, updated: r.updated, text: r.data && await unseal(sub.key, r.data) }; }
