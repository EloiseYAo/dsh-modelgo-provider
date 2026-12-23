import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  Activity, CHECK_EVERY_MS, CHECK_RETRY_MS, FIRST_TICK_MS, PACKAGE, PENDING_STALE_MS, QUIET_MS, RETRY_AFTER_MS, TICK_MS,
  UpdateStore, Updater, idleNow, pickHostUpdate, pickRegistryUpdate,
} from '../lib/updates.js';
import { compare, satisfies } from '../lib/semver.js';

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse('2026-12-23T10:00:00Z');
const v = (version, more = {}) => ({ version, publishedAt: '2026-12-20T00:00:00Z', distTags: [], prerelease: /-/.test(version), bundle: true, ...more });
const listed = (versions, more = {}) => ({ status: 'listed', installed: '0.9.0', registry: 'https://registry.example/', attempts: [], versions, omitted: 0, ...more });

/** A memory store, and a host whose parts each test sets. */
const memory = (initial = {}) => {
  let value = structuredClone(initial);
  return { writes: 0, read: async () => structuredClone(value), write: async (next) => { value = structuredClone(next); memoryWrites += 1; }, get value() { return value; } };
};
let memoryWrites = 0;
const idleAgents = { list: () => [{ status: 'idle' }, { status: 'idle' }] };
const rig = ({ installed = '0.9.0', state, list, update, hmr = true, agents = idleAgents, auto = true, manager, registry, npm = true } = {}) => {
  const clock = { now: T0 };
  const calls = { list: 0, update: [] };
  const store = memory(state);
  const activity = new Activity(() => clock.now);
  const pm = manager === null ? undefined : manager ?? {
    listVersions: async (name, options) => { calls.list += 1; assert.equal(name, PACKAGE); assert.deepEqual(options, {}); return typeof list === 'function' ? list() : list ?? listed([v('0.9.1')]); },
    updateBundle: async (name, version, options) => { calls.update.push({ name, version, options }); return update ? update(version) : { from: installed, to: version, step: 'install', result: { changed: true, application: 'applied' } }; },
  };
  const updater = new Updater({
    store, installed, now: () => clock.now, manager: () => pm, hmr: () => hmr, agents: () => agents, activity,
    auto: () => auto, dsh: () => '0.2.1-rc.4', ...(registry ? { registry } : {}), npm: () => npm, log: () => {},
  });
  return { updater, store, clock, calls, activity };
};

test('the version offered is the host\'s own pick: newest that declares a bundle, fits this DSH, not deprecated, not a prerelease', () => {
  assert.deepEqual(pickHostUpdate(listed([v('0.9.4', { bundle: false }), v('0.9.3', { incompatible: { runtimeVersion: '0.2.1' } }), v('0.9.2', { deprecated: 'broken' }), v('0.9.5-rc.1'), v('0.9.1')])),
    { version: '0.9.1', registry: 'https://registry.example/' });
  assert.equal(pickHostUpdate(listed([v('1.0.0-beta.1')])), undefined, 'a prerelease is never offered');
  assert.equal(pickHostUpdate(listed([])), undefined);
  assert.equal(pickHostUpdate({ status: 'refused', problem: 'network', reason: 'offline', attempts: [] }), undefined);
  // Out of order in the answer, the newest still wins; one not newer than the installed is not an update.
  assert.equal(pickHostUpdate(listed([v('0.9.1'), v('0.9.3'), v('0.9.2')])).version, '0.9.3');
  assert.equal(pickHostUpdate(listed([v('0.8.9')])), undefined);
});

test('without a host list, the registry document is read by the same rules, against the running DSH', () => {
  const doc = { versions: {
    '0.8.0': { version: '0.8.0', dsh: { bundle: { patch: './cordis.patch.yml' } } },
    '0.9.1': { version: '0.9.1', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.2.1-rc.1 <0.2.2-0 || >=0.3.0-0 <0.4.0-0' } },
    '0.9.2': { version: '0.9.2', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.3.0-0 <0.4.0-0' } },
    '0.9.3': { version: '0.9.3', dsh: { bundle: { patch: './cordis.patch.yml' } }, deprecated: 'do not use' },
    '0.9.4': { version: '0.9.4' },
    '1.0.0-rc.1': { version: '1.0.0-rc.1', dsh: { bundle: { patch: './cordis.patch.yml' } } },
  } };
  assert.deepEqual(pickRegistryUpdate(doc, '0.9.0', '0.2.1-rc.4'), { version: '0.9.1' });
  assert.deepEqual(pickRegistryUpdate(doc, '0.9.0', '0.3.0-rc.4'), { version: '0.9.2' });
  assert.equal(pickRegistryUpdate(doc, '0.9.2', '0.3.0-rc.4'), undefined);
  // A DSH that does not say its version fits no declared range.
  assert.equal(pickRegistryUpdate(doc, '0.9.0', undefined), undefined);
});

test('the version ranges read like node-semver, prereleases included only on their own tuple', () => {
  const range = '>=0.2.1-rc.1 <0.2.2-0 || >=0.2.2-0 <0.2.3-0 || >=0.2.3-0 <0.3.0-0 || >=0.3.0-0 <0.4.0-0';
  for (const yes of ['0.2.1-rc.1', '0.2.1', '0.2.2-rc.5', '0.3.0-rc.4', '0.3.0', '0.3.9']) assert.equal(satisfies(yes, range), true, yes);
  for (const no of ['0.2.0', '0.4.0', '0.4.0-rc.1', '0.2.1-alpha.5']) assert.equal(satisfies(no, range), false, no);
  assert.equal(satisfies('1.2.3-rc.1', '>=1.0.0 <2.0.0'), false, 'no comparator on 1.2.3 carries a prerelease');
  assert.equal(satisfies('1.2.3', '^1.0.0'), undefined, 'a form not read is said so, not guessed');
  assert.equal(satisfies('1.2.3', '*'), true);
  assert.ok(compare('0.10.0', '0.9.9') > 0);
  assert.ok(compare('1.0.0-rc.10', '1.0.0-rc.9') > 0);
  assert.ok(compare('1.0.0-rc.1', '1.0.0') < 0);
});

test('idle means no ModelGo call for two minutes and every session idle; a host that cannot say is not idle', () => {
  const activity = new Activity(() => T0);
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 }), { idle: true });
  const end = activity.begin();
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 }), { idle: false, reason: 'call' });
  end();
  end();
  assert.equal(activity.running, 0, 'ending twice counts once');
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 + QUIET_MS - 1 }), { idle: false, reason: 'recent' });
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 + QUIET_MS }), { idle: true });
  const later = T0 + QUIET_MS;
  assert.deepEqual(idleNow({ activity, agents: { list: () => [{ status: 'idle' }, { status: 'running' }] }, now: later }), { idle: false, reason: 'session' });
  assert.deepEqual(idleNow({ activity, agents: { list: () => [{}] }, now: later }), { idle: false, reason: 'session' }, 'no status reads as running');
  assert.deepEqual(idleNow({ activity, agents: undefined, now: later }), { idle: false, reason: 'unknown' });
  assert.deepEqual(idleNow({ activity, agents: { list: () => { throw new Error('gone'); } }, now: later }), { idle: false, reason: 'unknown' });
  assert.deepEqual(idleNow({ activity, agents: { list: () => [] }, now: later }), { idle: true }, 'no session at all is idle');
});

test('the host is asked at most once a day; a look that failed is tried again within the hour', async () => {
  let fail = true;
  const { updater, clock, calls } = rig({ list: () => (fail ? { status: 'refused', problem: 'network', reason: 'offline', attempts: [] } : listed([v('0.9.1')])) });
  await updater.check();
  assert.equal(calls.list, 1);
  assert.equal((await updater.view()).checkError, 'network');
  clock.now += CHECK_RETRY_MS - 1;
  await updater.check();
  assert.equal(calls.list, 1);
  fail = false;
  clock.now += 1;
  await updater.check();
  assert.equal(calls.list, 2);
  assert.equal((await updater.view()).latest, '0.9.1');
  clock.now += CHECK_EVERY_MS - 1;
  await updater.check();
  assert.equal(calls.list, 2, 'not again within the day');
  await updater.check({ force: true });
  assert.equal(calls.list, 3, '"Check now" asks whatever the day said');
  clock.now += CHECK_EVERY_MS;
  await updater.check();
  assert.equal(calls.list, 4);
});

test('the daily limit holds across restarts: the next look is stored', async () => {
  const first = rig();
  await first.updater.check();
  const second = rig({ state: first.store.value });
  second.clock.now = T0 + HOUR;
  await second.updater.check();
  assert.equal(second.calls.list, 0);
});

test('a copy installed from a folder, a tarball or Git gets no offer, as on the Plugins page', async () => {
  const { updater } = rig({ list: () => ({ status: 'refused', problem: 'not-updatable', reason: 'link:', attempts: [] }) });
  await updater.check();
  const view = await updater.view();
  assert.equal(view.latest, undefined);
  assert.equal(view.checkError, undefined);
});

test('automatic: idle, it hands the newest version to the host once, with the registry that listed it', async () => {
  const { updater, calls, store } = rig();
  assert.equal(await updater.tick(), 'started');
  assert.deepEqual(calls.update, [{ name: PACKAGE, version: '0.9.1', options: { registry: 'https://registry.example/' } }]);
  // The host's answer is kept by the update; "updated" is said once that version runs.
  assert.deepEqual([store.value.history[0].to, store.value.history[0].outcome], ['0.9.1', 'applied']);
  assert.equal((await updater.view()).done, undefined);
});

test('automatic: nothing starts while a call runs, just after one, while a session runs, or where sessions cannot be read', async () => {
  for (const [agents, setup, reason] of [
    [idleAgents, (activity) => activity.begin(), 'busy:call'],
    [idleAgents, (activity) => activity.begin()(), 'busy:recent'],
    [{ list: () => [{ status: 'running' }] }, () => {}, 'busy:session'],
    [null, () => {}, 'busy:unknown'],
  ]) {
    const { updater, calls, activity } = rig({ agents });
    setup(activity);
    assert.equal(await updater.tick(), reason);
    assert.equal(calls.update.length, 0, reason);
  }
});

test('automatic: without live reload the host installs for the next start, which stops nothing, so it goes ahead while busy', async () => {
  const { updater, calls, activity } = rig({ hmr: false, agents: { list: () => [{ status: 'running' }] }, update: () => ({ step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr' } }) });
  activity.begin();
  assert.equal(await updater.tick(), 'started');
  assert.equal(calls.update.length, 1);
  const view = await updater.view();
  assert.equal(view.restart, '0.9.1');
  assert.equal(await updater.tick(), 'restart', 'installed once; nothing more until DSH restarts');
  assert.equal(calls.update.length, 1);
});

test('automatic: off, unsupported, or no newer version: nothing is handed over', async () => {
  assert.equal(await rig({ auto: false }).updater.tick(), 'off');
  assert.equal(await rig({ list: () => listed([]) }).updater.tick(), 'none');
  // A host that lists but cannot update (no updateBundle): the page only points to the Plugins page.
  const listOnly = rig({ manager: { listVersions: async () => listed([v('0.9.1')]) } });
  assert.equal(await listOnly.updater.tick(), 'unsupported');
});

test('a version that failed is not tried again for a day, then once more', async () => {
  const { updater, calls, clock } = rig({ update: () => ({ step: 'install', result: { changed: false, application: 'failed', error: { code: 'operation-error' } }, restore: { application: 'applied' } }) });
  assert.equal(await updater.tick(), 'started');
  assert.equal((await updater.view()).failed, '0.9.1');
  clock.now += RETRY_AFTER_MS - 1;
  assert.equal(await updater.tick(), 'failed');
  assert.equal(calls.update.length, 1);
  clock.now += 1;
  assert.equal(await updater.tick(), 'started');
  assert.equal(calls.update.length, 2);
});

test('a host call that throws counts as a failure of that version', async () => {
  const { updater } = rig({ update: () => { throw Object.assign(new Error('lock'), { code: 'lock-timeout' }); } });
  await updater.tick();
  assert.equal((await updater.view()).failed, '0.9.1');
  assert.equal(await updater.tick(), 'failed');
});

test('the version that starts next does not guess from version numbers: an update left under way, without the host\'s answer, is unknown in the end', async () => {
  const pending = { pending: { id: '00aa11bb22cc33dd', from: '0.9.0', to: '0.9.1', at: T0, auto: true }, seen: '0.9.0', latest: { version: '0.9.1', via: 'host', registry: 'https://registry.example/' }, context: { dsh: '0.2.1-rc.4', mode: 'host' }, nextCheckAt: T0 + HOUR };
  const updated = rig({ installed: '0.9.1', state: pending });
  let view = await updated.updater.view();
  assert.equal(view.done, undefined, 'not "updated automatically" without the host saying so');
  assert.equal(view.latest, undefined, 'the version running is no longer offered');
  assert.equal(view.pending, undefined, 'not shown as under way');
  updated.clock.now += PENDING_STALE_MS + 1;
  view = await updated.updater.view();
  assert.deepEqual(view.lastFailure, { version: '0.9.1', outcome: 'unknown', auto: true });

  const back = rig({ installed: '0.9.0', state: pending });
  view = await back.updater.view();
  assert.equal(view.lastFailure, undefined, 'not "kept" either');
  assert.equal(await back.updater.tick(), 'running', 'nothing else until it is settled');
  assert.equal(back.calls.update.length, 0);
});

test('an update made elsewhere (Plugins page, dsh plugin) is still said once, as not automatic', async () => {
  const { updater } = rig({ installed: '0.9.1', state: { seen: '0.9.0' } });
  assert.deepEqual((await updater.view()).done, { from: '0.9.0', to: '0.9.1', auto: false });
});

test('the page\'s own update: begun, then refused before anything changed, is recorded as failed and not retried', async () => {
  const { updater } = rig();
  const { id } = await updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) });
  assert.equal(await updater.tick(), 'running', 'no automatic update beside the page\'s');
  await assert.rejects(updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) }), { code: 'BUSY' });
  await updater.finish('0.9.1', { result: { application: 'failed', changed: false, error: { code: 'invalid-spec' } } }, { id });
  assert.equal((await updater.view()).failed, '0.9.1');
  assert.equal(await updater.tick(), 'failed');
});

test('an update begun and never reported holds nothing up for long', async () => {
  const { updater, clock, calls } = rig();
  await updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) });
  clock.now += PENDING_STALE_MS + 1;
  assert.equal(await updater.tick(), 'failed', 'it counts as failed, so not retried at once either');
  clock.now += RETRY_AFTER_MS;
  assert.equal(await updater.tick(), 'started');
  assert.equal(calls.update.length, 1);
});

test('DSH 0.2.1 (no version list): the registry answers, the page only hints, nothing is updated', async () => {
  const doc = { versions: { '0.9.1': { version: '0.9.1', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.2.1-rc.1 <0.2.2-0' } } } };
  let reads = 0;
  const { updater, calls } = rig({ manager: null, registry: async () => { reads += 1; return doc; } });
  assert.equal(updater.mode(), 'registry');
  assert.equal(await updater.tick(), 'unsupported');
  const view = await updater.view();
  assert.equal(view.latest, '0.9.1');
  assert.equal(view.via, 'registry');
  assert.equal(view.mode, 'registry');
  assert.equal(calls.update.length, 0);
  await updater.tick();
  assert.equal(reads, 1, 'once a day there too');
});

test('the timer: first look a minute after start, then every five minutes, and none after disposal', async () => {
  const timers = [];
  const { updater } = rig();
  const stop = updater.schedule({ setTimer: (run, ms) => { const t = { run, ms }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; } });
  assert.equal(timers[0].ms, FIRST_TICK_MS);
  timers[0].run();
  await new Promise((done) => setImmediate(done));
  await new Promise((done) => setImmediate(done));
  assert.equal(timers.at(-1).ms, TICK_MS);
  stop();
  assert.equal(timers.at(-1).cleared, true);
});

test('the record survives in its file, written whole', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'modelgo-updates-'));
  const store = new UpdateStore(path.join(dir, 'nested', 'updates.json'));
  assert.deepEqual(await store.read(), {});
  await store.write({ seen: '0.9.0' });
  assert.deepEqual(await store.read(), { seen: '0.9.0' });
  await fs.writeFile(store.file, 'not json');
  assert.deepEqual(await store.read(), {}, 'a damaged file starts afresh');
  await fs.rm(dir, { recursive: true, force: true });
});

test('a turn that starts while the record is being saved stops the automatic update before the host is asked', async () => {
  const { updater, store, calls, activity } = rig();
  const write = store.write;
  let end;
  store.write = async (next) => { if (next.pending && !end) end = activity.begin(); return write(next); };
  assert.equal(await updater.tick(), 'busy:call');
  assert.equal(calls.update.length, 0, 'the host was not asked');
  assert.equal(store.value.pending, undefined, 'nothing is left marked as under way');
  end();
});

test('a failure keeps the host\'s own diagnostic, cut short, and is not tried again that day', async () => {
  const { updater, store, calls, clock } = rig({ update: () => ({ step: 'check', result: { changed: false, application: 'failed', error: { code: 'operation-error', diagnostic: 'x'.repeat(500) } } }) });
  assert.equal(await updater.tick(), 'started');
  assert.equal(store.value.failed['0.9.1'].reason, 'operation-error');
  assert.equal(store.value.failed['0.9.1'].detail.length, 300);
  clock.now += 60 * 60 * 1000;
  assert.equal(await updater.tick(), 'failed');
  assert.equal(calls.update.length, 1);
});

test('the timer starts outside DSH\'s live-update transaction, so an update from it is not refused as nested', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const executing = new AsyncLocalStorage();
  const store = memory();
  const seen = [];
  const updater = new Updater({
    store, installed: '0.9.0', now: () => T0, manager: () => undefined, hmr: () => true, agents: () => idleAgents, activity: new Activity(() => T0),
    auto: () => true, dsh: () => '0.3.0-rc.4', log: () => {}, detach: (fn) => executing.exit(fn),
  });
  let stop;
  // As DSH loads a plugin during a live update: inside the transaction.
  executing.run(true, () => { stop = updater.schedule({ setTimer: (fn) => { seen.push(executing.getStore()); return 1; }, clearTimer: () => {} }); });
  stop();
  assert.deepEqual(seen, [undefined]);
});
