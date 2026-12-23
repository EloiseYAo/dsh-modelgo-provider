import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG, MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';
import { candidates, pickByCost, staleness } from '../scripts/recommend-models-lib.mjs';
import { MAX_AGE_DAYS, factsOf, loadRecommendations, recommend, recommendationProblems } from '../lib/recommend.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-recommend-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const FILE = new URL('../data/recommendations.json', import.meta.url);
const shipped = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const DAY = 86_400_000;
const CHECKED = Date.parse('2026-12-23T00:00:00Z');

const row = (id) => ({ id, reason: { zh: `${id} 的理由`, en: `why ${id}` }, source: { fields: ['description'] } });
const LIST = {
  checked: '2026-12-23', currency: 'USD', prices: { a: { input: 1, output: 4 }, b: { input: 2, output: 8 } },
  scenes: [{ id: 'code', models: [row('a'), row('b')] }, { id: 'vision', needs: ['image'], models: [row('a'), row('b')] }, { id: 'long', needs: ['context_1m', 'flat_context'], models: [row('b')] }],
};
/** Everything in order: two public, priced models of this key, both taking images. `change` breaks one thing. */
const given = (change = () => {}) => {
  const state = {
    list: LIST, now: CHECKED + DAY, served: ['a', 'b'],
    models: [{ id: 'a', input: ['text', 'image'], contextWindow: 1_000_000 }, { id: 'b', input: ['text', 'image'], contextWindow: 1_000_000 }],
    table: { fresh: { a: {}, b: {} }, hidden: [], prices: { a: { currency: 'USD', input: 1, output: 4 }, b: { currency: 'USD', input: 2, output: 8 } } },
  };
  change(state);
  return state;
};
const shownBy = (change) => Object.fromEntries((recommend(given(change))?.scenes ?? []).map((s) => [s.id, s.models.map((m) => m.id).join()]));
const ALL = { code: 'a,b', vision: 'a,b', long: 'b' };
const WITHOUT_A = { code: 'b', vision: 'b', long: 'b' };

test('with everything in order every scene is shown, with its reasons and the day of the check', () => {
  const shown = recommend(given());
  assert.deepEqual(shownBy(), ALL);
  assert.equal(shown.checked, '2026-12-23');
  assert.deepEqual(shown.scenes[0].models[0], { id: 'a', reason: { zh: 'a 的理由', en: 'why a' }, facts: [] });
});

test('a model withdrawn, hidden, not this key\'s, without a price or in another currency is left out everywhere', () => {
  assert.deepEqual(shownBy((s) => { delete s.table.fresh.a; }), WITHOUT_A, 'withdrawn');
  assert.deepEqual(shownBy((s) => { s.table.hidden = ['a']; }), WITHOUT_A, 'hidden');
  assert.deepEqual(shownBy((s) => { s.served = ['b']; }), WITHOUT_A, 'named in the configuration only');
  assert.deepEqual(shownBy((s) => { s.models.shift(); }), WITHOUT_A, 'not offered here');
  assert.deepEqual(shownBy((s) => { delete s.table.prices.a; }), WITHOUT_A, 'no price');
  assert.deepEqual(shownBy((s) => { s.table.prices.a.currency = 'CNY'; }), WITHOUT_A, 'another currency');
});

test('a price up by more than a quarter, on either side, leaves the model out; a quarter, or a cut, does not', () => {
  assert.deepEqual(shownBy((s) => { s.table.prices.a.input = 1.25; s.table.prices.a.output = 5; }), ALL);
  assert.deepEqual(shownBy((s) => { s.table.prices.a.input = 1.26; }), WITHOUT_A);
  assert.deepEqual(shownBy((s) => { s.table.prices.a.output = 5.01; }), WITHOUT_A);
  assert.deepEqual(shownBy((s) => { s.table.prices.a.input = 0.1; }), ALL);
});

test('a list not checked for more than 90 days shows nothing', () => {
  assert.equal(MAX_AGE_DAYS, 90);
  assert.deepEqual(shownBy((s) => { s.now = CHECKED + 90 * DAY; }), ALL);
  assert.equal(recommend(given((s) => { s.now = CHECKED + 91 * DAY; })), undefined);
  assert.deepEqual(shownBy((s) => { s.now = CHECKED - DAY; }), ALL, 'a clock behind the check');
});

test('nothing is shown while the list, the prices or the key\'s models cannot be read', () => {
  for (const key of ['list', 'table', 'served']) assert.equal(recommend(given((s) => { s[key] = undefined; })), undefined, key);
  assert.equal(recommend(given((s) => { delete s.table.fresh; })), undefined, 'a table from before launches were kept');
});

test('images: only models the plugin would send pictures to; the other scenes keep them', () => {
  assert.deepEqual(shownBy((s) => { s.models[0].input = ['text']; }), { ...ALL, vision: 'b' });
});

test('long documents: a million tokens as the plugin resolves it, and no higher price for a longer context', () => {
  const band = (min, input) => ({ min, input, output: 8 });
  assert.deepEqual(shownBy((s) => { s.models[1].contextWindow = 999_999; }), { code: 'a,b', vision: 'a,b' });
  assert.deepEqual(shownBy((s) => { s.table.prices.b.tiers = [band(0, 2), band(10, 4)]; }), { code: 'a,b', vision: 'a,b' });
  assert.deepEqual(shownBy((s) => { s.table.prices.b.tiers = [band(0, 2)]; }), ALL, 'one band is one price');
});

test('what is said of a price comes from the price of the moment, asked for or not when it costs more', () => {
  const model = { contextWindow: 128_000 };
  const of = (more, facts) => factsOf({ model, price: { input: 1, output: 4, ...more }, facts });
  assert.deepEqual(of({}, ['context', 'flat']), [{ context: 128_000 }, { flat: true }]);
  assert.deepEqual(of({}), []);
  const tiers = [{ min: 0, input: 1, output: 4 }, { min: 272_000, input: 2, output: 6 }, { min: 500_000, input: 3, output: 9 }];
  assert.deepEqual(of({ tiers }, ['flat']), [{ step: 272_000 }]);
  assert.deepEqual(of({ tiers }), [{ step: 272_000 }]);
  assert.deepEqual(of({ peaks: [{ input: 2, output: 8, rate: 2 }, { input: 2, output: 8, rate: 2 }] }), [{ peak: 2 }]);
  assert.deepEqual(of({ peaks: [{ input: 2, output: 8, rate: 2 }, { input: 3, output: 12, rate: 3 }] }), [{ peak: true }]);
  assert.deepEqual(of({ peaks: [{ input: 0.5, output: 2, rate: 0.5 }] }), [], 'a cheaper window costs nobody more');
});

test('a scene with no model left is not shown, and with no scene left there is no block', () => {
  assert.deepEqual(shownBy((s) => { for (const m of s.models) m.input = ['text']; }), { code: 'a,b', long: 'b' });
  assert.equal(recommend(given((s) => { s.table.hidden = ['a', 'b']; })), undefined);
});

// ------------------------------------------------------------ the shipped list
test('the shipped list is well formed: five scenes of two or three models, reasons in both languages with a source', () => {
  assert.deepEqual(recommendationProblems(shipped), []);
  assert.ok(loadRecommendations(FILE));
  assert.deepEqual(shipped.scenes.map((s) => s.id), ['code', 'chat', 'long', 'bulk', 'vision']);
  assert.deepEqual(shipped.scenes.find((s) => s.id === 'vision').needs, ['image']);
  for (const scene of shipped.scenes) assert.ok(scene.models.length >= 2 && scene.models.length <= 3, scene.id);
  const text = JSON.stringify(shipped);
  assert.doesNotMatch(text, /最强|最好|专属|\bbest\b|strongest|exclusive|Artificial Analysis/i);
  assert.doesNotMatch(text, /"score"/, 'scores stay in the script');
});

test('a shipped reason says nothing the plugin cannot deliver, and no figure that can change', () => {
  for (const scene of shipped.scenes) {
    for (const { id, reason } of scene.models) {
      const text = `${reason.zh} ${reason.en}`;
      assert.doesNotMatch(text, /视频|音频|PDF|文件|\bvideo|\baudio|\bfile/i, `${scene.id}.${id}: only text and images reach a model`);
      assert.doesNotMatch(text, /\d\s*(K|M|万)|上下文|context|加价|surcharge|高峰|peak|×/i, `${scene.id}.${id}: contexts and price rules are worked out live`);
      if (scene.id !== 'vision') assert.doesNotMatch(text, /图|截屏|image|screen/i, `${scene.id}.${id}: images are checked under "vision" only`);
    }
  }
  assert.deepEqual(shipped.scenes.find((s) => s.id === 'long').needs, ['context_1m', 'flat_context']);
});

test('a list that is wrong anywhere, or missing, is no list', () => {
  const broken = (change) => { const list = structuredClone(LIST); change(list); return recommendationProblems(list); };
  assert.deepEqual(recommendationProblems(LIST), []);
  for (const change of [
    (l) => { l.checked = 'soon'; }, (l) => { delete l.prices.a; }, (l) => { l.scenes[0].needs = ['magic']; }, (l) => { l.scenes[0].models[0].reason.en = ''; },
    (l) => { delete l.scenes[0].models[0].source; }, (l) => { l.scenes[0].models[0].facts = ['magic']; }, (l) => { l.scenes[1].id = 'code'; }, (l) => { l.scenes = {}; },
  ]) assert.notEqual(broken(change).length, 0, String(change));
  assert.equal(loadRecommendations(path.join(home, 'none.json')), undefined);
});

// ------------------------------------------------------------- the plugin's answers
const priced = (id, extra = {}) => {
  const { input, output } = shipped.prices[id];
  const item = structuredClone(CATALOG[1]);
  return { ...item, model_id: id, input_price: String(input), output_price: String(output), pricing: { ...item.pricing, input_per_1m: String(input), output_per_1m: String(output) }, ...extra };
};
const everyId = Object.keys(shipped.prices);
const withPlugin = (options, run) => async () => {
  const mock = await startMockGateway({ models: [...everyId, 'gpt-5'], catalog: [...everyId.map((id) => priced(id)), CATALOG[0]], ...options });
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try { await run(startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin, ...(options.site ?? {}) } } } }), mock); } finally { mock.close(); }
};
const uses = (value) => Object.fromEntries((value.byUse?.scenes ?? []).map((s) => [s.id, s.models.map((m) => m.id)]));

const VISION = ['gpt-6.2-sol', 'gpt-6.1-terra', 'gemini-4-hydrogen'];
const listingOf = (fields) => ({ listing: Object.fromEntries(everyId.map((id) => [id, { context_length: 1_000_000, ...fields }])) });
const REST = {
  code: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gemini-4-hydrogen'], chat: ['gpt-6-luna', 'gpt-6.1-terra'],
  long: ['deepseek-flash', 'glm-5.3-flash', 'gemini-4-hydrogen'], bulk: ['glm-5.3-flash', 'deepseek-flash', 'qwen4-35b-a3b'],
};
for (const [what, fields, expected] of [
  ['takes images', { input_modalities: ['text', 'image'] }, { ...REST, vision: VISION }],
  ['takes text only', { input_modalities: ['text'] }, REST],
  // None of the three has images in the shipped profiles, so the plugin would send them none.
  ['does not say what it takes', { input_modalities: undefined }, REST],
]) {
  test(`the price answer carries the scenes: every model ${what}`, withPlugin(listingOf(fields), async (plugin, mock) => {
    assert.deepEqual(uses((await plugin.call('pricing')).value), expected);
    assert.ok(mock.seen.every((s) => s.method === 'GET'), 'reading only');
  }));
}

test('images are told model by model', withPlugin({ listing: { ...listingOf({ input_modalities: ['text'] }).listing, 'gpt-6.1-terra': { input_modalities: ['text', 'image'] } } }, async (plugin) => {
  assert.deepEqual(uses((await plugin.call('pricing')).value).vision, ['gpt-6.1-terra']);
}));

test('no context length from the gateway is 128K: no long documents, and no million said elsewhere', withPlugin(listingOf({ context_length: undefined }), async (plugin) => {
  const { value } = await plugin.call('pricing');
  assert.equal(uses(value).long, undefined);
  const gemini = value.byUse.scenes.find((s) => s.id === 'code').models.find((m) => m.id === 'gemini-4-hydrogen');
  const { contextWindow } = (await plugin.call('models')).value.models.find((m) => m.id === 'gemini-4-hydrogen');
  assert.ok(contextWindow < 1_000_000);
  assert.deepEqual(gemini.facts, [{ context: contextWindow }, { flat: true }]);
}));

test('a band the catalog adds later is said in every scene, and ends "no surcharge"', withPlugin({
  ...listingOf({}),
  catalog: [...everyId.map((id) => priced(id, id === 'gemini-4-hydrogen' ? { pricing_rules: [{ dimension: 'context_length', min: 0, max: 99999, input_per_1m: '1.365', output_per_1m: '6.825' }, { dimension: 'context_length', min: 100000, input_per_1m: '2.73', output_per_1m: '10' }] } : {})), CATALOG[0]],
}, async (plugin) => {
  const { scenes } = (await plugin.call('pricing')).value.byUse;
  assert.deepEqual(scenes.find((s) => s.id === 'code').models.find((m) => m.id === 'gemini-4-hydrogen').facts, [{ context: 1_000_000 }, { step: 100000 }]);
  assert.ok(!scenes.find((s) => s.id === 'long').models.some((m) => m.id === 'gemini-4-hydrogen'));
}));

test('a model the catalog keeps hidden is in no scene', withPlugin({
  catalog: [...everyId.filter((id) => id !== 'gpt-6.1-terra').map((id) => priced(id)), CATALOG[0]], hidden: [priced('gpt-6.1-terra')],
}, async (plugin) => {
  const { value } = await plugin.call('pricing');
  assert.ok(Object.keys(uses(value)).length);
  assert.ok(!Object.values(uses(value)).flat().includes('gpt-6.1-terra'));
}));

test('without a key, or with prices off, there are no scenes', withPlugin({}, async (plugin, mock) => {
  const keyless = startPlugin({ config: { sites: { modelgo: { baseURL: mock.origin } } } });
  const { value } = await keyless.call('pricing');
  assert.equal(value.enabled, true);
  assert.equal(value.byUse, undefined);
  const off = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin } }, pricing: { enabled: false } } });
  assert.equal((await off.call('pricing')).value.byUse, undefined);
}));

test('a choice already stored is left exactly as it was by the new list', withPlugin({ site: { picker: { showNew: false, shown: ['gpt-5', 'qwen4-35b-a3b'] } } }, async (plugin) => {
  await plugin.call('pricing');
  const { value } = await plugin.call('models');
  assert.deepEqual(value.models.filter((m) => m.shown).map((m) => m.id).sort(), ['gpt-5', 'qwen4-35b-a3b']);
  assert.deepEqual(plugin.writes, []);
}));

// ------------------------------------------------------------------ the script
const item = (id, input, output, more = {}) => ({ model_id: id, vendor: 'V', input_price: String(input), output_price: String(output), output_modalities: ['text'], input_modalities: ['text'], context_length: 1_000_000, coding_tools: ['codex'], pricing: { mode: 'token', currency: 'USD', input_per_1m: String(input), output_per_1m: String(output), cache_read_per_1m: '0' }, pricing_rules: [], description: '', ...more });
const ranked = (id, score, cost) => ({ modelgo_id: id, primary_score: score, cost_value: cost, model_variant: '' });

test('candidates: good enough, then cheapest per task, without one its vendor beats on both', () => {
  const items = [item('top', 9, 9), item('good', 3, 3), item('worse', 3, 3), item('other', 3, 3, { vendor: 'W' }), item('weak', 1, 1)];
  const rows = [ranked('top', 100, 20), ranked('top', 90, 1), ranked('good', 80, 2), ranked('worse', 76, 3), ranked('other', 75, 1), ranked('weak', 74, 0.1)];
  assert.deepEqual(pickByCost(items, rows).map((m) => m.id), ['other', 'good', 'top']);
  const found = candidates([item('x', 1, 1, { pricing_rules: [{ dimension: 'context_length', min: 1000, input_per_1m: '2', output_per_1m: '2' }] }), item('y', 2, 2, { input_modalities: ['image'], coding_tools: [] }), item('z', 0.1, 0.1, { description: '将于 12-31 下线' })], { code: [ranked('x', 9, 1), ranked('y', 9, 1)], chat: [ranked('x', 9, 1), ranked('y', 9, 1)] });
  const names = Object.fromEntries(Object.entries(found).map(([scene, list]) => [scene, list.map((m) => m.id)]));
  assert.deepEqual(names, { code: ['x'], chat: ['x', 'y'], long: ['y'], bulk: ['x', 'y'], vision: ['y'] });
});

test('what is out of date is named: gone, retiring, dearer, or no longer described that way', () => {
  const list = structuredClone(LIST);
  list.scenes[0].models[0].source.quote = '适用于编程';
  const good = (more = {}) => [item('a', 1, 4, { description: '适用于编程', input_modalities: ['text', 'image'], ...more }), item('b', 2, 8, { input_modalities: ['text', 'image'] })];
  assert.deepEqual(staleness(list, good(), CHECKED + 45 * DAY), { problems: [], notices: [] });
  const said = (items, now = CHECKED) => staleness(list, items, now).problems.join('\n');
  assert.match(said(good(), CHECKED + 46 * DAY), /checked: 46 days/);
  assert.match(said(good({ description: '适用于编程，即将下线' })), /a: its description says it retires/);
  assert.match(said(good({ description: '' })), /code\.a: the description no longer/);
  assert.match(said(good({ input_modalities: ['text'] })), /vision\.a: takes no images/);
  assert.match(said(good().slice(0, 1)), /b: not in the public catalog/);
  const [a, b] = good();
  assert.match(said([a, { ...b, context_length: 200_000 }]), /long\.b: its context is under/);
  assert.match(said([a, { ...b, pricing_rules: [{ dimension: 'context_length', min: 0, input_per_1m: '2', output_per_1m: '8' }, { dimension: 'context_length', min: 1000, input_per_1m: '4', output_per_1m: '8' }] }]), /long\.b: a longer context costs more/);
});

test('the script reads and compares prices as the plugin does', () => {
  const both = (input, more) => { const a = item('a', input, 4, { input_modalities: ['text', 'image'], ...more }); return [a, item('b', 2, 8, { input_modalities: ['text', 'image'] })]; };
  // A quarter exactly is shown by the plugin, so it is only worth knowing here.
  for (const [input, refused] of [[1.25, false], [1.26, true]]) {
    const { problems, notices } = staleness(LIST, both(input), CHECKED);
    assert.equal(problems.some((line) => /a: the price rose/.test(line)), refused, String(input));
    assert.equal(notices.some((line) => /a: the price is/.test(line)), !refused, String(input));
    assert.equal(shownBy((s) => { s.table.prices.a.input = input; }).code, refused ? 'b' : 'a,b');
  }
  // Only the billed price moved; the top-level one did not.
  const { problems, notices } = staleness(LIST, both(3, { input_price: '1' }), CHECKED);
  assert.match(problems.join(), /a: the price rose from 1 \/ 4 to 3 \/ 4/);
  assert.match(notices.join(), /a: the catalog gives two input prices, input_price 1 and pricing\.input_per_1m 3/);
});
