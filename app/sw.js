// App and models work offline; prices always try the network first.
const V = 'app-v1', DATA = 'data-v1';
const CORE = ['./', 'index.html', 'style.css', 'js/app.js', 'js/scan.js', 'js/motion.js', 'js/catalog.js', 'js/store.js', 'js/share.js', 'js/live.js', 'js/value.js', 'js/worker.js', 'js/label.js', 'js/square.js', 'js/condition.js', 'js/trends.js', 'icons/180.png', 'icons/192.png', 'icons/blank.svg', 'manifest.webmanifest', 'vendor/ort.wasm.min.js', 'vendor/ort-wasm-simd-threaded.wasm', 'vendor/ort-wasm-simd-threaded.mjs', 'models/detect.onnx', 'models/embed.onnx', 'models/index.bin', 'models/index_rows.bin', 'models/config.json', 'models/special.bin', 'models/detail.onnx', 'models/twins.bin', 'models/first.onnx', 'models/condition.onnx', 'models/text_find.onnx', 'models/text_read.onnx', 'models/text_chars.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V && x !== DATA).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/data/')) e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(DATA).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request).then(r => r || Response.error())));
  else e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
