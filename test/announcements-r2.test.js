/**
 * The banner's list follows the site: a valid answer whose items are all
 * switched off clears it, a disk copy dated in the future is not believed, and
 * an answer that stops after its headers is a timeout like any other.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { Announcements } from '../lib/announcements.js';
import { fetchJson } from '../lib/util.js';

const URL_ = 'https://example.invalid/site-announcements';
const on = { type: 'custom_copy', id: 'abc', enabled: true, text_zh: '活动' };

test('every item switched off clears the banner; an answer that is not the list does not', async () => {
  let now = Date.now();
  let items = [on];
  const news = new Announcements({ now: () => now, fetchImpl: async () => Response.json({ data: { items } }) });
  assert.equal((await news.get('modelgo', URL_)).items.length, 1);
  now += 13 * 60_000;
  items = [{ ...on, enabled: false }];
  assert.equal((await news.get('modelgo', URL_)).items.length, 0, 'switched off on the site: gone here');
  now += 13 * 60_000;
  items = [on];
  assert.equal((await news.get('modelgo', URL_)).items.length, 1);
  now += 13 * 60_000;
  items = [{ id: 7 }];
  assert.equal((await news.get('modelgo', URL_)).items.length, 1, 'garbled entries: the last good list stays');
});

test('a disk copy dated in the future is not used', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-news-'));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'announcements-modelgo.json'), JSON.stringify({ format: 1, url: URL_, fetchedAt: now + 86_400_000, items: [on] }));
  let asked = 0;
  const news = new Announcements({ cacheDir: dir, now: () => now, fetchImpl: async () => { asked += 1; throw new TypeError('offline'); } });
  assert.equal((await news.get('modelgo', URL_)).items.length, 0);
  assert.equal(asked, 1, 'asked, as with no copy');
});

test('an answer that stalls after its headers is a timeout', async () => {
  const server = createServer((_req, res) => { res.write('{'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(fetchJson(`http://127.0.0.1:${server.address().port}/`, { timeoutMs: 100 }), (error) => error.name === 'SiteError' && error.code === 'TIMEOUT');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
