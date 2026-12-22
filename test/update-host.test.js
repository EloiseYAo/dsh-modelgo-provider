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
const record = () => path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'updates-default.json');
const fresh = () => fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
const manager = (calls = []) => ({
  calls,
  listVersions: async (name) => { calls.push(['list', name]); return { status: 'listed', installed, registry: 'https://registry.example/', attempts: [], omitted: 0, versions: [{ version: '99.0.0', bundle: true, prerelease: false, distTags: ['latest'] }] }; },
  updateBundle: async (...args) => { calls.push(['update', ...args]); return { step: 'install', result: { application: 'restart-required' } }; },
});
const idle = { list: () => [{ status: 'idle' }] };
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
  assert.equal(value.auto, true, 'on by default');
  assert.equal(value.hmr, true);
  assert.equal(value.waiting, 'busy:session');
  await plugin.call('updates');
  assert.equal(pm.calls.filter(([what]) => what === 'list').length, 1, 'the day\'s look is not repeated');
  assert.deepEqual(pm.calls[0], ['list', PACKAGE]);
  assert.equal(JSON.parse(fs.readFileSync(record(), 'utf8')).latest.version, '99.0.0');
});

test('a ModelGo call in flight, and the quiet time after it, hold the automatic update', async (t) => {
  fresh();
  const mock = await startMockGateway({});
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin } } }, extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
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
  const plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
  await plugin.call('updates');
  assert.equal((await plugin.call('updateBegin', { to: '../../x' })).error.code, 'modelgo/BAD_REQUEST');
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).ok, true);
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).error.code, 'modelgo/BUSY');
  const finished = await plugin.call('updateFinish', { to: '99.0.0', application: 'failed', code: 'invalid-spec' });
  assert.equal(finished.value.failed, '99.0.0');
  assert.equal(finished.value.waiting, 'failed');
});

test('a host without a plugin manager reads the public registry for the hint alone', async (t) => {
  fresh();
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url) => { seen.push(String(url)); return Response.json({ versions: { '99.0.0': { version: '99.0.0', dsh: { bundle: {} }, engines: { dsh: '>=0.3.0-0 <0.4.0-0' } } } }); });
  const profile = path.join(home, 'profiles', 'web');
  fs.mkdirSync(profile, { recursive: true });
  try {
    globalThis.mockDshProfile = 'web';
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ dependencies: { [PACKAGE]: installed } }));
    const { value } = await startPlugin({}).call('updates');
    assert.equal(value.mode, 'registry');
    assert.equal(value.latest, '99.0.0');
    assert.equal(value.waiting, 'unsupported');
    assert.deepEqual(seen, ['https://registry.npmjs.org/@model-go%2fdsh-modelgo-provider']);
    // 11. A copy from a folder (or Git, or a tarball): no "uninstall and install again", and the registry is not asked.
    fresh();
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ dependencies: { [PACKAGE]: 'file:../../dev/dsh-modelgo-provider' } }));
    assert.equal((await startPlugin({}).call('updates')).value.latest, undefined);
    assert.equal(seen.length, 1);
  } finally { delete globalThis.mockDshProfile; fs.rmSync(path.join(home, 'profiles'), { recursive: true, force: true }); }
});

test('1. a freshly loaded plugin waits the quiet time too: a reload forgets the calls before it, so it counts its own start as one', async () => {
  fresh();
  const plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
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
  let versions = [{ version: '99.0.0', bundle: true, prerelease: false }];
  const pm = { ...manager(), listVersions: async () => ({ status: 'listed', installed, registry: 'https://registry.example/', attempts: [], versions }) };
  const plugin = startPlugin({ extra: { pluginManager: pm, agents: idle, hmr: hmr() } });
  await plugin.call('updates');
  versions = [{ version: '99.0.1', bundle: true, prerelease: false }];
  assert.equal((await plugin.call('updateBegin', { to: '99.0.0' })).error.code, 'modelgo/STALE');
  const ok = await plugin.call('updateBegin', { to: '99.0.1' });
  assert.deepEqual(ok.value, { to: '99.0.1', registry: 'https://registry.example/' });
  assert.equal((await plugin.call('updateBegin', { to: '99.0.1+build.7' })).error.code, 'modelgo/BUSY', 'build metadata is a version too');
});

test('1. a chat call counts from its first step: reading the key and the models, before any answer streams', async () => {
  fresh();
  const plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: hmr() } });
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
    assert.doesNotThrow(() => { plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: odd } }); });
    const { value } = await plugin.call('updates');
    assert.equal(value.latest, '99.0.0', 'the offer is still shown');
    assert.equal(value.waiting, 'unsupported');
    assert.equal(value.autoBroken, true);
    assert.ok(plugin.warnings.some((line) => /automatic update is off/.test(String(line))), plugin.warnings.join('\n'));
  }
});
