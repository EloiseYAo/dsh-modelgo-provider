import test from 'node:test';
import assert from 'node:assert/strict';
import { BREAKDOWN_LIMITS, inputBreakdown } from '../lib/breakdown.js';
import { inputsOf, phasesOf, summarize, usageRow } from '../lib/usage.js';
import { estimateCall } from '../lib/pricing.js';

const text = (value) => ({ type: 'text', text: value });
const user = (content, kind = 'user') => ({ role: 'user', source: { kind }, content });

test('a count that fails anywhere gives no breakdown at all, never a part of one', () => {
  const loop = {}; loop.self = loop;
  const cases = {
    'a tool list with a cycle': { tools: [loop], system: 'a' },
    'an unknown block with a cycle': { messages: [user([{ type: 'unknown', loop }])] },
    'a BigInt in a tool schema': { tools: [{ name: 'demo', parameters: { a: 1n } }], system: 'a' },
    'a getter that throws in a block': { messages: [user([text('x'), { type: 'odd', get data() { throw new Error('no'); } }])] },
    'a getter that throws in a tool': { tools: [{ name: 'x', get parameters() { throw new Error('no'); } }], system: 'a' },
    'content that is a string, not blocks': { messages: [user('abc'.repeat(5000))], system: 'a' },
    'a message that is not an object': { messages: [null, user([text('x')])] },
    'a text block whose text is not text': { messages: [user([{ type: 'text', text: 42 }])] },
    'messages that are not a list': { messages: 'nope', system: 'a' },
    'tools that are not a list': { tools: 7, system: 'a' },
    'a system that is not text': { system: ['a'] },
  };
  for (const [name, options] of Object.entries(cases)) assert.equal(inputBreakdown(options), undefined, name);
});

test('a skill call and a tool result without ids are not each other\'s: the result is a tool result', () => {
  const parts = inputBreakdown({ messages: [
    { role: 'assistant', content: [{ type: 'tool-call', name: 'skill', arguments: '{}' }] },
    { role: 'tool', content: [text('abc'.repeat(500))] },
  ] });
  assert.equal(parts.sk, undefined);
  assert.ok(parts.tr > 300);
});

test('the skill list the host adds to every session is injected content, not a skill the model loaded', () => {
  const parts = inputBreakdown({ messages: [user([text('all skills '.repeat(50))], 'skill-catalog'), user([text('use this')], 'skill-invocation')] });
  assert.ok(parts.ij > 100, 'the catalog');
  assert.ok(parts.sk > 0 && parts.sk < 20, 'only the invoked skill');
});

test('counting has a budget: past it there is no breakdown, and it gives up before measuring', () => {
  const { messages, blocks, depth, chars } = BREAKDOWN_LIMITS;
  // Every limit sits far above a real request.
  assert.ok(messages >= 10_000 && blocks >= 50_000 && depth >= 32 && chars >= 4_000_000);
  const over = (n, make) => Array.from({ length: n }, make);
  assert.equal(inputBreakdown({ messages: new Array(10_000_000) }), undefined, 'a sparse list of ten million');
  assert.equal(inputBreakdown({ messages: over(messages + 1, () => user([text('x')])) }), undefined, 'too many messages');
  assert.equal(inputBreakdown({ messages: [user(over(blocks + 1, () => text('x')))] }), undefined, 'too many blocks');
  let deep = {}; for (let i = 0; i < depth + 2; i += 1) deep = { deep };
  assert.equal(inputBreakdown({ tools: [{ name: 'x', parameters: deep }] }), undefined, 'nested too deep');
  assert.equal(inputBreakdown({ messages: [user([text('x'.repeat(chars + 1))])] }), undefined, 'too much text');
  // A huge tool schema is refused before it is serialised: quickly.
  const huge = { tools: [{ parameters: { data: 'x'.repeat(32 * 1024 * 1024) } }] };
  let start = performance.now();
  assert.equal(inputBreakdown(huge), undefined);
  assert.ok(performance.now() - start < 5, `big schema took ${performance.now() - start} ms`);
  const sparse = { messages: new Array(10_000_000) };
  start = performance.now();
  assert.equal(inputBreakdown(sparse), undefined);
  assert.ok(performance.now() - start < 5, 'sparse list');
  // A large but real request is still counted.
  const real = inputBreakdown({ tools: over(80, (_, i) => ({ name: `t${i}`, description: 'd'.repeat(2000), parameters: { type: 'object', properties: { a: { type: 'string' } } } })), messages: over(2000, () => user([text('中文abcde'.repeat(200))])) });
  assert.ok(real.td > 0 && real.um > 0);
});

test('a call keeps its input cost as estimated then, never more than its whole cost', () => {
  const price = { currency: 'USD', input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25 };
  const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 };
  const estimate = estimateCall(price, usage, 0);
  assert.equal(estimate.inputCost, 1.1);
  const row = usageRow({ time: 1, model: 'm', usage, estimate, input: { um: 5 } });
  assert.equal(row.ic, 1.1);
  assert.ok(row.ic <= row.c);
  // No breakdown, no input cost: it would be read by nothing.
  assert.equal(usageRow({ time: 1, model: 'm', usage, estimate }).ic, undefined);
  assert.equal(usageRow({ time: 1, model: 'm', usage, input: { um: 5 } }).ic, undefined, 'no estimate, none');
});

const T = Date.parse('2026-12-21T02:00:00Z');
const row = (over = {}) => ({ t: T, i: 1_000_000, o: 0, cr: 0, cw: 0, s: 's', m: 'one', c: 1, cur: 'USD', ic: 1, b: { tr: 1 }, ...over });
const inputs = (rows, currency = 'USD') => summarize(rows, { now: T + 5000, range: 'all', price: () => ({ cost: 99, base: 99, saved: 99 }), currency }).inputs;

test('the card\'s money is the input cost stored with each call in the page\'s currency, never priced again', () => {
  // Priced now at 99: ignored; a call in another currency adds its tokens but not its money.
  const got = inputs([row({ m: 'foreign', cur: 'CNY', c: 7, ic: 7, cr: 1_000_000 }), row()]);
  assert.equal(got.calls, 2);
  assert.equal(got.costCalls, 1);
  assert.equal(got.cost.tr, 1);
  assert.equal(got.tokens.tr, 3_000_000);
  assert.ok(!('saved' in got), 'no cache saving amount: the page\'s own tile says it');
  // A call without a stored input cost (no estimate, or recorded before) has tokens only.
  const mixed = inputs([row(), row({ c: undefined, cur: undefined, ic: undefined, b: { um: 1 } }), row({ ic: undefined, b: { um: 1 } })]);
  assert.equal(mixed.costCalls, 1);
  assert.deepEqual(mixed.cost, { tr: 1 });
  assert.deepEqual(mixed.partial.sort(), ['um']);
  // An input cost above the call's cost, or not a number, is not believed.
  assert.equal(inputs([row({ ic: 2 })]).costCalls, 0);
  assert.equal(inputs([row({ ic: 'x' })]).costCalls, 0);
});

test('a breakdown or phases that do not hold are dropped; the rest of the row still counts', () => {
  const bad = [{ tr: -1 }, { zz: 3 }, { tr: 1.5 }, { tr: 'x' }, [1], null, 'tr'];
  for (const b of bad) {
    const got = inputs([row({ b })]);
    assert.equal(got.calls, 0, JSON.stringify(b));
    assert.equal(got.uncovered, 1);
  }
  const ok = { ft: 20, d: 100 };
  for (const sg of [[1000, 0, 0], [-1, 0, 0], [1.5, 0, 0], [1, 2], ['1', 0, 0], { 0: 1 }]) assert.equal(phasesOf([row({ ...ok, sg })]).calls, 0, JSON.stringify(sg));
  assert.equal(phasesOf([row({ ft: 200, d: 100, sg: [0, 0, 0] })]).calls, 0, 'first output after the end');
  assert.equal(phasesOf([row({ ...ok, sg: [10, 20, 30] })]).calls, 1);
  // The row itself still counts in the totals.
  assert.equal(summarize([row({ b: { zz: 1 }, sg: [1000, 0, 0], ft: 20, d: 100 })], { now: T + 5000, range: 'all', currency: 'USD' }).total.calls, 1);
});

test('thinking tokens are told over the same calls the time bar splits', () => {
  const rows = [row({ ft: 20, d: 100, sg: [0, 70, 0], rk: 3 }), row({ ft: 20, d: 90, sg: [60, 0, 0], rk: 999, x: 'aborted' }), row({ d: 80, rk: 50, x: 'error' })];
  const phases = phasesOf(rows);
  assert.equal(phases.calls, 1);
  assert.deepEqual(phases.reasoningTokens, { calls: 1, tokens: 3 });
});

test('the coverage counts only calls with input', () => {
  const got = inputs([row(), row({ t: T + 1, b: undefined }), row({ t: T + 2, i: 0, c: 0, ic: 0, x: 'error', d: 80 })]);
  assert.equal(got.calls, 1);
  assert.equal(got.uncovered, 1);
  assert.equal(inputsOf([], 'USD').calls, 0);
});
