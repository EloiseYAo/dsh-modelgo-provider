import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { discountFor, loadOfficial, officialAtCall, officialCallCost, officialCost, officialFor, officialOnly, parseOfficial, tierOf } from '../lib/official.js';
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
  assert.equal(loadOfficial('/nonexistent/official-prices.json').broken, true, 'and it says so');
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
  // Each row as it was recorded: the official cost (`oc`) only on a call that could be compared when it was made.
  const rows = [
    { t, m: 'gpt-5', i: 1_000_000, o: 0, cr: 0, cw: 0, c: 1.25, cur: 'USD', oc: officialCost(list.models['gpt-5'], { i: 1_000_000, o: 0, cr: 0, cw: 0 }) },
    { t, m: 'gpt-5', i: 0, o: 0, cr: 0, cw: 100, c: 0.0001, cur: 'USD' },
    { t, m: 'unlisted', i: 10, o: 10, cr: 0, cw: 0, c: 0.001, cur: 'USD' },
    { t, m: 'gpt-5', i: 10, o: 0, cr: 0, cw: 0 },
  ];
  const { vsOfficial } = summarize(rows, { now, range: 'today', currency: 'USD' });
  assert.deepEqual(vsOfficial, { calls: 1, uncounted: 3, official: 2.5, cost: 1.25, saved: 1.25 });
  const none = rows.map(({ oc: _oc, ...row }) => row);
  assert.deepEqual(summarize(none, { now, range: 'today', currency: 'USD' }).vsOfficial, { calls: 0, uncounted: 4, official: 0, cost: 0, saved: 0 });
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
  assert.deepEqual([none.official.models['gpt-5'].from, none.official.models['gpt-5'].official, none.official.models['gpt-5'].discount.tenths, none.official.models['gpt-5'].discount.official], ['catalog', false, 5, false], 'without a list the catalog\'s struck-out price still gives the discount, as the list price');
  assert.equal(value.official.models['gpt-5'].discount.official, true, 'the discount says which price it is against');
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
  assert.deepEqual([entry.from, entry.input, entry.output, entry.official], ['catalog', 5, 30, false]);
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
  assert.deepEqual([entry.from, entry.perCall, entry.official], ['catalog', 0.0179, false]);
  const same = discountFor({ currency: 'USD', input: 0.0111, output: 0.0111 }, { input: 0.0179, output: 0.0179 });
  assert.deepEqual(entry.discount, { ...same, official: false }, 'discountFor, the Models tab\'s function');
  assert.deepEqual([entry.discount.tenths, entry.discount.off], [6.2, 38], 'the website\'s 38% off');
  assert.equal(value.official.models['plain-per-call'], undefined);
  assert.equal(value.prices['doubao-seedream-5.0-flash'], undefined, 'still not a price the estimates use');
});

test('the struck-out price is the list\'s entry, else the catalog\'s; only a listed or confirmed one is called official', () => {
  assert.equal(officialFor('gpt-5', prices['gpt-5'], list).from, 'list');
  assert.equal(officialFor('gpt-5', prices['gpt-5'], list).official, true, 'a vendor price from the list is official');
  assert.equal(officialFor('gpt-5', prices['gpt-5'], list).vendor, 'Example vendor A');
  const confirmed = parseOfficial({ models: {}, catalog_verified: { 'gpt-5': { currency: 'USD', input: 2.5, output: 20 } } });
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], confirmed), { input: 2.5, output: 20, from: 'catalog', official: true, currency: 'USD', checked: { input: 2.5, output: 20 } });
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], { models: {} }), { input: 2.5, output: 20, from: 'catalog', official: false, currency: 'USD' }, 'a struck-out price nobody checked is the list price, not the official one');
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], undefined), { input: 2.5, output: 20, from: 'catalog', official: false, currency: 'USD' }, 'no list: still the list price');
  assert.equal(officialFor('claude-sonnet-5', prices['claude-sonnet-5'], parseOfficial({ catalog_verified: { 'claude-sonnet-5': { input: 3, output: 15 } } })), undefined, 'confirmed but no struck-out price: nothing');
  assert.equal(officialFor('gpt-5', { ...prices['gpt-5'], currency: 'CNY' }, { ...list, verified: new Map([['gpt-5', { currency: 'USD', input: 2.5, output: 20 }]]) }).from, 'catalog', 'a list in another currency is not used');
  assert.deepEqual(officialFor('gpt-image-2', { currency: 'USD', input: 4.2, output: 25.2, original: { input: 5, output: 30 } }, undefined), { input: 5, output: 30, from: 'catalog', official: false, currency: 'USD' }, 'a picture model the same way');
});

test('a struck-out price above every vendor listing is not shown at all', () => {
  const over = parseOfficial({ models: {}, catalog_verified: [], catalog_overstated: ['gpt-5', '', 7] });
  assert.deepEqual([...over.overstated], ['gpt-5']);
  assert.equal(officialFor('gpt-5', prices['gpt-5'], over), undefined);
  assert.equal(officialFor('gpt-5', prices['gpt-5'], parseOfficial({ models: { 'gpt-5': { input: 3, output: 30 } }, catalog_overstated: ['gpt-5'] })), undefined, 'named overstated: nothing, a vendor price in the list included');
  assert.deepEqual([...parseOfficial(undefined).overstated], []);
  assert.deepEqual([...parseOfficial({ catalog_overstated: 'gpt-5' }).overstated], []);
});

test('money saved is counted against official prices only', () => {
  assert.equal(officialOnly(officialFor('gpt-5', prices['gpt-5'], { models: {} })), undefined);
  assert.equal(officialOnly(officialFor('gpt-5', prices['gpt-5'], list)).input, 2.5);
  assert.equal(officialOnly(undefined), undefined);
});

test('the list keeps each confirmed catalog price as checked; an entry without both prices, and anything else in that field, is ignored', () => {
  const parsed = parseOfficial({ currency: 'USD', catalog_verified: { a: { input: 1, output: 2, cache_read: 0.1 }, b: { currency: 'cny', input: 3, output: 4 }, c: { input: 1 }, '': { input: 1, output: 2 } } });
  assert.deepEqual([...parsed.verified], [['a', { currency: 'USD', input: 1, output: 2, cacheRead: 0.1 }], ['b', { currency: 'CNY', input: 3, output: 4 }]]);
  assert.deepEqual([...parseOfficial(undefined).verified], []);
  assert.deepEqual([...parseOfficial({ catalog_verified: 'a' }).verified], []);
  assert.deepEqual([...parseOfficial({ catalog_verified: ['a'] }).verified], [], 'names without prices check nothing');
});

test('the shipped list: no model the backend named as mispriced; Qwen compared at its China price like the other Chinese vendors', () => {
  const shipped = loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));
  const named = ['gpt-5.6-sol', 'qwen3.6-plus', 'qwen3.6-flash', 'qwen3.7-plus', 'qwen4-max', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon'];
  for (const id of named) assert.equal(shipped.verified.has(id), false, id);
  // Checked 2026-12-22: CNY 0.8 / 2.7, 12 / 36 and 0.4 / 2.4, the same as Alibaba Cloud's China list prices; a discount is a ratio, so the currency does not change it.
  for (const id of ['qwen3.8-flash', 'qwen3.8-max', 'qwen4-35b-a3b']) assert.equal(shipped.verified.has(id), true, id);
  // 2026-12-23: gemini-3.5-flash left out, its two listings disagree on the output price (7.5 against 9).
  assert.equal(shipped.verified.size, 56);
  assert.equal(shipped.verified.has('gemini-3.5-flash'), false);
  for (const [id, checked] of shipped.verified) assert.equal(checked.currency, 'USD', id);
});

test('the overstated struck-out prices are kept by hand, each with its reason and the day it was checked', () => {
  const shipped = loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));
  const map = JSON.parse(readFileSync(new URL('../scripts/official-price-map.json', import.meta.url), 'utf8'));
  // Backend check 2026-12-22: catalog CNY 12 / 36 against Alibaba Cloud's China list price CNY 10 / 30.
  assert.deepEqual([...shipped.overstated], ['qwen4-max']);
  const noted = Object.entries(map.models).filter(([, m]) => m.overstated).map(([id]) => id).sort();
  assert.deepEqual(noted, [...shipped.overstated].sort(), 'every entry has a note in the map, and every note an entry');
  for (const id of noted) {
    assert.match(map.models[id].overstated.checked, /^\d{4}-\d{2}-\d{2}$/, id);
    assert.ok(map.models[id].overstated.reason?.length > 10, id);
  }
});

test('a call billed above a model\'s first context band is not compared: the official price is the first band\'s', () => {
  const banded = { currency: 'USD', input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, tiers: [{ min: 0, max: 271999, input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 }, { min: 272000, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }] };
  const official = { input: 10, output: 50, cacheRead: 0.5 };
  assert.equal(officialAtCall(banded, official, { inputTokens: 271_999, outputTokens: 10 }), officialCost(official, { i: 271_999, o: 10, cr: 0, cw: 0 }));
  assert.equal(officialAtCall(banded, official, { inputTokens: 200_000, outputTokens: 10, cacheReadTokens: 72_000 }), undefined, 'the prompt counts cache reads, as the bill does');
  assert.equal(officialAtCall(prices['gpt-5'], list.models['gpt-5'], { inputTokens: 10, outputTokens: 10 }), officialCost(list.models['gpt-5'], { i: 10, o: 10, cr: 0, cw: 0 }));
  assert.equal(officialAtCall(undefined, list.models['gpt-5'], { inputTokens: 10, outputTokens: 10 }), undefined);
});

test('the shipped list holds no supplement that is still waiting to be confirmed; those stay in a file the plugin never reads', () => {
  const shipped = loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));
  assert.deepEqual(Object.keys(shipped.models).sort(), ['deepseek-flash', 'deepseek-v4-pro']);
  const pending = JSON.parse(readFileSync(new URL('../scripts/official-prices-pending.json', import.meta.url), 'utf8'));
  for (const id of Object.keys(pending.models)) assert.equal(shipped.models[id], undefined);
  assert.deepEqual(Object.keys(pending.models).sort(), ['gpt-5.6-sol']);
  // 2026-12-23: the catalog now lists the Gemini 4 vendor prices, so they are no supplements; the backend named
  // their catalog price as wrong the day before, so the map holds them until a person confirms (not checked, not shown as official).
  const map = JSON.parse(readFileSync(new URL('../scripts/official-price-map.json', import.meta.url), 'utf8'));
  for (const id of ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon']) assert.match(map.models[id].skip, /^Held: /, id);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(!pkg.files.some((f) => f.startsWith('scripts')), 'and it is not in the package');
});

// ------------------------------------------- struck-out prices above every vendor's (issue #17)
test('a model whose struck-out catalog price is above every vendor listing gets no official price, unless the list has its own entry', () => {
  const over = parseOfficial({ models: { 'gpt-5': { input: 2.5, output: 20 } }, catalog_overstated: ['claude-sonnet-5', 'gpt-5', 'peak-demo', 7, ''] });
  assert.deepEqual([...over.overstated].sort(), ['claude-sonnet-5', 'gpt-5', 'peak-demo'], 'ids only');
  const struck = { ...prices['claude-sonnet-5'], original: { input: 6, output: 30 } };
  assert.equal(officialFor('claude-sonnet-5', struck, over), undefined, 'no fallback to its struck-out price');
  assert.equal(officialFor('gpt-5', prices['gpt-5'], over), undefined, 'named: nothing, the list\'s own entry included');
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

// ------------------------------------------- a shipped price file that cannot be read
test('a price file that cannot be read is not an empty list: no discount from any struck-out price, and no saving against official prices', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-broken-'));
  const put = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  const broken = [
    ['missing', path.join(dir, 'nope.json')],
    ['not JSON', put('bad.json', '{"catalog_verified": [')],
    ['not an object', put('array.json', '[]')],
    ['null', put('null.json', 'null')],
  ];
  for (const [label, file] of broken) {
    const read = loadOfficial(file);
    assert.equal(read.broken, true, label);
    assert.equal(officialFor('gpt-5', prices['gpt-5'], read), undefined, `${label}: the struck-out catalog price gives no discount`);
    assert.equal(officialOnly(officialFor('gpt-5', prices['gpt-5'], read)), undefined, label);
  }
  // A valid file without the optional fields is a list, not a broken one.
  const plain = loadOfficial(put('plain.json', '{"updated": "2026-12-23", "currency": "USD", "models": {}}'));
  assert.equal(plain.broken, undefined);
  assert.deepEqual([...plain.overstated], []);
  assert.deepEqual(officialFor('gpt-5', prices['gpt-5'], plain), { input: 2.5, output: 20, from: 'catalog', official: false, currency: 'USD' }, 'no optional field: the catalog\'s list price as usual');

  // The page: no struck-out price or discount at all, picture models per image included.
  const { createPanel } = await import('../lib/panel.js');
  const pic = { model_id: 'pic', output_modalities: ['image'], free: false,
    pricing: { input_per_1m: '0.0111', output_per_1m: '0', cache_read_per_1m: '0', currency: 'USD', mode: 'per_call', per_call_price: '0.0111' },
    promotion: { original_price: '0.0179' } };
  const table = { fetchedAt: 1, ...parseCatalog([...CATALOG, pic]) };
  const value = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://x/', table }),
    official: () => loadOfficial(broken[1][1]),
    peakHint: { enabled: () => true, now: () => CALM },
  }).pricing({});
  assert.deepEqual(value.official.models, {});
  fs.rmSync(dir, { recursive: true, force: true });
});

// ------------------------------------------- an official price is the price that was checked
test('an official price is the one checked: each dimension apart, in its currency, and only while the catalog still shows it', () => {
  const checked = parseOfficial({ currency: 'USD', models: {}, catalog_verified: { 'gpt-5': { currency: 'USD', input: 2.5, output: 20 } } });
  const gpt = prices['gpt-5'];
  assert.equal(officialFor('gpt-5', gpt, checked).official, true);
  // What money saved is counted against: the checked figures, and only the dimensions checked (no cache read here).
  assert.deepEqual(officialOnly(officialFor('gpt-5', gpt, checked)), { input: 2.5, output: 20, from: 'catalog', official: true, currency: 'USD' });
  const row = { inputTokens: 1_000_000 };
  // The fixture's gpt-5 lists its cache-read price; the official side checked none.
  const at = (price, list_, usage) => officialAtCall(price, officialOnly(officialFor('gpt-5', price, list_)), usage);
  assert.equal(at(gpt, checked, row), 2.5);
  assert.equal(at(gpt, checked, { ...row, cacheReadTokens: 1000 }), undefined, 'a cache read nobody checked: the call is left out');
  // The catalog moved its struck-out price: the list price again, not official, nothing counted.
  const moved = { ...gpt, original: { input: 25, output: 200 } };
  assert.equal(officialFor('gpt-5', moved, checked).official, false);
  assert.equal(officialOnly(officialFor('gpt-5', moved, checked)), undefined);
  // A small move (the catalog converts CNY at the day's rate) is the same price; money still uses the checked figure.
  const drift = { ...gpt, original: { input: 2.52, output: 20.1 } };
  assert.equal(officialFor('gpt-5', drift, checked).official, true);
  assert.deepEqual([officialFor('gpt-5', drift, checked).input, officialFor('gpt-5', drift, checked).output], [2.5, 20], 'shown at the figures checked, not the catalog\'s 2.52 / 20.1');
  assert.equal(at(drift, checked, row), 2.5, 'never a figure nobody checked');
  // Another currency: not the price that was checked.
  assert.equal(officialFor('gpt-5', { ...gpt, currency: 'CNY' }, checked).official, false);
  // A cache-read price checked too, and still the catalog's: counted.
  const withCache = parseOfficial({ catalog_verified: { 'gpt-5': { currency: 'USD', input: 2.5, output: 20, cache_read: 0.25 } } });
  const cached = { ...gpt, original: { input: 2.5, output: 20, cacheRead: 0.25 } };
  assert.equal(at(cached, withCache, { cacheReadTokens: 1_000_000 }), 0.25);
  // The catalog's struck-out cache read moved (50 against 0.25 checked): input and output still official, a cache read is not counted.
  const cacheMoved = { ...gpt, original: { input: 2.5, output: 20, cacheRead: 50 } };
  assert.equal(officialFor('gpt-5', cacheMoved, withCache).official, true);
  assert.equal(at(cacheMoved, withCache, { cacheReadTokens: 1_000_000 }), undefined);
  // The old shape (a list of names, no prices): nothing checked to compare with.
  assert.equal(officialFor('gpt-5', gpt, parseOfficial({ catalog_verified: ['gpt-5'] })).official, false);
});

test('a hidden model and a model named overstated get nothing, before the list\'s vendor price is looked at', () => {
  const withEntry = parseOfficial({ models: { 'gpt-5': { input: 3, output: 30 } }, catalog_overstated: [] });
  assert.equal(officialFor('gpt-5', prices['gpt-5'], withEntry, { hidden: ['gpt-5'] }), undefined);
  assert.equal(officialFor('gpt-5', prices['gpt-5'], withEntry, { hidden: new Set(['gpt-5']) }), undefined);
  assert.equal(officialFor('gpt-5', prices['gpt-5'], parseOfficial({ models: { 'gpt-5': { input: 3, output: 30 } }, catalog_overstated: ['gpt-5'] })), undefined);
});

test('a catalog_overstated or catalog_verified of the wrong type makes the file broken, not an empty list', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-type-'));
  for (const [name, body] of [['over', { models: {}, catalog_overstated: 'qwen4-max' }], ['over-null', { models: {}, catalog_overstated: null }], ['verified', { models: {}, catalog_verified: 'gpt-5' }]]) {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(body));
    assert.equal(loadOfficial(file).broken, true, name);
  }
});

test('a call is compared at the band it actually hit: an open-ended first band does not hide a higher one, a recorded higher band stays out, and an unknown service tier shows no discount', () => {
  const official = { input: 5, output: 25 };
  const row = { inputTokens: 1_000_000 };
  // The first band has no max; the second starts at 100K: a million-token prompt hits the second.
  const open = { currency: 'USD', input: 4, output: 20, cacheRead: 0.4, cacheWrite: 4, tiers: [{ min: 0, input: 4, output: 20, cacheRead: 0.4, cacheWrite: 4 }, { min: 100_000, input: 4.5, output: 20, cacheRead: 0.45, cacheWrite: 4.5, label: 'higher' }] };
  assert.equal(officialAtCall(open, official, row), undefined);
  assert.equal(officialAtCall(open, official, { inputTokens: 50_000 }), 0.25, 'under 100K: the first band, compared');
  // One band only, starting at 64K: it is the first in the list, and still not the base price.
  const onlyHigh = { currency: 'USD', input: 4, output: 20, cacheRead: 0.4, cacheWrite: 4, tiers: [{ min: 65_536, input: 4.5, output: 24, cacheRead: 0.45, cacheWrite: 4.5 }] };
  assert.equal(officialAtCall(onlyHigh, official, row), undefined);
  assert.equal(officialAtCall(onlyHigh, official, { inputTokens: 1000 }), 0.005, 'under it: the base price');
  // A recorded call keeps what it was compared at: the catalog of the day is not asked.
  const flat = { currency: 'USD', input: 4, output: 20, cacheRead: 0.4, cacheWrite: 4 };
  assert.equal(officialCallCost(flat, official, { i: 1_000_000, o: 0, cr: 0, cw: 0, tier: 'higher' }), undefined);
  assert.equal(officialCallCost(flat, official, { i: 1_000_000, o: 0, cr: 0, cw: 0, oc: 5 }), 5);
  assert.equal(officialAtCall(flat, official, row), 5);
  // Several service tiers on any billed dimension: which tier a call used is not known.
  for (const unknown of [{ ...flat, lowestTier: true }, { ...flat, serviceTiers: true }]) {
    assert.equal(officialAtCall(unknown, official, row), undefined);
    assert.equal(discountFor(unknown, official, { currency: 'USD' }), undefined, 'no definite discount either');
  }
  assert.ok(discountFor(flat, official, { currency: 'USD' }));
});

test('DeepSeek USD comparisons use the call start and vendor calendar, independently of the ModelGo rate', () => {
  const shipped = loadOfficial(new URL('../data/official-prices.json', import.meta.url));
  const price = { currency: 'USD', input: 0.075, output: 0.3, cacheRead: 0.0015 };
  const checked = (id) => officialOnly(officialFor(id, price, shipped));
  const flash = checked('deepseek-flash');
  const pro = checked('deepseek-v4-pro');
  assert.equal(flash.checkedOn, '2026-12-25');
  assert.equal(checked('deepseek-v4.1-flash'), undefined);
  assert.equal(officialFor('deepseek-flash', price, shipped, { hidden: ['deepseek-flash'] }), undefined);
  const usage = { inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6 };
  for (const [at, factor] of [
    ['2026-12-25T08:59:59', 1], ['2026-12-25T09:00:00', 2], ['2026-12-25T12:00:00', 1],
    ['2026-12-25T14:00:00', 2], ['2026-12-25T17:59:59', 2], ['2026-12-25T18:00:00', 1],
    ['2026-12-26T10:00:00', 1], ['2027-01-01T10:00:00', 1], ['2027-02-08T15:00:00', 1],
  ]) {
    const time = Date.parse(`${at}+08:00`);
    assert.equal(officialAtCall(price, flash, usage, time), 0.753 * factor, at);
    assert.equal(officialAtCall(price, pro, usage, time), 2.662 * factor, at);
    assert.equal(discountFor(price, flash, { time }).ratio, 0.5 / factor);
  }
  assert.equal(officialAtCall(price, flash, usage), undefined);
  assert.equal(officialAtCall(price, flash, usage, Date.parse('2028-01-03T02:00Z')), undefined);
  assert.equal(officialAtCall(price, flash, { cacheWriteTokens: 1 }, PEAK), undefined);
  assert.equal(officialAtCall({ ...price, currency: 'CNY' }, flash, usage, PEAK), undefined);
});
