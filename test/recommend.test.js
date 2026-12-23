import test, { mock as mocks } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG, MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';
import { NEVER, candidates, chatModels, pickPositions, scored, staleness } from '../scripts/recommend-models-lib.mjs';
import { MAX_AGE_DAYS, factsOf, loadRecommendations, recommend, recommendationProblems } from '../lib/recommend.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-recommend-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
const { loadClient } = await import('./support/browser.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const FILE = new URL('../data/recommendations.json', import.meta.url);
const shipped = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const DAY = 86_400_000;
const CHECKED = Date.parse('2026-12-23T00:00:00Z');

const row = (id, position) => ({ id, position, reason: { zh: `${id} 的理由`, en: `why ${id}` }, source: { fields: ['description'] } });
const LIST = {
  checked: '2026-12-23', currency: 'USD', prices: { a: { input: 1, output: 4 }, b: { input: 2, output: 8 } },
  scenes: [{ id: 'code', models: [row('a', 'best'), row('b', 'budget')] }, { id: 'vision', needs: ['image'], models: [row('a', 'best'), row('b', 'budget')] }, { id: 'long', needs: ['context_1m', 'flat_context'], models: [row('b', 'balanced')] }],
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
  assert.deepEqual(shown.scenes[0].models[0], { id: 'a', position: 'best', reason: { zh: 'a 的理由', en: 'why a' }, facts: [] });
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

test('a longer context costs more: told by what a call pays on each side of a boundary, cache writes included', () => {
  const head = { input: 2, output: 8, cacheRead: 0.2, cacheWrite: 2 };
  const flat = (...bands) => { const tiers = bands.map(([min, max, more]) => ({ min, max, ...head, ...more })); return factsOf({ model: {}, price: { ...head, tiers }, facts: ['flat'] })[0]; };
  assert.deepEqual(flat([0, 99, {}], [100, undefined, { cacheWrite: 4 }]), { step: 100 }, 'only cache writes go up');
  assert.deepEqual(flat([0, 99, { input: 1 }], [100, undefined, {}]), { step: 100 }, 'a first band below the head price, a second one at it');
  assert.deepEqual(flat([0, 99, { input: 3 }], [100, undefined, { input: 3 }]), { flat: true }, 'both above the head price, and the same');
  assert.deepEqual(flat([0, 99, {}], [100, 199, {}], [200, undefined, { output: 9 }]), { step: 200 }, 'the boundary that costs more, not the first one');
  assert.deepEqual(flat([0, 98, { input: 1 }], [100, undefined, {}]), { step: 100 }, 'a gap between the bands');
  assert.deepEqual(flat([0, 99, {}], [100, undefined, { input: 1 }]), { flat: true }, 'cheaper further on');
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
test('the shipped list is well formed: five scenes, a model for each position, reasons in both languages with a source', () => {
  assert.deepEqual(recommendationProblems(shipped), []);
  assert.ok(loadRecommendations(FILE));
  assert.deepEqual(shipped.scenes.map((s) => s.id), ['code', 'chat', 'long', 'bulk', 'vision']);
  assert.deepEqual(shipped.scenes.find((s) => s.id === 'vision').needs, ['image']);
  for (const scene of shipped.scenes) assert.deepEqual(scene.models.map((m) => m.position), ['best', 'balanced', 'budget'], scene.id);
  assert.ok(shipped.scenes[0].models[0].id.startsWith('claude-'), 'coding: the top score is a Claude model');
  assert.equal(new Set(shipped.scenes.map((s) => s.models.map((m) => m.id).sort().join())).size, shipped.scenes.length, 'no two uses give the same three');
  assert.deepEqual(NEVER.filter((id) => Object.hasOwn(shipped.prices, id)), []);
  assert.deepEqual(Object.keys(shipped.prices).sort(), [...new Set(shipped.scenes.flatMap((s) => s.models.map((m) => m.id)))].sort(), 'a price for each model, and no other');
  const text = JSON.stringify(shipped);
  assert.doesNotMatch(JSON.stringify(shipped.scenes.flatMap((s) => s.models.map((m) => m.reason))), /最强|最好|专属|\bbest\b|strongest|exclusive|Artificial Analysis/i);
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
    (l) => { delete l.scenes[0].models[0].position; }, (l) => { l.scenes[0].models[0].position = 'cheap'; }, (l) => { l.scenes[0].models[1].position = 'best'; }, (l) => { l.scenes[0].models.reverse(); },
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
/** The clock stands a day after the shipped list's check (or `days`): what is asserted here never depends on today. */
const withPlugin = ({ days = 1, ...options }, run) => async () => {
  mocks.timers.enable({ apis: ['Date'], now: Date.parse(`${shipped.checked}T00:00:00Z`) + days * DAY });
  const given = { models: [...everyId, 'gpt-5'], listing: {}, catalog: [...everyId.map((id) => priced(id)), CATALOG[0]], ...options };
  // The gateway reads both arrays live: a test changes what it lists by changing them.
  const mock = Object.assign(await startMockGateway(given), { models: given.models, listing: given.listing });
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try { await run(startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin, ...(options.site ?? {}) } } } }), mock); } finally { mock.close(); mocks.timers.reset(); }
};
const uses = (value) => Object.fromEntries((value.byUse?.scenes ?? []).map((s) => [s.id, s.models.map((m) => m.id)]));

const VISION = ['claude-fable-5.2', 'gemini-4-hydrogen', 'gpt-6.1-terra'];
const listingOf = (fields) => ({ listing: Object.fromEntries(everyId.map((id) => [id, { context_length: 1_000_000, ...fields }])) });
const REST = {
  code: ['claude-fable-5.2', 'gemini-4-neon', 'gpt-6.2-sol'], chat: ['claude-fable-5.2', 'gpt-6.2-sol', 'gemini-4-hydrogen'],
  long: ['claude-fable-5.2', 'gemini-4-neon', 'minimax-m4'], bulk: ['mimo-v2-6-pro', 'minimax-m3.1-flash', 'glm-5.3-flash'],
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

for (const [days, shown] of [[90, true], [91, false]]) {
  test(`the shipped list on day ${days} after its check is ${shown ? 'shown' : 'not shown'}`, withPlugin({ days, ...listingOf({}) }, async (plugin) => {
    assert.deepEqual(uses((await plugin.call('pricing')).value), shown ? { ...REST, vision: VISION } : {});
  }));
}

test('images are told model by model', withPlugin({ listing: { ...listingOf({ input_modalities: ['text'] }).listing, 'gpt-6.1-terra': { input_modalities: ['text', 'image'] } } }, async (plugin) => {
  assert.deepEqual(uses((await plugin.call('pricing')).value).vision, ['gpt-6.1-terra']);
}));

test('no context length from the gateway is 128K: no long documents, and no million said elsewhere', withPlugin(listingOf({ context_length: undefined }), async (plugin) => {
  const { value } = await plugin.call('pricing');
  assert.equal(uses(value).long, undefined);
  const gemini = value.byUse.scenes.find((s) => s.id === 'code').models.find((m) => m.id === 'gemini-4-neon');
  const { contextWindow } = (await plugin.call('models')).value.models.find((m) => m.id === 'gemini-4-neon');
  assert.ok(contextWindow < 1_000_000);
  assert.deepEqual(gemini.facts, [{ context: contextWindow }, { flat: true }]);
}));

test('a band the catalog adds later is said in every scene, and ends "no surcharge"', withPlugin({
  ...listingOf({}),
  catalog: [...everyId.map((id) => priced(id, id === 'gemini-4-neon' ? { pricing_rules: [{ dimension: 'context_length', min: 0, max: 99999, input_per_1m: '3', output_per_1m: '15' }, { dimension: 'context_length', min: 100000, input_per_1m: '6', output_per_1m: '22' }] } : {})), CATALOG[0]],
}, async (plugin) => {
  const { scenes } = (await plugin.call('pricing')).value.byUse;
  assert.deepEqual(scenes.find((s) => s.id === 'code').models.find((m) => m.id === 'gemini-4-neon').facts, [{ context: 1_000_000 }, { step: 100000 }]);
  assert.ok(!scenes.find((s) => s.id === 'long').models.some((m) => m.id === 'gemini-4-neon'));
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

test('a choice already stored is left exactly as it was by the new list', withPlugin({ site: { picker: { showNew: false, shown: ['gpt-5', 'glm-5.3-flash'] } } }, async (plugin) => {
  await plugin.call('pricing');
  const { value } = await plugin.call('models');
  assert.deepEqual(value.models.filter((m) => m.shown).map((m) => m.id).sort(), ['glm-5.3-flash', 'gpt-5']);
  assert.deepEqual(plugin.writes, []);
}));

// ------------------------------------------------ the page on the plugin's own answers
/** The real page on the real plugin; `gate.pricing`, when set, holds each price answer until it resolves. */
const openPage = async (plugin) => {
  const gate = {};
  const calls = [];
  const client = loadClient({ lang: 'zh', answer: async (name, payload) => {
    calls.push([name, structuredClone(payload)]);
    const answer = await plugin.call(name, payload);
    if (name === 'pricing' && gate.pricing) await gate.pricing;
    return answer;
  } });
  const page = client.mount('plugins.bundle.config#@model-go/dsh-modelgo-provider', { view: 'page' });
  const until = async (test, what) => { for (let i = 0; i < 200; i += 1) { await page.settle(); if (test()) return; await new Promise((done) => { setTimeout(done, 5); }); } assert.fail(`never: ${what}`); };
  const button = (label) => page.find((n, text) => n.type === 'button' && label.test(text))[0];
  const words = (node) => (Array.isArray(node) ? node.map(words).join(' ') : node && typeof node === 'object' ? words(node.children) : typeof node === 'string' ? node : '');
  const block = () => page.find((n) => n.props.className === 'mgo-use')[0];
  const marks = () => [Boolean(block()), page.find((n) => n.props.className === 'mgo-tag' && words(n) === '推荐').length > 0, Boolean(button(/^推荐$/)), Boolean(button(/^只留推荐$/))];
  return { page, gate, calls, until, button, block, marks, text: () => words(block()), count: (name) => calls.filter(([n]) => n === name).length };
};
const [ON, OFF] = [[true, true, true, true], [false, false, false, false]];
/** Self-check, with the price answer held: what the page shows in between, then what it ends on. */
const selfCheck = async (ui, changed) => {
  let release;
  ui.gate.pricing = new Promise((done) => { release = done; });
  const before = ui.count('pricing');
  ui.button(/^开始自检$/).props.onClick();
  await ui.until(changed, 'the list read again');
  await ui.until(() => ui.count('pricing') > before, 'prices asked again');
  assert.deepEqual(ui.marks(), OFF, 'nothing recommended until the new answer is here');
  release();
  ui.gate.pricing = undefined;
};

test('a self-check that finds the same models with less: the recommendations follow the new list', withPlugin(listingOf({ input_modalities: ['text', 'image'] }), async (plugin, mock) => {
  const ui = await openPage(plugin);
  await ui.until(() => ui.block(), 'the scenes');
  assert.deepEqual(ui.marks(), ON);
  assert.match(ui.text(), /上下文 1M/);
  assert.match(ui.text(), /长文档 .*看图 \/ 拍照/);
  const reads = mock.seen.filter((s) => s.catalog).length;
  for (const id of everyId) Object.assign(mock.listing[id], { context_length: 64_000, input_modalities: ['text'] });
  await selfCheck(ui, () => ui.page.find((n) => n.props.className === 'mgo-context' && /64K/.test(n.children.join(''))).length > 0);
  await ui.until(() => ui.block(), 'the scenes again');
  assert.deepEqual(ui.marks(), ON);
  assert.match(ui.text(), /上下文 64K/);
  assert.doesNotMatch(ui.text(), /上下文 1M|长文档|看图/);
  assert.equal(mock.seen.filter((s) => s.catalog).length, reads, 'the held price table is used');
  const settled = ui.count('pricing');
  for (let i = 0; i < 5; i += 1) await ui.page.settle();
  assert.equal(ui.count('pricing'), settled, 'asked once');
}));

test('a self-check that finds a model of a fixed list no longer served: it is not recommended, nor kept by "Recommended only"', withPlugin({
  models: ['gpt-6.2-sol', 'claude-opus-5.5'], site: { models: [{ id: 'gpt-6.2-sol' }, { id: 'claude-opus-5.5' }] },
}, async (plugin, mock) => {
  const ui = await openPage(plugin);
  await ui.until(() => ui.block(), 'the scenes');
  ui.page.find((n, text) => n.props.className === 'mgo-fold' && /GPT/.test(text))[0].props.onClick();
  await ui.page.settle();
  assert.deepEqual(ui.marks(), ON);
  mock.models.splice(0, 2, 'claude-opus-5.5');
  const before = ui.count('models');
  await selfCheck(ui, () => ui.count('models') > before && !ui.block());
  await ui.until(() => !ui.button(/^正在读取/), 'the new answer');
  for (let i = 0; i < 5; i += 1) await ui.page.settle();
  assert.ok(ui.page.find((n) => n.props.id === 'mgo-show-gpt-6.2-sol').length, 'still listed: the configuration names it');
  assert.deepEqual(ui.marks(), OFF);
  assert.deepEqual(plugin.writes, []);
}));

// ------------------------------------------------------------------ the script
const item = (id, input, output, more = {}) => ({ model_id: id, vendor: 'V', input_price: String(input), output_price: String(output), output_modalities: ['text'], input_modalities: ['text'], context_length: 1_000_000, coding_tools: ['codex'], pricing: { mode: 'token', currency: 'USD', input_per_1m: String(input), output_per_1m: String(output), cache_read_per_1m: '0' }, pricing_rules: [], description: '', ...more });
const ranked = (id, score, cost, more = {}) => ({ modelgo_id: id, primary_score: score, cost_value: cost, model_variant: '', end_to_end_latency_ms: 9000, ...more });

const m = (id, vendor, score, cost) => ({ id, vendor, score, cost });
const picked = (...models) => Object.fromEntries(Object.entries(pickPositions(models)).map(([position, { id }]) => [position, id]));

test('positions: the top score whatever it costs, a good one for much less, and the most score per dollar', () => {
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('near', 'B', 90, 9), m('close', 'C', 85, 5), m('value', 'D', 72, 1), m('weak', 'E', 69, 0.1)), { best: 'top', balanced: 'near', budget: 'value' });
  assert.deepEqual(picked(), {});
});

test('positions: one a vendor, unless no other qualifies', () => {
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('a2', 'A', 95, 9), m('b1', 'B', 90, 9), m('b2', 'B', 75, 1), m('c', 'C', 82, 8)), { best: 'top', balanced: 'c', budget: 'b2' });
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('a2', 'A', 95, 9), m('a3', 'A', 75, 1)), { best: 'top', balanced: 'a2', budget: 'a3' });
});

test('positions: what nothing qualifies for stays empty', () => {
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('dear', 'B', 90, 20.1), m('weak', 'C', 69, 1)), { best: 'top' }, 'not a third cheaper; under 70%');
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('b', 'B', 79, 20)), { best: 'top', budget: 'b' }, 'under 80%: not balanced');
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('b', 'B', 85, 1), m('c', 'C', 82, 9)), { best: 'top', budget: 'b' }, 'dearer than the budget one and no better');
  assert.deepEqual(picked(m('top', 'A', 100, 30), m('b', 'B', 90, Infinity)), { best: 'top' }, 'no cost known');
});

test('scores: the best row of each model, the cheaper of two equal ones, and only the rows that count', () => {
  const items = [item('a', 1, 1), item('b', 3, 3), item('c', 1, 1)];
  const rows = [ranked('a', 80, 9), ranked('a', 80, 5, { model_variant: 'High' }), ranked('a', 70, 1), ranked('b', 90, null), ranked('gone', 99, 1), { modelgo_id: 'c' }];
  assert.deepEqual(scored(items, rows).map(({ id, score, cost, variant }) => [id, score, cost, variant]), [['b', 90, Infinity, undefined], ['a', 80, 5, 'High']]);
  assert.deepEqual(scored(items, rows, { cost: 'price', rows: (r) => r.primary_score < 80 }).map(({ id, score, cost }) => [id, score, cost]), [['a', 70, 1]]);
});

test('each use goes by its own models, rows and cost', () => {
  const items = [
    item('plain', 1, 1), item('tiered', 1, 1, { pricing_rules: [{ dimension: 'context_length', min: 1000, input_per_1m: '2', output_per_1m: '2' }] }), item('short', 1, 1, { context_length: 200_000 }),
    item('no-tools', 1, 1, { coding_tools: [] }), item('low', 0.5, 0.5), item('takes', 1, 1, { input_modalities: ['text', 'image'] }), item('sees', 1, 1, { input_modalities: ['text', 'image'], description: '尤其擅长理解截图' }),
    item('blind', 1, 1, { description: '擅长图像理解' }), item('slow', 1, 1), item('retiring', 1, 1, { description: '将于 12-31 下线' }), item('unpriced', 0, 0), item(NEVER[0], 1, 1),
  ];
  const rows = items.map(({ model_id: id }) => ranked(id, 50, 1, id === 'slow' ? { end_to_end_latency_ms: 30_001 } : {}));
  const found = candidates(items, { code: rows, chat: rows });
  const not = (...ids) => ['blind', 'low', 'no-tools', 'plain', 'sees', 'short', 'slow', 'takes', 'tiered'].filter((id) => !ids.includes(id));
  const names = Object.fromEntries(Object.entries(found).map(([use, { models }]) => [use, models.map((one) => one.id).sort()]));
  assert.deepEqual(names, { code: not('no-tools'), chat: not('slow'), long: not('tiered', 'short'), bulk: ['low'], vision: ['sees'] });
  assert.deepEqual(Object.values(found).map((use) => use.cost), ['task', 'price', 'task', 'price', 'task']);
});

test('the weekly check works the positions out again and names what changed', () => {
  const both = { input_modalities: ['text', 'image'], description: '擅长图像理解' };
  const items = [item('a', 1, 4, both), item('b', 2, 8, { ...both, vendor: 'W' })];
  const rows = [ranked('a', 100, 30), ranked('b', 75, 1)];
  const list = { ...LIST, scenes: LIST.scenes.slice(0, 2) };
  assert.deepEqual(staleness(list, items, CHECKED, { code: rows, chat: rows }), { problems: [], notices: [] });
  const better = [ranked('a', 100, 30), ranked('b', 101, 1)];
  assert.deepEqual(staleness(list, items, CHECKED, { code: better, chat: rows }).problems, ['code.best: the rules now pick b, not a', 'code.budget: the rules now pick none, not b']);
  assert.match(staleness({ ...list, scenes: [{ ...list.scenes[0], id: 'poems' }] }, items, CHECKED, { code: rows, chat: rows }).problems.join(), /poems: no rule for this use/);
  const never = { ...list, prices: { ...list.prices, [NEVER[0]]: { input: 1, output: 1 } } };
  assert.match(staleness(never, items, CHECKED).problems.join('\n'), new RegExp(`${NEVER[0]}: never to be recommended`));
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

test('an embedding model is no conversation model, whether or not the catalog says what it puts out', () => {
  const embedding = (id, more) => item(id, 0.02, 0, more);
  const items = [embedding('text-embedding-3-small', { output_modalities: undefined }), embedding('bge-m3', { output_modalities: undefined }), embedding('vectors', { output_modalities: ['embedding'] }), item('x', 1, 1), item('images-only', 0.1, 0.1, { protocols: ['openai_images'] })];
  assert.deepEqual(chatModels(items).map((one) => one.model_id), ['x']);
});
