// Everything the user owns lives on the phone, in IndexedDB.
const open = new Promise((ok, no) => { const r = indexedDB.open('cards', 1); r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('binders', { keyPath: 'id' }); d.createObjectStore('cards', { keyPath: 'id' }); d.createObjectStore('scan', { keyPath: 'id' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (s, mode, fn) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(s, mode), r = fn(t.objectStore(s)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); }); };
export const all = s => tx(s, 'readonly', o => o.getAll());
export const hook = {}; const told = async (s, r) => { await r; if (s !== 'scan') hook.changed?.(); };
export const put = (s, v) => told(s, tx(s, 'readwrite', o => { for (const x of [].concat(v)) o.put(x); }));
export const del = (s, ids) => told(s, tx(s, 'readwrite', o => { for (const x of [].concat(ids)) o.delete(x); }));
export const clear = s => tx(s, 'readwrite', o => o.clear());
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
