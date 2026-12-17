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
const button = (page, label) => page.find((n, text) => n.type === 'button' && label.test(text))[0];

test('both languages say the same things', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const keys = (name) => [...source.match(new RegExp(`const ${name} = \\{\\n([\\s\\S]*?)\\n    \\};`))[1].matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]);
  assert.ok(keys('ZH').length > 60);
  assert.deepEqual(keys('ZH'), keys('EN'));
});

test('the page shows the three parts; without the plugin\'s own calls it is the key field alone', async () => {
  for (const lang of LANGS) {
    const { page } = await open({ lang, answer: host() });
    assert.equal(page.find((n) => n.props.className === 'mgo-section').length, 3, lang);
    const bare = await open({ lang, services: [] });
    assert.equal(bare.page.find((n) => n.props.className === 'mgo-section').length, 0, lang);
    assert.equal(bare.page.find((n) => n.props.className === 'mgo-card').length, 1, lang);
  }
});

test('the charge is stated beside the switch, which starts off', async () => {
  for (const [lang, fee] of [['zh', /每生成一张图，都按 ModelGo 的价格从你的账户扣费/], ['en', /every image is charged to your account at ModelGo prices/]]) {
    const { page, calls } = await open({ lang, answer: host() });
    const [toggle] = page.find((n) => n.props.role === 'switch');
    assert.equal(toggle.props.checked, false);
    assert.match(page.find((n) => n.props.id === toggle.props['aria-describedby'])[0].children.join(''), fee);
    toggle.props.onChange({ target: { checked: true } });
    await page.settle();
    assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveImage').payload, { enabled: true, model: 'gpt-image-2' });
  }
});

test('the switch can be turned off while the site is unreachable, and is absent without a tool registry', async () => {
  const off = await open({ answer: host({ image: { available: true, enabled: true, model: 'gpt-image-2', dir: '/images', models: [], problem: { code: 'UNREACHABLE', message: 'fetch failed' } } }) });
  const [toggle] = off.page.find((n) => n.props.role === 'switch');
  assert.equal(toggle.props.disabled, false);
  assert.match(off.page.text(), /fetch failed/);
  const none = await open({ answer: host({ image: { available: false, enabled: false, model: '', dir: '', models: [] } }) });
  assert.equal(none.page.find((n) => n.props.role === 'switch').length, 0);
});

test('only what the user changed is saved, and what happens to new models is spelled out', async () => {
  const { page, calls } = await open({ lang: 'zh', answer: host() });
  assert.match(page.text(), /站点新上的模型 自动显示 站点上新后，直接出现在选择器里。 先不显示 留在这个列表里，等你勾选后才出现。/);
  assert.equal(button(page, /^保存$/).props.disabled, true);
  button(page, /^只选推荐$/).props.onClick();
  await page.settle();
  assert.match(page.text(), /显示 1 \/ 3/);
  button(page, /^保存$/).props.onClick();
  await page.settle();
  assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveModels').payload, { shown: ['a'], names: {}, showNew: true });
});

test('a list in the config file is explained, and the choice for new models goes away', async () => {
  const pinned = { models: [model('a')], showNew: true, untouched: true, pinned: 1, writable: true };
  const { page } = await open({ lang: 'zh', answer: host({ models: pinned }) });
  assert.match(page.text(), /sites\.modelgo\.models 指定了 1 个模型/);
  assert.equal(page.find((n) => n.props.type === 'radio').length, 0);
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
        const [row] = page.find((n) => n.props.className === 'mgo-check');
        const said = row.children[1].children.filter(Boolean).map((n) => n.children.join(''));
        assert.ok(said[1] && !said.join().includes('undefined') && said[1] !== code, `${lang} ${id} ${code}: ${said}`);
        if (status === 'fail' || status === 'warn') assert.ok(said[2], `${lang} ${id} ${code} has no next step`);
      }
    }
  }
});

const result = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
const SAVED = `Generated 1 image.\n- /images/${FILE} (768x512, 5 KB)`;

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
