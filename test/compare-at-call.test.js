/**
 * Money saved against official prices is decided when the call is made, and
 * kept with it (lib/official.js officialAtCall, lib/usage.js usageRow): what
 * the catalog says later never moves a recorded call in or out of the
 * comparison. Run through the plugin as the host runs it: the catalog read,
 * the call metered, the usage pages asked.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlugin } from './support/host.js';

// The shipped list checked gpt-5.5 at 5 / 30, cache read 0.5 (data/official-prices.json).
const ID = 'gpt-5.5';
const base = () => ({
  model_id: ID,
  pricing: { currency: 'USD', input_per_1m: 3, output_per_1m: 18, cache_read_per_1m: 0.3 },
  promotion: { original_input_per_1m: 5, original_output_per_1m: 30, original_cache_read_per_1m: 0.5 },
});

/** A plugin on a fresh home whose catalog lists `state.item`, changed by the test between reads. */
async function setup(item) {
  const id = item.model_id;
  process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-at-call-'));
  const state = { item };
  globalThis.fetch = async (u) => {
    const url = String(u);
    if (url.includes('/v1/models')) return Response.json({ data: [{ id, public_protocols: ['openai_responses'] }] });
    if (url.includes('site-announcements') || url.includes('include_hidden')) return Response.json({ data: { items: [] } });
    return Response.json({ data: { items: [state.item] } });
  };
  const plugin = startPlugin({ key: 'test-key-only' });
  await plugin.call('pricing');
  const record = (usage, time = Date.now()) => plugin.adapter.host.onUsage({ provider: 'modelgo', model: id, sessionId: 'S', time, usage });
  const change = async (next) => { state.item = next; await plugin.call('pricing', { refresh: true }); };
  const session = async () => (await plugin.call('sessionUsage', { sessionId: 'S' })).value;
  const usage = async () => (await plugin.call('usage', { range: 'all' })).value;
  return { plugin, record, change, session, usage };
}
const brief = (vs) => [vs.calls, vs.uncounted, Number(vs.official.toFixed(6)), Number(vs.cost.toFixed(6)), Number(vs.saved.toFixed(6))];

test('a call compared when it was made keeps its comparison whatever the catalog says later', async () => {
  const { plugin, record, change, session, usage } = await setup(base());
  record({ inputTokens: 1_000_000 });
  const first = await session();
  assert.deepEqual(brief(first.vsOfficial), [1, 0, 5, 3, 2], 'at the checked 5 against the 3 billed');
  assert.equal(first.calls[0].official, 5);
  assert.deepEqual(brief((await usage()).vsOfficial), [1, 0, 5, 3, 2], 'the usage page, the same figure');
  for (const later of [
    { ...base(), promotion: { original_input_per_1m: 50, original_output_per_1m: 250 } },
    { ...base(), promotion: undefined },
    { ...base(), pricing: { ...base().pricing, input_per_1m: 4.5 }, pricing_rules: [{ dimension: 'context_length', min: 0, max: 1000, input_per_1m: 3, output_per_1m: 18 }, { dimension: 'context_length', min: 1001, input_per_1m: 9, output_per_1m: 40 }] },
  ]) {
    await change(later);
    assert.deepEqual(brief((await session()).vsOfficial), [1, 0, 5, 3, 2], JSON.stringify(later));
  }
  plugin.dispose();
});

test('a call that could not be compared when it was made stays out, though the catalog later makes it look comparable', async () => {
  const band = { dimension: 'context_length', min: 0, input_per_1m: 3, output_per_1m: 18 };
  const cases = [
    ['priced in CNY', { ...base(), pricing: { ...base().pricing, currency: 'CNY' } }, { inputTokens: 1_000_000 }],
    ['one band, not from zero', { ...base(), pricing_rules: [{ ...band, min: 65536, input_per_1m: 4, output_per_1m: 24, label: 'long' }] }, { inputTokens: 1_000_000 }],
    ['a higher band without a label', { ...base(), pricing_rules: [band, { ...band, min: 65536, input_per_1m: 4, output_per_1m: 24 }] }, { inputTokens: 1_000_000 }],
    ['service tiers on input', { ...base(), price_tiers: [3, 7].map((price) => ({ bucket: 'input', price })) }, { inputTokens: 1_000_000 }],
    ['service tiers on input, the head not the cheapest', { ...base(), price_tiers: [1, 3, 7].map((price) => ({ bucket: 'input', price })) }, { inputTokens: 1_000_000 }],
    ['service tiers on output only', { ...base(), price_tiers: [18, 40].map((price) => ({ bucket: 'output', price })) }, { outputTokens: 1_000_000 }],
    ['no cache-read price, cache read used', { ...base(), pricing: { ...base().pricing, cache_read_per_1m: undefined } }, { cacheReadTokens: 1_000_000 }],
    ['a cache write the catalog prices by assumption', base(), { inputTokens: 1000, cacheWriteTokens: 1_000_000 }],
  ];
  for (const [what, item, used] of cases) {
    const { plugin, record, change, session } = await setup(item);
    record(used);
    const before = await session();
    assert.equal(before.vsOfficial.calls, 0, `${what}: not compared when made`);
    assert.equal(before.calls[0].official, undefined, what);
    await change(base());
    const after = await session();
    assert.equal(after.vsOfficial.calls, 0, `${what}: and not later, at a flat USD price`);
    assert.equal(after.vsOfficial.saved, 0, what);
    plugin.dispose();
  }
});

test('the usage pages say the currency the calls were priced in, and never add two currencies', async () => {
  const { plugin, record, change, session, usage } = await setup({ ...base(), pricing: { ...base().pricing, currency: 'CNY' } });
  record({ inputTokens: 10_000, outputTokens: 100 });
  const cny = await session();
  assert.equal(cny.currency, 'CNY');
  assert.equal((await usage()).currency, 'CNY');
  assert.ok(Math.abs(cny.total.cost - 0.0318) < 1e-9);
  await change(base());
  const usd = await session();
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.total.cost, 0, 'a CNY estimate is not a USD one');
  assert.equal(usd.vsOfficial.calls, 0);
  plugin.dispose();
});

test('a peak-hour call is compared at the base official price: it may cost more', async () => {
  const now = Date.now();
  const hour = new Date(now).getUTCHours();
  const peak = { dimension: 'peak_time', mode: 'multiplier', rate: 2, timezone: 'UTC', start_time: `${String(hour).padStart(2, '0')}:00`, end_time: `${String((hour + 1) % 24).padStart(2, '0')}:00`, weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], label: 'peak' };
  const { plugin, record, session } = await setup({ ...base(), pricing_rules: [peak] });
  record({ inputTokens: 1_000_000 }, now);
  assert.deepEqual(brief((await session()).vsOfficial), [1, 0, 5, 6, -1]);
  plugin.dispose();
});

test('calls recorded before this version keep their cost and are not compared', async () => {
  const { plugin, session } = await setup(base());
  const file = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'usage-modelgo.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ t: Date.now() - 1000, m: ID, s: 'S', i: 1_000_000, o: 0, cr: 0, cw: 0, c: 3 })}\n`);
  const value = await session();
  assert.equal(value.total.cost, 3);
  assert.deepEqual([value.vsOfficial.calls, value.vsOfficial.uncounted], [0, 1]);
  plugin.dispose();
});

test('the struck-out price, the discount and the saving are one set of figures: the checked ones', async () => {
  globalThis.mockDshVersion = '0.3.0-rc.4';
  // Checked at 5 / 30; the catalog now strikes out 5.10 / 30.60 (within the tolerance) and bills 5.01 / 30.06.
  const drift = { ...base(), pricing: { currency: 'USD', input_per_1m: 5.01, output_per_1m: 30.06, cache_read_per_1m: 0.3 }, promotion: { original_input_per_1m: 5.1, original_output_per_1m: 30.6, original_cache_read_per_1m: 0.51 } };
  const { plugin, record, session } = await setup(drift);
  const page = (await plugin.call('pricing')).value;
  const off = page.official.models[ID];
  assert.deepEqual([off.input, off.output, off.official], [5, 30, true], 'the price shown is the one checked');
  assert.equal(off.discount, undefined, 'not cheaper than 5 / 30: no discount');
  const listed = await plugin.adapter.listModels('modelgo');
  assert.equal(listed.find((m) => m.id === ID)?.badge, undefined, 'the picker shows none either');
  record({ inputTokens: 1_000_000 });
  assert.deepEqual(brief((await session()).vsOfficial), [1, 0, 5, 5.01, -0.01], 'and the saving says it cost more');
  delete globalThis.mockDshVersion;
  plugin.dispose();
});

test('DeepSeek records the vendor price at request start, even when recording after peak hours', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-25T18:01:00+08:00'));
  const { plugin, record, usage, session } = await setup({
    model_id: 'deepseek-flash',
    pricing: { currency: 'USD', input_per_1m: 0.075, output_per_1m: 0.3, cache_read_per_1m: 0.0015 },
  });
  t.after(() => plugin.dispose());
  const tokens = { inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 500_000 };
  record(tokens, Date.parse('2026-12-25T17:59:59+08:00'));
  record(tokens, Date.parse('2026-12-25T18:00:00+08:00'));
  assert.deepEqual(brief((await usage()).vsOfficial), [2, 0, 0.0675, 0.0225, 0.045]);
  assert.deepEqual(brief((await session()).vsOfficial), [2, 0, 0.0675, 0.0225, 0.045]);
});
