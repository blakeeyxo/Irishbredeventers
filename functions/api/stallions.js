// The Stallions page: the six listings with their progeny's numbers, and the sires mentioned most,
// all over the same rolling 12 months.
import { json } from '../../lib/http.js';
import { progeny, summary, rollingWindow, topSires, matchSires, mainSire, stallionFacts } from '../../lib/stallions.js';
import { siteFor } from '../../lib/sites.js';

export async function onRequestGet({ env }) {
  const win = rollingWindow();
  const { results } = await env.DB.prepare(`SELECT slot, name, blurb, link, image_key, sire_names, stud_name, stud_fee FROM stallions WHERE name <> '' ORDER BY slot`).all();
  const listings = [];
  for (let slot = 1; slot <= 6; slot++) {
    const s = results.find(x => x.slot === slot);
    if (!s) { listings.push({ slot }); continue; }
    const { sire_names, ...pub } = s;
    const matched = await matchSires(env.DB, sire_names);
    const totals = summary(await progeny(env.DB, sire_names, win, matched));
    const own = await mainSire(env.DB, sire_names, matched);
    // The listing's own photo, else his approved photo (sent in by his owner).
    if (!pub.image_key && own && own.photo_key) pub.image_key = own.photo_key;
    listings.push({ ...pub, totals, facts: stallionFacts(own || { name: pub.name }, totals, siteFor(env).short) });
  }
  return json({ window: win, listings, top: await topSires(env.DB, win, 10) }, { headers: { 'cache-control': 'public, max-age=120' } });
}
