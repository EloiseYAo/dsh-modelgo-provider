import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './support/browser.js';
import { member, personal } from './support/key-info.js';
import { parseKeyInfo } from '../lib/key-info.js';
import { consoleLinks, resolveSites } from '../lib/sites.js';
import { explainImageError } from '../lib/image-tool.js';
import { Refusals, watched } from '../lib/refusal.js';
import { promptsOnce } from '../lib/panel.js';
import { fetchJson } from '../lib/util.js';
import { startPlugin } from './support/host.js';

const PAGE = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const TAIL = 'conversation.chat.turnTail#@model-go/dsh-modelgo-provider';
const TOOL = 'tool.call.toolview#modelgo_generate_image';
const LINKS = consoleLinks(resolveSites({})[0]);
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); };
const shown = (body, state = 'ok') => ({ rev: 'one', topup: { zh: LINKS.zh.topup, en: LINKS.en.topup }, state, info: parseKeyInfo(body), nextMs: 60_000 });

/** The plugin page on a Host whose `balance` answers what `funds()` gives. */
const open = async (funds, { lang = 'zh', account, links = LINKS, ...options } = {}) => {
  const answers = { models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true }, image: { available: false, enabled: false, model: '', models: [], unread: 0 }, account: { key: { set: true, masked: 'mgk_ab…a3f9', source: 'dsh' }, rev: 'one' }, links };
  const answer = async (name) => (name === 'balance' ? funds() : name === 'account' && account ? account() : { ok: true, value: answers[name] ?? {} });
  const client = loadClient({ lang, answer, ...options });
  await settle();
  const page = client.mount(PAGE, { view: 'page' });
  await page.settle();
  return { ...client, page, box: () => page.find((n) => /^mgo-funds/.test(n.props.className ?? ''))[0], asked: () => client.calls.filter((c) => c.method === 'modelgo.balance').length };
};
const ok = (value) => async () => ({ ok: true, value });
const link = (view, label) => view.find((n, text) => n.type === 'a' && label.test(text))[0];
const button = (view, label) => view.find((n, text) => n.type === 'button' && label.test(text))[0];

test('a personal key: its name, the balance, what it can spend, its limit and budgets', async () => {
  const { page, box } = await open(ok(shown(personal())));
  assert.match(page.text(), /mgk_ab…a3f9/);
  assert.match(page.text(), /密钥名称 Demo IDE key/);
  assert.match(page.text(), /账户余额 ≈ \$88\.10/);
  assert.match(page.text(), /密钥可用额度 ≈ \$30\.00/);
  assert.match(page.text(), /密钥限额（每天） 已用 \$12\.34 \/ \$50\.00 剩余 \$37\.66/);
  assert.match(page.text(), /空间总预算（每月） 已用 \$120\.00 \/ \$500\.00/);
  assert.doesNotMatch(page.text(), /共享预算|无法查看账户余额/);
  assert.equal(box().props.className, 'mgo-funds');
  const promo = page.find((n) => n.props.className === 'mgo-promo')[0];
  assert.doesNotMatch(JSON.stringify(promo.children), /余额|充值/, 'the banner is left alone');
  const en = await open(ok(shown(personal())), { lang: 'en' });
  assert.match(en.page.text(), /Account balance ≈ \$88\.10/);
});

test('personal quota stays in the header even when it matches the balance, with a focusable guardrail explanation', async () => {
  for (const [lang, quota, hint] of [['zh', '密钥可用额度', '安全护栏'], ['en', 'Available key quota', 'Guardrails']]) {
    const value = personal({ limit: null, budgets: [], can_spend: '88.10' });
    const { page } = await open(ok(shown(value)), { lang });
    const hasQuota = (part) => page.find((n, text) => n.props.className === part && text.includes(quota)).length;
    assert.equal(hasQuota('mgo-row mgo-funds-head'), 1);
    assert.equal(hasQuota('mgo-funds-detail'), 0);
    const [info] = page.find((n) => n.props['aria-label'] === quota && n.props.role === 'img');
    assert.equal(info.props.tabIndex, 0);
    assert.equal(page.find((n, text) => n.props.role === 'tooltip' && n.props.id === info.props['aria-describedby'] && text.includes(hint)).length, 1);
  }
});

test('an unlimited personal key has no note on what the quota depends on; one whose quota is not known has', async () => {
  for (const [value, said, notes] of [[personal({ limit: null, budgets: [], can_spend: null }), '不限', 0], [personal({ can_spend: null }), '未知', 1]]) {
    const { page } = await open(ok(shown(value)));
    assert.match(page.text(), new RegExp(`密钥可用额度 ${said}`));
    assert.equal(page.find((n) => n.props.id === 'mgo-key-quota-note').length, notes);
  }
});

test('quota details start collapsed and toggle without a new balance request', async () => {
  const { page, asked } = await open(ok(shown(personal())));
  const toggle = () => button(page, /^额度明细/);
  const detail = () => page.find((n) => n.props.className === 'mgo-funds-detail')[0];
  assert.equal(detail().props.hidden, true);
  assert.equal(toggle().props['aria-expanded'], false);
  for (const expanded of [true, false]) {
    toggle().props.onClick();
    await page.settle();
    assert.equal(toggle().props['aria-expanded'], expanded);
    assert.equal(detail().props.hidden, !expanded);
    if (expanded) {
      assert.match(page.text(), /重置/);
      assert.match(page.text(), /未计入进行中的调用/);
    }
  }
  assert.equal(asked(), 1);
});

test('a member or workspace key shows no balance, and says that what is left is not a promise', async () => {
  for (const scope of ['member', 'workspace']) {
    const { page } = await open(ok(shown(member({ key: { name: 'Demo team key', scope } }))));
    assert.match(page.text(), /密钥可用额度 ≈ \$35\.00/);
    assert.equal(page.find((n, text) => n.props.className === 'mgo-row mgo-funds-head' && text.includes('密钥可用额度')).length, 1);
    assert.equal(page.find((n, text) => n.props.className === 'mgo-funds-detail' && text.includes('密钥可用额度')).length, 0);
    assert.match(page.text(), /共享预算 未用尽/);
    assert.match(page.text(), /无法查看账户余额。余额不足时，调用仍可能失败/);
    assert.doesNotMatch(page.text(), /账户余额 ≈|\$0|去充值/);
  }
  const free = await open(ok(shown(member({ limit: null, can_spend: null }))));
  assert.match(free.page.text(), /密钥可用额度 未设限额/);
  const nothing = await open(ok(shown(personal({ limit: null, budgets: [], can_spend: null }))));
  assert.match(nothing.page.text(), /密钥可用额度 不限/);
  // No amount given beside a limit or a budget: not known, not unlimited.
  for (const body of [personal({ can_spend: null }), personal({ can_spend: null, limit: null }), member({ can_spend: null })]) {
    const { page } = await open(ok(shown(body)));
    assert.match(page.text(), /密钥可用额度 未知/);
    assert.doesNotMatch(page.text(), /不限|未设限额/);
  }
  assert.doesNotMatch(free.page.text(), /\$0|不限/);
});

test('the shared budget: used up is said whatever the key has left, and null is "unknown"', async () => {
  for (const can_spend of ['35', null]) {
    const used = await open(ok(shown(member({ can_spend, shared_budget_exhausted: true }))));
    assert.match(used.page.text(), /共享预算 已用尽/);
    assert.match(used.page.text(), /空间或成员预算已用尽，付费调用已暂停/);
    const unknown = await open(ok(shown(member({ can_spend, shared_budget_exhausted: null }))));
    assert.match(unknown.page.text(), /共享预算 未知/);
    assert.doesNotMatch(unknown.page.text(), /未用尽|已暂停/);
  }
  const own = await open(ok(shown(personal({ shared_budget_exhausted: null }))), { lang: 'en' });
  assert.match(own.page.text(), /Shared budget Unknown/);
});

test('nothing to read: no box, no error and no empty frame', async () => {
  const hidden = [ok({ state: 'hidden', nextMs: 3_600_000 }), ok({}), async () => ({ ok: false, error: { code: 'modelgo/FAILED', message: 'HTTP 404' } }), async () => { throw new Error('gone'); }];
  for (const funds of hidden) {
    const { page, box } = await open(funds);
    assert.equal(box(), undefined);
    assert.doesNotMatch(page.text(), /余额|充值|404|读取失败/);
  }
});

test('stale figures stay, greyed, and say when they are from', async () => {
  const { page, box } = await open(ok(shown(personal(), 'stale')));
  assert.equal(box().props.className, 'mgo-funds stale');
  assert.match(page.text(), /\$88\.10/);
  assert.match(page.text(), /更新失败，当前显示/);
});

test('a low or overdue balance: a line with a button, which is a link; nothing opens by itself', async () => {
  for (const [status, available, said] of [['insufficient', '0', /账户余额不足/], ['arrears', '-3', /账户已欠费/]]) {
    const { page } = await open(ok(shown(personal({ can_spend: '0', balance: { available, currency: 'USD', balance_status: status } }))));
    assert.match(page.text(), said);
    const go = link(page, /^去充值/);
    assert.deepEqual([go.props.href, go.props.target, go.props.className], [LINKS.zh.topup, '_blank', 'mgo-btn primary']);
    assert.match(go.props.href, /utm_content=plugin_topup&/);
  }
});

test('a debt too small to show is said in words', async () => {
  const { page } = await open(ok(shown(personal({ can_spend: '0', limit: { ...personal().data.limit, remaining: '-0.00001' }, balance: { available: '-0.00001', currency: 'USD', balance_status: 'arrears' } }))));
  assert.match(page.text(), /账户余额 欠款不足 \$0\.0001/);
  assert.match(page.text(), /密钥限额（每天） 已用 [^，]* 剩余 \$0 /);
  assert.doesNotMatch(page.text(), /-</);
});

test('not asked on every draw: again when the Host said to, in view only, and when the key changes', async () => {
  const timers = [];
  let body = personal();
  let release;
  const nextMs = 60_000;
  const client = await open(async () => { await release; return { ok: true, value: { ...shown(body), nextMs } }; }, {
    timers: { setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimeout: () => {} },
  });
  const { page, asked } = client;
  for (let i = 0; i < 3; i += 1) await page.settle();
  assert.equal(asked(), 1);
  assert.ok(timers.some((x) => x.ms === nextMs), 'asked again when the Host said to');

  // Another key saved here: the old key's figures go at once, before the new ones are in.
  let open2;
  release = new Promise((done) => { open2 = done; });
  body = member();
  button(page, /^更换密钥$/).props.onClick();
  await page.settle();
  page.find((n) => n.props.id === 'mgo-key')[0].props.onChange({ target: { value: 'mgk_made_up_key_0002' } });
  await page.settle();
  page.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await page.settle();
  assert.equal(asked(), 2);
  assert.doesNotMatch(page.text(), /Demo IDE key|\$88\.10/);
  open2();
  await page.settle();
  assert.match(page.text(), /Demo team key/);

  // The timer itself, once its time has come.
  const at = { now: 1_800_000_000_000 };
  const due = [];
  const soon = await open(ok(shown(personal())), { clock: () => at.now, timers: { setTimeout: (run, ms) => { due.push({ run, ms }); return due.length; }, clearTimeout: () => {} } });
  const fire = async () => { at.now += nextMs; due.filter((x) => x.ms === nextMs).at(-1).run(); await soon.page.settle(); };
  await fire();
  assert.equal(soon.asked(), 2, 'asked when its time came');
  soon.hidden();
  await fire();
  assert.equal(soon.asked(), 2, 'due, but out of view: not asked');
  soon.visible();
  await soon.page.settle();
  assert.equal(soon.asked(), 3, 'asked when back in view');
  // A browser may run a timer a millisecond before its clock says so.
  at.now += nextMs - 1;
  due.filter((x) => x.ms === nextMs).at(-1).run();
  await soon.page.settle();
  assert.equal(soon.asked(), 4, 'a timer that ran a moment early still asks');
});

// ------------------------------------------------------------- refused calls
/** The gateway's refusals in the wire formats the plugin calls, as the SDK renders them. */
const wire = (metadata, { message = 'insufficient billing balance', status = 402 } = {}) => [
  `${status}: ${JSON.stringify({ message, type: 'insufficient_quota', param: null, code: 'insufficient_quota', metadata: { request_id: 'r', ...metadata } })}`,
  `modelgo API error (${status}): ${JSON.stringify({ message, metadata })}`,
  `${status} ${JSON.stringify({ type: 'error', error: { type: 'billing_error', message, code: status, metadata }, request_id: 'r' })}`,
];
const cls = (error_class) => ({ error_class });
/** What the plugin noted, as index.js keeps it, and its answer to the page. */
const refusals = new Refusals();
const refusalFor = (payload, retry = true) => { const by = refusals.of(payload, payload.text); return by ? { by, retry } : {}; };
/** A failure as it leaves the plugin's own adapter: the very same, and noted when it was such a refusal. */
const through = async (failure) => {
  const chunk = { type: 'finish', reason: { kind: 'error', failure } };
  const before = structuredClone(chunk);
  for await (const out of watched([chunk], (message, refusal) => refusals.note({ sessionId: 's1' }, message, refusal))) {
    assert.equal(out, chunk);
    assert.deepEqual(out, before, 'nothing is added to the text');
  }
  return failure;
};
const low = () => through({ code: 'QUOTA', message: wire(cls('billing_insufficient'))[0] });

/** What the plugin's Definitions without a view put on `turn`, over a session's events as DSH folds them. */
const fold = (definitions, events, turn = 1) => {
  const data = new Map();
  events.forEach((raw, i) => {
    const event = { seq: i, ...raw };
    for (const definition of definitions.filter((d) => !d.target)) {
      const match = definition.match(event);
      if (match?.role !== 'start') continue;
      const put = definition.buildLocationData({ state: definition.start({}, { event }, { previous: () => undefined }) }, 'turn', null);
      if (put?.turn === turn) data.set(put.key, put.value);
    }
  });
  return data;
};
const end = (error, turn = 1) => ({ type: 'turn/end', data: { turn, reason: { kind: 'error', error } } });
const spliced = (data) => ({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [], ...data } });
/** One failed turn, drawn from its events. `targets: false` is a host without per-session views. */
const failed = async (error, { lang = 'zh', before = [], events = [], prompt, targets, links = () => LINKS, once, sessionId = 's1', refusal = refusalFor, timers } = {}) => {
  const sent = [];
  const session = { selectModel: async () => ({ ok: true }), ...(prompt === null ? {} : { prompt: async (request) => { sent.push(request); return prompt?.() ?? { ok: true, value: { accepted: true } }; } }) };
  const log = [...before, { type: 'turn/start', data: { turn: 1 } }, end(error), ...events];
  const client = loadClient({ lang, session, events: { [sessionId]: log }, fold: targets, timers, answer: async (name, payload) => ({ ok: true, value: name === 'links' ? links() : name === 'refusal' ? await refusal(payload, once) : {} }) });
  await settle();
  const data = fold(client.definitions, log);
  const mount = async () => { const v = client.mount(TAIL, { sessionId, turn: { turn: 1, data } }); await v.settle(); return v; };
  const view = await mount();
  return { ...client, view, again: mount, sent, noticed: view.find((n) => /mgo-blocked/.test(n.props.className ?? '')).length > 0 };
};
const topup = (view) => link(view, /充值|Top up/);
const retry = (view) => button(view, /^(重试（发一条“继续”）|Try again \(sends "Continue"\))$/);

test('a call the balance stopped: "Top up" and "Retry", which says what it sends, in every wire format and both languages', async () => {
  for (const message of [...wire(cls('billing_insufficient')), ...wire({ app_error_id: 4021 }), ...wire({ ...cls('billing_insufficient'), app_error_id: '4021' })]) {
    for (const lang of ['zh', 'en']) {
      const { view, sent } = await failed(await through({ code: 'QUOTA', message }), { lang });
      assert.equal(topup(view).props.href, LINKS[lang].topupFailed);
      assert.equal(sent.length, 0, 'nothing is sent by itself');
      retry(view).props.onClick();
      retry(view).props.onClick();
      await view.settle();
      assert.equal(sent.length, 1, 'one message for two clicks');
      assert.deepEqual(structuredClone(sent[0]), { requestId: 'modelgo-retry/s1/1/1', sessionId: 's1', mode: 'queue', content: [{ type: 'text', text: lang === 'zh' ? '继续' : 'Continue' }] });
    }
  }
});

test('a limit or a budget used up is named, with "Retry" and without "Top up"', async () => {
  const said = { api_key_limit_reached: [4022, /密钥的限额已用完/], workspace_budget_limit_reached: [4023, /所在空间的预算已用完/], member_budget_limit_reached: [4024, /成员预算已用完/], key_budget_limit_reached: [4025, /密钥的预算已用完/] };
  for (const [name, [app_error_id, words]] of Object.entries(said)) {
    // The sentence of another reason beside it changes nothing.
    for (const message of [...wire(cls(name)), ...wire({ app_error_id }), ...wire({ ...cls(name), app_error_id }), ...wire(cls(name), { message: JSON.stringify({ metadata: cls('billing_insufficient') }) })]) {
      const { view } = await failed(await through({ code: 'QUOTA', status: 402, message }));
      assert.match(view.text(), words, message);
      assert.equal(topup(view), undefined, name);
      assert.ok(retry(view));
    }
  }
});

test('any other failure is left to DSH: nothing is guessed from a sentence, a part of a class, another status or two that disagree', async () => {
  const yes = cls('billing_insufficient');
  const others = [
    ...['billing_insufficient2', 'billing_insufficient_v2', 'billing_insufficient-v2', 'BILLING_INSUFFICIENT', 'x_billing_insufficient', 'billing_unavailable', 'provider_payment_required', 'policy', '', 7, {}].flatMap((name) => wire(cls(name))),
    ...wire({ ...yes, app_error_id: 4023 }), ...wire({ ...yes, app_error_id: 9 }), ...wire({ ...cls('billing_insufficient2'), app_error_id: 4021 }), ...wire({ app_error_id: 4026 }), ...wire({}),
    ...[403, 429, 500, 502, 503].flatMap((status) => wire(yes, { status })),
    ...wire({}, { message: JSON.stringify({ metadata: yes }) }), ...wire(cls('provider_payment_required'), { status: 502, message: '{"error_class":"billing_insufficient"}' }),
    `${wire(yes)[0].slice(0, -1)}... [truncated 9 chars]`, '402 insufficient billing balance', '402: {"message":"Insufficient credits"}', JSON.stringify({ metadata: yes }), undefined,
    `503 upstream error (402): ${JSON.stringify({ metadata: { app_error_id: 4021 } })}`, `402: ${JSON.stringify({ code: 503, metadata: yes })}`,
    ...[[4021], { toString: 1 }, true, ['4021'], 4021.5, '4021 ', '0x0FB5', ''].flatMap((app_error_id) => wire({ app_error_id })),
  ];
  for (const message of others) {
    const { view, noticed } = await failed(message === undefined ? undefined : await through({ code: 'QUOTA', message }));
    assert.equal(noticed, false, String(message));
    assert.equal(view.text(), '');
  }
  // The status DSH kept counts, whatever the text starts with.
  for (const status of [403, 503]) assert.equal((await failed(await through({ status, message: wire(yes)[0] }))).noticed, false);
  assert.equal((await failed(await through({ status: 402, message: JSON.stringify({ metadata: yes }) }))).noticed, true);
});

test('only a failure the plugin noted for that conversation gets the notice: no text of another provider can', async () => {
  const own = wire(cls('billing_insufficient'))[0];
  for (const message of [...wire(cls('billing_insufficient'), { message: 'another provider' }), '[modelgo:billing_insufficient] 402', '[modelgo:billing_insufficient] broken']) assert.equal((await failed({ code: 'QUOTA', status: 402, message })).noticed, false, message);
  const failure = await through({ code: 'QUOTA', message: own });
  assert.equal((await failed(failure)).noticed, true);
  assert.equal((await failed(failure, { sessionId: 's2' })).noticed, false, 'the same words in another conversation');
  assert.equal((await failed({ ...failure, status: 503 })).noticed, false, 'another status');
  assert.equal((await failed(failure, { refusal: () => ({}) })).noticed, false, 'DSH started again: nothing noted');
  assert.equal((await failed(failure, { refusal: () => { throw new Error('connection closed'); } })).noticed, false);
  assert.equal((await failed(failure, { refusal: () => ({ by: 'toString', retry: true }) })).noticed, false);
});

test('what is noted: a digest, never the text; so many and so long, and no longer', () => {
  let now = 0;
  const kept = new Refusals({ now: () => now, max: 3, ttlMs: 100 });
  const text = 'a very particular sentence';
  kept.note({ sessionId: 's' }, text, 'billing_insufficient');
  assert.equal(kept.of({ sessionId: 's' }, text), 'billing_insufficient');
  for (const where of [{ sessionId: 't' }, { callId: 's' }, {}, undefined, { sessionId: 7 }]) assert.equal(kept.of(where, text), undefined);
  assert.doesNotMatch(JSON.stringify([...kept.held]), /particular/);
  now = 100;
  assert.equal(kept.of({ sessionId: 's' }, text), undefined, 'expired');
  for (let i = 0; i < 5; i += 1) kept.note({ sessionId: 's' }, String(i), 'billing_insufficient');
  assert.equal(kept.held.size, 3);
  assert.equal(kept.of({ sessionId: 's' }, '1'), undefined);
  assert.equal(kept.of({ sessionId: 's' }, '4'), 'billing_insufficient');
  for (const [where, said, refusal] of [[{}, 'x', 'billing_insufficient'], [{ sessionId: 's' }, undefined, 'billing_insufficient'], [{ sessionId: 's' }, 'x', 'toString']]) kept.note(where, said, refusal);
  assert.equal(kept.held.size, 3);
});

test('the notice goes once the conversation went on; a failed retry says what to do; a host without the call has no button', async () => {
  assert.equal((await failed(await low(), { events: [{ type: 'turn/start', data: { turn: 2 } }] })).view.text(), '');
  const { view } = await failed(await low(), { prompt: () => ({ ok: false, error: { code: 'session/agent-busy' } }) });
  retry(view).props.onClick();
  await view.settle();
  assert.match(view.text(), /没能确认重试是否发出。可以再点一次“重试”，不会重复发送/);
  assert.equal(retry(view).props.disabled, false);
  const older = await failed(await low(), { prompt: null, targets: false });
  assert.equal(button(older.view, /重试/), undefined);
  assert.match(older.view.text(), /充值后，在输入框里再发一次消息继续/);
  assert.doesNotMatch(older.view.text(), /重试/, 'no word of a button that is not there');
  assert.ok(topup(older.view));
});

test('every retry of one failure is the same request to DSH, also after the answer was lost and on a page opened anew', async () => {
  const { view, again, sent, definitions } = await failed(await low(), { prompt: () => { throw new Error('connection closed'); } });
  for (let i = 0; i < 2; i += 1) { retry(view).props.onClick(); await view.settle(); }
  const reopened = await again();
  retry(reopened).props.onClick();
  await reopened.settle();
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((request) => request.requestId)).size, 1);
  const later = fold(definitions, [end(await low()), end(await low(), 2)], 2).get('modelgo-blocked');
  assert.deepEqual([later.turn, later.seq], [2, 1], 'another failure is another request');
});

test('a retry without an answer, or taken but followed by no turn, does not stay "retrying"', async () => {
  const due = [];
  const timers = { setTimeout: (run, ms) => { due.push({ run, ms }); return due.length; }, clearTimeout: () => {} };
  const later = async (view) => { due.filter((x) => x.ms === 15_000).at(-1).run(); await view.settle(); };
  let answer;
  const none = await failed(await low(), { timers, prompt: () => new Promise((done) => { answer = done; }) });
  retry(none.view).props.onClick();
  await none.view.settle();
  assert.match(none.view.text(), /正在重试/);
  await later(none.view);
  assert.match(none.view.text(), /没能确认重试是否发出。可以再点一次“重试”，不会重复发送/);
  assert.equal(retry(none.view).props.disabled, false);
  retry(none.view).props.onClick();
  await none.view.settle();
  assert.equal(new Set(none.sent.map((request) => request.requestId)).size, 1, 'the same request again');
  assert.equal(none.sent.length, 2);
  answer({ ok: true, value: { accepted: true } });
  await none.view.settle();
  await later(none.view);
  for (const [lang, words] of [['zh', /已经收到“继续”，但没有开始新的一轮.*自己发一条消息/], ['en', /started no new turn.*send a message yourself/]]) {
    const { view, sent } = await failed(await low(), { timers, lang });
    retry(view).props.onClick();
    await view.settle();
    await later(view);
    assert.match(view.text(), words);
    assert.doesNotMatch(view.text(), /正在重试|Retrying/);
    assert.equal(retry(view), undefined, 'the same request would do nothing');
    assert.ok(topup(view));
    assert.equal(sent.length, 1);
  }
});

test('no "Retry" on a DSH that could take two requests at the same moment for two', async () => {
  for (const version of ['0.2.1-rc.1', '0.2.1-rc.2', '0.2.1', '0.2.2-alpha.3', '0.2.2-rc.1', undefined, 'x']) assert.equal(promptsOnce(version), false, String(version));
  for (const version of ['0.2.2-rc.2', '0.2.2-rc.5', '0.2.2', '0.2.3-alpha.1', '0.3.0-rc.4', '0.4.0-alpha.1']) assert.equal(promptsOnce(version), true, version);
  const { view } = await failed(await low(), { once: false });
  assert.equal(button(view, /重试/), undefined);
  assert.match(view.text(), /充值后，在输入框里再发一次消息继续/);
  assert.ok(topup(view));
});

test('nothing is sent while a message already waits in the queue', async () => {
  const one = spliced({ inserted: [{ id: 'm1' }] });
  for (const options of [{ before: [one] }, { events: [one] }, { events: [spliced({ start: 1, inserted: [{ id: 'm2' }] })] }, { events: [spliced({ target: 'next-step', inserted: [{ id: 'm3' }] })] }]) {
    const { view, sent } = await failed(await low(), options);
    assert.equal(retry(view).props.disabled, true);
    assert.match(view.text(), /已有排队中的消息，这里不再发送/);
    retry(view).props.onClick();
    await view.settle();
    assert.equal(sent.length, 0);
  }
  const { view, sent } = await failed(await low(), { before: [one, spliced({ removedCount: 1 })] });
  retry(view).props.onClick();
  await view.settle();
  assert.equal(sent.length, 1, 'the queue is empty again');
});

test('"Top up" goes to the console of the gateway in use, follows a new address, and is left out for a gateway not known', async () => {
  let baseURL = 'https://api.modelgo.com/v1';
  const links = () => JSON.parse(JSON.stringify(consoleLinks(resolveSites({ sites: { modelgo: { baseURL } } })[0])));
  const { view, emit, visible } = await failed(await low(), { links });
  const at = () => { const url = topup(view) && new URL(topup(view).props.href); return url && [url.origin + url.pathname, url.searchParams.get('utm_source'), url.searchParams.get('utm_content')]; };
  assert.deepEqual(at(), ['https://console.modelgo.com/billing', 'dsh-market', 'plugin_topup_failed']);
  baseURL = 'https://api.modelgo.ai';
  emit('settings/document-updated', 'modelgo');
  await view.settle();
  assert.deepEqual(at(), ['https://console.modelgo.ai/billing', 'dsh-market', 'plugin_topup_failed']);
  baseURL = 'https://gateway.example';
  visible();
  await view.settle();
  assert.equal(topup(view), undefined);
  assert.ok(retry(view), 'the rest stays');
  for (const bad of ['https://console.modelgo.com.evil.example/billing', 'http://console.modelgo.com/billing', 'https://modelgo.com/billing', 'https://console.modelgo.com/other', 'https://console.modelgo.com/billing/x', 'https://u@console.modelgo.com/billing', undefined]) {
    assert.equal(topup((await failed(await low(), { links: () => ({ zh: { topupFailed: bad }, en: {} }) })).view), undefined, String(bad));
  }
});

test('a page link is taken only for the console\'s own pages; the other console is for topping up alone', async () => {
  const hrefs = async (over) => {
    const { page } = await open(ok({ rev: 'one', state: 'hidden', nextMs: 60_000 }), { links: { zh: { ...LINKS.zh, console: over }, en: {} } });
    return link(page, /^控制台/).props.href;
  };
  assert.equal(await hrefs('https://console.modelgo.ai/dashboard?x=1'), 'https://console.modelgo.ai/dashboard?x=1');
  for (const bad of ['https://console.modelgo.com/dashboard', 'https://console.modelgo.ai/other', 'https://console.modelgo.ai:444/dashboard', 'http://console.modelgo.ai/dashboard']) assert.equal(await hrefs(bad), 'https://console.modelgo.ai/dashboard?lang=zh', bad);
});

/** A picture asked for through the plugin itself, at a gateway that answers `status` and `error`: what the model reads, and how the page draws it. */
const pictured = async (t, status, error, { callId = 'call-1', shownAs = callId } = {}) => {
  const was = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('/v1/models') ? Response.json({ data: [{ id: 'gpt-image-2', object: 'model', output_modalities: ['image'] }] })
    : String(url).endsWith('/endpoints') ? Response.json({ data: [{ code: 'openai_images' }] })
      : Response.json({ error: { message: 'no', ...error } }, { status }));
  const host = startPlugin({ key: 'mgk_made_up_key_0001', config: { sites: { modelgo: { baseURL: 'https://gateway.example' } }, pricing: { enabled: false }, imageTool: { enabled: true, model: 'gpt-image-2' } } });
  try {
    const said = await [...host.tools.values()][0].execute({ prompt: 'a hill' }, { callId, signal: new AbortController().signal }).then(() => assert.fail('no picture'), (e) => e.message);
    const client = loadClient({ lang: 'zh', answer: async (name, payload) => (name === 'links' ? { ok: true, value: LINKS } : name === 'refusal' ? host.call('refusal', payload) : { ok: true, value: {} }) });
    await settle();
    const view = client.mount(TOOL, { callId: shownAs, block: { callId: shownAs, isError: true, content: [{ type: 'text', text: `Error: ${said}` }] } });
    await view.settle();
    return { said, view };
  } finally { globalThis.fetch = was; host.dispose(); }
};
test('a picture the balance stopped links to top up; one stopped by a budget, or by anything else, does not; the model reads no mark', async (t) => {
  const { said, view } = await pictured(t, 402, { metadata: cls('billing_insufficient') });
  assert.match(said, /^The ModelGo account balance is too low/);
  assert.equal(topup(view).props.href, LINKS.zh.topupFailed);
  assert.match(view.text(), /balance is too low.*充值后，在对话里再说一次要画什么/);
  const others = [[500, { message: 'The ModelGo account balance is too low for this image.' }], [500, { message: '[modelgo:billing_insufficient] x' }], [402, { metadata: cls('workspace_budget_limit_reached') }], [402, { message: 'insufficient billing balance' }], [402, { metadata: { app_error_id: { toString: 1 } } }], [429, {}]];
  for (const [status, error] of others) {
    const other = await pictured(t, status, error);
    assert.doesNotMatch(other.said, status === 500 ? /^\[modelgo/ : /\[modelgo/);
    assert.equal(topup(other.view), undefined, other.said);
    assert.doesNotMatch(other.view.text(), /充值/);
  }
  assert.equal(topup((await pictured(t, 402, { metadata: cls('billing_insufficient') }, { shownAs: 'call-2' })).view), undefined, 'the same words from another call');
});

// ------------------------------------------------- one key's mask, name and figures
/** The page on the real Host code: two keys, a gateway that knows them, and answers a test can hold back. */
const twoKeys = async (t, { nextMs, ...more } = {}) => {
  const A = 'mgk_aaaa_made_up_1111';
  const B = 'mgk_bbbb_made_up_2222';
  const at = { key: 'key' in more ? more.key : A, hold: {} };
  const bodies = { [`Bearer ${A}`]: personal(), [`Bearer ${B}`]: member() };
  const was = globalThis.fetch;
  globalThis.fetch = async (url, { headers }) => {
    if (!String(url).endsWith('/v1/key')) return new Response('{}', { status: 404 });
    if (String(url).startsWith('https://other.example')) return Response.json(member({ key: { name: 'Other site key', scope: 'member' } }));
    if (headers['x-team']) return Response.json(member({ key: { name: 'Other header key', scope: 'member' } }));
    return Response.json(bodies[headers.authorization]);
  };
  const config = (over) => ({ sites: { modelgo: { baseURL: 'https://gateway.example', ...over } }, pricing: { enabled: false } });
  const host = startPlugin({ config: config(), extra: { credentials: { resolve: async () => (at.key ? { value: at.key } : undefined) } } });
  t.after(() => { globalThis.fetch = was; host.dispose(); });
  const relay = (name) => async () => {
    const answer = await host.call(name);
    await at.hold[name];
    if (name === 'balance' && nextMs) answer.value.nextMs = nextMs;
    return answer;
  };
  const client = await open(relay('balance'), { account: relay('account'), ...(more.discover ? { discover: more.discover } : {}) });
  /** The page never shows one key's mask with the other's name or figures. */
  const check = () => {
    const text = client.page.text();
    if (/Demo team key|Other|\$35\.00/.test(text)) assert.doesNotMatch(text, /Demo IDE key|\$88\.10/);
    if (/mgk_aa…1111/.test(text)) assert.doesNotMatch(text, /Demo team key|\$35\.00/);
    if (/mgk_bb…2222/.test(text)) assert.doesNotMatch(text, /Demo IDE key|\$88\.10/);
    return text;
  };
  return { ...client, at, A, B, host, config, check };
};
const held = () => { let release; const promise = new Promise((done) => { release = done; }); return { promise, release }; };

test('another key saved on the page while `account` answers late: no figures under the old mask', async (t) => {
  const { page, at, B, check } = await twoKeys(t);
  assert.match(check(), /mgk_aa…1111.*Demo IDE key/);
  const slow = held();
  at.hold.account = slow.promise;
  button(page, /^更换密钥$/).props.onClick();
  await page.settle();
  page.find((n) => n.props.id === 'mgo-key')[0].props.onChange({ target: { value: B } });
  await page.settle();
  at.key = B;
  page.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await page.settle();
  assert.doesNotMatch(check(), /Demo (IDE|team) key|\$88\.10|\$35\.00/, 'the new figures wait for their own mask');
  slow.release();
  await page.settle();
  assert.match(check(), /mgk_bb…2222.*Demo team key/);
});

test('the key changed in another window: found at the next look, never mixed, and an answer still on its way is dropped', async (t) => {
  const { page, at, B, check, visible, asked: reads } = await twoKeys(t);
  // An old answer about A is still on its way when the key changes.
  const slow = held();
  at.key = B;
  at.hold.account = slow.promise;
  visible();
  await page.settle();
  check();
  slow.release();
  await page.settle();
  assert.match(check(), /mgk_bb…2222.*Demo team key/);
  assert.match(page.text(), /\$35\.00/);
  assert.ok(reads() <= 3, `asked ${reads()} times`);
});

test('the balance answers about another key first: hidden at once, the mask read again', async (t) => {
  const { page, at, B, check, visible, calls } = await twoKeys(t, { nextMs: 1 });
  const mask = () => calls.filter((c) => c.method === 'modelgo.account').length;
  await new Promise((done) => setTimeout(done, 5));
  const before = mask();
  at.key = B;
  const slow = held();
  at.hold.account = slow.promise;
  visible();
  await page.settle();
  assert.doesNotMatch(check(), /Demo (IDE|team) key|\$88\.10|\$35\.00/);
  slow.release();
  await page.settle();
  assert.match(check(), /mgk_bb…2222.*Demo team key/);
  assert.ok(mask() > before);
});

test('the address or a header changed: the figures of the one before go, and are read again', async (t) => {
  const { page, host, config, visible } = await twoKeys(t);
  for (const [over, name] of [[{ baseURL: 'https://other.example' }, /Other site key/], [{ headers: { 'x-team': '2' } }, /Other header key/]]) {
    host.configure(config(over));
    visible();
    await page.settle();
    assert.match(page.text(), name);
    assert.doesNotMatch(page.text(), /Demo IDE key|\$88\.10/);
  }
});

test('answers that never agree are not asked for without end', async () => {
  const { page, asked: reads } = await open(ok({ ...shown(personal()), rev: 'two' }));
  for (let i = 0; i < 5; i += 1) await page.settle();
  assert.doesNotMatch(page.text(), /Demo IDE key|\$88\.10/);
  assert.ok(reads() <= 5, `asked ${reads()} times`);
});

test('a read that failed between the page and the plugin is tried again: a minute later, or when back in view', async () => {
  const timers = [];
  const at = { now: 1_800_000_000_000, broken: false };
  const { page, box, asked: reads, visible } = await open(async () => { if (at.broken) throw new Error('offline'); return { ok: true, value: shown(personal()) }; }, {
    clock: () => at.now, timers: { setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimeout: () => {} },
  });
  const minute = () => { at.now += 60_000; timers.filter((x) => x.ms === 60_000).at(-1).run(); };
  for (const look of [minute, () => { at.now += 60_000; visible(); }]) {
    assert.ok(box());
    at.broken = true;
    minute();
    await page.settle();
    assert.equal(box(), undefined);
    const before = reads();
    await page.settle();
    assert.equal(reads(), before, 'not over and over');
    at.broken = false;
    look();
    await page.settle();
    assert.ok(box(), 'back by itself');
    assert.equal(reads(), before + 1);
  }
});

test('however long the Host says to wait, the page looks again within a minute: the key may be another by then', async () => {
  const timers = [];
  await open(ok({ rev: 'one', state: 'hidden', nextMs: 3_600_000 }), { timers: { setTimeout: (run, ms) => { timers.push(ms); return timers.length; }, clearTimeout: () => {} } });
  assert.ok(timers.includes(60_000));
  assert.ok(!timers.includes(3_600_000));
});

test('DSH says a credential or the settings changed: read again at once, and once more a moment later', async (t) => {
  const { page, at, B, host, config, check, emit, listening } = await twoKeys(t);
  at.key = B;
  emit('credentials/reference-updated', 'MODELGO_API_KEY');
  await page.settle();
  assert.match(check(), /mgk_bb…2222.*Demo team key/);
  host.configure(config({ baseURL: 'https://other.example' }));
  emit('settings/document-updated', 'modelgo');
  await page.settle();
  assert.match(page.text(), /Other site key/);
  assert.equal(listening('settings/document-updated'), 1, 'one listener, however often it was read');
});

test('no key at first, one set elsewhere later: the page finds it by itself, and a key removed elsewhere goes', async (t) => {
  let set = false;
  const { page, at, A, check, emit } = await twoKeys(t, { key: undefined, discover: async () => (set ? { ok: true, value: ['a'] } : { ok: false, error: { message: 'MISSING_CREDENTIAL' } }) });
  assert.match(page.text(), /还没有|未设置/);
  assert.equal(page.find((n) => /^mgo-funds/.test(n.props.className ?? '')).length, 0);
  at.key = A; set = true;
  emit('credentials/reference-updated', 'MODELGO_API_KEY');
  await page.settle();
  assert.match(check(), /mgk_aa…1111.*Demo IDE key/);
  at.key = undefined; set = false;
  emit('credentials/reference-updated', 'MODELGO_API_KEY');
  await page.settle();
  assert.doesNotMatch(page.text(), /mgk_aa…1111|Demo IDE key|\$88\.10/);
});

test('a key revoked while the page is open: checked again at each look, and the connection says so', async () => {
  let revoked = false;
  let checks = 0;
  const { page, emit } = await open(async () => ({ ok: true, value: revoked ? { rev: 'one', state: 'hidden', refused: true, nextMs: 60_000 } : shown(personal()) }), {
    nextMs: 1, discover: async () => { checks += 1; return revoked ? { ok: false, error: { message: 'HTTP 401 unauthorized' } } : { ok: true, value: ['a'] }; },
    clock: (() => { let now = 1_800_000_000_000; return () => (now += 61_000); })(),
  });
  assert.match(page.text(), /连接状态 已连接/);
  const before = checks;
  revoked = true;
  for (let i = 0; i < 3; i += 1) { emit('credentials/reference-updated', 'MODELGO_API_KEY'); await page.settle(); }
  assert.doesNotMatch(page.text(), /连接状态 已连接|\$88\.10/);
  assert.match(page.text(), /连接状态 异常/);
  assert.equal(checks, before + 3, 'once for each look');
});

test('nothing left while the balance is fine: what is used up is named, and topping up is said not to help', async () => {
  const { data } = personal();
  const { page } = await open(ok(shown(personal({ can_spend: '0', budgets: [{ ...data.budgets[0], spent: '500', remaining: '0' }] }))));
  assert.match(page.text(), /空间总预算（每月）已用尽，充值不会增加可用额度/);
  assert.doesNotMatch(page.text(), /密钥限额（每天）已用尽|账户余额不足/);
  assert.ok(link(page, /^去充值/), 'the link beside the balance stays');
  const fine = await open(ok(shown(personal())));
  assert.doesNotMatch(fine.page.text(), /充值不会增加/);
});

test('old figures raise no alarm about now: overdue, too low or used up are said to be from the last read', async () => {
  const cases = [[{ can_spend: '0', balance: { available: '-3', currency: 'USD', balance_status: 'arrears' } }, /账户已欠费/], [{ can_spend: '0', balance: { available: '0', currency: 'USD', balance_status: 'insufficient' } }, /账户余额不足/], [{ shared_budget_exhausted: true }, /预算已用尽/], [{ can_spend: '0' }, /核查额度限制/]];
  for (const [body, words] of cases) for (const state of ['ok', 'stale']) {
    const { page } = await open(ok(shown(personal(body), state)));
    const [notice] = page.find((n, text) => /mgo-notice/.test(n.props.className ?? '') && words.test(text));
    assert.equal(notice.props.className, state === 'stale' ? 'mgo-notice' : 'mgo-notice bad');
    assert.equal(/上次状态 ·/.test(page.text()), state === 'stale');
  }
});

test('over several periods the window slides: its next moment is not called a reset', async () => {
  const { data } = personal();
  const { page } = await open(ok(shown(personal({ budgets: [], limit: { ...data.limit, period: 'week', period_length: 2 } }))));
  assert.match(page.text(), /密钥限额（每 2 周）/);
  assert.doesNotMatch(page.text(), /重置/);
});

test('the figures come after the banner, never in the block above it', async () => {
  const order = async (funds) => { const { page } = await open(funds); return page.find((n) => /^mgo-(hero|promo|funds)( |$)/.test(n.props.className ?? '')).map((n) => n.props.className); };
  assert.deepEqual(await order(ok(shown(personal()))), ['mgo-hero', 'mgo-promo', 'mgo-funds']);
  assert.deepEqual(await order(ok({ rev: 'one', state: 'hidden', nextMs: 60_000 })), ['mgo-hero', 'mgo-promo']);
});

test('words that say no more than is known', async () => {
  const low = await open(ok(shown(personal({ can_spend: null, limit: null, budgets: [], balance: { available: '0.42', currency: 'USD', balance_status: 'insufficient' } }))), { lang: 'en' });
  assert.match(low.page.text(), /The account balance is too low\. Top up/);
  assert.doesNotMatch(low.page.text(), /used up|No limit/);
  for (const [lang, title, not] of [['zh', /密钥名称 Demo team key/, /账户余额与密钥额度/], ['en', /Key name Demo team key/, /Account balance and key quota/]]) {
    const { page, box } = await open(ok(shown(member())), { lang });
    assert.match(page.text(), title);
    assert.doesNotMatch(page.text() + box().props['aria-label'], not);
  }
  const why = await open(ok(shown(personal({ can_spend: '0' }))));
  assert.match(why.page.text(), /密钥可用额度为 \$0，请在控制台核查额度限制/);
  assert.doesNotMatch(why.page.text(), /充值不会增加|已用尽/);
  const { data } = personal();
  const hourly = await open(ok(shown(personal({ budgets: [], limit: { ...data.limit, period: 'hour' } }))));
  assert.match(hourly.page.text(), /密钥限额（每小时）/);
  assert.doesNotMatch(hourly.page.text(), /重置/);
  const over = { ...data.limit, amount: '50', spent: '52', remaining: '-2' };
  assert.match((await open(ok(shown(personal({ limit: over }))))).page.text(), /已用 \$52\.00 \/ \$50\.00 超出 \$2\.00/);
  const en = (await open(ok(shown(personal({ limit: over }))), { lang: 'en' })).page.text();
  assert.match(en, /Used \$52\.00 \/ \$50\.00 \$2\.00 over/);
  assert.doesNotMatch(en, /-\$/);
});

test('told of a change while a read is under way: its answer is dropped, and what is in use now is read', async () => {
  const slow = held();
  let key = 'A';
  const { page, emit, listening } = await open(async () => {
    const now = key;
    if (now === 'A') await slow.promise;
    return { ok: true, value: { ...shown(now === 'A' ? personal() : member()), rev: now } };
  }, { account: async () => ({ ok: true, value: { key: { set: true, masked: `mgk_…${key}`, source: 'dsh' }, rev: key } }) });
  assert.doesNotMatch(page.text(), /Demo/, 'still being read');
  assert.equal(listening('credentials/reference-updated'), 1, 'listening although a read is under way');
  key = 'B';
  emit('credentials/reference-updated', 'MODELGO_API_KEY');
  await page.settle();
  assert.match(page.text(), /mgk_…B.*Demo team key/, 'without waiting for the old read');
  slow.release();
  await page.settle();
  assert.match(page.text(), /mgk_…B.*Demo team key/);
  assert.doesNotMatch(page.text(), /mgk_…A|Demo IDE key|\$88\.10/, 'the late answer changes nothing');
});

test('"Top up" in a conversation follows an address DSH did not tell of, within a minute', async () => {
  let baseURL = 'https://api.modelgo.ai';
  const due = [];
  const { view } = await failed(await low(), { links: () => JSON.parse(JSON.stringify(consoleLinks(resolveSites({ sites: { modelgo: { baseURL } } })[0]))), timers: { setTimeout: (run, ms) => { due.push({ run, ms }); return due.length; }, clearTimeout: () => {} } });
  baseURL = 'https://api.modelgo.com';
  due.filter((x) => x.ms === 60_000).at(-1).run();
  await view.settle();
  assert.match(topup(view).props.href, /^https:\/\/console\.modelgo\.com\/billing\?/);
});

/** The page with a gateway whose two calls answer as `at` says. */
const revocable = async (at) => {
  let checks = 0;
  const client = await open(async () => ({ ok: true, value: at.figures ? shown(personal()) : { rev: 'one', state: 'hidden', ...(at.refused ? { refused: true } : {}), nextMs: 60_000 } }), {
    discover: async () => { checks += 1; return at.models ? { ok: true, value: ['a'] } : { ok: false, error: { message: 'HTTP 401 unauthorized' } }; },
  });
  const look = async () => { client.visible(); await client.page.settle(); return client.page.text(); };
  const form = () => client.page.find((n) => n.props.id === 'mgo-key').length > 0;
  return { ...client, look, form, checks: () => checks };
};

test('a key refused for a while and accepted again: the message, the state and the form it opened go by themselves', async () => {
  for (const figures of [true, false]) {
    const at = { figures: true, models: true };
    const { look, form, page } = await revocable(at);
    Object.assign(at, { figures: false, refused: true, models: false });
    assert.match(await look(), /连接状态 异常.*这个密钥无效/);
    assert.equal(form(), true);
    // The figures may still be refused, or not be there: the key works for models.
    Object.assign(at, { figures, models: true });
    const text = await look();
    assert.doesNotMatch(text, /无效|异常/);
    assert.match(text, /连接状态 已连接/);
    assert.equal(form(), false);
    assert.equal(/\$88\.10/.test(page.text()), figures);
  }
});

test('the form a person opened, or typed into, stays when the key works again', async () => {
  for (const typed of [false, true]) {
    const at = { figures: true, models: true };
    const { look, form, page } = await revocable(at);
    if (!typed) { button(page, /^更换密钥$/).props.onClick(); await page.settle(); }
    Object.assign(at, { figures: false, refused: true, models: false });
    await look();
    if (typed) { page.find((n) => n.props.id === 'mgo-key')[0].props.onChange({ target: { value: 'mgk_half' } }); await page.settle(); }
    Object.assign(at, { figures: true, refused: false, models: true });
    assert.match(await look(), /连接状态 已连接/);
    assert.equal(form(), true);
  }
});

test('refused for the figures only: the key is not called invalid, there are just no figures', async () => {
  const at = { figures: true, models: true };
  const { look, form, checks } = await revocable(at);
  const before = checks();
  Object.assign(at, { figures: false, refused: true });
  for (let i = 0; i < 3; i += 1) {
    const text = await look();
    assert.match(text, /连接状态 已连接/);
    assert.doesNotMatch(text, /无效|\$88\.10/);
    assert.equal(form(), false);
  }
  assert.equal(checks(), before + 1, 'checked once, not at every look');
});

test('room is kept for the figures only when there were some the last time, and only that is remembered', async () => {
  const stored = new Map();
  const localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
  const room = (page) => page.find((n) => n.props.className === 'mgo-funds-room').length;
  const visit = async (value) => {
    const slow = held();
    const { page } = await open(async () => { await slow.promise; return { ok: true, value }; }, { localStorage });
    const before = room(page);
    slow.release();
    await page.settle();
    assert.equal(room(page), 0, 'gone once the answer is in');
    return before;
  };
  const none = { rev: 'one', state: 'hidden', nextMs: 60_000 };
  assert.equal(await visit(shown(personal())), 0, 'never seen any');
  assert.deepEqual([...stored].filter(([key]) => /funds/i.test(key)), [['modelgo.fundsRoom', '1']]);
  assert.equal(await visit(none), 1);
  assert.equal(await visit(none), 0);
  assert.doesNotMatch(JSON.stringify([...stored]), /88|Demo|mgk_/);
});
