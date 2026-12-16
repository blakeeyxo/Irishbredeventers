// One stallion listing and every result of its progeny in the rolling 12 months (the page builds the
// breakdown from these rows).
import { json, bad } from '../../../lib/http.js';
import { progeny, summary, rollingWindow, mainSire, stallionFacts } from '../../../lib/stallions.js';
import { siteFor } from '../../../lib/sites.js';

export async function onRequestGet({ env, params }) {
  const slot = Number(params.slot);
  if (!(slot >= 1 && slot <= 6)) return bad('Not found', 404);
  const s = await env.DB.prepare(`SELECT slot, name, blurb, link, image_key, sire_names, stud_name, stud_fee FROM stallions WHERE slot = ? AND name <> ''`).bind(slot).first();
  if (!s) return bad('Not found', 404);
  const win = rollingWindow();
  const rows = await progeny(env.DB, s.sire_names, win);
  const { sire_names, ...pub } = s;
  // His own breeding and the automatic facts, from the main sire record (Breeding records in the owner area).
  const own = await mainSire(env.DB, sire_names);
  const totals = summary(rows);
  const pedigree = own && (own.ped_sire || own.ped_dam || own.ped_dam_sire || own.ped_breeder || own.birth_year)
    ? { foaled: own.birth_year, sire: own.ped_sire, dam: own.ped_dam, dam_sire: own.ped_dam_sire, breeder: own.ped_breeder } : null;
  if (!pub.image_key && own && own.photo_key) pub.image_key = own.photo_key;
  const facts = stallionFacts(own || { name: pub.name }, totals, siteFor(env).short);
  return json({ stallion: pub, facts, pedigree, window: win, totals, rows }, { headers: { 'cache-control': 'public, max-age=120' } });
}
