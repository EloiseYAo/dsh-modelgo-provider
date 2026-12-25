import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  aboveListings, band, buildFile, catalogEntry, compare, corroborated, discount, guard, officialFor, readLitellm, readModelsDev,
} from '../scripts/official-prices-lib.mjs';

const script = fileURLToPath(new URL('../scripts/official-prices.mjs', import.meta.url));

const item = (id, vendor, pricing, extra = {}) => ({
  model_id: id, vendor, output_modalities: ['text'],
  pricing: { mode: 'token', currency: 'USD', ...pricing }, ...extra,
});
const promo = (input, output, cache) => ({ promotion: { original_input_per_1m: input, original_output_per_1m: output, original_cache_read_per_1m: cache } });

// One of each case the check has to tell apart.
const CATALOG = [
  item('gpt-a', 'OpenAI', { input_per_1m: '1.6', output_per_1m: '8', cache_read_per_1m: '0.16' }, promo('2', '10', '0.2')),
  item('gem-half', 'Google', { input_per_1m: '2', output_per_1m: '10' }),
  item('glm-cn', 'Z.ai', { input_per_1m: '0.4776', output_per_1m: '1.6716' }, promo('1.194', '4.1791', '0.2985')),
  item('ds', 'DeepSeek', { input_per_1m: '0.0746', output_per_1m: '0.2985' }, {
    ...promo('0.1493', '0.597'),
    pricing_rules: [{ dimension: 'peak_time', start_time: '09:00', end_time: '12:00', timezone: 'Asia/Shanghai', mode: 'multiplier', rate: '2', input_per_1m: '0.2985', output_per_1m: '1.194' }],
  }),
  item('mimo', 'Xiaomi', { input_per_1m: '0.1493', output_per_1m: '0.2985' }),
  item('qwen-x', 'Qwen', { input_per_1m: '0.75', output_per_1m: '2.25' }, promo('1.791', '5.3731')),
  item('jev', 'TypeSafe', { input_per_1m: '0.042', output_per_1m: '0' }),
  item('lost', 'OpenAI', { input_per_1m: '1', output_per_1m: '2' }),
  item('new-one', 'OpenAI', { input_per_1m: '1', output_per_1m: '2' }),
  { model_id: 'img', vendor: 'OpenAI', output_modalities: ['image'], pricing: { mode: 'token', input_per_1m: '5', output_per_1m: '0' } },
  { model_id: 'per-call', vendor: 'OpenAI', output_modalities: ['text'], pricing: { mode: 'per_call', per_call_price: '0.01' } },
];
const MODELS_DEV = {
  openai: { doc: 'https://platform.openai.com/docs/models', models: { 'gpt-a': { cost: { input: 2, output: 10, cache_read: 0.2 } } } },
  google: { doc: 'https://ai.google.dev/gemini-api/docs/models', models: { 'gem-half': { cost: { input: 4, output: 20, cache_read: 0.2 } } } },
  zhipuai: { doc: 'https://docs.bigmodel.cn/cn/guide/start/pricing', models: { 'glm-cn': { cost: { input: 1.19516, output: 4.18306 } } } },
  zai: { models: { 'glm-cn': { cost: { input: 1.4, output: 4.4 } } } },
  deepseek: { models: { ds: { cost: { input: 0.15, output: 0.6 } } } },
  xiaomi: { models: { mimo: { cost: { input: 0.14, output: 0.28 } } } },
  'alibaba-cn': { models: { 'qwen-x': { cost: { input: 1.497163, output: 4.491489 } } } },
};
const LITELLM = {
  'gpt-a': { input_cost_per_token: 0.000002, output_cost_per_token: 0.00001, cache_read_input_token_cost: 2e-7 },
  'gemini/gem-half': { input_cost_per_token: 0.000004, output_cost_per_token: 0.00002 },
  'zai/glm-cn': { input_cost_per_token: 0.0000014, output_cost_per_token: 0.0000044 },
  'deepseek/ds': { input_cost_per_token: 3e-7, output_cost_per_token: 0.0000012 },
  'xiaomi_mimo/mimo': { input_cost_per_token: 1.4e-7, output_cost_per_token: 2.8e-7 },
  'dashscope/qwen-x': { input_cost_per_token: 0.0000015, output_cost_per_token: 0.0000045 },
};
const MAP = {
  models: {
    'gpt-a': { vendor: 'OpenAI', models_dev: ['openai/gpt-a'], litellm: ['gpt-a'] },
    'gem-half': { vendor: 'Google', models_dev: ['google/gem-half'], litellm: ['gemini/gem-half'] },
    'glm-cn': { vendor: 'Z.ai', models_dev: ['zhipuai/glm-cn', 'zai/glm-cn'], litellm: ['zai/glm-cn'] },
    ds: { vendor: 'DeepSeek', models_dev: ['deepseek/ds'], litellm: ['deepseek/ds'] },
    mimo: { vendor: 'Xiaomi', models_dev: ['xiaomi/mimo'], litellm: ['xiaomi_mimo/mimo'] },
    'qwen-x': { vendor: 'Qwen', models_dev: ['alibaba-cn/qwen-x'], litellm: ['dashscope/qwen-x'] },
    jev: { vendor: 'TypeSafe', skip: 'no public listing' },
    lost: { vendor: 'OpenAI', models_dev: ['openai/lost'], litellm: [] },
  },
};
const SRC = { modelsDev: MODELS_DEV, litellm: LITELLM };
const rows = compare(CATALOG, MAP, SRC);
const row = (id) => rows.find((r) => r.id === id);

test('the catalog list price is the promotion original when there is one, else the price itself', () => {
  const a = catalogEntry(CATALOG[0]);
  assert.deepEqual([a.list, a.listFrom, a.actual], [{ input: 2, output: 10, cache_read: 0.2 }, 'promotion', { input: 1.6, output: 8, cache_read: 0.16 }]);
  const g = catalogEntry(CATALOG[1]);
  assert.deepEqual([g.list, g.listFrom], [{ input: 2, output: 10 }, 'pricing']);
  assert.deepEqual(catalogEntry(CATALOG[3]).peakRates, [2]);
  // Same scope as the plugin's own pricing: no image output, no per-call.
  assert.equal(catalogEntry(CATALOG[9]), undefined);
  assert.equal(catalogEntry(CATALOG[10]), undefined);
  assert.equal(rows.length, 9);
});

test('listings are read in USD per million tokens, with their region', () => {
  assert.deepEqual(readModelsDev(MODELS_DEV, 'zhipuai/glm-cn'), { source: 'models.dev', ref: 'zhipuai/glm-cn', region: 'cn', input: 1.19516, output: 4.18306, url: 'https://docs.bigmodel.cn/cn/guide/start/pricing' });
  assert.equal(readModelsDev(MODELS_DEV, 'zai/glm-cn').region, 'global');
  assert.deepEqual(readLitellm(LITELLM, 'gpt-a'), { source: 'litellm', ref: 'gpt-a', region: 'global', input: 2, output: 10, cache_read: 0.2 });
  assert.equal(readModelsDev(MODELS_DEV, 'openai/nope'), undefined);
  assert.equal(readModelsDev(MODELS_DEV, 'no-slash'), undefined);
  assert.equal(readLitellm(LITELLM, 'nope'), undefined);
});

test('each catalog model gets one status', () => {
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.status])), {
    'gem-half': 'mismatch', // both sources say twice the catalog list price
    'glm-cn': 'match', // the China listing confirms it; the global ones differ, which is expected
    'gpt-a': 'match',
    ds: 'mismatch', // the catalog's 0.1493 / 0.597 (a CNY price converted) is not DeepSeek's own USD 0.15 / 0.6
    jev: 'skip',
    lost: 'no_source',
    mimo: 'mismatch', // the only listings are the global USD ones, below the CNY-based list
    'new-one': 'unmapped',
    'qwen-x': 'mismatch', // China and global listings disagree with each other and with the catalog
  });
  assert.equal(row('glm-cn').conflict, true);
  assert.equal(row('gpt-a').conflict, false);
});

test('the vendor price: confirmed catalog figure, else a corroborated higher listing, else nothing', () => {
  assert.deepEqual([officialFor(row('gpt-a')).from, officialFor(row('gpt-a')).input], ['catalog', 2]);
  assert.equal(officialFor(row('glm-cn')).input, 1.19516); // the listing's figure: the catalog's only confirms it is that price
  const g = officialFor(row('gem-half'));
  assert.deepEqual([g.from, g.input, g.output], ['supplement', 4, 20]);
  // Corroborated, but below the catalog list price: a cheaper region's price, not used.
  assert.ok(corroborated(row('mimo')));
  assert.equal(officialFor(row('mimo')), undefined);
  // Not corroborated (the China and global listings differ): not used.
  assert.equal(corroborated(row('qwen-x')), undefined);
  assert.equal(officialFor(row('qwen-x')), undefined);
  for (const id of ['ds', 'jev', 'lost', 'new-one']) assert.equal(officialFor(row(id)), undefined, id);
});

test('discount takes the shallower of input and output, and the four bands split at 7, 4 and 2', () => {
  assert.deepEqual(discount({ input: 1, output: 3 }, { input: 2, output: 4 }), { input: 0.5, output: 0.75, ratio: 0.75 });
  assert.equal(discount({ input: 1, output: 1 }, undefined), undefined);
  assert.equal(discount({ input: 1, output: 1 }, { input: 0, output: 1 }), undefined);
  assert.deepEqual([1, 0.7, 0.69, 0.4, 0.39, 0.2, 0.19, undefined].map(band), ['≥7折', '≥7折', '4–6.9折', '4–6.9折', '2–3.9折', '2–3.9折', '<2折', 'none']);
});

test('a regenerated file keeps the models named as overstated', () => {
  assert.deepEqual(buildFile(rows, { date: '2026-12-22', overstated: ['qwen4-max', 'mimo-v2-6-pro'] }).catalog_overstated, ['mimo-v2-6-pro', 'qwen4-max']);
  assert.equal(Object.hasOwn(buildFile(rows, { date: '2026-12-22', overstated: 'odd' }), 'catalog_overstated'), false, 'nothing usable, nothing written');
});

test('the file holds only supplements, and names the confirmed catalog prices', () => {
  const file = buildFile(rows, { date: '2026-12-21' });
  assert.deepEqual(file, {
    updated: '2026-12-21',
    currency: 'USD',
    models: {
      'gem-half': {
        input: 4, output: 20, cache_read: 0.2, vendor: 'Google', vendor_model: 'gem-half',
        source: 'https://ai.google.dev/gemini-api/docs/models', via: 'https://models.dev/api.json',
        catalog_list: { input: 2, output: 10 },
      },
    },
    // The vendor's price as checked, each dimension apart: gpt-a's cache read agreed with the vendor's, glm-cn's vendor lists none.
    catalog_verified: {
      'glm-cn': { currency: 'USD', input: 1.19516, output: 4.18306 },
      'gpt-a': { currency: 'USD', input: 2, output: 10, cache_read: 0.2 },
    },
  });
  // Kept by hand: whatever the last file named stays, and nothing is added by the check.
  assert.deepEqual(buildFile(rows, { date: 'x', overstated: ['gpt-a', 'qwen-x', 'gpt-a'] }).catalog_overstated, ['gpt-a', 'qwen-x']);
});

test('a struck-out price above every vendor listing by more than 2% is a candidate for a person to check, nothing more', () => {
  // qwen-x: struck out at 1.791 / 5.3731; the listings say about 1.5 / 4.5.
  assert.equal(aboveListings(row('qwen-x')), true);
  // Confirmed, or within 2% of a listing: not overstated.
  assert.equal(aboveListings(row('gpt-a')), false);
  assert.equal(aboveListings(row('glm-cn')), false);
  assert.equal(aboveListings(row('ds')), false, 'one listing has it (the other is higher)');
  // Below the listings: the catalog understates, the discount shown is smaller than the real one.
  assert.equal(aboveListings(row('gem-half')), false);
  // Not a struck-out price (no promotion): nothing is shown against it anyway.
  assert.equal(aboveListings(row('mimo')), false);
  // No listing to compare with: not named (the backend's own check, not this one).
  for (const id of ['jev', 'lost', 'new-one']) assert.equal(aboveListings(row(id)), false, id);
  // Higher on one side only is enough: the badge takes the less generous side, but the struck-out pair is shown whole.
  const half = { ...row('gpt-a'), list: { input: 2, output: 10.5 } };
  assert.equal(aboveListings(half), true);
  assert.deepEqual(buildFile([], { date: 'x', overstated: [] }).catalog_overstated, [], 'none kept is an empty list, not a missing field');
});

test('the guard holds a price move over 20%, a model gone, and a listing not fetched', () => {
  const prev = buildFile(rows, { date: '2026-12-20' });
  const same = buildFile(rows, { date: '2026-12-21' });
  assert.deepEqual(guard(prev, same), []);
  assert.deepEqual(guard(undefined, same), []);

  const small = structuredClone(same);
  small.models['gem-half'].input = 4.8; // +20% exactly: allowed
  assert.deepEqual(guard(prev, small), []);
  const big = structuredClone(same);
  big.models['gem-half'].output = 25; // +25%
  delete big.models['gem-half'].cache_read;
  assert.deepEqual(guard(prev, big), [
    { id: 'gem-half', kind: 'changed', field: 'output', from: 20, to: 25 },
    { id: 'gem-half', kind: 'changed', field: 'cache_read', from: 0.2, to: undefined },
  ]);

  const gone = structuredClone(same);
  delete gone.models['gem-half'];
  delete gone.catalog_verified['gpt-a'];
  assert.deepEqual(guard(prev, gone, ['lost']), [
    { id: 'gem-half', kind: 'gone' },
    { id: 'gpt-a', kind: 'gone' },
    { id: 'lost', kind: 'unfetched' },
  ]);

  // The catalog fixing its own list price moves a model from the supplement to verified: fine.
  const fixed = structuredClone(same);
  delete fixed.models['gem-half'];
  fixed.catalog_verified['gem-half'] = { currency: 'USD', input: 4, output: 20 };
  assert.deepEqual(guard(prev, fixed), []);
});

test('the script checks offline, writes, and keeps the old file when the guard objects', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-prices-'));
  const put = (name, value) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(value)); return f; };
  // A map without the unfetchable model, so the first run is clean.
  const map = structuredClone(MAP);
  delete map.models.lost;
  const run = (extra, { md = MODELS_DEV, ll = LITELLM } = {}) => spawnSync(process.execPath, [
    script, '--catalog', put('catalog.json', { data: { items: CATALOG } }), '--models-dev', put('md.json', md), '--litellm', put('ll.json', ll),
    '--map', put('map.json', map), '--out', path.join(dir, 'out.json'), '--pending', path.join(dir, 'pending.json'), '--date', '2026-12-21', ...extra,
  ], { encoding: 'utf8' });

  const check = run([]);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /match: 2/);
  assert.match(check.stdout, /gem-half: catalog 2\/10 \(pricing\).*→ supplement/);
  assert.match(check.stdout, /to check by hand[^\n]*\n  qwen-x: catalog 1\.791\/5\.3731/);
  assert.equal(fs.existsSync(path.join(dir, 'out.json')), false);

  const first = run(['--write']);
  assert.equal(first.status, 0, first.stderr);
  const written = fs.readFileSync(path.join(dir, 'out.json'), 'utf8');
  assert.deepEqual(JSON.parse(written).models, {}, 'the shipped list holds no unconfirmed supplement');
  assert.deepEqual(JSON.parse(written).catalog_overstated, [], 'the check names candidates; it writes none');
  // A list kept by hand survives --write as it is.
  fs.writeFileSync(path.join(dir, 'out.json'), JSON.stringify({ ...JSON.parse(written), catalog_overstated: ['gpt-a'] }));
  const kept = run(['--write']);
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')).catalog_overstated, ['gpt-a']);
  const scheduled = { input: 0.15, output: 0.6, cache_read: 0.003, peak_rule: 'deepseek-cn-v1', checked_on: '2026-12-25' };
  fs.writeFileSync(path.join(dir, 'out.json'), JSON.stringify({ ...JSON.parse(written), models: { ds: scheduled } }));
  for (const flags of [['--write'], ['--write', '--with-supplements']]) {
    const write = run(flags);
    assert.equal(write.status, 0, write.stderr);
    const out = JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'));
    assert.deepEqual(out.models.ds, scheduled);
    assert.equal(out.catalog_verified.ds, undefined);
  }
  fs.writeFileSync(path.join(dir, 'out.json'), written);
  const pendingFile = () => JSON.parse(fs.readFileSync(path.join(dir, 'pending.json'), 'utf8'));
  assert.deepEqual(Object.keys(pendingFile().models), ['gem-half'], 'it waits in the pending file');

  // Google's price doubles in both sources: held, file untouched, exit 1.
  const md = structuredClone(MODELS_DEV);
  md.google.models['gem-half'].cost = { input: 8, output: 40, cache_read: 0.4 };
  const ll = { ...LITELLM, 'gemini/gem-half': { input_cost_per_token: 0.000008, output_cost_per_token: 0.00004 } };
  const held = run(['--write'], { md, ll });
  assert.equal(held.status, 1);
  assert.match(held.stderr, /gem-half: changed input 4 → 8/);
  assert.equal(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'), written);

  const forced = run(['--write', '--force'], { md, ll });
  assert.equal(forced.status, 0, forced.stderr);
  assert.equal(pendingFile().models['gem-half'].input, 8);
  const confirmed = run(['--write', '--force', '--with-supplements'], { md, ll });
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')).models['gem-half'].input, 8, 'once confirmed, into the shipped list');

  // An old file that cannot be read: --write stops instead of writing one without its hand-kept list.
  fs.writeFileSync(path.join(dir, 'out.json'), '{"catalog_overstated": [');
  const unreadable = run(['--write']);
  assert.equal(unreadable.status, 2, unreadable.stdout);
  assert.match(unreadable.stderr, /out\.json.*cannot be read/);
  assert.equal(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'), '{"catalog_overstated": [', 'left as it was');
  fs.writeFileSync(path.join(dir, 'out.json'), '[]');
  assert.equal(run(['--write']).status, 2, 'not an object: the same');
  // The hand-kept list there but not a list: not dropped by the rewrite either.
  fs.writeFileSync(path.join(dir, 'out.json'), '{"models": {}, "catalog_overstated": "qwen4-max"}');
  assert.equal(run(['--write']).status, 2, 'a catalog_overstated that is not a list');
  assert.equal(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'), '{"models": {}, "catalog_overstated": "qwen4-max"}');

  // Every source local, so a catalog that cannot be read never waits on the network.
  const broken = spawnSync(process.execPath, [
    script, '--catalog', path.join(dir, 'missing.json'), '--models-dev', put('md.json', MODELS_DEV), '--litellm', put('ll.json', LITELLM),
    '--map', put('map.json', map), '--out', path.join(dir, 'out.json'), '--pending', path.join(dir, 'pending.json'), '--date', '2026-12-21',
  ], { encoding: 'utf8' });
  assert.equal(broken.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only what was checked is written: a cache read the vendor prices differently, or a catalog in another currency, is not', () => {
  const cache = compare([item('gpt-a', 'OpenAI', { input_per_1m: '1.6', output_per_1m: '8', cache_read_per_1m: '0.16' }, promo('2', '10', '50'))], MAP, SRC);
  assert.equal(cache[0].status, 'match', 'input and output agree');
  assert.deepEqual(buildFile(cache, { date: 'x' }).catalog_verified, { 'gpt-a': { currency: 'USD', input: 2, output: 10 } }, 'the struck-out cache read 50 against the vendor\'s 0.2: not checked');
  const cny = compare([item('gpt-a', 'OpenAI', { currency: 'CNY', input_per_1m: '1.6', output_per_1m: '8' }, promo('2', '10'))], MAP, SRC);
  assert.notEqual(cny[0].status, 'match', 'a CNY figure is never the USD listing\'s');
  assert.deepEqual(buildFile(cny, { date: 'x' }).catalog_verified, {});
  // The guard reads a file from before 0.10, whose catalog_verified was a list of names.
  const now = buildFile(rows, { date: 'x' });
  assert.deepEqual(guard({ models: {}, catalog_verified: ['glm-cn', 'gpt-a'] }, now), []);
});
