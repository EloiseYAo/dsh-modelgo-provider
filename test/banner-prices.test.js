import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IMAGES, PICKS, RECORD, bannerPrices, cents, compareRecord, digestOf, eligible, exampleOf, officialList, staleImages } from '../scripts/banner-prices-lib.mjs';
import { parseOfficial } from '../lib/official.js';
import { parseCatalog } from '../lib/pricing.js';

const item = (id, output, was, more = {}) => ({
  model_id: id,
  pricing: { mode: 'token', currency: 'USD', input_per_1m: String(output / 5), output_per_1m: String(output), cache_read_per_1m: '0.01' },
  promotion: { original_input_per_1m: String(was / 5), original_output_per_1m: String(was) },
  ...more,
});
const listOf = (prices) => parseOfficial({ updated: '2026-12-23', currency: 'USD', catalog_verified: Object.fromEntries(Object.entries(prices).map(([id, output]) => [id, { currency: 'USD', input: output / 5, output }])) });
const [deep, second, third] = PICKS;
const items = [item(deep, 3.8567, 10.1493), item(second, 23.7, 30), item(third, 8.5, 10)];
const list = listOf({ [deep]: 10.1671, [second]: 30, [third]: 10 });

test('the figures are the checked official price, the catalog price and the saving rounded down', () => {
  const { checked, rows } = bannerPrices(items, list, new Date('2026-12-24T09:00:00Z'));
  assert.equal(checked, '2026-12-24');
  assert.deepEqual(rows, [
    { id: deep, official: 10.17, modelgo: 3.86, off: 62 },
    { id: second, official: 30, modelgo: 23.7, off: 21 },
    { id: third, official: 10, modelgo: 8.5, off: 15 },
  ]);
  assert.equal(exampleOf('a', parseCatalog([item('a', 3.71, 10)]).prices, listOf({ a: 10 })).off, 62, '62.9 is 62');
  assert.deepEqual(exampleOf('a', parseCatalog([item('a', 0.3749, 0.9999)]).prices, listOf({ a: 0.9999 })), { id: 'a', official: 1, modelgo: 0.37, off: 62 });
  // 0.0951 of 0.1902 is half; as shown, 0.10 of 0.19 is 47%.
  assert.equal(exampleOf('a', parseCatalog([item('a', 0.0951, 0.1902)]).prices, listOf({ a: 0.1902 })).off, 47, 'never above what the prices shown give');
});

test('a model that is not checked, drifted, peak priced or no cheaper is never shown', () => {
  const why = (one, official) => exampleOf('a', parseCatalog(one ? [one] : []).prices, listOf(official)).why;
  assert.match(why(undefined, { a: 10 }), /no token price/);
  assert.match(why(item('a', 5, 10), {}), /no checked official price/);
  assert.match(why(item('a', 5, 12), { a: 10 }), /no checked official price/, 'the catalog moved away from the price checked');
  assert.match(why(item('a', 9.99, 10), { a: 10 }), /not cheaper/);
  const peak = { dimension: 'peak_time', mode: 'multiplier', rate: '2', start_time: '09:00', end_time: '12:00', timezone: 'Asia/Shanghai', input_per_1m: '4', output_per_1m: '20' };
  assert.match(why(item('a', 5, 10, { pricing_rules: [peak] }), { a: 10 }), /peak hours/);
  // The same bucket at two prices: which one a call pays is not known.
  const tiers = [{ bucket: 'output', price: '5' }, { bucket: 'output', price: '10' }];
  assert.match(why(item('a', 5, 10, { price_tiers: tiers }), { a: 10 }), /several service tiers/);
  assert.equal(why(item('a', 5, 10, { price_tiers: tiers.slice(0, 1) }), { a: 10 }), undefined, 'one tier is one price');
  assert.throws(() => bannerPrices(items.slice(1), list), new RegExp(deep));
});

test('the check names a figure that moved, and mentions a deeper discount without failing on it', () => {
  const record = bannerPrices(items, list);
  assert.deepEqual(compareRecord(record, items, list), { problems: [], notices: [] });
  const moved = compareRecord(record, [items[0], item(second, 27, 30), items[2]], list);
  assert.deepEqual(moved.problems, [`${second}: modelgo is 23.7 on the banner, 27 today`, `${second}: off is 21 on the banner, 10 today`]);
  const more = compareRecord(record, [...items, item('x', 1, 10)], listOf({ [deep]: 10.1671, [second]: 30, [third]: 10, x: 10 }));
  assert.equal(more.problems.length, 0);
  assert.match(more.notices[0], /^x now has a deeper discount \(90%\)/);
  assert.deepEqual(eligible(items, list).map(({ id }) => id), [deep, second, third]);
});

/** What is wrong with a record's own figures, against the official prices the package ships. */
const wrong = ({ rows }, { verified }) => rows.flatMap(({ id, official, modelgo, off }) => {
  const shown = (1 - modelgo / official) * 100;
  return [
    ...(cents(verified.get(id)?.output) === official ? [] : [`${id}: official price`]),
    ...(off <= shown + 1e-6 && off > shown - 2 ? [] : [`${id}: ${off}% is not what $${official} and $${modelgo} give`]),
    ...(off <= 70 ? [] : [`${id}: above the headline's 70%`]),
  ];
});
const record = JSON.parse(readFileSync(RECORD, 'utf8'));
const changed = (index, change) => ({ ...record, rows: record.rows.map((row, at) => (at === index ? { ...row, ...change } : row)) });

test('the figures on the images are the official prices shipped, and no saving is above what they give', () => {
  assert.match(record.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(record.rows.map(({ id }) => id), [...PICKS]);
  const list = officialList();
  assert.deepEqual(wrong(record, list), []);
  record.rows.forEach((row, index) => {
    assert.equal(wrong(changed(index, { off: row.off + 1 }), list).length, 1, `${row.id}: one point too many`);
    assert.ok(wrong(changed(index, { official: row.official + 0.1 }), list).length > 0, `${row.id}: another official price`);
  });
  // No figure is typed into the page itself.
  assert.doesNotMatch(readFileSync(new URL('../docs/images/banner-src/banner.html', import.meta.url), 'utf8'), /\$\d/);
});

test('the images are the ones drawn with the recorded figures', () => {
  assert.deepEqual(staleImages(record), [], 'redraw them: node scripts/render-banner.mjs');
  for (const other of [changed(1, { modelgo: record.rows[1].modelgo + 0.1 }), changed(0, { off: 1 }), { ...record, checked: '2020-01-01' }, { ...record, images: undefined }]) {
    assert.deepEqual(staleImages(other), [...IMAGES], 'figures changed, images not redrawn');
  }
  const image = Buffer.from('another image');
  assert.deepEqual(staleImages(record, () => image), [...IMAGES], 'images changed, figures not');
  const own = { ...record, images: Object.fromEntries(IMAGES.map((name) => [name, digestOf(record, image)])) };
  assert.deepEqual(staleImages(own, () => image), []);
});
