// News articles in Charlie's chosen order (newest first unless he re-orders them).
import { json } from '../../lib/http.js';
import { isDeadLink } from '../../lib/dead-links.js';

export const NEWS_ORDER = 'ORDER BY sort_order ASC, published_at DESC, id DESC';

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, body, snippet, image_key, published_at, source_url, source_name FROM news ${NEWS_ORDER} LIMIT 100`
  ).all();
  // Keep the 'First published by' credit but drop the link when that website has gone offline.
  const news = results.map(a => isDeadLink(a.source_url) ? { ...a, source_url: null } : a);
  return json({ news }, { headers: { 'cache-control': 'public, max-age=60' } });
}
