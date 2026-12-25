/**
 * The official prices file is read strictly, and written from the vendors'
 * figures: a field of the wrong type is a broken file (no discount, no saving),
 * and a struck-out price is checked against a vendor's USD price to the
 * catalog's precision, against a converted price at one common rate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listProblems, loadOfficial, officialFor } from '../lib/official.js';
import { parsePrice } from '../lib/pricing.js';
import { buildFile, compare } from '../scripts/official-prices-lib.mjs';

const ID = 'gpt-5.5';
const price = parsePrice({ model_id: ID, pricing: { currency: 'USD', input_per_1m: 3, output_per_1m: 18 }, promotion: { original_input_per_1m: 5, original_output_per_1m: 30 } }).price;
const file = (body) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-strict-')), 'official.json');
  fs.writeFileSync(f, JSON.stringify(body));
  return f;
};
const checked = (entry) => ({ currency: 'USD', catalog_verified: { [ID]: { currency: 'USD', input: 5, output: 30, ...entry } } });

test('a field the official prices file gives with the wrong type makes it broken: no discount, no saving', () => {
  assert.equal(loadOfficial(file(checked({}))).broken, undefined, 'the right types read');
  assert.equal(officialFor(ID, price, loadOfficial(file(checked({})))).official, true);
  const wrong = [
    ['a checked currency that is a number', checked({ currency: 42 })],
    ['a checked currency that is a list', checked({ currency: [] })],
    ['a checked currency that is null', checked({ currency: null })],
    ['a checked price that is a string', checked({ input: '5' })],
    ['a checked cache read that is a string', checked({ cache_read: '0.5' })],
    ['a checked entry that is not an object', { catalog_verified: { [ID]: [5, 30] } }],
    ['the file currency a number', { currency: 42, catalog_verified: {} }],
    ['an overstated entry that is an object', { catalog_overstated: [{ id: ID }] }],
    ['an overstated entry that is empty', { catalog_overstated: [''] }],
    ['a supplement price that is a string', { models: { [ID]: { input: 'x', output: 30 } } }],
    ['an unknown rate schedule', { models: { [ID]: { input: 1, output: 2, peak_rule: 'unknown' } } }],
    ['models that is a list', { models: [] }],
    ['updated that is a number', { updated: 20261223 }],
  ];
  for (const [what, body] of wrong) {
    const list = loadOfficial(file(body));
    assert.equal(list.broken, true, what);
    assert.equal(officialFor(ID, price, list), undefined, `${what}: nothing compared`);
    assert.ok(listProblems(body).length > 0, `${what}: named as a problem`);
  }
});

test('the generator refuses an old file with a field of the wrong type, rather than write over it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-strict-gen-'));
  const put = (name, value) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); return f; };
  const old = JSON.stringify({ updated: '2026-12-01', currency: 'USD', models: {}, catalog_verified: {}, catalog_overstated: [{ id: 'x' }] });
  put('out.json', old);
  const script = fileURLToPath(new URL('../scripts/official-prices.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [
    script, '--catalog', put('catalog.json', { data: { items: [] } }), '--models-dev', put('md.json', {}), '--litellm', put('ll.json', {}),
    '--map', put('map.json', { models: {} }), '--out', path.join(dir, 'out.json'), '--pending', path.join(dir, 'pending.json'), '--date', '2026-12-23', '--write',
  ], { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'), old, 'left as it was');
});

const item = (pricing, promotion) => ({ model_id: ID, vendor: 'OpenAI', output_modalities: ['text'], pricing: { mode: 'token', currency: 'USD', ...pricing }, promotion });
const MAP = { models: { [ID]: { vendor: 'OpenAI', models_dev: ['openai/x'] }, glm: { vendor: 'Z.ai', models_dev: ['zhipuai/glm'] } } };
const usd = (cost) => ({ modelsDev: { openai: { models: { x: { cost } } } } });

test('a vendor\'s own USD price confirms the struck-out price only to the catalog\'s precision, and the file keeps the vendor\'s figures', () => {
  const drift = compare([item({ input_per_1m: '5.01', output_per_1m: '30.06' }, { original_input_per_1m: '5.1', original_output_per_1m: '30.6', original_cache_read_per_1m: '0.51' })], MAP, usd({ input: 5, output: 30, cache_read: 0.5 }));
  assert.notEqual(drift[0].status, 'match', '5.10 is not the vendor\'s 5');
  assert.deepEqual(buildFile(drift, { date: 'x' }).catalog_verified, {}, 'nothing written as checked');
  const same = compare([item({ input_per_1m: '3', output_per_1m: '18' }, { original_input_per_1m: '5.0000', original_output_per_1m: '30', original_cache_read_per_1m: '0.509' })], MAP, usd({ input: 5, output: 30, cache_read: 0.5 }));
  assert.equal(same[0].status, 'match');
  assert.deepEqual(buildFile(same, { date: 'x' }).catalog_verified, { [ID]: { currency: 'USD', input: 5, output: 30 } }, 'a cache read of 0.509 against 0.5 is not the same USD price');
});

test('a converted price confirms the struck-out price only at one rate for every figure, and the file keeps the vendor\'s figures', () => {
  const glm = (cache) => ({ model_id: 'glm', vendor: 'Z.ai', output_modalities: ['text'], pricing: { mode: 'token', currency: 'USD', input_per_1m: '0.4776', output_per_1m: '1.6716' }, promotion: { original_input_per_1m: '1.194', original_output_per_1m: '4.1791', original_cache_read_per_1m: cache } });
  const cn = { modelsDev: { zhipuai: { models: { glm: { cost: { input: 1.19516, output: 4.18306, cache_read: 0.29879 } } } } } };
  const rows = compare([glm('0.2985')], MAP, cn);
  assert.equal(rows[0].status, 'match', 'every figure about 0.1% under: one rate');
  assert.deepEqual(buildFile(rows, { date: 'x' }).catalog_verified, { glm: { currency: 'USD', input: 1.19516, output: 4.18306, cache_read: 0.29879 } });
  const odd = compare([glm('0.3045')], MAP, cn);
  assert.equal(odd[0].status, 'match', 'input and output still at one rate');
  assert.equal(buildFile(odd, { date: 'x' }).catalog_verified.glm.cache_read, undefined, 'a cache read 2% off that rate is not');
  const skew = compare([{ ...glm(), promotion: { original_input_per_1m: '1.194', original_output_per_1m: '4.26' } }], MAP, cn);
  assert.notEqual(skew[0].status, 'match', 'input at one rate, output at another: not the same price');
});
