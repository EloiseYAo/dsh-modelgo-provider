import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrice } from '../lib/pricing.js';
import { peakHint, peakNow, unitNow } from '../lib/peak.js';

const item = (model_id, input, output, rules = []) => ({ model_id, pricing: { input_per_1m: input, output_per_1m: output, currency: 'USD', mode: 'token' }, pricing_rules: rules });
const window = (start, end, extra = {}) => ({ dimension: 'peak_time', label: `${start}–${end}`, start_time: start, end_time: end, timezone: 'Asia/Shanghai', mode: 'multiplier', rate: '2', input_per_1m: '9', output_per_1m: '9', ...extra });
const table = (...items) => Object.fromEntries(items.map((i) => { const { id, price } = parsePrice(i); return [id, price]; }));
// Shanghai wall clock → epoch ms.
const cst = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h - 8, min);
const MON = [2026, 12, 21];
const SAT = [2026, 12, 19];

const prices = table(
  item('busy', '1', '4', [window('09:00', '12:00')]),
  item('flash', '0.2', '1'),
  item('mini', '0.5', '2'),
  item('half', '0.5', '9'),
  item('dearer', '3', '15'),
  item('also-busy', '0.3', '1.5', [window('09:00', '12:00', { rate: '3' })]),
);
const shown = ['busy', 'flash', 'mini', 'half', 'dearer', 'also-busy'].map((id) => ({ id, name: id === 'flash' ? 'Flash' : id }));

test('in a peak window: the multiplier, the end, and the two that cost least now, by how much', () => {
  const now = cst(...MON, 10, 15);
  const hint = peakHint({ prices, model: 'busy', candidates: shown, now });
  assert.equal(hint.peak, true);
  assert.equal(hint.rate, 2);
  assert.equal(hint.end, '12:00');
  assert.equal(hint.endsAt, cst(...MON, 12, 0));
  assert.equal(hint.timeZone, 'Asia/Shanghai');
  assert.deepEqual(hint.current, { input: 2, output: 8 }, 'base × rate, not the rule\'s display figures');
  assert.deepEqual(hint.cheaper.map((c) => [c.id, c.name, c.input, c.output]), [['flash', 'Flash', 0.2, 1], ['mini', 'mini', 0.5, 2]]);
  assert.ok(Math.abs(hint.cheaper[0].inputOff - 0.9) < 1e-12);
  assert.ok(Math.abs(hint.cheaper[0].outputOff - 0.875) < 1e-12);
  const busy = peakHint({ prices, model: 'busy', candidates: [{ id: 'also-busy' }], now }).cheaper[0];
  assert.deepEqual([+busy.input.toFixed(6), busy.output, busy.peak], [0.9, 4.5, true], 'a model also in its peak is compared at its peak price');
});

test('outside the window, at the weekend, and for a model without peak hours there is no hint', () => {
  assert.deepEqual(peakHint({ prices, model: 'busy', candidates: shown, now: cst(...MON, 12, 0) }), { peak: false }, 'the end is not in it');
  assert.deepEqual(peakHint({ prices, model: 'busy', candidates: shown, now: cst(...MON, 8, 59) }), { peak: false });
  assert.deepEqual(peakHint({ prices, model: 'busy', candidates: shown, now: cst(...SAT, 10) }), { peak: false }, 'no weekdays named: Monday to Friday');
  assert.deepEqual(peakHint({ prices, model: 'flash', candidates: shown, now: cst(...MON, 10) }), { peak: false });
  assert.deepEqual(peakHint({ prices, model: 'unknown', candidates: shown, now: cst(...MON, 10) }), { peak: false });
  const weekend = table(item('w', '1', '4', [window('09:00', '12:00', { weekdays: ['sat', 'sun'] })]));
  assert.equal(peakHint({ prices: weekend, model: 'w', now: cst(...SAT, 10) }).peak, true, 'named days are followed');
});

test('nothing cheaper: the window and its end alone', () => {
  const hint = peakHint({ prices, model: 'busy', candidates: shown.filter((c) => ['busy', 'dearer', 'half'].includes(c.id)), now: cst(...MON, 11) });
  assert.equal(hint.peak, true);
  assert.deepEqual(hint.cheaper, [], 'half is cheaper on input only, so it is not offered');
});

test('a model whose output price is 0 is never offered, however cheap it looks', () => {
  const now = cst(...MON, 10);
  const some = { ...prices, ...table(item('free-output', '0.04', '0'), item('free-input', '0', '1')) };
  const offered = peakHint({ prices: some, model: 'busy', candidates: [{ id: 'free-output' }, { id: 'free-input' }, ...shown], now }).cheaper.map((c) => c.id);
  assert.deepEqual(offered, ['free-input', 'flash']);
});

test('a window past midnight ends the next morning; a rule with its own prices gives its ratio', () => {
  const night = table(item('n', '1', '4', [window('22:00', '02:00')]), item('p', '1', '4', [window('09:00', '12:00', { mode: 'fixed', rate: undefined, input_per_1m: '1.5', output_per_1m: '6' })]));
  const late = peakNow(night.n, cst(...MON, 23, 30));
  assert.equal(late.endsAt, cst(2026, 12, 22, 2, 0));
  assert.equal(peakNow(night.n, cst(2026, 12, 22, 1)).end, '02:00');
  assert.equal(peakNow(night.p, cst(...MON, 10)).rate, 1.5);
  assert.deepEqual(unitNow(night.p, cst(...MON, 10)), { input: 1.5, output: 6 });
  assert.deepEqual(unitNow(night.p, cst(...MON, 13)), { input: 1, output: 4 });
});
