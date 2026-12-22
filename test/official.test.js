import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { discountFor, loadOfficial, officialCost, officialFor, parseOfficial, tierOf } from '../lib/official.js';
import { parseCatalog } from '../lib/pricing.js';
import { summarize } from '../lib/usage.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/official-prices.sample.json', import.meta.url));
const { prices } = parseCatalog(CATALOG);
const list = loadOfficial(FIXTURE);
// Monday 21 Dec 2026, Shanghai time: 10:00 is inside peak-demo's 09:00–12:00 window (×2), 13:00 is not.
const PEAK = Date.parse('2026-12-21T10:00:00+08:00');
const CALM = Date.parse('2026-12-21T13:00:00+08:00');

test('the official list is read as given; entries without both prices, and a missing file, give nothing', () => {
  assert.equal(list.currency, 'USD');
  assert.equal(list.updated, '2026-12-21');
  assert.deepEqual(list.models['gpt-5'], { input: 2.5, output: 20, cacheRead: 0.25, vendor: 'Example vendor A', vendorModel: 'example-a', source: 'https://example.invalid/a' });
  const parsed = parseOfficial({ models: { a: { input: 1 }, b: { input: '1', output: 2 }, c: { input: 1, output: 2, source: 'javascript:alert(1)' } } });
  assert.deepEqual(Object.keys(parsed.models), ['c'], 'a price missing or not a number drops the entry');
  assert.equal(parsed.models.c.source, undefined, 'only a web address is kept as the source');
  assert.deepEqual(loadOfficial('/nonexistent/official-prices.json').models, {});
});

test('four tiers by tenths: 7 and up clear, 4 to 6.9 blue, 2 to 3.9 teal, under 2 the whole band', () => {
  assert.deepEqual([9.9, 7, 6.9, 4, 3.9, 2, 1.9, 0.5].map(tierOf), ['clear', 'clear', 'blue', 'blue', 'teal', 'teal', 'band', 'band']);
});

test('the discount is ModelGo\'s actual price over the vendor\'s, the less generous of input and output, rounded up', () => {
  // gpt-5: ModelGo 1.25/10 (the promotion price; the struck-out 2.5/20 is ignored) against 2.5/20.
  assert.deepEqual(discountFor(prices['gpt-5'], list.models['gpt-5'], { time: CALM }), { ratio: 0.5, tenths: 5, off: 50, tier: 'blue', input: 1.25, output: 10 });
  // long-context-demo: 2/8 against 6.5/26 → 0.3077 on both → 3.1, rounded up, never 3.0.
  const long = discountFor(prices['long-context-demo'], list.models['long-context-demo'], { time: CALM });
  assert.equal(long.tenths, 3.1);
  assert.equal(long.tier, 'teal');
  assert.equal(long.off, 69);
  // Uneven: input 0.3 of official, output 0.6 → the output ratio counts.
  const uneven = discountFor({ currency: 'USD', input: 0.3, output: 6, cacheRead: 0, cacheWrite: 0 }, { input: 1, output: 10 });
  assert.equal(uneven.tenths, 6);
  assert.equal(discountFor(prices['claude-sonnet-5'], list.models['claude-sonnet-5'], { time: CALM }).tier, 'clear');
});

test('a peak window counts at base × rate', () => {
  const calm = discountFor(prices['peak-demo'], list.models['peak-demo'], { time: CALM });
  const peak = discountFor(prices['peak-demo'], list.models['peak-demo'], { time: PEAK });
  assert.deepEqual([calm.tenths, calm.tier, calm.peak], [1.7, 'band', undefined]);
  assert.deepEqual([peak.tenths, peak.tier, peak.peak, peak.input, peak.output], [3.4, 'teal', true, 1, 4]);
});

test('no badge without an official price, at or above it, or in another currency', () => {
  assert.equal(discountFor(prices['gpt-5'], undefined), undefined);
  assert.equal(discountFor(prices['gpt-5'], { input: 1.25, output: 10 }), undefined, 'the same price is no discount');
  assert.equal(discountFor(prices['gpt-5'], { input: 1, output: 30 }), undefined, 'dearer on input');
  assert.equal(discountFor(prices['gpt-5'], { input: 1.2501, output: 10.001 }), undefined, 'rounds up to 10 tenths: shown as none');
  // Catalog prices carry rounding noise: glm-5 at 0.4000001 / 1.8 against 0.597 / 2.6866 is 6.7, as the catalog labels it, not 6.8.
  assert.equal(discountFor({ input: 0.4000001, output: 1.8, currency: 'USD' }, { input: 0.597, output: 2.6866 }).tenths, 6.7);
  assert.equal(discountFor({ input: 0.2149, output: 0.8597, currency: 'USD' }, { input: 0.2985, output: 1.194 }).tenths, 7.2);
  // A real gap above the 0.1% reading still rounds up.
  assert.equal(discountFor({ input: 0.672, output: 1, currency: 'USD' }, { input: 1, output: 10 }).tenths, 6.8);
  assert.equal(discountFor(prices['gpt-5'], list.models['gpt-5'], { currency: 'CNY' }), undefined);
});

test('a call at the vendor\'s price, or none when it used a price the list lacks', () => {
  const o = list.models['claude-sonnet-5'];
  assert.equal(officialCost(o, { i: 1_000_000, o: 100_000, cr: 0, cw: 0 }), 3.6 + 1.8);
  assert.equal(officialCost(o, { i: 0, o: 0, cr: 1_000_000, cw: 1_000_000 }), 0.36 + 4.5);
  assert.equal(officialCost(list.models['gpt-5'], { i: 1, o: 1, cr: 0, cw: 5 }), undefined, 'no cache-write price in the list');
  assert.equal(officialCost(list.models['long-context-demo'], { i: 1, o: 1, cr: 5, cw: 0 }), undefined, 'no cache-read price in the list');
  assert.equal(officialCost(undefined, { i: 1, o: 1, cr: 0, cw: 0 }), undefined);
});

test('the usage summary says how much was saved against vendors\' prices, and how many calls were left out', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const t = new Date(2026, 11, 21, 9).getTime();
  const rows = [
    { t, m: 'gpt-5', i: 1_000_000, o: 0, cr: 0, cw: 0, c: 1.25 },
    { t, m: 'gpt-5', i: 0, o: 0, cr: 0, cw: 100, c: 0.0001 },
    { t, m: 'unlisted', i: 10, o: 10, cr: 0, cw: 0, c: 0.001 },
    { t, m: 'gpt-5', i: 10, o: 0, cr: 0, cw: 0 },
  ];
  const official = (row) => officialCost(list.models[row.m], row);
  const { vsOfficial } = summarize(rows, { now, range: 'today', official });
  assert.deepEqual(vsOfficial, { calls: 1, uncounted: 3, official: 2.5, cost: 1.25, saved: 1.25 });
  assert.deepEqual(summarize(rows, { now, range: 'today' }).vsOfficial, { calls: 0, uncounted: 4, official: 0, cost: 0, saved: 0 });
});

test('the price list the page reads carries the official price and discount of each model that has one', async () => {
  const { createPanel } = await import('../lib/panel.js');
  const table = { fetchedAt: 1, ...parseCatalog(CATALOG) };
  const panel = createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://127.0.0.1:1/api/v1/catalog/models', table }),
    peakHint: { enabled: () => true, now: () => PEAK },
    official: () => list,
  });
  const value = await panel.pricing({});
  assert.deepEqual(Object.keys(value.official.models), ['gpt-5', 'claude-sonnet-5', 'long-context-demo', 'peak-demo']);
  assert.equal(value.official.currency, 'USD');
  assert.equal(value.official.models['gpt-5'].discount.tenths, 5);
  assert.equal(value.official.models['gpt-5'].input, 2.5);
  assert.deepEqual([value.official.models['peak-demo'].discount.tenths, value.official.models['peak-demo'].discount.peak], [1.7, undefined], 'at the usual price, even inside the peak window');
  assert.deepEqual(value.peakNow, { 'peak-demo': { input: 1, output: 4, cacheRead: 0.02, rate: 2 } }, 'a discounted model in its peak window also gets the price it costs right now');
  // The same list without the official prices, at a fixed time inside and outside the peak window (never the system clock).
  const listless = (time) => createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('x'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://x/', table }),
    peakHint: { enabled: () => true, now: () => time },
  }).pricing({});
  const none = await listless(PEAK);
  assert.deepEqual(Object.keys(none.official.models), ['gpt-5'], 'without a list, only the catalog\'s struck-out price is left');
  assert.deepEqual([none.official.models['gpt-5'].from, none.official.models['gpt-5'].discount.tenths], ['catalog', 5]);
  assert.deepEqual(none.peakNow, { 'peak-demo': { input: 1, output: 4, cacheRead: 0.02, rate: 2 } }, 'in its peak window with no discount, the list gets the peak price');
  assert.deepEqual((await listless(CALM)).peakNow, {}, 'outside the window nothing is in peak');
  const calm = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://127.0.0.1:1/api/v1/catalog/models', table }),
    peakHint: { enabled: () => true, now: () => CALM },
    official: () => list,
  }).pricing({});
  assert.deepEqual(calm.peakNow, {}, 'with the list, outside the window: nothing is in peak');
  assert.equal(calm.official.models['peak-demo'].discount.tenths, 1.7, 'and the discount is the same as inside it');
});

test('a picture model\'s struck-out catalog price gives it a discount on the page, never a price for estimates', async () => {
  const { createPanel } = await import('../lib/panel.js');
  const picture = { model_id: 'gpt-image-2', output_modalities: ['image'], free: false,
    pricing: { currency: 'USD', mode: 'token', input_per_1m: '4.2', output_per_1m: '25.2', cache_read_per_1m: '1.68', per_call_price: '0' },
    promotion: { original_input_per_1m: '5', original_output_per_1m: '30' } };
  const table = { fetchedAt: 1, ...parseCatalog([...CATALOG, picture]) };
  const value = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://x/', table }),
    peakHint: { enabled: () => true, now: () => CALM },
  }).pricing({});
  const entry = value.official.models['gpt-image-2'];
  assert.deepEqual([entry.from, entry.input, entry.output], ['catalog', 5, 30]);
  assert.deepEqual([entry.discount.tenths, entry.discount.off, entry.discount.input, entry.discount.output], [8.4, 16, 4.2, 25.2], 'the website\'s 16% off');
  assert.equal(value.prices['gpt-image-2'], undefined, 'still not a price the estimates use');
  assert.deepEqual(value.shown['gpt-image-2'], { currency: 'USD', input: 4.2, output: 25.2, original: { input: 5, output: 30 } }, 'the page gets the display price');
});

test('a per-call picture model with a struck-out catalog price gets its discount from the same function as the Models tab', async () => {
  const { createPanel } = await import('../lib/panel.js');
  // As the live catalog lists doubao-seedream-5.0-flash: 0.0111 per image, 0.0179 before the promotion ("限时62折", "38% OFF").
  const flash = { model_id: 'doubao-seedream-5.0-flash', output_modalities: ['image'], free: false,
    pricing: { input_per_1m: '0.0111', output_per_1m: '0', cache_read_per_1m: '0', currency: 'USD', mode: 'per_call', per_call_price: '0.0111' },
    promotion: { free: false, original_price: '0.0179', original_input_per_1m: '0.0179', original_output_per_1m: '0', original_cache_read_per_1m: '0', discount_label: '限时62折', discount_label_en: '38% OFF' } };
  const plain = { ...flash, model_id: 'plain-per-call', promotion: undefined };
  const higher = { ...flash, model_id: 'odd-per-call', promotion: { original_price: '0.01' } };
  const table = { fetchedAt: 1, ...parseCatalog([...CATALOG, flash, plain, higher]) };
  assert.deepEqual(table.shown['doubao-seedream-5.0-flash'], { currency: 'USD', perCall: 0.0111, original: { perCall: 0.0179 } });
  assert.deepEqual(table.shown['plain-per-call'], { currency: 'USD', perCall: 0.0111 }, 'no promotion: no struck-out price');
  assert.deepEqual(table.shown['odd-per-call'], { currency: 'USD', perCall: 0.0111 }, 'a "before" price below the price is not kept');
  const value = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://x/', table }),
    peakHint: { enabled: () => true, now: () => CALM },
  }).pricing({});
  const entry = value.official.models['doubao-seedream-5.0-flash'];
  assert.deepEqual([entry.from, entry.perCall], ['catalog', 0.0179]);
  const same = discountFor({ currency: 'USD', input: 0.0111, output: 0.0111 }, { input: 0.0179, output: 0.0179 });
  assert.deepEqual(entry.discount, same, 'discountFor, the Models tab\'s function');
  assert.deepEqual([entry.discount.tenths, entry.discount.off], [6.2, 38], 'the website\'s 38% off');
  assert.equal(value.official.models['plain-per-call'], undefined);
  assert.equal(value.prices['doubao-seedream-5.0-flash'], undefined, 'still not a price the estimates use');
});

test('the official price is the list\'s entry, else the catalog\'s struck-out price when higher, else none', () => {
  assert.equal(officialFor('gpt-5', prices['gpt-5'], list).from, 'list');
  assert.equal(officialFor('gpt-5', prices['gpt-5'], list).vendor, 'Example vendor A');
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], { models: {} }), { input: 2.5, output: 20, from: 'catalog' });
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], undefined), { input: 2.5, output: 20, from: 'catalog' });
  assert.equal(officialFor('claude-sonnet-5', prices['claude-sonnet-5'], { models: {} }), undefined, 'no promotion, no list: nothing');
  assert.equal(officialFor('gpt-5', { ...prices['gpt-5'], currency: 'CNY' }, list).from, 'catalog', 'a list in another currency is not used');
});

test('the shipped list holds no supplement that is still waiting to be confirmed; those stay in a file the plugin never reads', () => {
  const shipped = loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));
  assert.deepEqual(shipped.models, {});
  const pending = JSON.parse(readFileSync(new URL('../scripts/official-prices-pending.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(pending.models).sort(), ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon', 'gpt-5.6-sol']);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(!pkg.files.some((f) => f.startsWith('scripts')), 'and it is not in the package');
});

// ------------------------------------------- struck-out prices above every vendor's (issue #17)
test('a model whose struck-out catalog price is above every vendor listing gets no official price, unless the list has its own entry', () => {
  const over = parseOfficial({ models: { 'gpt-5': { input: 2.5, output: 20 } }, catalog_overstated: ['claude-sonnet-5', 'gpt-5', 'peak-demo', 7, ''] });
  assert.deepEqual([...over.overstated].sort(), ['claude-sonnet-5', 'gpt-5', 'peak-demo'], 'ids only');
  const struck = { ...prices['claude-sonnet-5'], original: { input: 6, output: 30 } };
  assert.equal(officialFor('claude-sonnet-5', struck, over), undefined, 'no fallback to its struck-out price');
  assert.equal(officialFor('gpt-5', prices['gpt-5'], over).from, 'list', 'the list\'s own entry still counts');
  assert.equal(officialFor('claude-sonnet-5', struck, parseOfficial({ models: {} })).from, 'catalog', 'not named: as before');
  for (const odd of [undefined, 'qwen4-max', { 'qwen4-max': true }]) {
    assert.deepEqual([...parseOfficial({ models: {}, catalog_overstated: odd }).overstated], [], `${JSON.stringify(odd)} reads as none`);
  }
});

test('an overstated model: no discount or struck-out price on the page, picture models too, and none of its calls in the saving', async () => {
  const { createPanel } = await import('../lib/panel.js');
  const flash = { model_id: 'pic-over', output_modalities: ['image'], free: false,
    pricing: { input_per_1m: '0.0111', output_per_1m: '0', cache_read_per_1m: '0', currency: 'USD', mode: 'per_call', per_call_price: '0.0111' },
    promotion: { original_price: '0.0179' } };
  const table = { fetchedAt: 1, ...parseCatalog([...CATALOG, flash]) };
  const value = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://x/', table }),
    official: () => parseOfficial({ models: {}, catalog_overstated: ['gpt-5', 'pic-over'] }),
    peakHint: { enabled: () => true, now: () => CALM },
  }).pricing({});
  assert.equal(value.official.models['gpt-5'], undefined);
  assert.equal(value.official.models['pic-over'], undefined);
  // The usage page's saving: its calls are not counted against a price nobody lists.
  const listed = parseOfficial({ models: {}, catalog_overstated: ['gpt-5'] });
  const rows = [{ t: CALM, m: 'gpt-5', i: 1000, o: 100, cr: 0, cw: 0, c: 0.0025 }];
  const s = summarize(rows, { now: CALM + 1000, range: 'today', official: (row) => officialCost(officialFor(row.m, prices[row.m], listed), row) });
  assert.deepEqual([s.vsOfficial.calls, s.vsOfficial.uncounted], [0, 1]);
});

test('the shipped list names the one model whose struck-out price was checked to be above the vendor\'s', () => {
  // qwen4-max: the catalog's pre-promotion price is CNY 12 / 36, the vendor's China price 10 / 30.
  const shipped = loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));
  assert.deepEqual([...shipped.overstated], ['qwen4-max']);
});
