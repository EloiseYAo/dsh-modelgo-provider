import test from 'node:test';
import assert from 'node:assert/strict';
import { BREAKDOWN_LIMITS, inputBreakdown } from '../lib/breakdown.js';
import { inputsOf, summarize } from '../lib/usage.js';
import { estimateCall, parsePrice } from '../lib/pricing.js';
import { COMPARE_UNITS } from '../lib/usage.js';

const text = (value) => ({ type: 'text', text: value });
// What the count reads is counted, not how long it takes: a busy machine cannot fail these, and reading any of it does.
/** A list that counts every look at it besides its length. */
const watchedList = (list) => {
  const seen = { looks: 0 };
  const look = (how) => (target, key, ...rest) => { if (key !== 'length') seen.looks += 1; return Reflect[how](target, key, ...rest); };
  seen.list = new Proxy(list, { get: look('get'), has: look('has'), getOwnPropertyDescriptor: look('getOwnPropertyDescriptor'), ownKeys: (target) => { seen.looks += 1; return Reflect.ownKeys(target); } });
  return seen;
};
/** An object with one more field, which counts each time it is read. */
const watchedField = (object, name, value) => {
  const seen = { looks: 0 };
  seen.object = Object.defineProperty(object, name, { enumerable: true, get: () => { seen.looks += 1; return value; } });
  return seen;
};

const MB = 1024 * 1024;
/**
 * The breakdown, held to taking next to no memory: a copy of the bytes, or a list made as long as the one refused,
 * is at least 32 MB here, and is seen even where only a length or the raw bytes were read.
 */
const lean = (options) => {
  const used = () => { const { heapUsed, external } = process.memoryUsage(); return heapUsed + external; };
  const before = used();
  const value = inputBreakdown(options);
  const taken = used() - before;
  assert.ok(taken < 8 * MB, `${Math.round(taken / MB)} MB taken`);
  return value;
};

test('round 2: the budget is checked before the work, in one pass', () => {
  const sparse = watchedList(new Array(9_000_000));
  assert.equal(lean({ messages: [{ role: 'assistant', content: sparse.list }] }), undefined);
  assert.equal(sparse.looks, 0, 'a huge sparse list of assistant blocks');
  // Given up at the message that goes past the budget, before a block of any message is read.
  const blocks = watchedList(Array(30_000).fill(text('x')));
  const same = watchedList(Array(400).fill({ role: 'assistant', content: blocks.list }));
  assert.equal(lean({ messages: same.list }), undefined);
  assert.equal(blocks.looks, 0, 'the same blocks over and over');
  assert.equal(same.looks, Math.floor(BREAKDOWN_LIMITS.blocks / 30_000) + 1, 'each message looked at once, up to the budget');
  // Binary in a tool schema ends the count there: neither what it holds nor what follows is walked.
  for (const [name, binary] of Object.entries({ 'an ArrayBuffer': new ArrayBuffer(32 * MB), 'a DataView': new DataView(new ArrayBuffer(32 * MB)) })) {
    const inside = watchedField(binary, 'extra', 'x');
    const after = watchedField({ data: inside.object }, 'later', 'x');
    assert.equal(lean({ tools: [{ name: 't', parameters: after.object }] }), undefined, name);
    assert.deepEqual([inside.looks, after.looks], [0, 0], `${name} in a tool schema`);
  }
  // A block type this plugin does not know is its framing only: binary in it is never walked.
  const unknown = watchedField({ type: 'binary' }, 'data', Buffer.alloc(32 * MB));
  assert.deepEqual(lean({ messages: [{ role: 'tool', content: [unknown.object] }] }), { tr: 4, un: 4 });
  assert.equal(unknown.looks, 0, 'unknown binary block');
  // A file attachment is read for its name only: bytes in it are never walked.
  const attached = watchedField({ name: 'a' }, 'data', new Uint8Array(32 * MB));
  assert.deepEqual(lean({ messages: [{ role: 'tool', content: [{ type: 'file', attachment: attached.object }] }] }), { tr: 25 });
  assert.equal(attached.looks, 0, 'file with bytes');
  // A file block is its handle: the name and a fixed few tokens, whatever else the attachment holds.
  const file = inputBreakdown({ messages: [{ role: 'user', content: [{ type: 'file', attachment: { attachmentId: 'x', name: 'report.pdf', bytes: 9e9, extra: { deep: 'x'.repeat(10_000) } } }] }] });
  assert.ok(file.um > 0 && file.um < 40, `file ${file.um}`);
  // Large real requests are still counted.
  const tools = Array.from({ length: 240 }, (_, i) => ({ name: `tool${i}`, description: 'tool doc '.repeat(110), parameters: { type: 'object', properties: Object.fromEntries(Array.from({ length: 12 }, (_, j) => [`arg${j}`, { type: 'string', description: 'plain description' }])) } }));
  const messages = Array.from({ length: 3500 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [text('0123456789'.repeat(100))] }));
  assert.ok(inputBreakdown({ tools, messages }).td > 0);
  assert.ok(inputBreakdown({ messages: Array(10_000).fill({ role: 'assistant', content: [text('数'.repeat(400))] }) }).ar > 0);
  assert.ok(inputBreakdown({ messages: Array(20_001).fill({ role: 'user', content: [text('ok')] }) }).um > 0, 'twenty thousand short messages');
  assert.ok(BREAKDOWN_LIMITS.messages >= 50_000);
});

test('round 2: a known block without its fields, or a tool that is not an object, gives no breakdown', () => {
  for (const [name, options] of Object.entries({
    'text without text': { messages: [{ role: 'assistant', content: [{ type: 'text', value: 'abc'.repeat(10_000) }] }], system: 'a' },
    'reasoning without text': { messages: [{ role: 'assistant', content: [{ type: 'reasoning' }] }], system: 'a' },
    'a tool call without a name': { messages: [{ role: 'assistant', content: [{ type: 'tool-call', id: 'c', arguments: '{}' }] }], system: 'a' },
    'a tool call whose arguments are not text': { messages: [{ role: 'assistant', content: [{ type: 'tool-call', id: 'c', name: 'n', arguments: { a: 1 } }] }], system: 'a' },
    'an image without an attachment': { messages: [{ role: 'user', content: [{ type: 'image' }] }], system: 'a' },
    'a file without a name': { messages: [{ role: 'user', content: [{ type: 'file', attachment: {} }] }], system: 'a' },
    'a tool addition without a tool name': { messages: [{ role: 'developer', content: [{ type: 'tool-addition' }] }], system: 'a' },
    'a null tool': { tools: [null] },
    'a tool that is a string': { tools: ['read'], system: 'a' },
  })) assert.equal(inputBreakdown(options), undefined, name);
  // An empty text is still text.
  assert.ok(inputBreakdown({ messages: [{ role: 'user', content: [text('')] }] }).um > 0);
});

test('round 2: a failed skill call and a reused call id are tool results, not loaded skills', () => {
  const call = (name, id = 'abc') => ({ role: 'assistant', content: [{ type: 'tool-call', name, id, arguments: '{}' }] });
  const result = (extra = {}) => ({ role: 'tool', toolCallId: 'abc', content: [text('body '.repeat(250))], ...extra });
  const failed = inputBreakdown({ messages: [call('skill'), result({ isError: true })] });
  assert.equal(failed.sk, undefined);
  assert.ok(failed.tr > 200);
  const loaded = inputBreakdown({ messages: [call('skill'), result({ isError: false })] });
  assert.ok(loaded.sk > 200);
  const reused = inputBreakdown({ messages: [call('skill'), result({ content: [] }), call('read'), result()] });
  assert.ok(!(reused.sk > 4), `reused ${JSON.stringify(reused)}`);
  assert.ok(reused.tr > 200);
});

test('round 2: no input cost when a cache read had no price; an assumed cache-write price still gives one', () => {
  const base = { currency: 'USD', input: 3, output: 15, cacheRead: 0, cacheWrite: 3 };
  assert.equal(estimateCall({ ...base, cacheReadUnset: true }, { inputTokens: 0, cacheReadTokens: 123_456, outputTokens: 23 }, 0).inputCost, undefined);
  assert.equal(estimateCall({ ...base, cacheReadUnset: true }, { inputTokens: 10, cacheReadTokens: 0, outputTokens: 23 }, 0).inputCost, 0.00003, 'no cache read: the unset price is not used');
  assert.equal(estimateCall({ ...base, cacheWriteAssumed: true }, { cacheWriteTokens: 65_432, outputTokens: 3 }, 0).inputCost, 0.196296);
  assert.equal(estimateCall({ ...base, cacheRead: 0, free: true }, { inputTokens: 0, cacheReadTokens: 10, outputTokens: 0 }, 0).inputCost, 0, 'a price of nothing that was set');
  // A context band that sets its own cache-read price is known; one that leaves it out is not.
  const { price } = parsePrice({ model_id: 'm', type: 'chat', pricing: { input_per_1m: '3', output_per_1m: '15', currency: 'USD', mode: 'token' }, pricing_rules: [
    { dimension: 'context_length', min: 100000, input_per_1m: '6', output_per_1m: '30', cache_read_per_1m: '0.6' },
  ] });
  assert.ok(price?.cacheReadUnset, JSON.stringify(price));
  {
    assert.equal(estimateCall(price, { inputTokens: 1000, cacheReadTokens: 1000, outputTokens: 0 }, 0).inputCost, undefined, 'base band: unset');
    assert.ok(estimateCall(price, { inputTokens: 100_000, cacheReadTokens: 1000, outputTokens: 0 }, 0).inputCost > 0, 'long band: set');
  }
});

const T = Date.parse('2026-12-21T02:00:00Z');
const row = (over = {}) => ({ t: T, i: 1_000_000, o: 0, cr: 0, cw: 0, s: 's', m: 'one', c: 1, cur: 'USD', ic: 1, b: { tr: 1 }, ...over });
const inputs = (rows) => summarize(rows, { now: T + 5000, range: 'all', currency: 'USD' }).inputs;

test('round 2: the input cost total is the stored costs added in fixed point, whatever the split', () => {
  const one = inputs([row({ i: 812_000, c: 1.015, ic: 1.015, b: { tr: 1 } })]);
  const two = inputs([row({ i: 812_000, c: 1.015, ic: 1.015, b: { tr: 7, um: 11 } })]);
  assert.equal(one.costUnits, Math.round(1.015 * COMPARE_UNITS));
  assert.equal(two.costUnits, one.costUnits);
  const many = inputs(Array.from({ length: 10 }, () => row({ c: 0.1, ic: 0.1 })));
  assert.equal(many.costUnits, COMPARE_UNITS, 'ten dimes are one dollar');
  // Calls priced in another currency are counted apart, for the wording.
  assert.equal(inputs([row({ cur: 'EUR' })]).otherCurrency, 1);
});

test('round 2: a breakdown or usage that does not hold is left out of the card, the row still counts elsewhere', () => {
  const huge = inputs([row({ b: { tr: 1e308, um: 1e308 } }), row({ b: { sk: 1 }, i: 100, c: 0.1, ic: 0.1 })]);
  assert.equal(huge.calls, 1);
  assert.deepEqual(Object.keys(huge.tokens), ['sk']);
  assert.equal(inputs([row({ b: { tr: 2 ** 53 } })]).calls, 0, 'past a safe integer');
  for (const bad of [{ i: '70' }, { cr: -1 }, { cw: NaN }, { o: Infinity }, { i: null }]) {
    const got = inputs([row(bad)]);
    assert.equal(got.calls + got.uncovered, 0, JSON.stringify(bad));
  }
  assert.equal(summarize([row({ i: '70' })], { now: T + 5000, range: 'all', currency: 'USD' }).total.calls, 1, 'the row still counts as a call');
  assert.equal(inputsOf([], 'USD').costUnits, 0);
});
