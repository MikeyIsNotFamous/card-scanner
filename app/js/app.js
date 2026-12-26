import * as cat from './catalog.js'; import * as db from './store.js'; import * as scan from './scan.js'; import * as share from './share.js'; import * as live from './live.js'; import * as val from './value.js';
const { money } = scan, $ = (s, r = document) => r.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const CONDS = ['Near mint', 'Lightly played', 'Moderately played', 'Heavily played', 'Damaged'], GRADERS = ['PSA', 'CGC', 'BGS', 'SGC', 'TAG', 'ACE', 'Other'];
/* iOS tells Home Screen apps the screen ends early, which showed as a black strip at the bottom. Measure it and reach over it. */
const fit = () => { const ios = navigator.standalone === true, tall = innerHeight > innerWidth, g = ios && tall && !document.activeElement?.matches('input') ? screen.height - innerHeight : 0; document.documentElement.style.setProperty('--gap', (g > 0 && g < 110 ? g : 0) + 'px'); };
fit(); addEventListener('resize', fit); addEventListener('pageshow', fit); new MutationObserver(() => document.documentElement.classList.toggle('lib', !$('#lib').hidden)).observe($('#lib'), { attributes: true, attributeFilter: ['hidden'] });
let shares = [], friends = [], open = null, binders = [], cards = [], batch = [], cur = null, q = '', sort = 'new', hot = +(localStorage.hot || 50), wake;
const worth = c => val.appraise(c).v, sum = l => l.reduce((a, c) => a + (worth(c) || 0) * c.qty, 0), pieces = l => l.reduce((a, c) => a + c.qty, 0);
const img = (pid, big, cls = 'im') => `<img class="${cls}" loading="lazy" alt="" src="${cat.thumb(pid, big)}" onerror="this.onerror=null;this.src='icons/blank.svg'">`;
const toast = t => { const e = $('#toast'); e.textContent = t; e.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(() => e.className = '', 2600); };
const fail = e => { console.error(e); toast('That could not be saved. Your phone may be low on storage.'); };
const sub = c => [c.set, c.no, c.lang === 'JP' ? 'Japanese' : ''].filter(Boolean).join(' · ');
const nPlural = (n, w = 'card') => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

/* ---------- bottom sheets ---------- */
function sheet(html, { full, close } = {}) {
  const w = document.createElement('div'); w.className = 'wrap'; w.innerHTML = `<div class="sheet ${full ? 'full' : ''}" role="dialog" aria-modal="true">${html}</div>`; $('#sheets').append(w);
  let gone; const done = () => { if (gone) return; gone = 1; w.classList.add('out'); setTimeout(() => w.remove(), 210); close?.(); }; w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) done(); }); return { el: w.firstChild, done };
}
const X = `<button class="ic" data-x aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
function ask(title, value, ok, label = 'Save') { const s = sheet(`<div class="hd"><h2>${esc(title)}</h2>${X}</div><form class="ft"><input class="in" value="${esc(value)}" maxlength="40" autocomplete="off" aria-label="${esc(title)}"><button class="btn">${label}</button></form>`), i = $('input', s.el); i.focus(); i.select(); $('form', s.el).onsubmit = e => { e.preventDefault(); const v = i.value.trim(); if (v) { s.done(); ok(v); } }; }
function sure(title, text, label, ok) { const s = sheet(`<div class="hd"><h2>${esc(title)}</h2></div><div class="bd"><p>${esc(text)}</p></div><div class="ft"><button class="btn bad" data-ok>${esc(label)}</button><button class="btn soft" data-x>Keep</button></div>`); $('[data-ok]', s.el).onclick = () => { s.done(); ok(); }; }

/* ---------- scanning ---------- */
function photo(px) { const c = document.createElement('canvas'); c.width = 160; c.height = 224; c.getContext('2d').putImageData(new ImageData(px, 160, 224), 0, 0); return c.toDataURL('image/jpeg', .72); }
const unclear = c => { if (c.ok) return false; const [a, ...r] = c.alts || [], p = cat.price(c.pid) || 0; return !!a && r.some(([id, s]) => a[1] - s < .05 && Math.abs((cat.price(id) || 0) - p) > Math.max(1, p * .25)); };
const close = (alts, id) => (alts || []).some(([p, s]) => p === id && alts[0][1] - s < .07);
function found(f, visible) {
  if (batch.some(c => c.pid === f.row || c.was === f.row || c.same?.includes(f.row))) return;     // seen earlier in this scan
  // The same card can come back as a sister printing after moving away. Two at once are really two cards.
  const twin = batch.find(c => (close(c.alts, f.row) || close(f.alts, c.pid)) && !visible.has(c.pid));
  if (twin) {
    twin.same = [...(twin.same || []), f.row, twin.pid];
    if (!twin.ok && !twin.touched && f.score > twin.alts[0][1]) Object.assign(twin, { pid: f.row, fin: cat.defaultFinish(f.row), alts: f.alts, photo: photo(f.px) });
    db.put('scan', twin).catch(fail); return hud();
  }
  const c = { id: db.uid(), pid: f.row, fin: cat.defaultFinish(f.row), qty: 1, cond: 0, custom: null, grade: null, alts: f.alts, photo: photo(f.px), added: Date.now() }; batch.push(c); db.put('scan', c).catch(fail); hud();
}
function counted(n) { for (const c of batch) { const k = n[c.was ?? c.pid]; if (k > c.qty && !c.touched) { c.pend = (c.pend || 0) + 1; if (c.pend > 5) { c.qty = k; c.pend = 0; db.put('scan', c).catch(fail); hud(); } } else c.pend = 0; } }
function hud() {
  const n = pieces(batch), t = sum(batch); $('#count').hidden = $('#total').hidden = $('#review').hidden = !n; $('#count').textContent = `${nPlural(n)} priced`; $('#total b').textContent = money(t); $('#review').textContent = `Review ${nPlural(n)}`;
}
const state = (t, live) => { $('#state span').textContent = t; $('#state').classList.toggle('live', !!live); };
async function begin(file) {
  const b = $('#start'); b.disabled = true; b.textContent = 'Opening camera…';
  try { await scan.start(file); $('#gate').hidden = true; state('Scanning', 1); try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
  catch (e) { console.error(e); $('#gatemsg').textContent = e.name === 'NotAllowedError' ? 'Camera access is off. In iPhone Settings, open Apps, then Safari, then Camera, and choose Allow. Then come back and try again.' : e.message === 'nocam' ? 'This page needs a secure (https) address to use the camera.' : 'The camera could not start. Close other apps that use it, then try again.'; $('#gate').hidden = false; state('Camera off'); }
  b.disabled = false; b.textContent = 'Start scanning';
}
const pause = () => { if (scan.active()) scan.stop(); wake?.release?.(); wake = null; };
$('#start').onclick = () => begin(); $('#torch').onclick = async e => { const b = e.currentTarget, v = !b.classList.contains('on'); try { await scan.torch(v); b.classList.toggle('on', v); } catch { toast('The flashlight is not available'); } };
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (scan.active() && !devfile) { pause(); $('#gate').hidden = false; state('Paused'); } } else if (!$('#gate').hidden && $('#lib').hidden && localStorage.cam && !$('.wrap')) begin(); });

/* ---------- review a scan ---------- */
$('#review').onclick = review;
function review() {
  const resume = scan.active() && !devfile; if (resume) pause();
  let binder = localStorage.binder && binders.some(b => b.id === localStorage.binder) ? localStorage.binder : binders[0]?.id || '';
  const s = sheet('', { full: 1, close: () => { hud(); if (resume && $('#lib').hidden) begin(); } });
  const draw = () => {
    if (!batch.length) return s.done(); const list = [...batch].sort((a, b) => unclear(b) - unclear(a) || (worth(b) || 0) * b.qty - (worth(a) || 0) * a.qty), nq = batch.filter(unclear).length, y = $('.bd', s.el)?.scrollTop || 0;
    s.el.innerHTML = `<div class="hd"><h2>Review scan</h2>${X}</div><div class="bd"><div class="sumrow"><span>${nPlural(pieces(batch))}${nq ? `, ${nq} to check` : ''}</span><b>${money(sum(batch))}</b></div>${list.map(c => { const k = cat.card(c.pid); return `<button class="it" data-id="${c.id}"><img src="${c.photo}" alt="Your card">${img(c.pid, 0, '')}<span class="g1"><b>${esc(k.name)}</b><span>${esc(sub(k))}</span>${unclear(c) ? '<span class="chk">Check version</span>' : ''}</span><span class="amt">${money(worth(c))}${c.qty > 1 ? ` ×${c.qty}` : ''}</span></button>`; }).join('')}<button class="btn bad" data-clear>Discard this scan</button></div>
    <div class="ft"><select class="in" aria-label="Save to binder">${binders.map(b => `<option value="${b.id}" ${b.id === binder ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="+">New binder…</option></select><button class="btn green" data-save>Save ${nPlural(pieces(batch))}</button></div>`;
    $('.bd', s.el).scrollTop = y; const sel = $('select', s.el); if (!binders.length) sel.value = '+';
    sel.onchange = () => { if (sel.value !== '+') return binder = sel.value; newBinder(b => { binder = b.id; draw(); }); sel.value = binder || '+'; };
    $('[data-clear]', s.el).onclick = () => sure('Discard this scan?', `${nPlural(pieces(batch))} will be removed. Cards already in your binders stay.`, 'Discard scan', async () => { batch = []; await db.clear('scan').catch(fail); draw(); });
    $('[data-save]', s.el).onclick = () => { const go = async id => { const n = pieces(batch), add = batch.map(({ alts, pend, touched, ok, was, same, ...c }) => ({ ...c, alts: alts?.slice(0, 5), binder: id })); try { await db.put('cards', add); } catch (e) { return fail(e); } cards.push(...add); batch = []; await db.clear('scan').catch(fail); localStorage.binder = id; navigator.storage?.persist?.(); s.done(); toast(`Saved ${nPlural(n)} to ${binders.find(b => b.id === id).name}`); }; binder ? go(binder) : newBinder(b => go(b.id)); };
    s.el.querySelectorAll('.it').forEach(b => b.onclick = () => detail(batch.find(c => c.id === b.dataset.id), draw));
  }; draw();
}
const newBinder = then => ask('Name this binder', '', async name => { const b = { id: db.uid(), name, made: Date.now() }; try { await db.put('binders', b); } catch (e) { return fail(e); } binders.push(b); then?.(b); }, 'Create binder');

/* ---------- one card ---------- */
const how = c => { const a = val.appraise(c), g = c.grade && `${c.grade.by} ${c.grade.n}`, cd = CONDS[c.cond]; return { own: c.ro ? 'Value set by the owner' : 'Your value', sold: `Middle price of ${a.n} ${g} sales in ${a.days} days`, last: `Latest ${g} sale. Few have sold, so this can be off.`, between: `Estimate between ${c.grade?.by} ${a.lo} and ${c.grade?.by} ${a.hi} sales`, near: `No ${g} sales found, so this is the ${c.grade?.by} ${a.at} price`, none: c.grade?.by === 'Other' ? 'Ungraded price. Pick a grading company, or enter your own value.' : `No ${g} sales found, so this is the ungraded price`, wait: `Ungraded price. Checking ${g} sales…`, off: `Ungraded price. ${g} sales are not available right now.`, cond: `${cd}, ${a.pct}% of near mint going by its sales`, est: `${cd} estimate, about ${a.pct}% of near mint`, nil: 'No price available', market: cat.quote(c.pid, c.fin)?.market ? 'Market price, near mint' : 'Listing price, no recent sales' }[a.how]; };
const CREDIT = u => `<a class="row link" target="_blank" rel="noopener noreferrer" href="${esc(u)}"><span>Prices by PokeInvest</span><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></a>`, credit = l => l.some(c => val.appraise(c).src) ? CREDIT('https://www.pokeinvest.io/') : '';
/* Fetch sold prices in the background, then redraw if nothing is being typed or open on top */
const redraw = () => { if ($('#lib').hidden || $('#sheets').children.length || document.activeElement?.matches('#lib input')) return; const y = $('#lib').scrollTop; lib(); $('#lib').scrollTop = y; };
const priceUp = async l => { if (await val.ensure(l)) redraw(); };
function detail(c, changed) {
  const store = c.binder ? 'cards' : batch.includes(c) ? 'scan' : null, save = () => { if (store) db.put(store, c).catch(fail); changed?.(); }, s = sheet('', { full: 1 }); let range = 365;
  const draw = () => {
    const k = cat.card(c.pid), fs = cat.finishes(c.pid), v = cat.quote(c.pid, c.fin), y = $('.bd', s.el)?.scrollTop || 0;
    s.el.innerHTML = `<div class="hd"><h2></h2>${X}</div><div class="bd"><div class="big">${img(c.pid, 1)}<div><h2>${esc(k.name)}</h2><p>${esc(k.set)}</p><p>${esc([k.no, k.rarity, k.lang === 'JP' ? 'Japanese' : 'English'].filter(Boolean).join(' · '))}</p><div class="now">${money(worth(c))}</div><small>${esc(how(c))}</small></div></div>
    ${fs.length > 1 && !c.ro ? `<div class="seg" role="group" aria-label="Finish">${fs.map(f => `<button data-f="${f}" class="${f === c.fin ? 'on' : ''}">${esc(cat.finishName(f))}<small>${money(cat.price(c.pid, f))}</small></button>`).join('')}</div>` : ''}
    <div class="ch"></div>
    ${c.ro ? `<div class="row"><span>Finish</span><span>${esc(cat.finishName(c.fin))}</span></div>` : ''}${store ? `<div class="row"><span>Copies</span><span class="step"><button data-q="-1" aria-label="One fewer">−</button><b>${c.qty}</b><button data-q="1" aria-label="One more">+</button></span></div>
    ${c.grade ? '' : `<div class="row"><label for="cond">Condition</label><select class="in" id="cond">${CONDS.map((x, i) => `<option value="${i}" ${i === c.cond ? 'selected' : ''}>${x}</option>`).join('')}</select></div>`}
    <div class="row"><label for="gr">Graded by</label><select class="in" id="gr"><option value="">Not graded</option>${GRADERS.map(x => `<option ${c.grade?.by === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    ${c.grade ? `<div class="row"><label for="gn">Grade</label><select class="in" id="gn">${[10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1].map(x => `<option ${c.grade.n === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>` : ''}
    <div class="row"><label for="cv">Your own value</label><input class="in" id="cv" type="text" inputmode="decimal" placeholder="Use market" value="${c.custom ?? ''}"></div>` : ''}
    ${c.ro ? `<div class="row"><span>Copies</span><span>${c.qty}</span></div>${c.grade ? '' : `<div class="row"><span>Condition</span><span>${CONDS[c.cond]}</span></div>`}${c.grade ? `<div class="row"><span>Grade</span><span>${c.grade.by} ${c.grade.n}</span></div>` : ''}` : ''}
    <div class="row"><span>Lowest listing</span><b class="amt">${money(v?.low)}</b></div>${k.date ? `<div class="row"><span>Released</span><span>${new Date(k.date + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</span></div>` : ''}
    ${worth(c) !== cat.price(c.pid, c.fin) ? `<div class="row"><span>Ungraded, near mint</span><b class="amt">${money(cat.price(c.pid, c.fin))}</b></div>` : ''}<div class="row"><span>${val.appraise(c).src ? 'Ungraded price source' : 'Price source'}</span><span>TCGplayer, ${day(cat.asof)}</span></div>${val.appraise(c).src ? CREDIT(val.page(c)) : ''}
    ${c.binder ? `<div class="row"><label for="mv">Binder</label><select class="in" id="mv">${binders.map(b => `<option value="${b.id}" ${b.id === c.binder ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>` : ''}
    <a class="row link" target="_blank" rel="noopener noreferrer" href="https://www.ebay.com/sch/i.html?LH_Sold=1&LH_Complete=1&_nkw=${encodeURIComponent(['pokemon', k.name.replace(/\(.*?\)/g, ''), k.no, c.grade ? `${c.grade.by} ${c.grade.n}` : '', k.lang === 'JP' ? 'japanese' : ''].join(' ').replace(/\s+/g, ' ').trim())}"><span>Recent eBay sales</span><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></a>
    ${store ? `<button class="btn soft" data-fix>Wrong card or version?</button><button class="btn bad" data-rm>Remove card</button>` : ''}</div>`;
    $('.bd', s.el).scrollTop = y; const on = (q, ev, f) => { const e = $(q, s.el); if (e) e[ev] = () => { f(e); save(); draw(); }; };
    s.el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { c.fin = +b.dataset.f; save(); draw(); }); s.el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { c.qty = Math.max(1, Math.min(999, c.qty + +b.dataset.q)); c.touched = 1; save(); draw(); });
    on('#cond', 'onchange', e => c.cond = +e.value); on('#gr', 'onchange', e => c.grade = e.value ? { by: e.value, n: c.grade?.n ?? 10 } : null); on('#gn', 'onchange', e => c.grade = { ...c.grade, n: +e.value }); on('#mv', 'onchange', e => c.binder = e.value);
    on('#cv', 'onchange', e => { const n = parseFloat(e.value.replace(/[^0-9.]/g, '')); c.custom = Number.isFinite(n) ? n : null; });
    const fx = $('[data-fix]', s.el); if (fx) fx.onclick = () => fix(c, () => { save(); draw(); }); const rm = $('[data-rm]', s.el); if (rm) rm.onclick = () => sure('Remove this card?', `${k.name} will be removed${c.binder ? ' from your binder' : ' from this scan'}.`, 'Remove card', async () => { await db.del(store, c.id).catch(fail); if (c.binder) cards = cards.filter(x => x !== c); else batch = batch.filter(x => x !== c); s.done(); changed?.(); });
    chart($('.ch', s.el), c, range, r => { range = r; draw(); });
    if (s.el.isConnected) val.ensure([c]).then(n => { if (n && s.el.isConnected) { if (!s.el.contains(document.activeElement) || !document.activeElement.matches('input')) draw(); changed?.(); } });
  }; draw();
}
function fix(c, done) {
  const s = sheet(`<div class="hd"><h2>Pick the right card</h2>${X}</div><div class="bd">${c.photo ? `<div class="pair"><span><img class="im" src="${c.photo}" alt="">Your card</span><span>${img(c.pid)}Current match</span></div>` : ''}<div class="tools"><input class="in" type="search" placeholder="Search name, set or number" autocomplete="off" aria-label="Search all cards"></div><div class="res"></div></div>`, { full: 1 }), r = $('.res', s.el);
  const show = (ids, t) => { r.innerHTML = ids.length ? `<p class="note">${t}</p>` + ids.map(id => { const k = cat.card(id); return `<button class="it" data-p="${id}">${img(id, 0, '')}<span class="g1"><b>${esc(k.name)}</b><span>${esc(sub(k))}</span></span><span class="amt">${money(cat.price(id))}</span></button>`; }).join('') : `<div class="empty"><b>No cards found</b>Try the name plus the number, like “pikachu 58”.</div>`; r.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { const id = +b.dataset.p; if (id !== c.pid) { c.was ??= c.pid; c.pid = id; c.fin = cat.defaultFinish(id); } c.ok = 1; s.done(); done(); }); };
  const base = () => show((c.alts || []).map(a => a[0]), 'Closest matches'); base(); let t; $('input', s.el).oninput = e => { clearTimeout(t); t = setTimeout(() => e.target.value.trim() ? show(cat.find(e.target.value), 'All cards') : base(), 180); };
}
const day = d => new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
async function chart(el, c, range, setRange) {
  el.innerHTML = `<header><b>${c.grade || c.cond ? 'Near mint, ungraded history' : 'Price history'}</b><span></span></header><div class="none">Loading…</div>`; let all; try { all = await cat.history(c.pid, c.fin); } catch { $('.none', el).textContent = 'Connect to the internet to load price history.'; return; }
  const cut = new Date(new Date(cat.asof) - range * 864e5).toISOString().slice(0, 10), before = all.filter(p => p[0] < cut).at(-1), v = all.filter(p => p[0] >= cut); if (before && v.length && v[0][0] > cut) v.unshift([cut, before[1]]);
  const seg = `<div class="seg" role="group" aria-label="Time range">${[[90, '3M'], [180, '6M'], [365, '1Y'], [9999, 'All']].map(([d, t]) => `<button data-r="${d}" class="${d === range ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  if (v.length < 2) { $('.none', el).outerHTML = `<div class="none">No sales recorded in this period.</div>${seg}`; } else {
    const W = Math.max(260, el.clientWidth), H = 150, T = v.map(p => +new Date(p[0])), lo = Math.min(...v.map(p => p[1])), hi = Math.max(...v.map(p => p[1])), pad = (hi - lo) * .12 || hi * .1 || 1, x = t => 4 + (t - T[0]) / (T.at(-1) - T[0]) * (W - 8), y = m => 14 + (hi + pad - m) / (hi - lo + 2 * pad) * (H - 38), pts = v.map((p, i) => [x(T[i]), y(p[1])]), d = 'M' + pts.map(p => p.map(n => n.toFixed(1)).join(',')).join('L'), diff = (v.at(-1)[1] / v[0][1] - 1) * 100, lab = `${diff >= 0 ? 'Up' : 'Down'} ${Math.abs(diff).toFixed(Math.abs(diff) < 10 ? 1 : 0)}%`;
    $('.none', el).outerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${lab}, from ${money(v[0][1])} to ${money(v.at(-1)[1])}"><path d="${d}L${pts.at(-1)[0]},${H - 24}L${pts[0][0]},${H - 24}Z" fill="#0b7a35" opacity=".08"/><line x1="0" x2="${W}" y1="${H - 24}" y2="${H - 24}" stroke="#ececef"/><path d="${d}" fill="none" stroke="#0b7a35" stroke-width="2" stroke-linejoin="round"/><text x="0" y="10">${money(hi)} high</text><text x="${W}" y="10" text-anchor="end">${money(lo)} low</text><text x="0" y="${H - 6}">${day(v[0][0])}</text><text x="${W}" y="${H - 6}" text-anchor="end">${day(v.at(-1)[0])}</text><g class="cur"><line y1="14" y2="${H - 24}" stroke="#7b7f87" stroke-dasharray="3 3" visibility="hidden"/><circle r="4.5" cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}" fill="#0b7a35" stroke="#fff" stroke-width="2"/></g></svg>${seg}`;
    const out = $('header span', el), sv = $('svg', el), ln = $('.cur line', el), ci = $('.cur circle', el), rest = () => { out.textContent = lab; ln.setAttribute('visibility', 'hidden'); ci.setAttribute('cx', pts.at(-1)[0]); ci.setAttribute('cy', pts.at(-1)[1]); }; rest();
    sv.onpointermove = sv.onpointerdown = e => { const X = e.clientX - sv.getBoundingClientRect().left; let k = 0; pts.forEach((p, i) => { if (Math.abs(p[0] - X) < Math.abs(pts[k][0] - X)) k = i; }); out.textContent = `${day(v[k][0])}: ${money(v[k][1])}`; ln.setAttribute('visibility', 'visible'); ln.setAttribute('x1', pts[k][0]); ln.setAttribute('x2', pts[k][0]); ci.setAttribute('cx', pts[k][0]); ci.setAttribute('cy', pts[k][1]); }; sv.onpointerleave = sv.onpointercancel = rest;
  }
  el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => setRange(+b.dataset.r));
}

/* ---------- binders ---------- */
$('#toBinders').onclick = () => { pause(); $('#gate').hidden = false; state('Paused'); cur = open = null; $('#lib').hidden = false; lib(); };
function toScan() { open = null; $('#lib').hidden = true; $('#lib').innerHTML = ''; begin(); }
const SCAN = `<div class="dock"><button class="btn" data-scan><svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8"/></svg>Scan cards</button></div>`, DOTS = '<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg>', byWorth = (a, b) => (worth(b) || 0) * b.qty - (worth(a) || 0) * a.qty;
const tools = () => `<div class="tools"><input class="in" type="search" placeholder="Search this binder" value="${esc(q)}" autocomplete="off" aria-label="Search this binder"><select class="in" aria-label="Sort"><option value="new">Newest</option><option value="hi">Highest value</option><option value="lo">Lowest value</option><option value="name">Name</option><option value="set">Set</option></select></div><div class="page"></div>`;
function grid(L, l, changed) {
  $('.page', L).insertAdjacentHTML('afterend', credit(l));
  const g = () => { const w = q.toLowerCase().split(/\s+/).filter(Boolean), K = new Map(l.map(c => [c, cat.card(c.pid)])), f = l.filter(c => { const k = K.get(c); return w.every(x => `${k.name} ${k.set} ${k.no} ${k.rarity}`.toLowerCase().includes(x)); }); f.sort({ new: (a, b) => b.added - a.added, hi: byWorth, lo: (a, b) => -byWorth(a, b), name: (a, b) => K.get(a).name.localeCompare(K.get(b).name), set: (a, b) => K.get(a).set.localeCompare(K.get(b).set) || K.get(a).no.localeCompare(K.get(b).no, undefined, { numeric: true }) }[sort]);
      const P = $('.page', L); P.innerHTML = f.map(c => { const k = K.get(c), v = worth(c); return `<button class="cd" data-id="${c.id}">${img(c.pid)}<span class="tag ${v >= hot ? 'hi' : ''}">${money(v)}</span>${c.qty > 1 ? `<span class="q">×${c.qty}</span>` : ''}<b>${esc(k.name)}</b><span>${esc(c.grade ? `${c.grade.by} ${c.grade.n}` : k.set)}</span></button>`; }).join(''); P.querySelectorAll('[data-id]').forEach(e => e.onclick = () => detail(l.find(c => c.id === e.dataset.id), changed)); }; g(); $('input', L).oninput = e => { q = e.target.value; g(); }; const so = $('select', L); so.value = sort; so.onchange = () => { sort = so.value; g(); };
}
const SHARE = '<svg viewBox="0 0 24 24"><path d="M12 15V4M8 7.5L12 3.5l4 4M6 11H5v9h14v-9h-1"/></svg>';
function lib() {
  const L = $('#lib'); if (open) return sharedPage(L); if (cur && !binders.some(b => b.id === cur)) cur = null;
  if (!cur) {
    L.innerHTML = `<div class="top"><span class="sp"></span>${cards.length ? `<button class="ic" data-share aria-label="Share collection">${SHARE}</button>` : ''}<button class="ic" data-set aria-label="Settings">${DOTS}</button></div><div class="hero"><small>Collection value</small><b>${money(sum(cards))}</b><span>${nPlural(pieces(cards))}${withWhom('all')}. Prices from ${day(cat.asof)}</span></div>
    ${binders.map(b => { const l = cards.filter(c => c.binder === b.id).sort(byWorth); return `<button class="bn" data-b="${b.id}"><span class="fan">${[0, 1, 2].map(i => l[i] ? img(l[i].pid, 0, '') : '<i></i>').join('')}</span><span class="g1"><b>${esc(b.name)}</b><span>${nPlural(pieces(l))}${withWhom(b.id)}</span></span><span class="amt">${money(sum(l))}</span></button>`; }).join('') || '<div class="empty"><b>No binders yet</b>Scan a page of cards, then save them into your first binder.</div>'}<button class="btn soft" data-new>New binder</button>
    <h2 class="sec">Shared with me</h2>${friends.map(b => { const l = [...b.cards].sort(byWorth); return `<button class="bn" data-f="${b.id}"><span class="fan">${[0, 1, 2].map(i => l[i] ? img(l[i].pid, 0, '') : '<i></i>').join('')}</span><span class="g1"><b>${esc(b.name)}</b><span>From ${esc(b.from)}, ${b.gone ? 'no longer shared' : nPlural(pieces(l))}</span></span><span class="amt">${money(sum(l))}</span></button>`; }).join('')}<p class="note">${friends.length ? 'These are not counted in your collection value.' : 'When a friend sends you a binder link, open it here to see their cards.'}</p><button class="btn soft" data-open>Open a shared binder</button>${credit([...cards, ...friends.flatMap(f => f.cards)])}${SCAN}`;
    L.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { open = friends.find(x => x.id === b.dataset.f); q = ''; L.scrollTop = 0; lib(); refresh(1); }); $('[data-open]', L).onclick = openLink; const all = $('[data-share]', L); if (all) all.onclick = () => shareHow('My collection', cards, 'all');
    L.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { cur = b.dataset.b; q = ''; L.scrollTop = 0; lib(); }); $('[data-new]', L).onclick = () => newBinder(lib); $('[data-set]', L).onclick = settings;
  } else {
    const b = binders.find(x => x.id === cur), l = cards.filter(c => c.binder === cur);
    L.innerHTML = `<div class="top"><button class="ic" data-back aria-label="All binders"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><span class="sp"></span>${l.length ? `<button class="ic" data-share aria-label="Share binder">${SHARE}</button>` : ''}<button class="ic" data-opt aria-label="Binder options">${DOTS}</button></div><div class="hero"><small>${esc(b.name)}</small><b>${money(sum(l))}</b><span>${nPlural(pieces(l))}</span></div>${l.length ? `${tools()}` : '<div class="empty"><b>This binder is empty</b>Scan some cards and save them here.</div>'}${SCAN}`;
    $('[data-back]', L).onclick = () => { cur = null; lib(); }; $('[data-opt]', L).onclick = () => { const s = sheet(`<div class="hd"><h2>${esc(b.name)}</h2>${X}</div><div class="ft"><button class="btn soft" data-r>Rename binder</button><button class="btn bad" data-d>Delete binder</button></div>`); $('[data-r]', s.el).onclick = () => { s.done(); ask('Rename binder', b.name, n => { b.name = n; db.put('binders', b).catch(fail); lib(); }); }; $('[data-d]', s.el).onclick = () => { s.done(); sure('Delete this binder?', `${b.name} and its ${nPlural(pieces(l))} will be deleted. This cannot be undone.${shareOf(b.id) ? ' Everyone you share it with loses access too.' : ''}`, 'Delete binder', async () => { try { await db.del('cards', l.map(c => c.id)); await db.del('binders', b.id); } catch (e) { return fail(e); } cards = cards.filter(c => c.binder !== b.id); binders = binders.filter(x => x !== b); cur = null; lib(); }); }; };
    if (l.length) { grid(L, l, lib); $('[data-share]', L).onclick = () => shareHow(b.name, l, b.id); }
  }
  $('[data-scan]', L).onclick = toScan; priceUp(cur ? cards.filter(c => c.binder === cur) : [...cards, ...friends.flatMap(f => f.cards)]);
}
/* ---------- sharing ---------- */
const shareOf = id => shares.find(s => s.scope === id), people = n => `${n} ${n === 1 ? 'person' : 'people'}`, withWhom = id => { const n = shareOf(id)?.people.length; return n ? `, shared with ${people(n)}` : ''; };
const nameOf = id => id === 'all' ? 'My collection' : binders.find(b => b.id === id)?.name;
/* What a live share currently contains, or null once its binder is deleted */
async function contents(s) {
  const name = nameOf(s.scope); if (name == null) return null; localStorage.me ||= db.uid();
  const l = cards.filter(c => s.scope === 'all' || c.binder === s.scope).map(c => ({ pid: c.pid, fin: c.fin, qty: c.qty, cond: c.cond, grade: c.grade, custom: s.values ? c.custom : null })), from = localStorage.name || '';
  return { mark: await live.sha(JSON.stringify([name, from, l.map(c => JSON.stringify(c)).sort()])), text: () => share.pack({ id: s.scope === 'all' ? 'all' + localStorage.me : s.scope, name, from, cards: l }) };
}
/* One job at a time, so an update can never land after access was stopped */
let line = Promise.resolve(); const queue = f => { const r = line.then(f); line = r.catch(() => {}); return r; };
const drop = async s => { shares = shares.filter(x => x !== s); await db.del('binders', s.id); };
const sync = () => live.on && queue(async () => { for (const s of [...shares]) try { const c = await contents(s); if (!c) { await live.stop(s); await drop(s); continue; } if (c.mark === s.sent) continue; if (await live.update(s, await c.text())) { s.sent = c.mark; await db.put('binders', s); } else await drop(s); } catch (e) { console.warn('Share not updated yet', e.message); } });
let later; db.hook.changed = () => { if (shares.length) { clearTimeout(later); later = setTimeout(sync, 2500); } };
/* Fetch what friends changed */
let asked = 0; async function refresh(now) {
  if (!live.on || (!now && Date.now() - asked < 20000)) return; asked = Date.now(); let news;
  await Promise.all(friends.filter(f => f.sub && !f.gone).map(async f => { try { const r = await live.read(f.sub, f.rev); if (!friends.includes(f)) return; if (!r) Object.assign(f, { gone: true, cards: [] }); else if (r.text) { const { id, ...b } = await share.unpack(r.text); Object.assign(f, b, { rev: r.rev, updated: r.updated }); } else return; news = 1; await db.put('binders', f); } catch (e) { console.warn('Shared binder not refreshed', e.message); } }));
  if (news && !$('#lib').hidden && !$('#sheets').children.length && !document.activeElement?.matches('#lib input')) { const y = $('#lib').scrollTop; lib(); $('#lib').scrollTop = y; }
}
const catchUp = () => { if (document.visibilityState === 'visible') { sync(); refresh(); } else { clearTimeout(later); sync(); } };
document.addEventListener('visibilitychange', catchUp); addEventListener('online', () => { sync(); refresh(1); }); setInterval(() => { if (open?.sub && document.visibilityState === 'visible') refresh(1); }, 60000);
async function sendLink(url, title) { if (navigator.share) try { return await navigator.share({ title, url }); } catch (e) { if (e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Copying is blocked here'); } }
function shareHow(name, list, id) {
  if (!live.on) return shareOut(name, list, id); const n = shareOf(id)?.people.length;
  const s = sheet(`<div class="hd"><h2>Share ${esc(name)}</h2>${X}</div><div class="bd"><button class="opt" data-live><b>Ongoing share</b><span>${n ? `Shared with ${people(n)}. Add someone or remove access.` : 'Updates by itself when you change the binder. You can remove access whenever you like.'}</span></button><button class="opt" data-once><b>One-time snapshot</b><span>A copy of how it looks today. It never changes, and you can't take it back.</span></button></div>`);
  $('[data-live]', s.el).onclick = () => { s.done(); manage(id); }; $('[data-once]', s.el).onclick = () => { s.done(); shareOut(name, list, id); };
}
function manage(id) {
  const name = nameOf(id), s = sheet('', { close: () => { if (!$('#lib').hidden && !open) lib(); } }); let opened = {}, busy = 0, fresh = '';
  const act = async (f, bad) => { if (busy) return; busy = 1; s.el.querySelectorAll('button:not([data-x])').forEach(b => b.disabled = true); try { await queue(f); } catch (e) { console.warn(e.message); toast(bad); } busy = 0; draw(); };
  const draw = () => {
    const v = shareOf(id), ps = v?.people || [], typed = $('#newp', s.el)?.value || '';
    s.el.innerHTML = `<div class="hd"><h2>Ongoing share</h2>${X}</div><div class="bd"><p class="note" style="padding:0 0 12px">${esc(name)}. Each person gets their own link, and it updates when you change your cards. Your card photos are never shared.</p>
    ${ps.map((p, i) => `<div class="who"><span><b>${esc(p.name)}</b><small>${p.hash === fresh ? 'Link ready to send' : opened[p.hash] ? 'Last opened ' + day(opened[p.hash]) : p.hash in opened ? 'Not opened yet' : ''}</small></span><button data-s="${i}">Send link</button><button class="rm" data-r="${i}">Remove</button></div>`).join('')}
    <form class="add"><input class="in" id="newp" maxlength="30" autocomplete="off" placeholder="Friend's name" aria-label="Friend's name" value="${esc(typed)}"><button class="btn green">Create link</button></form>
    <div class="row"><label for="myn">Your name</label><input class="in" id="myn" maxlength="30" autocomplete="off" value="${esc(localStorage.name || '')}"></div><div class="row"><label for="vals">Include values I typed in</label><input type="checkbox" id="vals" ${v?.values === false || (!v && localStorage.hideValues) ? '' : 'checked'}></div>
    <p class="note">Anyone who has a link can open it. Removing someone stops their link and clears the binder from their app the next time it goes online. It can't undo screenshots.</p></div>${v ? '<div class="ft"><button class="btn bad" data-stop>Stop sharing with everyone</button></div>' : ''}`;
    $('form', s.el).onsubmit = e => { e.preventDefault(); const who = $('#newp', s.el).value.trim(); if (!who) return toast("Type your friend's name first"); act(async () => {
      let v = shareOf(id); if (!v) { v = live.make(id); v.values = $('#vals', s.el).checked; const c = await contents(v); await db.put('binders', v); shares.push(v); try { await live.start(v, await c.text()); } catch (e) { await drop(v); throw e; } v.sent = c.mark; }
      const p = await live.invite(v, who); if (!p) { await drop(v); throw Error('share ended'); } v.people.push(p); await db.put('binders', v); opened[p.hash] = null; fresh = p.hash; $('#newp', s.el).value = ''; navigator.storage?.persist?.();
    }, 'The link could not be created. Check your internet and try again.'); };
    s.el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => sendLink(live.link(v, ps[b.dataset.s]), `${name} (Pokémon cards)`));
    s.el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { const p = ps[b.dataset.r]; sure(`Remove ${p.name}?`, `${p.name} will no longer be able to open ${name}. Anyone else you share it with keeps access.`, 'Remove access', () => act(async () => { await live.remove(v, p); v.people = v.people.filter(x => x !== p); await db.put('binders', v); toast(`${p.name} no longer has access`); }, `${p.name} still has access. Check your internet and try again.`)); });
    $('#myn', s.el).onchange = e => { localStorage.name = e.target.value.trim(); sync(); }; $('#vals', s.el).onchange = e => { if (v) { v.values = e.target.checked; db.put('binders', v).catch(fail); sync(); } else e.target.checked ? localStorage.removeItem('hideValues') : localStorage.hideValues = 1; };
    const st = $('[data-stop]', s.el); if (st) st.onclick = () => sure('Stop sharing with everyone?', `Every link to ${name} stops working. Your own cards are not affected.`, 'Stop sharing', () => act(async () => { await live.stop(v); await drop(v); toast('Sharing stopped'); }, 'Still shared. Check your internet and try again.'));
  }; draw();
  const v = shareOf(id); if (v) live.seen(v).then(r => { if (r) { opened = Object.fromEntries(r.people.map(p => [p.hash, p.seen])); if (!busy && document.activeElement?.closest?.('.sheet') !== s.el) draw(); } }).catch(() => {});
}
const canFile = f => { try { return !!navigator.canShare?.({ files: [f] }); } catch { return false; } };
function shareOut(name, list, id) {
  localStorage.me ||= db.uid(); if (id === 'all') id = 'all' + localStorage.me;
  const s = sheet(`<div class="hd"><h2>Share ${esc(name)}</h2>${X}</div><div class="bd"><label class="fld">Your name, so they know who it's from<input class="in" id="who" maxlength="30" autocomplete="off" value="${esc(localStorage.name || '')}"></label><p class="note" style="padding-top:12px">They see your cards, prices, copies, conditions and any values you typed in. They can't change anything, and your card photos stay private. It's a snapshot of ${nPlural(pieces(list))}, so share again after you add more.</p></div><div class="ft"><button class="btn green" data-l>Share link</button><button class="btn soft" data-c>Copy link</button><button class="btn soft" data-fl>Send as a file</button></div>`), who = $('#who', s.el);
  // iPhone only opens the share menu straight after a tap, so the link is made ready beforehand
  let link = '', run = 0; const make = async () => { const n = ++run, from = who.value.trim(); if (from) localStorage.name = from; try { const t = await share.pack({ id, name, from, cards: list }); if (n === run) link = new URL('.', location.href).href + '#b=' + t; } catch (e) { console.error(e); toast('This binder could not be prepared for sharing'); } }; make(); who.oninput = make;
  const ready = f => () => link ? f() : toast('One moment, still preparing'), copy = async () => { try { await navigator.clipboard.writeText(link); toast(link.length > 1900 ? 'Copied. It is a long link, so if an app cuts it off, send a file instead.' : 'Link copied'); } catch { toast('Copying is blocked here. Try Share link.'); } };
  $('[data-l]', s.el).onclick = ready(async () => { if (!navigator.share) return copy(); try { await navigator.share({ title: `${name} (Pokémon cards)`, url: link }); s.done(); } catch (e) { if (e.name !== 'AbortError') copy(); } }); $('[data-c]', s.el).onclick = ready(copy);
  $('[data-fl]', s.el).onclick = ready(async () => { const f = new File([link], `${name.replace(/[^\w -]/g, '').trim() || 'binder'}.cards.txt`, { type: 'text/plain' }); if (canFile(f)) { try { await navigator.share({ files: [f] }); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed. Try again.'); } } else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5e3); } });
}
async function show(text) {
  let b; const sub = live.on && live.parse(text);
  if (sub) try { const r = await live.read(sub); if (!r) { toast('This link no longer works. Ask your friend for a new one.'); return false; } b = { ...await share.unpack(r.text), id: 'v' + sub.token, sub, rev: r.rev, updated: r.updated }; const k = friends.find(f => f.id === b.id); if (k) { b = Object.assign(k, b, { gone: false }); await db.put('binders', k); unhash(); } } catch (e) { console.warn(e.message); toast('Could not open this shared binder. Check your internet and that the link is complete.'); return false; }
  else try { b = await share.unpack(text); } catch (e) { console.warn(e.message); toast('That is not a complete Card Scanner link'); return false; }
  pause(); $('#gate').hidden = false; state('Paused'); open = b; cur = null; q = ''; $('#lib').hidden = false; $('#lib').scrollTop = 0; lib(); return true; }
function openLink() {
  const s = sheet(`<div class="hd"><h2>Open a shared binder</h2>${X}</div><form><div class="bd"><label class="fld">Paste the link your friend sent<input class="in" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…"></label></div><div class="ft"><button class="btn">Open link</button><button type="button" class="btn soft" data-pick>Choose a file</button><input type="file" accept=".txt,text/plain" hidden></div></form>`), f = $('input[type=file]', s.el);
  $('form', s.el).onsubmit = async e => { e.preventDefault(); if (await show($('.in', s.el).value)) s.done(); }; $('[data-pick]', s.el).onclick = () => f.click(); f.onchange = async () => { if (f.files[0] && f.files[0].size < 3e6 && await show(await f.files[0].text())) s.done(); f.value = ''; };
}
const unhash = () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); };
function sharedPage(L) {
  const b = open, l = b.cards, kept = friends.find(x => x.id === b.id), mine = binders.some(x => x.id === b.src) || b.src === 'all' + localStorage.me, fresh = kept && kept !== b;
  L.innerHTML = `<div class="top"><button class="ic" data-back aria-label="My binders"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><span class="sp"></span>${kept === b ? `<button class="ic" data-opt aria-label="Shared binder options">${DOTS}</button>` : ''}</div><div class="hero"><small>${esc(b.name)}</small>${b.gone ? '' : `<b>${money(sum(l))}</b><span>${nPlural(pieces(l))} from ${esc(b.from)}, ${b.sub ? 'updates by itself' : 'shared ' + day(b.date)}</span>`}</div>
  ${kept === b ? '' : mine ? '<div class="banner">This is your own binder, as your friends see it.</div>' : `<div class="banner">${fresh ? 'You already have an earlier copy of this binder.' : `Keep this binder to find it again under Shared with me.${b.sub ? ` ${esc(b.from)} can see the last day you opened it.` : ''}`}${navigator.standalone === false && /iPhone|iPad/.test(navigator.userAgent) ? ' If you use the Home Screen app, copy the link and open it there instead, because Safari keeps its own separate list.' : ''}<button class="btn green" data-keep>${fresh ? 'Replace with this one' : 'Keep binder'}</button>${navigator.standalone === false ? '<button class="btn" data-copy>Copy link</button>' : ''}</div>`}${l.length ? tools() : `<div class="empty"><b>${b.gone ? 'No longer shared' : 'This binder is empty'}</b>${b.gone ? `${esc(b.from)} stopped sharing this binder with you.` : ''}</div>`}`;
  if (l.length) { grid(L, l, () => {}); priceUp(l); } $('[data-back]', L).onclick = () => { open = null; unhash(); L.scrollTop = 0; lib(); };
  const k = $('[data-keep]', L); if (k) k.onclick = async () => { try { await db.put('binders', b); } catch (e) { return fail(e); } friends = [...friends.filter(x => x.id !== b.id), b]; navigator.storage?.persist?.(); unhash(); toast(`Kept ${b.name}`); lib(); };
  const c = $('[data-copy]', L); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(location.href); toast('Link copied'); } catch { toast('Copying is blocked here'); } };
  const o = $('[data-opt]', L); if (o) o.onclick = () => sure('Remove this shared binder?', `${b.name} from ${b.from} will be removed from your phone. Their own binder is not affected.`, 'Remove binder', async () => { try { await db.del('binders', b.id); } catch (e) { return fail(e); } friends = friends.filter(x => x !== b); open = null; lib(); });
}
const linked = () => /^#[bl]=/.test(location.hash); addEventListener('hashchange', () => { if (linked()) show(location.hash); });
function settings() {
  const s = sheet(`<div class="hd"><h2>Settings</h2>${X}</div><div class="bd"><div class="row"><label for="hot">Highlight cards worth at least</label><input class="in" id="hot" inputmode="decimal" value="${hot}"></div><p class="note">These glow green while you scan.</p><div class="row"><span>Card database</span><span>${cat.count().toLocaleString()} cards</span></div>${shares.map(v => `<div class="row"><span>${esc(nameOf(v.scope) ?? 'Deleted binder')}</span>${nameOf(v.scope) == null ? '<span>Stopping when online</span>' : `<button class="btn soft" style="width:auto;min-height:40px;font-size:15px" data-m="${v.scope}">Shared with ${people(v.people.length)}</button>`}</div>`).join('')}<p class="note">Your collection is stored on this phone${shares.length ? ', plus an encrypted copy online of what you share' : ''}. Back it up now and then, because deleting the app deletes it too.</p></div><div class="ft"><button class="btn" data-ex>Back up collection</button><button class="btn soft" data-csv>Export as spreadsheet</button><button class="btn soft" data-im>Restore a backup</button><input type="file" accept=".json,application/json" hidden></div>`);
  s.el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { s.done(); manage(b.dataset.m); });
  $('#hot', s.el).onchange = e => { const n = parseFloat(e.target.value); if (n > 0) { hot = n; localStorage.hot = n; scan.setHot(n); lib(); } };
  const out = async (name, type, text) => { const f = new File([text], name, { type }); if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed. Try again.'); } } else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5e3); } }, d = new Date().toISOString().slice(0, 10);
  $('[data-ex]', s.el).onclick = () => out(`cards-backup-${d}.json`, 'application/json', JSON.stringify({ app: 'card-scanner', v: 1, binders, cards, shares, subs: friends.filter(f => f.sub && !f.gone) }));
  $('[data-csv]', s.el).onclick = () => { const z = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; }; out(`cards-${d}.csv`, 'text/csv', '\ufeff' + [['Binder', 'Name', 'Set', 'Number', 'Rarity', 'Language', 'Finish', 'Condition', 'Grade', 'Copies', 'Value each'], ...cards.map(c => { const k = cat.card(c.pid); return [binders.find(b => b.id === c.binder)?.name, k.name, k.set, k.no, k.rarity, k.lang, cat.finishName(c.fin), CONDS[c.cond], c.grade ? `${c.grade.by} ${c.grade.n}` : '', c.qty, worth(c)]; })].map(r => r.map(z).join(',')).join('\r\n')); };
  const fi = $('input[type=file]', s.el); $('[data-im]', s.el).onclick = () => fi.click(); fi.onchange = async () => { try { const j = JSON.parse(await fi.files[0].text()); if (j.app !== 'card-scanner') throw 0; const ids = new Set(j.binders.map(b => b.id)), cs = j.cards.filter(c => ids.has(c.binder) && Number.isInteger(c.pid) && c.qty > 0).map(c => ({ ...c, id: String(c.id), photo: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(c.photo) ? c.photo : '' })), bs = j.binders.filter(b => /^[a-z0-9]+$/.test(b.id)).map(b => ({ id: b.id, name: String(b.name), made: +b.made || 0 })); const T = x => typeof x === 'string' && /^[\w-]{22}$/.test(x), sh = (j.shares || []).filter(v => /^l[\w-]{22}$/.test(v.id) && [v.sid, v.secret, v.key].every(T) && (v.scope === 'all' || ids.has(v.scope)) && !shares.some(x => x.id === v.id || x.scope === v.scope)).map(v => ({ id: v.id, live: true, scope: v.scope, sid: v.sid, secret: v.secret, key: v.key, values: v.values !== false, sent: '', people: (v.people || []).filter(p => T(p.token) && /^[0-9a-f]{64}$/.test(p.hash)).map(p => ({ token: p.token, hash: p.hash, name: String(p.name).slice(0, 30) })) })), su = (j.subs || []).filter(f => T(f.sub?.token) && T(f.sub.key) && !friends.some(x => x.id === 'v' + f.sub.token)).map(f => ({ id: 'v' + f.sub.token, shared: true, sub: { token: f.sub.token, key: f.sub.key }, name: String(f.name), from: String(f.from), date: '2026-01-01', cards: [], rev: 0 }));
    await db.put('binders', [...bs, ...sh, ...su]); await db.put('cards', cs); await reload(); s.done(); lib(); sync(); refresh(1); toast(`Restored ${nPlural(pieces(cs))}`); } catch (e) { console.error(e); toast('That file is not a Card Scanner backup'); } };
}
const reload = async () => { [binders, cards, batch] = await Promise.all(['binders', 'cards', 'scan'].map(db.all)); shares = binders.filter(b => b.live); friends = binders.filter(b => b.shared); binders = binders.filter(b => !b.shared && !b.live).sort((a, b) => a.made - b.made); };

/* ---------- start-up ---------- */
const devfile = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).get('video');   // test hook, local only
$('#start').disabled = true; $('#start').textContent = 'Loading cards…';
try {
  scan.setHot(hot); await Promise.all([cat.load(), reload(), scan.boot({ found, count: counted, tap: pid => { const c = batch.find(c => c.pid === pid || c.was === pid || c.same?.includes(pid)); if (c) detail(c, hud); }, lost: () => { $('#gate').hidden = false; state('Camera off'); }, idle: v => { const h = $('#hint'); h.hidden = !v; if (v) h.textContent = 'Hold a card or binder page in view'; }, error: () => state('Scanner error') })]);
  hud(); state('Ready'); $('#start').disabled = false; $('#start').textContent = 'Start scanning'; sync(); refresh(1); if (linked()) await show(location.hash); else if (devfile) begin(devfile);
  $('#start').addEventListener('click', () => localStorage.cam = 1);
} catch (e) { console.error(e); state('Not loaded'); $('#gatemsg').textContent = 'The card database could not load. Check your connection, then reopen the app.'; $('#start').textContent = 'Try again'; $('#start').disabled = false; $('#start').onclick = () => location.reload(); }
if (devfile) window.__scan = { scan, cat, get batch() { return batch; } };
if ('serviceWorker' in navigator && !devfile) navigator.serviceWorker.register('sw.js').catch(console.error);
