// Review round 1 of the self-update (PR #15): each case here failed before its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  Activity, PENDING_STALE_MS, QUIET_MS, RETRY_AFTER_MS, TICK_MS,
  UpdateStore, Updater, idleNow, outcomeOf, pickHostUpdate, pickRegistryUpdate, profileOf,
} from '../lib/updates.js';
import { compare, parse } from '../lib/semver.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-23T10:00:00Z');
const v = (version, more = {}) => ({ version, publishedAt: '2026-12-01T00:00:00Z', prerelease: /-/.test(version), bundle: true, ...more });
const listed = (versions, more = {}) => ({ status: 'listed', installed: '0.9.0', registry: 'https://registry.example/', attempts: [], versions, ...more });
const idleAgents = { list: () => [{ status: 'idle' }] };
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

const memory = (initial = {}) => {
  let value = structuredClone(initial);
  const store = { writes: 0, fail: false, read: async () => structuredClone(value), write: async (next) => { if (store.fail) throw new Error('EROFS: read-only'); value = structuredClone(next); store.writes += 1; }, get value() { return value; } };
  return store;
};

/** An updater over a memory store; `answers` is what listVersions says, one per call (the last repeats). */
const rig = ({ installed = '0.9.0', state, answers, update, hmr = true, agents = idleAgents, auto = true, dsh = '0.3.0-rc.4', registry, npm, detach, manager } = {}) => {
  const clock = { now: T0 };
  const calls = { list: 0, update: [] };
  const store = memory(state);
  const activity = new Activity(() => clock.now);
  const switches = { auto };
  const queue = [...(answers ?? [listed([v('0.9.1')])])];
  const pm = manager === null ? undefined : manager ?? {
    listVersions: async () => { calls.list += 1; const next = queue.length > 1 ? queue.shift() : queue[0]; return typeof next === 'function' ? next() : next; },
    updateBundle: async (name, version, options) => { calls.update.push({ version, options }); return update ? update(version) : { from: installed, to: version, step: 'install', result: { changed: true, application: 'applied' } }; },
  };
  const logs = [];
  const updater = new Updater({
    store, installed, now: () => clock.now, manager: () => pm, hmr: () => hmr, agents: () => agents, activity,
    auto: () => switches.auto, dsh: () => dsh, log: (line) => logs.push(line),
    ...(registry ? { registry } : {}), ...(npm !== undefined ? { npm: () => npm } : {}), ...(detach ? { detach } : {}),
  });
  return { updater, store, clock, calls, activity, switches, logs, pm };
};

// ------------------------------------------------------------------ 1. idle

test('1. the quiet time after a ModelGo call is ten minutes', () => {
  assert.equal(QUIET_MS, 10 * MIN);
  const activity = new Activity(() => T0);
  activity.begin()();
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 + 9 * MIN }), { idle: false, reason: 'recent' });
  assert.deepEqual(idleNow({ activity, agents: idleAgents, now: T0 + 10 * MIN }), { idle: true });
});

test('1. just before the hand-over the host is asked again for the version, and idle is judged after that answer', async () => {
  const order = [];
  const { updater, calls, activity } = rig({ answers: [listed([v('0.9.1')]), () => { order.push('fresh list'); activity.begin(); return listed([v('0.9.1')]); }] });
  await updater.check();
  assert.equal(await updater.tick(), 'busy:call', 'a call that began while the host answered stops it');
  assert.deepEqual(order, ['fresh list']);
  assert.equal(calls.update.length, 0);
});

// ------------------------------------------------------------ 2. re-checks

test('2. switched off while the record is written: the host is not asked and nothing is left under way', async () => {
  const { updater, store, calls, switches } = rig();
  const write = store.write;
  store.write = async (next) => { if (next.pending) switches.auto = false; return write(next); };
  assert.equal(await updater.tick(), 'off');
  assert.equal(calls.update.length, 0);
  assert.equal(store.value.pending, undefined);
});

test('2. stopped (unloaded) while the host lists versions: the old instance asks nothing and writes nothing', async () => {
  const gate = deferred();
  const { updater, store, calls } = rig({ answers: [() => gate.promise] });
  const stop = updater.schedule({ setTimer: () => 1, clearTimer: () => {} });
  const ticking = updater.tick();
  await new Promise((r) => setImmediate(r));
  const writes = store.writes;
  stop();
  gate.resolve(listed([v('0.9.1')]));
  assert.equal(await ticking, 'disposed');
  assert.equal(calls.update.length, 0);
  assert.equal(store.writes, writes, 'no write after it was stopped');
});

test('2. the candidate changed, or the update call went away, while the record was written: nothing is handed over', async () => {
  {
    const { updater, store, calls } = rig();
    const write = store.write;
    store.write = async (next) => { if (next.pending) updater.state.latest = { version: '0.9.2', via: 'host' }; return write(next); };
    assert.equal(await updater.tick(), 'stale');
    assert.equal(calls.update.length, 0);
    assert.equal(store.value.pending, undefined);
  }
  {
    const { updater, store, calls, pm } = rig();
    const write = store.write;
    store.write = async (next) => { if (next.pending) delete pm.updateBundle; return write(next); };
    assert.equal(await updater.tick(), 'unsupported');
    assert.equal(calls.update.length, 0);
    assert.equal(store.value.pending, undefined);
  }
});

// -------------------------------------------------- 3. what the record is about

test('3. a record made under another DSH version or another kind of host is looked at again', async () => {
  const state = { seen: '0.9.0', context: { dsh: '0.3.0-rc.3', mode: 'host' }, latest: { version: '0.9.1', via: 'host', registry: 'https://a.example/' }, checkedAt: T0 - HOUR, nextCheckAt: T0 + 20 * HOUR };
  const { updater, calls } = rig({ state, answers: [listed([v('0.9.1')], { registry: 'https://b.example/' })] });
  await updater.check();
  assert.equal(calls.list, 1, 'the host was asked, not the old record trusted');
  assert.equal((await updater.view()).registry, 'https://b.example/');
});

test('3. the page may hand over only an offer the host listed', async () => {
  const { updater } = rig({ manager: null, registry: async () => ({ versions: { '0.9.1': { version: '0.9.1', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.3.0-0' } } } }), npm: true });
  const look = await updater.check({ force: true });
  assert.equal(look.ok, true);
  await assert.rejects(updater.begin('0.9.1', { auto: false, look }), /STALE|not offered/);
});

// -------------------------------------------------- 4. confirmed before install

test('4. a version withdrawn since the daily look is not installed; the fresh look decides', async () => {
  const { updater, calls } = rig({ answers: [listed([v('0.9.1')]), listed([v('0.9.1', { deprecated: 'withdrawn' })])] });
  await updater.check();
  assert.equal(await updater.tick(), 'none');
  assert.equal(calls.update.length, 0);
  assert.equal((await updater.view()).latest, undefined);
});

test('4. when the fresh look fails, nothing is installed; the offer stays as a hint', async () => {
  const { updater, calls } = rig({ answers: [listed([v('0.9.1')]), { status: 'refused', problem: 'network', reason: 'offline', attempts: [] }] });
  await updater.check();
  assert.equal(await updater.tick(), 'check-failed');
  assert.equal(calls.update.length, 0);
  assert.equal((await updater.view()).latest, '0.9.1');
});

// ------------------------------------------------ 5. what a failure left behind

test('5. the host\'s answer is read by stage: nothing changed, stopped mid-way, put back, not put back, unknown', () => {
  assert.equal(outcomeOf({ step: 'check', result: { changed: false, application: 'failed', error: { code: 'invalid-spec' } } }), 'kept');
  assert.equal(outcomeOf({ step: 'remove', result: { changed: false, application: 'failed', error: { code: 'operation-error' } } }), 'kept');
  assert.equal(outcomeOf({ step: 'remove', result: { changed: true, application: 'failed', error: { code: 'operation-error' } } }), 'stopped');
  assert.equal(outcomeOf({ step: 'install', result: { changed: true, application: 'failed' }, restore: { application: 'applied' } }), 'restored');
  assert.equal(outcomeOf({ step: 'install', result: { changed: true, application: 'failed' }, restore: { application: 'failed' } }), 'broken');
  assert.equal(outcomeOf({ step: 'install', result: { changed: true, application: 'failed' } }), 'unknown');
  assert.equal(outcomeOf({ step: 'install', result: { changed: false, application: 'failed' } }), 'kept');
  assert.equal(outcomeOf(undefined), 'unknown');
  assert.equal(outcomeOf({ step: 'install', result: { changed: true, application: 'restart-required' } }), 'restart');
  assert.equal(outcomeOf({ step: 'install', result: { changed: true, application: 'applied' } }), 'applied');
});

test('5. the page is told what a failure left: kept, stopped mid-way, or unknown', async () => {
  const { updater } = rig({ update: () => ({ step: 'remove', result: { changed: true, application: 'failed', error: { code: 'operation-error', diagnostic: 'pnpm remove failed' } } }), hmr: false });
  assert.equal(await updater.tick(), 'started');
  const view = await updater.view();
  assert.deepEqual(view.lastFailure, { version: '0.9.1', outcome: 'stopped', auto: true });
});

// --------------------------------------------------------- 6. stale pending

test('6. switched off, an update the page began and never reported is cleared after half an hour, and the page can try again', async () => {
  const { updater, clock } = rig({ auto: false });
  await updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) });
  assert.deepEqual((await updater.view()).pending, { to: '0.9.1', auto: false });
  clock.now += PENDING_STALE_MS + MIN;
  const view = await updater.view();
  assert.equal(view.pending, undefined);
  assert.deepEqual(view.lastFailure, { version: '0.9.1', outcome: 'unknown', auto: false });
  await updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) });
});

// ---------------------------------------------------------- 7. restart first

test('7. installed for the next start: nothing is under way any more, and nothing more is offered', async () => {
  const { updater } = rig({ hmr: false, update: (version) => ({ step: 'install', result: { changed: true, application: 'restart-required' } }) });
  assert.equal(await updater.tick(), 'started');
  const view = await updater.view();
  assert.equal(view.restart, '0.9.1');
  assert.equal(view.pending, undefined);
  assert.equal(view.latest, undefined);
});

// -------------------------------------------------- 8. failures and writing

test('8. each failed version waits its own day: a withdrawn newer one does not bring the older failure back', async () => {
  const fail = () => ({ step: 'check', result: { changed: false, application: 'failed', error: { code: 'operation-error' } } });
  const { updater, calls } = rig({ update: fail, answers: [listed([v('0.9.1')]), listed([v('0.9.1')]), listed([v('0.9.2'), v('0.9.1')]), listed([v('0.9.2'), v('0.9.1')]), listed([v('0.9.1')])] });
  await updater.check();
  await updater.tick();
  await updater.check({ force: true });
  await updater.tick();
  await updater.check({ force: true });
  assert.equal(await updater.tick(), 'failed');
  assert.deepEqual(calls.update.map((c) => c.version), ['0.9.1', '0.9.2']);
});

test('8. when the record cannot be written, no automatic update starts', async () => {
  const { updater, store, calls } = rig();
  await updater.check();
  store.fail = true;
  assert.equal(await updater.tick(), 'unsaved');
  assert.equal(calls.update.length, 0);
});

test('8. writes to the record file never overlap', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mgo-store-'));
  try {
    const store = new UpdateStore(path.join(dir, 'updates.json'));
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.write({ n: i })));
    assert.deepEqual(await store.read(), { n: 29 });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('8. after an update that took while this instance lives on, the same version is not handed over again', async () => {
  const { updater, calls, clock } = rig({ update: () => ({ step: 'install', result: { changed: true, application: 'overridden' } }) });
  assert.equal(await updater.tick(), 'started');
  clock.now += TICK_MS;
  assert.equal(await updater.tick(), 'none');
  assert.equal(calls.update.length, 1);
});

// ---------------------------------------------------- 9. newer than both

test('9. an offer is newer than both the running version and the one on disk, and a real version', () => {
  assert.equal(pickHostUpdate(listed([v('0.9.1')], { installed: '0.9.0' }), '0.9.5'), undefined);
  assert.equal(pickHostUpdate(listed([v('0.9.6')], { installed: '0.9.0' }), '0.9.5').version, '0.9.6');
  assert.equal(pickHostUpdate(listed([v('garbage'), v('01.2.3'), v('0.9.6')], { installed: undefined }), '0.9.5').version, '0.9.6');
  assert.equal(pickHostUpdate(listed([v('garbage')], { installed: undefined }), '0.9.5'), undefined);
});

// ----------------------------------------------------- 11. DSH 0.2.1 hint

test('11. DSH 0.2.1: only versions that declare a DSH range it fits, a real bundle, and only for a copy from npm', async () => {
  const doc = { versions: {
    '1.0.0': { version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } }, peerDependencies: { '@deepseek-ai/dsh-llm': '>=0.3.0' } },
    '0.9.3': { version: '0.9.3', dsh: { bundle: null }, engines: { dsh: '>=0.2.1-0' } },
    '0.9.2': { version: '0.9.2', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.2.1-0 <0.3.0-0' } },
  } };
  assert.deepEqual(pickRegistryUpdate(doc, '0.9.0', '0.2.1-rc.5'), { version: '0.9.2' });
  const { updater } = rig({ manager: null, registry: async () => doc, npm: false, dsh: '0.2.1-rc.5' });
  await updater.check();
  assert.equal((await updater.view()).latest, undefined, 'not from npm: no "uninstall and reinstall"');
});

// --------------------------------------------------- 12. HMR field changed

test('12. leaving DSH\'s live-update transaction fails: the plugin starts, the timer still looks, and nothing is installed automatically', async () => {
  for (const detach of [() => { throw new Error('boom'); }, () => false]) {
    const { updater, calls, logs } = rig({ detach });
    let started = 0;
    assert.doesNotThrow(() => updater.schedule({ setTimer: () => { started += 1; return 1; }, clearTimer: () => {} }));
    assert.equal(started, 1);
    assert.equal(await updater.tick(), 'unsupported');
    assert.equal(calls.update.length, 0);
    assert.ok(logs.some((line) => /automatic update.*off/i.test(line)), logs.join('\n'));
    updater.disposed = true;
  }
});

// --------------------------------------------------------------- small ones

test('two looks at once ask the host once', async () => {
  const { updater, calls } = rig();
  await Promise.all([updater.check(), updater.check()]);
  assert.equal(calls.list, 1);
});

test('versions: no leading zeros, large prerelease numbers compare exactly, build metadata is ignored', () => {
  assert.equal(parse('01.2.3'), undefined);
  assert.equal(parse('1.02.3'), undefined);
  assert.equal(parse('1.2.3-01'), undefined);
  assert.ok(compare('1.0.0-9007199254740993', '1.0.0-9007199254740992') > 0);
  assert.equal(compare('1.0.0+build.5', '1.0.0'), 0);
  assert.ok(RETRY_AFTER_MS >= 24 * HOUR);
});

test('3. a record made while another version ran (reinstalled, downgraded, updated elsewhere) is looked at again', async () => {
  const state = { seen: '0.9.4', context: { dsh: '0.3.0-rc.4', mode: 'host' }, latest: null, checkedAt: T0 - HOUR, nextCheckAt: T0 + 20 * HOUR };
  const { updater, calls } = rig({ state });
  await updater.check();
  assert.equal(calls.list, 1);
  assert.equal((await updater.view()).latest, '0.9.1');
});

test('11. the profile is read from the User-Agent, or, where DSH 0.2.1 leaves it out, from where the plugin is installed', () => {
  const ua = (tail = '') => `deepseek-harness/0.2.2 (+https://example) ${tail}`.trim();
  const file = '/Users/me/.dsh/profiles/desktop/node_modules/@model-go/dsh-modelgo-provider/index.js';
  assert.equal(profileOf({ userAgent: ua('dsh-profile/web'), file }), 'web', 'the User-Agent wins');
  assert.equal(profileOf({ userAgent: ua(), file }), 'desktop', 'DSH 0.2.1: no dsh-profile in the User-Agent');
  assert.equal(profileOf({ userAgent: ua(), file: '/x/.dsh/profiles/web/node_modules/.pnpm/@model-go+dsh-modelgo-provider@0.10.9/node_modules/@model-go/dsh-modelgo-provider/index.js' }), 'web', "pnpm's own store inside the profile");
  assert.equal(profileOf({ userAgent: ua(), file: 'C:\\Users\\me\\.dsh\\profiles\\work\\node_modules\\@model-go\\dsh-modelgo-provider\\index.js' }), 'work', 'Windows paths');
  assert.equal(profileOf({ userAgent: ua(), file: '/Users/me/dev/dsh-modelgo-provider/index.js' }), undefined, 'a folder linked in from elsewhere names no profile');
  assert.equal(profileOf({ userAgent: undefined, file: undefined }), undefined);
});
