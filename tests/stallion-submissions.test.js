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
  contact_name: 'Pat Owner', contact_email: 'Pat@Example.ie', contact_phone: '087 1234567', permission: 'on', wants_featured: 'on', at_stud: 'standing', stud_where: 'Sligo Stud, Co. Sligo'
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

async function sentIn(t, fields = {}) {
  const res = await t.call('/api/stallions/send', { method: 'POST', form: sendForm({ ...FIELDS, name: 'Qzxv Testsire', ...fields }) });
  assert.equal(res.status, 200, await res.clone().text());
  return t.env.SHARED.raw.prepare('SELECT id FROM stallion_submission ORDER BY id DESC').get().id;
}
const sireRow = (t, name = 'Qzxv Testsire') => t.env.DB.raw.prepare('SELECT * FROM sires WHERE name = ?').get(name);

test('approval: the owner area sees the match and the other site; approving fills only empty breeding, adds the photo, emails, and never touches the six spaces', async () => {
  const t = setup();
  try {
    t.env.DB.raw.exec("INSERT INTO sires (name, name_normalised, breed_code, ped_sire) VALUES ('Qzxv Testsire', 'qzxv testsire', '', 'Balou du Rouet')");
    t.env.DB.raw.exec("INSERT INTO stallions (slot, name, sire_names, blurb) VALUES (2, 'Someone Else', 'Someone Else', 'Paid listing')");
    const before = JSON.stringify(t.env.DB.raw.prepare('SELECT * FROM stallions ORDER BY slot').all());
    const id = await sentIn(t);
    const list = await (await t.call('/api/admin/stallion-submissions')).json();
    const x = list.submissions[0];
    assert.deepEqual([x.name, x.candidates.map(c => c.name), x.other_site, x.other_status, list.counts.pending], ['Qzxv Testsire', ['Qzxv Testsire'], 'ibsr', 'pending', 1]);
    assert.equal((await (await t.call('/api/admin/summary')).json()).stallions, 1);
    // Nobody but the owner sees the waiting photo.
    assert.equal((await t.call(`/api/admin/stallion-submissions?photo=${encodeURIComponent(x.photo_key)}`, { host: 'www.iber.ie' })).status, 404);
    // Approving without choosing the stallion is refused.
    assert.match((await (await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id } })).json()).error, /Choose which stallion/);
    t.sent.length = 0;
    const out = await (await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id, sire_id: x.candidates[0].id } })).json();
    assert.equal(out.ok, true, JSON.stringify(out));
    const s = sireRow(t);
    assert.deepEqual([s.ped_sire, s.ped_dam, s.ped_dam_sire, s.ped_breeder, s.birth_year, s.breed_code], ['Balou du Rouet', 'Sligo Lady', 'Cruising', 'Seamus Gorevan', 2009, 'ISH']);
    assert.match(s.photo_key, /^sires\//);
    assert.deepEqual([s.photo_permission, s.photo_by], [PERMISSION, 'Jane Lens']);
    assert.ok(t.env.MEDIA.objects.has(s.photo_key));
    assert.equal((await t.call(`/media/${s.photo_key}`)).status, 200, 'the approved photo is served');
    assert.equal(JSON.stringify(t.env.DB.raw.prepare('SELECT * FROM stallions ORDER BY slot').all()), before, 'the six featured spaces are untouched');
    assert.deepEqual(t.sent.map(m => [m.to[0], m.subject]), [['pat@example.ie', 'Qzxv Testsire is live on IBER']]);
    // The other site still has it waiting, and sees this site's decision.
    assert.deepEqual(t.env.SHARED.raw.prepare('SELECT site, status, sire_name FROM stallion_submission_site ORDER BY site').all().map(r => [r.site, r.status, r.sire_name]),
      [['iber', 'approved', 'Qzxv Testsire'], ['ibsr', 'pending', '']]);
  } finally { t.restore(); }
});

test('approval: a different value in our breeding is never overwritten without a choice', async () => {
  const t = setup();
  try {
    t.env.DB.raw.exec("INSERT INTO sires (name, name_normalised, birth_year, ped_sire) VALUES ('Qzxv Testsire', 'qzxv testsire', 2008, 'Some Other Sire')");
    const id = await sentIn(t);
    const sireId = sireRow(t).id;
    const r = await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id, sire_id: sireId } });
    assert.equal(r.status, 409);
    assert.deepEqual((await r.json()).needsChoice.map(c => [c.field, c.ours, c.theirs]), [['foaled_year', 2008, 2009], ['sire', 'Some Other Sire', 'Balou du Rouet']]);
    assert.deepEqual([sireRow(t).ped_sire, sireRow(t).photo_key], ['Some Other Sire', null], 'nothing changed yet');
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id, sire_id: sireId, choices: { foaled_year: 'ours', sire: 'theirs' } } });
    assert.deepEqual([sireRow(t).birth_year, sireRow(t).ped_sire, sireRow(t).ped_dam], [2008, 'Balou du Rouet', 'Sligo Lady']);
  } finally { t.restore(); }
});

test('featured space only on request, asking before replacing; stud details shown only there; contact details never public', async () => {
  const t = setup();
  try {
    t.env.DB.raw.exec("INSERT INTO sires (name, name_normalised) VALUES ('Qzxv Testsire', 'qzxv testsire')");
    t.env.DB.raw.exec("INSERT INTO stallions (slot, name, sire_names) VALUES (1, 'Someone Else', 'Someone Else')");
    const id = await sentIn(t);
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id, sire_id: sireRow(t).id } });
    const asked = await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'feature', id, slot: 1 } });
    assert.equal(asked.status, 409);
    assert.equal((await asked.json()).occupied, 'Someone Else');
    assert.equal(t.env.DB.raw.prepare('SELECT name FROM stallions WHERE slot = 1').get().name, 'Someone Else', 'not replaced without saying yes');
    assert.equal((await (await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'feature', id, slot: 1, replace: true } })).json()).ok, true);
    const pub = await (await t.call('/api/stallions/1')).json();
    assert.deepEqual([pub.stallion.name, pub.stallion.stud_name, pub.stallion.stud_fee, pub.stallion.link, pub.stallion.blurb],
      ['Qzxv Testsire', 'Sligo Stud', '€1,500 LFG', 'https://sligostud.ie', 'A kind, sound stallion.']);
    assert.match(pub.stallion.image_key, /^ads\//);
    for (const path of ['/api/stallions', '/api/stallions/1', '/api/search?q=Qzxv%20Testsire&field=sire']) {
      const body = await (await t.call(path)).text();
      for (const secret of ['pat@example.ie', 'Pat Owner', '087 1234567', 'Jane Lens']) assert.ok(!body.includes(secret), `${path} must not show ${secret}`);
    }
    const search = await (await t.call('/api/search?q=Qzxv%20Testsire&field=sire')).json();
    assert.match(search.sire_photo, /^sires\//, 'his approved photo shows with his facts in a sire search');
  } finally { t.restore(); }
});

test('reject on one site leaves the other waiting; removing a photo deletes it and its phone version, also from a featured space', async () => {
  const t = setup();
  try {
    t.env.DB.raw.exec("INSERT INTO sires (name, name_normalised) VALUES ('Qzxv Testsire', 'qzxv testsire')");
    const one = await sentIn(t);
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'reject', id: one, note: 'Blurry' } });
    assert.deepEqual(t.env.SHARED.raw.prepare('SELECT site, status FROM stallion_submission_site WHERE submission_id = ? ORDER BY site').all(one).map(r => r.status), ['rejected', 'pending']);
    const two = await sentIn(t);
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id: two, sire_id: sireRow(t).id } });
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'feature', id: two, slot: 3 } });
    const key = sireRow(t).photo_key, listingKey = t.env.DB.raw.prepare('SELECT image_key FROM stallions WHERE slot = 3').get().image_key;
    t.env.MEDIA.objects.set(key.replace(/(\.\w+)$/, '-phone$1'), { body: new ArrayBuffer(1) });
    const out = await (await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'remove_photo', sire_id: sireRow(t).id } })).json();
    assert.deepEqual([out.ok, out.listings], [true, 1]);
    assert.equal(sireRow(t).photo_key, null);
    assert.ok(![...t.env.MEDIA.objects.keys()].some(k => k.startsWith(key.replace(/\.\w+$/, '')) || k.startsWith(listingKey.replace(/\.\w+$/, ''))), 'photo and phone version deleted');
    assert.equal(t.env.DB.raw.prepare('SELECT image_key FROM stallions WHERE slot = 3').get().image_key, null);
  } finally { t.restore(); }
});

test('"Is he standing at stud?" must be answered, with where for Yes and for frozen semen; the year he died is optional and becomes an end date', async () => {
  assert.match(readStallionForm({ ...FIELDS, at_stud: '' }).errors.join(' '), /standing at stud/);
  assert.match(readStallionForm({ ...FIELDS, at_stud: 'standing', stud_where: '' }).errors.join(' '), /where he is standing/);
  assert.match(readStallionForm({ ...FIELDS, at_stud: 'frozen', stud_where: '' }).errors.join(' '), /where the frozen semen/);
  assert.deepEqual(readStallionForm({ ...FIELDS, at_stud: 'unavailable', stud_where: 'x' }).errors, [], 'unavailable needs nothing more');
  assert.equal(readStallionForm({ ...FIELDS, at_stud: 'unavailable', stud_where: 'x' }).values.stud_where, '');
  assert.match(readStallionForm({ ...FIELDS, at_stud: 'unavailable', death_year: '2005' }).errors.join(' '), /before the year he was foaled/);
  assert.equal(readStallionForm({ ...FIELDS, at_stud: 'standing', death_year: '2020' }).values.death_year, null, 'standing: no year he died');
  const v = readStallionForm({ ...FIELDS, at_stud: 'frozen', stud_where: 'Elite Stallion Services', death_year: '2023' });
  assert.deepEqual([v.errors, v.values.at_stud, v.values.stud_where, v.values.death_year], [[], 'frozen', 'Elite Stallion Services', 2023]);
  const t = setup();
  try {
    t.env.DB.raw.exec("INSERT INTO sires (name, name_normalised) VALUES ('Qzxv Testsire', 'qzxv testsire')");
    const id = await sentIn(t, { at_stud: 'frozen', stud_where: 'Elite Stallion Services', death_year: '2023' });
    const card = (await (await t.call('/api/admin/stallion-submissions')).json()).submissions[0];
    assert.deepEqual([card.at_stud, card.stud_where, card.death_year], ['frozen', 'Elite Stallion Services', 2023], 'the owner area sees it');
    await t.call('/api/admin/stallion-submissions', { method: 'POST', body: { action: 'approve', id, sire_id: sireRow(t).id } });
    assert.deepEqual([sireRow(t).death_year, sireRow(t).at_stud, sireRow(t).stud_where], [2023, 'frozen', 'Elite Stallion Services']);
    const facts = (await (await t.call('/api/search?q=Qzxv%20Testsire&field=sire')).json()).facts;
    assert.match(facts, /^Qzxv Testsire \(ISH\), foaled 2009, died 2023, by Balou du Rouet/);
    for (const path of ['/api/search?q=Qzxv%20Testsire&field=sire', '/api/stallions']) {
      const body = await (await t.call(path)).text();
      assert.ok(!/frozen|semen|Elite Stallion|standing/i.test(body), `${path}: whether and where he stands is never on the site`);
    }
  } finally { t.restore(); }
});
