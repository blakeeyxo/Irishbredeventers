// Websites that have gone offline. Links to them are hidden from the public site so visitors
// never land on a dead page. The owner area still shows them, so they can be edited or removed.
// Horse Sport Ireland went into liquidation on 26 November 2026 and its website was taken down.
export const DEAD_HOSTS = ['horsesportireland.ie'];

export function isDeadLink(url) {
  if (!url) return false;
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return DEAD_HOSTS.some(d => host === d || host.endsWith('.' + d));
}
