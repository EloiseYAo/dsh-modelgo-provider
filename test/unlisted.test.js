/**
 * Models the site serves but does not show in its model marketplace: off by
 * default, kept where they are in use, never dropped or brought back on a guess.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG, MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';
import { editPicker, heldBack, isShown, normalizePicker } from '../lib/picker.js';
import { createPanel } from '../lib/panel.js';
import { Pricing } from '../lib/pricing.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-unlisted-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const OLD = 'deepseek-v4.1-flash';
const OTHER = 'gemini-helium';
const LISTED = ['gpt-5', 'claude-sonnet-5'];
const SERVED = [...LISTED, OLD, OTHER];
const entry = (id, more = {}) => ({ ...CATALOG[0], id: `cat-${id}`, model_id: id, name: id, display_name: id, promotion: undefined, is_new: true, released_at: '2026-12-20', ...more });
const HIDDEN = [entry(OLD), entry(OTHER)];
const DAY = 24 * 3600_000;

const dataDir = path.join(home, 'plugin-data', 'dsh-modelgo-provider');
const usageFile = path.join(dataDir, 'usage-modelgo.jsonl');
const pricesFile = path.join(dataDir, 'prices-modelgo.json');
const withMock = (options, run) => async () => {
  const mock = await startMockGateway({ models: [...SERVED], hidden: HIDDEN, ...options });
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  const plugins = [];
  const start = (site = {}, { rest = {}, extra = {} } = {}) => {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin, ...site } }, ...rest }, extra });
    plugins.push(plugin);
    return plugin;
  };
  try { await run(mock, start); } finally { for (const plugin of plugins) plugin.dispose(); mock.close(); }
};
/** Calls recorded before the plugin started: `[model, days ago]`. */
const called = (...calls) => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.appendFileSync(usageFile, calls.map(([m, days]) => `${JSON.stringify({ t: Date.now() - days * DAY, m, i: 10, o: 5, cr: 0, cw: 0, s: 'sess-old' })}\n`).join(''));
};
const picked = async (plugin) => (await plugin.adapter.listModels('modelgo')).map((m) => m.id);
const until = async (check, what) => {
  const end = Date.now() + 5000;
  while (!await check()) {
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
};
/** The picker once both catalog lists are in. */
const settled = async (plugin) => { await plugin.call('pricing'); return picked(plugin); };
const rowsOf = async (plugin) => Object.fromEntries((await plugin.call('models')).value.models.map((m) => [m.id, m]));
/** What the last save wrote. */
const saved = (plugin) => plugin.writes.at(-1).ops[0].value;
const signals = (plugin) => plugin.emitted.filter(([event]) => event === 'llm/models-updated').length;

// ------------------------------------------------------------------ the default
test('a new user: everything until the lists are read, then the picker is told and leaves the unlisted ones out', withMock({}, async (mock, start) => {
  const plugin = start();
  assert.deepEqual(await picked(plugin), SERVED, 'nothing read yet: as before');
  const pinged = signals(plugin);
  await plugin.call('pricing');
  assert.ok(signals(plugin) > pinged, 'the host is told to list again');
  assert.deepEqual(await picked(plugin), LISTED);
  const settledAt = signals(plugin);
  await picked(plugin); await plugin.call('pricing');
  assert.equal(signals(plugin), settledAt, 'told once, not over and over');

  const rows = await rowsOf(plugin);
  assert.deepEqual([rows[OLD].unlisted, rows[OLD].shown, rows[OLD].heldBack, rows[OLD].byDefault], [true, false, true, false], 'still on the page, marked');
  assert.equal('unlisted' in rows['gpt-5'], false);
  const news = (await plugin.call('newModels')).value;
  assert.ok(![...news.models, ...news.recent].some((m) => [OLD, OTHER].includes(m.id)), 'not new, whatever its own entry says');
}));

test('the page turns one on, and off again: on is stored as the user\'s, off is the user\'s own "hidden"', withMock({}, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  await plugin.call('saveModels', { showNew: true, shown: [...LISTED, OLD], names: {}, unlisted: [OLD, OTHER] });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [], shown: [], names: {}, turnedOn: [OLD] }, 'the other one is not stored as hidden: nobody hid it');
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: saved(plugin) } } });
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
  await plugin.call('saveModels', { showNew: true, shown: LISTED, names: {}, unlisted: [OLD, OTHER] });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [OLD], shown: [], names: {}, turnedOn: [] });
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: saved(plugin) } } });
  const rows = await rowsOf(plugin);
  assert.deepEqual([rows[OLD].heldBack, rows[OTHER].heldBack], [false, true]);
}));

test('a change made on a page drawn before the lists were read turns nothing on by accident', withMock({}, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  // The page still shows all four as on and knows of none being unlisted; the user hides one listed model.
  await plugin.call('saveModels', { showNew: true, shown: ['claude-sonnet-5', OLD, OTHER], names: {} });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: ['gpt-5'], shown: [], names: {}, turnedOn: [] });
}));

// ------------------------------------------------------------------ upgrading from 0.10.0
/** The files a 0.10.0 leaves behind: its table has prices of the unlisted models, and no list of ids. */
const from0100 = async (mock) => {
  const before = new Pricing({ cacheDir: dataDir });
  await before.get('modelgo', `${mock.origin}/api/v1/catalog/models`);
  before.close();
  const file = JSON.parse(fs.readFileSync(pricesFile, 'utf8'));
  delete file.hiddenState.ids;
  fs.writeFileSync(pricesFile, JSON.stringify(file));
};

test('upgrade, switches never touched: the unlisted models are gone from the first list on', withMock({}, async (mock, start) => {
  await from0100(mock);
  assert.deepEqual(await picked(start()), LISTED);
}));

test('upgrade, switches used: what 0.10.0 stored stays exactly as it was', withMock({}, async (mock, start) => {
  await from0100(mock);
  const old = (picker) => picked(start({ picker }));
  assert.deepEqual(await old({ showNew: true, hidden: ['gpt-5'], shown: [], names: {} }), ['claude-sonnet-5', OLD, OTHER], 'left on beside a hidden one: stays on');
  assert.deepEqual(await old({ showNew: true, hidden: [OLD], shown: [], names: {} }), [...LISTED, OTHER], 'turned off: stays off');
  assert.deepEqual(await old({ showNew: false, hidden: [], shown: ['gpt-5', OLD], names: {} }), ['gpt-5', OLD], 'ticked: stays on, and nothing else comes back');
  assert.deepEqual(await old({ showNew: true, hidden: [], shown: [], names: { [OLD]: 'Fast' } }), SERVED, 'renamed only: a stored choice too');

  // The next change on the page writes the choice down, so it holds from then on.
  const plugin = start({ picker: { showNew: true, hidden: ['gpt-5'], shown: [], names: {} } });
  assert.equal((await plugin.call('models')).value.untouched, false);
  await plugin.call('saveModels', { showNew: true, shown: ['gpt-5', 'claude-sonnet-5', OLD], names: {}, unlisted: [OLD, OTHER] });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [OTHER], shown: [], names: {}, turnedOn: [OLD] });
}));

test('upgrade, turned off and on again: 0.10.0 stored what reads like the defaults, and it still counts', withMock({}, async (mock, start) => {
  await from0100(mock);
  const picker = { showNew: true, hidden: [], shown: [], names: {} };
  // The host fills in defaults, so the resolved configuration cannot tell; the one as written can.
  const plugin = start({ picker });
  assert.deepEqual(await picked(plugin), LISTED, 'only in the resolved configuration: nothing was stored');
  plugin.entry.options.config = { sites: { modelgo: { picker } } };
  assert.deepEqual(await picked(plugin), SERVED);
  assert.equal((await plugin.call('models')).value.untouched, false, '"Restore defaults" is offered');
}));

test('upgrade, called lately: the model called within 30 days stays, the others go', withMock({}, async (mock, start) => {
  await from0100(mock);
  called([OLD, 29], [OTHER, 31]);
  const plugin = start();
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
  const rows = await rowsOf(plugin);
  assert.deepEqual([rows[OLD].unlisted, rows[OLD].shown, rows[OLD].byDefault], [true, true, true], 'kept, and marked');
  assert.equal((await plugin.call('models')).value.untouched, true);
  // Saving something else does not turn "in use" into "turned on".
  await plugin.call('saveModels', { showNew: true, shown: ['gpt-5', OLD], names: {}, unlisted: [OLD, OTHER] });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: ['claude-sonnet-5'], shown: [], names: {}, turnedOn: [] });
  // Turned off by the user: that wins over use.
  await plugin.call('saveModels', { showNew: true, shown: LISTED, names: {}, unlisted: [OLD, OTHER] });
  assert.deepEqual(saved(plugin).hidden, [OLD]);
}));

// ------------------------------------------------------------------ in use
test('a model written in the config file stays', withMock({}, async (mock, start) => {
  const plugin = start({ models: [{ id: 'gpt-5' }, { id: OLD }] });
  assert.deepEqual(await settled(plugin), ['gpt-5', OLD]);
}));

test('the default model and an open conversation\'s model stay; another provider\'s model of the same name does not count', withMock({}, async (mock, start) => {
  const agents = [];
  let chosen = { provider: 'modelgo', model: OLD };
  const plugin = start({}, { extra: { agentDefaultModel: { currentSelection: () => chosen }, agents: { list: () => agents } } });
  assert.deepEqual(await settled(plugin), [...LISTED, OLD]);
  chosen = { provider: 'deepseek-official', model: OLD };
  assert.deepEqual(await picked(plugin), LISTED);

  // Opening an old conversation that uses one: the picker is told, so its model button has a name.
  const before = signals(plugin);
  agents.push({ model: { current: () => ({ provider: 'modelgo', model: OTHER }) } });
  plugin.fire('agent/created', {});
  await until(() => signals(plugin) > before, 'the picker is told');
  assert.deepEqual(await picked(plugin), [...LISTED, OTHER]);
  // DSH 0.2.1: no `agent.model`, only what the agent was started with. One that throws is skipped.
  agents.splice(0, 1, { get model() { throw new Error('gone'); } }, { options: { provider: 'modelgo', model: OLD } });
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
}));

test('when the usage records cannot be read, nothing is taken for unused', { skip: process.getuid?.() === 0 }, withMock({}, async (mock, start) => {
  called([OLD, 1]);
  const plugin = start();
  fs.chmodSync(usageFile, 0o000);
  assert.deepEqual(await settled(plugin), SERVED);
  fs.chmodSync(usageFile, 0o600);
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
}));

// ------------------------------------------------------------------ when it cannot be told
test('prices turned off: the list last read still counts, nothing is fetched, and use does not run out', withMock({}, async (mock, start) => {
  await settled(start());
  called([OLD, 40], ['gpt-5', 35]);
  mock.seen.length = 0;
  const off = { rest: { pricing: { enabled: false } } };
  assert.deepEqual(await picked(start({}, off)), [...LISTED, OLD], 'called within 30 days of the last record: recording stopped then');
  assert.equal(mock.seen.filter((s) => s.catalog).length, 0);
  fs.rmSync(dataDir, { recursive: true, force: true });
  assert.deepEqual(await picked(start({}, off)), SERVED, 'never read: as before');
}));

test('the read of unlisted models fails: never read lists everything, read before keeps the last list, also past the day its prices last', withMock({}, async (mock) => {
  const url = `${mock.origin}/api/v1/catalog/models`;
  const items = { public: CATALOG, hidden: [...CATALOG, ...HIDDEN] };
  let clock = Date.now();
  const answer = (list) => (list ? Response.json({ data: { items: list, has_more: false } }) : new Response('{}', { status: 503 }));
  const make = () => new Pricing({ cacheDir: dataDir, now: () => clock, wait: async () => {}, fetchImpl: async (u) => answer(new URL(u).searchParams.get('include_hidden') ? items.hidden : items.public) });
  // Settled twice: the second list is asked for when the first is in.
  const read = async (pricing) => { await pricing.get('modelgo', url); await pricing.settled(); await pricing.settled(); return pricing.unlisted('modelgo', url); };

  items.hidden = undefined;
  assert.equal(await read(make()), undefined, 'never told');
  clock += 7 * 3600_000;
  items.hidden = [...CATALOG, ...HIDDEN];
  assert.deepEqual(await read(make()), [OLD, OTHER]);

  items.hidden = undefined;
  clock += 3 * DAY;
  const later = make();
  assert.deepEqual(later.unlisted('modelgo', url), [OLD, OTHER], 'from disk, before anything is fetched');
  assert.deepEqual(await read(later), [OLD, OTHER]);
  assert.deepEqual(later.peek('modelgo', url).hidden, [], 'their prices did run out');

  // The public list fails while the other read shows a model launched since: it does not pass for unlisted.
  items.hidden = [...CATALOG, ...HIDDEN, entry('just-launched')];
  items.public = undefined;
  clock += 3 * DAY;
  const half = make();
  half.peek('modelgo', url); await half.settled();
  half.peek('modelgo', url); await half.settled();
  assert.deepEqual(half.unlisted('modelgo', url), [OLD, OTHER]);
  // An empty public list is no public list.
  items.public = [];
  clock += DAY;
  assert.deepEqual(await read(half), [OLD, OTHER]);
  // Back again, with one of them now shown publicly: told apart at once.
  items.public = [...CATALOG, HIDDEN[1], entry('just-launched')];
  clock += DAY;
  assert.deepEqual(await read(half), [OLD]);
}));

// ------------------------------------------------------------------ everything else
test('usage of an unlisted model is shown and priced as ever, and a call brings the model back', withMock({}, async (mock, start) => {
  const plugin = start();
  assert.deepEqual(await settled(plugin), LISTED);
  // A conversation that already uses it still gets its answer.
  const { inner, resolved } = await plugin.adapter.bind('modelgo');
  assert.ok(resolved.items.some((r) => r.model.id === OLD));
  inner.stream = async function* () { yield { type: 'text-delta', text: 'x' }; yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 100 } }; yield { type: 'finish', reason: { kind: 'stop' } }; };
  const before = signals(plugin);
  for await (const _ of plugin.adapter.stream({ provider: 'modelgo', model: OLD, sessionId: 's', reasoningEffort: 'high' })) { /* read to its end */ }
  await until(() => signals(plugin) > before, 'the picker is told');
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
  const usage = (await plugin.call('usage', { range: 'today' })).value;
  assert.deepEqual(usage.byModel.map((m) => m.model), [OLD]);
  assert.equal(usage.total.unpriced, 0);
  assert.ok(usage.total.cost > 0);
}));

test('the self-check counts what the picker shows', withMock({}, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  const { value } = await plugin.call('diagnose');
  const models = value.checks.find((c) => c.id === 'models');
  assert.equal(models.data.shown, LISTED.length);
}));

test('the peak hint does not suggest a model that is off', async () => {
  const peak = { currency: 'USD', input: 1, output: 4, cacheRead: 0, cacheWrite: 0, peaks: [{ start: 0, end: 1440, timeZone: 'UTC', days: ['mon'], input: 2, output: 8, cacheRead: 0, cacheWrite: 0, rate: 2 }] };
  const cheap = { currency: 'USD', input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 };
  const hint = async (kept) => (await createPanel({
    peakHint: { enabled: () => true, now: () => Date.UTC(2026, 11, 21, 3) }, site: () => ({ id: 'modelgo' }), picker: () => normalizePicker(), requireKey: async () => 'k',
    standing: async () => ({ known: true, unlisted: new Set([OLD]), kept: new Set(kept), earlier: false }),
    modelsFor: async () => ({ items: ['busy', OLD].map((id) => ({ model: { id, name: id } })) }),
    pricing: async () => ({ enabled: true, table: { prices: { busy: peak, [OLD]: cheap } } }),
  }).peakHint({ model: 'busy' }));
  assert.equal((await hint([])).peak, true);
  assert.deepEqual((await hint([])).cheaper ?? [], []);
  assert.deepEqual((await hint([OLD])).cheaper.map((m) => m.id), [OLD]);
});

test('switching what happens to later models keeps the choices, and does not bring back what was unticked', () => {
  const standing = { known: true, unlisted: new Set([OLD, OTHER]), kept: new Set([OLD]), earlier: false };
  const only = editPicker(normalizePicker(), { showNew: false, shown: ['gpt-5', OTHER], unlisted: [OLD, OTHER] }, SERVED, standing);
  assert.deepEqual(only, { showNew: false, hidden: [], shown: ['gpt-5', OTHER], names: {}, turnedOn: [OTHER] });
  const back = editPicker(only, { showNew: true, shown: ['gpt-5', OTHER], unlisted: [OLD, OTHER] }, SERVED, standing);
  assert.deepEqual(back, { showNew: true, hidden: ['claude-sonnet-5', OLD], shown: [], names: {}, turnedOn: [OTHER] });
  assert.deepEqual(SERVED.filter((id) => isShown(back, id, standing)), ['gpt-5', OTHER]);
  assert.equal(heldBack(back, OLD, standing), false, 'the user left it out');
});
