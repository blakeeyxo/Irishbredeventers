// "Send us your stallion" and its approval, end to end through the Worker. Mail is replaced by a recorder and the
// photo buckets by in-memory maps: nothing is sent or uploaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1-shim.js';
import worker from '../src/worker.js';
import { PERMISSION, readStallionForm, pedigreePlan } from '../lib/stallion-submissions.js';

export function bucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, body, opts = {}) { objects.set(key, { body: body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer(), type: opts.httpMetadata && opts.httpMetadata.contentType }); },
    async get(key) {
      const o = objects.get(key);
      return o ? { body: new Response(o.body).body, httpEtag: '"x"', writeHttpMetadata: h => h.set('content-type', o.type || ''), arrayBuffer: async () => o.body, httpMetadata: { contentType: o.type } } : null;
    },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k); }
  };
}

export function setup() {
  const shared = memoryD1(new URL('../migrations-shared/', import.meta.url));
  const env = { DB: memoryD1(new URL('../migrations/', import.meta.url)), SHARED: shared, MEDIA: bucket(), LISTING_MEDIA: bucket(),
    DEV_MODE: 'true', SITE_URL: 'https://www.iber.ie', MAIL_API_KEY: 'k', MAIL_FROM: 'IBER <info@iber.ie>' };
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.caches ??= { default: { match: async () => undefined, put: async () => {}, delete: async () => false } };
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.resend.com/')) { sent.push(...JSON.parse(init.body)); return new Response('{}', { status: 200 }); }
    return realFetch(url, init);
  };
  const call = async (path, { method = 'GET', body, form, host = 'localhost' } = {}) => {
    const init = { method };
    if (form) init.body = form;
    else if (body) { init.body = JSON.stringify(body); init.headers = { 'content-type': 'application/json' }; }
    const waits = [];
    const res = await worker.fetch(new Request(`http://${host}${path}`, init), env, { waitUntil: p => waits.push(p), passThroughOnException() {} });
    await Promise.all(waits);
    return res;
  };
  return { env, sent, call, restore: () => { globalThis.fetch = realFetch; } };
}

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
export const FIELDS = {
  name: 'Sligo Candy Boy', studbook: 'ISH', foaled_year: '2009', sire: 'Balou du Rouet', dam: 'Sligo Lady', dam_sire: 'Cruising', breeder: 'Seamus Gorevan',
  photographer: 'Jane Lens', about: 'A kind, sound stallion.', stud_name: 'Sligo Stud', website: 'sligostud.ie', stud_fee: '€1,500 LFG',
  contact_name: 'Pat Owner', contact_email: 'Pat@Example.ie', contact_phone: '087 1234567', permission: 'on', wants_featured: 'on'
};
export function sendForm(fields = FIELDS, { photo = true } = {}) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  if (photo) f.set('photo', new File([PNG], 'him.png', { type: 'image/png' }));
  return f;
}

test('the form: name, photo, photographer, contact name and email, and the permission box are required', () => {
  assert.deepEqual(readStallionForm(FIELDS).errors, []);
  const v = readStallionForm(FIELDS).values;
  assert.deepEqual([v.website, v.contact_email, v.foaled_year, v.wants_featured], ['https://sligostud.ie', 'pat@example.ie', 2009, 1]);
  const none = readStallionForm({}).errors.join(' ');
  for (const bit of ["stallion's name", "photographer's name", 'your name', 'email', 'Tick the box']) assert.match(none, new RegExp(bit, 'i'));
  assert.match(readStallionForm({ ...FIELDS, permission: '' }).errors.join(' '), /Tick the box/);
  assert.match(readStallionForm({ ...FIELDS, about: 'x'.repeat(301) }).errors.join(' '), /301 characters; keep it to 300/);
  assert.match(readStallionForm({ ...FIELDS, foaled_year: '1850' }).errors.join(' '), /year foaled/);
  // The site's form shows exactly the words that are saved.
  assert.ok(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes(PERMISSION));
});

test('sending in: saved once for both sites with the permission wording and time; photo kept off the public site', async () => {
  const t = setup();
  try {
    const res = await t.call('/api/stallions/send', { method: 'POST', form: sendForm() });
    const out = await res.json();
    assert.equal(res.status, 200, JSON.stringify(out));
    const row = t.env.SHARED.raw.prepare('SELECT * FROM stallion_submission').get();
    assert.deepEqual([row.name, row.site, row.permission_text, row.contact_email], ['Sligo Candy Boy', 'iber', PERMISSION, 'pat@example.ie']);
    assert.match(row.permission_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(t.env.SHARED.raw.prepare('SELECT site, status FROM stallion_submission_site ORDER BY site').all().map(r => [r.site, r.status]), [['iber', 'pending'], ['ibsr', 'pending']]);
    assert.match(row.photo_key, /^stallion-submissions\//);
    assert.equal((await t.call(`/listing-media/${row.photo_key}`)).status, 404, 'a photo waiting for approval is not served');
    assert.deepEqual(t.sent.map(m => [m.to[0], m.subject]), [['pat@example.ie', "We've received Sligo Candy Boy"]]);
  } finally { t.restore(); }
});

test('sending in: refused without the permission box, without a photo, or with the wrong file type', async () => {
  const t = setup();
  try {
    for (const [form, msg] of [[sendForm({ ...FIELDS, permission: '' }), /Tick the box/], [sendForm(FIELDS, { photo: false }), /Add a photo/]]) {
      const res = await t.call('/api/stallions/send', { method: 'POST', form });
      assert.equal(res.status, 400);
      assert.match((await res.json()).error, msg);
    }
    const gif = sendForm(FIELDS, { photo: false });
    gif.set('photo', new File([PNG], 'him.gif', { type: 'image/gif' }));
    assert.match((await (await t.call('/api/stallions/send', { method: 'POST', form: gif })).json()).error, /JPG, PNG or WebP/);
    assert.equal(t.env.SHARED.raw.prepare('SELECT COUNT(*) AS n FROM stallion_submission').get().n, 0);
    assert.equal(t.env.LISTING_MEDIA.objects.size, 0, 'nothing stored');
  } finally { t.restore(); }
});

test('pedigree: only empty fields are filled; a different value needs a choice and is never overwritten without one', () => {
  const sire = { birth_year: 2009, ped_sire: 'Balou du Rouet (OLD)', ped_dam: '', ped_dam_sire: '', ped_breeder: '' };
  const sub = { foaled_year: 2010, sire: 'Balou du Rouet (OLD)', dam: 'Sligo Lady', dam_sire: '', breeder: 'Seamus Gorevan' };
  const plan = pedigreePlan(sire, sub);
  assert.deepEqual(plan.fill, { ped_dam: 'Sligo Lady', ped_breeder: 'Seamus Gorevan' });
  assert.deepEqual(plan.conflicts.map(c => [c.field, c.ours, c.theirs]), [['foaled_year', 2009, 2010]]);
  assert.deepEqual(plan.missing, ['foaled_year'], 'a choice is needed');
  assert.equal(pedigreePlan(sire, sub, { foaled_year: 'ours' }).fill.birth_year, undefined);
  assert.equal(pedigreePlan(sire, sub, { foaled_year: 'theirs' }).fill.birth_year, 2010);
});
