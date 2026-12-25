/** What calls made elsewhere would have cost on ModelGo (lib/insight-price.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PRICE_GRACE_MS, PRICE_KEEP_MS, PriceHistory, comparer, modelMatcher } from '../lib/insight-price.js';
import { loadOfficial, parseOfficial } from '../lib/official.js';
import { parsePrice } from '../lib/pricing.js';

const HOUR = 3_600_000;
const T = Date.UTC(2026, 11, 21, 3);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-insight-price-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const rates = (input, output, cacheRead = input / 10) => ({ input, output, cacheRead, cacheWrite: input });
const price = (now, was, extra = {}) => ({ currency: 'USD', ...rates(...now), ...(was ? { original: { input: was[0], output: was[1], cacheRead: was[0] / 10 } } : {}), ...extra });
const list = parseOfficial({ updated: '2026-12-20', currency: 'USD', models: {}, catalog_verified: { 'claude-opus-5.5': { currency: 'USD', input: 4, output: 20, cache_read: 0.4 }, 'glm-5': { currency: 'CNY', input: 4, output: 18, cache_read: 0.4 } }, catalog_overstated: ['qwen4-max'] });
const table = (at, over = {}) => ({ fetchedAt: at, hidden: [], prices: { 'claude-opus-5.5': price([2, 10], [4, 20]), 'glm-5': { ...price([2, 9], [4, 18]), currency: 'CNY' }, 'homemade-1': price([1, 1], [9, 9]), 'qwen4-max': price([1, 1], [2, 2]), ...over } });
const row = (m, t = T, more = {}) => ({ t, m, i: 1e6, o: 1e6, cr: 0, cw: 0, ...more });
let n = 0;
const history = (now = () => T) => new PriceHistory({ file: path.join(dir, `h${(n += 1)}.json`), now });

test('a provider\'s spelling of a model finds the ModelGo model; a variant or an unclear one does not', () => {
  const match = modelMatcher(['claude-opus-5.5', 'gpt-6.1-sol', 'a.b-1', 'a-b-1']);
  for (const same of ['claude-opus-5.5', 'claude-opus-5-5', 'anthropic/claude-opus-5.5', 'openrouter/anthropic/Claude-Opus-5.5', 'claude-opus-5-5-20261101', 'claude-opus-5.5@2026-11-01']) assert.equal(match(same), 'claude-opus-5.5', same);
  for (const other of ['claude-opus-5.5:free', 'claude-opus-5.5-fast', 'claude-opus-5', 'gpt-6.1', '', undefined, 'x/a.b.1']) assert.equal(match(other), undefined, String(other));
  assert.equal(match('a.b-1'), 'a.b-1');
});

test('only checked models have a figure, at the official price and ModelGo\'s price of the call\'s time', () => {
  const h = history();
  h.note(table(T - HOUR), list);
  const compare = comparer(h.load());
  assert.deepEqual(compare(row('anthropic/claude-opus-5-5')), { id: 'claude-opus-5.5', cur: 'USD', oc: 24e8, mg: 12e8 });
  assert.deepEqual(compare(row('glm-5')), { id: 'glm-5', cur: 'CNY', oc: 22e8, mg: 11e8 });
  // A struck-out price nobody checked, one known to be overstated, and a model ModelGo does not have.
  for (const m of ['homemade-1', 'qwen4-max', 'llama']) assert.deepEqual(compare(row(m)), { why: 'model' });
});

test('a call is priced by the reading in force when it was made; before the first, or long after the last, it has none', () => {
  const h = history();
  h.note(table(T), list);
  h.note(table(T + 6 * HOUR), list);
  h.note(table(T + 12 * HOUR, { 'claude-opus-5.5': price([3, 15], [4, 20]) }), list);
  assert.equal(h.load().length, 2);
  const compare = comparer(h.load());
  const at = (t) => compare(row('claude-opus-5.5', t));
  assert.deepEqual(at(T - 1), { why: 'time' });
  assert.equal(at(T).mg, 12e8);
  assert.equal(at(T + 12 * HOUR - 1).mg, 12e8);
  assert.equal(at(T + 12 * HOUR).mg, 18e8);
  assert.equal(at(T + 12 * HOUR + PRICE_GRACE_MS).mg, 18e8);
  assert.deepEqual(at(T + 12 * HOUR + PRICE_GRACE_MS + 1), { why: 'time' });
  assert.deepEqual(compare(row('llama', T - 1)), { why: 'model' });
  assert.deepEqual(comparer([])(row('llama')), { why: 'time' });
});

test('a gap in the readings is not bridged, even at the same prices', () => {
  const h = history();
  h.note(table(T), list);
  h.note(table(T + 5 * PRICE_GRACE_MS), list);
  const compare = comparer(h.load());
  assert.deepEqual(compare(row('claude-opus-5.5', T + 3 * PRICE_GRACE_MS)), { why: 'time' });
  assert.equal(compare(row('claude-opus-5.5', T + 5 * PRICE_GRACE_MS)).mg, 12e8);
});

test('a price the two sides do not both have gives no figure: a long-context band, an unchecked cache write, service tiers', () => {
  const h = history();
  const banded = parsePrice({ model_id: 'claude-opus-5.5', pricing: {} }).price;
  assert.equal(banded, undefined);
  h.note(table(T, { 'claude-opus-5.5': price([2, 10], [4, 20], { tiers: [{ min: 0, max: 200_000, ...rates(2, 10) }, { min: 200_001, ...rates(4, 20) }] }) }), list);
  const compare = comparer(h.load());
  assert.deepEqual(compare(row('claude-opus-5.5')), { why: 'rule' });
  assert.equal(compare(row('claude-opus-5.5', T, { i: 1000, o: 1000 })).oc, Math.round(0.024 * 1e8));
  assert.deepEqual(compare(row('claude-opus-5.5', T, { i: 1000, cw: 10 })), { why: 'rule' });
});

test('peak hours: the call\'s own time decides ModelGo\'s price, at both ends of a window and on weekends', () => {
  const multiplier = { dimension: 'peak_time', mode: 'multiplier', rate: '2', timezone: 'Asia/Shanghai', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] };
  const item = { model_id: 'peaky', pricing: { currency: 'USD', input_per_1m: '0.6', output_per_1m: '1.2', cache_read_per_1m: '0.06' }, promotion: { original_input_per_1m: '1', original_output_per_1m: '2', original_cache_read_per_1m: '0.1' },
    pricing_rules: [{ ...multiplier, start_time: '09:00', end_time: '12:00' }, { ...multiplier, start_time: '14:00', end_time: '18:00' }] };
  const checked = parseOfficial({ updated: '2026-12-20', currency: 'USD', models: {}, catalog_verified: { peaky: { currency: 'USD', input: 1, output: 2, cache_read: 0.1 } } });
  const at = (time) => Date.parse(`${time}+08:00`);
  const h = history(() => at('2026-12-27T00:00:00'));
  h.note({ fetchedAt: at('2026-12-21T00:00:00'), hidden: [], prices: { peaky: parsePrice(item).price } }, checked);
  h.note({ fetchedAt: at('2026-12-21T20:00:00'), hidden: [], prices: { peaky: parsePrice(item).price } }, checked);
  const [reading] = h.load();
  const compare = comparer([{ ...reading, to: at('2026-12-27T00:00:00') }]);
  // Worked out by hand: a million in and a million out, 1 + 2 official; 0.6 + 1.2 on ModelGo, twice that at peak. 2026-12-23 is a Wednesday, 12-26 a Saturday.
  for (const [time, cost] of [['2026-12-23T08:59:59', 1.8], ['2026-12-23T09:00:00', 3.6], ['2026-12-23T10:30:00', 3.6], ['2026-12-23T11:59:59', 3.6], ['2026-12-23T12:00:00', 1.8], ['2026-12-23T13:59:59', 1.8], ['2026-12-23T14:00:00', 3.6], ['2026-12-23T17:59:59', 3.6], ['2026-12-23T18:00:00', 1.8], ['2026-12-26T10:00:00', 1.8]]) {
    assert.deepEqual(compare(row('peaky', at(time))), { id: 'peaky', cur: 'USD', oc: 3e8, mg: Math.round(cost * 1e8) }, time);
  }
  // With cache reads: 2 + 0.1 official, (1.2 + 0.06) x 2 on ModelGo.
  assert.deepEqual(compare(row('peaky', at('2026-12-23T14:00:00'), { i: 0, cr: 1e6 })), { id: 'peaky', cur: 'USD', oc: 2.1e8, mg: 2.52e8 });
});

test('the history is kept on disk, shared by processes, trimmed, and survives a damaged file', () => {
  let now = T;
  const a = history(() => now);
  a.note(table(T), list);
  const b = new PriceHistory({ file: a.file, now: () => now });
  b.note(table(T + HOUR, { 'claude-opus-5.5': price([1, 5], [4, 20]) }), list);
  a.note(table(T + 2 * HOUR, { 'claude-opus-5.5': price([1, 5], [4, 20]) }), list);
  assert.deepEqual(a.load().map((r) => [r.from, r.to]), [[T, T], [T + HOUR, T + 2 * HOUR]]);
  assert.equal(fs.statSync(a.file).mode & 0o777, 0o600);
  a.note({ fetchedAt: T + 3 * HOUR, prices: {} }, list);
  a.note(undefined, list);
  assert.equal(a.load().length, 2);
  now = T + PRICE_KEEP_MS + 2 * PRICE_GRACE_MS;
  a.note(table(now), list);
  assert.equal(a.load().length, 1);
  for (const bad of ['', '{', '[]', '{"format":1,"readings":[1,{"from":"x"},{"from":1,"to":2,"models":{"a":1}}]}']) {
    fs.writeFileSync(a.file, bad);
    const again = new PriceHistory({ file: a.file, now: () => now });
    assert.deepEqual(again.load(), [], bad);
    again.note(table(now), list);
    assert.equal(again.load().length, 1);
  }
  a.clear();
  assert.equal(fs.existsSync(a.file), false);
  assert.deepEqual(a.load(), []);
  a.clear();
});

test('a DeepSeek snapshot spans both peak and off-peak calls without freezing the rate at fetch time', () => {
  const h = history();
  const shipped = loadOfficial(new URL('../data/official-prices.json', import.meta.url));
  h.note(table(T, { 'deepseek-flash': price([0.075, 0.3]) }), shipped);
  const compare = comparer(new PriceHistory({ file: h.file }).load());
  assert.equal(compare(row('deepseek/deepseek-flash', T)).oc, 150_000_000);
  assert.equal(compare(row('deepseek/deepseek-flash', T + HOUR)).oc, 75_000_000);
});
