/**
 * Prices are an extra: a price cache whose inner shape is wrong is no cache,
 * and any fault in the price table on the way to listing models, binding one
 * or metering a call falls back to "no price". Models are listed, chats run,
 * calls are recorded (without an estimate).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlugin } from './support/host.js';
import { Pricing } from '../lib/pricing.js';

const ID = 'gpt-5.5';
const URL_ = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
const good = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const CASES = [
  ['hidden prices null', { hiddenState: { prices: null, at: Date.now() } }],
  ['hidden price not an object', { hiddenState: { prices: { other: 7 }, at: Date.now() } }],
  ['peaks an object', { prices: { [ID]: { ...good, peaks: {} } } }],
  ['tiers an object', { prices: { [ID]: { ...good, tiers: {} } } }],
  ['a tier without numbers', { prices: { [ID]: { ...good, tiers: [{ min: 'x' }] } } }],
  ['a price that is null', { prices: { [ID]: null } }],
  ['an input that is a string', { prices: { [ID]: { ...good, input: '1' } } }],
  ['unpriced an object', { unpriced: {} }],
  ['fresh a list', { fresh: [] }],
];

const write = (over) => {
  process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-broken-'));
  const dir = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prices-modelgo.json'), JSON.stringify({ format: 9, url: URL_, fetchedAt: Date.now(), prices: { [ID]: good }, fresh: { [ID]: {} }, unpriced: [], ...over }));
  return dir;
};

test('a price cache whose inner shape is wrong is no cache', () => {
  for (const [what, over] of CASES) {
    const dir = write(over);
    const pricing = new Pricing({ cacheDir: dir, fetchImpl: async () => new Response('down', { status: 400 }) });
    assert.equal(pricing.loadDisk('modelgo', URL_), undefined, what);
  }
  const dir = write({});
  assert.ok(new Pricing({ cacheDir: dir }).loadDisk('modelgo', URL_), 'a sound one reads');
});

test('a bad price cache never empties the model list, stops a chat or loses a call', async () => {
  for (const [what, over] of CASES) {
    write(over);
    globalThis.fetch = async (u) => (String(u).includes('/v1/models')
      ? Response.json({ data: [{ id: ID, public_protocols: ['openai_responses'] }, { id: 'other', public_protocols: ['openai_chat_completions'] }] })
      : new Response('down', { status: 400 }));
    const plugin = startPlugin({ key: 'test-key-only' });
    assert.equal((await plugin.adapter.listModels('modelgo')).length, 2, `${what}: listed`);
    await assert.doesNotReject(plugin.adapter.bind('modelgo'), `${what}: bound`);
    assert.doesNotThrow(() => plugin.adapter.host.onUsage({ provider: 'modelgo', model: ID, sessionId: 'A', time: Date.now(), usage: { inputTokens: 100, outputTokens: 10 } }), `${what}: metered`);
    const usage = await plugin.call('usage');
    assert.equal(usage.ok, true, what);
    assert.equal(usage.value.total.calls, 1, `${what}: the call recorded`);
    plugin.dispose();
  }
});

test('a fault in a price read from the catalog itself is a missing price, not a failed list', async () => {
  // A table whose model price would throw where it is used (as a bad entry that slipped past checks might).
  write({});
  globalThis.fetch = async (u) => (String(u).includes('/v1/models')
    ? Response.json({ data: [{ id: ID, public_protocols: ['openai_responses'] }] })
    : new Response('down', { status: 400 }));
  const plugin = startPlugin({ key: 'test-key-only' });
  const original = Pricing.prototype.peek;
  Pricing.prototype.peek = function peek() { const value = original.apply(this, arguments); return value && { ...value, prices: new Proxy({}, { get: () => { throw new Error('bad table'); } }) }; };
  try {
    assert.equal((await plugin.adapter.listModels('modelgo')).length, 1);
    await assert.doesNotReject(plugin.adapter.bind('modelgo'));
    assert.doesNotThrow(() => plugin.adapter.host.onUsage({ provider: 'modelgo', model: ID, sessionId: 'A', time: Date.now(), usage: { inputTokens: 100 } }));
    assert.equal((await plugin.call('usage')).value.total.calls, 1);
  } finally {
    Pricing.prototype.peek = original;
    plugin.dispose();
  }
});
