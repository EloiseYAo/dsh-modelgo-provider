import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FRESH_DAYS, SeenModels, launchedRecently, newModels } from '../lib/new-models.js';
import { createPanel } from '../lib/panel.js';
import { launchOf, parseCatalog } from '../lib/pricing.js';

// A fixed moment: nothing here reads the clock.
const NOW = Date.parse('2026-12-22T12:00:00+08:00');
const day = (n) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const item = (id, more = {}) => ({ model_id: id, pricing: { mode: 'token', input_per_1m: '1', output_per_1m: '2' }, output_modalities: ['text'], ...more });
// The shape of the public catalog on 2026-12-22, cut down: flagged models, old ones, one with no flag at all, one the key cannot use.
const CATALOG = [
  item('gpt-6.3-astra', { is_new: true, released_at: '2026-12-11' }),
  item('glm-5.4', { is_new: true, released_at: '2026-11-23' }),
  item('claude-opus-5.5', { is_new: false, released_at: '2026-09-22' }),
  item('deepseek-v4-pro', { is_new: false, released_at: '2026-10-02' }),
  item('quiet-new', { released_at: day(3) }),
  item('quiet-old', { released_at: day(FRESH_DAYS + 5) }),
  item('happywan', { is_new: true, released_at: '2026-12-07', output_modalities: ['video'] }),
  item('flux-3-1-image', { is_new: true, released_at: '2026-12-03', output_modalities: ['image'], pricing: { mode: 'per_call', per_call_price: '0' } }),
  item('gpt-image-2', { is_new: false, released_at: '2026-08-01', output_modalities: ['image'] }),
];
const CHAT = ['gpt-6.3-astra', 'glm-5.4', 'claude-opus-5.5', 'deepseek-v4-pro', 'quiet-new', 'quiet-old', 'not-in-catalog'];
const IMAGES = ['flux-3-1-image', 'gpt-image-2'];

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-new-')), 'seen-models-modelgo.json');

/**
 * A panel over a fake Host. `catalog` / `chat` / `images` may be swapped per
 * test, or set to an Error to make that read fail.
 */
const rig = ({ file = tmpFile(), catalog = CATALOG, chat = CHAT, images = IMAGES, enabled = true, now = NOW } = {}) => {
  const state = { catalog, chat, images, enabled, writes: [] };
  const seen = new SeenModels(file);
  const panel = createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    picker: () => ({ showNew: true, hidden: [], shown: [], names: {} }),
    toolsAvailable: () => true,
    requireKey: async () => 'mgk_test_key_0000',
    modelsFor: async () => {
      if (state.chat instanceof Error) throw state.chat;
      return { items: state.chat.map((id) => ({ model: { id, name: id, input: ['text'] } })) };
    },
    catalog: {
      imageModels: async () => {
        if (state.images instanceof Error) throw state.images;
        return { models: state.images.map((id) => ({ id, protocol: 'images' })), unread: state.unread ?? 0 };
      },
    },
    pricing: async () => {
      if (state.catalog instanceof Error) throw state.catalog;
      return { enabled: true, url: 'http://mock/api/v1/catalog/models', table: { fetchedAt: 1, ...parseCatalog(state.catalog) } };
    },
    newModels: { enabled: () => state.enabled, seen, now: () => now },
    settings: () => ({ writable: true, mutate: async (_ns, ops) => { state.writes.push(...ops); } }),
    settingsNs: 'modelgo',
  });
  const stored = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).ids : undefined);
  return { panel, state, file, stored };
};
const ids = (list) => list.map((m) => m.id);

test('the catalog\'s launch facts are read as given; a missing or malformed field is left out', () => {
  assert.deepEqual(launchOf({ is_new: true, released_at: '2026-12-11' }), { isNew: true, releasedAt: '2026-12-11' });
  assert.deepEqual(launchOf({ is_new: false, released_at: '2026-12-11T08:00:00Z' }), { isNew: false, releasedAt: '2026-12-11' });
  assert.deepEqual(launchOf({ is_new: 'yes', released_at: 'last week' }), {});
  assert.deepEqual(launchOf({}), {});
  const { fresh } = parseCatalog(CATALOG);
  assert.deepEqual(Object.keys(fresh).length, CATALOG.length, 'priced or not, every listed model keeps its launch facts');
  assert.deepEqual(fresh['flux-3-1-image'], { isNew: true, releasedAt: '2026-12-03' });
});

test('first run: is_new decides, and released_at within 30 days only for a model without the flag', () => {
  assert.equal(launchedRecently({ isNew: true, releasedAt: '2020-01-01' }, NOW), true, 'the flag wins over an old date');
  assert.equal(launchedRecently({ isNew: false, releasedAt: day(1) }, NOW), false, 'the flag wins over a recent date');
  assert.equal(launchedRecently({ releasedAt: day(FRESH_DAYS - 1) }, NOW), true);
  assert.equal(launchedRecently({ releasedAt: day(FRESH_DAYS) }, NOW), false);
  assert.equal(launchedRecently({ releasedAt: day(-2) }, NOW), false, 'a launch date still to come is not a launch');
  assert.equal(launchedRecently({}, NOW), false);

  const { fresh } = parseCatalog(CATALOG);
  const found = newModels({ seen: undefined, usable: [...CHAT, ...IMAGES], fresh, now: NOW });
  assert.equal(found.firstRun, true);
  assert.deepEqual(found.ids, ['gpt-6.3-astra', 'quiet-new', 'flux-3-1-image', 'glm-5.4'].sort((a, b) => (fresh[b].releasedAt).localeCompare(fresh[a].releasedAt)));
  assert.ok(!found.ids.includes('happywan'), 'flagged, but this key cannot use it');
  assert.ok(!found.ids.includes('not-in-catalog'), 'the catalog does not list it: not launched');
  assert.deepEqual(found.baseline.sort(), ['claude-opus-5.5', 'deepseek-v4-pro', 'gpt-image-2', 'quiet-old']);
});

test('the first reading announces the catalog\'s new models and stores the rest, never the whole list as new', async () => {
  const { panel, stored } = rig();
  const value = await panel.newModels();
  assert.equal(value.available, true);
  assert.equal(value.firstRun, true);
  assert.deepEqual(ids(value.models).sort(), ['flux-3-1-image', 'glm-5.4', 'gpt-6.3-astra', 'quiet-new']);
  assert.equal(value.models.find((m) => m.id === 'flux-3-1-image').image, true);
  assert.equal(value.models.find((m) => m.id === 'gpt-6.3-astra').releasedAt, '2026-12-11');
  assert.deepEqual(stored().sort(), ['claude-opus-5.5', 'deepseek-v4-pro', 'gpt-image-2', 'quiet-old']);
  // Read again: the same batch, from the stored list now.
  const again = await panel.newModels();
  assert.equal(again.firstRun, false);
  assert.deepEqual(ids(again.models).sort(), ids(value.models).sort());
});

test('a model launched later is new by the stored list alone, flag or not; one the key cannot use is not', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ format: 1, ids: [...CHAT, ...IMAGES, 'gpt-6.3-astra'] }));
  const { panel, state } = rig({ file });
  assert.deepEqual((await panel.newModels()).models, [], 'everything usable was seen');
  state.catalog = [...CATALOG, item('kimi-k4', { is_new: false, released_at: '2026-06-01' }), item('video-x', { is_new: true, output_modalities: ['video'] })];
  state.chat = [...CHAT, 'kimi-k4'];
  const value = await panel.newModels();
  assert.deepEqual(ids(value.models), ['kimi-k4'], 'not flagged new by the catalog, but not seen before either');
  assert.ok(!ids(value.models).includes('video-x'), 'the key cannot use it');
  assert.ok(ids(value.recent).includes('kimi-k4'));
  assert.ok(ids(value.recent).includes('gpt-6.3-astra'), 'already announced, still tagged New while the catalog calls it new');
});

test('closing the notice stores its models: they are not announced again', async () => {
  const { panel, stored } = rig();
  const first = await panel.newModels();
  await panel.dismissNew({ ids: ids(first.models) });
  const after = await panel.newModels();
  assert.deepEqual(after.models, []);
  assert.deepEqual(ids(after.recent).sort(), ['flux-3-1-image', 'glm-5.4', 'gpt-6.3-astra', 'quiet-new'], 'the tags stay');
  assert.deepEqual(stored().sort(), [...CHAT.filter((id) => id !== 'not-in-catalog'), ...IMAGES].sort());
  await assert.rejects(panel.dismissNew({ ids: [] }), { code: 'BAD_REQUEST' });
});

test('closing before any reading stores the whole baseline first, not the closed models alone', async () => {
  const { panel, stored } = rig();
  await panel.dismissNew({ ids: ['gpt-6.3-astra'] });
  assert.ok(stored().includes('claude-opus-5.5'));
  assert.deepEqual(ids((await panel.newModels()).models).sort(), ['flux-3-1-image', 'glm-5.4', 'quiet-new']);
});

test('a failed read announces nothing and keeps the stored list as it was', async () => {
  for (const broken of ['catalog', 'chat', 'images']) {
    const file = tmpFile();
    const kept = JSON.stringify({ format: 1, ids: ['claude-opus-5.5'] });
    fs.writeFileSync(file, kept);
    const { panel, state } = rig({ file });
    state[broken] = Object.assign(new Error('unreachable'), { code: 'UNREACHABLE' });
    const value = await panel.newModels();
    assert.deepEqual(value.models, [], broken);
    assert.deepEqual(value.recent, [], broken);
    assert.equal(fs.readFileSync(file, 'utf8'), kept, `${broken}: the list is untouched`);
  }
  // Image models whose protocols could not all be read are a partial list: the same as a failed read.
  const partial = rig();
  partial.state.unread = 1;
  assert.deepEqual((await partial.panel.newModels()).models, []);
  assert.equal(partial.stored(), undefined);
  // On a first run, a failed read writes no baseline: the next good read is still a first run.
  const { panel, state, stored } = rig();
  state.catalog = new Error('timed out');
  assert.deepEqual((await panel.newModels()).models, []);
  assert.equal(stored(), undefined);
  await assert.rejects(panel.dismissNew({ ids: ['gpt-6.3-astra'] }), { code: 'NOT_READY' });
  assert.equal(stored(), undefined, 'closing cannot write a list that would make every other model look new');
  state.catalog = CATALOG;
  assert.equal((await panel.newModels()).firstRun, true);
});

test('a stored list that cannot be read as one is kept: nothing is announced and nothing is written over it', async () => {
  for (const text of ['{ not json', JSON.stringify({ format: 99, ids: ['a'] }), JSON.stringify({ format: 1, ids: 'a' })]) {
    const file = tmpFile();
    fs.writeFileSync(file, text);
    const seen = new SeenModels(file);
    await assert.rejects(seen.read(), { code: 'BAD_LIST' }, text);
    await assert.rejects(seen.add(['x']), { code: 'BAD_LIST' }, text);
    const { panel } = rig({ file });
    const value = await panel.newModels();
    assert.deepEqual(value.models, [], text);
    assert.equal(value.firstRun, undefined, `${text}: not a first run`);
    await assert.rejects(panel.dismissNew({ ids: ['gpt-6.3-astra'] }), undefined, text);
    assert.equal(fs.readFileSync(file, 'utf8'), text, `${text}: the file is as it was`);
  }
  // A directory where the file should be: it exists but cannot be opened, so read() throws and nothing is written.
  const dir = tmpFile();
  fs.mkdirSync(dir);
  const { panel } = rig({ file: dir });
  assert.deepEqual((await panel.newModels()).models, []);
  assert.ok(fs.statSync(dir).isDirectory());
});

test('a catalog that lists nothing, or none of the usable models, is not a reading: no empty list is stored', async () => {
  for (const catalog of [[], [item('only-elsewhere', { is_new: true })]]) {
    const { panel, state, stored } = rig({ catalog });
    const value = await panel.newModels();
    assert.deepEqual(value.models, []);
    assert.equal(stored(), undefined, `${catalog.length} items: no list written`);
    await assert.rejects(panel.dismissNew({ ids: ['gpt-6.3-astra'] }), { code: 'NOT_READY' });
    assert.equal(stored(), undefined);
    // The catalog comes back: still a first run, not every model new.
    state.catalog = CATALOG;
    const back = await panel.newModels();
    assert.equal(back.firstRun, true);
    assert.deepEqual(ids(back.models).sort(), ['flux-3-1-image', 'glm-5.4', 'gpt-6.3-astra', 'quiet-new']);
  }
});

test('adding nothing to no list creates no file', async () => {
  const file = tmpFile();
  const seen = new SeenModels(file);
  await seen.add([]);
  assert.equal(fs.existsSync(file), false);
  await seen.add(['a']);
  assert.deepEqual([...await seen.read()], ['a']);
});

test('with the notice switched off nothing is announced, the tags stay, and the switch writes newModelNotice.enabled', async () => {
  const { panel, state } = rig({ enabled: false });
  const value = await panel.newModels();
  assert.equal(value.notice, false);
  assert.deepEqual(value.models, []);
  assert.ok(value.recent.length > 0);
  await panel.saveNewNotice({ enabled: true });
  await panel.saveNewNotice({ enabled: false });
  assert.deepEqual(state.writes, [
    { op: 'set', path: ['newModelNotice', 'enabled'], value: true },
    { op: 'set', path: ['newModelNotice', 'enabled'], value: false },
  ]);
});

test('a Host without the notice says so', async () => {
  const panel = createPanel({ site: () => ({ id: 'modelgo', models: [] }), settings: () => undefined });
  assert.deepEqual(await panel.newModels(), { available: false });
  assert.deepEqual(await panel.dismissNew({ ids: ['a'] }), {});
});

test('a first run whose usable models are all new still stores a list, empty, so the next start is not a first run again', async () => {
  // Every usable model the catalog lists is flagged new: the baseline is empty.
  const { panel, file, stored, state } = rig({ chat: ['gpt-6.3-astra', 'glm-5.4'], images: ['flux-3-1-image'] });
  const first = await panel.newModels({});
  assert.deepEqual(ids(first.models), ['gpt-6.3-astra', 'flux-3-1-image', 'glm-5.4'], 'newest first');
  assert.equal(first.firstRun, true);
  assert.deepEqual(stored(), [], 'an empty list is stored');
  // A model the catalog lists later, not flagged and released long ago, is new by the list alone: not a first run.
  state.catalog = [...CATALOG, item('older-arrival', { is_new: false, released_at: '2026-01-01' })];
  state.chat = ['gpt-6.3-astra', 'glm-5.4', 'older-arrival'];
  const next = await panel.newModels({});
  assert.equal(next.firstRun, false);
  assert.deepEqual(ids(next.models).sort(), ['flux-3-1-image', 'glm-5.4', 'gpt-6.3-astra', 'older-arrival'].sort());
  assert.ok(fs.existsSync(file));
});
