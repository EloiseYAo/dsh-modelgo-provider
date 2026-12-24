import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './support/browser.js';
import { member, personal } from './support/key-info.js';
import { parseKeyInfo } from '../lib/key-info.js';
import { consoleLinks, resolveSites } from '../lib/sites.js';

const PAGE = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const TAIL = 'conversation.chat.turnTail#@model-go/dsh-modelgo-provider';
const TOOL = 'tool.call.toolview#modelgo_generate_image';
const LINKS = consoleLinks(resolveSites({})[0]);
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); };
const shown = (body, state = 'ok') => ({ state, info: parseKeyInfo(body), nextMs: 60_000 });

/** The plugin page on a Host whose `balance` answers what `funds()` gives. */
const open = async (funds, { lang = 'zh', ...options } = {}) => {
  const answers = { models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true }, image: { available: false, enabled: false, model: '', models: [], unread: 0 }, account: { key: { set: true, masked: 'mgk_ab…a3f9', source: 'dsh' } }, links: LINKS };
  const answer = async (name) => (name === 'balance' ? funds() : { ok: true, value: answers[name] ?? {} });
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
  assert.match(page.text(), /mgk_ab…a3f9 Demo IDE key/);
  assert.match(page.text(), /账户余额 约 \$88\.10/);
  assert.match(page.text(), /这把密钥还能花 约 \$30\.00/);
  assert.match(page.text(), /密钥限额（每天）：约已用 \$12\.34 \/ \$50\.00，剩 \$37\.66/);
  assert.match(page.text(), /空间总预算（每月）：约已用 \$120\.00 \/ \$500\.00/);
  assert.doesNotMatch(page.text(), /所在空间的预算|看不到账户余额/);
  assert.equal(box().props.className, 'mgo-funds');
  const promo = page.find((n) => n.props.className === 'mgo-promo')[0];
  assert.doesNotMatch(JSON.stringify(promo.children), /余额|充值/, 'the banner is left alone');
  const en = await open(ok(shown(personal())), { lang: 'en' });
  assert.match(en.page.text(), /Account balance about \$88\.10/);
});

test('a member or workspace key shows no balance, and says that what is left is not a promise', async () => {
  for (const scope of ['member', 'workspace']) {
    const { page } = await open(ok(shown(member({ key: { name: 'Demo team key', scope } }))));
    assert.match(page.text(), /这把密钥的剩余额度 约 \$35\.00/);
    assert.match(page.text(), /所在空间的预算 没有用完/);
    assert.match(page.text(), /看不到账户余额，余额不足时调用仍会失败/);
    assert.doesNotMatch(page.text(), /账户余额 约|\$0|去充值/);
  }
  const free = await open(ok(shown(member({ limit: null, can_spend: null }))));
  assert.match(free.page.text(), /剩余额度 没有设限额/);
  assert.doesNotMatch(free.page.text(), /\$0|不限/);
});

test('the shared budget: used up is said whatever the key has left, and null is "unknown"', async () => {
  for (const can_spend of ['35', null]) {
    const used = await open(ok(shown(member({ can_spend, shared_budget_exhausted: true }))));
    assert.match(used.page.text(), /所在空间的预算 已用完/);
    assert.match(used.page.text(), /现在的调用会被拦下/);
    const unknown = await open(ok(shown(member({ can_spend, shared_budget_exhausted: null }))));
    assert.match(unknown.page.text(), /所在空间的预算 未知/);
    assert.doesNotMatch(unknown.page.text(), /没有用完|会被拦下/);
  }
  const own = await open(ok(shown(personal({ shared_budget_exhausted: null }))), { lang: 'en' });
  assert.match(own.page.text(), /Workspace budget Unknown/);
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
  assert.match(page.text(), /暂时读不到最新的数字/);
});

test('a low or overdue balance: a line with a button, which is a link; nothing opens by itself', async () => {
  for (const [status, available, said] of [['insufficient', '0', /账户余额不足/], ['arrears', '-3', /账户有欠费/]]) {
    const { page } = await open(ok(shown(personal({ can_spend: '0', balance: { available, currency: 'USD', balance_status: status } }))));
    assert.match(page.text(), said);
    const go = link(page, /^去充值/);
    assert.deepEqual([go.props.href, go.props.target, go.props.className], [LINKS.zh.topup, '_blank', 'mgo-btn primary']);
    assert.match(go.props.href, /utm_content=plugin_topup&/);
  }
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
  const timer = timers.filter((x) => x.ms === nextMs).at(-1);
  client.visible();
  timer.run();
  await page.settle();
  assert.equal(asked(), 1, 'not before its time');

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

  const soon = await open(ok({ ...shown(personal()), nextMs: 1 }));
  await new Promise((done) => setTimeout(done, 5));
  soon.hidden();
  await soon.page.settle();
  assert.equal(soon.asked(), 1, 'due, but out of view: not asked');
  soon.visible();
  await soon.page.settle();
  assert.equal(soon.asked(), 2, 'asked when back in view');
});

// ------------------------------------------------------------- refused calls
/** The gateway's 402 in the wire formats the plugin calls, as DSH keeps it in the turn's failure. */
const wire = (cls, message = 'insufficient billing balance') => [
  `402: ${JSON.stringify({ message, type: 'insufficient_quota', param: null, code: 'insufficient_quota', metadata: { request_id: 'r', error_class: cls } })}`,
  `modelgo API error (402): ${JSON.stringify({ message, metadata: { error_class: cls } })}`,
  `402 ${JSON.stringify({ type: 'error', error: { type: 'billing_error', message, code: 402, metadata: { error_class: cls } }, request_id: 'r' })}`,
];
/** One failed turn through the plugin's own Definitions, as the host folds it, then its tail. */
const failed = async (error, { lang = 'zh', events = [], prompt, fold } = {}) => {
  const sent = [];
  const session = { selectModel: async () => ({ ok: true }), ...(prompt === null ? {} : { prompt: async (request) => { sent.push(request); return prompt?.() ?? { ok: true, value: { accepted: true } }; } }) };
  const turns = [{ type: 'turn/start', data: { turn: 1 } }, ...events];
  const client = loadClient({ lang, session, events: { s1: turns }, fold, answer: async (name) => ({ ok: true, value: name === 'links' ? LINKS : {} }) });
  await settle();
  const definition = client.definitions.find((d) => d.kind === 'modelgo-blocked');
  const start = { event: { type: 'turn/start', data: { turn: 1 } } };
  const end = { event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error } } } };
  assert.deepEqual([{ ...definition.match(start.event) }, { ...definition.match(end.event) }], [{ id: '1', role: 'start' }, { id: '1', role: 'update' }]);
  const state = definition.update({ state: definition.start({}, start) }, end);
  const data = definition.buildLocationData({ state }, 'turn');
  const view = client.mount(TAIL, { sessionId: 's1', turn: { turn: 1, data: new Map(data ? [[data.key, data.value]] : []) } });
  await view.settle();
  return { view, sent, data };
};

test('a call the balance stopped: "Top up" and "Retry", in every wire format and both languages', async () => {
  for (const message of [...wire('billing_insufficient'), '402 insufficient billing balance']) {
    for (const [lang, topup, retry] of [['zh', /^去充值/, /^重试$/], ['en', /^Top up/, /^Try again$/]]) {
      const { view, sent, data } = await failed({ code: 'QUOTA', message }, { lang });
      assert.equal(data.value, 'billing_insufficient', 'the reason only, none of the error\'s text');
      assert.equal(link(view, topup).props.href, LINKS[lang].topupFailed);
      assert.equal(sent.length, 0, 'nothing is sent by itself');
      assert.match(button(view, retry).props.title, /继续|Continue/, 'the button says what it sends');
      button(view, retry).props.onClick();
      button(view, retry).props.onClick();
      await view.settle();
      assert.equal(sent.length, 1, 'one message for two clicks');
      const { requestId, ...request } = structuredClone(sent[0]);
      assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.deepEqual(request, { sessionId: 's1', mode: 'queue', content: [{ type: 'text', text: lang === 'zh' ? '继续' : 'Continue' }] });
    }
  }
});

test('a limit or a budget used up is named, with "Retry" and without "Top up"', async () => {
  const said = { api_key_limit_reached: /密钥的限额已用完/, key_budget_limit_reached: /密钥的预算已用完/, workspace_budget_limit_reached: /所在空间的预算已用完/, member_budget_limit_reached: /成员预算已用完/ };
  for (const [cls, words] of Object.entries(said)) for (const message of wire(cls, 'budget limit reached')) {
    const { view } = await failed({ code: 'QUOTA', message });
    assert.match(view.text(), words);
    assert.equal(link(view, /充值/), undefined, cls);
    assert.ok(button(view, /^重试$/));
  }
});

test('any other failure is left to DSH', async () => {
  const others = [...wire('billing_unavailable'), ...wire('provider_payment_required'), '402: {"message":"Insufficient credits"}', '429 insufficient billing balance', undefined];
  for (const message of others) {
    const { view, data } = await failed({ code: 'QUOTA', message });
    assert.equal(data, null, String(message));
    assert.equal(view.text(), '');
  }
});

test('the notice goes once the conversation went on; a failed retry says what to do; a host without the call has no button', async () => {
  const [message] = wire('billing_insufficient');
  assert.equal((await failed({ message }, { events: [{ type: 'turn/start', data: { turn: 2 } }] })).view.text(), '');
  const { view } = await failed({ message }, { prompt: () => ({ ok: false, error: { code: 'session/agent-busy' } }) });
  button(view, /^重试$/).props.onClick();
  await view.settle();
  assert.match(view.text(), /没能重试，请直接在输入框里再发一次消息/);
  assert.equal(button(view, /^重试$/).props.disabled, false);
  const older = await failed({ message }, { prompt: null, fold: false });
  assert.equal(button(older.view, /重试/), undefined);
  assert.ok(link(older.view, /^去充值/));
});

test('a picture the balance stopped links to top up', async () => {
  const client = loadClient({ lang: 'zh', answer: async (name) => ({ ok: true, value: name === 'links' ? LINKS : {} }) });
  await settle();
  const view = async (text) => { const v = client.mount(TOOL, { block: { isError: true, content: [{ type: 'text', text }] } }); await v.settle(); return v; };
  assert.equal(link(await view('Error: The ModelGo account balance is too low for this image.'), /^去充值/).props.href, LINKS.zh.topupFailed);
  assert.equal(link(await view('Error: ModelGo is limiting requests right now.'), /充值/), undefined);
});
