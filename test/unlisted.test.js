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
  await plugin.call('saveModels', { changes: { [OLD]: true } });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [], shown: [], names: {}, turnedOn: [OLD] }, 'the other one is not stored as hidden: nobody hid it');
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: saved(plugin) } } });
  assert.deepEqual(await picked(plugin), [...LISTED, OLD]);
  await plugin.call('saveModels', { changes: { [OLD]: false } });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [OLD], shown: [], names: {}, turnedOn: [] });
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: saved(plugin) } } });
  const rows = await rowsOf(plugin);
  assert.deepEqual([rows[OLD].heldBack, rows[OTHER].heldBack], [false, true]);
}));

test('a change made on a page drawn before the lists were read turns nothing on by accident', withMock({}, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  // The page still shows all four as on and knows of none being unlisted; the user hides one listed model.
  await plugin.call('saveModels', { changes: { 'gpt-5': false } });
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
  await plugin.call('saveModels', { changes: { 'gpt-5': true, [OTHER]: false } });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: [OTHER], shown: [], names: {}, turnedOn: [OLD, 'gpt-5'] });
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
  await plugin.call('saveModels', { changes: { 'claude-sonnet-5': false } });
  assert.deepEqual(saved(plugin), { showNew: true, hidden: ['claude-sonnet-5'], shown: [], names: {}, turnedOn: [] });
  // Turned off by the user: that wins over use.
  await plugin.call('saveModels', { changes: { [OLD]: false } });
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

const standingOf = (kept = [], unlisted = [OLD, OTHER]) => ({ known: true, unlisted: new Set(unlisted), kept: new Set(kept), earlier: false });
const onIn = (picker, standing) => SERVED.filter((id) => isShown(picker, id, standing));

test('switching what happens to later models keeps the choices, and does not bring back what was unticked', () => {
  const standing = standingOf([OLD]);
  const only = editPicker(normalizePicker(), { showNew: false, changes: { 'claude-sonnet-5': false, [OLD]: false, [OTHER]: true } }, SERVED, standing);
  assert.deepEqual(only, { showNew: false, hidden: ['claude-sonnet-5', OLD], shown: ['gpt-5', OTHER], names: {}, turnedOn: [OTHER] });
  assert.deepEqual(onIn(only, standing), ['gpt-5', OTHER]);
  const back = editPicker(only, { showNew: true }, SERVED, standing);
  assert.deepEqual(back, { showNew: true, hidden: ['claude-sonnet-5', OLD], shown: [], names: {}, turnedOn: [OTHER] });
  assert.deepEqual(onIn(back, standing), ['gpt-5', OTHER]);
  assert.equal(heldBack(back, OLD, standing), false, 'the user left it out');
});

test('a model turned on and off by hand stays off through both modes, also when an old conversation using it is opened', () => {
  const unused = standingOf();
  let picker = editPicker(normalizePicker(), { changes: { [OLD]: true } }, SERVED, unused);
  picker = editPicker(picker, { changes: { [OLD]: false } }, SERVED, unused);
  assert.deepEqual(picker.hidden, [OLD]);
  for (const showNew of [false, true, false, true]) {
    picker = editPicker(picker, { showNew }, SERVED, unused);
    assert.deepEqual([picker.hidden, heldBack(picker, OLD, unused)], [[OLD], false], 'still the user\'s own "hidden"');
    assert.equal(isShown(picker, OLD, standingOf([OLD])), false, 'in use again: the user\'s word wins');
  }
});

test('a model that shows only because it is in use is never written down as turned on, whichever way the mode is switched', () => {
  const used = standingOf([OLD]);
  let picker = normalizePicker();
  for (const showNew of [false, true, false, true]) {
    picker = editPicker(picker, { showNew }, SERVED, used);
    assert.deepEqual(picker.turnedOn, []);
    assert.deepEqual(onIn(picker, used), [...LISTED, OLD]);
    assert.deepEqual(onIn(picker, standingOf()), LISTED, `no longer in use, ${showNew}`);
    assert.equal(heldBack(picker, OLD, standingOf()), true);
  }
  // In use since, while later models wait: use counts there too. Turned on by hand holds in both.
  const waiting = editPicker(normalizePicker(), { showNew: false }, SERVED, standingOf());
  assert.deepEqual(onIn(waiting, used), [...LISTED, OLD]);
  const on = editPicker(waiting, { changes: { [OTHER]: true } }, SERVED, standingOf());
  assert.deepEqual(onIn(on, standingOf()), [...LISTED, OTHER]);
  assert.deepEqual(onIn(editPicker(on, { showNew: true }, SERVED, standingOf()), standingOf()), [...LISTED, OTHER]);
});

test('a choice of 0.10.0 where later models wait stays as it was after the next change, in use or not', () => {
  const before = normalizePicker({ showNew: false, shown: ['gpt-5', OLD] });
  const after = editPicker(before, { changes: { 'claude-sonnet-5': true } }, SERVED, { ...standingOf(), earlier: true });
  assert.deepEqual(onIn(after, standingOf([OTHER])), [...LISTED, OLD]);
});

// ------------------------------------------------------------------ a change says nothing about other models
/** Saves as the page does, and stores it as DSH would. */
const save = async (plugin, mock, payload) => {
  const { ok } = await plugin.call('saveModels', payload);
  assert.equal(ok, true);
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: saved(plugin) } } });
  return saved(plugin);
};

test('records cleared: the picker is told, the page can tell its list is old, and switching one model off leaves the other as it is', withMock({}, async (mock, start) => {
  called([OLD, 1]);
  const plugin = start();
  assert.deepEqual(await settled(plugin), [...LISTED, OLD]);
  const page = (await plugin.call('models')).value;
  assert.equal((await plugin.call('pricing')).value.marks.version, page.marks, 'nothing changed: the same word');
  const before = signals(plugin);
  assert.deepEqual((await plugin.call('usageClear')).value, { cleared: true });
  assert.ok(signals(plugin) > before);
  assert.deepEqual(await picked(plugin), LISTED);
  assert.notEqual((await plugin.call('models')).value.marks, page.marks);
  assert.deepEqual(await save(plugin, mock, { changes: { 'gpt-5': false } }), { showNew: true, hidden: ['gpt-5'], shown: [], names: {}, turnedOn: [] });
  assert.deepEqual(await picked(plugin), ['claude-sonnet-5']);
}));

test('a model that joins the public list after the page was drawn: prices read again say so, and switching another off leaves it on', withMock({}, async (mock, start) => {
  const items = { public: [entry('gpt-5')], hidden: [entry('gpt-5'), entry(OLD)] };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const at = new URL(url);
    if (!at.pathname.endsWith('/catalog/models')) return real(url, options);
    return Response.json({ data: { items: at.searchParams.get('include_hidden') ? items.hidden : items.public, has_more: false } });
  };
  try {
    const plugin = start({ models: undefined });
    await settled(plugin);
    const page = (await plugin.call('models')).value;
    assert.equal(page.models.find((m) => m.id === OLD).heldBack, true);
    items.public = [entry('gpt-5'), entry(OLD)];
    const again = (await plugin.call('pricing', { refresh: true })).value;
    assert.notEqual(again.marks.version, page.marks);
    assert.equal((await rowsOf(plugin))[OLD].shown, true);
    assert.deepEqual((await save(plugin, mock, { changes: { 'gpt-5': false } })).hidden, ['gpt-5']);
    assert.ok((await picked(plugin)).includes(OLD));
  } finally { globalThis.fetch = real; }
}));

test('a second list still being read when the prices are answered, naming a model with no token price: said, waited for, and in the marks', withMock({}, async (mock, start) => {
  let release;
  const gate = new Promise((done) => { release = done; });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const at = new URL(url);
    if (!at.pathname.endsWith('/catalog/models')) return real(url, options);
    const hidden = at.searchParams.get('include_hidden');
    if (hidden) await gate;
    return Response.json({ data: { items: [entry('gpt-5'), ...(hidden ? [entry(OLD, { pricing: { ...CATALOG[0].pricing, billing_type: 'per_call', mode: 'per_call' }, output_modalities: ['image'] })] : [])], has_more: false } });
  };
  try {
    const plugin = start();
    const first = (await plugin.call('pricing')).value;
    assert.equal(first.marks.pending, true);
    assert.equal((await rowsOf(plugin))[OLD].shown, true, 'not known yet');
    const rest = plugin.call('catalogRest');
    release();
    assert.equal((await rest).ok, true);
    const then = (await plugin.call('pricing')).value;
    assert.equal(then.marks.pending, false);
    assert.notEqual(then.marks.version, first.marks.version);
    assert.equal(then.hidden?.ids.includes(OLD) ?? false, false, 'its price tells nothing');
    assert.equal((await plugin.call('models')).value.marks, then.marks.version);
    assert.equal((await rowsOf(plugin))[OLD].shown, false);
  } finally { release(); globalThis.fetch = real; }
}));

test('saves asked for at once are worked out one after the other', async () => {
  let stored = normalizePicker();
  const panel = createPanel({
    settings: () => ({ writable: true, mutate: async (_ns, [op]) => { await new Promise((done) => setTimeout(done, 5)); stored = normalizePicker(op.value); } }), settingsNs: 'modelgo',
    site: () => ({ id: 'modelgo' }), picker: () => stored, requireKey: async () => 'k', standing: async () => standingOf(),
    modelsFor: async () => ({ items: SERVED.map((id) => ({ model: { id, name: id } })) }),
  });
  await Promise.all(LISTED.map((id) => panel.saveModels({ changes: { [id]: false } })));
  assert.deepEqual(stored.hidden, LISTED);
  await panel.saveModels({ reset: true, changes: { [OLD]: true } });
  assert.deepEqual(stored, { showNew: true, hidden: [], shown: [], names: {}, turnedOn: [OLD] });
});

// ------------------------------------------------------------------ what is on disk
test('the first public list ever read was empty: after a restart it is still not known which models are unlisted', async () => {
  const dir = fs.mkdtempSync(path.join(home, 'empty-'));
  const url = 'http://catalog.test/api/v1/catalog/models';
  let publicItems = [];
  const make = (fetchImpl = async (u) => Response.json({ data: { items: new URL(u).searchParams.get('include_hidden') ? [entry('gpt-5'), entry(OLD)] : publicItems, has_more: false } })) => new Pricing({ cacheDir: dir, wait: async () => {}, fetchImpl });
  const first = make();
  await assert.rejects(first.get('modelgo', url)); await first.rest('modelgo', url);
  assert.equal(first.unlisted('modelgo', url), undefined);
  const file = path.join(dir, 'prices-modelgo.json');
  const never = () => { throw new Error('nothing is fetched'); };
  assert.equal(make(never).unlisted('modelgo', url), undefined);

  // A held table whose public list is empty, while only the second list can be read: not told, and written down so.
  publicItems = [entry('gpt-5')];
  const made = make();
  await made.get('modelgo', url); await made.rest('modelgo', url);
  const { hiddenState: _none, ...bare } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...bare, fresh: {} }));
  publicItems = [];
  const half = make();
  for (let i = 0; i < 2; i += 1) { half.peek('modelgo', url); await half.rest('modelgo', url); }
  assert.equal(half.unlisted('modelgo', url), undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).hiddenState.ids, null, 'written down as not known');
  assert.equal(make(never).unlisted('modelgo', url), undefined);

  // A file of 0.10.0 with an empty public list tells nothing either; one with a public list does.
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete old.hiddenState.ids;
  fs.writeFileSync(file, JSON.stringify(old));
  assert.equal(make(never).unlisted('modelgo', url), undefined);
  fs.writeFileSync(file, JSON.stringify({ ...old, fresh: { 'gpt-5': {} } }));
  assert.deepEqual(make(never).unlisted('modelgo', url), [OLD]);

  // Once the public list has models, both are read and it is known.
  fs.writeFileSync(file, JSON.stringify({ ...old, hiddenState: { ...old.hiddenState, ids: null } }));
  publicItems = [entry('gpt-5')];
  const later = make();
  await later.get('modelgo', url, { force: true }); await later.rest('modelgo', url);
  assert.deepEqual(later.unlisted('modelgo', url), [OLD]);
});

test('a usage file nobody can read says nothing about use; an empty one, or one with a broken last line, does', withMock({}, async (mock, start) => {
  const with_ = async (text) => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(usageFile, text);
    return settled(start());
  };
  const row = JSON.stringify({ t: Date.now(), m: 'gpt-5', i: 1, o: 1, cr: 0, cw: 0, s: 's' });
  assert.deepEqual(await with_('{"t":17,"m":"deeps\n'), SERVED, 'damaged as a whole: every one stays');
  assert.deepEqual(await with_('{"t":17,"m":"deeps'), SERVED, 'and with no end of line, once it is clear nobody is writing it');
  assert.deepEqual(await with_('\u0000\u0000\n{}\n'), SERVED);
  assert.deepEqual(await with_(''), LISTED);
  assert.deepEqual(await with_('\n\n'), LISTED);
  assert.deepEqual(await with_(`\n${row}\n\n{"t":17,"m":"deeps`), LISTED);
  // An archive too: it is not deleted as if it held nothing, and stops counting once anything in it is past retention.
  const archive = path.join(dataDir, 'usage-modelgo.1700000000000-1-abc123.jsonl');
  fs.writeFileSync(archive, 'xx\n');
  assert.deepEqual(await with_(`${row}\n`), SERVED);
  assert.ok(fs.existsSync(archive));
  const past = new Date(Date.now() - 100 * DAY);
  fs.utimesSync(archive, past, past);
  assert.deepEqual(await with_(`${row}\n`), LISTED);
}));

// ------------------------------------------------------------------ Settings' "fetch available models"
test('fetching the available models offers what the picker has, and a key with only unlisted models still counts them', withMock({}, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  const found = async () => (await plugin.discover()).map((m) => m.id);
  const pick = (picker) => plugin.configure({ sites: { modelgo: { baseURL: mock.origin, ...(picker ? { picker } : {}) } } });
  assert.deepEqual(await found(), LISTED);
  pick({ showNew: true, hidden: [], shown: [], names: {}, turnedOn: [OLD] });
  assert.deepEqual(await found(), [...LISTED, OLD], 'turned on by hand');
  pick({ showNew: true, hidden: [], shown: [], names: { 'gpt-5': 'Five' } });
  assert.deepEqual(await found(), SERVED, 'a choice of 0.10.0');
  pick({ showNew: true, hidden: [OLD], shown: [], names: {}, turnedOn: [] });
  assert.deepEqual(await found(), LISTED);
  assert.deepEqual((await plugin.call('usable')).value, { count: SERVED.length });
}));

test('a key that can use an unlisted model alone', withMock({ models: [OLD] }, async (mock, start) => {
  const plugin = start();
  await settled(plugin);
  assert.deepEqual(await plugin.discover(), []);
  assert.deepEqual((await plugin.call('usable')).value, { count: 1 });
  plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: { showNew: true, hidden: [], shown: [], names: {}, turnedOn: [OLD] } } } });
  assert.deepEqual((await plugin.discover()).map((m) => m.id), [OLD]);
}));

// ------------------------------------------------------------------ upgrades that meet a bad moment
test('upgrade, then the first public list read is empty: the public models stay, now, after a restart, and with prices off', async () => {
  const dir = fs.mkdtempSync(path.join(home, 'upgrade-empty-'));
  const url = 'http://catalog.test/api/v1/catalog/models';
  const file = path.join(dir, 'prices-modelgo.json');
  let publicItems = [entry('gpt-5')];
  let clock = Date.now();
  const make = (fetchImpl = async (u) => Response.json({ data: { items: new URL(u).searchParams.get('include_hidden') ? [entry('gpt-5'), entry(OLD)] : publicItems, has_more: false } })) => new Pricing({ cacheDir: dir, now: () => clock, wait: async () => {}, fetchImpl });
  const never = () => { throw new Error('nothing is fetched'); };
  const read = async (pricing, options) => { await pricing.get('modelgo', url, options).catch(() => {}); await pricing.rest('modelgo', url); return pricing.unlisted('modelgo', url); };
  await read(make());
  // As 0.10.0 leaves it: the second list whole, public models among its prices, and no `ids`.
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete old.hiddenState.ids;
  assert.deepEqual(Object.keys(old.hiddenState.prices).sort(), [OLD, 'gpt-5'].sort());
  fs.writeFileSync(file, JSON.stringify(old));

  publicItems = [];
  const upgraded = make();
  assert.deepEqual(upgraded.unlisted('modelgo', url), [OLD]);
  assert.deepEqual(await read(upgraded), [OLD], 'after the empty answer');
  // The second list is read as well while the public one keeps coming back empty.
  clock += 7 * 3600_000;
  assert.deepEqual(await read(upgraded), [OLD]);
  assert.deepEqual(await read(upgraded, { force: true }), [OLD]);
  assert.deepEqual(make(never).unlisted('modelgo', url), [OLD], 'after a restart');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).fresh), ['gpt-5'], 'the public list last read is still there');
  assert.ok(upgraded.peek('modelgo', url).prices['gpt-5'], 'and its prices');

  // Whatever the file's public list is by then, the ids written down are the ones told apart.
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!(kept.hiddenState.ids ?? []).includes('gpt-5'));

  // Back again: a list with something in it counts at once.
  publicItems = [entry('gpt-5'), entry(OLD)];
  clock += 7 * 3600_000;
  assert.deepEqual(await read(upgraded), []);
});

test('upgrade, then a public list without a model it had while the second list fails: only what 0.10.0 could tell counts', async () => {
  const dir = fs.mkdtempSync(path.join(home, 'upgrade-shrunk-'));
  const url = 'http://catalog.test/api/v1/catalog/models';
  const file = path.join(dir, 'prices-modelgo.json');
  let publicItems = [entry('gpt-5'), entry('claude-sonnet-5')];
  let second = true;
  const make = () => new Pricing({ cacheDir: dir, wait: async () => {}, fetchImpl: async (u) => {
    if (!new URL(u).searchParams.get('include_hidden')) return Response.json({ data: { items: publicItems, has_more: false } });
    return second ? Response.json({ data: { items: [entry('gpt-5'), entry('claude-sonnet-5'), entry(OLD)], has_more: false } }) : new Response('{}', { status: 503 });
  } });
  const before = make();
  await before.get('modelgo', url); await before.rest('modelgo', url);
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete old.hiddenState.ids;
  fs.writeFileSync(file, JSON.stringify(old));
  publicItems = [entry('claude-sonnet-5')];
  second = false;
  const upgraded = make();
  await upgraded.get('modelgo', url, { force: true }); await upgraded.rest('modelgo', url);
  assert.deepEqual(upgraded.unlisted('modelgo', url), [OLD]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hiddenState.ids, [OLD]);
});

test('an empty public list is a failed read: it says so, and is tried again soon rather than hours later', async () => {
  const url = 'http://catalog.test/api/v1/catalog/models';
  let publicItems = [];
  let clock = Date.now();
  const errors = [];
  const pricing = new Pricing({ now: () => clock, wait: async () => {}, onError: (_site, error) => errors.push(error.code), fetchImpl: async () => Response.json({ data: { items: publicItems, has_more: false } }) });
  await assert.rejects(pricing.get('modelgo', url));
  assert.equal(errors.length, 1);
  publicItems = [entry('gpt-5')];
  clock += 10 * 60_000;
  pricing.peek('modelgo', url);
  await pricing.rest('modelgo', url);
  assert.ok(pricing.peek('modelgo', url).prices['gpt-5']);
});

test('upgrade, then a rename while the site leaves a chosen model out: the model is still chosen when it is back', async () => {
  for (const showNew of [false, true]) {
    await withMock({ models: [...SERVED] }, async (mock, start) => {
      const before = showNew ? { showNew, hidden: ['claude-sonnet-5'], shown: [], names: {} } : { showNew, hidden: [], shown: ['gpt-5', OLD], names: {} };
      const plugin = start({ picker: before });
      const expected = showNew ? ['gpt-5', OLD, OTHER] : ['gpt-5', OLD];
      assert.deepEqual(await settled(plugin), expected);
      // The site answers with less for a while (or a key that may use less is in place).
      const away = SERVED.filter((id) => id !== 'gpt-5');
      const real = globalThis.fetch;
      let less = true;
      globalThis.fetch = async (url, options) => {
        const response = await real(url, options);
        if (!less || !new URL(url).pathname.endsWith('/v1/models')) return response;
        const body = await response.json();
        return Response.json({ ...body, data: body.data.filter((m) => !away.includes(m.id)) });
      };
      try {
        plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker: before } } });
        await until(async () => (await picked(plugin)).join() === 'gpt-5', 'the shorter list');
        const picker = await save(plugin, mock, { names: { 'gpt-5': 'Five' } });
        assert.ok(picker.turnedOn.includes(OLD));
        less = false;
        plugin.configure({ sites: { modelgo: { baseURL: mock.origin, picker } } });
        await until(async () => (await picked(plugin)).length > 1, 'the whole list');
        assert.deepEqual(await picked(plugin), expected, `showNew ${showNew}`);
        const rows = await rowsOf(plugin);
        assert.deepEqual([rows[OLD].shown, rows['claude-sonnet-5'].shown], [true, false]);
      } finally { globalThis.fetch = real; }
    })();
  }
});

test('carrying over a choice of 0.10.0: everything chosen, listed now or not; being in use adds nothing', () => {
  const before = normalizePicker({ showNew: false, shown: ['gpt-5', OLD, 'gone-public'] });
  const standing = { ...standingOf([OTHER]), earlier: true };
  const after = editPicker(before, { names: { 'gpt-5': 'Five' } }, ['gpt-5', 'claude-sonnet-5'], standing);
  assert.deepEqual([...after.turnedOn].sort(), [OLD, 'gone-public', 'gpt-5'].sort());
  assert.ok(!after.turnedOn.includes(OTHER), 'only in use');
  assert.deepEqual(after.shown, before.shown);
  assert.equal(isShown(after, OTHER, standingOf([OTHER])), false, 'left out in 0.10.0: still out');
  // To "show by itself" in the same save, and later moves of a chosen model off the public list.
  const auto = editPicker(before, { showNew: true }, ['gpt-5', 'claude-sonnet-5'], standing);
  assert.deepEqual([OLD, 'gone-public', 'gpt-5', 'claude-sonnet-5'].map((id) => isShown(auto, id, standingOf([], [OLD, 'gone-public', 'gpt-5']))), [true, true, true, false]);
});

test('a public model turned on by hand stays when it leaves the marketplace later, through both modes', withMock({ hidden: [] }, async (mock, start) => {
  const [open, moved] = [standingOf([], []), standingOf([], [OLD])];
  const on = editPicker(normalizePicker({ hidden: [OLD], turnedOn: [] }), { changes: { [OLD]: true } }, SERVED, open);
  assert.deepEqual([on.hidden, on.turnedOn], [[], [OLD]]);
  let picker = on;
  for (const showNew of [true, false, true]) {
    picker = editPicker(picker, { showNew }, SERVED, open);
    assert.equal(isShown(picker, OLD, moved), true);
    assert.equal(isShown(picker, OLD, open), true);
  }
  // Away from the site's list while the mode changes, and public again after.
  const waiting = editPicker(on, { showNew: false }, LISTED, moved);
  assert.equal(isShown(waiting, OLD, open), true);
  // Off again takes it back; one never touched is not kept.
  assert.equal(isShown(editPicker(picker, { changes: { [OLD]: false } }, SERVED, open), OLD, moved), false);
  assert.equal(isShown(editPicker(normalizePicker(), { names: { [OLD]: 'x' } }, SERVED, open), OLD, moved), false);

  const plugin = start({ picker: { showNew: true, hidden: [OLD], shown: [], names: {}, turnedOn: [] } });
  await settled(plugin);
  assert.deepEqual((await save(plugin, mock, { changes: { [OLD]: true } })).turnedOn, [OLD]);
}));
