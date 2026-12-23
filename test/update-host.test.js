import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-updates-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const PACKAGE = '@model-go/dsh-modelgo-provider';
const { version: installed } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// No profile name here (no dsh-profile in the User-Agent, not under profiles/): a record of its own, never a profile called "default".
const record = () => path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'updates-_unknown.json');
const fresh = () => fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
const manager = (calls = []) => ({
  calls,
  listVersions: async (name) => { calls.push(['list', name]); return { status: 'listed', installed, registry: 'https://registry.example/', attempts: [], omitted: 0, versions: [{ version: '99.0.0', publishedAt: '2025-01-01T00:00:00Z', bundle: true, prerelease: false, distTags: ['latest'] }] }; },
  updateBundle: async (...args) => { calls.push(['update', ...args]); return { step: 'install', result: { application: 'restart-required' } }; },
});
const idle = { list: () => [{ status: 'idle' }] };
/** "Update automatically" switched on (it is off by default, lib/updates.js DEFAULT_AUTO), for the tests of what it does. */
const AUTO = { autoUpdate: { enabled: true } };
/** DSH's live reload, as far as the plugin looks at it: a transaction it can leave. */
const hmr = () => ({ executing: new AsyncLocalStorage() });

test('the page reads the offer from the host\'s list, and says why an automatic update waits', async (t) => {
  fresh();
  const pm = manager();
  const plugin = startPlugin({ extra: { pluginManager: pm, agents: { list: () => [{ status: 'running' }] }, hmr: hmr() } });
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60 * 1000; // loaded more than the quiet time ago
  t.after(() => { Date.now = realNow; });
  const { value } = await plugin.call('updates');
  assert.equal(value.installed, installed);
  assert.equal(value.mode, 'host');
  assert.equal(value.latest, '99.0.0');
  assert.equal(value.registry, 'https://registry.example/');
  assert.equal(value.auto, false, 'off by default: only the hint and the button');
  assert.equal(value.hmr, true);
  assert.equal(value.waiting, 'off');
  plugin.configure({ autoUpdate: { enabled: true } });
  assert.equal((await plugin.call('updates')).value.waiting, 'busy:session', 'switched on, it waits for idle');
  await plugin.call('updates');
  assert.equal(pm.calls.filter(([what]) => what === 'list').length, 1, 'the day\'s look is not repeated');
  assert.deepEqual(pm.calls[0], ['list', PACKAGE]);
  assert.equal(JSON.parse(fs.readFileSync(record(), 'utf8')).latest.version, '99.0.0');
});

test('a ModelGo call in flight, and the quiet time after it, hold the automatic update', async (t) => {
  fresh();
  const mock = await startMockGateway({});
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { ...AUTO, sites: { modelgo: { baseURL: mock.origin } } }, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
    const realNow = Date.now;
    Date.now = () => realNow() + 11 * 60 * 1000; // loaded more than the quiet time ago
    t.after(() => { Date.now = realNow; });
    assert.equal((await plugin.call('updates')).value.waiting, 'ready');
    const { inner } = await plugin.adapter.bind('modelgo');
    let release;
    inner.stream = async function* () { yield { type: 'text-delta', index: 0, text: 'po' }; await new Promise((done) => { release = done; }); yield { type: 'finish', reason: 'stop' }; };
    const models = await plugin.adapter.listModels('modelgo');
    const stream = plugin.adapter.stream({ provider: 'modelgo', model: models[0].id, signal: new AbortController().signal });
    await stream.next();
    assert.equal((await plugin.call('updates')).value.waiting, 'busy:call', 'while the answer streams');
    const rest = stream.next();
    release();
    await rest;
    await stream.next();
    assert.equal((await plugin.call('updates')).value.waiting, 'busy:recent', 'just after it');
  } finally { mock.close(); }
});

test('switched off: stored in the plugin\'s settings, and the automatic update stops', async () => {
  fresh();
  const plugin = startPlugin({ config: { autoUpdate: { enabled: false } }, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
  assert.equal((await plugin.call('updates')).value.waiting, 'off');
  await plugin.call('saveAutoUpdate', { enabled: true });
  assert.deepEqual(plugin.writes.at(-1).ops, [{ op: 'set', path: ['autoUpdate', 'enabled'], value: true }]);
});

test('the page\'s update: begun, then the host\'s answer; a bad version is refused', async () => {
  fresh();
  const plugin = startPlugin({ config: AUTO, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
  await plugin.call('updates');
  assert.equal((await plugin.call('updateBegin', { to: '../../x' })).error.code, 'modelgo/BAD_REQUEST');
  const begun = await plugin.call('updateBegin', { to: '99.0.0' });
  assert.equal(begun.ok, true);
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).error.code, 'modelgo/BUSY');
  const finished = await plugin.call('updateFinish', { id: begun.value.id, to: '99.0.0', application: 'failed', changed: false, code: 'invalid-spec' });
  assert.equal(finished.value.failed, '99.0.0');
  assert.equal(finished.value.waiting, 'failed');
});

test('a host without a plugin manager reads the public registry for the hint alone', async (t) => {
  fresh();
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url) => { seen.push(String(url)); return Response.json({ versions: { '99.0.0': { version: '99.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.3.0-0 <0.4.0-0' } } } }); });
  const profile = path.join(home, 'profiles', 'web');
  fs.mkdirSync(profile, { recursive: true });
  try {
    globalThis.mockDshProfile = 'web';
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ dependencies: { [PACKAGE]: installed } }));
    const { value } = await startPlugin({ config: AUTO }).call('updates');
    assert.equal(value.mode, 'registry');
    assert.equal(value.latest, '99.0.0');
    assert.equal(value.waiting, 'unsupported');
    assert.deepEqual(seen, ['https://registry.npmjs.org/@model-go%2fdsh-modelgo-provider']);
    // 11. A copy from a folder (or Git, or a tarball): no "uninstall and install again", and the registry is not asked.
    fresh();
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ dependencies: { [PACKAGE]: 'file:../../dev/dsh-modelgo-provider' } }));
    assert.equal((await startPlugin({ config: AUTO }).call('updates')).value.latest, undefined);
    assert.equal(seen.length, 1);
  } finally { delete globalThis.mockDshProfile; fs.rmSync(path.join(home, 'profiles'), { recursive: true, force: true }); }
});

test('1. a freshly loaded plugin waits the quiet time too: a reload forgets the calls before it, so it counts its own start as one', async () => {
  fresh();
  const plugin = startPlugin({ config: AUTO, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
  assert.equal((await plugin.call('updates')).value.waiting, 'busy:recent');
});

test('3. each profile keeps its own update record', async () => {
  fresh();
  try {
    globalThis.mockDshProfile = 'web';
    await startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: hmr() } }).call('updates');
    globalThis.mockDshProfile = 'desktop';
    await startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: hmr() } }).call('updates');
  } finally { delete globalThis.mockDshProfile; }
  const dir = path.join(home, 'plugin-data', 'dsh-modelgo-provider');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('updates')).sort(), ['updates-desktop.json', 'updates-web.json']);
});

test('10. the page\'s confirmation is checked against a fresh answer from the host', async () => {
  fresh();
  let versions = [{ version: '99.0.0', publishedAt: '2025-01-01T00:00:00Z', bundle: true, prerelease: false }];
  const pm = { ...manager(), listVersions: async () => ({ status: 'listed', installed, registry: 'https://registry.example/', attempts: [], versions }) };
  const plugin = startPlugin({ extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  await plugin.call('updates');
  versions = [{ version: '99.0.1', publishedAt: '2025-01-01T00:00:00Z', bundle: true, prerelease: false }];
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).error.code, 'modelgo/STALE');
  const ok = await plugin.call('updateBegin', { to: '99.0.1' });
  assert.deepEqual({ ...ok.value, id: undefined }, { id: undefined, to: '99.0.1', registry: 'https://registry.example/' });
  assert.match(ok.value.id, /^[a-f0-9]{16}$/, 'the update\'s id, sent back with the host\'s answer');
  assert.equal((await plugin.call('updateBegin', { to: '99.0.1+build.7' })).error.code, 'modelgo/BUSY', 'build metadata is a version too');
});

test('1. a chat call counts from its first step: reading the key and the models, before any answer streams', async () => {
  fresh();
  const plugin = startPlugin({ config: AUTO, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
  const host = plugin.adapter.host;
  const capture = host.capture.bind(host);
  for (const start of [
    (adapter) => adapter.stream({ provider: 'modelgo', model: 'm', signal: new AbortController().signal }).next(),
    (adapter) => adapter.prepareCall('modelgo', 'm', new AbortController().signal),
  ]) {
    let release;
    const gate = new Promise((done) => { release = done; });
    host.capture = (provider) => ({ ...capture(provider), requireApiKey: async () => { await gate; throw new Error('no key'); } });
    const running = start(plugin.adapter).catch(() => undefined);
    await new Promise((done) => setImmediate(done));
    assert.equal((await plugin.call('updates')).value.waiting, 'busy:call', 'counted while the key is still read');
    release();
    await running;
    assert.equal((await plugin.call('updates')).value.waiting, 'busy:recent', 'and ended when the call did');
  }
});

test('12. DSH\'s live-reload field is not what the plugin expects: it starts, says so in the log, and installs nothing by itself', async () => {
  for (const odd of [{}, { executing: { exit: () => { throw new Error('changed'); }, getStore: () => undefined } }]) {
    fresh();
    let plugin;
    assert.doesNotThrow(() => { plugin = startPlugin({ config: AUTO, extra: { pluginManager: manager(), agents: idle, hmr: odd } }); });
    const { value } = await plugin.call('updates');
    assert.equal(value.latest, '99.0.0', 'the offer is still shown');
    assert.equal(value.waiting, 'unsupported');
    assert.equal(value.autoBroken, true);
    assert.ok(plugin.warnings.some((line) => /automatic update is off/.test(String(line))), plugin.warnings.join('\n'));
  }
});

// ---------------------------------------------------------------- review round 2

/** Let the plugin's own async work (file writes included) run until `done()` or for a while. */
const until = async (done, rounds = 400) => { for (let i = 0; i < rounds && !done(); i += 1) await new Promise((r) => setImmediate(r)); };

test('M1. the page\'s update is refused when the host cannot be asked now, instead of handing over the old offer', async () => {
  fresh();
  let answer = { status: 'listed', installed, registry: 'https://registry.example/', attempts: [], versions: [{ version: '99.0.0', publishedAt: '2025-01-01T00:00:00Z', bundle: true, prerelease: false }] };
  const pm = { ...manager(), listVersions: async () => answer };
  const plugin = startPlugin({ extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  assert.equal((await plugin.call('updates')).value.latest, '99.0.0');
  answer = { status: 'refused', problem: 'network', reason: 'offline' };
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).error.code, 'modelgo/UNCHECKED');
});

test('M3. live reload: DSH stops the running copy (its disposers run) before it answers, and the next copy says what the answer was', async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  // Count the timers the plugin arms: the clock may only move on once the previous round has armed the
  // next one. A fixed number of event-loop turns was not enough on a slow runner (CI, Node 24): the round's
  // file writes were still running, the clock jumped past a timer not yet armed, and no update ever ran.
  const mockedSetTimeout = globalThis.setTimeout;
  let armed = 0;
  globalThis.setTimeout = (...args) => { armed += 1; return mockedSetTimeout(...args); };
  t.after(() => { globalThis.setTimeout = mockedSetTimeout; });
  /** Until `done()`, by real time (the mocked clock does not move by itself). */
  const settle = async (done, ms = 10_000) => { const end = performance.now() + ms; while (!done() && performance.now() < end) await new Promise((r) => setImmediate(r)); };
  const offered = { status: 'listed', installed, registry: 'https://registry.example/', attempts: [], versions: [{ version: '99.0.0', publishedAt: '2025-01-01T00:00:00Z', bundle: true, prerelease: false }] };
  let plugin;
  let handed = 0;
  const pm = {
    listVersions: async () => offered,
    // As DSH 0.3: the plugin is switched off and unloaded first, then removing it fails.
    updateBundle: async () => { handed += 1; plugin.dispose(); return { step: 'remove', result: { changed: true, application: 'failed', error: { code: 'operation-error' } } }; },
  };
  plugin = startPlugin({ config: AUTO, extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  await settle(() => armed >= 1);
  assert.equal(armed, 1, 'the first round is armed at the start');
  // The first round after a minute, then every five; the quiet time from the load is ten minutes.
  for (const ms of [60_000, 5 * 60_000, 5 * 60_000]) {
    const before = armed;
    t.mock.timers.tick(ms);
    // Each round ends by arming the next; the one that hands over runs until the host answers.
    await settle(() => armed > before || handed > 0);
    if (handed > 0) break;
  }
  assert.equal(handed, 1, 'handed over once, after the quiet time');
  assert.equal(plugin.routes.size, 0, 'the old copy is unloaded');
  const dir = path.join(home, 'plugin-data', 'dsh-modelgo-provider');
  await settle(() => fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.receipt.json')));
  const next = startPlugin({ extra: { pluginManager: { ...pm, updateBundle: async () => assert.fail('not again') }, agents: idle, hmr: hmr() } });
  const { value } = await next.call('updates');
  assert.deepEqual(value.lastFailure, { version: '99.0.0', outcome: 'stopped', auto: true });
  assert.equal(fs.readdirSync(dir).some((f) => f.endsWith('.receipt.json')), false, 'read once');
});

test('M3. the page\'s answer, sent to the copy DSH loaded meanwhile, is matched by the update\'s id', async () => {
  fresh();
  const pm = manager();
  const old = startPlugin({ extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  await old.call('updates');
  const begun = (await old.call('updateBegin', { to: '99.0.0' })).value;
  assert.match(begun.id, /^[a-f0-9]{16}$/);
  old.dispose();
  const next = startPlugin({ extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  assert.equal((await next.call('updates')).value.lastFailure, undefined, 'nothing claimed before the answer');
  await next.call('updateFinish', { id: 'ffffffffffffffff', to: '99.0.0', step: 'remove', application: 'failed', changed: true });
  assert.equal((await next.call('updates')).value.lastFailure, undefined, 'another update\'s answer');
  await next.call('updateFinish', { id: begun.id, to: '99.0.0', step: 'remove', application: 'failed', changed: true });
  assert.deepEqual((await next.call('updates')).value.lastFailure, { version: '99.0.0', outcome: 'stopped', auto: false });
});

test('S6. a stream that cannot even be created still ends its count', async () => {
  fresh();
  const mock = await startMockGateway({});
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin } } }, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
    const { inner } = await plugin.adapter.bind('modelgo');
    inner.stream = () => { throw new Error('cannot start'); };
    const models = await plugin.adapter.listModels('modelgo');
    const stream = plugin.adapter.stream({ provider: 'modelgo', model: models[0].id, signal: new AbortController().signal });
    await assert.rejects(stream.next(), /cannot start/);
    assert.notEqual((await plugin.call('updates')).value.waiting, 'busy:call');
  } finally { mock.close(); }
});

test('12. automatic updates unavailable here: the page is told why, the switch is not offered as working', async () => {
  fresh();
  const plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: {} } });
  const { value } = await plugin.call('updates');
  assert.equal(value.autoBroken, true);
});
