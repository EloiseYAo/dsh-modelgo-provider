/**
 * The saving against official prices is read from the rows alone: each
 * compared call carries what it would have cost at the official price (`oc`)
 * and its currency (`cur`), both fixed when it was made. Totals and the turn
 * by turn figures add the same fixed-point amounts, so a net zero is zero.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { callOf, summarize, usageRow, compareUnits } from '../lib/usage.js';
import { loadClient } from './support/browser.js';

const now = Date.parse('2026-12-23T05:00:00Z');
const row = (over) => ({ t: now - 1000, m: 'gpt-5.5', s: 'S', i: 1000, o: 0, cr: 0, cw: 0, c: 0.1, cur: 'USD', ...over });

test('a row keeps the official cost and currency it was compared at, only with its estimate', () => {
  const at = { time: now, sessionId: 'S', model: 'gpt-5.5', usage: { inputTokens: 1000 } };
  assert.deepEqual(usageRow({ ...at, estimate: { cost: 0.003, currency: 'USD' }, official: 0.005 }), { t: now, m: 'gpt-5.5', i: 1000, o: 0, cr: 0, cw: 0, s: 'S', c: 0.003, cur: 'USD', oc: 0.005 });
  assert.equal('oc' in usageRow({ ...at, estimate: { cost: 0.003, currency: 'USD' } }), false, 'not compared: no official cost');
  assert.deepEqual(Object.keys(usageRow({ ...at, official: 0.005 })).sort(), ['cr', 'cw', 'i', 'm', 'o', 's', 't'], 'no estimate: neither');
});

test('only rows compared when made are in the saving, in the page\'s currency, whatever price is passed now', () => {
  const rows = [
    row({ oc: 0.15, c: 0.1 }),
    row({ c: 0.1 }), // made when it could not be compared
    row({ oc: 0.15, c: 0.1, cur: 'CNY' }), // another currency
    { t: now - 900, m: 'gpt-5.5', s: 'S', i: 1000, o: 0, cr: 0, cw: 0, c: 0.1 }, // before this version
  ];
  const sum = summarize(rows, { now, range: 'all', currency: 'USD', price: () => ({ cost: 1, base: 1, saved: 0 }), official: () => 99 });
  assert.deepEqual([sum.vsOfficial.calls, sum.vsOfficial.uncounted], [1, 3]);
  assert.ok(Math.abs(sum.vsOfficial.saved - 0.05) < 1e-12);
  assert.equal(sum.currency, 'USD');
  assert.ok(Math.abs(sum.total.cost - 0.3) < 1e-12, 'the CNY row is not added to the USD total');
  assert.equal(sum.total.unpriced, 1);
  assert.equal(callOf(rows[0], undefined, 'USD').official, 0.15);
  assert.equal(callOf(rows[1], undefined, 'USD').official, undefined);
  assert.equal(callOf(rows[2], undefined, 'USD').official, undefined, 'another currency: not on the page');
  assert.equal(callOf(rows[2], undefined, 'USD').cost, undefined);
});

test('a net zero is zero, in the totals and turn by turn; a real tiny difference is not lost', async () => {
  const groups = [
    ['zero mix', [[0.1, 0.08], [0.1, 0.12]], 0],
    ['zero mix 2', [[0.1, 0.15], [0.2, 0.15]], 0],
    ['tiny', [[0.000004, 0.000005]], 0.000001],
  ];
  for (const [what, pairs, net] of groups) {
    const rows = pairs.map(([c, oc], j) => row({ t: now - 100 + j * 10, c, oc }));
    const sum = summarize(rows, { now, range: 'all', currency: 'USD' });
    assert.equal(sum.vsOfficial.saved, net, `${what}: total`);
    assert.equal(sum.bySession[0].vsOfficial.saved, net, `${what}: session`);
    assert.equal(rows.reduce((units, r) => units + compareUnits(r.oc) - compareUnits(r.c), 0) / 1e8, net, `${what}: the same units`);
    const calls = rows.map((r) => callOf(r, undefined, 'USD'));
    const summary = { ...sum, calls, enabled: true, currency: 'USD', catalog: 'ok', sessionId: 'S', file: 'demo' };
    const events = { S: [{ type: 'turn/start', time: now - 500, data: { turn: 1 } }, ...rows.map((r, j) => ({ type: 'assistant/message', time: r.t, data: { turn: 1, step: j + 1, message: { source: { provider: 'modelgo', model: r.m } }, usage: { inputTokens: r.i } } }))] };
    const answer = async (name) => ({ ok: true, value: ({ models: { models: [] }, image: { models: [] }, pricing: { enabled: true, prices: {}, unpriced: [], currency: 'USD' }, sessionUsage: summary, usage: summary })[name] ?? {} });
    const client = loadClient({ lang: 'zh', events, answer });
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const view = client.mount('conversation.view#modelgo-session', { sessionId: 'S' });
    await view.settle();
    const lines = view.text().match(/比官方价(省|多花) \S+/g);
    const expected = net === 0 ? '比官方价省 $0' : '比官方价省 <$0.0001';
    assert.deepEqual([...new Set(lines)], [expected], `${what}: every place on the tab`);
  }
});
