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
  assert.equal('resetsAt' in parseKeyInfo(personal({ limit: { ...personal().data.limit, period: 'hour', resets_at: null } })).limit, false, 'a sliding hour has no reset');
});

test('an answer whose fields are not the ones known is no answer', () => {
  const { data } = personal();
  const without = (name) => { const copy = { ...data }; delete copy[name]; return { data: copy }; };
  const wrong = [
    undefined, null, {}, { data: null }, { data: [] }, { object: 'list', data: [] },
    ...['key', 'limit', 'budgets', 'can_spend', 'shared_budget_exhausted', 'currency', 'balance', 'as_of'].map(without),
    personal({ can_spend: 30 }), personal({ can_spend: 'lots' }), personal({ shared_budget_exhausted: 'no' }), personal({ as_of: 'today' }),
    // What a key of that kind does not have, or always has.
    member({ balance: data.balance }), member({ budgets: data.budgets }), member({ key: { name: 'k', scope: 'workspace' }, balance: data.balance }), personal({ balance: null }), personal({ can_spend: '-0.01' }), personal({ key: { name: 'k', scope: 'tenant' } }),
    personal({ limit: { ...data.limit, amount: '-50' } }), personal({ limit: { ...data.limit, spent: '-12' } }), personal({ budgets: [{ ...data.budgets[0], amount: '-1' }] }),
    personal({ limit: { ...data.limit, remaining: null } }), personal({ limit: { ...data.limit, period: 'year' } }), personal({ budgets: [null] }),
    ...['', ' ', null].map((scope) => personal({ key: { name: 'k', scope } })), ...[[], 'x', 1, false].flatMap((bad) => [personal({ balance: bad }), member({ balance: bad }), personal({ limit: bad })]),
    ...['2026-02-31T12:00:00Z', '2026-13-01T00:00:00Z', '0', '2026', '2026-12-21', 'Dec 21 2026', '2026-12-21T08:00:00'].map((as_of) => personal({ as_of })), personal({ limit: { ...data.limit, resets_at: '2026-02-30T00:00:00Z' } }),
    personal({ balance: { ...data.balance, available: null } }), personal({ balance: { ...data.balance, balance_status: 'partial' } }),
  ];
  for (const body of wrong) assert.equal(parseKeyInfo(body), undefined, JSON.stringify(body));
  for (const as_of of ['2028-02-29T12:00:00Z', '2026-12-21T08:00:00.123456789Z', '2026-12-21T16:00:00+08:00']) assert.ok(parseKeyInfo(personal({ as_of })), as_of);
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
    const { rev, ...rest } = await get();
    assert.deepEqual(rest, { state: 'hidden', nextMs: wait, ...(answer[0] === 401 ? { refused: true } : {}) }, String(answer));
    assert.match(rev, /^[0-9a-f]{24}$/);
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
  for (const [answer, wait] of [[busy(503, '1'), BUSY_MS], [busy(503), BUSY_MS], [busy(429, '45'), BUSY_MS], [busy(429, '90'), 90_000], [busy(503, 'soon'), BUSY_MS], [busy(503, '999999'), MISSING_MS]]) {
    const { at, get } = reader(personal());
    const good = await get();
    at.now += TTL_MS;
    at.answer = answer;
    assert.deepEqual(await get(), { rev: good.rev, state: 'stale', info: good.info, nextMs: wait });
  }
  assert.equal(BUSY_MS, TTL_MS, 'no more often than after a good answer');
  const dated = reader(busy(429, new Date(Date.now() + 180_000).toUTCString()));
  const { nextMs } = await dated.get();
  assert.ok(nextMs > 170_000 && nextMs <= 180_000, `a date: ${nextMs}`);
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
  const account = await plugin.call('account');
  assert.equal(account.value.rev, ok.value.rev, 'the mask and the figures say they are about the same key');
  assert.doesNotMatch(account.raw, /made_up/);
  plugin.configure({ ...config, sites: { modelgo: { ...config.sites.modelgo, headers: { 'x-team': '2' } } } });
  assert.notEqual((await plugin.call('account')).value.rev, ok.value.rev, 'other headers, another credential');
  plugin.configure(config);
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

test('a key the gateway repeats is not passed on: not as a name, a budget or an error class', async () => {
  const other = 'sk-not-shaped-like-one-0001';
  for (const key of [KEY, other]) {
    const { get } = reader(personal({ key: { name: `mine ${key}`, scope: 'personal' }, budgets: [{ ...personal().data.budgets[0], scope: key }] }));
    const got = await get(key);
    assert.equal(got.state, 'ok');
    assert.ok(!JSON.stringify(got).includes(key));
  }
  for (const bad of [KEY, 'Billing_Insufficient', '<b>', '', 7, {}]) {
    const error = await fetchJson('https://gateway.example', { apiKey: KEY, fetchImpl: async () => Response.json({ error: { message: `insufficient billing balance ${KEY}`, metadata: { error_class: bad } } }, { status: 402 }) }).catch((e) => e);
    assert.equal(error.refusal, undefined, String(bad));
    assert.ok(!JSON.stringify(error).includes(KEY) && !error.message.includes(KEY));
  }
});

test('an image refused for the balance says to top up; one refused for a budget does not, nor does any other failure', async () => {
  const say = async (error, status = 402) => {
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'no', ...error } }), { status });
    return explainImageError(await fetchJson('https://gateway.example/v1/images/generations', { fetchImpl, body: {} }).catch((e) => e), { model: 'm', protocol: 'openai_images' });
  };
  const cls = (error_class) => ({ metadata: { error_class } });
  for (const error of [cls('billing_insufficient'), { ...cls('billing_insufficient'), details: [{ param: 'model', reason: 'bad' }] }, { metadata: { app_error_id: 4021 } }]) {
    const text = await say(error);
    assert.ok(text.startsWith('The ModelGo account balance is too low'), text);
    assert.match(text, /top up/);
  }
  for (const [name, words] of Object.entries({ api_key_limit_reached: /limit of this ModelGo key/, key_budget_limit_reached: /budget of this ModelGo key/, workspace_budget_limit_reached: /budget of the ModelGo workspace/, member_budget_limit_reached: /member budget/ })) {
    const text = await say(cls(name));
    assert.match(text, words);
    assert.doesNotMatch(text, /top up|balance/);
  }
  for (const text of [await say(cls('provider_payment_required')), await say({}), await say({ message: 'insufficient billing balance' }), await say({ metadata: { error_class: 'billing_insufficient', app_error_id: 4023 } }), await say({ message: `${'The ModelGo account balance is too low'} The ModelGo account balance is too low`, ...cls('billing_insufficient') }, 500)]) {
    assert.ok(!text.startsWith('The ModelGo account balance is too low'), text);
    assert.doesNotMatch(text, /top up/);
  }
});

test('a balance below zero is a debt, and a limit may be overrun: both are read', () => {
  const { data } = personal();
  const info = parseKeyInfo(personal({ can_spend: '0', limit: { ...data.limit, spent: '52', remaining: '-2' }, balance: { available: '-3', currency: 'USD', balance_status: 'arrears' } }));
  assert.deepEqual([info.balance.available, info.limit.remaining], [-3, -2]);
});

test('the same headers in another order or case are the same credential', () => {
  const info = new KeyInfo({ request: () => ({}) });
  const rev = (headers) => info.rev({ baseURL: 'https://gateway.example', headers }, KEY);
  assert.equal(rev({ 'X-Team': 'a', 'x-other': 'b' }), rev({ 'X-OTHER': 'b', 'x-team': 'a' }));
  assert.notEqual(rev({ 'x-team': 'a' }), rev({ 'x-team': 'b' }));
  assert.equal(rev(undefined), rev({}));
});

test('whatever an error body holds, fetchJson throws its own error with the status, and only an integer or digits are a number', async () => {
  const ask = (error, status = 402) => fetchJson('https://gateway.example', { apiKey: KEY, fetchImpl: async () => new Response(typeof error === 'string' ? error : JSON.stringify({ error }), { status }) }).then(() => assert.fail('no error'), (e) => e);
  const odd = [{ toString: 1 }, { valueOf: null, toString: null }, [4021], ['4021'], [[4021]], true, false, 4021.5, ' 4021', '4021x', '', {}, []];
  for (const app_error_id of odd) {
    const error = await ask({ message: 'no', metadata: { app_error_id } });
    assert.deepEqual([error.name, error.status, error.refusal], ['SiteError', 402, undefined], JSON.stringify(app_error_id));
    assert.equal((await ask({ metadata: { app_error_id, error_class: 'billing_insufficient' } })).refusal, 'billing_insufficient', 'as if there were no number');
  }
  for (const app_error_id of [4021, '4021']) assert.equal((await ask({ metadata: { app_error_id } })).refusal, 'billing_insufficient');
  const bodies = [...odd.map((message) => ({ message })), ...odd.map((metadata) => ({ metadata })), ...odd.map((reason) => ({ details: [{ param: 'size', reason, allowed: [reason] }, reason, null] })), { details: [{ param: 'size', allowed: { join: 1 } }] }, ...odd, null, `{"error":{"message":${'['.repeat(50_000)}${']'.repeat(50_000)}}}`, 'null', '[]', '<html>'];
  for (const body of bodies) for (const status of [400, 402, 500]) {
    const error = await ask(body, status);
    assert.deepEqual([error.name, error.status], ['SiteError', status], JSON.stringify(body)?.slice(0, 80));
    assert.equal(typeof explainImageError(error, { model: 'm', protocol: 'openai_images' }), 'string');
  }
});
