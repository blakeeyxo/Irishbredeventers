import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stallionFacts } from '../lib/stallions.js';

const SLIGO = { name: 'Sligo Candy Boy', breed_code: 'ISH', birth_year: 2009, ped_sire: 'Balou du Rouet', ped_dam: '', ped_dam_sire: '', ped_breeder: '' };
const TOTALS = { mentions: 197, horses: 57, wins: 28, top3: 60 };

test('full facts: name, studbook, year, sire, then the 12-month numbers', () => {
  assert.equal(stallionFacts(SLIGO, TOTALS, 'IBER'),
    'Sligo Candy Boy (ISH), foaled 2009, by Balou du Rouet. In the last 12 months, 57 of his progeny made 197 appearances in the IBER results, including 28 wins.');
  assert.equal(stallionFacts({ ...SLIGO, ped_dam: 'Sligo Lady', ped_dam_sire: 'Cruising (ISH)', ped_breeder: 'Seamus Gorevan' }, TOTALS, 'IBSR'),
    'Sligo Candy Boy (ISH), foaled 2009, by Balou du Rouet out of Sligo Lady (by Cruising (ISH)). Bred by Seamus Gorevan. In the last 12 months, 57 of his progeny made 197 appearances in the IBSR results, including 28 wins.');
});

test('a missing fact leaves out only its part', () => {
  assert.equal(stallionFacts({ ...SLIGO, birth_year: null }, TOTALS, 'IBER'),
    'Sligo Candy Boy (ISH), by Balou du Rouet. In the last 12 months, 57 of his progeny made 197 appearances in the IBER results, including 28 wins.');
  assert.equal(stallionFacts({ ...SLIGO, ped_sire: '' }, TOTALS, 'IBER'),
    'Sligo Candy Boy (ISH), foaled 2009. In the last 12 months, 57 of his progeny made 197 appearances in the IBER results, including 28 wins.');
  assert.equal(stallionFacts({ ...SLIGO, ped_sire: '', ped_dam: 'Sligo Lady' }, TOTALS, 'IBER').split('.')[0], 'Sligo Candy Boy (ISH), foaled 2009, out of Sligo Lady');
  assert.equal(stallionFacts({ ...SLIGO, breed_code: '' }, TOTALS, 'IBER').split(',')[0], 'Sligo Candy Boy');
});

test('no results in the window: no second sentence; nothing known at all: nothing shown', () => {
  assert.equal(stallionFacts(SLIGO, { mentions: 0, horses: 0, wins: 0 }, 'IBER'), 'Sligo Candy Boy (ISH), foaled 2009, by Balou du Rouet.');
  assert.equal(stallionFacts({ name: 'Unknown Lad', breed_code: 'ISH' }, { mentions: 0, horses: 0, wins: 0 }, 'IBER'), '');
  assert.equal(stallionFacts({ name: 'Unknown Lad' }, { mentions: 3, horses: 2, wins: 0 }, 'IBER'),
    'Unknown Lad. In the last 12 months, 2 of his progeny made 3 appearances in the IBER results.');
});

test('no wins: the wins part is left out; singular wording for 1', () => {
  assert.ok(stallionFacts(SLIGO, { mentions: 5, horses: 3, wins: 0 }, 'IBER').endsWith('3 of his progeny made 5 appearances in the IBER results.'));
  assert.ok(stallionFacts(SLIGO, { mentions: 1, horses: 1, wins: 1 }, 'IBER').endsWith('1 of his progeny made 1 appearance in the IBER results, including 1 win.'));
});

test('owner area "Needs checking": photo without permission, copied or cut-off description, inexact sire spelling', async () => {
  const { needsChecking } = await import('../lib/stallions.js');
  const exact = new Set(['sligo candy boy', 'cruising']);
  const ok = { name: 'Sligo Candy Boy', sire_names: 'Sligo Candy Boy (ISH)', blurb: 'A kind stallion.', image_key: 'ads/x.jpg', photo_permission_at: '2026-12-01T10:00:00Z' };
  assert.deepEqual(needsChecking(ok, exact), []);
  assert.deepEqual(needsChecking({ ...ok, photo_permission_at: null }, exact), ['The photo has no recorded permission.']);
  assert.deepEqual(needsChecking({ ...ok, image_key: null, photo_permission_at: null }, exact), [], 'no photo, nothing to check');
  assert.deepEqual(needsChecking({ ...ok, blurb: 'Produced in total 412 foals. We currently have Photos of…' }, exact), ['The description looks copied from a horse database.']);
  assert.deepEqual(needsChecking({ ...ok, blurb: 'x'.repeat(400) }, exact), ['The description was cut off at 400 characters.']);
  assert.deepEqual(needsChecking({ ...ok, sire_names: 'Sligo Candy Boy, Sligo Candyboy' }, exact), ['Not spelled exactly as a sire in the results: sligo candyboy.']);
  assert.deepEqual(needsChecking({ slot: 4 }, exact), [], 'an empty space');
});

test('a stallion who has died: the year is an end date in his facts, nothing else', () => {
  assert.equal(stallionFacts({ ...SLIGO, death_year: 2023, at_stud: 'frozen', stud_where: 'Elite Stallion Services' }, { mentions: 0, horses: 0, wins: 0 }, 'IBER'), 'Sligo Candy Boy (ISH), foaled 2009, died 2023, by Balou du Rouet.');
  assert.equal(stallionFacts({ name: 'Old Boy', death_year: 2001 }, { mentions: 0 }, 'IBER'), 'Old Boy, died 2001.');
});
