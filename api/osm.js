// AquaSearcher map-data helper: fetches OpenStreetMap data on the server.
// v2 (Dec 2026): asks several Overpass servers at once (staggered by 1.5 s) and
// uses the first good answer, so one busy server can no longer eat the whole
// time budget. Answers that are really errors (Overpass "runtime error" remarks)
// are never cached. Good answers are cached by Vercel for a week.
export const config = { maxDuration: 60 };
const SERVERS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter'
];
const UA = 'AquaSearcher/1.0 (+https://aquasearcher.com; missing-person water search)';

async function ask(u, q, ms, signal) {
  const opt = {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(q),
    signal: AbortSignal.any([signal, AbortSignal.timeout(ms)])
  };
  const r = await fetch(u, opt);
  const txt = await r.text();
  const host = u.replace('https://', '').split('/')[0];
  if (!r.ok) throw Error(host + ': HTTP ' + r.status + ' ' + txt.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 100));
  if (!txt.trim().startsWith('{')) { const m = txt.match(/<strong[^>]*>Error<\/strong>:?([\s\S]{0,200})/); throw Error(host + ': ' + (m ? 'Overpass error:' + m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') : 'not JSON')); }
  let j; try { j = JSON.parse(txt); } catch (e) { throw Error(host + ': broken JSON'); }
  if (j.remark && /runtime error|timed out|out of memory/i.test(j.remark)) throw Error(host + ': ' + j.remark.slice(0, 120));
  if (!Array.isArray(j.elements)) throw Error(host + ': no elements');
  return { txt, u };
}

export default async function handler(req, res) {
  const q = String((req.query && req.query.q) || '');
  if (!q.startsWith('[out:json]') || q.length > 20000) { res.status(400).json({ error: 'bad query' }); return; }
  const stop = new AbortController(), errors = [];
  const deadline = Date.now() + 56000;
  const tries = SERVERS.map((u, i) => new Promise((resolve, reject) => {
    setTimeout(async () => {
      if (stop.signal.aborted) return reject(Error('not needed'));
      const left = deadline - Date.now();
      if (left < 4000) return reject(Error(u + ': no time left'));
      try { resolve(await ask(u, q, Math.min(50000, left), stop.signal)); }
      catch (e) { errors.push(e.name === 'TimeoutError' ? u.replace('https://', '').split('/')[0] + ': timed out' : e.message); reject(e); }
    }, i * 1500);
  }));
  try {
    const win = await Promise.any(tries);
    stop.abort();
    res.setHeader('Cache-Control', 'public, s-maxage=604800, stale-while-revalidate=86400');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-AquaSearcher-Source', win.u);
    res.status(200).send(win.txt);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'All map servers failed', details: errors });
  }
}
