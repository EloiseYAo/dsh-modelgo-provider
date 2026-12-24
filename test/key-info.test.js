import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlugin } from './support/host.js';
import { member, personal } from './support/key-info.js';
import { BUSY_MS, KeyInfo, MISSING_MS, TTL_MS, UNREADABLE_MS, parseKeyInfo } from '../lib/key-info.js';
import { explainImageError } from '../lib/image-tool.js';
import { fetchJson } from '../lib/util.js';

const KEY = 'mgk_made_up_key_0001';
const site = { baseURL: 'https://gateway.example', headers: {} };
/** A KeyInfo on answers a test sets: a body, `[status, body, headers]`, or an Error for a connection that fails. */
const reader = (first) => {
  const at = { now: 1_000_000, answer: first, asked: [] };
  const fetchImpl = async (url, options) => {
    at.asked.push({ url, headers: options.headers, method: options.method });
    if (at.answer instanceof Error) throw at.answer;
    const [status, body, headers] = Array.isArray(at.answer) ? at.answer : [200, at.answer];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  };
  const info = new KeyInfo({ request: (_site, apiKey) => ({ apiKey, fetchImpl }), now: () => at.now });
  return { at, get: (key = KEY, where = site) => info.get(where, key) };
};

test('the key goes in the header of a GET to the configured gateway, and nowhere else', async () => {
  const { at, get } = reader(personal());
  const got = await get();
  assert.deepEqual([at.asked[0].url, at.asked[0].method, at.asked[0].headers.authorization], ['https://gateway.example/v1/key', 'GET', `Bearer ${KEY}`]);
  assert.equal(got.state, 'ok');
  assert.doesNotMatch(JSON.stringify(got), /mgk_|ak_demo/, 'neither the key, its prefix nor its id is passed on');
});

test('a personal key: name, limit, budgets, what it can spend and the balance', () => {
  const info = parseKeyInfo(personal());
  assert.deepEqual([info.name, info.personal, info.canSpend, info.sharedExhausted], ['Demo IDE key', true, 30, false]);
  assert.deepEqual(info.balance, { available: 88.1, currency: 'USD', status: 'ok' });
  assert.deepEqual([info.limit.remaining, info.limit.period, info.budgets[0].scope, info.budgets[0].remaining], [37.66, 'day', 'guardrail_total', 380]);
});

test('null is kept as null: no balance, no limit and an unknown shared budget are not 0 or false', () => {
  for (const scope of ['member', 'workspace']) {
    const info = parseKeyInfo(member({ key: { name: 'k', scope }, limit: null, can_spend: null, shared_budget_exhausted: null }));
    assert.deepEqual([info.personal, info.balance, info.limit, info.canSpend, info.sharedExhausted], [false, null, null, null, null]);
  }
  assert.equal(parseKeyInfo(member({ balance: personal().data.balance })).balance, null, 'a key that is not personal never shows a balance');
  assert.equal('resetsAt' in parseKeyInfo(personal({ limit: { ...personal().data.limit, period: 'hour', resets_at: null } })).limit, false, 'a sliding hour has no reset');
});

test('an answer whose fields are not the ones known is no answer', () => {
  const { data } = personal();
  const without = (name) => { const copy = { ...data }; delete copy[name]; return { data: copy }; };
  const wrong = [
    undefined, null, {}, { data: null }, { data: [] }, { object: 'list', data: [] },
    ...['key', 'limit', 'budgets', 'can_spend', 'shared_budget_exhausted', 'currency', 'balance', 'as_of'].map(without),
    personal({ can_spend: 30 }), personal({ can_spend: 'lots' }), personal({ shared_budget_exhausted: 'no' }), personal({ as_of: 'today' }),
    personal({ limit: { ...data.limit, remaining: null } }), personal({ limit: { ...data.limit, period: 'year' } }), personal({ budgets: [null] }),
    personal({ balance: { ...data.balance, available: null } }), personal({ balance: { ...data.balance, balance_status: 'partial' } }),
  ];
  for (const body of wrong) assert.equal(parseKeyInfo(body), undefined, JSON.stringify(body));
});

test('no such call (404), an unknown answer, a refused key or no connection: hidden, even after a good answer', async () => {
  const cases = [
    [[404, { error: { code: 404 } }], MISSING_MS], [[200, '<html>'], UNREADABLE_MS], [{ data: {} }, UNREADABLE_MS],
    [[401, {}], TTL_MS], [[403, {}], TTL_MS], [[500, {}], TTL_MS], [[302, '', { location: 'https://elsewhere.example' }], TTL_MS], [new Error('ECONNREFUSED'), TTL_MS],
  ];
  for (const [answer, wait] of cases) {
    const { at, get } = reader(personal());
    assert.equal((await get()).state, 'ok');
    at.now += TTL_MS;
    at.answer = answer;
    assert.deepEqual(await get(), { state: 'hidden', nextMs: wait }, String(answer));
    at.now += wait - 1;
    await get();
    assert.equal(at.asked.length, 2, 'and not asked again before its time');
    at.now += 1;
    at.answer = personal();
    assert.equal((await get()).state, 'ok', 'shown again once it answers');
  }
});

test('503 and 429 keep the last figures, marked stale, and wait as long as asked', async () => {
  const busy = (status, after) => [status, { error: { metadata: { error_class: 'billing_unavailable' } } }, after ? { 'retry-after': after } : {}];
  for (const [answer, wait] of [[busy(503, '1'), BUSY_MS], [busy(503), BUSY_MS], [busy(429, '45'), 45_000], [busy(503, '999999'), MISSING_MS]]) {
    const { at, get } = reader(personal());
    const good = await get();
    at.now += TTL_MS;
    at.answer = answer;
    assert.deepEqual(await get(), { state: 'stale', info: good.info, nextMs: wait });
  }
  const first = reader(busy(503, '1'));
  assert.equal((await first.get()).state, 'hidden', 'nothing read before: nothing to show, and no 0');
  // A 404 in between: those figures are gone, not brought back by a later 503.
  const { at, get } = reader(personal());
  await get();
  at.now += TTL_MS; at.answer = [404, {}]; await get();
  at.now += MISSING_MS; at.answer = busy(503, '1');
  assert.equal((await get()).state, 'hidden');
});

test('asked once a minute at most, once for callers at the same time, and at once for another key or address', async () => {
  const { at, get } = reader(personal());
  await Promise.all([get(), get(), get()]);
  at.now += TTL_MS - 1;
  assert.equal((await get()).nextMs, 1000);
  assert.equal(at.asked.length, 1);
  at.now += 1;
  await get();
  assert.equal(at.asked.length, 2);
  at.answer = [503, {}];
  assert.equal((await get('mgk_made_up_key_0002')).state, 'hidden', 'the figures of the key before are never shown for this one');
  assert.equal(at.asked.length, 3);
  await get('mgk_made_up_key_0002', { ...site, baseURL: 'https://other.example' });
  assert.equal(at.asked[3].url, 'https://other.example/v1/key');
});

test('inside the plugin: read with the stored key, never logged or written to disk', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'modelgo-key-info-'));
  const before = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  let reply = [200, personal()];
  const seen = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/key') seen.push(req.headers);
    const [status, body] = req.url === '/v1/key' ? reply : [404, {}];
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); server.closeAllConnections(); if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before; rmSync(home, { recursive: true, force: true }); });
  const config = { sites: { modelgo: { baseURL: `http://127.0.0.1:${server.address().port}` } }, pricing: { enabled: false } };

  const plugin = startPlugin({ key: KEY, config });
  const ok = await plugin.call('balance');
  assert.deepEqual([ok.value.state, ok.value.info.name], ['ok', 'Demo IDE key']);
  assert.equal(seen[0].authorization, `Bearer ${KEY}`);
  const none = await startPlugin({ config }).call('balance');
  assert.deepEqual([none.value, seen.length], [{ state: 'hidden' }, 1], 'no key, nothing asked');
  reply = [500, { error: { message: `bad key ${KEY}` } }];
  const failing = startPlugin({ key: KEY, config });
  const failed = await failing.call('balance');
  assert.deepEqual([failed.ok, failed.value.state], [true, 'hidden']);
  for (const p of [plugin, failing]) assert.deepEqual(p.warnings.filter((line) => /v1\/key|mgk_/.test(line)), []);
  assert.doesNotMatch(ok.raw + failed.raw, /mgk_/);
  for (const name of readdirSync(home, { recursive: true })) {
    const file = path.join(home, name);
    if (statSync(file).isFile()) assert.doesNotMatch(readFileSync(file, 'utf8'), /made_up_key|Demo IDE key|88\.1/, name);
  }
});

test('an image refused for the balance says to top up; one refused for a budget does not', async () => {
  const say = async (errorClass) => {
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'no', metadata: { error_class: errorClass } } }), { status: 402 });
    const error = await fetchJson('https://gateway.example/v1/images/generations', { fetchImpl, body: {} }).catch((e) => e);
    assert.equal(error.errorClass, errorClass);
    return explainImageError(error, { model: 'm', protocol: 'openai_images' });
  };
  assert.match(await say('billing_insufficient'), /account balance is too low/);
  assert.doesNotMatch(await say('workspace_budget_limit_reached'), /balance is too low/);
});
