/* Looks a cert number up with PSA. The free account allows 100 a day, so answers are kept for a month and calls are counted. */
const KEEP = 30 * 864e5, MISS = 864e5, DAY = 90;
export async function cert(no, env) {
  if (!/^\d{7,10}$/.test(no)) return [404];
  const db = env.DB, now = Date.now(), had = await db.prepare('SELECT data, at FROM certs WHERE no = ?').bind(no).first(), old = had && JSON.parse(had.data);
  if (had && now - had.at < (old.found ? KEEP : MISS)) return [200, old]; if (!env.PSA_KEY) return old ? [200, old] : [503];
  let j; const day = 'psa ' + new Date(now).toISOString().slice(0, 10);
  try {
    const n = await db.prepare('INSERT INTO calls (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1 RETURNING n').bind(day).first(); if (n.n > DAY) throw Error('PSA budget used up');
    const r = await fetch(`${env.PSA_URL || 'https://api.psacard.com'}/publicapi/cert/GetByCertNumber/${no}`, { headers: { authorization: 'bearer ' + env.PSA_KEY, accept: 'application/json', 'user-agent': 'card-scanner/1.0' }, signal: AbortSignal.timeout(9000) });
    if (!r.ok && r.status !== 404) throw Error(`PSA ${r.status} ${r.headers.get('server') || ''} ${(await r.text()).replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]+>|\s+/g, ' ').trim().slice(0, 200)}`); j = r.status === 404 ? {} : await r.json(); if (!j.PSACert && j.IsValidRequest === false && !/no data|not found/i.test(j.ServerMessage || '')) throw Error('PSA refused the request');
  } catch (e) { console.error(e.message); return old ? [200, old] : [503]; }
  const c = j.PSACert, s = v => typeof v === 'string' ? v.slice(0, 80) : '', n = v => Number.isInteger(+v) && +v >= 0 && v != null && v !== '' ? +v : null, g = c && String(c.CardGrade || c.GradeDescription || '').match(/(\d{1,2}(?:\.5)?)\s*$/);
  const out = c && String(c.CertNumber).replace(/^0+/, '') === no.replace(/^0+/, '') ? { found: 1, grade: g ? +g[1] : null, label: s(c.CardGrade || c.GradeDescription), year: s(c.Year), brand: s(c.Brand), subject: s(c.Subject), number: s(c.CardNumber), variety: s(c.Variety), pop: n(c.TotalPopulation), higher: n(c.PopulationHigher) } : { found: 0 };
  await db.prepare('INSERT INTO certs (no, data, at) VALUES (?, ?, ?) ON CONFLICT (no) DO UPDATE SET data = excluded.data, at = excluded.at').bind(no, JSON.stringify(out), now).run();
  return [200, out];
}
