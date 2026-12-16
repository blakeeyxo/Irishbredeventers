/*
 * "Send us your stallion": a stallion's owner sends a photo and stud details through the form on either site.
 * Sent in once for both sites (shared database, migrations-shared/0012): each site checks it against its own sire
 * records and approves or rejects it for itself, seeing what the other site decided. Contact details stay private.
 */

const clean = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isEmail = v => /^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$/.test(v);

// The exact words of the permission box. Saved with each submission, with the time it was ticked.
export const PERMISSION = 'I own this photo or have the photographer\'s permission for it to be shown on iber.ie, ibsr.ie and the Irish Bred Results Facebook page.';
export const ABOUT_MAX = 300;
export const SITE_IDS = ['iber', 'ibsr'];
// Pedigree fields filled on a site's sire record when a submission is approved: submission field → sire column.
export const PEDIGREE = [['foaled_year', 'birth_year'], ['sire', 'ped_sire'], ['dam', 'ped_dam'], ['dam_sire', 'ped_dam_sire'], ['breeder', 'ped_breeder'],
  ['death_year', 'death_year'], ['at_stud', 'at_stud'], ['stud_where', 'stud_where']];
// "Is he standing at stud?" and where: kept for the owner area only. The year he died (if he has) shows on his
// profile as an end date.
export const AT_STUD = { standing: 'Standing at stud', frozen: 'Not standing, frozen semen available', unavailable: 'Not standing, unavailable' };

/** Form fields → { values, errors }. Every rule is checked here, never only in the browser. */
export function readStallionForm(f) {
  const errors = [];
  const thisYear = new Date().getUTCFullYear();
  const year = clean(f.foaled_year, 4);
  let website = clean(f.website, 300);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  const about = String(f.about ?? '').replace(/\r\n/g, '\n').trim();
  const died = clean(f.death_year, 4);
  const values = {
    name: clean(f.name, 80),
    studbook: clean(f.studbook, 20).toUpperCase(),
    foaled_year: /^\d{4}$/.test(year) && Number(year) >= thisYear - 40 && Number(year) <= thisYear ? Number(year) : null,
    sire: clean(f.sire, 80), dam: clean(f.dam, 80), dam_sire: clean(f.dam_sire, 80), breeder: clean(f.breeder, 120),
    photographer: clean(f.photographer, 120),
    about,
    stud_name: clean(f.stud_name, 120), website, stud_fee: clean(f.stud_fee, 60),
    at_stud: AT_STUD[clean(f.at_stud)] ? clean(f.at_stud) : '',
    stud_where: clean(f.stud_where, 160),
    death_year: /^\d{4}$/.test(died) && Number(died) >= thisYear - 60 && Number(died) <= thisYear ? Number(died) : null,
    wants_featured: ['on', '1', 'true'].includes(String(f.wants_featured)) ? 1 : 0,
    contact_name: clean(f.contact_name, 80), contact_email: clean(f.contact_email, 200).toLowerCase(), contact_phone: clean(f.contact_phone, 40)
  };
  if (!values.name) errors.push('Add the stallion\'s name.');
  if (year && !values.foaled_year) errors.push('The year foaled doesn\'t look right.');
  if (!values.photographer) errors.push('Add the photographer\'s name.');
  if (!values.at_stud) errors.push('Say whether he is standing at stud.');
  if (values.at_stud === 'standing' && !values.stud_where) errors.push('Say where he is standing.');
  if (values.at_stud === 'frozen' && !values.stud_where) errors.push('Say where the frozen semen is available.');
  if (values.at_stud === 'unavailable') values.stud_where = '';
  // The year he died is optional, and only when he isn't standing.
  if (values.at_stud === 'standing') values.death_year = null;
  if (died && !values.death_year && values.at_stud !== 'standing') errors.push('The year he died doesn\'t look right.');
  if (values.death_year && values.foaled_year && values.death_year < values.foaled_year) errors.push('The year he died is before the year he was foaled.');
  if (about.length > ABOUT_MAX) errors.push(`"About him" is ${about.length} characters; keep it to ${ABOUT_MAX}.`);
  if (website) { try { const u = new URL(website); if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw 0; } catch { errors.push('The website address doesn\'t look right.'); } }
  if (!values.contact_name) errors.push('Add your name.');
  if (!isEmail(values.contact_email)) errors.push('Add an email address we can reach you on.');
  if (!['on', '1', 'true'].includes(String(f.permission))) errors.push('Tick the box to confirm you own the photo or have permission to share it.');
  return { values, errors };
}

/** Saves a submission, waiting on both sites. Returns its id. */
export async function saveStallionSubmission(db, site, v, photoKey, at = new Date().toISOString()) {
  const row = await db.prepare(`INSERT INTO stallion_submission (site, name, studbook, foaled_year, sire, dam, dam_sire, breeder, photo_key, photographer,
      about, stud_name, website, stud_fee, wants_featured, contact_name, contact_email, contact_phone, permission_text, permission_at, at_stud, stud_where, death_year)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(site, v.name, v.studbook, v.foaled_year, v.sire, v.dam, v.dam_sire,
    v.breeder, photoKey, v.photographer, v.about, v.stud_name, v.website, v.stud_fee, v.wants_featured, v.contact_name, v.contact_email, v.contact_phone,
    PERMISSION, at, v.at_stud, v.stud_where, v.death_year).first();
  await db.batch(SITE_IDS.map(s => db.prepare('INSERT INTO stallion_submission_site (submission_id, site) VALUES (?, ?)').bind(row.id, s)));
  return row.id;
}

/**
 * For one site's owner area: submissions with this site's own decision and, as a cross-check, the other site's.
 * status: 'pending' | 'approved' | 'rejected' (this site's decision).
 */
export async function listForSite(db, site, status = 'pending') {
  const { results } = await db.prepare(`SELECT s.*, mine.status, mine.sire_id, mine.sire_name, mine.decided_at, mine.note,
      other.site AS other_site, other.status AS other_status, other.sire_name AS other_sire_name, other.decided_at AS other_decided_at
    FROM stallion_submission s
      JOIN stallion_submission_site mine ON mine.submission_id = s.id AND mine.site = ?1
      LEFT JOIN stallion_submission_site other ON other.submission_id = s.id AND other.site <> ?1
    WHERE mine.status = ?2 ORDER BY s.created_at DESC, s.id DESC LIMIT 200`).bind(site, status).all();
  return results;
}

export async function countPending(db, site) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM stallion_submission_site WHERE site = ? AND status = 'pending'").bind(site).first();
  return r ? r.n : 0;
}

export const getSubmission = (db, id) => db.prepare('SELECT * FROM stallion_submission WHERE id = ?').bind(id).first();
export const siteDecision = (db, id, site) => db.prepare('SELECT * FROM stallion_submission_site WHERE submission_id = ? AND site = ?').bind(id, site).first();

export async function decide(db, id, site, { status, sireId = null, sireName = '', user = '', note = '' }) {
  await db.prepare(`UPDATE stallion_submission_site SET status = ?, sire_id = ?, sire_name = ?, decided_by = ?, decided_at = datetime('now'), note = ?
    WHERE submission_id = ? AND site = ?`).bind(status, sireId, sireName, user, clean(note, 500), id, site).run();
}

const same = (a, b) => String(a ?? '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * What approving would do to the site's sire record: fill each empty pedigree field from the submission; where both
 * have a value and they differ, it is a conflict the owner must choose ('ours' or 'theirs'). Never overwrites
 * without a choice. → { fill: { column: value }, conflicts: [{ field, column, ours, theirs }], missing: [fields] }
 */
export function pedigreePlan(sire, sub, choices = {}) {
  const fill = {}, conflicts = [], missing = [];
  for (const [field, column] of PEDIGREE) {
    const theirs = sub[field], ours = sire[column];
    if (theirs === null || theirs === undefined || theirs === '') continue;
    if (ours === null || ours === undefined || ours === '') { fill[column] = theirs; continue; }
    if (same(ours, theirs)) continue;
    conflicts.push({ field, column, ours, theirs });
    if (choices[field] === 'theirs') fill[column] = theirs;
    else if (choices[field] !== 'ours') missing.push(field);
  }
  return { fill, conflicts, missing };
}
