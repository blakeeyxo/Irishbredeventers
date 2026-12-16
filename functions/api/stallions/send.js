// Public: "Send us your stallion". A multipart form with the stallion's details, one photo ("photo", with an optional
// phone crop "photo_phone") and the owner's contact details. It waits for each site's approval in the owner area;
// the owner gets an email saying it was received. Sent in once, for both sites (shared database and bucket).
import { json, bad, verifyTurnstile } from '../../../lib/http.js';
import { withShared } from '../../../lib/shared-http.js';
import { siteFor } from '../../../lib/sites.js';
import { saveImage, savePhoneImage, phoneKeyOf } from '../../../lib/images.js';
import { needsListingStorage } from '../../../lib/listings-http.js';
import { readStallionForm, saveStallionSubmission } from '../../../lib/stallion-submissions.js';
import { sendEmails, stallionReceivedEmail } from '../../../lib/mail.js';

export const onRequestPost = ({ env, request, waitUntil }) => withShared(env, async db => {
  const missing = needsListingStorage(env);
  if (missing) return bad(missing, 503);
  let form;
  try { form = await request.formData(); } catch { return bad('Something went wrong sending the form. Please try again.'); }
  if (!(await verifyTurnstile(env, form.get('turnstile'), request).catch(() => false))) {
    return bad('The spam check did not pass. Please wait a moment and press Send again.');
  }
  const fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string'));
  const { values, errors } = readStallionForm(fields);
  const photo = form.get('photo');
  const hasPhoto = photo && typeof photo === 'object' && photo.size;
  if (!hasPhoto) errors.push('Add a photo of him.');
  else if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) errors.push('The photo must be a JPG, PNG or WebP.');
  if (errors.length) return bad(errors.join(' '));
  // Kept where no public route serves it (stallion-submissions/) until a site approves it.
  let key;
  try {
    key = await saveImage(env, photo, 'stallion-submissions', env.LISTING_MEDIA);
    await savePhoneImage(env, key, form.get('photo_phone'), env.LISTING_MEDIA);
  } catch (e) {
    if (key) await env.LISTING_MEDIA.delete([key, phoneKeyOf(key)]);
    return bad(e.message);
  }
  const site = siteFor(env);
  const id = await saveStallionSubmission(db, site.id, values, key);
  waitUntil(sendEmails(env, [stallionReceivedEmail(site, values.contact_email, values.name)]).catch(e => console.error('stallion email failed', e)));
  return json({ ok: true, id });
});
