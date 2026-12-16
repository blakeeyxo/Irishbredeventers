// Owner area: the six stallion listings (Stallions – Listing 1 to 6). POST saves one; DELETE empties it.
import { json, bad, str, text } from '../../../lib/http.js';
import { saveImage, savePhoneImage, phoneKeyOf } from '../../../lib/images.js';
import { progeny, summary, rollingWindow, matchSires, topSires, needsChecking } from '../../../lib/stallions.js';

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare('SELECT * FROM stallions ORDER BY slot').all();
  const win = rollingWindow();
  const listings = [];
  const exact = new Set((await env.DB.prepare('SELECT name_normalised FROM sires').all()).results.map(r => r.name_normalised));
  for (let slot = 1; slot <= 6; slot++) {
    const s = results.find(x => x.slot === slot) || { slot };
    // The sire records the names match (so the owner can see "Imperial Heights, Imperial Hights") and the numbers.
    const matched = s.sire_names ? await matchSires(env.DB, s.sire_names) : [];
    listings.push({ ...s, checks: needsChecking(s, exact), matched: matched.map(m => m.name), totals: s.sire_names ? summary(await progeny(env.DB, s.sire_names, win, matched)) : null });
  }
  const sires = (await env.DB.prepare('SELECT name FROM sires ORDER BY name').all()).results.map(r => r.name);
  // The sires mentioned most, so any of them can be put into a listing with one click.
  return json({ window: win, listings, sires, top: await topSires(env.DB, win, 20) });
}

export async function onRequestPost({ env, request }) {
  const form = await request.formData().catch(() => null);
  if (!form) return bad('Bad request');
  const slot = Number(form.get('slot'));
  if (!(slot >= 1 && slot <= 6)) return bad('Choose a listing from 1 to 6.');
  const name = str(form.get('name'), 80);
  if (!name) return bad('Add the stallion name.');
  let link = str(form.get('link'), 500);
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
  if (link) { try { new URL(link); } catch { return bad('That link does not look right.'); } }
  const existing = await env.DB.prepare('SELECT image_key FROM stallions WHERE slot = ?').bind(slot).first();
  let imageKey = null;
  try { imageKey = await saveImage(env, form.get('image'), 'ads'); await savePhoneImage(env, imageKey, form.get('image_phone')); } catch (e) { return bad(e.message); }
  // A photo uploaded here has no recorded permission (only one sent in with the permission box has): it is flagged
  // "Needs checking" until replaced by one that does.
  await env.DB.prepare(`INSERT INTO stallions (slot, name, sire_names, blurb, link, image_key, stud_name, stud_fee, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'))
      ON CONFLICT(slot) DO UPDATE SET name = ?2, sire_names = ?3, blurb = ?4, link = ?5, image_key = IFNULL(?6, image_key),
        photo_permission_at = CASE WHEN ?6 IS NULL THEN photo_permission_at ELSE NULL END, stud_name = ?7, stud_fee = ?8, updated_at = datetime('now')`)
    .bind(slot, name, str(form.get('sire_names'), 300) || name, text(form.get('blurb'), 400), link, imageKey, str(form.get('stud_name'), 120), str(form.get('stud_fee'), 60)).run();
  if (imageKey && existing && existing.image_key) await env.MEDIA.delete([existing.image_key, phoneKeyOf(existing.image_key)]);
  // What was saved, so the owner area can say so plainly: the sires matched and how often they appear.
  const sireNames = str(form.get('sire_names'), 300) || name;
  const win = rollingWindow();
  const matched = await matchSires(env.DB, sireNames);
  const totals = summary(await progeny(env.DB, sireNames, win, matched));
  return json({ ok: true, slot, matched: matched.map(m => m.name), totals, window: win, image_key: imageKey || (existing && existing.image_key) || null });
}

export async function onRequestDelete({ env, request }) {
  const slot = Number(new URL(request.url).searchParams.get('slot'));
  const row = await env.DB.prepare('DELETE FROM stallions WHERE slot = ? RETURNING image_key').bind(slot).first();
  if (row && row.image_key) await env.MEDIA.delete([row.image_key, phoneKeyOf(row.image_key)]);
  return json({ ok: true });
}
