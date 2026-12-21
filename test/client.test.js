import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadClient } from './support/browser.js';

const PAGE = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const TOOL = 'tool.call.toolview#modelgo_generate_image';
const TAIL = 'conversation.chat.turnTail#@model-go/dsh-modelgo-provider';
const LANGS = ['zh', 'en'];
const FILE = 'modelgo-20261217-120000-a1b2c3-1.png';

const model = (id, more = {}) => ({ id, defaultName: id, name: '', shown: true, recommended: false, image: false, contextWindow: 200000, ...more });
const host = (over = {}) => {
  const answers = {
    models: { models: [model('a', { recommended: true }), model('b'), model('c')], showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: ['gpt-image-2'], unread: 0 },
    ...over,
  };
  return async (name) => (answers[name]?.refuse ? { ok: false, error: answers[name].refuse } : { ok: true, value: answers[name] ?? {} });
};
const open = async (options) => { const client = loadClient(options); const page = client.mount(PAGE, { view: 'page' }); await page.settle(); return { ...client, page }; };
const within = (node, test) => [node.children].flat(Infinity).filter((n) => n && typeof n === 'object').flatMap((n) => [...(test(n) ? [n] : []), ...within(n, test)]);
const panel = (page, id) => page.find((n) => n.props.id === `mgo-panel-${id}`)[0];
const switchFor = (page, id) => page.find((n) => n.props.id === `mgo-show-${id}`)[0];
const button = (page, label) => page.find((n, text) => n.type === 'button' && label.test(text))[0];

test('both languages say the same things', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const keys = (name) => [...source.match(new RegExp(`const ${name} = \\{\\n([\\s\\S]*?)\\n    \\};`))[1].matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]);
  assert.ok(keys('ZH').length > 60);
  assert.deepEqual(keys('ZH'), keys('EN'));
});

test('the page is the key and four tabs; without the plugin\'s own calls it is the key alone', async () => {
  for (const [lang, labels] of [['zh', ['模型', '生图', '费用', '自检']], ['en', ['Models', 'Images', 'Costs', 'Self-check']]]) {
    const { page } = await open({ lang, answer: host() });
    const tabs = page.find((n) => n.props.role === 'tab');
    assert.deepEqual(tabs.map((n) => n.children.join('')), labels);
    assert.deepEqual(tabs.map((n) => n.props.tabIndex), [0, -1, -1, -1]);
    for (const tab of tabs) assert.equal(page.find((n) => n.props.id === tab.props['aria-controls'])[0].props['aria-labelledby'], tab.props.id);
    const bare = await open({ lang, services: [] });
    assert.equal(bare.page.find((n) => n.props.role === 'tab').length, 0, lang);
    assert.equal(bare.page.find((n) => n.props.className === 'mgo-hero').length, 1, lang);
  }
});

test('tabs follow the arrow keys', async () => {
  const { page } = await open({ answer: host() });
  const selected = () => page.find((n) => n.props['aria-selected'] === true)[0].children.join('');
  const press = async (key) => { page.find((n) => n.props.role === 'tablist')[0].props.onKeyDown({ key, preventDefault() {} }); await page.settle(); };
  await press('ArrowRight');
  assert.equal(selected(), 'Images');
  assert.deepEqual(['models', 'image', 'cost', 'check'].map((id) => panel(page, id).props.hidden), [true, false, true, true]);
  await press('End');
  await press('ArrowRight');
  assert.equal(selected(), 'Models');
});

test('the key field shows while there is no key, and behind a button once there is one', async () => {
  const none = await open({ lang: 'zh', answer: host(), discover: async () => ({ ok: false, error: { message: 'MISSING_CREDENTIAL' } }) });
  assert.equal(none.page.find((n) => n.props.id === 'mgo-key').length, 1);
  assert.match(none.page.text(), /粘贴密钥，开始使用/);

  const set = await open({ lang: 'zh', answer: host() });
  assert.equal(set.page.find((n) => n.props.id === 'mgo-key').length, 0);
  button(set.page, /^更换密钥$/).props.onClick();
  await set.page.settle();
  assert.equal(set.page.find((n) => n.props.id === 'mgo-key').length, 1);
  for (const label of [/^验证并保存$/, /^移除$/, /^取消$/]) assert.ok(button(set.page, label), String(label));

  const refused = await open({ lang: 'zh', answer: host(), discover: async () => ({ ok: false, error: { message: 'HTTP 401' } }) });
  assert.match(refused.page.text(), /异常/);
  assert.equal(refused.page.find((n) => n.props.id === 'mgo-key').length, 1, 'a refused key can be replaced right away');

  const offline = await open({ lang: 'zh', answer: host(), discover: async () => ({ ok: false, error: { message: 'timed out' } }) });
  assert.match(offline.page.text(), /无法连接 ModelGo/);
  assert.doesNotMatch(offline.page.text(), /密钥没有保存/, 'nothing was being saved');
});

test('every model has a mark, and one nobody here knows is still listed', async () => {
  const ids = ['claude-opus-5.5', 'gpt-6.2-sol', 'gemini-3.7-flash', 'deepseek-v4-pro', 'qwen4-max', 'glm-5.3', 'kimi-k3.1-pro', 'grok-4.7', 'doubao-seed-2.1-pro', 'MiniMax-M3', 'minimax-m3', 'mimo-v2-6-pro', 'step-5-preview', 'amazon.ergo-1.0', 'jev-1.14.0'];
  const { page } = await open({ lang: 'zh', answer: host({ models: { models: ids.map((id) => model(id, { image: true })), showNew: true, untouched: true, pinned: 0, writable: true } }) });
  // A filter unfolds every series it finds.
  button(page, /^可看图$/).props.onClick();
  await page.settle();
  for (const id of ids) {
    const [row] = page.find((n) => /^mgo-item/.test(n.props.className ?? '') && within(n, (x) => x.props.id === `mgo-show-${id}`).length);
    assert.ok(row, `${id} is not listed`);
    const [mark] = within(row, (n) => /^mgo-logo/.test(n.props.className ?? ''));
    const [image] = within(mark, (n) => n.type === 'img');
    if (id.startsWith('jev')) assert.equal(mark.children.join(''), 'J');
    else assert.match(decodeURIComponent(image.props.src), /^data:image\/svg\+xml,<svg [^>]*xmlns=.*<\/svg>$/, id);
  }
  assert.match(page.text(), /阶跃星辰 显示 1 \/ 1/);
  assert.match(page.text(), /其他 显示 1 \/ 1/);
});

test('a series is switched as a whole, and only what the filter shows', async () => {
  const models = [model('claude-a', { image: true }), model('claude-b'), model('gpt-a')];
  const { page } = await open({ lang: 'zh', answer: host({ models: { models, showNew: true, untouched: true, pinned: 0, writable: true } }) });
  const all = () => page.find((n) => n.props.id === 'mgo-all-claude')[0];
  all().props.onChange();
  await page.settle();
  assert.match(page.text(), /Claude 显示 0 \/ 2/);
  assert.match(page.text(), /有 2 处修改未保存/);
  button(page, /^可看图$/).props.onClick();
  await page.settle();
  all().props.onChange();
  await page.settle();
  button(page, /^全部$/).props.onClick();
  await page.settle();
  assert.deepEqual(['claude-a', 'claude-b'].map((id) => switchFor(page, id).props.checked), [true, false]);
  assert.equal(all().props.checked, false);
});

test('the charge is stated beside both switches, which start off', async () => {
  for (const [lang, fee, short] of [['zh', /每生成一张图，都按 ModelGo 的价格从你的账户扣费/, /每张都扣费/], ['en', /every image is charged to your account at ModelGo prices/, /each one is charged/]]) {
    const { page, calls } = await open({ lang, answer: host() });
    const switches = () => page.find((n) => n.props.role === 'switch' && /^mgo-image/.test(n.props['aria-describedby'] ?? ''));
    assert.equal(switches().length, 2);
    for (const [i, said] of [short, fee].entries()) {
      assert.equal(switches()[i].props.checked, false);
      assert.match(page.find((n) => n.props.id === switches()[i].props['aria-describedby'])[0].children.join(''), said);
    }
    switches()[0].props.onChange({ target: { checked: true } });
    await page.settle();
    assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveImage').payload, { enabled: true, model: 'gpt-image-2' });
    assert.equal(panel(page, 'image').props.hidden, false, 'turning it on at the top leads to the full notice and the model');
  }
});

test('the switch can be turned off while the site is unreachable, and is absent without a tool registry', async () => {
  const off = await open({ answer: host({ image: { available: true, enabled: true, model: 'gpt-image-2', dir: '/images', models: [], problem: { code: 'UNREACHABLE', message: 'fetch failed' } } }) });
  const [toggle] = within(panel(off.page, 'image'), (n) => n.props.role === 'switch');
  assert.equal(toggle.props.disabled, false);
  assert.match(off.page.text(), /fetch failed/);
  const none = await open({ answer: host({ image: { available: false, enabled: false, model: '', dir: '', models: [] } }) });
  assert.equal(panel(none.page, 'image'), undefined);
  assert.doesNotMatch(none.page.text(), /each one is charged/);
});

test('only what the user changed is saved, and what happens to new models is spelled out', async () => {
  const { page, calls } = await open({ lang: 'zh', answer: host() });
  assert.match(page.text(), /站点新上的模型 自动显示 站点上新后，直接出现在选择器里。 先不显示 留在这个列表里，等你打开后才出现。/);
  assert.equal(button(page, /^保存$/), undefined, 'nothing to save yet');
  button(page, /^只留推荐$/).props.onClick();
  await page.settle();
  assert.match(page.text(), /显示 1 \/ 3/);
  button(page, /^保存$/).props.onClick();
  await page.settle();
  assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveModels').payload, { shown: ['a'], names: {}, showNew: true });
});

test('restoring defaults waits for the save like any other change', async () => {
  const models = [model('a', { name: 'Mine' }), model('b', { shown: false })];
  const { page, calls } = await open({ lang: 'zh', answer: host({ models: { models, showNew: false, untouched: false, pinned: 0, writable: true } }) });
  button(page, /^恢复默认$/).props.onClick();
  await page.settle();
  assert.equal(calls.filter((c) => c.method === 'modelgo.saveModels').length, 0);
  assert.match(page.text(), /有 3 处修改未保存/);
  button(page, /^放弃$/).props.onClick();
  await page.settle();
  assert.equal(button(page, /^保存$/), undefined);
  button(page, /^恢复默认$/).props.onClick();
  await page.settle();
  button(page, /^保存$/).props.onClick();
  await page.settle();
  assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveModels').payload, { reset: true });
});

test('nothing can be edited where the configuration is read-only', async () => {
  const { page } = await open({ lang: 'zh', answer: host({ models: { models: [model('claude-a')], showNew: true, untouched: true, pinned: 0, writable: false } }) });
  assert.match(page.text(), /不允许在这里修改配置/);
  assert.equal(switchFor(page, 'claude-a').props.disabled, true);
});

test('a list in the config file is explained, and the choice for new models goes away', async () => {
  const pinned = { models: [model('a')], showNew: true, untouched: true, pinned: 1, writable: true };
  const { page } = await open({ lang: 'zh', answer: host({ models: pinned }) });
  assert.match(page.text(), /sites\.modelgo\.models 指定了 1 个模型/);
  assert.equal(page.find((n) => n.props.name === 'mgo-new-models').length, 0);
});

test('every self-check result has its own explanation, and every problem a next step', async () => {
  const results = {
    dsh: { OK: 'ok', UNSUPPORTED: 'fail', UNKNOWN: 'warn' },
    site: { OK: 'ok', TIMEOUT: 'fail', UNREACHABLE: 'fail', REDIRECT: 'fail', SERVER: 'fail', HTTP: 'fail' },
    key: { OK: 'ok', MISSING_CREDENTIAL: 'fail', INVALID_CREDENTIAL: 'fail', NOT_MODELGO: 'fail', REJECTED: 'fail', UNVERIFIED: 'skip' },
    models: { OK: 'ok', NONE: 'fail', ALL_HIDDEN: 'warn', PINNED_MISSING: 'warn', UNREADABLE: 'fail', NEEDS_KEY: 'skip' },
    protocols: { OK: 'ok', SOME_UNREAD: 'warn', UNREADABLE: 'fail', NEEDS_MODELS: 'skip' },
    image: { OK: 'ok', OFF: 'off', NO_MODEL: 'warn', MODEL_GONE: 'fail', UNREADABLE: 'fail', NEEDS_KEY: 'skip' },
  };
  // Every code the Host can name is in the table above.
  const source = fs.readFileSync(new URL('../lib/diagnose.js', import.meta.url), 'utf8');
  for (const [, id, rest] of source.matchAll(/add\('(\w+)', (.*)/g)) for (const [, code] of rest.matchAll(/'([A-Z_]{2,})'/g)) if (!['AUTH', 'RATE_LIMIT'].includes(code)) assert.ok(results[id][code], `${id} ${code}`);

  const data = { version: '0.3.0', from: '0.2.1', below: '0.4.0', origin: 'https://api.modelgo.ai', ms: 5, status: 500, source: 'dsh', chat: 3, shown: 2, missing: ['x'], chatCompletions: 2, messages: 1, responses: 0, unread: ['y'], probe: 'a', model: 'gpt-image-2' };
  for (const lang of LANGS) {
    for (const [id, codes] of Object.entries(results)) {
      for (const [code, status] of Object.entries(codes)) {
        const { page } = await open({ lang, answer: host({ diagnose: { checks: [{ id, status, code, data }], text: 'report' } }) });
        button(page, lang === 'zh' ? /^开始自检$/ : /^Run self-check$/).props.onClick();
        await page.settle();
        const [row] = page.find((n) => /^mgo-check /.test(n.props.className ?? ''));
        const said = row.children[1].children.filter(Boolean).map((n) => n.children.join(''));
        assert.ok(said[1] && !said.join().includes('undefined') && said[1] !== code, `${lang} ${id} ${code}: ${said}`);
        if (status === 'fail' || status === 'warn') assert.ok(said[2], `${lang} ${id} ${code} has no next step`);
      }
    }
  }
});

const result = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
const SAVED = `Generated 1 image.\n- /images/${FILE} (768x512, 5 KB)`;

test('models a self-check finds show up at once, but never over an edit in progress', async () => {
  for (const editing of [false, true]) {
    const list = ['a', 'b'];
    const answer = async (name) => host({ diagnose: { checks: [], text: 'report' }, models: { models: list.map((id) => model(id)), showNew: true, untouched: true, pinned: 0, writable: true } })(name);
    const { page } = await open({ answer });
    if (editing) { switchFor(page, 'a').props.onChange({ target: { checked: false } }); await page.settle(); }
    list.push('c');
    button(page, /^Run self-check$/).props.onClick();
    await page.settle();
    assert.equal(page.find((n) => /^mgo-show-/.test(n.props.id ?? '')).length, editing ? 2 : 3);
    assert.equal(switchFor(page, 'a').props.checked, !editing);
  }
});

test('the tool view shows the picture, the failure, or that it is being drawn', async () => {
  const client = loadClient();
  const view = async (block) => { const v = client.mount(TOOL, { block }); await v.settle(); return v; };
  assert.match((await view({ argsRaw: '{}' })).text(), /is generating an image/);
  const done = await view(result(SAVED));
  assert.equal(done.find((n) => n.type === 'img')[0].props.src, `http://dsh.local/api/modelgo.file?name=${FILE}`);
  const failed = await view(result('Error: ModelGo refused: size', true));
  assert.match(failed.text(), /could not generate the image ModelGo refused: size/);
  assert.equal(failed.find((n) => n.type === 'img').length, 0);
});

test('pictures of a finished turn stay under its reply', async () => {
  const client = loadClient();
  const [definition] = client.definitions;
  const events = [
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'tool/call', data: { turn: 2, callId: 'x', name: 'read' } },
    { type: 'tool/result', surfaceOp: 'append', data: { turn: 2, message: { source: { callId: 'x' }, content: result(SAVED).content } } },
    { type: 'tool/call', data: { turn: 2, callId: 'y', name: 'modelgo_generate_image' } },
    { type: 'tool/result', surfaceOp: 'append', data: { turn: 2, message: { source: { callId: 'y' }, content: result(SAVED).content } } },
  ];
  let state;
  for (const event of events) {
    const match = definition.match(event);
    if (!match) continue;
    assert.equal(match.id, '2');
    state = match.role === 'start' ? definition.start({}, { event }) : definition.update({ state }, { event });
  }
  const location = definition.buildLocationData({ state }, 'turn', null);
  assert.equal(location.value.length, 1, 'another tool\'s output that looks alike is not drawn');
  assert.equal(definition.buildLocationData({ state }, 'turn', location), location);
  const tail = client.mount(TAIL, { turn: { data: new Map([[location.key, location.value]]) } });
  await tail.settle();
  assert.equal(tail.find((n) => n.type === 'img').length, 1);
  const none = client.mount(TAIL, { turn: { data: new Map() } });
  await none.settle();
  assert.equal(none.text(), '');
});

// ------------------------------------------------------------------ costs
const { CATALOG } = await import('../scripts/mock-gateway.mjs');
const { parseCatalog, estimateCall } = await import('../lib/pricing.js');
const TABLE = (() => { const { prices } = parseCatalog(CATALOG); return { enabled: true, url: 'http://mock/api/v1/catalog/models', fetchedAt: 1_766_000_000_000, currency: 'USD', prices, unpriced: [{ id: 'gpt-image-2', reason: 'per_call' }, { id: 'odd-one', reason: 'unlisted' }], keyed: true }; })();

test('the Costs tab says the figures are list-price estimates, in both languages', async () => {
  for (const [lang, note, reason] of [['zh', /费用按官网标价估算，不含专属折扣，实际以账单为准/, /按次计费/], ['en', /estimated at the list prices .* leave out any account-specific discount\. Your bill is what counts/, /Billed per call/]]) {
    const { page } = await open({ lang, answer: host({ pricing: TABLE }) });
    const text = within(panel(page, 'cost'), () => true).length && page.text();
    assert.match(text, note, lang);
    assert.match(text, reason, lang);
    assert.match(text, /70%/, lang);
    assert.match(text, /feedback@modelgo\.com/, lang);
    assert.match(text, /long-context-demo/, `${lang}: banded models are listed`);
    assert.match(text, /Asia\/Shanghai/, `${lang}: the time zone of peak hours is named`);
  }
  const off = await open({ answer: host({ pricing: { enabled: false } }) });
  assert.match(off.page.text(), /switched off/);
});

test('a model row shows its list price per million tokens', async () => {
  const { page } = await open({ answer: host({ models: { models: [model('gpt-5', { price: TABLE.prices['gpt-5'] }), model('b')], showNew: true, untouched: true, pinned: 0, writable: true } }) });
  const cells = page.find((n) => n.props.className === 'mgo-price');
  assert.deepEqual(cells.map((n) => n.children.join('')), ['$1.25 / $10']);
  assert.match(cells[0].props.title, /cache read \$0\.125/);
});

test('under each turn: its estimated cost and the conversation\'s so far, priced like the host prices them', async () => {
  const client = loadClient({ answer: host({ pricing: TABLE }) });
  const definition = client.definitions.find((d) => d.kind === 'modelgo-cost');
  const message = (turn, model, time, usage, provider = 'modelgo') => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider, model } }, usage } });
  const peakTime = Date.parse('2026-12-21T02:00:00Z');
  const offTime = Date.parse('2026-12-21T05:00:00Z');
  const calls = {
    1: [message(1, 'gpt-5', offTime, { inputTokens: 1200, cacheReadTokens: 800, outputTokens: 300 })],
    2: [
      message(2, 'peak-demo', peakTime, { inputTokens: 50_000, outputTokens: 2_000 }),
      message(2, 'long-context-demo', offTime, { inputTokens: 130_000, outputTokens: 1_000 }),
      message(2, 'odd-one', offTime, { inputTokens: 10, outputTokens: 10 }),
      message(2, 'other-vendor-model', offTime, { inputTokens: 10, outputTokens: 10 }, 'openai'),
    ],
  };
  let previous;
  const states = {};
  for (const turn of [1, 2]) {
    let state;
    for (const event of [{ type: 'turn/start', data: { turn } }, ...calls[turn]]) {
      const match = definition.match(event);
      if (!match) continue;
      state = match.role === 'start' ? definition.start({}, { event }, { previous: () => previous }) : definition.update({ state }, { event });
    }
    states[turn] = state;
    previous = { state };
  }
  assert.equal(states[2].calls.length, 3, 'another provider\'s calls are not ModelGo\'s to price');
  const location = definition.buildLocationData({ state: states[2] }, 'turn', null);
  assert.equal(definition.buildLocationData({ state: states[2] }, 'turn', location), location);

  const host$ = (model, event) => estimateCall(TABLE.prices[model], event.data.usage, event.time).cost;
  const turn1 = host$('gpt-5', calls[1][0]);
  const turn2 = host$('peak-demo', calls[2][0]) + host$('long-context-demo', calls[2][1]);
  const tail = client.mount(TAIL, { turn: { data: new Map([[location.key, location.value]]) } });
  await tail.settle();
  const text = tail.text();
  assert.match(text, new RegExp(`This turn \\$${turn2.toFixed(4)}`));
  assert.match(text, new RegExp(`Conversation \\$${(turn1 + turn2).toFixed(4)}`));
  assert.match(text, /1 call without a price/);
  assert.ok(tail.find((n) => typeof n.props.title === 'string' && /Your bill is what counts/.test(n.props.title)).length, 'the note is on the line itself');

  await button(tail, /^Details/).props.onClick();
  await tail.settle();
  const rows = tail.text();
  assert.match(rows, /Peak hours 09:00–12:00 \$/);
  assert.match(rows, /128K\+/);
  assert.match(rows, /odd-one .* no price/);

  // History that starts mid-conversation says so instead of passing for the whole.
  const partial = definition.start({}, { event: { type: 'turn/start', data: { turn: 7 } } }, { previous: () => undefined });
  const later = definition.update({ state: partial }, { event: calls[1][0] });
  const cut = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', later]]) } });
  await cut.settle();
  assert.match(cut.text(), /Loaded part/);
});

const ENTRY = 'sidebar.panellist#modelgo-usage';
const USAGE = 'main#modelgo-usage';
const ticks = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((done) => setImmediate(done)); };

test('the sidebar has a "ModelGo usage" entry that opens the Costs tab in the main column', async () => {
  for (const [lang, label, tab] of [['zh', 'ModelGo 用量', '费用'], ['en', 'ModelGo usage', 'Costs']]) {
    const client = loadClient({ lang, answer: host({ pricing: TABLE }) });
    await ticks();
    const entry = client.slots.get(ENTRY);
    assert.ok(entry, `${lang}: the entry is registered`);
    assert.equal(entry.options.label(), label);
    assert.ok(client.slots.has(USAGE), `${lang}: so is the panel it opens`);
    const page = client.mount(USAGE);
    await page.settle();
    assert.equal(page.find((n) => n.props['aria-selected'] === true)[0].children.join(''), tab);
    assert.equal(panel(page, 'cost').props.hidden, false);
    assert.match(page.text(), lang === 'zh' ? /费用按官网标价估算/ : /Your bill is what counts/);
  }
});

test('no sidebar entry while cost estimates are off, without the plugin\'s own calls, or on a host without the panel list', async () => {
  const off = loadClient({ answer: host({ pricing: { enabled: false } }) });
  await ticks();
  assert.equal(off.slots.has(ENTRY), false);
  assert.equal(off.slots.has(USAGE), false);

  const bare = loadClient({ answer: host({ pricing: TABLE }), services: [] });
  await ticks();
  assert.equal(bare.slots.has(ENTRY), false);

  // DSH builds that do not declare these slots: nothing is registered and nothing throws.
  const old = loadClient({ answer: host({ pricing: TABLE }), undeclared: ['sidebar.panellist', 'main'] });
  await ticks();
  assert.equal(old.slots.has(ENTRY), false);
  assert.equal(old.slots.has(USAGE), false);
  assert.ok(old.slots.has(PAGE), 'the plugin page is still there');

  const failing = loadClient({ answer: async () => ({ ok: false, error: { code: 'boom', message: 'down' } }) });
  await ticks();
  assert.equal(failing.slots.has(ENTRY), false, 'a host that cannot answer gets no entry');
});
