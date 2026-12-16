// Owner area → Stallions → "Sent in by owners". Each site approves or rejects a submission for itself, against its own
// sire records, and sees what the other site decided (the submission is shared). Approving fills only empty pedigree
// fields (a different value needs the owner's choice), puts the photo on the sire record and emails the sender.
// It never puts the stallion in one of the six featured (paid) spaces: that is the separate "feature" action.
import { json, bad, readJson, siteUrl } from '../../../lib/http.js';
import { withShared } from '../../../lib/shared-http.js';
import { siteFor } from '../../../lib/sites.js';
import { phoneKeyOf } from '../../../lib/images.js';
import { matchSires } from '../../../lib/stallions.js';
import { sendEmails, stallionLiveEmail } from '../../../lib/mail.js';
import { listForSite, getSubmission, siteDecision, decide, pedigreePlan, readStallionForm } from '../../../lib/stallion-submissions.js';

const SIRE_COLS = 'id, name, breed_code, birth_year, ped_sire, ped_dam, ped_dam_sire, ped_breeder, death_year, at_stud, stud_where, photo_key, photo_by, photo_permission_at, photo_submission_id';
const extOf = key => (String(key).match(/\.([a-z]+)$/i) || [, 'jpg'])[1];

/** Copies a photo (and its phone crop, when there is one) to a new key in the site's own MEDIA bucket. */
async function copyPhoto(from, fromKey, to, folder) {
  const obj = await from.get(fromKey);
  if (!obj) throw new Error('The photo could not be found.');
  const key = `${folder}/${crypto.randomUUID()}.${extOf(fromKey)}`;
  const type = obj.httpMetadata && obj.httpMetadata.contentType;
  await to.put(key, await obj.arrayBuffer(), { httpMetadata: { contentType: type } });
  const phone = await from.get(phoneKeyOf(fromKey));
  if (phone) await to.put(phoneKeyOf(key), await phone.arrayBuffer(), { httpMetadata: { contentType: type } });
  return key;
}

export const onRequestGet = ({ env, request }) => withShared(env, async db => {
  const url = new URL(request.url);
  // The photo of a submission, for the owner only (no public route serves stallion-submissions/).
  const photo = url.searchParams.get('photo');
  if (photo) {
    if (!/^stallion-submissions\/[\w-]+\.(jpg|png|webp)$/.test(photo)) return bad('Not found', 404);
    const obj = await env.LISTING_MEDIA.get(photo);
    if (!obj) return bad('Not found', 404);
    const headers = new Headers({ 'cache-control': 'private, max-age=300' });
    obj.writeHttpMetadata(headers);
    return new Response(obj.body, { headers });
  }
  const site = siteFor(env).id;
  const status = ['pending', 'approved', 'rejected'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'pending';
  const rows = await listForSite(db, site, status);
  const out = [];
  for (const r of rows) {
    // The sire records the name matches; the owner chooses when there is none or more than one.
    const candidates = await matchSires(env.DB, r.name);
    const chosen = r.sire_id ? await env.DB.prepare(`SELECT ${SIRE_COLS} FROM sires WHERE id = ?`).bind(r.sire_id).first() : null;
    const one = candidates.length === 1 ? await env.DB.prepare(`SELECT ${SIRE_COLS} FROM sires WHERE id = ?`).bind(candidates[0].id).first() : null;
    // record: the matched sire record (kept apart from r.sire, the sire's sire as sent in).
    out.push({ ...r, candidates, record: chosen || one, plan: (chosen || one) ? pedigreePlan(chosen || one, r) : null });
  }
  const counts = {};
  for (const s of ['pending', 'approved', 'rejected']) {
    counts[s] = (await db.prepare('SELECT COUNT(*) AS n FROM stallion_submission_site WHERE site = ? AND status = ?').bind(site, s).first()).n;
  }
  // Sires with an approved photo, so one can be taken down if permission is withdrawn.
  const photos = (await env.DB.prepare('SELECT id, name, photo_key, photo_by, photo_permission_at, photo_submission_id FROM sires WHERE photo_key IS NOT NULL ORDER BY name').all()).results;
  const featured = (await env.DB.prepare("SELECT slot, name FROM stallions WHERE name <> '' ORDER BY slot").all()).results;
  return json({ status, submissions: out, counts, photos, featured });
});

export const onRequestPost = ({ env, request, data }) => withShared(env, async db => {
  const b = await readJson(request);
  if (!b) return bad('Bad request');
  const site = siteFor(env);
  const user = data && data.user ? data.user.email : '';

  if (b.action === 'remove_photo') {
    // Permission withdrawn: the photo and its phone crop are deleted, from the sire and from any featured listing
    // that was filled from the same submission.
    const sire = await env.DB.prepare(`SELECT ${SIRE_COLS} FROM sires WHERE id = ?`).bind(Number(b.sire_id)).first();
    if (!sire || !sire.photo_key) return bad('That stallion has no approved photo.');
    await env.MEDIA.delete([sire.photo_key, phoneKeyOf(sire.photo_key)]);
    await env.DB.prepare(`UPDATE sires SET photo_key = NULL, photo_permission = '', photo_permission_at = NULL, photo_by = '', photo_submission_id = NULL WHERE id = ?`).bind(sire.id).run();
    let listings = 0;
    if (sire.photo_submission_id) {
      const { results } = await env.DB.prepare('SELECT slot, image_key FROM stallions WHERE submission_id = ? AND image_key IS NOT NULL').bind(sire.photo_submission_id).all();
      for (const l of results) {
        await env.MEDIA.delete([l.image_key, phoneKeyOf(l.image_key)]);
        await env.DB.prepare('UPDATE stallions SET image_key = NULL, photo_permission_at = NULL WHERE slot = ?').bind(l.slot).run();
        listings++;
      }
    }
    return json({ ok: true, listings });
  }

  const id = Number(b.id);
  const sub = Number.isInteger(id) ? await getSubmission(db, id) : null;
  const mine = sub ? await siteDecision(db, id, site.id) : null;
  if (!sub || !mine) return bad('That submission could not be found.', 404);

  if (b.action === 'reject') {
    await decide(db, id, site.id, { status: 'rejected', user, note: b.note });
    return json({ ok: true });
  }

  if (b.action === 'approve') {
    if (mine.status === 'approved') return bad('Already approved on this site.');
    // "Edit then approve": the corrected details are saved on the shared submission first (the other site sees them).
    if (b.edits && typeof b.edits === 'object') {
      const { values, errors } = readStallionForm({ ...sub, ...b.edits, foaled_year: b.edits.foaled_year ?? sub.foaled_year ?? '',
        death_year: b.edits.death_year ?? sub.death_year ?? '', at_stud: b.edits.at_stud ?? sub.at_stud ?? '', stud_where: b.edits.stud_where ?? sub.stud_where ?? '', permission: 'on' });
      const bad1 = errors.filter(e => !/photographer|your name|email/i.test(e));
      if (bad1.length) return bad(bad1.join(' '));
      await db.prepare(`UPDATE stallion_submission SET name = ?, studbook = ?, foaled_year = ?, sire = ?, dam = ?, dam_sire = ?, breeder = ?, about = ?,
          stud_name = ?, website = ?, stud_fee = ?, at_stud = ?, stud_where = ?, death_year = ? WHERE id = ?`).bind(values.name, values.studbook, values.foaled_year, values.sire, values.dam,
        values.dam_sire, values.breeder, values.about, values.stud_name, values.website, values.stud_fee, values.at_stud, values.stud_where, values.death_year, id).run();
      Object.assign(sub, { name: values.name, studbook: values.studbook, foaled_year: values.foaled_year, sire: values.sire, dam: values.dam,
        dam_sire: values.dam_sire, breeder: values.breeder, about: values.about, stud_name: values.stud_name, website: values.website, stud_fee: values.stud_fee,
        at_stud: values.at_stud, stud_where: values.stud_where, death_year: values.death_year });
    }
    // Which of this site's sire records it is for: the owner's choice, never a guess.
    let sireId = Number(b.sire_id);
    if (!(Number.isInteger(sireId) && sireId > 0) && b.sire_name) {
      // Typed by the owner: it must be exactly one sire's name as it is in the results.
      const { results } = await env.DB.prepare('SELECT id FROM sires WHERE name = ? COLLATE NOCASE LIMIT 2').bind(String(b.sire_name).trim()).all();
      if (results.length !== 1) return bad(`No stallion in the results is called exactly "${String(b.sire_name).trim()}". Pick one from the list.`);
      sireId = results[0].id;
    }
    const sire = Number.isInteger(sireId) && sireId > 0 ? await env.DB.prepare(`SELECT ${SIRE_COLS} FROM sires WHERE id = ?`).bind(sireId).first() : null;
    if (!sire) return bad('Choose which stallion in the results this is.');
    const plan = pedigreePlan(sire, sub, b.choices || {});
    if (plan.missing.length) return json({ needsChoice: plan.conflicts }, { status: 409 });
    if (sire.photo_key && sire.photo_submission_id !== id && !b.replace_photo) return json({ photoExists: true, sire: sire.name }, { status: 409 });
    const photoKey = await copyPhoto(env.LISTING_MEDIA, sub.photo_key, env.MEDIA, 'sires');
    const sets = Object.keys(plan.fill).map(c => `${c} = ?`);
    const vals = Object.values(plan.fill);
    if (!sire.breed_code && sub.studbook) { sets.push('breed_code = ?'); vals.push(sub.studbook); }
    await env.DB.prepare(`UPDATE sires SET ${[...sets, 'photo_key = ?', 'photo_permission = ?', 'photo_permission_at = ?', 'photo_by = ?', 'photo_submission_id = ?'].join(', ')} WHERE id = ?`)
      .bind(...vals, photoKey, sub.permission_text, sub.permission_at, sub.photographer, id, sire.id).run();
    if (sire.photo_key) await env.MEDIA.delete([sire.photo_key, phoneKeyOf(sire.photo_key)]); // replaced, as the owner chose
    await decide(db, id, site.id, { status: 'approved', sireId: sire.id, sireName: sire.name, user });
    const url = `${siteUrl(env, request)}/search?${new URLSearchParams({ q: sire.name, field: 'sire' })}`;
    let emailed = false;
    try { emailed = !(await sendEmails(env, [stallionLiveEmail(site, sub.contact_email, sire.name, url)])).skipped; } catch (e) { console.error('stallion live email failed', e); }
    return json({ ok: true, sire: sire.name, filled: Object.keys(plan.fill), emailed });
  }

  if (b.action === 'feature') {
    // A separate step: the six featured spaces are paid, so approving never fills one.
    if (mine.status !== 'approved' || !mine.sire_id) return bad('Approve it first.');
    const slot = Number(b.slot);
    if (!(slot >= 1 && slot <= 6)) return bad('Choose a space from 1 to 6.');
    const existing = await env.DB.prepare('SELECT name, image_key FROM stallions WHERE slot = ?').bind(slot).first();
    if (existing && existing.name && !b.replace) return json({ occupied: existing.name }, { status: 409 });
    const sire = await env.DB.prepare(`SELECT ${SIRE_COLS} FROM sires WHERE id = ?`).bind(mine.sire_id).first();
    if (!sire) return bad('That stallion is no longer in the results.');
    const imageKey = sire.photo_key ? await copyPhoto(env.MEDIA, sire.photo_key, env.MEDIA, 'ads') : null;
    await env.DB.prepare(`INSERT INTO stallions (slot, name, sire_names, blurb, link, image_key, stud_name, stud_fee, photo_permission_at, submission_id, updated_at)
        VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))
      ON CONFLICT(slot) DO UPDATE SET name = ?2, sire_names = ?2, blurb = ?3, link = ?4, image_key = ?5, stud_name = ?6, stud_fee = ?7,
        photo_permission_at = ?8, submission_id = ?9, updated_at = datetime('now')`)
      .bind(slot, sire.name, sub.about, sub.website, imageKey, sub.stud_name, sub.stud_fee, imageKey ? sub.permission_at : null, id).run();
    if (existing && existing.image_key) await env.MEDIA.delete([existing.image_key, phoneKeyOf(existing.image_key)]);
    return json({ ok: true, slot, name: sire.name });
  }
  return bad('Unknown action');
});

