/**
 * Unloading the plugin stops its reads without leaving a rejection nobody
 * handles, starts no read after it, and does not retry a read it stopped.
 * The whole process is watched: an unhandled rejection anywhere fails the test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlugin } from './support/host.js';
import { Pricing } from '../lib/pricing.js';
import { Announcements } from '../lib/announcements.js';
import { Catalog } from '../lib/catalog.js';

const unhandled = [];
process.on('unhandledRejection', (reason) => { unhandled.push(reason); });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const NEWS = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements';

test('unloaded while the banner is being read: no read starts after, and no rejection is left unhandled', async () => {
  process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-life-'));
  const dir = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');
  fs.mkdirSync(dir, { recursive: true });
  // An hour-old banner on disk, so the read fails back to it and the page goes on to list models.
  fs.writeFileSync(path.join(dir, 'announcements-modelgo.json'), JSON.stringify({ format: 1, url: NEWS, fetchedAt: Date.now() - 3_600_000, items: [{ type: 'custom_copy', id: 'sale', enabled: true, text_zh: '公告' }] }));
  const started = Promise.withResolvers();
  const asked = [];
  globalThis.fetch = async (u, { signal }) => {
    asked.push([String(u), signal.aborted]);
    signal.throwIfAborted();
    started.resolve();
    return new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason)));
  };
  const plugin = startPlugin({ key: 'test-key-only' });
  const rpc = plugin.call('announcements');
  await started.promise;
  plugin.dispose();
  await rpc;
  await settle();
  assert.deepEqual(asked.filter(([, aborted]) => aborted), [], 'nothing asked on a cancelled signal');
  assert.deepEqual(asked.map(([u]) => u), [NEWS], 'only the read that was under way');
  assert.deepEqual(unhandled, []);
});

test('a shared read that fails with nobody waiting is still handled', async () => {
  const fail = async () => { throw Object.assign(new Error('down'), { code: 'SERVER' }); };
  const news = new Announcements({ fetchImpl: fail });
  news.refresh('modelgo', NEWS);
  const prices = new Pricing({ fetchImpl: fail, retryDelays: [] });
  prices.refresh('modelgo', 'https://example.invalid/prices');
  prices.refreshHidden('modelgo', 'https://example.invalid/prices');
  const catalog = new Catalog({ fetchImpl: fail });
  catalog.refresh({ id: 'modelgo', baseURL: 'https://example.invalid', headers: {} }, 'k', 'key');
  await settle();
  assert.deepEqual(unhandled, []);
});

test('a price read stopped by unloading is not tried again and does not wait out a pause', async () => {
  const attempts = [];
  const pricing = new Pricing({
    fetchImpl: async (_u, { signal }) => {
      attempts.push(signal.aborted);
      signal.throwIfAborted();
      return new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason)));
    },
  });
  const begun = performance.now();
  const read = pricing.get('modelgo', 'https://example.invalid/prices').catch((error) => error);
  pricing.close();
  const error = await read;
  assert.equal(error.code, 'CLOSED', 'stopped, not unreachable');
  assert.deepEqual(attempts, [false], 'one try, none after');
  assert.ok(performance.now() - begun < 500, 'no pause waited out');
  // Asked again after unloading: nothing goes out.
  await pricing.get('modelgo', 'https://example.invalid/prices').catch(() => {});
  assert.equal(attempts.length, 1);
  await settle();
  assert.deepEqual(unhandled, []);
});
