// What a person sees of an update that is slow, fails, is interrupted or never answered (PR #28), and its review.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  Activity, CHECK_EVERY_MS, CHECK_RETRY_MS, FIRST_TICK_MS, MATURE_MS, OFFER_AFTER_MS, PACKAGE, PENDING_STALE_MS,
  QUIET_MS, RETRY_AFTER_MS, TICK_MS, UpdateStore, Updater, commandFor, pickRegistryUpdate, publishedTime,
} from '../lib/updates.js';
import { createPanel, panelRoutes } from '../lib/panel.js';
import { loadClient } from './support/browser.js';

const REGISTRY = 'https://registry.example/';
const T0 = Date.parse('2026-12-23T14:00:00Z');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const ago = (ms) => new Date(T0 - ms).toISOString();
const turns = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

/** The record and the answers beside it, shared by the copies of one test; `fail` makes the record unwritable. */
const disk = (state = {}) => {
  let value = structuredClone(state);
  const receipts = new Map();
  const store = {
    fail: false, receipts, writes: [],
    read: async () => structuredClone(value),
    write: async (next) => { if (store.fail) throw new Error('ENOSPC'); value = structuredClone(next); store.writes.push(value); },
    writeReceipt: async (id, answer) => { receipts.set(id, structuredClone(answer)); },
    readReceipt: async (id) => structuredClone(receipts.get(id)),
    dropReceipt: async (id) => { receipts.delete(id); },
    get value() { return value; },
  };
  return store;
};
/** One copy of the plugin; `versions()` is what the host lists. */
const rig = ({ store = disk(), clock = { now: T0 }, installed = '0.10.0', publishedAt = ago(2 * MATURE_MS), versions, startedAt, update, auto = true, activity, open, registry } = {}) => {
  const calls = { list: [], update: [] };
  const updater = new Updater({
    store, installed, now: () => clock.now, hmr: () => true, agents: () => ({ list: () => [] }), activity: activity ?? new Activity(() => clock.now),
    auto: () => auto, dsh: () => '0.3.0-rc.4', log: () => {}, startedAt, open, command: (version, registry) => `add ${version} from ${registry}`,
    manager: () => ({
      listVersions: async (_name, options) => { calls.list.push(options); return { status: 'listed', installed, registry: registry?.() ?? REGISTRY, attempts: [], versions: versions?.() ?? [{ version: '0.10.1', bundle: true, prerelease: false, ...(publishedAt === null ? {} : { publishedAt }) }] }; },
      updateBundle: async (_name, version, options) => { calls.update.push([version, options]); return update ? update() : { step: 'install', result: { changed: true, application: 'applied' } }; },
    }),
  });
  const begin = async (options = {}) => updater.begin('0.10.1', { look: await updater.check({ force: true }), ...options });
  return { updater, store, clock, calls, begin };
};
const RESTORED = { step: 'install', result: { changed: true, application: 'failed', packageResult: { kind: 'network' } }, restore: { application: 'applied' } };
const APPLIED = { step: 'install', result: { changed: true, application: 'applied' } };

// ------------------------------------------------------------ which registry

test('DSH chooses the registry: none is named when looking, and the one its list came from is handed back', async () => {
  const { updater, calls } = rig();
  assert.equal(await updater.tick(), 'started');
  assert.ok(calls.list.every((options) => Object.keys(options).length === 0));
  assert.deepEqual(calls.update, [['0.10.1', { registry: REGISTRY }]]);
});

// --------------------------------------------------------- how old a version is

test('6. automatic: only a version known to be a day old; the page\'s own update does not wait for that', async () => {
  for (const publishedAt of [null, 'bad', '', ago(MIN), ago(MATURE_MS - MIN), ago(-HOUR)]) {
    const { updater, calls } = rig({ publishedAt });
    assert.equal(await updater.tick(), 'fresh', String(publishedAt));
    assert.equal(calls.update.length, 0);
  }
  const manual = rig({ publishedAt: ago(2 * HOUR) });
  assert.ok((await manual.begin()).id);
  assert.equal(await rig({ publishedAt: ago(MATURE_MS) }).updater.tick(), 'started');
});

test('6. automatic: a publication time corrected while the record is written stops the hand-over', async () => {
  const store = disk();
  let publishedAt = ago(2 * MATURE_MS);
  const { updater, calls } = rig({ store, versions: () => [{ version: '0.10.1', bundle: true, publishedAt }] });
  const write = store.write;
  let hit = false;
  store.write = async (next) => {
    if (next.pending && !hit) { hit = true; publishedAt = ago(HOUR); await updater.check({ force: true }); }
    return write(next);
  };
  assert.equal(await updater.tick(), 'fresh');
  assert.deepEqual(calls.update, []);
  assert.equal(store.value.pending, undefined);
});

test('7. a version out for less than an hour is not offered, and is looked at again when the hour is up, not a day later', async () => {
  const { updater, clock, store, begin, calls } = rig({ publishedAt: ago(13 * MIN), auto: false });
  await updater.check();
  let view = await updater.view();
  assert.equal(view.latest, undefined);
  assert.equal(view.soon, '0.10.1');
  assert.equal(store.value.nextCheckAt, T0 + OFFER_AFTER_MS - 13 * MIN);
  await assert.rejects(begin(), { code: 'STALE' });
  const asked = calls.list.length;
  clock.now += 47 * MIN;
  await updater.check();
  view = await updater.view();
  assert.equal(calls.list.length, asked + 1);
  assert.equal(view.latest, '0.10.1');
  assert.equal(view.soon, undefined);
  assert.equal(store.value.nextCheckAt, clock.now + CHECK_EVERY_MS);
});

test('7. a time that is not known, or that only a wrong clock explains, does not hide an offer; DSH 0.2.1\'s hint waits the hour too', async () => {
  for (const publishedAt of [null, 'bad', ago(-3 * 24 * HOUR)]) {
    const { updater } = rig({ publishedAt });
    await updater.check();
    assert.equal((await updater.view()).latest, '0.10.1', String(publishedAt));
  }
  const doc = { versions: { '0.10.1': { version: '0.10.1', dsh: { bundle: { patch: 'x' } }, engines: { dsh: '*' } } }, time: { '0.10.1': ago(MIN) } };
  assert.deepEqual(pickRegistryUpdate(doc, '0.10.0', '0.2.1'), { version: '0.10.1', publishedAt: ago(MIN) });
});

test('7. an offer missing from the next answer (an older copy of the list) is asked about again within the hour', async () => {
  let there = true;
  const { updater, store, clock } = rig({ auto: false, versions: () => (there ? [{ version: '0.10.1', bundle: true, publishedAt: ago(MIN) }] : []) });
  await updater.check();
  there = false;
  clock.now += HOUR;
  await updater.check();
  assert.equal(store.value.nextCheckAt, clock.now + CHECK_RETRY_MS);
});

test('C. only a real date in the registries\' own form is a publication time; anything else is offered, never installed by itself', async () => {
  for (const publishedAt of ['0', '1', '2026', '2026-11-30', '2026-11-31', '2026-11-31T00:00:00.000Z', '2026-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-11-30T24:00:00Z', '2026-11-30T10:00:00', 'Mon, 30 Nov 2026 00:00:00 GMT', ' 2026-11-30T00:00:00Z', 1, {}]) {
    assert.ok(Number.isNaN(publishedTime(publishedAt)), String(publishedAt));
    const { updater, calls } = rig({ publishedAt });
    assert.equal(await updater.tick(), 'fresh', String(publishedAt));
    assert.equal(calls.update.length, 0);
    assert.equal((await updater.view()).latest, '0.10.1');
  }
  for (const text of ['2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00Z', '2024-02-29T08:00:00+08:00']) assert.equal(publishedTime(text), Date.parse(text));
});

test('D. a clock set back: the kept answer is looked up again, and a time ahead of the clock counts as not known, near or far', async () => {
  const { updater, clock, calls } = rig({ publishedAt: ago(13 * MIN) });
  await updater.check();
  clock.now += 47 * MIN;
  await updater.check();
  assert.equal(calls.list.length, 2);
  for (const minutes of [75, 45]) {
    clock.now -= minutes * MIN;
    await updater.check();
  }
  assert.equal(calls.list.length, 4, 'each step back asks again');
  await updater.check();
  assert.equal(calls.list.length, 4, 'once');
  for (const ahead of [1, 59 * MIN, HOUR - 1, HOUR, HOUR + 1, 48 * HOUR]) {
    const { updater: one, calls: asked, begin } = rig({ publishedAt: ago(-ahead) });
    assert.equal(await one.tick(), 'fresh', String(ahead));
    assert.equal(asked.update.length, 0);
    const view = await one.view();
    assert.deepEqual([view.latest, view.soon], ['0.10.1', undefined], String(ahead));
    assert.ok((await begin()).id);
  }
});

test('E. the version waited for is gone and an older one is back in its place: asked again within the hour, not the next day', async () => {
  const older = { version: '0.10.1', bundle: true, publishedAt: ago(2 * MATURE_MS) };
  const waited = { version: '0.10.2', bundle: true, publishedAt: ago(10 * MIN) };
  let list = [waited, older];
  const { updater, clock, store } = rig({ auto: false, versions: () => list });
  await updater.check();
  assert.equal((await updater.view()).soon, '0.10.2');
  list = [older];
  clock.now += 50 * MIN;
  await updater.check();
  assert.equal((await updater.view()).latest, '0.10.1');
  assert.equal(store.value.nextCheckAt, clock.now + CHECK_RETRY_MS);
  list = [waited, older];
  clock.now += HOUR;
  await updater.check();
  assert.equal((await updater.view()).latest, '0.10.2');
});

// ------------------------------------------------------------ released, taken back

test('8. a request cancelled before or while the record is written leaves nothing under way', async () => {
  for (const during of [false, true]) {
    const store = disk();
    const { updater, begin, calls } = rig({ store, auto: false });
    const stop = new AbortController();
    const look = await updater.check({ force: true });
    const write = store.write;
    if (during) store.write = async (next) => { if (next.pending) stop.abort(); return write(next); };
    else stop.abort();
    const before = store.writes.length;
    await assert.rejects(updater.begin('0.10.1', { look, signal: stop.signal }), { code: 'CANCELLED' });
    if (!during) assert.equal(store.writes.length, before, 'not written at all');
    assert.equal(store.value.pending, undefined);
    store.write = write;
    assert.equal((await updater.view()).pending, undefined);
    assert.equal(calls.update.length, 0);
    assert.ok((await begin()).id, 'and the next try is not BUSY');
  }
});

/** The page's calls to one copy, over the plugin's real routes. */
const over = (updater) => {
  const routes = panelRoutes(createPanel({ updater, settings: () => ({ writable: true, mutate() {} }) }), os.tmpdir());
  return async (name, payload = {}, signal) => {
    const route = routes.find((r) => r.path === `/api/modelgo.${name}`);
    const response = await route.fetch(new Request('http://x/', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: '1', method: `modelgo.${name}`, payload }) }));
    return (await response.json()).result;
  };
};
const ID = 'a1b2c3d4e5f60718';
const answered = () => { let done; const promise = new Promise((r) => { done = r; }); return { promise, done }; };

test('B. one request releases an update; the page leaving at any point before the answer leaves nothing under way', async () => {
  for (const when of ['before', 'listing', 'writing']) {
    const stop = new AbortController();
    const store = disk();
    let listed = 0;
    const { updater, clock, calls } = rig({ store, auto: false, versions: () => { listed += 1; if (when === 'listing') stop.abort(); return [{ version: '0.10.1', bundle: true, publishedAt: ago(2 * HOUR) }]; } });
    const call = over(updater);
    const write = store.write;
    if (when === 'before') stop.abort();
    if (when === 'writing') store.write = async (next) => { if (next.pending) stop.abort(); return write(next); };
    assert.equal((await call('updateBegin', { to: '0.10.1', id: ID }, stop.signal)).error.code, 'modelgo/CANCELLED', when);
    assert.equal(store.value.pending, undefined);
    store.write = write;
    clock.now += 2 * MIN;
    const { value } = await call('updates');
    assert.deepEqual([value.pending, value.awaiting, value.lastFailure, value.failed], [undefined, undefined, undefined, undefined]);
    clock.now += 29 * MIN;
    assert.equal((await call('updates')).value.lastFailure, undefined, 'nor "unknown" half an hour later');
    assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).ok, true, 'and another try is not BUSY');
    assert.equal(calls.update.length, 0);
  }
});

test('B. the record cannot be written: not released, said so, and not left under way in memory or on disk', async () => {
  const { updater, store } = rig({ auto: false });
  const call = over(updater);
  await call('updates');
  store.fail = true;
  assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).error.code, 'modelgo/UNSAVED');
  assert.equal((await call('updates')).value.pending, undefined);
  store.fail = false;
  assert.equal(store.value.pending, undefined);
  assert.equal((await rig({ store, auto: false }).updater.view()).awaiting, undefined);
  assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).ok, true);

  const { go, float, updates, finishes } = await openPage({ answers: { updateBegin: () => ({ ok: false, error: { code: 'modelgo/UNSAVED' } }) } });
  await go();
  assert.match(float(), /could not be started: its record could not be written to disk\. Nothing was changed/);
  assert.equal(updates.length, 0);
  assert.equal(finishes().length, 0);
});

test('B. taken back by the page\'s own id: no failure, no waiting time, and that id is used up, also before its update began', async () => {
  const { updater, store, clock } = rig();
  const call = over(updater);
  assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).ok, true);
  assert.deepEqual((await call('updateCancel', { id: ID })), { ok: true, value: {} });
  const { value } = await call('updates');
  assert.deepEqual([value.pending, value.lastFailure, value.failed, value.last], [undefined, undefined, undefined, undefined]);
  assert.deepEqual(store.value.failed, {});
  assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).error.code, 'modelgo/STALE', 'one id, one update');
  assert.equal((await call('updateCancel', { id: '../x' })).error.code, 'modelgo/BAD_REQUEST');
  assert.equal((await call('updateBegin', { to: '0.10.1', id: 1234567890123456 })).error.code, 'modelgo/BAD_REQUEST');
  // The page's "never mind" overtakes the look for versions.
  const late = '00000000000000ff';
  await call('updateCancel', { id: late });
  assert.equal((await call('updateBegin', { to: '0.10.1', id: late })).error.code, 'modelgo/STALE');
  clock.now += QUIET_MS;
  assert.equal(await updater.tick(), 'started', 'the automatic update is not held back');
});

test('B/F. the go-ahead is lost on its way: given up after 90 s in all, taken back, never called a failure, and DSH is not asked', async () => {
  const { updater, store, calls } = rig({ auto: false });
  const call = over(updater);
  const { promise, done } = answered();
  let signal;
  const ui = await openPage({
    value: async () => (await call('updates')).value,
    answers: { updateBegin: async (payload, s) => { signal = s; const result = await call('updateBegin', payload); await promise; return result; }, updateCancel: (payload) => call('updateCancel', payload) },
  });
  await ui.go();
  await ui.timers.pass(89_000);
  assert.match(ui.float(), /Confirming the version/);
  assert.equal(store.value.pending.to, '0.10.1', 'released, but the page did not hear it');
  await ui.timers.pass(1000);
  await ui.page.settle();
  assert.equal(signal.aborted, true, 'the request is cancelled too');
  assert.match(ui.float(), /cannot be read right now; try again later/);
  done();
  await ui.page.settle();
  assert.deepEqual([ui.updates.length, calls.update.length], [0, 0]);
  assert.equal(store.value.pending, undefined);
  assert.deepEqual(store.value.failed, {});
  assert.equal(store.value.lastFailure, undefined);
  assert.ok(ui.button(/^Update$/) || ui.page.text().includes('cannot be read right now'));
});

test('F. a look that changes the offer while the update is written down: refused, nothing is under way', async () => {
  for (const change of [{ publishedAt: ago(5 * MIN) }, { publishedAt: ago(3 * HOUR) }, { registry: 'https://other.example/' }]) {
    let item = { version: '0.10.1', bundle: true, publishedAt: ago(2 * HOUR) };
    let registry;
    const { updater, store } = rig({ auto: false, versions: () => [item], registry: () => registry });
    const write = store.write;
    let hit = false;
    store.write = async (next) => {
      if (next.pending && !hit) { hit = true; ({ registry } = change); item = { ...item, ...(change.publishedAt ? { publishedAt: change.publishedAt } : {}) }; await updater.check({ force: true }); }
      return write(next);
    };
    assert.equal((await over(updater)('updateBegin', { to: '0.10.1', id: ID })).error.code, 'modelgo/STALE', JSON.stringify(change));
    assert.equal(store.value.pending, undefined);
  }
});

test('8. handed over by an earlier copy: the page is told an answer is awaited, instead of an offer it would be refused', async () => {
  const store = disk();
  const { begin } = rig({ store, auto: false });
  const { id } = await begin();
  const next = rig({ store, auto: false });
  await next.updater.check();
  assert.deepEqual((await next.updater.view()).awaiting, { to: '0.10.1', auto: false });
  await next.updater.finish('0.10.1', RESTORED, { id });
  const view = await next.updater.view();
  assert.equal(view.awaiting, undefined);
  assert.equal(view.lastFailure.outcome, 'restored');
});

// -------------------------------------------------------------- the host never answers

test('5. automatic: a call the host never answers is settled after half an hour, the timer goes on, and its late answer still counts', async () => {
  let answer;
  const { updater, clock, calls, store } = rig({ update: () => new Promise((r) => { answer = r; }) });
  const timers = [];
  updater.schedule({ setTimer: (run, ms) => { timers.push({ run, ms }); return {}; }, clearTimer: () => {} });
  assert.equal(timers[0].ms, FIRST_TICK_MS);
  timers[0].run();
  await turns();
  assert.equal(calls.update.length, 1);
  assert.deepEqual(timers.map((t) => t.ms), [FIRST_TICK_MS, TICK_MS], 'the next round is armed though no answer came');
  assert.equal((await updater.view()).pending.auto, true);
  clock.now += PENDING_STALE_MS + 1;
  timers[1].run();
  await turns();
  const view = await updater.view();
  assert.equal(view.pending, undefined);
  assert.equal(view.lastFailure.outcome, 'unknown');
  clock.now += 2 * RETRY_AFTER_MS;
  assert.equal(await updater.tick(), 'running', 'no second automatic update beside a call still open');
  assert.deepEqual((await updater.view()).unanswered, { to: '0.10.1' });
  answer(RESTORED);
  await turns();
  assert.deepEqual(store.value.lastFailure.outcome, 'restored');
  assert.equal(store.value.failed['0.10.1'].count, undefined, 'one failure, not two');
  assert.equal((await updater.view()).unanswered, undefined);
});

test('A. a person cannot hand the update over a second time while the automatic one has not returned, in this copy or the next', async () => {
  const { promise, done } = answered();
  const open = new Map();
  const { updater, clock, calls, store } = rig({ open, update: () => promise });
  const running = updater.tick();
  await turns();
  assert.equal(calls.update.length, 1);
  clock.now += 31 * MIN;
  const next = rig({ open, store, clock, update: () => assert.fail('handed over twice') });
  for (const copy of [updater, next.updater]) {
    const call = over(copy);
    const { value } = await call('updates');
    assert.deepEqual([value.pending, value.awaiting, value.lastFailure.outcome, value.unanswered], [undefined, undefined, 'unknown', { to: '0.10.1' }]);
    assert.equal((await call('updateBegin', { to: '0.10.1', id: ID })).error.code, 'modelgo/BUSY');
    const ui = await openPage({ value });
    assert.match(ui.page.text(), /Could not confirm how the automatic update to v0\.10\.1 went; v0\.10\.0 is running now\. The last update has not been answered yet; another can begin once DSH has answered it\./);
    assert.equal(ui.button(/^Update$/), undefined);
  }
  assert.equal(calls.update.length + next.calls.update.length, 1);
  done(APPLIED);
  await running;
  const [entry] = store.value.history;
  assert.deepEqual([entry.outcome, entry.inferred, entry.auto], ['applied', undefined, true], 'the late answer is written down by its id');
  const after = await updater.view();
  assert.deepEqual([after.unanswered, after.lastFailure, after.done], [undefined, undefined, undefined], 'and 0.10.0 still runs, so no "updated"');
});

test('A. an answer to the update before last is written down by its id and leaves the newer one alone', async () => {
  const { updater, clock, store, begin } = rig({ auto: false });
  const first = await begin();
  clock.now += 31 * MIN;
  assert.equal((await updater.view()).lastFailure.outcome, 'unknown');
  const second = await begin();
  await updater.finish('0.10.1', APPLIED, { id: first.id });
  assert.deepEqual((await updater.view()).pending, { to: '0.10.1', auto: false });
  await updater.finish('0.10.1', RESTORED, { id: second.id });
  assert.deepEqual(store.value.history.map((h) => [h.id, h.outcome]), [[second.id, 'restored'], [first.id, 'applied']]);
  assert.equal((await updater.view()).lastFailure.outcome, 'restored');
});

// ------------------------------------------------------------- DSH closed half-way

const handed = { id: '771fa369516dfc34', from: '0.10.0', to: '0.10.1', at: T0 - 10 * MIN, auto: false };
const closed = (more = {}) => ({ startedAt: T0 - 1000, store: disk({ seen: '0.10.0', handed }), ...more });

test('DSH was closed during the update: said at once, not after half an hour, and held against the automatic update', async () => {
  // The record as DSH 0.3.0-rc.4 left it on 2026-12-23 (plugin 0.10.0), read by a DSH started since.
  const { updater, store } = rig(closed());
  assert.deepEqual((await updater.view()).lastFailure, { version: '0.10.1', outcome: 'interrupted', auto: false });
  assert.equal(store.value.handed, undefined);
  assert.equal(store.value.pending, undefined);
  assert.equal(await updater.tick(), 'failed');
});

test('closed during the update, but the version is there: done, "automatic" kept for the very version it was to install', async () => {
  for (const [installed, auto, said] of [['0.10.1', true, true], ['0.10.1', false, false], ['0.10.2', true, false]]) {
    const { updater } = rig(closed({ installed, versions: () => [], store: disk({ seen: '0.10.0', handed: { ...handed, auto } }) }));
    const view = await updater.view();
    assert.deepEqual(view.done, { from: '0.10.0', to: installed, auto: said });
    assert.equal(view.lastFailure, undefined);
  }
});

test('an update of this same DSH run still waits for its answer', async () => {
  const { updater, store } = rig(closed({ startedAt: T0 - HOUR }));
  assert.equal((await updater.view()).lastFailure, undefined);
  assert.equal(store.value.pending.id, handed.id, 'the record of 0.10.1, which kept it under another name');
});

test('8. the browser\'s real answer replaces "DSH was closed", by the update\'s id, and never touches a newer update', async () => {
  const one = rig(closed());
  await one.updater.view();
  await one.updater.finish('0.10.1', RESTORED, { id: 'ffffffffffffffff' });
  assert.equal((await one.updater.view()).lastFailure.outcome, 'interrupted');
  await one.updater.finish('0.10.1', RESTORED, { id: handed.id });
  assert.deepEqual((await one.updater.view()).lastFailure, { version: '0.10.1', outcome: 'restored', auto: false, kind: 'network' });
  assert.equal(one.store.value.failed['0.10.1'].count, undefined, 'the same failure, counted once');

  // The first call the new process gets is that answer; and across one more restart.
  const first = rig(closed());
  await first.updater.finish('0.10.1', RESTORED, { id: handed.id });
  assert.equal((await first.updater.view()).lastFailure.outcome, 'restored');
  const store = closed().store;
  await rig(closed({ store })).updater.view();
  const later = rig({ store, startedAt: T0 });
  await later.updater.finish('0.10.1', RESTORED, { id: handed.id });
  assert.equal((await later.updater.view()).lastFailure.outcome, 'restored');

  const other = rig(closed({ auto: false }));
  await other.updater.view();
  await other.begin();
  await other.updater.finish('0.10.1', RESTORED, { id: handed.id });
  assert.deepEqual((await other.updater.view()).pending, { to: '0.10.1', auto: false });
});

test('8. an answer that contradicts what runs now is not believed', async () => {
  const runs = rig(closed({ installed: '0.10.1', versions: () => [] }));
  await runs.updater.finish('0.10.1', RESTORED, { id: handed.id });
  assert.equal((await runs.updater.view()).done.to, '0.10.1');
  // "Takes effect at restart", and DSH has restarted since without it.
  const not = rig(closed());
  await not.updater.finish('0.10.1', { result: { application: 'restart-required' } }, { id: handed.id });
  const view = await not.updater.view();
  assert.equal(view.restart, undefined);
  assert.equal(view.lastFailure.outcome, 'interrupted');
});

test('8. the answer\'s file goes only once the record holding it is on disk', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mgo-receipt-'));
  try {
    const store = new UpdateStore(path.join(dir, 'updates.json'));
    const files = async () => (await fs.readdir(dir)).filter((f) => f.endsWith('.receipt.json'));
    await store.write({ seen: '0.10.0', pending: { ...handed, auto: true } });
    await store.writeReceipt(handed.id, { id: handed.id, outcome: 'restored', kind: 'network' });
    const write = store.write;
    store.write = async () => { throw new Error('disk full'); };
    const one = rig(closed({ store }));
    assert.equal((await one.updater.view()).lastFailure.outcome, 'restored');
    assert.equal((await files()).length, 1, 'kept: the record did not take it');
    store.write = write;
    assert.equal((await rig(closed({ store })).updater.view()).lastFailure.outcome, 'restored', 'and read again by the next start');
    assert.deepEqual(await files(), []);
    // DSH ended between the two: the leftover file goes at the next start and changes nothing.
    await store.writeReceipt(handed.id, { id: handed.id, outcome: 'broken' });
    assert.equal((await rig(closed({ store })).updater.view()).lastFailure.outcome, 'restored');
    assert.deepEqual(await files(), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('8. a failure drops the news of an earlier success', async () => {
  const { updater } = rig(closed({ store: disk({ seen: '0.10.0', handed, done: { from: '0.9.0', to: '0.10.0', at: T0 - HOUR, auto: false } }) }));
  const view = await updater.view();
  assert.equal(view.done, undefined);
  assert.equal(view.lastFailure.outcome, 'interrupted');
});

test('G. a late success of another version than the one running is kept in the history only', async () => {
  for (const [installed, before] of [['0.10.2', { from: '0.10.0', to: '0.10.2', auto: false }], ['0.10.0', undefined]]) {
    const { updater, store } = rig(closed({ installed, auto: false, versions: () => [] }));
    assert.deepEqual((await updater.view()).done, before);
    await updater.finish('0.10.1', APPLIED, { id: handed.id });
    const view = await updater.view();
    assert.deepEqual(view.done, before, `running ${installed}`);
    assert.equal(view.lastFailure, undefined, 'nor "did not finish", which DSH says is wrong');
    if (!before) assert.equal(store.value.done, undefined);
    assert.deepEqual([store.value.history[0].outcome, store.value.history[0].inferred], ['applied', undefined]);
    assert.doesNotMatch((await openPage({ value: view })).page.text(), /Updated to v0\.10\.1/);
  }
  // Not even when it was not guessed before: the first thing the new copy hears.
  const next = rig({ store: disk({ seen: '0.10.0', pending: handed }), installed: '0.10.0', auto: false, versions: () => [] });
  await next.updater.finish('0.10.1', APPLIED, { id: handed.id });
  assert.equal((await next.updater.view()).done, undefined);
  // "Updated to X" also ends when X is replaced by an older version.
  const back = rig({ store: disk({ seen: '0.10.1', done: { from: '0.10.0', to: '0.10.1', at: T0, auto: false } }), installed: '0.10.0' });
  assert.equal((await back.updater.view()).done, undefined);
});

// ------------------------------------------------------------------- waiting longer

test('J. a newer version that runs ends the waiting times of every older one', async () => {
  const store = disk({ seen: '0.10.0', failed: { '0.10.1': { at: T0, reason: 'x', count: 4 }, '0.10.3': { at: T0, reason: 'x' } } });
  await rig({ store, installed: '0.10.2', versions: () => [] }).updater.view();
  assert.deepEqual(Object.keys(store.value.failed), ['0.10.3']);
  const back = rig({ store, installed: '0.10.0' });
  await back.updater.check();
  assert.equal((await back.updater.view()).failed, undefined);
});


test('10. each failure of a version doubles the wait up to eight days, however long the pauses, until a version that new runs', async () => {
  const { updater, clock, store } = rig({ update: () => ({ result: { changed: false, application: 'failed' } }) });
  for (const [day, count] of [[0, undefined], [1.1, 2], [3.2, 3], [13, 4], [60, 5]]) {
    clock.now = T0 + day * 24 * HOUR;
    assert.equal(await updater.tick(), 'started', `day ${day}`);
    assert.equal(store.value.failed['0.10.1'].count, count);
    clock.now += Math.min(8, 2 ** ((count ?? 1) - 1)) * RETRY_AFTER_MS - 1;
    assert.equal(updater.blocked(), 'failed', `day ${day}: still waiting`);
  }
  const newer = rig({ store, clock, installed: '0.10.1', versions: () => [{ version: '0.10.2', bundle: true, publishedAt: ago(2 * MATURE_MS) }], update: () => ({ result: { changed: false, application: 'failed' } }) });
  clock.now += QUIET_MS;
  await newer.updater.tick();
  assert.deepEqual(Object.keys(store.value.failed), ['0.10.2'], 'a version that is behind is forgotten');
});

// ------------------------------------------------------------------ the command

test('9. the command is given only where a new terminal would reach this very profile, quoted, and without a login', () => {
  const base = { version: '0.10.1', profile: 'web', dshHome: '/Users/x/.dsh', userHome: '/Users/x', platform: 'linux' };
  assert.equal(commandFor(base), `dsh plugin --profile web add ${PACKAGE}@0.10.1 --save-exact`);
  assert.equal(commandFor({ ...base, registry: REGISTRY }), `dsh plugin --profile web add ${PACKAGE}@0.10.1 --save-exact --registry=${REGISTRY}`);
  assert.equal(commandFor({ ...base, registry: 'https://r.example/a;b\'c/' }), `dsh plugin --profile web add ${PACKAGE}@0.10.1 --save-exact '--registry=https://r.example/a;b'\\''c/'`);
  const desktop = { ...base, profile: 'desktop', platform: 'darwin', inApp: '/Applications/DeepSeek Harness.app/bin/dsh' };
  assert.match(commandFor(desktop), /^'\/Applications\/DeepSeek Harness\.app\/bin\/dsh' plugin --profile desktop /);
  for (const [why, more] of Object.entries({
    'another DSH home': { dshHome: '/tmp/dsh' }, 'HOME moved': { dshHome: '/tmp/home/.dsh' }, 'no home': { userHome: undefined }, windows: { platform: 'win32' },
    'no profile': { profile: undefined }, 'an odd profile': { profile: '-x y' }, 'a login': { registry: 'https://me:secret@r.example/' }, 'a token': { registry: 'https://r.example/?token=1&x=2' },
    'not a web address': { registry: 'file:///x' }, 'the app is not found': { profile: 'desktop', platform: 'darwin' },
  })) assert.equal(commandFor({ ...base, ...more }), undefined, why);
});

// ---------------------------------------------------------------- the page

const PAGE = `plugins.bundle.config#${PACKAGE}`;
const offer = (more = {}) => ({ installed: '0.10.0', mode: 'host', auto: false, hmr: true, latest: '0.10.1', via: 'host', writable: true, ...more });
/** Just enough of a page body to see what the plugin puts there. */
const fakeBody = () => {
  const make = () => {
    const node = {
      style: {}, attrs: {}, children: [], own: '', parent: undefined,
      set textContent(text) { node.own = text; node.children = []; },
      setAttribute(name, v) { node.attrs[name] = v; },
      append(...more) { for (const child of more) { child.parent = node; node.children.push(child); } },
      appendChild(child) { node.append(child); },
      replaceChildren(...more) { node.children = []; node.append(...more); },
      remove() { node.parent.children = node.parent.children.filter((c) => c !== node); },
      text: () => [node.own, ...node.children.map((c) => c.text())].join(' ').replace(/\s+/g, ' ').trim(),
    };
    return node;
  };
  return { make, body: make() };
};
/** Timers a test moves on by hand. */
const handTimers = () => {
  let now = 0; let n = 0;
  const due = new Map();
  return {
    due,
    setTimeout: (run, ms = 0) => { n += 1; due.set(n, { run, at: now + ms, ms }); return n; },
    clearTimeout: (id) => { due.delete(id); },
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...due].filter(([, t]) => t.at <= end).sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next) break;
        now = next[1].at;
        due.delete(next[0]);
        next[1].run();
      }
      now = end;
      await turns(3);
    },
  };
};
const openPage = async ({ value = offer(), update, begin = { to: '0.10.1', registry: REGISTRY, command: 'dsh plugin add x' }, answers = {}, lang = 'en', localStorage } = {}) => {
  const updates = [];
  const dom = fakeBody();
  const timers = handTimers();
  const client = loadClient({
    lang, dom, timers, ...(localStorage ? { localStorage } : {}),
    // Counted here: the page catches what this throws, so a test cannot fail from inside it.
    pluginManager: { updateBundle: async (...args) => { updates.push(args); return update ? update(...args) : { ok: false }; } },
    answer: async (name, payload, signal) => {
      if (name in answers) return answers[name](payload, signal);
      return { ok: true, value: name === 'updates' || name === 'updateCheck' ? (typeof value === 'function' ? await value() : value) : name === 'updateBegin' ? { id: payload.id, ...begin } : name === 'models' ? { models: [], showNew: true, untouched: true, pinned: 0, writable: true } : name === 'image' ? { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 } : {} };
    },
  });
  const page = client.mount(PAGE, { view: 'page' });
  await page.settle();
  const button = (label) => page.find((n, text) => n.type === 'button' && label.test(text))[0];
  const click = async (label) => { button(label).props.onClick(); await page.settle(); };
  const go = async () => { await click(/^Update$/); await click(/^Update now$/); };
  const box = () => dom.body.children[0];
  const press = (label) => box().children.find((c) => c.attrs['aria-label'] === label).onclick();
  const finishes = () => client.calls.filter((c) => c.method === 'modelgo.updateFinish').map((c) => c.payload);
  const begun = () => client.calls.filter((c) => c.method === 'modelgo.updateBegin').at(-1).payload;
  return { ...client, dom, page, click, button, go, timers, box, press, updates, finishes, begun, float: () => dom.body.text() };
};


test('progress is shown outside the plugin\'s page, from the click to the result; the command only after DSH put the old version back', async () => {
  const { promise, done } = answered();
  let requestId;
  const { float, go, click, emit, page, box, press, calls } = await openPage({ update: (_n, _v, options) => { requestId = options.requestId; return promise; } });
  await click(/^Update$/);
  assert.equal(float(), '', 'nothing before the confirmation');
  await click(/^Cancel$/);
  await go();
  assert.deepEqual(calls.filter((c) => /update(Begin|Cancel|Finish)/.test(c.method)).map((c) => c.method), ['modelgo.updateBegin']);
  assert.match(float(), /Updating to v0\.10\.1….*Do not quit DSH/);
  emit('plugin-manager/update-state', { requestId, step: 'removing' });
  assert.match(float(), /Stopping the current version, then installing the new one/, 'the later steps may never reach a stopped plugin');
  press('Hide');
  assert.equal(float(), '');
  done({ ok: true, value: RESTORED });
  await page.settle();
  assert.match(float(), /DSH put v0\.10\.0 back.*Reason: the network failed.*dsh plugin add x/, 'put away, it comes back with the result');
  assert.equal(box().attrs.role, 'alert');
  press('Close');
  assert.equal(float(), '');
  assert.equal(calls.find((c) => c.method === 'modelgo.updateFinish').payload.kind, 'network');
});

test('4. an unknown result never suggests quitting DSH, and gives no command; nor does a failure DSH could not undo', async () => {
  const unknown = [async () => ({ ok: false }), async () => { throw new Error('socket closed'); }, async () => ({ ok: true, value: { step: 'install', result: { changed: true, application: 'failed' } } }), async () => ({ ok: true, value: {} })];
  for (const update of unknown) {
    const { go, float } = await openPage({ update });
    await go();
    assert.match(float(), /Do not quit DSH; later, open ModelGo under Plugins/);
    assert.doesNotMatch(float(), /quit DSH, run|dsh plugin/);
  }
  for (const value of [{ ...RESTORED, restore: { application: 'failed' } }, { ...RESTORED, restore: { application: 'restart-required' } }, { step: 'remove', result: { changed: true, application: 'failed' } }, { step: 'check', result: { changed: false, application: 'failed' } }]) {
    const { go, float } = await openPage({ update: async () => ({ ok: true, value }) });
    await go();
    assert.match(float(), /The update to|Could not update/);
    assert.doesNotMatch(float(), /dsh plugin/);
  }
});

test('5. DSH never answers: after ten minutes the panel stops counting and says the result is not known; a late answer replaces that', async () => {
  const { promise, done } = answered();
  let requestId;
  const { go, float, timers, page, emit, press, button, finishes, begun } = await openPage({ update: (_n, _v, options) => { requestId = options.requestId; return promise; } });
  await go();
  await timers.pass(9 * MIN);
  assert.match(float(), /Updating to/);
  await timers.pass(MIN);
  await page.settle();
  assert.match(float(), /The result of the update to v0\.10\.1 is not known yet.*Do not quit DSH/);
  assert.doesNotMatch(float(), /so far|failed|dsh plugin/);
  assert.match(page.text(), /is not known yet/);
  assert.equal(button(/^Update$/), undefined);
  // The page's own look at the balance, once a minute, goes on.
  assert.deepEqual([...timers.due.values()].map((t) => t.ms).filter((ms) => ms !== MIN), [], 'nothing keeps counting');
  emit('plugin-manager/update-state', { requestId, step: 'installing' });
  assert.doesNotMatch(float(), /Installing/, 'and nothing listens');
  press('Close');
  assert.equal(float(), '');
  done({ ok: true, value: APPLIED });
  await page.settle();
  assert.match(float(), /Updated to v0\.10\.1\. The new version is running\./);
  assert.equal(finishes()[0].id, begun().id);
  await timers.pass(15_000);
  assert.equal(float(), '');
});

test('5. confirming the version has a limit too: given up before anything reached DSH, even if the answer comes later', async () => {
  const { promise, done } = answered();
  let signal;
  const { go, float, timers, page, calls, updates, begun, finishes } = await openPage({ answers: { updateBegin: (_payload, s) => { signal = s; return promise; } } });
  await go();
  assert.match(float(), /Confirming the version/);
  await timers.pass(89_999);
  assert.equal(signal.aborted, false);
  await timers.pass(1);
  await page.settle();
  assert.equal(signal.aborted, true);
  assert.match(float(), /cannot be read right now; try again later/);
  assert.equal(calls.find((c) => c.method === 'modelgo.updateCancel').payload.id, begun().id, 'and the plugin is told it is not under way');
  done({ ok: true, value: { id: begun().id, to: '0.10.1' } });
  await page.settle();
  assert.match(float(), /cannot be read right now/);
  assert.equal(updates.length, 0, 'DSH was never asked');
  assert.equal(finishes().length, 0, 'and no failure is reported');
});

test('I. the page\'s own "not known yet" gives way once the plugin ended the same update, and only then', async () => {
  const { updater, clock } = rig({ auto: false });
  const call = over(updater);
  const { promise, done } = answered();
  const ui = await openPage({ update: () => promise, value: async () => (await call('updates')).value, answers: { updateBegin: (p) => call('updateBegin', p), updateFinish: (p) => call('updateFinish', p) } });
  await ui.go();
  await ui.timers.pass(10 * MIN);
  await ui.page.settle();
  assert.match(ui.page.text(), /is not known yet/);
  assert.equal(ui.button(/^Update$/), undefined);
  clock.now += 31 * MIN;
  await ui.timers.pass(5000);
  await ui.page.settle();
  assert.match(ui.page.text(), /Could not confirm how the update to v0\.10\.1 went; v0\.10\.0 is running now\./);
  assert.match(ui.float(), /Could not confirm how the update to v0\.10\.1 ended/);
  assert.ok(ui.button(/^Update$/));
  done({ ok: true, value: RESTORED });
  await ui.page.settle();
  assert.match(ui.page.text(), /DSH put v0\.10\.0 back/, 'the answer that comes after all is shown');
  assert.equal((await updater.view()).lastFailure.outcome, 'restored');
  // Another update's end says nothing about this one.
  const other = await openPage({ value: offer({ last: { id: 'ffffffffffffffff', outcome: 'unknown' } }), update: () => new Promise(() => {}) });
  await other.go();
  await other.timers.pass(10 * MIN);
  await other.page.settle();
  assert.match(other.page.text(), /is not known yet/);
});

test('H. an answer the plugin could not write down stays in the browser and is sent again', async () => {
  const kept = new Map();
  const localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  const store = closed().store;
  const one = rig(closed({ store, auto: false }));
  await one.updater.view();
  localStorage.setItem('modelgo-update-answer', JSON.stringify({ id: handed.id, to: '0.10.1', application: 'failed', restore: 'applied', kind: 'network', changed: true }));
  const page = (updater) => { const call = over(updater); return openPage({ localStorage, value: async () => (await call('updates')).value, answers: { updateFinish: (p) => call('updateFinish', p) } }); };
  store.fail = true;
  await page(one.updater);
  assert.equal(kept.size, 1, 'not written: kept');
  assert.equal(store.value.lastFailure.outcome, 'interrupted');
  // DSH ends here; the next copy reads the guess and gets the real answer.
  store.fail = false;
  const two = rig({ store, auto: false, startedAt: T0 });
  await page(two.updater);
  assert.equal(kept.size, 0);
  assert.equal(store.value.lastFailure.outcome, 'restored');
  assert.equal(store.value.failed['0.10.1'].count, undefined);
  // The same copy, once the disk is back: taken before, now written.
  const again = closed().store;
  const three = rig(closed({ store: again }));
  await three.updater.view();
  again.fail = true;
  assert.equal(await three.updater.finish('0.10.1', RESTORED, { id: handed.id }), false);
  again.fail = false;
  assert.equal(await three.updater.finish('0.10.1', RESTORED, { id: handed.id }), true);
  assert.equal(again.value.lastFailure.outcome, 'restored');
});

test('8. after a reload the page says a result is awaited, and offers no "Update" that would be refused', async () => {
  let value = offer({ awaiting: { to: '0.10.1', auto: false } });
  const { page, button, timers } = await openPage({ value: () => value });
  assert.match(page.text(), /The result of the update to v0\.10\.1 is not known yet/);
  assert.equal(button(/^Update$/), undefined);
  value = offer({ lastFailure: { version: '0.10.1', outcome: 'restored', auto: false } });
  await timers.pass(5000);
  await page.settle();
  assert.match(page.text(), /The last update to v0\.10\.1 did not go through/, 'read again by itself');
  assert.ok(button(/^Update$/));
  assert.match((await openPage({ value: offer({ installed: '0.10.1', latest: undefined, awaiting: { to: '0.10.1', auto: false } }) })).page.text(), /v0\.10\.1 is running; DSH has not confirmed the update yet\./);
  const same = await openPage({ value: offer({ pending: { to: '0.10.1', auto: false } }) });
  assert.match(same.page.text(), /Updating to v0\.10\.1… Do not quit DSH/);
  assert.equal(same.button(/^Update$/), undefined);
});

test('8. what just failed comes before an offer, also of another version', async () => {
  const lastFailure = { version: '0.10.1', outcome: 'interrupted', auto: false };
  const said = 'The last update to v0\\.10\\.1 did not finish: DSH was closed half-way\\. v0\\.10\\.0 is running now\\.';
  for (const latest of ['0.10.1', '0.10.2']) {
    const { page, button } = await openPage({ value: offer({ lastFailure, latest }) });
    assert.match(page.text(), new RegExp(`${said} ModelGo plugin v${latest.replaceAll('.', '\\.')} is available`));
    assert.ok(button(/^Update$/));
  }
  assert.match((await openPage({ value: offer({ lastFailure, latest: undefined, done: { to: '0.10.0' } }) })).page.text(), new RegExp(said));
  assert.match((await openPage({ lang: 'zh', value: offer({ lastFailure }) })).page.text(), /更新途中 DSH 被关闭了。现在运行的是 v0\.10\.0。ModelGo 插件有新版本 v0\.10\.1/);
});

test('7. a version just published: no line and no button, and the check tab does not call this one the latest', async () => {
  const { page, button, click } = await openPage({ value: offer({ latest: undefined, soon: '0.10.1', checkedAt: T0 }) });
  assert.equal(button(/^Update$/), undefined);
  assert.doesNotMatch(page.text(), /is available/);
  await click(/^Self-check and updates/);
  assert.match(page.text(), /v0\.10\.1 was just published and can be installed an hour after that/);
  assert.doesNotMatch(page.text(), /Up to date/);
});

test('10. the reasons DSH gives are said; a missing package is not blamed on this version', async () => {
  const say = async (kind) => { const p = await openPage({ update: async () => ({ ok: true, value: { ...RESTORED, result: { ...RESTORED.result, packageResult: { kind } } } }) }); await p.go(); return p.float(); };
  assert.match(await say('disk-full'), /the disk is full/);
  assert.match(await say('permission'), /no permission/);
  assert.match(await say('integrity'), /did not pass its check/);
  assert.match(await say('not-found'), /one of the packages to download \(ModelGo or something it depends on\)/);
  assert.doesNotMatch(await say('unknown'), /Reason/);
  assert.doesNotMatch(await say('constructor'), /Reason/);
});
