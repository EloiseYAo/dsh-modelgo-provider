import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { CATALOG_RETRY_DELAYS_MS, PEAK_DAYS_DEFAULT, Pricing, catalogSource, catalogUrlFor, estimateCall, parseCatalog, parsePrice, piCost, priceRow, ratesFor, wallMinutes } from '../lib/pricing.js';

const at = (iso) => Date.parse(iso);
const item = (model_id, pricing, extra = {}) => ({ model_id, output_modalities: ['text'], pricing: { currency: 'USD', mode: 'token', per_call_price: '0', cache_read_per_1m: '0', ...pricing }, free: false, ...extra });

test('each gateway is priced from its own site\'s catalog; an unknown address is asked on its own origin', () => {
  assert.equal(catalogUrlFor('https://api.modelgo.ai/v1'), 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models');
  assert.equal(catalogUrlFor('http://127.0.0.1:4000/'), 'http://127.0.0.1:4000/api/v1/catalog/models');
  assert.equal(catalogUrlFor('https://api.modelgo.ai', 'https://prices.example/x/'), 'https://prices.example/x');
  assert.equal(catalogUrlFor('not a url'), undefined);
});

test('the website\'s catalog is named as such; any other is named by its host only', () => {
  assert.deepEqual(catalogSource(catalogUrlFor('https://api.modelgo.ai')), { kind: 'official', host: 'modelgo-web-api.modelgo.ai' });
  assert.deepEqual(catalogSource('https://modelgo-web-api.modelgo.ai/api/v1/catalog/models/'), { kind: 'official', host: 'modelgo-web-api.modelgo.ai' }, 'set by hand to the same address');
  assert.deepEqual(catalogSource('https://prices.example:8443/team/catalog?x=1'), { kind: 'custom', host: 'prices.example:8443' });
  assert.deepEqual(catalogSource('https://modelgo-web-api.modelgo.ai/other'), { kind: 'custom', host: 'modelgo-web-api.modelgo.ai' }, 'another path on the same host is not the website catalog');
  assert.deepEqual(catalogSource('not a url'), { kind: 'custom', host: '' });
});

test('a catalog item becomes per-million prices; the struck-out promotion price is kept apart, never billed', () => {
  const { price } = parsePrice(item('m', { input_per_1m: '3.56', output_per_1m: '17.8', cache_read_per_1m: '0.178' }, {
    cache_write_5m_per_1m: '4.45', cache_write_1h_per_1m: '7.12', promotion: { original_input_per_1m: '4', original_output_per_1m: '20' },
  }));
  assert.deepEqual(price, { currency: 'USD', input: 3.56, output: 17.8, cacheRead: 0.178, cacheWrite: 4.45, original: { input: 4, output: 20 } });
  assert.equal(estimateCall(price, { inputTokens: 1_000_000 }).cost, 3.56, 'the estimate is at the price billed');
  const same = parsePrice(item('m', { input_per_1m: '4', output_per_1m: '20' }, { promotion: { original_input_per_1m: '4', original_output_per_1m: '20' } })).price;
  assert.equal(same.original, undefined, 'a struck-out price no higher than the billed one is dropped');
  const lower = parsePrice(item('m', { input_per_1m: '4', output_per_1m: '20' }, { promotion: { original_input_per_1m: '5', original_output_per_1m: '10' } })).price;
  assert.equal(lower.original, undefined, 'lower on either side is dropped');
});

test('per-call, image, video, audio and unpriced models are left out, and say why', () => {
  const seedream = parsePrice(item('seedream', { mode: 'per_call', per_call_price: '0.0111', input_per_1m: '0.0111', output_per_1m: '0' }, { output_modalities: ['image'] }));
  assert.deepEqual([seedream.price, seedream.reason, seedream.shown], [undefined, 'per_call', { currency: 'USD', perCall: 0.0111 }], 'never estimated; the price per image is kept for display');
  assert.equal(parsePrice(item('flux', { mode: 'per_call', per_call_price: '0', input_per_1m: '0', output_per_1m: '0' }, { output_modalities: ['image'] })).shown, undefined, 'a zero price is no price');
  assert.equal(parsePrice(item('veo', { input_per_1m: '0', output_per_1m: '21' }, { output_modalities: ['video'] })).reason, 'non_text');
  assert.equal(parsePrice(item('nano', { input_per_1m: '0.3', output_per_1m: '30' }, { output_modalities: ['text', 'image'] })).reason, 'non_text');
  assert.equal(parsePrice(item('blank', { input_per_1m: '0', output_per_1m: '0' })).reason, 'no_price');
  assert.equal(parsePrice(item('junk', { input_per_1m: 'n/a', output_per_1m: '1' })).reason, 'bad');
  assert.deepEqual(parsePrice(item('gift', { input_per_1m: '0', output_per_1m: '0' }, { free: true })).price.input, 0, 'a model marked free is priced at zero');
});

test('a picture model is never estimated, but keeps its struck-out price for display', () => {
  const picture = item('gpt-image-2', { input_per_1m: '4.2', output_per_1m: '25.2', cache_read_per_1m: '1.68' }, {
    output_modalities: ['image'], promotion: { original_input_per_1m: '5', original_output_per_1m: '30', original_cache_read_per_1m: '2' },
  });
  const parsed = parsePrice(picture);
  assert.equal(parsed.price, undefined, 'no price an estimate could use');
  assert.equal(parsed.reason, 'non_text');
  assert.deepEqual(parsed.shown, { currency: 'USD', input: 4.2, output: 25.2, original: { input: 5, output: 30, cacheRead: 2 } });
  assert.equal(parsePrice(item('plain', { input_per_1m: '4', output_per_1m: '0' }, { output_modalities: ['image'] })).shown, undefined, 'nothing to show without a struck-out price');
  const table = parseCatalog([picture, item('chat', { input_per_1m: '1', output_per_1m: '2' })]);
  assert.deepEqual(Object.keys(table.prices), ['chat']);
  assert.deepEqual(Object.keys(table.shown), ['gpt-image-2']);
  assert.deepEqual(table.unpriced, [{ id: 'gpt-image-2', reason: 'non_text' }]);
});

const banded = parsePrice(item('long', { input_per_1m: '8', output_per_1m: '40', cache_read_per_1m: '0.4' }, {
  cache_write_5m_per_1m: '10',
  pricing_rules: [
    { dimension: 'context_length', label: '0–272K', label_en: '0–272K', min: 0, max: 271999, input_per_1m: '8', output_per_1m: '40', cache_read_per_1m: '0.4', unit: 'M' },
    { dimension: 'context_length', label: '272K以上', label_en: '272K+', min: 272000, input_per_1m: '16', output_per_1m: '60', unit: 'M' },
  ],
})).price;

test('a context band bills the whole call by prompt length, bounds inclusive', () => {
  assert.equal(ratesFor(banded, { prompt: 271_999 }).input, 8);
  assert.equal(ratesFor(banded, { prompt: 271_999 }).tier, undefined, 'the first band is the base price, not named');
  const long = ratesFor(banded, { prompt: 272_000 });
  assert.deepEqual([long.input, long.output, long.tier.labelEn], [16, 60, '272K+']);
  // The band lists no cache prices: the base ones scale by its input ratio (16 / 8).
  assert.deepEqual([long.cacheRead, long.cacheWrite], [0.8, 20]);
  // The prompt counts cache reads and writes too, as the bill does.
  const call = estimateCall(banded, { inputTokens: 100_000, cacheReadTokens: 200_000, outputTokens: 1_000 }, at('2026-12-21T00:00:00Z'));
  assert.equal(call.cost.toFixed(6), ((100_000 * 16 + 200_000 * 0.8 + 1_000 * 60) / 1e6).toFixed(6));
  assert.equal(call.tier.labelEn, '272K+');
});

test('pi-ai gets the bands as tiers above the band below, the way it bills them', () => {
  assert.deepEqual(piCost(banded), { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, tiers: [{ inputTokensAbove: 271_999, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }] });
  assert.deepEqual(piCost(undefined), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

const peak = parsePrice(CATALOG.find((i) => i.model_id === 'peak-demo')).price;

test('peak hours follow the clock of the rule\'s time zone, start inclusive and end exclusive', () => {
  assert.equal(wallMinutes(at('2026-12-21T01:00:00Z'), 'Asia/Shanghai'), 9 * 60);
  const rate = (iso) => ratesFor(peak, { time: at(iso) });
  assert.equal(rate('2026-12-21T00:59:00Z').input, 0.5, '08:59 Shanghai');
  assert.deepEqual([rate('2026-12-21T01:00:00Z').input, rate('2026-12-21T01:00:00Z').peak.label], [1, '09:00–12:00'], 'base × rate 2, not the rule row\'s 2 / 8');
  assert.equal(rate('2026-12-21T04:00:00Z').input, 0.5, '12:00 Shanghai is off-peak again');
  assert.equal(rate('2026-12-21T09:59:00Z').input, 1, '17:59 Shanghai');
  assert.equal(rate('2026-12-20T02:00:00Z').input, 0.5, 'a rule without weekdays applies Monday to Friday: not on a Sunday');
  assert.equal(rate('2026-12-25T02:00:00Z').input, 1, 'a public holiday on a weekday is not treated apart');
  assert.equal(rate('2026-12-26T17:00:00Z').input, 0.5, 'the weekday is the rule\'s time zone\'s: 01:00 Sunday in Shanghai is Saturday in UTC');
  assert.deepEqual(PEAK_DAYS_DEFAULT, ['mon', 'tue', 'wed', 'thu', 'fri']);
  // A multiplier rule scales every base price, cache reads included.
  assert.equal(rate('2026-12-21T01:00:00Z').cacheRead, 0.02);
  assert.equal(rate('2026-12-21T01:00:00Z').output, 4);
  assert.equal(estimateCall(peak, { inputTokens: 1e6, outputTokens: 1e6 }, at('2026-12-21T02:30:00Z')).cost, 5);
  assert.equal(estimateCall(peak, { inputTokens: 1e6, outputTokens: 1e6 }, at('2026-12-21T05:00:00Z')).cost, 2.5);
});

test('deepseek-flash as the catalog lists it today: peak is the discounted base × 2, not the rule row\'s figures', () => {
  // The catalog row as read on 2026-12-21. Its peak input/output (0.2985 / 1.194) are the pre-discount price × 2: display only.
  const flash = parsePrice(item('deepseek-flash', { input_per_1m: '0.0746', output_per_1m: '0.2985', cache_read_per_1m: '0.0015' }, {
    promotion: { original_input_per_1m: '0.1493', original_output_per_1m: '0.597', original_cache_read_per_1m: '0.00299', discount_label_en: '50% OFF' },
    pricing_rules: [
      { dimension: 'peak_time', label: '09:00–12:00', input_per_1m: '0.2985', output_per_1m: '1.194', start_time: '09:00', end_time: '12:00', timezone: 'Asia/Shanghai', mode: 'multiplier', rate: '2', unit: 'M', unit_en: 'M' },
      { dimension: 'peak_time', label: '14:00–18:00', input_per_1m: '0.2985', output_per_1m: '1.194', start_time: '14:00', end_time: '18:00', timezone: 'Asia/Shanghai', mode: 'multiplier', rate: '2', unit: 'M', unit_en: 'M' },
    ],
  })).price;
  const round = (n) => +n.toFixed(6);
  const shown = flash.peaks.map((p) => [p.input, p.output, p.cacheRead].map(round));
  assert.deepEqual(shown, [[0.1492, 0.597, 0.003], [0.1492, 0.597, 0.003]], 'the price table shows base × 2');
  const r = ratesFor(flash, { time: at('2026-12-21T07:00:00Z') });
  assert.deepEqual([r.input, r.output, r.cacheRead].map(round), [0.1492, 0.597, 0.003]);
  assert.equal(r.peak.label, '14:00–18:00');
  const off = ratesFor(flash, { time: at('2026-12-21T05:00:00Z') });
  assert.deepEqual([off.input, off.output, off.cacheRead], [0.0746, 0.2985, 0.0015]);
  const cost = estimateCall(flash, { inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6 }, at('2026-12-21T02:00:00Z')).cost;
  assert.equal(round(cost), round(0.1492 + 0.003 + 0.597));
});

test('weekdays on a peak rule, a mode other than multiplier, and a multiplier on a context band', () => {
  const p = parsePrice(item('w', { input_per_1m: '1', output_per_1m: '2', cache_read_per_1m: '0.1' }, { cache_write_5m_per_1m: '1.25', pricing_rules: [
    { dimension: 'context_length', min: 0, max: 999, input_per_1m: '1', output_per_1m: '2' },
    { dimension: 'context_length', min: 1000, input_per_1m: '3', output_per_1m: '6' },
    { dimension: 'peak_time', label: 'weekday', start_time: '09:00', end_time: '12:00', timezone: 'UTC', mode: 'multiplier', rate: '1.5', weekdays: ['Mon', 'tue', 'wed', 'thu', 'fri', 'xyz'], input_per_1m: '99', output_per_1m: '99' },
    { dimension: 'peak_time', label: 'replace', start_time: '20:00', end_time: '22:00', timezone: 'UTC', mode: 'replace', rate: '9', input_per_1m: '5', output_per_1m: '7' },
    { dimension: 'peak_time', label: 'night', start_time: '23:00', end_time: '01:00', timezone: 'UTC', mode: 'multiplier', rate: '2', weekdays: ['fri'] },
  ] })).price;
  assert.deepEqual(p.peaks.map((w) => w.days), [['mon', 'tue', 'wed', 'thu', 'fri'], [...PEAK_DAYS_DEFAULT], ['fri']]);
  // 2026-12-21 is a Monday, 2026-12-26 a Saturday.
  assert.deepEqual(ratesFor(p, { time: at('2026-12-21T10:00:00Z') }), { input: 1.5, output: 3, cacheRead: 0.15000000000000002, cacheWrite: 1.875, peak: { label: 'weekday', labelEn: 'weekday' } });
  assert.equal(ratesFor(p, { time: at('2026-12-26T10:00:00Z') }).peak, undefined, 'not on a Saturday');
  assert.equal(ratesFor(p, { prompt: 5000, time: at('2026-12-21T10:00:00Z') }).input, 4.5, 'a call in a band pays the band × rate');
  assert.deepEqual([ratesFor(p, { time: at('2026-12-21T21:00:00Z') }).input, ratesFor(p, { time: at('2026-12-21T21:00:00Z') }).output], [5, 7], 'another mode bills at the rule\'s prices');
  assert.equal(ratesFor(p, { time: at('2026-12-25T23:30:00Z') }).input, 2, 'Friday 23:30');
  assert.equal(ratesFor(p, { time: at('2026-12-26T00:30:00Z') }).input, 2, 'past midnight belongs to the Friday it started on');
  assert.equal(ratesFor(p, { time: at('2026-12-26T23:30:00Z') }).peak, undefined, 'Saturday night is not Friday');
});

test('a window that runs past midnight, and rules that cannot be read, are handled', () => {
  const night = parsePrice(item('n', { input_per_1m: '1', output_per_1m: '1' }, { pricing_rules: [
    { dimension: 'peak_time', label: 'night', start_time: '22:00', end_time: '02:00', timezone: 'UTC', input_per_1m: '3', output_per_1m: '3' },
    { dimension: 'peak_time', label: 'broken', start_time: '25:00', end_time: '02:00', timezone: 'UTC', input_per_1m: '9', output_per_1m: '9' },
    { dimension: 'peak_time', label: 'nowhere', start_time: '01:00', end_time: '02:00', timezone: 'Mars/Base', input_per_1m: '9', output_per_1m: '9' },
    { dimension: 'something_new', input_per_1m: '9', output_per_1m: '9' },
  ] })).price;
  assert.equal(night.peaks.length, 1);
  assert.equal(ratesFor(night, { time: at('2026-12-21T23:30:00Z') }).input, 3);
  assert.equal(ratesFor(night, { time: at('2026-12-22T01:59:00Z') }).input, 3, 'Monday night, past midnight');
  assert.equal(ratesFor(night, { time: at('2026-12-22T02:00:00Z') }).input, 1);
  assert.equal(ratesFor(night, { time: at('2026-12-21T01:59:00Z') }).input, 1, 'the tail of Sunday night is not a weekday window');
  assert.equal(ratesFor(night, {}).input, 1, 'no time, no peak');
});

test('the whole mock catalog parses as the real one does', () => {
  const { prices, unpriced } = parseCatalog(CATALOG);
  assert.deepEqual(Object.keys(prices), ['gpt-5', 'claude-sonnet-5', 'long-context-demo', 'peak-demo']);
  assert.deepEqual(unpriced, [{ id: 'gpt-image-2', reason: 'per_call' }]);
});

// ------------------------------------------------------------------ fetching
const page = (items, more, next) => new Response(JSON.stringify({ code: 0, msg: null, data: { items, page_size: 2, has_more: more, next_cursor: next } }), { headers: { 'content-type': 'application/json' } });

test('every page is read, without a key, and the table survives a restart', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-prices-'));
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), auth: init.headers.authorization });
    // This site keeps no model off its list (see the tests on hidden models below).
    if (hiddenRead(url)) return page([], false, null);
    const cursor = new URL(url).searchParams.get('cursor');
    return cursor === '2' ? page(CATALOG.slice(2), false, null) : page(CATALOG.slice(0, 2), true, '2');
  };
  try {
    const pricing = new Pricing({ cacheDir, fetchImpl });
    const url = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
    assert.equal(pricing.peek('modelgo', url), undefined, 'peeking never waits');
    const table = await pricing.get('modelgo', url);
    assert.equal(Object.keys(table.prices).length, 4);
    assert.deepEqual(seen.filter((s) => !hiddenRead(s.url)).map((s) => new URL(s.url).search), ['?page_size=100', '?page_size=100&cursor=2'], 'the read peeking started is the one waited on');
    assert.ok(seen.every((s) => s.auth === undefined), 'the public catalog never gets a key');

    const offline = new Pricing({ cacheDir, wait: async () => {}, fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(Object.keys(offline.peek('modelgo', url).prices).length, 4, 'the copy from the last run answers at once');
    assert.equal(offline.peek('modelgo', 'https://other/api/v1/catalog/models'), undefined, 'a copy from another address is not used');

    // A copy saved by 0.6.0 carries peak prices read the old way; it is not used.
    const file = path.join(cacheDir, 'prices-modelgo.json');
    const { format, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(typeof format, 'number');
    fs.writeFileSync(file, JSON.stringify(old));
    assert.equal(new Pricing({ cacheDir, wait: async () => {}, fetchImpl: async () => { throw new Error('offline'); } }).peek('modelgo', url), undefined, 'an older table format is read again');
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('a failed read keeps what was there and is tried again soon; a cursor that repeats stops', async () => {
  let clock = 0;
  let mode = 'ok';
  let calls = 0;
  const fetchImpl = async (url) => {
    if (hiddenRead(url)) return page([], false, null);
    calls += 1;
    if (mode === 'down') return new Response('{"code":503}', { status: 503 });
    if (mode === 'loop') return page(CATALOG.slice(0, 1), true, '0');
    return page(CATALOG, false, null);
  };
  const errors = [];
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, onError: (_site, error) => errors.push(error.code) });
  const url = 'http://mock/api/v1/catalog/models';
  await pricing.get('modelgo', url);
  mode = 'down';
  clock += 7 * 60 * 60 * 1000;
  assert.ok(pricing.peek('modelgo', url).prices['gpt-5'], 'a stale table is still served');
  await pricing.settled();
  assert.deepEqual(errors, ['SERVER']);
  assert.ok(pricing.peek('modelgo', url).prices['gpt-5'], 'and kept after the refresh failed');
  mode = 'loop';
  calls = 0;
  clock += 61 * 1000;
  pricing.peek('modelgo', url);
  await pricing.settled();
  assert.equal(calls, 2, 'the same cursor twice ends the paging');
});

test('a first read that fails on the way is tried twice more, after a pause, before it is reported', async () => {
  const url = 'http://mock/api/v1/catalog/models';
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  // Down once, then up: the caller gets the table and never sees the failure.
  let answers = [() => { throw new TypeError('fetch failed'); }, () => page(CATALOG, false, null)];
  let calls = 0;
  const fetchImpl = async (url) => { if (hiddenRead(url)) return page([], false, null); calls += 1; return answers.shift()(); };
  const errors = [];
  const pricing = new Pricing({ fetchImpl, wait, onError: (_site, error) => errors.push(error.code) });
  const table = await pricing.get('modelgo', url);
  assert.ok(table.prices['gpt-5']);
  assert.deepEqual([calls, waits, errors], [2, [CATALOG_RETRY_DELAYS_MS[0]], []]);

  // Down three times: two pauses, then the failure, reported once.
  for (const [label, answer, code] of [
    ['5xx', () => new Response('{"code":503}', { status: 503 }), 'SERVER'],
    ['timeout-like network error', () => { throw new TypeError('fetch failed'); }, 'UNREACHABLE'],
    ['429', () => new Response('{}', { status: 429 }), 'RATE_LIMIT'],
  ]) {
    waits.length = 0; errors.length = 0; calls = 0;
    answers = [answer, answer, answer, answer];
    const down = new Pricing({ fetchImpl, wait, onError: (_site, error) => errors.push(error.code) });
    await assert.rejects(down.get('modelgo', url), (error) => error.code === code, label);
    assert.deepEqual([calls, waits, errors], [3, [...CATALOG_RETRY_DELAYS_MS], [code]], label);
  }
  assert.deepEqual([...CATALOG_RETRY_DELAYS_MS].map((ms) => ms > 0 && ms <= 5000), [true, true], 'one or two seconds, then a few');

  // Not worth repeating: a 404 or a redirect is reported at once.
  for (const [status, code] of [[404, 'HTTP'], [302, 'REDIRECT']]) {
    waits.length = 0; calls = 0;
    answers = [() => new Response('{}', { status, headers: { location: 'http://elsewhere/' } })];
    await assert.rejects(new Pricing({ fetchImpl, wait }).get('modelgo', url), (error) => error.code === code);
    assert.deepEqual([calls, waits], [1, []], String(status));
  }
});

test('a recorded call priced again: its estimate, the base price without band or peak, and what the cache saved', () => {
  const { prices } = parseCatalog(CATALOG);
  const long = prices['long-context-demo'];
  const big = { t: Date.parse('2026-12-21T02:00:00Z'), i: 100_000, cr: 50_000, cw: 0, o: 1000 };
  const r = priceRow(long, big);
  assert.equal(r.cost, estimateCall(long, { inputTokens: 100_000, cacheReadTokens: 50_000, outputTokens: 1000 }, big.t).cost);
  assert.ok(Math.abs(r.base - (100_000 * 2 + 50_000 * 0.2 + 1000 * 8) / 1e6) < 1e-12, 'the band from zero');
  assert.ok(r.cost > r.base, 'the long-context band costs more');
  assert.ok(Math.abs(r.saved - 50_000 * (4 - 0.4) / 1e6) < 1e-12, 'saved against the input price of the band that applied');
  const peak = prices['peak-demo'];
  const atPeak = priceRow(peak, { t: Date.parse('2026-12-21T02:00:00Z'), i: 1_000_000, cr: 0, cw: 0, o: 0 });
  assert.deepEqual([atPeak.cost, atPeak.base, atPeak.saved], [1, 0.5, 0]);
});

// ------------------------------------------------- models the website keeps hidden
// deepseek-v4.1-flash and deepseek-v4-flash are served to coding tools but hidden from the
// public list; the catalog gives them only with `coding_tool` and `include_hidden=true`.
const HIDDEN_FLASH = item('deepseek-v4.1-flash', { input_per_1m: '0.0672', output_per_1m: '0.2687', cache_read_per_1m: '0.0013' }, {
  is_new: true, released_at: '2026-12-20', coding_tools: ['claude-code', 'codex'],
  promotion: { original_input_per_1m: '0.1493', original_output_per_1m: '0.597', discount_label_en: '55% OFF' },
});
const hiddenRead = (url) => new URL(url).searchParams.get('include_hidden') === 'true';

test('models the website hides from its list but serves to coding tools are priced from their own entry, and from nothing else', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-prices-'));
  const seen = [];
  // The coding-tool read lists fewer models, and here a different price for one the public list has: the public one stands.
  const cheaper = { ...CATALOG[0], pricing: { ...CATALOG[0].pricing, input_per_1m: '0.01' } };
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), auth: init.headers.authorization });
    return hiddenRead(url) ? page([cheaper, HIDDEN_FLASH], false, null) : page(CATALOG, false, null);
  };
  try {
    const url = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
    const table = await new Pricing({ cacheDir, fetchImpl }).get('modelgo', url);
    assert.deepEqual(seen.map((s) => new URL(s.url).search), ['?page_size=100', '?page_size=100&coding_tool=claude-code&include_hidden=true']);
    assert.ok(seen.every((s) => s.auth === undefined), 'neither read carries a key');
    assert.deepEqual(table.prices['deepseek-v4.1-flash'], { currency: 'USD', input: 0.0672, output: 0.2687, cacheRead: 0.0013, cacheWrite: 0.0672, cacheWriteAssumed: true }, 'its own price, with no struck-out price to compare against (no cache-write price: the input price)');
    assert.equal(table.prices['gpt-5'].input, 1.25, 'a model the public list has keeps its public price');
    assert.equal(table.prices['deepseek-v4-flash'], undefined, 'never priced by a look-alike name');
    assert.deepEqual(table.hidden, ['deepseek-v4.1-flash']);
    assert.equal(Object.hasOwn(table.fresh, 'deepseek-v4.1-flash'), false, 'not news: it is not announced as a new model');
    // Kept across a restart, like the rest of the table.
    const offline = new Pricing({ cacheDir, wait: async () => {}, fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(offline.peek('modelgo', url).prices['deepseek-v4.1-flash'].input, 0.0672);
    assert.deepEqual(offline.peek('modelgo', url).hidden, ['deepseek-v4.1-flash']);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('when the read for hidden models fails, the public list is used as ever and the last hidden prices stay', async () => {
  let clock = 0;
  let hiddenUp = false;
  const errors = [];
  const fetchImpl = async (url) => {
    if (!hiddenRead(url)) return page(CATALOG, false, null);
    return hiddenUp ? page([HIDDEN_FLASH], false, null) : new Response('{"code":503}', { status: 503 });
  };
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, onError: (_site, error) => errors.push(error.code) });
  const url = 'http://mock/api/v1/catalog/models';
  const first = await pricing.get('modelgo', url);
  assert.ok(first.prices['gpt-5'], 'the public list is there');
  assert.equal(first.prices['deepseek-v4.1-flash'], undefined, 'no price for the hidden model yet');
  assert.deepEqual(errors, ['SERVER'], 'the failure is reported');
  hiddenUp = true;
  clock += 7 * 60 * 60 * 1000;
  assert.equal((await pricing.get('modelgo', url, { force: true })).prices['deepseek-v4.1-flash'].input, 0.0672);
  hiddenUp = false;
  clock += 7 * 60 * 60 * 1000;
  const later = await pricing.get('modelgo', url, { force: true });
  assert.equal(later.prices['deepseek-v4.1-flash'].input, 0.0672, 'a failed read keeps the last hidden prices, as the public list keeps its own');
  assert.ok(later.prices['gpt-5']);
});

test('the read for hidden models never holds up the public list', async () => {
  const fetchImpl = async (url) => (hiddenRead(url) ? new Promise(() => {}) : page(CATALOG, false, null));
  const pricing = new Pricing({ fetchImpl, wait: async () => {}, hiddenWaitMs: 10 });
  const url = 'http://mock/api/v1/catalog/models';
  const table = await pricing.get('modelgo', url);
  assert.ok(table.prices['gpt-5'], 'the public list is there while the other read hangs');
  assert.ok(pricing.peek('modelgo', url).prices['gpt-5']);
});

test('hidden prices keep their own age: kept a day through failed reads, then "not priced"; a failed read is tried again soon', async () => {
  let clock = Date.parse('2026-12-22T00:00:00Z');
  let hiddenUp = true;
  let hiddenReads = 0;
  const fetchImpl = async (url) => {
    if (!hiddenRead(url)) return page(CATALOG, false, null);
    hiddenReads += 1;
    return hiddenUp ? page([HIDDEN_FLASH], false, null) : new Response('{"code":503}', { status: 503 });
  };
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, retryDelays: [] });
  const url = 'http://mock/api/v1/catalog/models';
  const first = await pricing.get('modelgo', url);
  assert.equal(first.hiddenAt, clock);
  const read = clock;
  hiddenUp = false;
  clock += 7 * 60 * 60 * 1000;
  const later = await pricing.get('modelgo', url, { force: true });
  assert.equal(later.prices['deepseek-v4.1-flash'].input, 0.0672, 'a failed read keeps the last prices for a while');
  assert.equal(later.hiddenAt, read, 'they are not passed off as just read');
  assert.ok(later.fetchedAt > read, 'the public list is');
  const tries = hiddenReads;
  clock += 61 * 1000;
  pricing.peek('modelgo', url);
  await pricing.settled();
  assert.equal(hiddenReads, tries + 1, 'a failed read is tried again after a minute, not after hours');
  clock = read + 25 * 60 * 60 * 1000;
  const old = await pricing.get('modelgo', url, { force: true });
  assert.equal(old.prices['deepseek-v4.1-flash'], undefined, 'past a day without a good read, not priced');
  assert.deepEqual(old.hidden, []);
});

test('a hidden price in another currency than the public list is left out', async () => {
  const yuan = item('deepseek-v4-flash', { currency: 'CNY', input_per_1m: '2', output_per_1m: '8' });
  const fetchImpl = async (url) => (hiddenRead(url) ? page([HIDDEN_FLASH, yuan], false, null) : page(CATALOG, false, null));
  const table = await new Pricing({ fetchImpl, wait: async () => {} }).get('modelgo', 'http://mock/api/v1/catalog/models');
  assert.equal(table.prices['deepseek-v4-flash'], undefined);
  assert.equal(table.prices['deepseek-v4.1-flash'].currency, 'USD');
  assert.deepEqual(table.hidden, ['deepseek-v4.1-flash']);
});

test('an incomplete answer to the hidden read counts as a failed read and keeps the prices read before', async () => {
  let clock = Date.parse('2026-12-22T00:00:00Z');
  let answer = () => page([HIDDEN_FLASH], false, null);
  const errors = [];
  const fetchImpl = async (url) => (hiddenRead(url) ? answer(url) : page(CATALOG, false, null));
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, retryDelays: [], onError: (_site, error) => errors.push(error.code) });
  const url = 'http://mock/api/v1/catalog/models';
  await pricing.get('modelgo', url);
  for (const [label, next] of [
    ['no usable item', () => page([{}, null], false, null)],
    ['more pages but no cursor', () => page([HIDDEN_FLASH], true, null)],
    ['the same cursor again', (u) => page([HIDDEN_FLASH], true, new URL(u).searchParams.get('cursor') ?? '0')],
  ]) {
    answer = next;
    clock += 7 * 60 * 60 * 1000;
    const table = await pricing.get('modelgo', url, { force: true });
    assert.equal(table.prices['deepseek-v4.1-flash']?.input, 0.0672, label);
    answer = () => page([HIDDEN_FLASH], false, null);
    clock += 61 * 1000;
    await pricing.get('modelgo', url, { force: true });
  }
  assert.deepEqual(errors, ['INCOMPLETE', 'INCOMPLETE', 'INCOMPLETE']);
});

test('a catalog address with its own query keeps it, and the page size is a parameter of its own', async () => {
  const seen = [];
  const fetchImpl = async (url) => { seen.push(new URL(url)); return page(CATALOG, false, null); };
  await new Pricing({ fetchImpl, wait: async () => {} }).get('modelgo', 'http://mock/team/catalog?region=us');
  assert.ok(seen.length >= 2);
  for (const url of seen) {
    assert.equal(url.searchParams.get('region'), 'us');
    assert.equal(url.searchParams.get('page_size'), '100');
  }
  assert.ok(seen.some((url) => url.searchParams.get('include_hidden') === 'true' && url.searchParams.get('coding_tool') === 'claude-code'));
});

// ------------------------------------------- second review of PR #16: only a whole public list, only well-formed prices
test('a public list that stops short (more pages, no cursor) is a failed read: the last whole list stays, and no public model turns "hidden"', async () => {
  let clock = Date.parse('2026-12-22T00:00:00Z');
  const A = item('A', { input_per_1m: '1', output_per_1m: '2' });
  const B = item('B', { input_per_1m: '1', output_per_1m: '2' });
  let pub = () => page([A, B], false, null);
  const errors = [];
  const fetchImpl = async (url) => (hiddenRead(url) ? page([A, { ...B, pricing: { ...B.pricing, input_per_1m: '90' } }], false, null) : pub());
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, retryDelays: [], onError: (_s, e) => errors.push(e.code) });
  const url = 'http://mock/api/v1/catalog/models';
  assert.equal((await pricing.get('modelgo', url)).prices.B.input, 1);
  pub = () => page([A], true, null);
  clock += 7 * 3600_000;
  await assert.rejects(pricing.get('modelgo', url, { force: true }), (e) => e.code === 'INCOMPLETE');
  const held = pricing.peek('modelgo', url);
  assert.equal(held.prices.B.input, 1, 'B keeps its public price, never the hidden read\'s 90');
  assert.deepEqual(held.hidden, []);
  assert.ok(errors.includes('INCOMPLETE'));
});

test('prices are numbers or plain decimal strings; a malformed entry keeps the price it had, a missing one is "no price"', async () => {
  assert.equal(parsePrice(item('t', { input_per_1m: true, output_per_1m: '2' })).reason, 'bad', 'a boolean is not a price');
  assert.equal(parsePrice(item('t', { input_per_1m: '1e3', output_per_1m: '2' })).reason, 'bad');
  assert.equal(parsePrice(item('t', { input_per_1m: '-1', output_per_1m: '2' })).reason, 'bad');
  assert.equal(parsePrice({ model_id: 't' }).reason, 'bad', 'no pricing at all');
  assert.equal(parsePrice(item('t', { input_per_1m: '', output_per_1m: null })).reason, 'no_price', 'listed without a price');
  assert.equal(parsePrice(item('t', { input_per_1m: 1.5, output_per_1m: '2.25' })).price.output, 2.25);
  let clock = Date.parse('2026-12-22T00:00:00Z');
  let hidden = [HIDDEN_FLASH];
  let pub = CATALOG;
  const fetchImpl = async (url) => (hiddenRead(url) ? page(hidden, false, null) : page(pub, false, null));
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, retryDelays: [] });
  const url = 'http://mock/api/v1/catalog/models';
  await pricing.get('modelgo', url);
  for (const [label, next] of [
    ['no pricing', [{ model_id: 'deepseek-v4.1-flash' }]],
    ['a boolean price', [{ ...HIDDEN_FLASH, pricing: { ...HIDDEN_FLASH.pricing, input_per_1m: true } }]],
  ]) {
    hidden = next;
    clock += 7 * 3600_000;
    const table = await pricing.get('modelgo', url, { force: true });
    assert.equal(table.prices['deepseek-v4.1-flash']?.input, 0.0672, label);
    assert.ok(table.hiddenAt < clock, `${label}: and not passed off as just read`);
  }
  // The public list: an entry gone bad keeps its price; a null among the entries is a list not whole, and the last one stays.
  pub = CATALOG.map((i) => (i.model_id === 'gpt-5' ? { ...i, pricing: { ...i.pricing, input_per_1m: 'n/a' } } : i));
  clock += 7 * 3600_000;
  assert.equal((await pricing.get('modelgo', url, { force: true })).prices['gpt-5'].input, 1.25);
  pub = [...CATALOG, null];
  clock += 7 * 3600_000;
  await assert.rejects(pricing.get('modelgo', url, { force: true }), (e) => e.code === 'INCOMPLETE');
  assert.equal(pricing.peek('modelgo', url).prices['gpt-5'].input, 1.25);
});

test('reading prices again by hand reads the hidden models too; each part keeps the time it was really read', async () => {
  let clock = Date.parse('2026-12-22T00:00:00Z');
  let hiddenInput = '0.0672';
  let hiddenUp = true;
  const fetchImpl = async (url) => {
    if (!hiddenRead(url)) return page(CATALOG, false, null);
    return hiddenUp ? page([{ ...HIDDEN_FLASH, pricing: { ...HIDDEN_FLASH.pricing, input_per_1m: hiddenInput } }], false, null) : new Response('{}', { status: 503 });
  };
  const pricing = new Pricing({ now: () => clock, fetchImpl, wait: async () => {}, retryDelays: [] });
  const url = 'http://mock/api/v1/catalog/models';
  const first = await pricing.get('modelgo', url);
  hiddenInput = '0.5';
  clock += 1000;
  const again = await pricing.get('modelgo', url, { force: true });
  assert.equal(again.prices['deepseek-v4.1-flash'].input, 0.5);
  assert.deepEqual([again.fetchedAt, again.hiddenAt], [clock, clock]);
  hiddenUp = false;
  clock += 1000;
  const failed = await pricing.get('modelgo', url, { force: true });
  assert.deepEqual([failed.fetchedAt, failed.hiddenAt], [clock, clock - 1000], 'the hidden prices keep their own read time');
  assert.ok(first.fetchedAt < failed.fetchedAt);
});

test('a caller that gives up does not wait for a hanging hidden read', async () => {
  const fetchImpl = async (url) => (hiddenRead(url) ? new Promise(() => {}) : page(CATALOG, false, null));
  const pricing = new Pricing({ fetchImpl, wait: async () => {} });
  const ctl = new AbortController();
  const started = Date.now();
  setTimeout(() => ctl.abort(), 30);
  const table = await pricing.get('modelgo', 'http://mock/api/v1/catalog/models', { signal: ctl.signal });
  assert.ok(table.prices['gpt-5']);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

// ------------------------------------------------------- price checks of 2026-12-22 (backend review)
test('Gemini 4: the head price is the cheapest service tier (flex); the price says so, and the estimate stays at it', () => {
  const tiers = (bucket, d, f, p) => [['default', d], ['flex', f], ['priority', p]].map(([label, price]) => ({ label, label_en: label, price, unit: 'M', bucket }));
  // gemini-4-carbon as the catalog lists it today: head 2 / 10 is the flex tier; default is 4 / 20.
  const carbon = parsePrice(item('gemini-4-carbon', { input_per_1m: '2', output_per_1m: '10', cache_read_per_1m: '0.1' }, {
    cache_write_5m_per_1m: '2',
    price_tiers: [...tiers('image_input', '4', '2', '7.2'), ...tiers('output', '20', '10', '36'), ...tiers('input', '4', '2', '7.2'), ...tiers('cache_read', '0.2', '0.1', '0.36')],
  })).price;
  assert.equal(carbon.lowestTier, true);
  assert.equal(carbon.input, 2, 'still the head price: which tier a call used is not reported');
  // A model whose tiers are only per input kind (image, audio) is not on a service-tier matrix.
  const opus = parsePrice(item('claude-opus-5.5', { input_per_1m: '4', output_per_1m: '20' }, { cache_write_5m_per_1m: '4.45', price_tiers: [{ label: '图片输入', price: '4', unit: 'M', bucket: 'image_input' }] })).price;
  assert.equal(opus.lowestTier, undefined);
  // Tiers whose head price is not the lowest one are not flagged.
  const head = parsePrice(item('x', { input_per_1m: '4', output_per_1m: '20' }, { price_tiers: tiers('input', '4', '2', '7.2') })).price;
  assert.equal(head.lowestTier, undefined);
});

test('a cache-write price of "0" is not configured, not free: cache writes are estimated at the input price of the band', () => {
  const unset = parsePrice(item('gpt-x', { input_per_1m: '2', output_per_1m: '8', cache_read_per_1m: '0.2' }, { cache_write_5m_per_1m: '0', cache_write_1h_per_1m: '0' })).price;
  assert.equal(unset.cacheWrite, 2);
  assert.equal(unset.cacheWriteAssumed, true);
  assert.ok(estimateCall(unset, { cacheWriteTokens: 1_000_000 }).cost > 0, 'never a free cache write');
  const missing = parsePrice(item('gpt-y', { input_per_1m: '2', output_per_1m: '8' })).price;
  assert.deepEqual([missing.cacheWrite, missing.cacheWriteAssumed], [2, true], 'absent is the same as "0"');
  const set = parsePrice(item('claude-z', { input_per_1m: '2', output_per_1m: '8' }, { cache_write_5m_per_1m: '2.5' })).price;
  assert.deepEqual([set.cacheWrite, set.cacheWriteAssumed], [2.5, undefined]);
  // A context band without its own cache-write price scales the assumed one with its input, as it does a set one.
  const banded = parsePrice(item('gpt-band', { input_per_1m: '2', output_per_1m: '8' }, { cache_write_5m_per_1m: '0', pricing_rules: [
    { dimension: 'context_length', min: 0, max: 271999, input_per_1m: '2', output_per_1m: '8' },
    { dimension: 'context_length', min: 272000, input_per_1m: '4', output_per_1m: '12' },
  ] })).price;
  assert.equal(ratesFor(banded, { prompt: 300_000 }).cacheWrite, 4);
  const free = parsePrice(item('gift', { input_per_1m: '0', output_per_1m: '0' }, { free: true })).price;
  assert.equal(free.cacheWrite, 0, 'a model marked free stays free');
});

test('promotion.original_price is the highest of every tier when a model has tiers: never a per-image "before" price then', () => {
  const tiered = parsePrice(item('flux-x', { mode: 'per_call', per_call_price: '0.015', input_per_1m: '0', output_per_1m: '0' }, {
    output_modalities: ['image'],
    promotion: { original_price: '0.28' },
    price_tiers: [{ label: 'Fast 1K', price: '0.015', unit: 'image', bucket: 'per_call' }, { label: 'Quality 4K', price: '0.28', unit: 'image', bucket: 'per_call' }],
  }));
  assert.deepEqual(tiered.shown, { currency: 'USD', perCall: 0.015 });
  // gemini-4-hydrogen: original_price 13.5 is the priority tier's output price; the per-million figures are what count.
  const hydrogen = parsePrice(item('gemini-4-hydrogen', { input_per_1m: '0.6825', output_per_1m: '3.4125' }, {
    promotion: { original_price: '13.5', original_input_per_1m: '0.75', original_output_per_1m: '3.75' },
  })).price;
  assert.deepEqual(hydrogen.original, { input: 0.75, output: 3.75 });
});

test('a cache-write price of "0" inside a context band or a priced peak rule is not free either: at least that band\'s input price', () => {
  const band = { dimension: 'context_length', min: 0, input_per_1m: '4', output_per_1m: '20', cache_write_per_1m: '0' };
  const high = { ...band, min: 100000, input_per_1m: '4.5', label: 'higher' };
  const tiered = parsePrice(item('gpt-z', { input_per_1m: '4', output_per_1m: '20' }, { cache_write_5m_per_1m: '0', pricing_rules: [band, high] })).price;
  assert.equal(ratesFor(tiered, { prompt: 50_000 }).cacheWrite, 4);
  assert.equal(ratesFor(tiered, { prompt: 1_000_000 }).cacheWrite, 4.5, 'the higher band\'s input, not 0 passed down from the first');
  assert.equal(estimateCall(tiered, { cacheWriteTokens: 1_000_000 }).cost, 4.5);
  // A peak rule with its own prices.
  const peak = parsePrice(item('gpt-p', { input_per_1m: '2', output_per_1m: '8' }, { cache_write_5m_per_1m: '2.5', pricing_rules: [
    { dimension: 'peak_time', start_time: '09:00', end_time: '12:00', timezone: 'UTC', input_per_1m: '3', output_per_1m: '12', cache_write_per_1m: 0 },
  ] })).price;
  assert.ok(peak.peaks[0].cacheWrite >= 3, `${peak.peaks[0].cacheWrite}`);
  // A set price stays; a free model stays free.
  const set = parsePrice(item('gpt-s', { input_per_1m: '4', output_per_1m: '20' }, { cache_write_5m_per_1m: '5', pricing_rules: [{ ...band, cache_write_per_1m: '6' }] })).price;
  assert.equal(set.tiers[0].cacheWrite, 6);
  const free = parsePrice(item('gift', { input_per_1m: '0', output_per_1m: '0' }, { free: true, pricing_rules: [{ ...band, input_per_1m: '0', output_per_1m: '0' }] })).price;
  assert.equal(free.tiers[0].cacheWrite, 0);
});

test('the image picker displays generation prices independently of chat and reference images', () => {
  const model = (price_tiers) => parsePrice(item('picture', { input_per_1m: '1.395', output_per_1m: '6.975' }, {
    output_modalities: ['text', 'image'], promotion: { original_input_per_1m: '1.5' }, price_tiers,
  }));
  const token = model([{ bucket: 'image_output', price: '27.9', original_price: '30', unit_en: 'M' }]);
  assert.equal(token.price, undefined);
  assert.deepEqual(token.shown, { currency: 'USD', input: 1.395, output: 27.9, imageOutput: true, original: { input: 1.5, output: 30 } });
  const per = model([
    { bucket: 'image_input', price: '0.001', unit_en: 'image' },
    { bucket: 'image_output_small', price: '0.0121', unit_en: 'image', label_en: 'Layer decomposition' },
    { bucket: 'image_output_small', price: '0.0242', unit_en: 'image', original_price: '0.0448' },
    { bucket: 'image_output_large', price: '0.0484', unit_en: 'image' },
  ]);
  assert.deepEqual(per.shown, { currency: 'USD', perCall: 0.0242, from: true, original: { perCall: 0.0448 } });
});
