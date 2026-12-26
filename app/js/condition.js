/* Turns the wear checker's answers into a condition, and runs the guided close-up of a card's front and back. */
const sig = x => 1 / (1 + Math.exp(-x)); let R = null;
export async function rules() { return R ??= (await (await fetch('models/config.json')).json()).wear || null; }
const pick = (p, t) => p[3] >= t[3] ? 0 : p[2] >= t[2] ? 1 : p[1] >= t[1] ? 2 : p[0] >= t[0] ? 3 : 4;
/* While scanning: near mint unless the damage is plain to see */
export function quick(s) { if (!R || !s) return 0; return pick(s.map(sig), R.scan); }
/* From a close-up. Uses both sides when it has them. */
export function careful(front, back) {
  if (!R) return null; const one = front || back, s = front && back ? front.map((v, i) => (v + back[i]) / 2 * R.w[i] + R.z[i]) : one, p = s.map(sig); return { cond: pick(p, front && back ? R.both : back ? R.back : R.front), p };
}
/* Where the wear shows, in words */
export function places(map, [, h, w], side) {
  const hot = map.map(sig), out = {}, put = (n, v) => out[n] = Math.max(out[n] || 0, v), sorted = [...hot].sort((a, b) => a - b), usual = sorted[sorted.length >> 1];
  hot.forEach((v, i) => { const x = (i % w + .5) / w, y = (Math.floor(i / w) + .5) / h, L = x < .16, Rr = x > .84, T = y < .12, B = y > .88; put((L || Rr) && (T || B) ? `${T ? 'top' : 'bottom'} ${L ? 'left' : 'right'} corner` : L || Rr ? `${L ? 'left' : 'right'} edge` : T || B ? `${T ? 'top' : 'bottom'} edge` : 'surface', v); });
  return Object.entries(out).filter(([, v]) => v > Math.max(R?.spot ?? .5, usual + .12)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, v]) => ({ side, n, v }));
}
export const share = v => { const a = Math.round(Math.max(v, 100 - v)); return `${a}/${100 - a}`; };

const jpeg = (px, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); return c.toDataURL('image/jpeg', .82); };
const RATIO = 88 / 63, NEED = 3;
/* judge(bitmap, guide corners, expected card) asks the worker. Calls done({ front, back }) or nothing when closed. */
export async function closeup({ judge, pid, name, done, closed, file }) {
  await rules(); const el = document.createElement('div'); el.className = 'cam2'; el.innerHTML = `<video playsinline muted autoplay></video><div class="guide"><i></i></div><div class="top2"><button class="ic" data-x aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="steps"><span>Front</span><span>Back</span></div><button class="ic" data-t aria-label="Flashlight" hidden><svg viewBox="0 0 24 24"><path d="M8 3h8v3l-2 4v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10L8 6zM12 13v2"/></svg></button></div><div class="say"><b></b><span></span></div><button class="skip" hidden>Skip the back</button>`; document.body.append(el);
  const $ = s => el.querySelector(s), v = $('video'), g = $('.guide'), say = (t, s = '') => { if ($('.say b').textContent !== t) $('.say b').textContent = t; $('.say span').textContent = s; }; let stream, on = true, side = 0, got = [[], []], last = null, lit = false, wrong = 0;
  const stop = () => { if (!on) return; on = false; stream?.getTracks().forEach(t => t.stop()); el.remove(); closed?.(); }; $('[data-x]').onclick = stop;
  const mark = () => { [...el.querySelectorAll('.steps span')].forEach((s, i) => s.className = i < side ? 'ok' : i === side ? 'on' : ''); $('.skip').hidden = side !== 1; };
  const sum = l => { if (!l.length) return null; const best = l.reduce((a, b) => b.sharp > a.sharp ? b : a), c = l.map(x => x.centre).filter(Boolean), md = k => c.map(x => x[k]).sort((a, b) => a - b)[c.length >> 1]; return { s: best.score.map((_, i) => l.reduce((a, x) => a + x.score[i], 0) / l.length), map: best.map, dims: best.dims, photo: jpeg(best.px, best.pw, best.ph), centre: c.length > 1 && Math.abs(c[0][0] - md(0)) < 6 && Math.abs(c[0][1] - md(1)) < 6 ? [md(0), md(1)] : null }; };
  const finish = () => { const r = { front: sum(got[0]), back: sum(got[1]) }; stop(); done(r); }; $('.skip').onclick = finish; mark(); say('Opening camera…');
  try { if (file) { v.src = file; v.loop = true; } else { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } } }); if (!on) return stream.getTracks().forEach(t => t.stop()); v.srcObject = stream; const t = stream.getVideoTracks()[0], b = $('[data-t]'); b.hidden = !t.getCapabilities?.().torch; b.onclick = async () => { try { await t.applyConstraints({ advanced: [{ torch: lit = !lit }] }); } catch {} }; } await v.play(); }
  catch (e) { console.error(e); say('The camera could not start', 'Check camera access in Settings, then try again.'); return; }
  while (on) {
    if (!v.videoWidth || v.readyState < 2 || document.hidden) { await new Promise(r => setTimeout(r, 200)); continue; }
    const W = v.videoWidth, H = v.videoHeight, b = el.getBoundingClientRect(), k = Math.max(b.width / W, b.height / H), q = g.getBoundingClientRect(), X = x => (x - b.left - (b.width - W * k) / 2) / k, Y = y => (y - b.top - (b.height - H * k) / 2) / k, box = [X(q.left), Y(q.top), X(q.right), Y(q.top), X(q.right), Y(q.bottom), X(q.left), Y(q.bottom)];
    let r; try { r = await judge(await createImageBitmap(v), box, pid); } catch (e) { r = { error: e.message }; } if (!on) return;
    const what = side ? 'back' : 'front'; let ok = false;
    if (r.error) { console.error(r.error); say('The condition check could not load', 'Connect to the internet and reopen the app.'); await new Promise(r => setTimeout(r, 1500)); continue; }
    if (!r.found) say(`Line up the ${what} of the card with the frame`, side ? 'The back shows wear best' : name);
    else if (!!side !== r.isBack) say(side ? 'Now flip the card over' : 'Show the front first', side ? 'The back shows wear best' : name);
    else if (!side && r.other && ++wrong < 12) say('This looks like a different card', `Expected ${name}`);
    else if (r.glare > .1) say('Too much glare', 'Tilt the card or move away from the light');
    else if (r.w < 430) say('Move closer', 'Fill the frame with the card');
    else if (last && Math.hypot(r.q[0] - last[0], r.q[1] - last[1]) + Math.hypot(r.q[4] - last[4], r.q[5] - last[5]) > r.w * .05) say('Hold still');
    else if (r.sharp < 5) say('Hold still', 'The picture is blurry');
    else ok = true;
    last = r.q || null; g.classList.toggle('good', ok);
    if (ok) { got[side].push(r); say(`Checking the ${what}…`, 'Hold still'); g.style.setProperty('--p', got[side].length / NEED); if (got[side].length >= NEED) { navigator.vibrate?.(30); g.style.setProperty('--p', 0); g.classList.remove('good'); last = null; if (side) return finish(); side = 1; mark(); } }
    await new Promise(r => setTimeout(r, ok ? 60 : 30));
  }
}
