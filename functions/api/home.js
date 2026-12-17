// Home page: the first-placed horses from the latest week (the upload holding the most recent event that has a winner
// on the site), and the top news article as the commentary. A gap in the breeding (OIO / UNK) doesn't stop a winner
// showing. When the newest upload has no winners to show yet, the most recent one that does fills the space: never blank.
import { json } from '../../lib/http.js';
import { placingColumns, PLACING_JOIN, PLACING_ORDER, PUBLIC_SQL } from '../../lib/results.js';
import { siteFor } from '../../lib/sites.js';

export async function onRequestGet({ env }) {
  const db = env.DB;
  const [headline, latest] = await Promise.all([
    db.prepare('SELECT id, title, snippet, published_at FROM news ORDER BY sort_order ASC, published_at DESC, id DESC LIMIT 1').first(),
    // The upload holding the most recent event with a winner on the site, so loading older results never replaces
    // this week, and an upload with no winners (yet) never leaves the space empty.
    db.prepare(`SELECT p.batch_id ${PLACING_JOIN} WHERE ${PUBLIC_SQL} AND p.position = 1
      ORDER BY e.start_date DESC, p.batch_id DESC LIMIT 1`).first()
  ]);
  const week = latest ? (await db.prepare(`SELECT ${placingColumns(siteFor(env))} ${PLACING_JOIN}
      WHERE ${PUBLIC_SQL} AND p.position = 1 AND p.batch_id IS ? ${PLACING_ORDER} LIMIT 1000`).bind(latest.batch_id).all()).results : [];
  return json({ headline, week }, { headers: { 'cache-control': 'public, max-age=60' } });
}
