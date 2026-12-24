// Review round 2 of the self-update (PR #15): each test names the item it covers (M1, M3, S1–S5).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Activity, DEFAULT_AUTO, PENDING_STALE_MS, UpdateStore, Updater, outcomeOf, pickRegistryUpdate, profileKeyOf, profileOf,
} from '../lib/updates.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-23T10:00:00Z');
const v = (version, more = {}) => ({ version, publishedAt: '2026-12-01T00:00:00Z', prerelease: /-/.test(version), bundle: true, ...more });
const listed = (versions, more = {}) => ({ status: 'listed', installed: '0.9.0', registry: 'https://registry.example/', attempts: [], versions, ...more });
const idleAgents = { list: () => [{ status: 'idle' }] };

/** A memory store with the receipt files beside it, shared by the instances of one test (as the disk is). */
const disk = (initial = {}) => {
  let value = structuredClone(initial);
  const receipts = new Map();
  return {
    receipts,
    read: async () => structuredClone(value),
    write: async (next) => { value = structuredClone(next); },
    writeReceipt: async (id, receipt) => { receipts.set(id, structuredClone(receipt)); },
    readReceipt: async (id) => structuredClone(receipts.get(id)),
    dropReceipt: async (id) => { receipts.delete(id); },
    get value() { return value; },
  };
};

/** One running copy of the plugin over `store`; `answers` is what listVersions says, one per call (the last repeats). */
const copy = ({ store, installed = '0.9.0', answers, update, hmr = true, auto = true, clock = { now: T0 }, npm, registry } = {}) => {
  const calls = { list: 0, update: [] };
  const queue = [...(answers ?? [listed([v('0.9.1')])])];
  const pm = {
    listVersions: async () => { calls.list += 1; const next = queue.length > 1 ? queue.shift() : queue[0]; return typeof next === 'function' ? next() : next; },
    updateBundle: async (name, version, options) => { calls.update.push({ version, options }); return update ? update(version) : { step: 'install', result: { changed: true, application: 'applied' } }; },
  };
  const switches = { auto };
  const updater = new Updater({
    store, installed, now: () => clock.now, manager: () => (registry ? undefined : pm), hmr: () => hmr, agents: () => idleAgents,
    activity: new Activity(() => clock.now), auto: () => switches.auto, dsh: () => '0.3.0-rc.4', log: () => {},
    ...(registry ? { registry, npm: () => npm.value } : {}),
  });
  const stop = updater.schedule({ setTimer: () => 1, clearTimer: () => {} });
  return { updater, calls, pm, clock, switches, stop };
};

// ------------------------------------------------------------------ default

test('the default of "Update automatically" is one constant, and it is off (0.9.0: the hint and the button only)', () => {
  assert.equal(typeof DEFAULT_AUTO, 'boolean');
  assert.equal(DEFAULT_AUTO, false);
});

test('the docs give the same default, in the setting table and under Automatic updates', () => {
  const off = {
    zh: '- **自动更新：默认关，需要时自己打开。** ',
    en: '- **Automatic updates: off unless you switch them on.** ',
    ja: '- **自動更新：自分でオンにしない限りオフ。** ',
    ko: '- **자동 업데이트: 직접 켜지 않으면 꺼져 있습니다.** ',
  };
  const linesOf = (file) => fs.readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8').split('\n');
  for (const [lang, sentence] of Object.entries(off)) {
    assert.ok(linesOf(`configuration.${lang}.md`).some((line) => line.startsWith('| `autoUpdate.enabled` | `false` |')), lang);
    const said = linesOf(`updates.${lang}.md`).filter((line) => line.includes('DEFAULT_AUTO'));
    assert.equal(said.length, 1, lang);
    assert.ok(said[0].startsWith(sentence), `${lang}: ${said[0].slice(0, 60)}`);
  }
});

test('the READMEs say the default too, in the row on updating', () => {
  assert.equal(DEFAULT_AUTO, false, 'the default changed: so must the words below, and the READMEs');
  const off = { 'README.md': '自动更新默认关闭', 'docs/README.en.md': 'automatic updates are off by default', 'docs/README.ja.md': '自動更新は既定でオフです', 'docs/README.ko.md': '자동 업데이트는 기본적으로 꺼져 있습니다' };
  for (const [file, words] of Object.entries(off)) {
    const row = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').find((line) => line.startsWith('| 🔄 '));
    assert.ok(row?.includes(words), `${file}: ${row}`);
  }
});

// ------------------------------------------------------------------ M1

test('M1. a look says whether it worked, and with what', async () => {
  const store = disk();
  const { updater } = copy({ store, answers: [listed([v('0.9.1')]), { status: 'refused', problem: 'network', reason: '' }] });
  assert.deepEqual(await updater.check({ force: true }), { ok: true, latest: { version: '0.9.1', registry: 'https://registry.example/', via: 'host', publishedAt: '2026-12-01T00:00:00Z' }, fresh: true });
  const failed = await updater.check({ force: true });
  assert.equal(failed.ok, false);
  assert.equal(failed.fresh, true);
});

test('M1. the page\'s update: a look that failed now refuses it, the offer and registry from before are not handed over', async () => {
  const store = disk();
  const { updater } = copy({ store, answers: [listed([v('0.9.1')]), { status: 'refused', problem: 'network' }] });
  await updater.check();
  const look = await updater.check({ force: true });
  await assert.rejects(updater.begin('0.9.1', { auto: false, look }), { code: 'UNCHECKED' });
  assert.equal(store.value.pending, undefined);
  await assert.rejects(updater.begin('0.9.1', { auto: false }), { code: 'UNCHECKED' }, 'no look at all is not a look that worked');
});

test('M1. an error with no words still stops the automatic update', async () => {
  const store = disk();
  const { updater, calls } = copy({ store, answers: [listed([v('0.9.1')]), () => { throw new Error(''); }] });
  assert.equal(await updater.tick(), 'check-failed');
  assert.equal(calls.update.length, 0);
});

test('M1. a look that fails while the record is written stops the hand-over', async () => {
  const store = disk();
  const { updater, calls } = copy({ store, answers: [listed([v('0.9.1')]), listed([v('0.9.1')]), { status: 'refused', problem: 'network' }] });
  const write = store.write;
  let once = false;
  store.write = async (next) => {
    if (next.pending && !once) { once = true; await write(next); await updater.check({ force: true }); return; }
    return write(next);
  };
  assert.equal(await updater.tick(), 'check-failed');
  assert.equal(calls.update.length, 0);
  assert.equal(store.value.pending, undefined);
});

// ------------------------------------------------------------------ M3

const handOff = async ({ answer, installedNext = '0.9.0', receipt = true }) => {
  const store = disk();
  const clock = { now: T0 };
  let old;
  // The host stops the running copy (its disposer runs) before it answers, as with live reload.
  old = copy({ store, clock, update: () => { old.stop(); return answer; } });
  if (!receipt) old.updater.host.store = { ...store, writeReceipt: async () => { throw new Error('gone'); } };
  assert.equal(await old.updater.tick(), 'started');
  assert.equal(old.calls.update.length, 1);
  const next = copy({ store, clock, installed: installedNext, answers: [listed([], { installed: installedNext })] });
  return { store, clock, next, view: () => next.updater.view() };
};

test('M3. the copy that was stopped leaves the host\'s answer behind, and the next one says what it was', async () => {
  const cases = [
    [{ step: 'remove', result: { changed: true, application: 'failed', error: { code: 'operation-error' } } }, 'stopped'],
    [{ step: 'install', result: { changed: true, application: 'failed' }, restore: { application: 'failed' } }, 'broken'],
    [{ step: 'install', result: { changed: true, application: 'failed' }, restore: { application: 'applied' } }, 'restored'],
  ];
  for (const [answer, outcome] of cases) {
    const { view } = await handOff({ answer });
    const seen = await view();
    assert.equal(seen.lastFailure?.outcome, outcome, outcome);
    assert.equal(seen.lastFailure?.auto, true);
    assert.equal(seen.pending, undefined);
  }
});

test('M3. without the host\'s answer the next copy claims nothing: not kept, not updated, not restored; later it is unknown', async () => {
  const { view, clock } = await handOff({ answer: { step: 'remove', result: { changed: true, application: 'failed' } }, receipt: false });
  let seen = await view();
  assert.equal(seen.lastFailure, undefined, 'no "kept" from the version number alone');
  assert.equal(seen.done, undefined);
  assert.equal(seen.pending, undefined, 'not shown as under way either');
  clock.now += PENDING_STALE_MS + MIN;
  seen = await view();
  assert.deepEqual(seen.lastFailure, { version: '0.9.1', outcome: 'unknown', auto: true });
  assert.equal(seen.installed, '0.9.0', 'what can be checked: the version running now');
});

test('M3. the target installed by hand, without an answer, is not an automatic update that worked', async () => {
  const { view, clock } = await handOff({ answer: { step: 'remove', result: { changed: true, application: 'failed' } }, receipt: false, installedNext: '0.9.1' });
  assert.equal((await view()).done, undefined);
  clock.now += PENDING_STALE_MS + MIN;
  const seen = await view();
  assert.equal(seen.done?.auto === true, false);
  assert.equal(seen.lastFailure?.outcome, 'unknown');
});

test('M3. an answer that arrives after the next copy started is still read', async () => {
  const store = disk();
  const clock = { now: T0 };
  let old;
  let next;
  old = copy({ store, clock, update: async () => {
    old.stop();
    // The host loads the new version before its answer reaches the old copy.
    next = copy({ store, clock, installed: '0.9.1', answers: [listed([], { installed: '0.9.1' })] });
    assert.equal((await next.updater.view()).done, undefined);
    return { step: 'install', result: { changed: true, application: 'applied' } };
  } });
  await old.updater.tick();
  const seen = await next.updater.view();
  assert.deepEqual(seen.done, { from: '0.9.0', to: '0.9.1', auto: true });
  assert.equal(store.receipts.size, 0, 'the answer is read once and removed');
});

test('M3. the page\'s answer reaches the next copy by its id', async () => {
  const store = disk();
  const clock = { now: T0 };
  const old = copy({ store, clock });
  const look = await old.updater.check({ force: true });
  const begun = await old.updater.begin('0.9.1', { auto: false, look });
  old.stop();
  const next = copy({ store, clock, installed: '0.9.1', answers: [listed([], { installed: '0.9.1' })] });
  await next.updater.finish('0.9.1', { step: 'install', result: { changed: true, application: 'applied' } }, { id: 'someone-else' });
  assert.equal((await next.updater.view()).done, undefined, 'another update\'s answer is dropped');
  await next.updater.finish('0.9.1', { step: 'install', result: { changed: true, application: 'applied' } }, { id: begun.id });
  assert.deepEqual((await next.updater.view()).done, { from: '0.9.0', to: '0.9.1', auto: false });
});

// ------------------------------------------------------------------ S1

test('S1. "takes effect at restart" is checked against what the host says is on disk', async () => {
  const store = disk({ restart: { version: '0.9.1', at: T0 - 40 * 24 * 60 * MIN, auto: true }, seen: '0.9.0', context: { dsh: '0.3.0-rc.4', mode: 'host' } });
  const { updater } = copy({ store, answers: [listed([v('0.9.3')], { installed: '0.9.0' })] });
  await updater.check({ force: true });
  const seen = await updater.view();
  assert.equal(seen.restart, undefined, 'the disk went back to 0.9.0: nothing waits for a restart');
  assert.equal(seen.latest, '0.9.3');
});

test('S1. the page cannot begin another update while one waits for a restart, and the restart reads as automatic', async () => {
  const store = disk();
  const clock = { now: T0 };
  const first = copy({ store, clock, hmr: false, answers: [listed([v('0.9.1')]), listed([v('0.9.1')]), listed([v('0.9.2')], { installed: '0.9.1' })], update: () => ({ step: 'install', result: { changed: true, application: 'restart-required' } }) });
  assert.equal(await first.updater.tick(), 'started');
  assert.equal((await first.updater.view()).restart, '0.9.1');
  const look = await first.updater.check({ force: true });
  await assert.rejects(first.updater.begin('0.9.2', { auto: false, look }), { code: 'RESTART' });
  first.stop();
  const after = copy({ store, clock, installed: '0.9.1', answers: [listed([], { installed: '0.9.1' })] });
  assert.deepEqual((await after.updater.view()).done, { from: '0.9.0', to: '0.9.1', auto: true });
});

// ------------------------------------------------------------------ S2

test('S2. put back but needing a restart or overridden is not "working as before"; an empty restore is unknown', () => {
  const failed = { step: 'install', result: { changed: true, application: 'failed' } };
  assert.equal(outcomeOf({ ...failed, restore: { application: 'applied' } }), 'restored');
  assert.equal(outcomeOf({ ...failed, restore: { application: 'restart-required' } }), 'reinstalled');
  assert.equal(outcomeOf({ ...failed, restore: { application: 'overridden' } }), 'reinstalled');
  assert.equal(outcomeOf({ ...failed, restore: { application: 'failed' } }), 'broken');
  assert.equal(outcomeOf({ ...failed, restore: {} }), 'unknown');
});

test('S2. an update that worked clears the failure before it', async () => {
  const store = disk({ seen: '0.9.0', lastFailure: { version: '0.9.1', outcome: 'stopped', auto: true, at: T0 }, failed: { '0.9.1': { at: T0, reason: 'x' } } });
  const { updater } = copy({ store, installed: '0.9.1', answers: [listed([], { installed: '0.9.1' })] });
  const seen = await updater.view();
  assert.equal(seen.done?.to, '0.9.1');
  assert.equal(seen.lastFailure, undefined);
});

// ------------------------------------------------------------------ S3

test('S3. a late answer for an update that was given up does not clear the next one', async () => {
  const store = disk();
  const clock = { now: T0 };
  const { updater } = copy({ store, clock, answers: [listed([v('0.9.1')]), listed([v('0.9.2')])] });
  const first = await updater.begin('0.9.1', { auto: false, look: await updater.check({ force: true }) });
  clock.now += PENDING_STALE_MS + MIN;
  await updater.view();
  const second = await updater.begin('0.9.2', { auto: false, look: await updater.check({ force: true }) });
  assert.notEqual(second.id, first.id);
  await updater.finish('0.9.1', { step: 'install', result: { changed: true, application: 'failed' } }, { id: first.id });
  assert.deepEqual((await updater.view()).pending, { to: '0.9.2', auto: false });
  await assert.rejects(updater.begin('0.9.2', { auto: false, look: await updater.check({ force: true }) }), { code: 'BUSY' });
});

// ------------------------------------------------------------------ S4

test('S4. an unknown profile gets a record of its own, never the one of a profile named "default"', () => {
  assert.notEqual(profileKeyOf(undefined), profileKeyOf('default'));
  assert.equal(profileKeyOf('default'), 'default');
  assert.equal(profileKeyOf('web'), 'web');
});

test('S4. the same profile read from the User-Agent (percent-encoded) and from the path has one key', () => {
  const home = '/Users/me/.dsh';
  const file = `${home}/profiles/work ai/node_modules/@model-go/dsh-modelgo-provider/index.js`;
  const fromUa = profileOf({ userAgent: 'deepseek-harness/0.3.0 (+x) dsh-profile/work%20ai', file, home });
  const fromPath = profileOf({ userAgent: 'deepseek-harness/0.2.1 (+x)', file, home });
  assert.equal(fromUa, 'work ai');
  assert.equal(fromPath, 'work ai');
  assert.equal(profileKeyOf(fromUa), profileKeyOf(fromPath));
});

test('S4. the path: the innermost profile, and only inside this DSH home', () => {
  const home = '/Users/me/.dsh';
  const nested = '/Users/me/.dsh/profiles/web/node_modules/x/profiles/inner/node_modules/@model-go/dsh-modelgo-provider/index.js';
  assert.equal(profileOf({ file: nested, home }), undefined, 'the innermost profiles/<name> is not one of this home');
  assert.equal(profileOf({ file: '/Users/me/.dsh/profiles/web/node_modules/@model-go/dsh-modelgo-provider/index.js', home }), 'web');
  assert.equal(profileOf({ file: '/elsewhere/profiles/web/node_modules/@model-go/dsh-modelgo-provider/index.js', home }), undefined);
  assert.equal(profileOf({ file: '/Users/me/.dsh/profiles/../node_modules/x/index.js', home }), undefined);
});

// ------------------------------------------------------------------ S5

test('S5. a bundle declaration is a non-empty object', () => {
  const doc = (bundle) => ({ versions: { '0.9.1': { version: '0.9.1', dsh: { bundle }, engines: { dsh: '>=0.2.1-rc.1 <0.3.0-0' } } } });
  for (const bundle of [false, [], 'yes', {}, 1]) assert.equal(pickRegistryUpdate(doc(bundle), '0.9.0', '0.2.1-rc.5'), undefined, JSON.stringify(bundle));
  assert.deepEqual(pickRegistryUpdate(doc({ patch: './cordis.patch.yml' }), '0.9.0', '0.2.1-rc.5'), { version: '0.9.1' });
});

test('S5. DSH 0.2.1: a copy no longer from npm loses the hint before the cache is read', async () => {
  const doc = { versions: { '0.9.1': { version: '0.9.1', dsh: { bundle: { patch: 'x' } }, engines: { dsh: '>=0.3.0-0 <0.4.0-0' } } } };
  const store = disk();
  const npm = { value: true };
  const { updater } = copy({ store, registry: async () => doc, npm });
  assert.equal((await updater.check()).latest?.version, '0.9.1');
  npm.value = false;
  assert.equal((await updater.check()).latest, null);
  assert.equal((await updater.view()).latest, undefined);
});

// ------------------------------------------------------------------ store

test('the receipt files sit beside the record and are removed once read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-receipt-'));
  try {
    const store = new UpdateStore(path.join(dir, 'updates-web.json'));
    await store.writeReceipt('abc123', { id: 'abc123', outcome: 'stopped' });
    assert.deepEqual(await store.readReceipt('abc123'), { id: 'abc123', outcome: 'stopped' });
    await store.dropReceipt('abc123');
    assert.equal(await store.readReceipt('abc123'), undefined);
    assert.equal(await store.readReceipt('../x'), undefined, 'an id is never a path');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
