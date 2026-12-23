import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ANNOUNCEMENTS_TTL_MS, MAX_BYTES, MAX_ITEMS, MAX_STALE_MS, MAX_TEXT, Announcements, announcementsUrlFor, cleanText, parseAnnouncements, safeLink, visibleAnnouncements, withUtm,
} from '../lib/announcements.js';

// As https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements answered on 2026-12-22 (5 items).
const LIVE = {
  code: 0,
  msg: 'ok',
  data: {
    items: [
      { id: 'ann_01m6nghawjzf9m16bzqtgb6daa', type: 'custom_copy', text_zh: '注册即赠 $0.50 API 免费调用额度｜首充最高加赠 $25', text_en: '$0.50 in free API credits on signup + up to $25 bonus on your first top-up | Terms apply', target_url: 'https://console.modelgo.ai/login', sort_order: 0, enabled: true, created_at: '2026-11-05T09:27:14Z', updated_at: '2026-12-14T09:56:48Z' },
      { id: 'ann_01m77e6rpav16rt7nwpw31hdad', type: 'model_discount', model_id: '830725c8-b485-44ce-a1e3-17940a073e79', logical_model: 'claude-fable-5.2', text_zh: 'Claude Fable 5.2 已上线，立即体验', text_en: 'Claude Fable 5.2 · Try Now', sort_order: 2, enabled: true, created_at: '2026-11-12T08:32:50Z', updated_at: '2026-11-27T09:27:59Z' },
      { id: 'ann_01m77dp90re2mg7jnvcg6a6q3c', type: 'model_discount', model_id: '94d35333-7002-40da-8f56-972156b4e7f5', logical_model: 'deepseek-flash', text_zh: 'DeepSeek V4.1 Flash 限时 49 折，立即体验', text_en: 'DeepSeek V4.1 Flash · 51% Off for a Limited Time · Try Now', sort_order: 3, enabled: true, created_at: '2026-11-12T08:23:50Z', updated_at: '2026-12-15T07:47:03Z' },
      { id: 'ann_01m77ecm2zb7cgx3v4gdpkjm1h', type: 'model_discount', model_id: 'd67c1f67-6d17-4886-9e57-86380d2f7f70', logical_model: 'claude-opus-5.5', text_zh: 'Claude Opus 5.5 限时 89 折，立即体验', text_en: 'Claude Opus 5.5 · 11% Off for a Limited Time · Try Now', sort_order: 4, enabled: true, created_at: '2026-11-12T08:36:02Z', updated_at: '2026-12-15T07:47:16Z' },
      { id: 'ann_01m9z3rxkw73v97j9q4wm3pjj1', type: 'model_discount', model_id: 'be4f7e6f-e45a-4d92-8ae3-4bb20ccec11b', logical_model: 'gpt-6.3-astra', text_zh: '全新 GPT-6.3 Astra 上线，立即体验', text_en: 'Introducing GPT-6.3 Astra · Try Now', sort_order: 14, enabled: true, created_at: '2026-12-16T09:43:41Z', updated_at: '2026-12-16T09:43:41Z' },
    ],
    total: 5,
  },
};
const NOW = Date.parse('2026-12-22T12:00:00Z');
const one = (over = {}) => ({ id: 'a1', type: 'custom_copy', text_zh: '活动', text_en: 'Offer', target_url: 'https://modelgo.ai/x', sort_order: 0, enabled: true, ...over });
const parse = (...items) => parseAnnouncements({ data: { items } });

test('the address is fixed: the website\'s own, and none for a gateway it does not know or a catalog set by hand', () => {
  assert.equal(announcementsUrlFor('https://api.modelgo.ai/v1'), 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements');
  assert.equal(announcementsUrlFor('https://api.modelgo.ai', 'https://prices.example/catalog'), undefined, 'a catalog set by hand: not read');
  assert.equal(announcementsUrlFor('http://127.0.0.1:4000'), undefined, 'another gateway: not read');
  assert.equal(announcementsUrlFor('https://api.evilmodelgo.ai'), undefined);
  assert.equal(announcementsUrlFor('not a url'), undefined);
});

test('the live answer of 2026-12-22 is read as it is: five items, in their order, texts as written', () => {
  const items = parseAnnouncements(LIVE);
  assert.deepEqual(items.map((i) => i.id), LIVE.data.items.map((i) => i.id));
  assert.deepEqual(items.map((i) => i.kind), ['custom_copy', 'model_discount', 'model_discount', 'model_discount', 'model_discount']);
  assert.deepEqual(items[0], { id: 'ann_01m6nghawjzf9m16bzqtgb6daa', kind: 'custom_copy', zh: '注册即赠 $0.50 API 免费调用额度｜首充最高加赠 $25', en: '$0.50 in free API credits on signup + up to $25 bonus on your first top-up | Terms apply', url: 'https://console.modelgo.ai/login', order: 0 });
  // Shown as the website writes it, even where the price catalog's label says 5 折: the plugin does not rewrite it.
  assert.equal(items[2].zh, 'DeepSeek V4.1 Flash 限时 49 折，立即体验');
  assert.equal(items[2].model, 'deepseek-flash');
  assert.equal(items[2].url, undefined, 'a model item carries no link');
  assert.ok(items.every((i) => !('model_id' in i) && !('created_at' in i) && !('enabled' in i)), 'only the declared fields are kept');
});

test('only enabled items of a known kind, with an id and some text, in sort order, at most MAX_ITEMS', () => {
  const items = parse(
    one({ id: 'off', enabled: false }), one({ id: 'nostr', enabled: 'true' }), one({ id: 'kind', type: 'popup' }),
    one({ id: '', text_zh: 'x' }), one({ id: 'blank', text_zh: ' ', text_en: '\u200b' }),
    one({ id: 'second', sort_order: 5 }), one({ id: 'first', sort_order: -1 }), one({ id: 'nosort', sort_order: 'x' }),
    { ...one({ id: 'extra' }), html: '<b>x</b>', image_url: 'https://modelgo.ai/a.png', style: 'color:red' },
  );
  assert.deepEqual(items.map((i) => i.id), ['first', 'nosort', 'extra', 'second']);
  assert.deepEqual(Object.keys(items[2]).sort(), ['en', 'id', 'kind', 'order', 'url', 'zh']);
  const many = parse(...Array.from({ length: 50 }, (_, i) => one({ id: `n${i}` })));
  assert.equal(many.length, MAX_ITEMS);
  for (const junk of [undefined, null, 'x', { data: {} }, { data: { items: 'x' } }, { items: [] }]) assert.deepEqual(parseAnnouncements(junk), []);
});

test('text is plain: control and zero-width characters go, runs of space fold, long text is cut with an ellipsis', () => {
  assert.equal(cleanText('  a\u0000b\u0007\u200bc\u200d\u202e\ufeff  d\n\te  '), 'abc d e');
  assert.equal(cleanText('<script>alert(1)</script>'), '<script>alert(1)</script>', 'kept as text; the page never reads it as markup');
  const long = cleanText('字'.repeat(200));
  assert.equal([...long].length, MAX_TEXT);
  assert.ok(long.endsWith('…'));
  assert.equal(cleanText('😀'.repeat(MAX_TEXT + 5)).endsWith('😀…'), true, 'never cut through a character');
  assert.equal(cleanText(42), '');
  assert.equal(cleanText(undefined), '');
  assert.equal(parse(one({ text_zh: 'a\u0000b', text_en: '' }))[0].en, '', 'one language may be empty');
});

test('a link must be https on modelgo.ai or modelgo.com (or a subdomain), with no user, password or port; else only the text stays', () => {
  const good = ['https://modelgo.ai/x', 'https://console.modelgo.ai/login', 'https://www.modelgo.com/zh?a=1', 'https://A.MODELGO.AI/'];
  for (const url of good) assert.ok(safeLink(url), url);
  const bad = [
    'http://modelgo.ai/x', '/zh/models', '//modelgo.ai/x', 'https://localhost/x', 'http://localhost:3000', 'https://127.0.0.1/',
    'https://evilmodelgo.ai/', 'https://modelgo.ai.evil.com/', 'https://modelgo.evil/', 'https://user:pw@modelgo.ai/', 'https://user@modelgo.ai/',
    'https://modelgo.ai:8443/', 'javascript:alert(1)', 'data:text/html,x', 'https://modelgo.ai\\@evil.com/', 'ftp://modelgo.ai/', '', 42, undefined,
    `https://modelgo.ai/${'a'.repeat(3000)}`,
  ];
  for (const url of bad) assert.equal(safeLink(url), undefined, String(url).slice(0, 60));
  const [item] = parse(one({ target_url: 'http://modelgo.ai/x' }));
  assert.equal(item.url, undefined, 'the item stays, without its link');
  assert.equal(item.zh, '活动');
});

test('the plugin adds its own campaign tags to a link, replacing any the item carried', () => {
  const url = new URL(withUtm('https://modelgo.ai/x?utm_source=site&ref=1#top', 'ann_1'));
  assert.equal(url.searchParams.get('utm_source'), 'dsh-plugin');
  assert.equal(url.searchParams.get('utm_medium'), 'plugin-banner');
  assert.equal(url.searchParams.get('utm_campaign'), 'site-announcement');
  assert.equal(url.searchParams.get('utm_content'), 'ann_1');
  assert.equal(url.searchParams.get('ref'), '1');
  assert.equal(url.hash, '#top');
});

test('a model id is kept only when it looks like one', () => {
  assert.equal(parse(one({ type: 'model_discount', logical_model: 'claude-opus-5.5' }))[0].model, 'claude-opus-5.5');
  assert.equal(parse(one({ type: 'model_discount', logical_model: '../../etc' }))[0].model, undefined);
  assert.equal(parse(one({ type: 'model_discount', logical_model: 'x'.repeat(200) }))[0].model, undefined);
  assert.equal(parse(one({ type: 'model_discount', logical_model: 42 }))[0].model, undefined);
});

test('start and end times: kept when readable, dropped with the item when not; shown only while in force', () => {
  const items = parse(
    one({ id: 'ended', ends_at: '2026-12-21T00:00:00Z' }), one({ id: 'later', starts_at: '2026-12-25T00:00:00Z' }),
    one({ id: 'now', starts_at: '2026-12-20T00:00:00Z', ends_at: '2026-12-31T00:00:00Z' }), one({ id: 'bad', ends_at: 'soon' }), one({ id: 'open' }),
  );
  assert.deepEqual(items.map((i) => i.id), ['ended', 'later', 'now', 'open'], 'an unreadable time drops the item');
  assert.deepEqual(visibleAnnouncements(items, NOW).map((i) => i.id), ['now', 'open']);
});

const reader = (dir, answers, now = { t: NOW }) => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init.headers });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'string') return new Response(next, { status: 200 });
    return new Response(JSON.stringify(next), { status: next?.status ?? 200 });
  };
  const errors = [];
  const a = new Announcements({ cacheDir: dir, fetchImpl, now: () => now.t, headers: () => ({ 'x-test': '1' }), onError: (e) => errors.push(e) });
  return { a, seen, errors, now };
};
const URL_ = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements';

test('read on the Host, kept on disk, asked again after 10–15 minutes, never with a key', async () => {
  assert.ok(ANNOUNCEMENTS_TTL_MS >= 10 * 60_000 && ANNOUNCEMENTS_TTL_MS <= 15 * 60_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-'));
  try {
    const { a, seen, now } = reader(dir, [LIVE, { data: { items: [one({ id: 'fresh' })] } }]);
    assert.deepEqual((await a.get('modelgo', URL_)).items.map((i) => i.id).length, 5);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, URL_);
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].headers['x-test'], '1');
    now.t += ANNOUNCEMENTS_TTL_MS - 1;
    await a.get('modelgo', URL_);
    assert.equal(seen.length, 1, 'held until the time is up');
    now.t += 2;
    a.peek('modelgo', URL_);
    await a.settled();
    assert.equal(seen.length, 2);
    assert.deepEqual(a.peek('modelgo', URL_).items.map((i) => i.id), ['fresh']);
    // A restart (its clock where this one is) reads the disk copy first.
    const again = reader(dir, [], { t: now.t });
    assert.deepEqual(again.a.peek('modelgo', URL_).items.map((i) => i.id), ['fresh']);
    const file = fs.readdirSync(dir).find((f) => f.startsWith('announcements-'));
    assert.ok(file);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, file), 'utf8'), /model_id|created_at/, 'only what was kept is written');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a failed or oversized read keeps the last good list; with none there is nothing, and the banner keeps its own lines', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-'));
  try {
    const { a, errors, now } = reader(dir, [LIVE, new Error('offline'), 'x'.repeat(70 * 1024)]);
    await a.get('modelgo', URL_);
    now.t += ANNOUNCEMENTS_TTL_MS + 1;
    assert.equal((await a.get('modelgo', URL_)).items.length, 5, 'the last good list');
    now.t += ANNOUNCEMENTS_TTL_MS + 1;
    assert.equal((await a.get('modelgo', URL_)).items.length, 5, 'an answer over 64 KB is refused, the last list kept');
    assert.equal(errors.length, 2);
    const empty = reader(fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-')), [new Error('offline')]);
    assert.deepEqual((await empty.a.get('modelgo', URL_)).items, []);
    // A disk copy that is not this version's is ignored.
    fs.writeFileSync(path.join(dir, 'announcements-other.json'), '{"format":1,"items":[{"id":"x"}]}');
    assert.equal(reader(dir, [new Error('offline')]).a.peek('other', URL_), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ the page's call
const { createPanel } = await import('../lib/panel.js');
const panelWith = ({ items, usable = [], fresh, listFails = false } = {}) => createPanel({
  site: () => ({ id: 'modelgo', models: [] }),
  requireKey: async () => { if (listFails) throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); return 'k'; },
  modelsFor: async () => ({ items: usable.map((id) => ({ model: { id, name: id } })), served: usable }),
  pricing: async () => (fresh ? { enabled: true, url: 'x', table: { prices: {}, unpriced: [], fresh } } : { enabled: false }),
  announcements: async () => (items === undefined ? undefined : { items }),
});

test('the page gets each item\'s text in both languages, a tagged link, and a model only when this key can use it and the catalog lists it', async () => {
  const items = parseAnnouncements(LIVE);
  const fresh = Object.fromEntries(['claude-fable-5.2', 'deepseek-flash', 'claude-opus-5.5', 'gpt-6.3-astra'].map((id) => [id, {}]));
  const answer = await panelWith({ items, usable: ['deepseek-flash', 'claude-opus-5.5', 'deepseek-v4.1-flash'], fresh }).announcements({});
  assert.deepEqual(answer.items.map((i) => [i.id.slice(-4), i.kind, i.model]), [
    ['6daa', 'custom_copy', undefined], ['hdad', 'model_discount', undefined], ['6q3c', 'model_discount', 'deepseek-flash'], ['jm1h', 'model_discount', 'claude-opus-5.5'], ['pjj1', 'model_discount', undefined],
  ], 'models this key cannot use are no way in');
  assert.deepEqual(answer.items[2].text, { zh: 'DeepSeek V4.1 Flash 限时 49 折，立即体验', en: 'DeepSeek V4.1 Flash · 51% Off for a Limited Time · Try Now' });
  assert.equal(new URL(answer.items[0].url).searchParams.get('utm_content'), 'ann_01m6nghawjzf9m16bzqtgb6daa');
  assert.equal(new URL(answer.items[0].url).host, 'console.modelgo.ai');
  // A model the key can use but the public catalog does not list (a hidden one) is no way in either.
  const hidden = await panelWith({ items: parse(one({ id: 'h', type: 'model_discount', logical_model: 'deepseek-v4.1-flash' })), usable: ['deepseek-v4.1-flash'], fresh }).announcements({});
  assert.equal(hidden.items[0].model, undefined);
  // Before the catalog is read (or with prices off) there is no telling a hidden model apart: none is a way in.
  const unread = await panelWith({ items: parse(one({ id: 'u', type: 'model_discount', logical_model: 'deepseek-flash' })), usable: ['deepseek-flash'] }).announcements({});
  assert.equal(unread.items[0].model, undefined);
  // A model the table holds only as a hidden price is no way in, even if a stale launch fact names it.
  const kept = await createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => 'k',
    modelsFor: async () => ({ items: [{ model: { id: 'deepseek-v4.1-flash', name: 'x' } }], served: ['deepseek-v4.1-flash'] }),
    pricing: async () => ({ enabled: true, url: 'x', table: { prices: { 'deepseek-v4.1-flash': { input: 1, output: 1 } }, hidden: ['deepseek-v4.1-flash'], unpriced: [], fresh: { 'deepseek-v4.1-flash': {} } } }),
    announcements: async () => ({ items: parse(one({ id: 'k', type: 'model_discount', logical_model: 'deepseek-v4.1-flash' })) }),
  }).announcements({});
  assert.equal(kept.items[0].model, undefined);
  // Without a key the texts still show.
  const keyless = await panelWith({ items, listFails: true, fresh }).announcements({});
  assert.equal(keyless.items.length, 5);
  assert.ok(keyless.items.every((i) => i.model === undefined));
});

test('nothing to read (another gateway, a hand-set catalog, no answer yet): no items, and the banner keeps its own lines', async () => {
  assert.deepEqual(await panelWith({}).announcements({}), { items: [] });
  assert.deepEqual(await createPanel({ site: () => ({ id: 'modelgo', models: [] }) }).announcements({}), { items: [] });
});

// ------------------------------------------- size, staleness, bad answers, shutting down
test('the size limit counts bytes as they arrive and stops reading at once; the disk copy is limited too', async () => {
  // 30,000 Chinese characters: about 90 KB of UTF-8, though fewer than 64 K characters.
  const wide = JSON.stringify({ data: { items: [one({ text_zh: '字'.repeat(30000) })] } });
  assert.ok(Buffer.byteLength(wide) > MAX_BYTES && wide.length < MAX_BYTES);
  const big = new Announcements({ fetchImpl: async () => new Response(wide) });
  assert.deepEqual((await big.get('modelgo', URL_)).items, [], 'refused');
  // A stream that would go on for 4 MB: only a little past the limit is read.
  let reads = 0;
  const endless = new Announcements({ fetchImpl: async () => new Response(new ReadableStream({ pull(c) { if (reads === 64) c.close(); else { reads += 1; c.enqueue(new Uint8Array(65536)); } } })) });
  assert.deepEqual((await endless.get('modelgo', URL_)).items, []);
  assert.ok(reads * 65536 <= MAX_BYTES + 65536 * 2, `${reads} chunks read`);
  // A disk copy over the limit is not read.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-'));
  try {
    const items = Array.from({ length: 40 }, (_, i) => one({ id: `x${i}`, text_zh: 'x'.repeat(5000) }));
    fs.writeFileSync(path.join(dir, 'announcements-modelgo.json'), JSON.stringify({ format: 1, url: URL_, fetchedAt: NOW, items }));
    assert.ok(fs.statSync(path.join(dir, 'announcements-modelgo.json')).size > MAX_BYTES);
    assert.equal(reader(dir, [new Error('offline')]).a.peek('modelgo', URL_), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a restart within the wait reads the disk copy without asking again; offline, a list older than the limit is not shown', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-'));
  try {
    const first = reader(dir, [LIVE]);
    await first.a.get('modelgo', URL_);
    const now = { t: NOW + 1 };
    const again = reader(dir, [new Error('offline'), new Error('offline')], now);
    assert.equal((await again.a.get('modelgo', URL_)).items.length, 5);
    assert.equal(again.seen.length, 0, 'not asked again a millisecond later');
    // A day on, offline: still the last list. Past the limit: none.
    now.t = NOW + MAX_STALE_MS - 1;
    assert.equal((await again.a.get('modelgo', URL_)).items.length, 5);
    now.t = NOW + MAX_STALE_MS + ANNOUNCEMENTS_TTL_MS + 1;
    assert.deepEqual((await again.a.get('modelgo', URL_)).items, []);
    assert.equal(reader(dir, [new Error('offline')], { t: NOW + 365 * 86_400_000 }).a.peek('modelgo', URL_), undefined, 'nor from disk a year later');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an answer that parses but is not the list keeps the last good one, in memory and on disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-ann-'));
  try {
    const { a, now, errors } = reader(dir, [LIVE, { code: 0, data: { list: [] } }, { data: { items: [{ nonsense: true }] } }, { data: { items: [] } }]);
    await a.get('modelgo', URL_);
    for (const label of ['no items field', 'items none of which can be read']) {
      now.t += ANNOUNCEMENTS_TTL_MS + 1;
      assert.equal((await a.get('modelgo', URL_)).items.length, 5, label);
      assert.equal(reader(dir, [new Error('offline')], now).a.peek('modelgo', URL_).items.length, 5, `${label}: the disk copy kept`);
    }
    assert.equal(errors.length, 2);
    // An empty list is an answer: the website has no offers now.
    now.t += ANNOUNCEMENTS_TTL_MS + 1;
    assert.deepEqual((await a.get('modelgo', URL_)).items, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('closing stops a read in flight', async () => {
  let signal;
  const a = new Announcements({ fetchImpl: (url, init) => new Promise((resolve, reject) => { signal = init.signal; init.signal.addEventListener('abort', () => reject(init.signal.reason)); }) });
  const running = a.get('modelgo', URL_);
  await new Promise((done) => setImmediate(done));
  a.close();
  assert.equal(signal.aborted, true);
  assert.deepEqual((await running).items, []);
});

test('a model is a way in only from a list the gateway really gave: a model list that cannot be read gives none, though the page still lists the configured models', async () => {
  const { createPanel } = await import('../lib/panel.js');
  const panel = createPanel({
    site: () => ({ id: 'modelgo', models: [{ id: 'deepseek-flash' }] }),
    requireKey: async () => 'k',
    // The configured model, with the gateway's list out of reach (the fallback the chat keeps using).
    modelsFor: async () => ({ items: [{ model: { id: 'deepseek-flash', name: 'x' } }], served: undefined }),
    pricing: async () => ({ enabled: true, url: 'x', table: { prices: {}, unpriced: [], fresh: { 'deepseek-flash': {} } } }),
    announcements: async () => ({ items: parse(one({ id: 'm', type: 'model_discount', logical_model: 'deepseek-flash' })) }),
  });
  assert.equal((await panel.announcements({})).items[0].model, undefined);
});
