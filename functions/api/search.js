// Search horses (and former names), sires, dams, dam sires and breeders with SQLite FTS5. Riders are
// shown in the results but are not indexed, so they never match a search.
import { json } from '../../lib/http.js';
import { placingColumns, PUBLIC_SQL } from '../../lib/results.js';
import { siteFor } from '../../lib/sites.js';
import { normaliseName } from '../../lib/names.js';
import { progeny, summary, rollingWindow, stallionFacts } from '../../lib/stallions.js';

const FIELDS = {
  all: '',
  name: '{horse_name former_name}',
  sire: '{sire}',
  dam: '{dam dam_sire}',
  breeder: '{breeder}'
};
const LIMIT = 200;

export function ftsQuery(q, field) {
  const words = (q || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [];
  if (!words.length) return null;
  const cols = FIELDS[field] ?? '';
  return words.slice(0, 8).map(w => `${cols ? cols + ' : ' : ''}"${w}"*`).join(' AND ');
}

export async function onRequestGet({ env, request }) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').slice(0, 100);
  const match = ftsQuery(q, url.searchParams.get('field') || 'all');
  if (!match) return json({ q, total: 0, rows: [] });
  const [rows, count] = await Promise.all([
    env.DB.prepare(`SELECT ${placingColumns(siteFor(env))} FROM placings_fts f
        JOIN placings p ON p.id = f.rowid JOIN classes c ON c.id = p.class_id JOIN events e ON e.id = c.event_id
        LEFT JOIN results r ON r.id = p.result_id
      WHERE placings_fts MATCH ?1 AND ${PUBLIC_SQL}
      ORDER BY f.rank, e.start_date DESC LIMIT ${LIMIT}`).bind(match).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM placings_fts f JOIN placings p ON p.id = f.rowid WHERE placings_fts MATCH ?1 AND ${PUBLIC_SQL}`).bind(match).first()
  ]);
  const sire = url.searchParams.get('field') === 'sire' ? await sireFacts(env, q) : null;
  return json({ q, total: count.n, rows: rows.results, facts: sire ? sire.facts : '', sire_photo: sire ? sire.photo_key : null }, { headers: { 'cache-control': 'public, max-age=60' } });
}

// A sire search (a click on a name in "Sires mentioned most") that finds exactly one sire record: his automatic facts.
async function sireFacts(env, q) {
  const words = normaliseName(String(q).replace(/\s*[([][^)\]]*[)\]]/g, ' ')).split(' ').filter(Boolean).slice(0, 8);
  if (!words.length) return null;
  const { results } = await env.DB.prepare(`SELECT id, name, breed_code, birth_year, death_year, ped_sire, ped_dam, ped_dam_sire, ped_breeder, photo_key FROM sires
    WHERE ${words.map(() => "(' ' || name_normalised || ' ') LIKE ?").join(' AND ')} LIMIT 2`).bind(...words.map(w => `% ${w}%`)).all();
  if (results.length !== 1) return null;
  const sire = results[0];
  return { facts: stallionFacts(sire, summary(await progeny(env.DB, '', rollingWindow(), [sire])), siteFor(env).short), photo_key: sire.photo_key || null };
}
