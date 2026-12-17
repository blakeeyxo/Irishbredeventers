// Home page "This week's winners": never blank while there are winners on the site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryD1 } from './d1-shim.js';
import worker from '../src/worker.js';

const row = (name, position, date, event) => ({
  position, horse_name: name, breed: 'ISH', foaled: 2016, sex: 'Gelding', sire: 'Qzxv Homesire', dam: 'Qzxv Homedam', dam_sire: 'Qzxv Homedamsire',
  breeder: 'Qzxv Homebreeder', rider_name: 'R', rider_country: 'GBR', dressage: '30', show_jumping: '0', cross_country: '0', score: 30,
  country: 'Great Britain', event_name: event, event_date_text: date, start_date: date, end_date: date, season: Number(date.slice(0, 4)), class_name: 'CCI2*-S', verified: true
});

test('the newest upload has no winners yet: the most recent winners show instead of an empty space', async () => {
  const env = { DB: memoryD1(new URL('../migrations/', import.meta.url)), DEV_MODE: 'true' };
  globalThis.caches ??= { default: { match: async () => undefined, put: async () => {}, delete: async () => false } };
  const call = async (path, body) => {
    const req = new Request(`http://localhost${path}`, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {});
    return worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {} });
  };
  // Clear the starter content so only these uploads count.
  env.DB.raw.exec('DELETE FROM placings; DELETE FROM results;');
  const save = async rows => {
    const res = await call('/api/admin/import', { rows, decisions: {} });
    const out = await res.json();
    if (res.status === 409) return call('/api/admin/import', { rows, decisions: Object.fromEntries(out.needsDecision.map(q => [q.key, 'new'])) });
    assert.equal(res.status, 200, JSON.stringify(out));
  };
  await save([row('Qzxv Winner One', 1, '2099-10-01', 'Qzxv Early Horse Trials')]);
  await save([row('Qzxv Second Only', 2, '2099-11-01', 'Qzxv Late Horse Trials')]);
  const home = await (await call('/api/home')).json();
  assert.deepEqual(home.week.map(w => w.horse_name), ['Qzxv Winner One']);
  // Once the newer upload has a winner, it takes over.
  await save([row('Qzxv Winner Two', 1, '2099-11-02', 'Qzxv Later Horse Trials')]);
  assert.deepEqual((await (await call('/api/home')).json()).week.map(w => w.horse_name), ['Qzxv Winner Two']);
});
