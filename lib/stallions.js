// Stallion listings and their progeny, pulled from the breeding records (sires → horses → results).
// Every count uses the same rolling window: the current month and the eleven before it, worked out from
// today's date, so it moves forward by itself at the start of each month.
import { normaliseName, editDistance } from './names.js';
import { PUBLIC_SQL } from './results.js';

// A sire name as typed in the owner area, reduced to how it is stored: no breed or [TIH] codes, any case or
// spacing. "Imperial Heights (ISH)[TIH]" → "imperial heights".
export const sireCore = name => normaliseName(String(name || '').replace(/\s*[([][^)\]]*[)\]]/g, ' '));
export const sireKeys = names => [...new Set(String(names || '').split(',').map(sireCore).filter(Boolean))];

// How far a spelling may be from the name typed and still count: typos in the articles ("Imperial Hights",
// "Cruising Micky Finn") are filed as their own sire records. Short names must match exactly.
const allowedTypos = compact => (compact.length >= 14 ? 2 : compact.length >= 8 ? 1 : 0);

/**
 * Every sire record that matches the listing's names: the same name, the same with spaces or punctuation
 * different, or a small typo away. Returns [{ id, name }].
 */
export async function matchSires(db, sireNames) {
  const keys = sireKeys(sireNames);
  if (!keys.length) return [];
  const { results: all } = await db.prepare('SELECT id, name, name_normalised FROM sires').all();
  return matchAmong(all, sireNames);
}

/** The same matching against a list of sires already loaded: [{ id, name, name_normalised }]. */
export function matchAmong(all, sireNames) {
  const keys = sireKeys(sireNames);
  const out = new Map();
  for (const key of keys) {
    const ck = key.replace(/ /g, ''), max = allowedTypos(ck);
    for (const s of all) {
      const cs = String(s.name_normalised || '').replace(/ /g, '');
      if (!cs) continue;
      if (cs === ck || (max && editDistance(cs, ck, max) <= max)) out.set(s.id, { id: s.id, name: s.name });
    }
  }
  return [...out.values()];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');

/**
 * The last 12 months as of `now`: { start: '2025-11-01', end: '2026-10-31', label: 'Last 12 months (Nov 2025 – Oct 2026)' }.
 * A result counts when its event starts on or between start and end.
 */
export function rollingWindow(now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth(); // 0-based
  const startY = m >= 11 ? y : y - 1, startM = (m + 1) % 12; // eleven months back
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return {
    start: `${startY}-${pad(startM + 1)}-01`,
    end: `${y}-${pad(m + 1)}-${pad(lastDay)}`,
    label: `Last 12 months (${MONTHS[startM]} ${startY} – ${MONTHS[m]} ${y})`
  };
}

/** Every result in the window for horses by any of the matching sires, newest first. */
export async function progeny(db, sireNames, win = rollingWindow(), sires = null) {
  const ids = (sires || await matchSires(db, sireNames)).map(s => s.id);
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(', ');
  const { results } = await db.prepare(`SELECT h.id AS horse_id, h.name AS horse, h.birth_year, h.sex, d.name AS dam,
      r.placing, r.class_name, r.verified, e.name AS event_name, e.date_text, e.start_date, e.country, e.season, p.id AS placing_id
    FROM results r JOIN horses h ON h.id = r.horse_id JOIN sires s ON s.id = h.sire_id
      JOIN events e ON e.id = r.event_id LEFT JOIN dams d ON d.id = h.dam_id LEFT JOIN placings p ON p.result_id = r.id
    WHERE s.id IN (${marks}) AND e.start_date BETWEEN ? AND ? AND ${PUBLIC_SQL}
    ORDER BY e.start_date DESC, r.placing LIMIT 3000`).bind(...ids, win.start, win.end).all();
  return results;
}

/** Headline numbers: mentions are every appearance in the results (every placing, not only wins). */
export function summary(rows) {
  return {
    mentions: rows.length,
    horses: new Set(rows.map(r => r.horse_id)).size,
    wins: rows.filter(r => r.placing === 1).length,
    top3: rows.filter(r => r.placing && r.placing <= 3).length
  };
}

/** The sires mentioned most in the window: every appearance of a sire's progeny in the results. */
export async function topSires(db, win = rollingWindow(), limit = 10) {
  const { results } = await db.prepare(`SELECT s.name, COUNT(*) AS mentions, COUNT(DISTINCT h.id) AS horses,
      SUM(r.placing = 1) AS wins, SUM(r.placing BETWEEN 1 AND 3) AS top3
    FROM results r JOIN horses h ON h.id = r.horse_id JOIN sires s ON s.id = h.sire_id JOIN events e ON e.id = r.event_id
      LEFT JOIN placings p ON p.result_id = r.id
    WHERE e.start_date BETWEEN ? AND ? AND ${PUBLIC_SQL} AND s.name_normalised NOT IN ('', 'unknown', 'sire unknown')
    GROUP BY s.id ORDER BY mentions DESC, wins DESC, s.name LIMIT ?`).bind(win.start, win.end, limit).all();
  return results;
}

/**
 * The listing's main sire record: of the records its names match, the one spelled like the first name given, else
 * the first match. The stallion page's pedigree, its facts and the owner area all use this same record.
 */
export async function mainSire(db, sireNames, matched = null) {
  const all = matched || await matchSires(db, sireNames);
  const first = sireKeys(sireNames)[0];
  const main = all.find(m => String(m.name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === first) || all[0];
  return main ? db.prepare('SELECT id, name, breed_code, birth_year, death_year, ped_sire, ped_dam, ped_dam_sire, ped_breeder, photo_key FROM sires WHERE id = ?').bind(main.id).first() : null;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The automatic facts about a stallion, from our own records only: a fixed sentence, never guessed. A part whose fact
 * is missing is left out; with no results in the window the second sentence is left out.
 *   "Sligo Candy Boy (ISH), foaled 2009, by Balou du Rouet out of X (by Y). Bred by Z. In the last 12 months, 57 of
 *    his progeny made 197 appearances in the IBER results, including 28 wins."
 * sire: { name, breed_code, birth_year, ped_sire, ped_dam, ped_dam_sire, ped_breeder }; totals: summary(); short: IBER/IBSR.
 */
export function stallionFacts(sire, totals, short) {
  if (!sire || !sire.name) return '';
  const t = s => String(s || '').trim();
  let first = t(sire.name) + (t(sire.breed_code) ? ` (${t(sire.breed_code)})` : '');
  if (Number(sire.birth_year)) first += `, foaled ${Number(sire.birth_year)}`;
  if (Number(sire.death_year)) first += `, died ${Number(sire.death_year)}`; // an end date only: never whether he's at stud
  if (t(sire.ped_sire)) first += `, by ${t(sire.ped_sire)}`;
  if (t(sire.ped_dam)) first += `${t(sire.ped_sire) ? '' : ','} out of ${t(sire.ped_dam)}${t(sire.ped_dam_sire) ? ` (by ${t(sire.ped_dam_sire)})` : ''}`;
  const out = [`${first}.`];
  if (t(sire.ped_breeder)) out.push(`Bred by ${t(sire.ped_breeder)}.`);
  // Only the name (and studbook) known, and no results: nothing worth saying.
  if (first === t(sire.name) + (t(sire.breed_code) ? ` (${t(sire.breed_code)})` : '') && out.length === 1 && !(totals && totals.mentions)) return '';
  if (totals && totals.mentions) {
    out.push(`In the last 12 months, ${totals.horses} of his progeny made ${plural(totals.mentions, 'appearance')} in the ${short} results`
      + (totals.wins ? `, including ${plural(totals.wins, 'win')}.` : '.'));
  }
  return out.join(' ');
}

/**
 * Owner area only: what to check on one of the six listings. Nothing is changed; each item is a short note.
 * listing: the stallions row; exactNames: a Set of every sire's name_normalised in the results.
 */
export const BLURB_MAX = 400;
export function needsChecking(listing, exactNames) {
  const out = [];
  if (!listing || !listing.name) return out;
  if (listing.image_key && !listing.photo_permission_at) out.push('The photo has no recorded permission.');
  if (/we currently have photos|produced in total/i.test(listing.blurb || '')) out.push('The description looks copied from a horse database.');
  if (String(listing.blurb || '').length >= BLURB_MAX) out.push(`The description was cut off at ${BLURB_MAX} characters.`);
  const keys = sireKeys(listing.sire_names || listing.name);
  const off = keys.filter(k => !exactNames.has(k));
  if (off.length) out.push(`Not spelled exactly as a sire in the results: ${off.join(', ')}.`);
  return out;
}
