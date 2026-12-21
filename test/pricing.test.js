import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { Pricing, catalogUrlFor, estimateCall, parseCatalog, parsePrice, piCost, priceRow, ratesFor, wallMinutes } from '../lib/pricing.js';

const at = (iso) => Date.parse(iso);
const item = (model_id, pricing, extra = {}) => ({ model_id, output_modalities: ['text'], pricing: { currency: 'USD', mode: 'token', per_call_price: '0', cache_read_per_1m: '0', ...pricing }, free: false, ...extra });

test('each gateway is priced from its own site\'s catalog; an unknown address is asked on its own origin', () => {
  assert.equal(catalogUrlFor('https://api.modelgo.ai/v1'), 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models');
  assert.equal(catalogUrlFor('http://127.0.0.1:4000/'), 'http://127.0.0.1:4000/api/v1/catalog/models');
  assert.equal(catalogUrlFor('https://api.modelgo.ai', 'https://prices.example/x/'), 'https://prices.example/x');
  assert.equal(catalogUrlFor('not a url'), undefined);
});

test('a catalog item becomes per-million prices; the struck-out promotion price is ignored', () => {
  const { price } = parsePrice(item('m', { input_per_1m: '3.56', output_per_1m: '17.8', cache_read_per_1m: '0.178' }, {
    cache_write_5m_per_1m: '4.45', cache_write_1h_per_1m: '7.12', promotion: { original_input_per_1m: '4', original_output_per_1m: '20' },
  }));
  assert.deepEqual(price, { currency: 'USD', input: 3.56, output: 17.8, cacheRead: 0.178, cacheWrite: 4.45 });
});

test('per-call, image, video, audio and unpriced models are left out, and say why', () => {
  assert.equal(parsePrice(item('seedream', { mode: 'per_call', per_call_price: '0.0111', input_per_1m: '0.0111', output_per_1m: '0' }, { output_modalities: ['image'] })).reason, 'per_call');
  assert.equal(parsePrice(item('veo', { input_per_1m: '0', output_per_1m: '21' }, { output_modalities: ['video'] })).reason, 'non_text');
  assert.equal(parsePrice(item('nano', { input_per_1m: '0.3', output_per_1m: '30' }, { output_modalities: ['text', 'image'] })).reason, 'non_text');
  assert.equal(parsePrice(item('blank', { input_per_1m: '0', output_per_1m: '0' })).reason, 'no_price');
  assert.equal(parsePrice(item('junk', { input_per_1m: 'n/a', output_per_1m: '1' })).reason, 'bad');
  assert.deepEqual(parsePrice(item('gift', { input_per_1m: '0', output_per_1m: '0' }, { free: true })).price.input, 0, 'a model marked free is priced at zero');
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
  assert.deepEqual([rate('2026-12-21T01:00:00Z').input, rate('2026-12-21T01:00:00Z').peak.label], [2, '09:00–12:00']);
  assert.equal(rate('2026-12-21T04:00:00Z').input, 0.5, '12:00 Shanghai is off-peak again');
  assert.equal(rate('2026-12-21T09:59:00Z').input, 2, '17:59 Shanghai');
  assert.equal(rate('2026-12-20T02:00:00Z').input, 2, 'the catalog names no weekdays, so a Sunday counts too');
  // The rule leaves out cache reads: scaled by its input ratio (2 / 0.5).
  assert.equal(rate('2026-12-21T01:00:00Z').cacheRead, 0.04);
  assert.equal(estimateCall(peak, { inputTokens: 1e6, outputTokens: 1e6 }, at('2026-12-21T02:30:00Z')).cost, 10);
  assert.equal(estimateCall(peak, { inputTokens: 1e6, outputTokens: 1e6 }, at('2026-12-21T05:00:00Z')).cost, 2.5);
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
  assert.equal(ratesFor(night, { time: at('2026-12-21T01:59:00Z') }).input, 3);
  assert.equal(ratesFor(night, { time: at('2026-12-21T02:00:00Z') }).input, 1);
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
    const cursor = new URL(url).searchParams.get('cursor');
    return cursor === '2' ? page(CATALOG.slice(2), false, null) : page(CATALOG.slice(0, 2), true, '2');
  };
  try {
    const pricing = new Pricing({ cacheDir, fetchImpl });
    const url = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
    assert.equal(pricing.peek('modelgo', url), undefined, 'peeking never waits');
    const table = await pricing.get('modelgo', url);
    assert.equal(Object.keys(table.prices).length, 4);
    assert.deepEqual(seen.map((s) => new URL(s.url).search), ['?page_size=100', '?page_size=100&cursor=2'], 'the read peeking started is the one waited on');
    assert.ok(seen.every((s) => s.auth === undefined), 'the public catalog never gets a key');

    const offline = new Pricing({ cacheDir, fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(Object.keys(offline.peek('modelgo', url).prices).length, 4, 'the copy from the last run answers at once');
    assert.equal(offline.peek('modelgo', 'https://other/api/v1/catalog/models'), undefined, 'a copy from another address is not used');
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('a failed read keeps what was there and is tried again soon; a cursor that repeats stops', async () => {
  let clock = 0;
  let mode = 'ok';
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (mode === 'down') return new Response('{"code":503}', { status: 503 });
    if (mode === 'loop') return page(CATALOG.slice(0, 1), true, '0');
    return page(CATALOG, false, null);
  };
  const errors = [];
  const pricing = new Pricing({ now: () => clock, fetchImpl, onError: (_site, error) => errors.push(error.code) });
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
  assert.deepEqual([atPeak.cost, atPeak.base, atPeak.saved], [2, 0.5, 0]);
});
