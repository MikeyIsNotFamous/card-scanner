/* Sold prices by grade and condition, from PokeInvest (credit shown in the app). The free key allows 1,000 calls a month,
   so every answer is kept for two weeks and the calls are counted. */
const KEEP = 14 * 864e5, MONTH = 950, DAY = 250, KIND = { reverse: /reverse/i, first: /1st|first/i };
export async function sold(id, kind, env) {
  if (!/^[1-9]\d{0,8}$/.test(id) || (kind && !KIND[kind])) return [404];
  const db = env.DB, key = id + (kind ? ':' + kind : ''), now = Date.now(), had = await db.prepare('SELECT data, at FROM sold WHERE key = ?').bind(key).first();
  const old = () => had ? [200, { ...JSON.parse(had.data), at: had.at }] : [503];
  if (had && now - had.at < KEEP) return old(); if (!env.PRICE_KEY) return old();
  const ask = async card => {
    const day = new Date(now).toISOString().slice(0, 10), used = await db.prepare('SELECT COALESCE(SUM(n), 0) AS m, COALESCE(SUM(CASE WHEN day = ?1 THEN n END), 0) AS d FROM calls WHERE day LIKE ?2').bind(day, day.slice(0, 7) + '%').first();
    if (used.m >= MONTH || used.d >= DAY) throw Error('price budget used up');
    await db.prepare('INSERT INTO calls (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1').bind(day).run();
    const r = await fetch(`${env.PRICE_URL || 'https://www.pokeinvest.io'}/api/prices/${card}`, { headers: { 'x-api-key': env.PRICE_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
    if (r.status === 404) return null; if (!r.ok) throw Error('price source ' + r.status); return r.json();
  };
  let j, other = 0;
  try {
    j = await ask(id);
    if (j && kind) { const p = (j.other_printings || []).find(p => KIND[kind].test(p.name) && /^pi_\d+$/.test(p.pokeinvest_id)); if (p) j = await ask(p.pokeinvest_id); else if (!KIND[kind].test(j.name)) other = 1; }
  } catch (e) { console.error(e.message); return old(); }
  const ok = v => typeof v === 'number' && v > 0 && v < 1e8, g = {}, c = j?.ungraded?.by_condition || {}, out = { g, c: ['near_mint', 'lightly_played', 'moderately_played', 'heavily_played'].map(k => ok(c[k]?.median_usd) ? c[k].median_usd : null) };
  for (const x of j?.graded || []) if (ok(x.median_usd) && /^[A-Z]{2,4}$/.test(x.grader) && /^\d{1,2}(\.5)?$/.test(x.grade)) g[`${x.grader} ${+x.grade}`] = [x.median_usd, x.sales | 0, x.window_days | 0, x.basis === 'last' ? 1 : 0];
  if (other) { out.g = {}; out.c = [null, null, null, null]; }
  if (typeof j?.page_url === 'string' && j.page_url.startsWith('https://www.pokeinvest.io/')) out.url = j.page_url;
  await db.prepare('INSERT INTO sold (key, data, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data, at = excluded.at').bind(key, JSON.stringify(out), now).run();
  return [200, { ...out, at: now }];
}
