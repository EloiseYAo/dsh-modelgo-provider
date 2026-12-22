import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-updates-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const PACKAGE = '@model-go/dsh-modelgo-provider';
const { version: installed } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const record = () => path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'updates.json');
const fresh = () => fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
const manager = (calls = []) => ({
  calls,
  listVersions: async (name) => { calls.push(['list', name]); return { status: 'listed', installed, registry: 'https://registry.example/', attempts: [], omitted: 0, versions: [{ version: '99.0.0', bundle: true, prerelease: false, distTags: ['latest'] }] }; },
  updateBundle: async (...args) => { calls.push(['update', ...args]); return { step: 'install', result: { application: 'restart-required' } }; },
});
const idle = { list: () => [{ status: 'idle' }] };

test('the page reads the offer from the host\'s list, and says why an automatic update waits', async () => {
  fresh();
  const pm = manager();
  const plugin = startPlugin({ extra: { pluginManager: pm, agents: { list: () => [{ status: 'running' }] }, hmr: {} } });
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

test('a ModelGo call in flight, and the two minutes after it, hold the automatic update', async () => {
  fresh();
  const mock = await startMockGateway({});
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: mock.origin } } }, extra: { pluginManager: manager(), agents: idle, hmr: {} } });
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
  const plugin = startPlugin({ config: { autoUpdate: { enabled: false } }, extra: { pluginManager: manager(), agents: idle, hmr: {} } });
  assert.equal((await plugin.call('updates')).value.waiting, 'off');
  await plugin.call('saveAutoUpdate', { enabled: true });
  assert.deepEqual(plugin.writes.at(-1).ops, [{ op: 'set', path: ['autoUpdate', 'enabled'], value: true }]);
});

test('the page\'s update: begun, then the host\'s answer; a bad version is refused', async () => {
  fresh();
  const plugin = startPlugin({ extra: { pluginManager: manager(), agents: idle, hmr: {} } });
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
  t.mock.method(globalThis, 'fetch', async (url) => { seen.push(String(url)); return Response.json({ versions: { '99.0.0': { version: '99.0.0', dsh: { bundle: {} } } } }); });
  const plugin = startPlugin({});
  const { value } = await plugin.call('updates');
  assert.equal(value.mode, 'registry');
  assert.equal(value.latest, '99.0.0');
  assert.equal(value.waiting, 'unsupported');
  assert.deepEqual(seen, ['https://registry.npmjs.org/@model-go%2fdsh-modelgo-provider']);
});
