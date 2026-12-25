/** What the Insight tab makes the plugin do by itself, with the clock run on two days: nothing at all until the tab is opened. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { Log, storage } from './support/session-log.js';

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-insight-idle-'));
process.env.DSH_HOME = path.join(top, 'dsh');
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(top, { recursive: true, force: true }));

const HOUR = 3_600_000;
const data = path.join(top, 'dsh', 'plugin-data', 'dsh-modelgo-provider');
const files = () => (fs.existsSync(data) ? fs.readdirSync(data).sort() : []);
// A model whose official price is checked, so that a price read is worth keeping.
const checked = { ...structuredClone(CATALOG[0]), id: 'cat-opus', model_id: 'claude-opus-5.5', name: 'claude-opus-5.5', pricing: { ...CATALOG[0].pricing, input_per_1m: '2', output_per_1m: '10', cache_read_per_1m: '0.2' }, promotion: { original_input_per_1m: '4', original_output_per_1m: '20', original_cache_read_per_1m: '0.4' } };
const settle = async () => { for (let k = 0; k < 60; k += 1) await new Promise((done) => setImmediate(done)); };

test('two days without Insight: no request and no file; opened, prices are read from time to time; turned off, no more', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => { requests.push({ url: String(url), headers: options.headers ?? {} }); return Response.json({ data: { items: [...CATALOG, checked], has_more: false } }); });
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const host = storage(path.join(top, 'sessions'));
  host.put(new Log('one').begin().reply().end());
  const days = async (n) => { const before = requests.length; for (let h = 0; h < n * 24; h += 1) { t.mock.timers.tick(HOUR); await settle(); } return requests.length - before; };
  const start = (config = {}) => startPlugin({ config, extra: { sessionPersistence: host } });
  let plugin = start();
  try {
    await settle();
    assert.equal(await days(2), 0, 'requests while idle');
    assert.deepEqual(files(), []);
    assert.equal(host.asked.list, 0);

    // Prices read for another page are kept for later comparing, at no request more; that alone starts nothing.
    await plugin.call('pricing');
    await settle();
    assert.ok(files().includes('insight-prices.json') && !files().includes('insight-state.json'), String(files()));
    assert.equal(await days(2), 0, 'requests after the Models page was open');

    await plugin.call('insight', { range: '7d' });
    await settle();
    assert.ok(files().includes('insight-state.json'));
    const opened = await days(2);
    // Every six hours or so, two addresses each time (the list, and what the site has hidden).
    assert.ok(opened >= 12 && opened <= 18, `${opened} requests in two days once opened`);
    assert.ok(requests.every(({ url, headers }) => /\/catalog\/models/.test(url) && !Object.keys(headers).some((name) => /authorization/i.test(name))));
    await plugin.dispose();
    // The next start goes on: the tab was opened before.
    plugin = start();
    assert.ok(await days(1) >= 3, 'after a restart');

    // Clearing the figures is not turning off.
    await plugin.call('insightClear');
    assert.ok(await days(1) >= 3, 'after clearing');
    await plugin.call('setInsight', { enabled: false });
    plugin.configure({ insight: { enabled: false } });
    await settle();
    assert.equal(await days(2), 0, 'requests once turned off');
    assert.ok(!files().some((name) => name.startsWith('insight')), String(files()));
    // Off, a price read for another page is not kept either.
    await plugin.call('pricing', { refresh: true });
    await settle();
    assert.ok(!files().some((name) => name.startsWith('insight')), String(files()));
    await plugin.dispose();
    plugin = start({ insight: { enabled: false } });
    assert.equal(await days(1), 0);
  } finally { await plugin.dispose(); }
});
