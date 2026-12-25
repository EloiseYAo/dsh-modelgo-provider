import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadClient } from './support/browser.js';
import { callOf, summarize } from '../lib/usage.js';

const PAGE = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const TOOL = 'tool.call.toolview#modelgo_generate_image';
const TAIL = 'conversation.chat.turnTail#@model-go/dsh-modelgo-provider';
const LANGS = ['zh', 'en'];
const FILE = 'modelgo-20261217-120000-a1b2c3-1.png';

const model = (id, more = {}) => ({ id, defaultName: id, shown: true, image: false, contextWindow: 200000, ...more });
const host = (over = {}) => {
  const answers = {
    models: { models: [model('a'), model('b'), model('c')], showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: ['gpt-image-2'], unread: 0 },
    ...over,
  };
  return async (name) => (answers[name]?.refuse ? { ok: false, error: answers[name].refuse } : { ok: true, value: answers[name] ?? {} });
};
/**
 * A Host that keeps what is stored: the models list reads back what saveModels
 * wrote. `gate`, when given, holds each write until the test lets it through.
 */
const keeper = (list, { gate, fail, more = {} } = {}) => {
  const stored = { models: list.map((m) => ({ ...m })), showNew: true, untouched: true, pinned: 0, writable: true };
  const state = { stored, writes: [], inFlight: 0, most: 0 };
  state.answer = async (name, payload) => {
    if (name !== 'saveModels') return host({ models: structuredClone(stored), ...more })(name);
    state.writes.push(structuredClone(payload));
    state.inFlight += 1;
    state.most = Math.max(state.most, state.inFlight);
    try {
      if (gate) await gate();
      if (fail?.(payload)) return { ok: false, error: { message: 'disk is full' } };
      if (payload.reset) { for (const m of stored.models) Object.assign(m, { shown: true, name: '' }); stored.showNew = true; stored.untouched = true; }
      const { changes = {}, names = {}, showNew } = payload;
      for (const m of stored.models) {
        if (Object.hasOwn(changes, m.id)) m.shown = changes[m.id];
        if (Object.hasOwn(names, m.id)) m.name = names[m.id].trim();
      }
      if (showNew !== undefined) stored.showNew = showNew;
      if (Object.keys(payload).some((key) => key !== 'reset')) stored.untouched = false;
      return { ok: true, value: {} };
    } finally { state.inFlight -= 1; }
  };
  return state;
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

test('a key is saved and removed under the site\'s own reference, on the plugin page and in Settings → Models', async () => {
  const CARD = 'settings.models.provider-card#modelgo';
  const typed = 'mgk_made_up_key_00000001';
  for (const slot of [PAGE, CARD]) for (const [keyRef, services, ref] of [
    [{ ref: 'TEAM_MODELGO_KEY' }, undefined, 'TEAM_MODELGO_KEY'], [{ ref: 'MODELGO_API_KEY' }, undefined, 'MODELGO_API_KEY'], [undefined, [], 'MODELGO_API_KEY'],
  ]) {
    const stored = [];
    const credentials = { set: async (...args) => { stored.push(['set', ...args]); return { ok: true }; }, unset: async (...args) => { stored.push(['unset', ...args]); return { ok: true }; } };
    const client = loadClient({ lang: 'zh', answer: host({ keyRef }), credentials, ...(services ? { services } : {}) });
    const page = client.mount(slot, slot === PAGE ? { view: 'page' } : { keyConfigured: true });
    await page.settle();
    button(page, /^更换密钥$/).props.onClick();
    await page.settle();
    page.find((n) => n.type === 'input' && n.props.type === 'password')[0].props.onChange({ target: { value: typed } });
    await page.settle();
    page.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    await page.settle();
    // In Settings the field has closed, with Remove beside the stored key.
    if (slot === PAGE) button(page, /^更换密钥$/).props.onClick();
    await page.settle();
    button(page, /^移除$/).props.onClick();
    await page.settle();
    page.find((n) => n.type === 'button' && n.props.autoFocus)[0].props.onClick();
    await page.settle();
    assert.deepEqual(stored, [['set', ref, typed], ['unset', ref]], `${slot} ${ref}`);
  }
});

test('"saved" takes the place of the connection\'s state and gives it back, so nothing below moves; a problem still gets a block', async () => {
  const timers = [];
  const client = loadClient({ lang: 'zh', answer: host({ models: { models: [{ id: 'gpt-5', name: 'gpt-5', shown: true }], writable: true } }), timers: { setTimeout: (run, ms) => timers.push({ run, ms }), clearTimeout() {} } });
  const page = client.mount(PAGE, { view: 'page' });
  await page.settle();
  const hero = () => page.find((n) => n.props.className === 'mgo-hero')[0];
  const parts = () => hero().children.flat().filter(Boolean).map((n) => n.props.className);
  const marks = () => within(hero(), (n) => /^mgo-connection /.test(n.props.className ?? '')).length;
  const before = parts();
  assert.equal(marks(), 1);
  const save = async (value) => {
    button(page, /^更换密钥$/).props.onClick();
    await page.settle();
    page.find((n) => n.type === 'input' && n.props.type === 'password')[0].props.onChange({ target: { value } });
    await page.settle();
    page.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    await page.settle();
  };
  await save('mgk_made_up_key_00000001');
  assert.match(page.text(), /已保存，可用 1 个模型。/);
  assert.deepEqual(parts(), before, 'no block added');
  assert.equal(marks(), 0);
  assert.match(textOf(hero()), /正在用的密钥 已设置/, 'the key stays beside it');
  assert.equal(within(hero(), (n) => /mgo-hero-said/.test(n.props.className ?? ''))[0].props.role, 'status');
  timers.filter((timer) => timer.ms === 6000).at(-1).run();
  await page.settle();
  assert.doesNotMatch(page.text(), /已保存/);
  assert.deepEqual([parts(), marks()], [before, 1]);
  await save('short');
  assert.ok(parts().includes('mgo-notice bad'));
});

test('where the key goes cannot be told: nothing is stored or removed, and the page says so, whatever the error', async () => {
  for (const [lang, saved, removed, refused] of [['zh', '密钥没有保存：', '密钥没有移除：', 'DSH 拒绝了这次操作。'], ['en', 'The key was not saved: ', 'The key was not removed: ', 'DSH refused this operation.']]) {
    for (const [message, said] of [['network error', undefined], ['HTTP 404', 'HTTP 404'], ['Unknown endpoint modelgo.keyRef', 'Unknown endpoint modelgo.keyRef'], ['', refused]]) {
      const asked = [];
      const credentials = { set: async (...args) => { asked.push(args); return { ok: true }; }, unset: async (...args) => { asked.push(args); return { ok: true }; } };
      const page = loadClient({ lang, answer: host({ keyRef: { refuse: { message } } }), credentials }).mount('settings.models.provider-card#modelgo', { keyConfigured: true });
      await page.settle();
      button(page, /^(更换密钥|Replace key)$/).props.onClick();
      await page.settle();
      page.find((n) => n.type === 'input' && n.props.type === 'password')[0].props.onChange({ target: { value: 'mgk_made_up_key_00000001' } });
      await page.settle();
      page.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
      await page.settle();
      assert.ok(page.text().includes(saved + (said ?? '')), `${lang} save, ${message || 'no message'}: ${page.text()}`);
      button(page, /^(取消|Cancel)$/).props.onClick();
      await page.settle();
      button(page, /^(移除|Remove)$/).props.onClick();
      await page.settle();
      page.find((n) => n.type === 'button' && n.props.autoFocus)[0].props.onClick();
      await page.settle();
      assert.ok(page.text().includes(removed + (said ?? '')), `${lang} remove, ${message || 'no message'}: ${page.text()}`);
      assert.deepEqual(asked, []);
    }
  }
});

test('the page is the top block and four tabs, opening on usage; without the plugin\'s own calls it is the top block alone', async () => {
  for (const [lang, labels] of [['zh', ['用量统计', '会话洞察', '模型管理', '图像生成']], ['en', ['Usage', 'Insight', 'Models', 'Images']]]) {
    const { page } = await open({ lang, answer: host() });
    const tabs = page.find((n) => n.props.role === 'tab');
    assert.deepEqual(tabs.map(textOf), labels);
    assert.deepEqual(tabs.map((n) => n.props.tabIndex), [0, -1, -1, -1]);
    assert.equal(panel(page, 'cost'), undefined, 'prices live on the Models tab now');
    assert.equal(panel(page, 'usage').props.hidden, false, lang);
    assert.equal(button(page, /^(价格表|Price list)$/), undefined, 'no price-list button');
    assert.doesNotMatch(page.text(), /返回用量|Back to usage/);
    for (const tab of tabs) assert.equal(page.find((n) => n.props.id === tab.props['aria-controls'])[0].props['aria-labelledby'], tab.props.id);
    const bare = await open({ lang, services: [] });
    assert.equal(bare.page.find((n) => n.props.role === 'tab').length, 0, lang);
    assert.equal(bare.page.find((n) => n.props.className === 'mgo-hero').length, 1, lang);
  }
});

test('tabs follow the arrow keys', async () => {
  const { page } = await open({ answer: host() });
  const selected = () => textOf(page.find((n) => n.props['aria-selected'] === true)[0]);
  const press = async (key) => { page.find((n) => n.props.role === 'tablist')[0].props.onKeyDown({ key, preventDefault() {} }); await page.settle(); };
  await press('ArrowRight');
  assert.equal(selected(), 'Insight');
  await press('ArrowRight');
  assert.equal(selected(), 'Models');
  await press('ArrowRight');
  assert.equal(selected(), 'Images');
  assert.deepEqual(['usage', 'models', 'image'].map((id) => panel(page, id).props.hidden), [true, true, false]);
  await press('ArrowRight');
  assert.equal(selected(), 'Usage', 'round to the first again');
  await press('End');
  assert.equal(selected(), 'Images');
  await press('Home');
  assert.equal(selected(), 'Usage');
  assert.equal(panel(page, 'check'), undefined, 'the self-check has no tab of its own');
});

test('the key field shows while there is no key, and behind a button once there is one', async () => {
  const none = await open({ lang: 'zh', answer: host(), discover: async () => ({ ok: false, error: { message: 'MISSING_CREDENTIAL' } }) });
  assert.equal(none.page.find((n) => n.props.id === 'mgo-key').length, 1);
  assert.match(textOf(panel(none.page, 'setup')), /连接 ModelGo/);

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

test('the top block: the key in use masked, its connection, replace and console; nothing made up for the balance', async () => {
  const { page } = await open({ lang: 'zh', answer: host({ account: { key: { set: true, masked: 'mgk_ab…a3f9', source: 'dsh' } } }) });
  const top = page.find((n) => n.props.className === 'mgo-hero')[0];
  assert.ok(top);
  const text = page.text();
  assert.match(text, /正在用的密钥 mgk_ab…a3f9/);
  assert.match(text, /连接状态/);
  assert.ok(button(page, /^更换密钥$/));
  assert.ok(page.find((n) => n.type === 'a' && /控制台/.test([n.children].flat(Infinity).join(''))).length);
  assert.doesNotMatch(text, /余额|预算|Key 名|充值/, 'no balance, budget or key name until ModelGo can answer for them');

  const env = await open({ lang: 'en', answer: host({ account: { key: { set: true, masked: 'mgk_ab…a3f9', source: 'environment' } } }) });
  assert.match(env.page.text(), /Key in use mgk_ab…a3f9 from the environment/);
});

const LINKS = (() => {
  const of = (lang) => Object.fromEntries(Object.entries({ console: 'dashboard', heroKey: 'api-keys', setupKey: 'api-keys', settingsKey: 'api-keys', billing: 'billing' }).map(([place, path]) => [place, `https://console.modelgo.ai/${path}?lang=${lang}&told=${place}`]));
  return { zh: of('zh'), en: of('en') };
})();
const hrefOf = (page, label) => page.find((n) => n.type === 'a' && label.test([n.children].flat(Infinity).join('')))[0]?.props.href;

test('the first setup instruction links directly to API keys in both languages', async () => {
  for (const lang of LANGS) {
    const { page } = await open({
      lang, answer: host({ links: LINKS, account: { key: { set: false } } }),
      discover: async () => ({ ok: false, error: { message: 'MISSING_CREDENTIAL' } }),
    });
    const first = within(panel(page, 'setup'), (n) => n.type === 'li')[0];
    const link = within(first, (n) => n.type === 'a')[0];
    assert.equal(link?.props.href, LINKS[lang].setupKey);
    assert.ok([link.children].flat(Infinity).includes(lang === 'zh' ? 'ModelGo 控制台' : 'ModelGo console'));
    assert.equal(link.props.target, '_blank');
    assert.match(link.props.rel, /noopener/);
  }
});

test('Console and Get a key open the console pages the plugin is told, in the page language', async () => {
  const { page } = await open({ lang: 'zh', answer: host({ links: LINKS, account: { key: { set: true, masked: 'mgk_ab…a3f9', source: 'dsh' } } }) });
  assert.equal(hrefOf(page, /^控制台/), LINKS.zh.console);
  const none = async () => ({ ok: false, error: { message: 'MISSING_CREDENTIAL' } });
  const setup = await open({ lang: 'en', answer: host({ links: LINKS, account: { key: { set: false } } }), discover: none });
  const top = setup.page.find((n) => n.props.className === 'mgo-hero')[0];
  assert.equal(within(top, (n) => n.type === 'a')[0].props.href, LINKS.en.heroKey, 'the top block: the API keys page');
  assert.deepEqual(within(panel(setup.page, 'setup'), (n) => n.type === 'a').map((a) => a.props.href),
    [LINKS.en.setupKey], 'only the first instruction links to API keys in the setup panel');
  for (const a of setup.page.find((n) => n.type === 'a' && n.props.href)) assert.match(a.props.rel, /noopener/);
});

test('a console link the page is told is used only when it is https on the console\'s own host; anything else is the built-in address', async () => {
  const bad = [
    'http://console.modelgo.ai/api-keys',
    'https://console.modelgo.ai.evil.example/api-keys',
    'https://evil.example/api-keys',
    'https://modelgo.ai/api-keys',
    'https://user:pw@console.modelgo.ai/api-keys',
    'https://console.modelgo.ai:8443/api-keys',
    'javascript:alert(1)',
    '',
    '   ',
    42,
    undefined,
  ];
  for (const href of bad) {
    const told = { zh: { settingsKey: href, console: href, heroKey: href, setupKey: href, billing: href }, en: { settingsKey: href } };
    const client = loadClient({ lang: 'zh', answer: host({ links: told }) });
    await ticks();
    const card = client.mount('settings.models.provider-card#modelgo', { keyConfigured: false });
    await card.settle();
    assert.equal(card.find((n) => n.type === 'a')[0]?.props.href, 'https://console.modelgo.ai/api-keys?lang=zh', JSON.stringify(href));
  }
});

test('the key field in Settings → Models links to the API keys page', async () => {
  const client = loadClient({ lang: 'zh', answer: host({ links: LINKS }) });
  await ticks();
  const card = client.mount('settings.models.provider-card#modelgo', { keyConfigured: false });
  await card.settle();
  assert.equal(card.find((n) => n.type === 'a')[0]?.props.href, LINKS.zh.settingsKey);
});

test('without a key the page opens on setting one; the top block says it is not set', async () => {
  const none = async () => ({ ok: false, error: { message: 'MISSING_CREDENTIAL' } });
  const { page } = await open({ lang: 'zh', answer: host({ account: { key: { set: false } } }), discover: none });
  const tabs = page.find((n) => n.props.role === 'tab');
  assert.deepEqual(tabs.map(textOf), ['开始使用', '用量统计', '会话洞察', '模型管理', '图像生成']);
  assert.equal(panel(page, 'setup').props.hidden, false);
  assert.equal(within(panel(page, 'setup'), (n) => n.props.id === 'mgo-key').length, 1, 'the field is in the setup tab');
  assert.equal(page.find((n) => n.props.id === 'mgo-key').length, 1, 'and only there');
  assert.match(page.text(), /正在用的密钥 未设置/);
  assert.doesNotMatch(page.text(), /连接状态/);
  page.find((n) => n.props.role === 'tablist')[0].props.onKeyDown({ key: 'End', preventDefault() {} });
  await page.settle();
  button(page, /^填写密钥$/).props.onClick();
  await page.settle();
  assert.equal(panel(page, 'setup').props.hidden, false, '"Enter key" leads back to the field');
});

test('the four points stay visible under the logo even when dismissed in an older version', async () => {
  // What an older version stored when the banner was closed: a moment ago.
  const store = new Map([['modelgo.promo', String(Date.now() - 60_000)]]);
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const { page } = await open({ lang: 'zh', answer: host(), localStorage });
  const banner = () => page.find((n) => n.props.className === 'mgo-promo')[0];
  assert.ok(banner(), 'shown despite the old "closed" record');
  const said = within(banner(), (n) => n.type === 'li').map((n) => n.children.join(''));
  assert.deepEqual(said, ['最高省 70%（相对厂商官方价）', '一个 Key 用 100+ 模型', '兼容 OpenAI · Anthropic · Gemini 等协议', 'SLA 99.5%'], 'the saving first');
  assert.doesNotMatch(page.text(), /专属折扣/);
  assert.doesNotMatch(textOf(banner()), /ModelGo 的优势|账单最高省/);
  assert.ok(page.find((n) => n.props.className === 'mgo-hero')[0].children.includes(banner()), 'the four points belong to the header');
  assert.equal(within(banner(), (n) => n.type === 'button').length, 0, 'no close button');
  const en = await open({ lang: 'en', answer: host() });
  assert.match(en.page.text(), /Save up to 70% \(vs\. vendors' official prices\) 100\+ models with one key OpenAI, Anthropic, Gemini & more APIs 99\.5% SLA/);
});

test('vendor marks at the top sit on the same tile, each in its own colour', async () => {
  const ids = ['claude-a', 'gpt-a', 'mimo-a', 'grok-a', 'deepseek-a'];
  const { page } = await open({ lang: 'zh', answer: host({ models: { models: ids.map((id) => model(id)), showNew: true, untouched: true, pinned: 0, writable: true } }) });
  const marks = within(page.find((n) => n.props.className === 'mgo-marks')[0], (n) => /^mgo-logo/.test(n.props.className ?? ''));
  assert.equal(marks.length, ids.length);
  for (const mark of marks) {
    assert.match(mark.props.className, /\btile\b/);
    assert.equal(mark.props.style.background, undefined, 'one background for all, from the stylesheet');
    assert.equal(mark.props.style.width, mark.props.style.height);
    assert.equal(mark.props.style.width, marks[0].props.style.width);
  }
  const svgs = marks.map((mark) => decodeURIComponent(within(mark, (n) => n.type === 'img')[0].props.src));
  assert.ok(svgs.some((svg) => svg.includes('fill="#000"')), 'OpenAI\'s mark is black, as OpenAI draws it');
  assert.ok(svgs.every((svg) => !svg.includes('fill="#fff"')), 'no white mark on the light tile');
});

test('every vendor mark sits on the same white square: none on a block of colour, GPT\'s black, in the rows and series heads too', async () => {
  const ids = ['claude-a', 'gpt-a', 'mimo-a', 'grok-a', 'deepseek-a', 'unknown-model'];
  const { page } = await open({ lang: 'zh', answer: host({ models: { models: ids.map((id) => model(id)), showNew: true, untouched: true, pinned: 0, writable: true } }) });
  // Searching unfolds every series that has a match.
  page.find((n) => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: '-' } });
  await page.settle();
  const logos = page.find((n) => /^mgo-logo/.test(n.props.className ?? ''));
  assert.ok(logos.length > ids.length);
  for (const logo of logos) assert.equal(logo.props.style.background, undefined, logo.props.className);
  const gpt = logos.map((logo) => within(logo, (n) => n.type === 'img')[0]).filter(Boolean).map((img) => decodeURIComponent(img.props.src)).filter((svg) => svg.includes('M9.205 8.658'));
  assert.ok(gpt.length >= 2 && gpt.every((svg) => svg.includes('fill="#000"')), 'GPT in black everywhere it appears');
});

test('every model has a mark, and one nobody here knows is still listed', async () => {
  const ids = ['claude-opus-5.5', 'gpt-6.2-sol', 'gemini-3.7-flash', 'deepseek-v4-pro', 'qwen4-max', 'glm-5.3', 'kimi-k3.1-pro', 'grok-4.7', 'doubao-seed-2.1-pro', 'MiniMax-M3', 'minimax-m3', 'mimo-v2-6-pro', 'step-5-preview', 'amazon.ergo-1.0', 'jev-1.14.0', 'jevon-1', 'mystery-2'];
  const { page } = await open({ lang: 'zh', answer: host({ models: { models: ids.map((id) => model(id, { image: true })), showNew: true, untouched: true, pinned: 0, writable: true } }) });
  // A filter unfolds every series it finds.
  button(page, /^图片输入$/).props.onClick();
  await page.settle();
  for (const id of ids) {
    const [row] = page.find((n) => /^mgo-item/.test(n.props.className ?? '') && within(n, (x) => x.props.id === `mgo-show-${id}`).length);
    assert.ok(row, `${id} is not listed`);
    const [mark] = within(row, (n) => /^mgo-logo/.test(n.props.className ?? ''));
    const [image] = within(mark, (n) => n.type === 'img');
    if (/^(jev|mystery)/.test(id)) assert.equal(mark.children.join(''), id[0].toUpperCase());
    else assert.match(decodeURIComponent(image.props.src), /^data:image\/svg\+xml,<svg [^>]*xmlns=.*<\/svg>$/, id);
  }
  assert.match(page.text(), /阶跃星辰 显示 1 \/ 1/);
  assert.match(page.text(), /TypeSafe 显示 1 \/ 1/);
  assert.match(page.text(), /其他 显示 2 \/ 2/, 'an id that only looks like a known one, and one nobody knows');
});

test('a series is switched as a whole, and only what the filter shows', async () => {
  const models = [model('claude-a', { image: true }), model('claude-b'), model('gpt-a')];
  const host = keeper(models);
  const { page } = await open({ lang: 'zh', answer: host.answer });
  const all = () => page.find((n) => n.props.id === 'mgo-all-claude')[0];
  all().props.onChange();
  await page.settle();
  assert.match(page.text(), /Claude 显示 0 \/ 2/);
  assert.deepEqual(host.writes, [{ changes: { 'claude-a': false, 'claude-b': false } }], 'stored at once');
  button(page, /^图片输入$/).props.onClick();
  await page.settle();
  all().props.onChange();
  await page.settle();
  within(panel(page, 'models'), (n) => n.type === 'button' && /^全部$/.test([n.children].flat(Infinity).join(''))).at(0).props.onClick();
  await page.settle();
  assert.deepEqual(['claude-a', 'claude-b'].map((id) => switchFor(page, id).props.checked), [true, false]);
  assert.equal(all().props.checked, false);
});

test('the image card says only on or off; the price is one grey line under the switch; both start off', async () => {
  for (const [lang, fee, short] of [['zh', '按张或按 Token 计费，具体单价见 ModelGo 官网。', '生图'], ['en', 'Pricing varies by model and is per image or per token. See ModelGo for rates.', 'Images']]) {
    const { page, calls } = await open({ lang, answer: host() });
    const switches = () => page.find((n) => n.props.role === 'switch' && /^mgo-image/.test(n.props['aria-describedby'] ?? ''));
    assert.equal(switches().length, 2);
    for (const [i, said] of [short, fee].entries()) {
      assert.equal(switches()[i].props.checked, false);
      assert.equal(page.find((n) => n.props.id === switches()[i].props['aria-describedby'])[0].children.join(''), said);
    }
    const [line] = page.find((n) => n.props.id === 'mgo-image-fee');
    assert.equal(line.props.className, 'mgo-note', 'a grey line everyone can see, not a warning');
    assert.equal(page.find((n) => /mgo-notice warn/.test(n.props.className ?? '') && /charged|扣费|费用/.test(n.children.join(''))).length, 0);
    assert.doesNotMatch(page.text(), /每张都扣费|each one is charged/);
    switches()[0].props.onChange({ target: { checked: true } });
    await page.settle();
    assert.deepEqual(calls.find((c) => c.method === 'modelgo.saveImage').payload, { enabled: true, model: 'gpt-image-2' });
    assert.equal(panel(page, 'image').props.hidden, false, 'turning it on at the top leads to the model');
    assert.equal(within(panel(page, 'image'), (n) => /mgo-notice/.test(n.props.className ?? '')).length, 0, 'no word when it worked');
  }
});

test('the sample prompts have their own line by the cards, and none where there are no cards', async () => {
  const image = { available: true, enabled: false, model: '', dir: '/images', models: ['gpt-image-2'], unread: 0 };
  for (const [lang, hint, charged] of [['zh', '点击卡片查看示例提示词，任意生图模型均可使用。', /按张或按 Token 计费/], ['en', 'Select a card to preview a prompt. Try it with any image model.', /per image or per token/]]) {
    for (const [value, cards] of [[image, true], [{ ...image, models: [] }, false], [{ ...image, models: [], problem: { code: 'MISSING_CREDENTIAL', message: 'no key' } }, false]]) {
      const { page } = await open({ lang, answer: host({ image: value }) });
      const tab = panel(page, 'image');
      assert.equal(within(tab, (n) => n.props.className === 'mgo-art-scenes').length, cards ? 1 : 0);
      assert.equal(textOf(tab).includes(hint), cards, `${lang}: ${JSON.stringify(value.problem ?? value.models)}`);
      assert.match(textOf(within(tab, (n) => n.props.id === 'mgo-image-fee')[0]), charged);
    }
  }
});

test('an image model picked while the tool is off is stored at once, and a failed write puts the switch back', async () => {
  const image = { available: true, enabled: false, model: 'gpt-image-2', dir: '/images', models: ['gpt-image-2', 'flux-2'], unread: 0 };
  const { page, calls } = await open({ lang: 'zh', answer: async (name, payload) => (name === 'saveImage' && payload.enabled ? { ok: false, error: { message: 'disk is full' } } : host({ image })(name)) });
  const radio = (id) => page.find((n) => n.props.name === 'mgo-image-model' && n.props.value === id)[0];
  radio('flux-2').props.onChange();
  await page.settle();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.saveImage').map((c) => c.payload), [{ enabled: false, model: 'flux-2' }]);
  const [toggle] = within(panel(page, 'image'), (n) => n.props.role === 'switch');
  toggle.props.onChange({ target: { checked: true } });
  await page.settle();
  assert.equal(within(panel(page, 'image'), (n) => n.props.role === 'switch')[0].props.checked, false, 'back where it was');
  assert.match(page.text(), /没有保存：disk is full/);
  assert.equal(page.find((n) => n.type === 'button' && /^(保存|放弃)$/.test(n.children.join(''))).length, 0);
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

test('every change is stored the moment it is made, with nothing to save or discard', async () => {
  const host = keeper([model('a'), model('b'), model('c')], { more: { pricing: usePrices({ checked: '2026-12-23', scenes: [{ id: 'code', models: [{ id: 'a', reason: { zh: '甲', en: 'A' } }] }] }) } });
  const { page, calls } = await open({ lang: 'zh', answer: host.answer });
  assert.match(page.text(), /新模型默认显示设置 自动显示 新模型上线后，自动添加至模型选择器。 默认隐藏 新模型上线后，需在模型管理中手动开启显示。/);
  const visibility = page.find((n) => n.props.id === 'mgo-visibility-hint')[0];
  assert.equal(visibility.props.role, 'tooltip');
  assert.match(textOf(visibility), /模型显示设置仅影响模型选择器.*仍可继续调用该模型/);
  const noBar = () => {
    assert.equal(page.find((n) => n.type === 'button' && /^(保存|放弃)$/.test(n.children.join(''))).length, 0);
    assert.doesNotMatch(page.text(), /未保存|已保存/);
  };
  noBar();
  button(page, /^只留推荐$/).props.onClick();
  await page.settle();
  assert.match(page.text(), /显示 1 \/ 3/);
  assert.deepEqual(host.writes.at(-1), { changes: { b: false, c: false } });
  noBar();
  switchFor(page, 'b').props.onChange({ target: { checked: true } });
  await page.settle();
  assert.deepEqual(host.writes.at(-1), { changes: { b: true } }, 'only what was changed');
  page.find((n) => n.props.name === 'mgo-new-models' && n.props.checked === false)[0].props.onChange();
  await page.settle();
  assert.deepEqual(host.writes.at(-1), { showNew: false });
  assert.equal(host.stored.showNew, false);
  noBar();
  assert.equal(calls.filter((c) => c.method === 'modelgo.saveModels').length, 3);
});

const BY_USE = { checked: '2026-12-23', scenes: [
  { id: 'code', models: [{ id: 'gpt-x', position: 'best', figures: { score: 73, cost: 26.54, topScore: 73, topCost: 26.54 }, facts: [{ context: 1048576 }, { step: 272000 }, { peak: 2 }] }, { id: 'b', position: 'budget', figures: { score: 61, cost: 1.01, topScore: 73, topCost: 26.54 }, facts: [{ step: 272001 }, { peak: true }] }] },
  { id: 'vision', models: [{ id: 'c', figures: { score: 54, cost: 3.16, topScore: 65 }, facts: [{ flat: true }] }] },
] };
const usePrices = (byUse) => ({ enabled: true, keyed: true, currency: 'USD', source: { kind: 'site', host: 'modelgo.ai' }, prices: { 'gpt-x': { currency: 'USD', input: 1.64, output: 8.2, cacheRead: 0.082, cacheWrite: 1.64 } }, unpriced: [], official: { currency: 'USD', models: {} }, peakNow: {}, ...(byUse ? { byUse } : {}) });
const useBlock = (page) => page.find((n) => n.props.className === 'mgo-use')[0];
const said = (node) => (Array.isArray(node) ? node.map(said).join(' ') : node && typeof node === 'object' ? said(node.children) : node == null || typeof node === 'boolean' ? '' : String(node));

test('pick by use: between the prices and the search, one use at a time, with why, the check and the rankings', async () => {
  for (const [lang, name, other, why, basis, link] of [['zh', '场景推荐', /^视觉理解$/, /编程排行 73 分，最高；单个任务约 \$27，适合留给难题；上下文 1M，输入 272K 起加价，高峰时段价格 ×2。[^]*编程排行 61 分（最高 73）；单个任务约 \$1\.0，比最高分那款低 96%；输入超过 272K 后加价，高峰时段加价。/, /编程排行[^]*数据核对日期 2026-12-23/, 'https://modelgo.ai/zh/models/rankings/text/code-generation'], ['en', 'Pick by use', /^Images and photos$/, /Coding score 73, the highest; about \$27 per task, for hard problems; 1M context, costs more from 272K input tokens, prices ×2 at peak hours\.[^]*Coding score 61 \(highest: 73\); about \$1\.0 per task, 96% below the top scorer; costs more above 272K input tokens, costs more at peak hours\./, /coding ranking[^]*checked 2026-12-23/, 'https://modelgo.ai/models/rankings/text/code-generation']]) {
    const state = keeper([model('gpt-x'), model('b'), model('c')], { more: { pricing: usePrices(BY_USE) } });
    const { page } = await open({ lang, answer: state.answer });
    const block = useBlock(page);
    const text = said(block);
    assert.ok(text.includes(name));
    const metrics = within(block, (n) => n.props.className === 'mgo-use-metrics');
    assert.equal(metrics.length, 2);
    assert.match(said(metrics[0]), lang === 'zh' ? /编程评分.*73.*单任务成本.*≈ \$27/ : /Coding score.*73.*Cost per task.*≈ \$27/);
    assert.match(said(within(block, (n) => n.type === 'details')[0]), why);
    assert.doesNotMatch(said(within(block, (n) => n.props.className === 'mgo-use-item')), why);
    assert.match(text, basis);
    const rules = within(block, (n) => n.props.id === 'mgo-use-rules')[0];
    assert.equal(rules.props.role, 'tooltip');
    assert.match(said(rules), lang === 'zh' ? /三分之一.*80%.*70%.*推理档位/ : /third less.*80%.*70%.*reasoning level/);
    assert.match(text, /1\.64/);
    assert.deepEqual(within(block, (n) => /mgo-use-pos/.test(n.props.className ?? '')).map(said), lang === 'zh' ? ['性能优先', '成本优先'] : ['Top score', 'Budget']);
    assert.doesNotMatch(text, /Artificial Analysis/);
    const ranking = within(block, (n) => n.type === 'a')[0];
    assert.equal(ranking.props.href, link);
    assert.equal(said(ranking), lang === 'zh' ? '查看ModelGo模型排行' : 'View ModelGo model rankings');
    assert.equal(within(block, (n) => n.props['aria-pressed'] !== undefined).length, 2, 'only the uses that have a model');
    const order = [panel(page, 'models').children].flat(Infinity).map((n) => n?.props?.className);
    assert.ok(order.indexOf('mgo-pricebar') < order.indexOf('mgo-use'));
    const at = order.indexOf('mgo-use');
    assert.ok(within([panel(page, 'models').children].flat(Infinity)[at + 1], (n) => n.props.type === 'search').length, 'the search comes right after');
    button(page, other).props.onClick();
    await page.settle();
    assert.match(said(useBlock(page)), lang === 'zh' ? /对话排行 54 分（最高 65）；单个任务约 \$3\.2；超长不加价。/ : /Chat score 54 \(highest: 65\); about \$3\.2 per task; no long-context surcharge\./);
    assert.doesNotMatch(said(useBlock(page)), why);
    assert.equal(within(useBlock(page), (n) => /mgo-use-pos/.test(n.props.className ?? '')).length, 0, 'a position this page does not know has no label');
    assert.match(said(useBlock(page)), lang === 'zh' ? /对话评分与单任务成本.*视觉理解能力/ : /chat scores and cost per task.*visual understanding/);
    assert.equal(within(useBlock(page), (n) => n.type === 'a')[0].props.href, link.replace('code-generation', 'chat'));
    assert.deepEqual(state.writes, [], 'looking stores nothing');
  }
});

test('pick by use: every card words the figures of the list, rounded in one way, and no comparison without both costs', async () => {
  const card = async (lang, scene, position, figures) => {
    const { page } = await open({ lang, answer: keeper([model('c')], { more: { pricing: usePrices({ checked: '2026-12-23', scenes: [{ id: scene, models: [{ id: 'c', position, figures, facts: [] }] }] }) } }).answer });
    return said(within(useBlock(page), (n) => n.props.className === 'mgo-use-text')[0].children.filter((n) => n?.type === 'p'));
  };
  const top = (topScore, topCost) => ({ topScore, topCost });
  for (const [lang, scene, position, figures, text] of [
    ['zh', 'chat', 'balanced', { score: 55, cost: 3.28, ...top(62, 16) }, '对话排行 55 分（30 秒内最高 62）；折算价约 $3.3，比最高分那款低 80%。'],
    ['zh', 'chat', 'best', { score: 62, cost: 16, ...top(62, 16) }, '对话排行 62 分，30 秒内答完的里面最高；折算价约 $16。'],
    ['zh', 'bulk', 'balanced', { score: 29, cost: 0.245525, ...top(30, 0.386225) }, '对话排行 29 分（低价模型里最高 30）；折算价约 $0.25，比最高分那款低 36%。'],
    ['en', 'bulk', 'best', { score: 30, cost: 0.386225, ...top(30, 0.386225) }, 'Chat score 30, the highest among low-priced models; blended price about $0.39.'],
    ['en', 'chat', 'budget', { score: 51, cost: 2.73, ...top(62, 16) }, 'Chat score 51 (highest within 30 s: 62); blended price about $2.7, 83% below the top scorer.'],
    ['zh', 'long', 'best', { score: 65, cost: 26.54, ...top(65, 26.54) }, '对话排行 65 分，符合条件的里面最高；单个任务约 $27。'],
    // Money: two significant digits. A difference: a whole percent, never 0 or 100.
    ['zh', 'code', 'budget', { score: 61, cost: 9.96, ...top(73, 19.92) }, '编程排行 61 分（最高 73）；单个任务约 $10，比最高分那款低 50%。'],
    ['zh', 'code', 'budget', { score: 61, cost: 126, ...top(73, 1000) }, '编程排行 61 分（最高 73）；单个任务约 $130，比最高分那款低 87%。'],
    ['zh', 'code', 'budget', { score: 61, cost: 0.01, ...top(73, 1000) }, '编程排行 61 分（最高 73）；单个任务约 $0.010，比最高分那款低 99%。'],
    // Nothing to compare with, or no cost at all.
    ['zh', 'code', 'budget', { score: 61, cost: 1.01, topScore: 73 }, '编程排行 61 分（最高 73）；单个任务约 $1.0。'],
    ['zh', 'code', 'budget', { score: 61, cost: 1.01 }, '编程排行 61 分；单个任务约 $1.0。'],
    ['zh', 'code', 'best', { score: 73, topScore: 73 }, '编程排行 73 分，最高。'],
  ]) assert.equal(await card(lang, scene, position, figures), text);
});

test('scene tabs follow the display order without reordering ranked recommendations', async () => {
  const models = [{ id: 'b', position: 'balanced' }, { id: 'a', position: 'best' }, { id: 'c', position: 'budget' }];
  const scenes = ['code', 'chat', 'long', 'bulk', 'vision'].map((id) => ({ id, models }));
  const { page } = await open({ lang: 'zh', answer: host({ pricing: usePrices({ ...BY_USE, scenes }) }) });
  const block = useBlock(page);
  const tabs = within(block, (n) => n.props['aria-pressed'] !== undefined);
  assert.deepEqual(tabs.map(said), ['编程开发', '通用对话', '长文分析', '视觉理解', '经济优选']);
  assert.deepEqual(within(block, (n) => n.props.className === 'mgo-use-pos').map(said), ['综合均衡', '性能优先', '成本优先']);
  assert.deepEqual(within(block, (n) => n.props.className === 'mgo-use-name').map((n) => within(n, (v) => v.type === 'b')[0].props.title), ['b', 'a', 'c']);
});

test('pick by use: absent when nothing passes, and a model this page does not list is left out', async () => {
  const none = await open({ lang: 'zh', answer: host({ pricing: usePrices() }) });
  assert.equal(useBlock(none.page), undefined);
  assert.doesNotMatch(none.page.text(), /场景推荐/);
  const part = keeper([model('c')], { more: { pricing: usePrices(BY_USE) } });
  const { page } = await open({ lang: 'zh', answer: part.answer });
  assert.equal(within(useBlock(page), (n) => n.props['aria-pressed'] !== undefined).length, 1);
  const newer = await open({ lang: 'zh', answer: host({ pricing: usePrices({ checked: '2026-12-23', scenes: [{ id: 'unheard-of', models: BY_USE.scenes[0].models }] }) }) });
  assert.equal(useBlock(newer.page), undefined);
});

test('pick by use: each card only offers to start a chat when the host supports it', async () => {
  const answer = () => keeper([model('gpt-x'), model('b'), model('c')], { more: { pricing: usePrices(BY_USE) } }).answer;
  const old = await open({ lang: 'zh', answer: answer() });
  const actions = (page) => within(useBlock(page), (n) => n.props.className === 'mgo-use-item')
    .map((card) => within(card, (n) => n.type === 'button'));
  assert.deepEqual(actions(old.page).map((buttons) => buttons.length), [0, 0]);
  const started = [];
  const { page } = await open({ lang: 'zh', answer: answer(), session: { selectModel: async () => ({ ok: true }) }, workspace: { startSession: () => started.push(1) } });
  const cards = actions(page);
  assert.deepEqual(cards.map((buttons) => buttons.map(textOf)), [['开始会话'], ['开始会话']]);
  cards[0][0].props.onClick();
  assert.equal(started.length, 1);
});

test('"Recommended only" keeps the models of the uses shown, and nothing is switched before it is pressed', async () => {
  const state = keeper([model('gpt-x', { shown: false }), model('b'), model('c'), model('d')], { more: { pricing: usePrices(BY_USE) } });
  const { page } = await open({ lang: 'zh', answer: state.answer });
  assert.deepEqual(state.writes, []);
  assert.equal(switchFor(page, 'gpt-x')?.props.checked ?? false, false, 'left off');
  button(page, /^只留推荐$/).props.onClick();
  await page.settle();
  assert.deepEqual(state.writes, [{ changes: { 'gpt-x': true, d: false } }]);
  assert.deepEqual(state.stored.models.filter((m) => m.shown).map((m) => m.id), ['gpt-x', 'b', 'c'], 'the models of the uses shown');
});

for (const [how, broken] of [
  ['the catalog cannot be read (answered with a problem)', { ok: true, value: { enabled: true, problem: { code: 'UNREACHABLE' } } }],
  ['the call itself is refused', { ok: false, error: { message: 'timed out' } }],
]) {
  test(`recommended → over the limit → ${how}: nothing is recommended or stored until a reading works again`, async () => {
    const state = keeper([model('gpt-x'), model('b'), model('c')]);
    let reply = { ok: true, value: usePrices(BY_USE) };
    let hold;
    const { page } = await open({ lang: 'zh', answer: async (name, payload) => { if (name !== 'pricing') return state.answer(name, payload); if (hold) await hold; return structuredClone(reply); } });
    const again = async (next) => { reply = next; button(page, /^(重新读取价格|重试)$/).props.onClick(); await page.settle(); };
    const marks = () => ({
      block: Boolean(useBlock(page)), tags: page.find((n) => n.props.className === 'mgo-tag' && said(n) === '推荐').length > 0,
      filter: Boolean(button(page, /^推荐$/)), bulk: Boolean(button(page, /^只留推荐$/)),
    });
    const [ALL, NONE] = [true, false].map((on) => ({ block: on, tags: on, filter: on, bulk: on }));
    assert.deepEqual(marks(), ALL);
    // Straight from a good reading to a failed one.
    await again(broken);
    assert.deepEqual(marks(), NONE, 'failed right after a good reading');
    // While it is read again after a failure, the older good reading does not come back.
    let release;
    hold = new Promise((done) => { release = done; });
    await again({ ok: true, value: usePrices(BY_USE) });
    assert.deepEqual(marks(), NONE, 'reading again after a failure');
    release(); hold = undefined;
    await page.settle();
    assert.deepEqual(marks(), ALL);
    // The reviewer's order: every model over the limit, then a failure, then a bulk change.
    await again({ ok: true, value: usePrices() });
    assert.deepEqual(marks(), NONE, 'over the limit');
    await again(broken);
    assert.deepEqual(marks(), NONE, 'failed after that');
    assert.deepEqual(state.writes, []);
    button(page, /^全部隐藏$/).props.onClick();
    await page.settle();
    assert.deepEqual(state.writes, [{ changes: { 'gpt-x': false, b: false, c: false } }], 'the bulk change stores what it says, no refused model');
  });
}

test('while prices are read again after a good reading, the block stays', async () => {
  const state = keeper([model('gpt-x'), model('b'), model('c')]);
  let hold;
  const { page } = await open({ lang: 'zh', answer: async (name, payload) => { if (name !== 'pricing') return state.answer(name, payload); if (hold) await hold; return { ok: true, value: usePrices(BY_USE) }; } });
  let release;
  hold = new Promise((done) => { release = done; });
  button(page, /^重新读取价格$/).props.onClick();
  await page.settle();
  assert.ok(useBlock(page));
  release();
  await page.settle();
  assert.ok(useBlock(page));
});

test('a name is stored when the field is left, not on every key', async () => {
  const host = keeper([model('a'), model('b')]);
  const { page } = await open({ lang: 'zh', answer: host.answer });
  page.find((n) => n.props['aria-label'] === '改名: a')[0].props.onClick();
  await page.settle();
  const field = () => page.find((n) => n.props['aria-label'] === 'a 的显示名称')[0];
  for (const value of ['M', 'Mi', 'Mine ']) { field().props.onChange({ target: { value } }); await page.settle(); }
  assert.equal(host.writes.length, 0);
  field().props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} });
  await page.settle();
  assert.deepEqual(host.writes, [{ names: { a: 'Mine ' } }]);
  assert.equal(host.stored.models[0].name, 'Mine');
  const main = page.find((n) => n.props.id === 'mgo-model-a')[0].children[0];
  const items = main.children.filter(Boolean).map((n) => n.props.className);
  assert.deepEqual(items.slice(0, 2), ['mgo-name', 'mgo-id'], 'no hidden action between the alias and model ID');
});

test('quick changes in a row are stored one write at a time, and none is lost', async () => {
  const waiting = [];
  const host = keeper([model('a'), model('b'), model('c'), model('d')], { gate: () => new Promise((go) => waiting.push(go)) });
  const { page } = await open({ lang: 'zh', answer: host.answer });
  // Three switches before the page draws again, and a fourth while the first write is still out.
  for (const id of ['a', 'b', 'c']) switchFor(page, id).props.onChange({ target: { checked: false } });
  await page.settle();
  switchFor(page, 'd').props.onChange({ target: { checked: false } });
  page.find((n) => n.props.name === 'mgo-new-models' && n.props.checked === false)[0].props.onChange();
  await page.settle();
  assert.equal(host.writes.length, 1, 'the next write waits for the one out');
  while (waiting.length) { waiting.shift()(); await page.settle(); }
  assert.equal(host.most, 1);
  assert.deepEqual(host.writes, [{ changes: { a: false, b: false, c: false } }, { changes: { d: false }, showNew: false }]);
  assert.deepEqual(host.stored.models.map((m) => m.shown), [false, false, false, false]);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => switchFor(page, id).props.checked), [false, false, false, false]);
  assert.equal(page.find((n) => n.props.name === 'mgo-new-models' && n.props.checked === true)[0].props.value, undefined);
  assert.equal(page.find((n) => n.props.role === 'alert').length, 0);
});

test('a write that fails puts the switches back and says why, in one line', async () => {
  for (const lang of LANGS) {
    const host = keeper([model('claude-a'), model('claude-b')], { fail: (p) => p.changes['claude-a'] === true });
    const { page } = await open({ lang, answer: host.answer });
    switchFor(page, 'claude-a').props.onChange({ target: { checked: false } });
    await page.settle();
    assert.equal(switchFor(page, 'claude-a').props.checked, false, 'the first one was stored');
    page.find((n) => n.props.id === 'mgo-all-claude')[0].props.onChange();
    await page.settle();
    assert.deepEqual(['claude-a', 'claude-b'].map((id) => switchFor(page, id).props.checked), [false, true]);
    const alerts = page.find((n) => n.props.role === 'alert');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].children.join(''), lang === 'zh' ? /^没有保存：disk is full$/ : /^Not saved: disk is full$/);
    // The next change that works clears it.
    switchFor(page, 'claude-b').props.onChange({ target: { checked: false } });
    await page.settle();
    assert.equal(page.find((n) => n.props.role === 'alert').length, 0);
  }
});

test('restoring defaults is stored at once like any other change', async () => {
  const host = keeper([model('a', { name: 'Mine' }), model('b', { shown: false })]);
  host.stored.showNew = false;
  host.stored.untouched = false;
  const { page } = await open({ lang: 'zh', answer: host.answer });
  button(page, /^恢复默认$/).props.onClick();
  await page.settle();
  assert.deepEqual(host.writes, [{ reset: true }]);
  assert.equal(button(page, /^恢复默认$/), undefined, 'nothing left to restore');
  assert.deepEqual(['a', 'b'].map((id) => switchFor(page, id).props.checked), [true, true]);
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

test('an unsupported DSH is told the range as the README words it, prereleases of the upper bound included', async () => {
  const data = { version: '0.5.0-alpha.1', from: '0.2.1-rc.1', below: '0.5.0' };
  const expected = {
    zh: ['0.2.1-rc.1 起，不含 0.5.0 及其预发布版', '../README.md', '不含 0.5.0 及其预发布版'],
    en: ['0.2.1-rc.1 or later, but not 0.5.0 or its prereleases', '../docs/README.en.md', 'but not 0.5.0 or its prereleases'],
  };
  for (const lang of LANGS) {
    const { page } = await open({ lang, answer: host({ diagnose: { checks: [{ id: 'dsh', status: 'fail', code: 'UNSUPPORTED', data }], text: 'report' } }) });
    button(page, lang === 'zh' ? /^开始自检$/ : /^Run self-check$/).props.onClick();
    await page.settle();
    const [text, readme, bound] = expected[lang];
    assert.ok(page.text().includes(text), `${lang}: ${page.text()}`);
    assert.ok(fs.readFileSync(new URL(readme, import.meta.url), 'utf8').includes(bound), readme);
  }
});

const result = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
const SAVED = `Generated 1 image.\n- /images/${FILE} (768x512, 5 KB)`;

test('the self-check and the updates are folded at the foot of the usage page; opening it checks once by itself', async () => {
  for (const lang of LANGS) {
    const answer = host({ updates: { mode: 'host', via: 'host', installed: '0.12.0', auto: false, hmr: true }, diagnose: { checks: [{ id: 'site', status: 'ok', code: 'OK', data: { origin: 'https://api.modelgo.ai', ms: 80 } }], text: 'report' } });
    const { page, calls } = await open({ lang, answer });
    const toggle = () => page.find((n) => n.props.id === 'mgo-check-toggle')[0];
    const body = () => page.find((n) => n.props.id === 'mgo-check-body')[0];
    const asked = () => calls.filter((c) => c.method === 'modelgo.diagnose').length;
    assert.ok(within(panel(page, 'usage'), (n) => n.props.id === 'mgo-check-toggle').length, 'on the usage page');
    assert.deepEqual([toggle().props['aria-expanded'], body().props.hidden, asked()], [false, true, 0], 'folded, and nothing asked before');
    toggle().props.onClick();
    await page.settle();
    assert.deepEqual([toggle().props['aria-expanded'], body().props.hidden, asked()], [true, false, 1]);
    assert.ok(within(body(), (n) => n.type === 'button' && /^(重新自检|Run again)$/.test(textOf(n)))[0], 'and again by hand');
    const auto = within(body(), (n) => n.props.role === 'switch' && n.props['aria-label'] === (lang === 'zh' ? '自动更新' : 'Update automatically'))[0];
    assert.equal(auto.props.checked, false, 'automatic updates stay off until switched on');
    assert.ok(within(body(), (n) => n.type === 'button' && /^(立即检查|Check now)$/.test(textOf(n)))[0]);
    toggle().props.onClick();
    await page.settle();
    toggle().props.onClick();
    await page.settle();
    assert.equal(asked(), 1, 'opening it again keeps the result');
  }
});

test('a key that does not work: the top block leads to the self-check, opened on the usage page', async () => {
  const { page } = await open({ lang: 'zh', answer: host({ diagnose: { checks: [], text: '' } }), discover: async () => ({ ok: false, error: { message: 'timed out' } }) });
  button(page, /^模型管理$/).props.onClick();
  await page.settle();
  button(page, /^连接自检$/).props.onClick();
  await page.settle();
  assert.equal(panel(page, 'usage').props.hidden, false);
  assert.equal(page.find((n) => n.props.id === 'mgo-check-body')[0].props.hidden, false);
});

test('models a self-check finds show up at once, but never over a name being typed', async () => {
  for (const editing of [false, true]) {
    const list = ['a', 'b'];
    const answer = async (name) => host({ diagnose: { checks: [], text: 'report' }, models: { models: list.map((id) => model(id)), showNew: true, untouched: true, pinned: 0, writable: true } })(name);
    const { page } = await open({ answer });
    if (editing) {
      page.find((n) => n.props['aria-label'] === 'Rename: a')[0].props.onClick();
      await page.settle();
      page.find((n) => n.props['aria-label'] === 'Display name for a')[0].props.onChange({ target: { value: 'Half' } });
      await page.settle();
    }
    list.push('c');
    button(page, /^Run self-check$/).props.onClick();
    await page.settle();
    assert.equal(page.find((n) => /^mgo-show-/.test(n.props.id ?? '')).length, editing ? 2 : 3);
    if (editing) assert.equal(page.find((n) => n.props['aria-label'] === 'Display name for a')[0].props.value, 'Half');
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
/** A Host serving every model the price table knows, with that table as its price list. */
const pricedHost = (pricing, more = {}) => host({ pricing, models: { models: Object.keys(pricing.prices).map((id) => model(id, { price: pricing.prices[id] })), showNew: true, untouched: true, pinned: 0, writable: true }, ...more });
/** The Models tab with every series unfolded: "By discount" lists them all in one list. */
const openModels = async (options) => {
  const opened = await open(options);
  const sort = opened.page.find((n) => n.type === 'button' && /mgo-sort/.test(n.props.className ?? ''))[0];
  if (sort) sort.props.onClick();
  // Without discounts there is no sort; a search unfolds every series with a match.
  else opened.page.find((n) => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: '-' } });
  await opened.page.settle();
  return opened;
};
const rowOf = (page, id) => page.find((n) => /^mgo-item\b/.test(n.props.className ?? '') && n.type === 'li' && within(n, (m) => m.props.className === 'mgo-name' && m.props.title === id).length)[0];
const textOf = (node) => (Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '').replace(/\s+/g, ' ').trim();

test('chat rows show the supported inputs, an arrow and text output with a localized tooltip', async () => {
  const list = [model('gpt-a', { text: true }), model('gpt-b', { image: true }), model('gpt-c', { text: false, image: true })];
  for (const lang of LANGS) {
    const { page } = await openModels({ lang, answer: keeper(list).answer });
    const labels = lang === 'zh' ? ['文本', '文本、图片', '图片'] : ['text', 'text and images', 'images'];
    for (const [i, m] of list.entries()) {
      const row = rowOf(page, m.id);
      const io = within(row, (n) => n.props.className === 'mgo-vis')[0];
      const label = lang === 'zh' ? `输入：${labels[i]} · 输出：文本` : `Input: ${labels[i]} · Output: text`;
      assert.equal(io.props['aria-label'], label);
      assert.equal(io.props.tabIndex, 0);
      assert.equal(textOf(within(io, (n) => n.props.role === 'tooltip')[0]), label);
      assert.equal(within(io, (n) => n.type === 'svg').length, i === 1 ? 4 : 3);
      assert.doesNotMatch(textOf(row), /可看图|图片输入|Image input/);
    }
  }
});

test('the Models tab says where prices come from in one line, with the explanation folded away; nothing is lost from the old Prices tab', async () => {
  const served = { ...TABLE, prices: { ...TABLE.prices }, unpriced: TABLE.unpriced };
  const answer = host({ pricing: served, models: { models: [...Object.keys(TABLE.prices).map((id) => model(id, { price: TABLE.prices[id] })), model('gpt-image-2'), model('odd-one')], showNew: true, untouched: true, pinned: 0, writable: true } });
  for (const [lang, note, reason, count] of [['zh', /费用按 ModelGo 官网定价估算，实际金额以 ModelGo 账单为准/, /按次计费/, /USD · 4 \/ 6 个模型有价格 · 读取于 /], ['en', /Costs are estimated using ModelGo’s published rates\. See your ModelGo bill for final charges/, /Billed per call/, /USD · 4 of 6 models priced · read /]]) {
    const { page } = await open({ lang, answer });
    page.find((n) => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: '-' } });
    await page.settle();
    const models = panel(page, 'models');
    const bar = within(models, (n) => n.props.className === 'mgo-pricebar')[0];
    assert.ok(bar, `${lang}: the price line is on the Models tab`);
    assert.match(textOf(bar), count, lang);
    assert.ok(within(bar, (n) => n.type === 'button' && /重新读取价格|Read prices again/.test(textOf(n))).length, `${lang}: read the prices again from here`);
    const about = within(bar, (n) => n.type === 'details')[0];
    assert.ok(about && !about.props.open, `${lang}: the explanation is folded`);
    const text = textOf(about);
    assert.match(text, note, lang);
    assert.match(text, /70%/, lang);
    assert.equal(within(about, (n) => n.type === 'a' && textOf(n) === 'feedback@modelgo.com')[0]?.props.href, 'mailto:feedback@modelgo.com', lang);
    const [guide, rules] = within(about, (n) => n.type === 'dl');
    assert.deepEqual(within(guide, (n) => n.type === 'dt').map((n) => textOf(n)),
      lang === 'zh' ? ['计价单位', '折扣基准', '费用估算'] : ['Unit prices', 'Discounts', 'Estimates']);
    assert.match(textOf(guide), note, lang);
    assert.match(textOf(guide), lang === 'zh' ? /输入 \/ 输出.*每百万 Token/ : /per million tokens.*input \/ output/, lang);
    assert.match(textOf(guide), lang === 'zh' ? /官方价.*折前标价/ : /official price.*list price/, lang);
    const details = within(bar, (n) => n.type === 'details')[1];
    assert.ok(details && !details.props.open && within(details, (n) => n === rules).length, lang);
    assert.match(textOf(rules), lang === 'zh' ? /法定节假日/ : /public holidays/, lang);
    // A model without a price says so in its row; why is in the hover hint.
    const none = within(models, (n) => /mgo-nop/.test(n.props.className ?? ''));
    assert.equal(none.length, 2, lang);
    assert.ok(none.some((n) => reason.test(n.props.title)), `${lang}: the reason is the hint`);
    // Banded and peak prices are still there: the peak line under the row, the bands behind "Banded".
    const opened = await openModels({ lang, answer });
    const long = rowOf(opened.page, 'long-context-demo');
    const toggle = within(long, (n) => n.type === 'button' && n.props['aria-expanded'] === false)[0];
    toggle.props.onClick();
    await opened.page.settle();
    const bands = textOf(within(rowOf(opened.page, 'long-context-demo'), (n) => n.props.className === 'mgo-item-rules')[0]);
    assert.match(bands, lang === 'zh' ? /按上下文分档 0–128K：\$2 \/ \$8 按上下文分档 128K以上：\$4 \/ \$16/ : /0–128K: \$2 \/ \$8 .*128K\+: \$4 \/ \$16/, lang);
    assert.match(textOf(within(rowOf(opened.page, 'peak-demo'), (n) => n.props.className === 'mgo-item-sub')[0]), lang === 'zh' ? /周一至周五|工作日/ : /weekdays/, lang);
    assert.doesNotMatch(opened.page.text(), /Asia\/Shanghai/, `${lang}: not the zone's internal name`);
  }
  const off = await open({ answer: host({ pricing: { enabled: false } }) });
  assert.match(off.page.text(), /switched off/);
});

test('a catalog that cannot be read is explained in words; the hint has the code, status and host, never the address', async () => {
  for (const [lang, words, custom] of [['zh', /读不到官网价格目录，请检查网络后重试/, /读不到价格目录（prices\.example\.com）/], ['en', /The ModelGo price catalog cannot be read\. Check your network and try again/, /The price catalog at prices\.example\.com cannot be read/]]) {
    const official = await open({ lang, answer: host({ pricing: { enabled: true, problem: { code: 'SERVER', status: 503, source: { kind: 'official', host: 'modelgo-web-api.modelgo.ai' } } } }) });
    const text = official.page.text();
    assert.match(text, words, lang);
    assert.doesNotMatch(text, /api\/v1|https?:/, `${lang}: no address on the page`);
    const alert = official.page.find((n) => n.props.role === 'alert')[0];
    assert.match(alert.props.title, /SERVER · HTTP 503 · modelgo-web-api\.modelgo\.ai$/, lang);
    assert.ok(button(official.page, lang === 'zh' ? /重试/ : /Try again|Retry/), `${lang}: one click to try again`);
    const other = await open({ lang, answer: host({ pricing: { enabled: true, problem: { code: 'UNREACHABLE', source: { kind: 'custom', host: 'prices.example.com' } } } }) });
    assert.match(other.page.text(), custom, lang);
  }
});

test('a peak time zone is named in words: Beijing time, a fixed offset, or the zone itself', async () => {
  const zones = { ...TABLE, prices: { 'zone-a': { currency: 'USD', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, peaks: [
    { start: 540, end: 720, timeZone: 'Asia/Tokyo', days: ['mon'], input: 2, output: 2, cacheRead: 0, cacheWrite: 0, label: 'tokyo' },
    { start: 540, end: 720, timeZone: 'UTC', days: ['mon'], input: 2, output: 2, cacheRead: 0, cacheWrite: 0, label: 'utc' },
    { start: 540, end: 720, timeZone: 'America/New_York', days: ['sat', 'sun'], input: 2, output: 2, cacheRead: 0, cacheWrite: 0, label: 'ny' },
  ] } }, unpriced: [] };
  const zh = (await openModels({ lang: 'zh', answer: pricedHost(zones) })).page.text();
  assert.match(zh, /周一 09:00–12:00 高峰 \$2 \/ \$2（UTC\+9 时间）/);
  assert.match(zh, /周一 09:00–12:00 高峰 \$2 \/ \$2（UTC 时间）/);
  assert.match(zh, /周六、周日 09:00–12:00 高峰 \$2 \/ \$2（America\/New_York 时间）/, 'a zone with summer time keeps its name');
  const en = (await openModels({ lang: 'en', answer: pricedHost(zones) })).page.text();
  assert.match(en, /Peak hours Mon 09:00–12:00: \$2 \/ \$2 \(UTC\+9 time\)/);
});

test('the price source is named, not shown as an address', async () => {
  const OFFICIAL = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
  for (const [lang, name, page] of [['zh', 'ModelGo 官网价格目录', 'https://modelgo.ai/zh/models'], ['en', 'ModelGo price catalog', 'https://modelgo.ai/models']]) {
    const { page: view } = await open({ lang, answer: host({ pricing: { ...TABLE, url: OFFICIAL, source: { kind: 'official' } } }) });
    const link = view.find((n) => n.type === 'a' && n.children.join('') === name);
    assert.equal(link.length, 1, lang);
    assert.equal(link[0].props.href, page, `${lang}: the website's price page in the page language`);
    assert.equal(link[0].props.target, '_blank');
    assert.doesNotMatch(view.text(), /modelgo-web-api|\/api\/v1\/catalog/, `${lang}: no internal address on the page`);
  }
  const custom = 'https://prices.example.com/team/catalog/models';
  for (const [lang, label] of [['zh', '自定义目录 · prices.example.com'], ['en', 'Custom catalog · prices.example.com']]) {
    const { page: view } = await open({ lang, answer: host({ pricing: { ...TABLE, url: custom, source: { kind: 'custom', host: 'prices.example.com' } } }) });
    const shown = view.find((n) => n.children.join('') === label);
    assert.equal(shown.length, 1, lang);
    assert.equal(shown[0].props.title, custom, `${lang}: the full address is in the hover hint`);
    assert.doesNotMatch(view.text(), /\/team\/catalog/, `${lang}: the path is not shown`);
  }
});

test('a model row shows its list price per million tokens', async () => {
  const { page } = await open({ answer: host({ models: { models: [model('gpt-5', { price: TABLE.prices['gpt-5'] }), model('b')], showNew: true, untouched: true, pinned: 0, writable: true } }) });
  const cells = page.find((n) => n.props.className === 'mgo-pcell' && within(n, (m) => m.props.className === 'mgo-now').length);
  assert.deepEqual(cells.map((n) => textOf(n)), ['$1.25 / $10'], 'from the model list, before or without the price list');
  assert.match(cells[0].props.title, /cache read \$0\.125/);
});

const costToolbar = {};
/** The browser's popover, as far as the turn cost uses it: `toggle(state)` is the event it sends when it opened or closed. */
const costPopover = () => {
  const listeners = new Set();
  return { style: {}, offsetWidth: 336, offsetHeight: 240, parentElement: { getBoundingClientRect: () => ({ top: 600, bottom: 628, left: 300 }) }, showPopover() { this.shown = true; }, addEventListener: (name, run) => { if (name === 'toggle') listeners.add(run); }, removeEventListener: (name, run) => listeners.delete(run),
    toggle: (newState) => { for (const run of [...listeners]) run({ newState }); } };
};
function costClient(lang = 'en', pricing = TABLE) {
  const marker = { closest: (selector) => selector === '[data-turn-tail]' ? {
    querySelector: (group) => group.includes('_endInfo') ? costToolbar : null,
  } : null };
  const dialog = costPopover();
  return loadClient({ lang, answer: host({ pricing }), elementFor: ({ props }) => {
    if (props.className === 'mgo-cost-anchor') return marker;
    if (props.role === 'dialog') return dialog;
    return null;
  } });
}
/** A DSH whose reply has no toolbar this plugin knows. */
const barToolbar = (lang, pricing = TABLE) => {
  const dialog = costPopover();
  return loadClient({ lang, answer: host({ pricing }), elementFor: ({ props }) => (props.role === 'dialog' ? dialog : null) });
};

const openTurnCost = async (tail) => {
  const trigger = tail.find((n) => n.props.className === 'mgo-cost-trigger')[0];
  assert.equal(trigger.props['aria-expanded'], false);
  assert.equal(trigger.props['aria-haspopup'], 'dialog');
  assert.equal(within(trigger, (n) => n.type === 'svg' && n.props['aria-hidden']).length, 1);
  trigger.props.onClick();
  await tail.settle();
  const dialog = tail.find((n) => n.props.role === 'dialog')[0];
  assert.ok(dialog.props.ref.current.shown);
  return dialog;
};

test('the usage toolbar shows only this turn’s amount and opens itemized ModelGo calls', async () => {
  const client = costClient();
  const definition = client.definitions.find((d) => d.kind === 'modelgo-cost');
  const message = (turn, model, time, usage, provider = 'modelgo') => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider, model } }, usage } });
  const peakTime = Date.parse('2026-12-21T02:00:00Z');
  const offTime = Date.parse('2026-12-21T05:00:00Z');
  const calls = {
    1: [message(1, 'gpt-5', offTime, { inputTokens: 1200, cacheReadTokens: 800, outputTokens: 300 })],
    2: [
      message(2, 'peak-demo', peakTime, { inputTokens: 50_000, cacheWriteTokens: 4_000, outputTokens: 2_000 }),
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
  const turn2 = host$('peak-demo', calls[2][0]) + host$('long-context-demo', calls[2][1]);
  const tail = client.mount(TAIL, { turn: { data: new Map([[location.key, location.value]]) } });
  await tail.settle();
  assert.equal(tail.find((n) => n.type === 'portal')[0].props.target, costToolbar);
  assert.equal(tail.text(), `$${turn2.toFixed(4)}*`, 'partial amount excludes the unpriced call');
  assert.equal(tail.find((n) => n.props.className === 'mgo-tool').length, 0);
  const dialog = await openTurnCost(tail);
  const rows = tail.text();
  assert.match(rows, /1 call has no price/);
  assert.match(rows, /See your ModelGo bill for final charges/);
  assert.match(rows, /Peak hours 09:00–12:00/);
  assert.match(rows, /128K\+/);
  assert.match(rows, /input 50,000 · cache read 0 · cache write 4,000 · output 2,000/);
  assert.match(rows, /input 130,000 · cache read 0 · output 1,000/);
  assert.match(rows, /odd-one no price/);
  assert.match(rows, /Uncached input 180,000 tok/);
  assert.match(rows, /Cache write 4,000 tok/);
  assert.match(rows, new RegExp(`Conversation \\$${(host$('gpt-5', calls[1][0]) + turn2).toFixed(4)}`), 'what the conversation came to so far');
  assert.doesNotMatch(rows, /gpt-5|Loaded part/);
  dialog.props.ref.current.toggle('open');
  await tail.settle();
  assert.equal(tail.find((n) => n.props.role === 'dialog').length, 1, 'its own opening does not close it');
  // The browser closes it on a press outside; the button must know, or the next press would only catch up (React 18).
  dialog.props.ref.current.toggle('closed');
  await tail.settle();
  assert.equal(tail.find((n) => n.props.role === 'dialog').length, 0);
  await openTurnCost(tail);

  // History that starts mid-conversation says so instead of passing for the whole.
  const partial = definition.start({}, { event: { type: 'turn/start', data: { turn: 7 } } }, { previous: () => undefined });
  const cut = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', definition.update({ state: partial }, { event: calls[1][0] })]]) } });
  await cut.settle();
  await openTurnCost(cut);
  assert.match(cut.text(), /Loaded part/);
});

const ENTRY = 'sidebar.panellist#modelgo-usage';
const USAGE_SLOT = 'main#modelgo-usage';
const ticks = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((done) => setImmediate(done)); };

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const usageRows = [
  { t: NOW - 3 * DAY, m: 'gpt-5', s: 'sess-a', i: 2000, o: 400, cr: 8000, cw: 0, c: 0.0075 },
  { t: NOW - 60_000, m: 'claude-sonnet-5', s: 'sess-b', i: 6200, o: 1350, cr: 18400, cw: 1200, c: 0.0441, tier: '20 万以上', tierEn: 'over 200K', ft: 1850, d: 21850 },
  { t: NOW - 30_000, m: 'deepseek-flash', s: 'sess-b', i: 900, o: 300, cr: 0, cw: 0, c: 0.0002, peak: '09:00–12:00', pv: 2, ft: 420, d: 3420 },
  { t: NOW - 10_000, m: 'odd-one', i: 50, o: 5, cr: 0, cw: 0, d: 640, x: 'error', xc: 'RATE_LIMIT' },
];
/**
 * Rows as the Host records them when `official` gives a call's official cost: each compared call
 * carries it (`oc`) and its currency, fixed when it was made (lib/usage.js usageRow).
 */
const recorded = (rows, official) => rows.map((row) => {
  const oc = row.c === undefined ? undefined : official(row);
  return Number.isFinite(oc) ? { ...row, cur: 'USD', oc } : row;
});
const USAGE = (range = '7d', { official, ...more } = {}) => ({ enabled: true, currency: 'USD', file: '/home/me/.dsh/plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl', ...summarize(official ? recorded(usageRows, official) : usageRows, { now: NOW, range, currency: 'USD', ...more }) });
const usageHost = (over = {}) => host({ pricing: TABLE, usage: USAGE(), ...over });
const openUsage = async (options) => {
  const client = loadClient(options);
  await ticks();
  const page = client.mount(USAGE_SLOT);
  await page.settle();
  return { ...client, page };
};

test('the sidebar uses the panel brand mark at the size requested by DSH', async () => {
  const { mount, page } = await openUsage({ lang: 'zh', answer: usageHost() });
  const brand = page.find((n) => n.props.className === 'mgo-brand mgo-grow')[0];
  const logo = within(brand, (n) => n.type === 'img')[0];
  for (const [props, size] of [[{}, 18], [{ size: 16 }, 16]]) {
    const entry = mount(ENTRY, props);
    await entry.settle();
    const icon = entry.find((n) => n.type === 'img')[0];
    assert.equal(icon.props.src, logo.props.src);
    assert.equal(icon.props.width, size);
    assert.equal(icon.props.height, size);
    assert.equal(icon.props.style.objectFit, 'contain');
    assert.equal(icon.props.alt, '');
  }
});

test('the sidebar entry is "ModelGo" and opens the whole page on usage', async () => {
  for (const lang of ['zh', 'en']) {
    const { slots, page } = await openUsage({ lang, answer: usageHost() });
    assert.equal(slots.get(ENTRY).options.label(), 'ModelGo');
    assert.doesNotMatch(page.text(), /ModelGo 用量|ModelGo usage/, 'the tab is the title');
    assert.equal(page.find((n) => n.props.role === 'tab').length, 4, lang);
    assert.equal(page.find((n) => n.props['aria-selected'] === true)[0].props.id, 'mgo-tab-usage');
    assert.equal(page.find((n) => n.props.className === 'mgo-hero').length, 1, 'the top block is there');
  }
});

test('the usage page: totals, a chart and activity, vendors and models with logos, rules, projects, sessions, the latest calls', async () => {
  const { page, calls } = await openUsage({ lang: 'zh', answer: usageHost(), services: ['connection', 'uiConversation', 'sessions'], titles: { 'sess-b': { title: '重构支付回调', cwd: '/Users/me/dev/pay/tarspay' }, 'sess-a': { cwd: '/Users/me/dev/ai/modelgo/' } } });
  const text = page.text();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.usage').map((c) => c.payload), [{ range: '7d' }]);
  for (const range of ['今天', '近 7 天', '近 30 天', '全部']) assert.match(text, new RegExp(range));
  assert.match(text, /估算费用 \$0\.0518/, 'the range estimate');
  assert.match(text, /调用次数 4 共 2 个会话/, 'sessions, calls outside a session left out');
  assert.match(text, /缓存命中 72%/);
  assert.match(text, /缓存省下/);
  const names = (key) => within(page.find((n) => n.props.className === `mgo-box mgo-box-${key}`)[0], (n) => n.type === 'strong').map((n) => n.children.join(''));
  const group = () => page.find((n) => n.props['aria-label'] === '用量分布' && n.props.role === 'group')[0];
  for (const [label, expected] of [
    ['模型系列', ['Claude', 'GPT', 'DeepSeek', '其他']],
    ['模型', ['claude-sonnet-5', 'gpt-5', 'deepseek-flash', 'odd-one']],
    ['项目', ['tarspay', 'modelgo', '未关联项目']],
  ]) {
    const option = () => within(group(), (n) => n.type === 'button' && textOf(n) === label)[0];
    if (label !== '模型系列') {
      option().props.onClick();
      await page.settle();
    }
    assert.equal(option().props['aria-pressed'], true);
    assert.deepEqual(names('distribution'), expected);
    assert.match(boxText(page, 'distribution'), /费用占比 调用次数 Token 估算费用/);
    for (const el of page.find((n) => n.type === 'strong' && /mgo-ellipsis/.test(n.props.className ?? ''))) assert.equal(el.props.title, textOf(el));
  }
  assert.equal(calls.filter((c) => c.method === 'modelgo.usage').length, 1);
  assert.deepEqual(names('rules'), ['长上下文', '高峰时段']);
  assert.ok(page.find((n) => n.props.className?.startsWith?.('mgo-logo')).length >= 8, 'vendor marks');
  assert.match(text, /重构支付回调/, 'a session shows by its title');
  assert.match(text, /未命名会话 modelgo \d{1,2}\/\d{1,2} \d\d:\d\d/, 'one without a title is named as such, with its time');
  assert.doesNotMatch(text, /#sess|sess-a/, 'never by its internal id');
  const untitled = page.find((n) => n.type === 'strong' && n.children.join('') === '未命名会话');
  assert.equal(untitled[0].props.title, '未命名会话', 'no internal id in the hover hint either');
  assert.match(boxText(page, 'sessions'), /会话 最近调用 调用次数 Token 估算费用/);
  assert.equal(within(page.find((n) => n.props.className === 'mgo-details')[0], (n) => n.props.className === 'mgo-est').length, 0);
  assert.match(text, /非会话调用/);
  assert.match(text, /20 万以上/);
  assert.match(text, /· 缓存写 1,200/, 'cache writes are named in the token tile when there are any');
  assert.doesNotMatch(text, /over 200K/);
  assert.match(text, /高峰时段 09:00–12:00/);
  assert.match(text, /无价格/);
  const chart = page.find((n) => n.props.className === 'mgo-chart')[0];
  assert.match(chart.props['aria-label'], /输入 .+输出/);
  assert.ok(within(chart, (n) => n.type === 'path' && n.props.stroke).length >= 2, 'input and output traces');
  const mix = page.find((n) => n.props.className === 'mgo-box mgo-mix')[0];
  assert.equal(within(mix, (n) => n.props.className === 'mgo-mix-row').length, 4);
  assert.match(textOf(mix), /按 Token.*按调用次数.*按费用/);
  assert.equal(page.find((n) => /^mgo-heat-day l/.test(n.props.className ?? '') && n.props['aria-label']).length >= 13 * 7 - 6, true, 'a square a day');
  // Every amount says it is an estimate, and the page says what it is not.
  const amounts = page.find((n) => n.props.className === 'mgo-amt');
  assert.ok(amounts.length > 10);
  assert.ok(amounts.every((n) => n.props.title === '按 ModelGo 官网定价估算'));
  assert.match(text, /实际金额以 ModelGo 账单为准/);
  assert.doesNotMatch(text, /不是实际账单/);
  assert.match(text, /不存储对话内容或密钥/);
  assert.match(text, /usage-modelgo\.jsonl/);
});

test('Token activity spans the row above trend and model mix, grouping only retained days by day, Monday week or running total', async () => {
  const now = new Date(2027, 0, 5, 12).getTime();
  const row = (day, i) => ({ t: new Date(2027, 0, day, 10).getTime(), m: 'gpt-5', i, cr: 3, cw: 2, o: 5 });
  const usage = { enabled: true, ...summarize([row(0, 10), row(3, 30), row(4, 70), row(5, 150)], { now, range: 'today' }) };
  const { page, calls } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  const order = page.find((n) => /^(mgo-hero mgo-usage-hero|mgo-box mgo-box-(activity|chart))$/.test(n.props.className)).map((n) => n.props.className);
  assert.deepEqual(order, ['mgo-hero mgo-usage-hero', 'mgo-box mgo-box-activity', 'mgo-box mgo-box-chart']);
  const grid = page.find((n) => n.props.className === 'mgo-usage-grid')[0];
  assert.deepEqual(grid.children.map((n) => n.props.className), ['mgo-box mgo-box-chart', 'mgo-box mgo-mix']);
  const activity = page.find((n) => n.props.className === 'mgo-box mgo-box-activity')[0];
  const heading = within(activity, (n) => n.type === 'h3')[0];
  assert.deepEqual(heading.children, ['Token 活动']);
  assert.match(textOf(activity), /近 13 周（2026-10-12 至 2027-01-05），不随上方时间范围变化/, 'the time it covers is written out');
  const columns = within(activity, (n) => n.props.className === 'mgo-heat-week');
  assert.equal(columns.length, 50, 'Monday columns from February 2026 through January 5, 2027');
  assert.equal(columns.filter((n) => !n.props['aria-hidden']).length, 13);
  assert.equal(within(activity, (n) => n.props.className === 'mgo-months').map(textOf)[0], '2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月 1月');
  const cells = () => page.find((n) => /^mgo-heat-day l/.test(n.props.className)).map((n) => n.props['aria-label']);
  assert.equal(cells().length, 86, 'no zero usage inferred from missing history');
  assert.match(cells().at(-1), /2027-01-05 · 160 Token · 1 次调用/);
  assert.ok(cells().some((s) => s.startsWith('2026-12-31 · 20 Token')));
  button(page, /^每周$/).props.onClick();
  await page.settle();
  assert.equal(cells().length, 13, 'weekly totals exclude the unavailable months');
  assert.match(cells().at(-2), /2026-12-28 – 2027-01-03 · 60 Token · 2 次调用/);
  assert.match(cells().at(-1), /2027-01-04 – 2027-01-05 · 240 Token · 2 次调用/);
  assert.equal(button(page, /^累计总量$/), undefined, 'not a total of all time');
  button(page, /^13 周累计$/).props.onClick();
  await page.settle();
  assert.match(cells().at(-1), /2027-01-05 · 300 Token · 4 次调用/);
  assert.match(cells().at(-2), /2027-01-04 · 140 Token · 3 次调用/);
  assert.equal(calls.filter((c) => c.method === 'modelgo.usage').length, 1);
});

test('Token activity distinguishes zero usage and four intensities, with equal usage in the same shade', async () => {
  const now = new Date(2027, 0, 6, 12).getTime();
  const rows = [1, 4, 9, 16, 16].map((i, n) => ({ t: new Date(2027, 0, n + 2, 10).getTime(), m: 'gpt-5', i, cr: 0, cw: 0, o: 0 }));
  const usage = { enabled: true, ...summarize(rows, { now, range: 'today' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  const cells = page.find((n) => /^mgo-heat-day l/.test(n.props.className));
  assert.deepEqual(cells.slice(-6).map((n) => n.props.className.split(' ')[1]), ['l0', 'l1', 'l2', 'l3', 'l4', 'l4']);
});

test('the Token activity tooltip holds in both themes: more use is the lighter blue in the dark one, so it does not call it darker', async () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const light = (theme, n) => { const [, hex] = source.match(new RegExp(`\\n      ${theme}\\.mgo-heat-day\\.l${n}\\{background:#([0-9a-f]{6})\\}`)); return parseInt(hex.slice(0, 2), 16) * 0.2126 + parseInt(hex.slice(2, 4), 16) * 0.7152 + parseInt(hex.slice(4), 16) * 0.0722; };
  assert.ok(light('', 4) < light('', 1));
  assert.ok(light('body\\[data-ds-dark-theme\\] ', 4) > light('body\\[data-ds-dark-theme\\] ', 1));
  for (const lang of LANGS) {
    const { page } = await openUsage({ lang, answer: usageHost() });
    const note = textOf(page.find((n) => n.props.className === 'mgo-box mgo-box-activity')[0]);
    assert.match(note, lang === 'zh' ? /蓝色越明显，Token 越多/ : /Stronger blues mean more tokens/);
    assert.doesNotMatch(note, /越深|越浅|dark|light/i);
  }
});

test('the usage page in English, empty, and with estimates off', async () => {
  const en = await openUsage({ lang: 'en', answer: usageHost() });
  for (const words of [/Last 7 days/, /Last 30 days/, /Model family/, /Model/, /Project/, /Session details/, /Latest calls/, /Usage trend/, /Activity/, /Cache savings/, /Long-context and peak pricing/, /Estimated using ModelGo’s published rates/, /See your ModelGo bill for final charges/, /over 200K/]) assert.match(en.page.text(), words);
  assert.doesNotMatch(en.page.text(), /20 万以上/, 'a band is named in the page language');

  const empty = await openUsage({ lang: 'zh', answer: usageHost({ usage: { enabled: true, currency: 'USD', ...summarize([], { now: NOW }) } }) });
  assert.equal(button(empty.page, /清空记录/), undefined, 'nothing to clear');
  assert.equal(button(empty.page, /^价格表$/), undefined, 'prices live on the Models tab');

  const off = await openUsage({ lang: 'zh', answer: host({ pricing: { enabled: false }, usage: { enabled: false } }) });
  assert.match(off.page.text(), /费用估算已关闭/, 'the page stays, and says why there is no usage');
});

test('no records yet: show first-use actions instead of an empty dashboard', async () => {
  const none = { usage: { enabled: true, currency: 'USD', file: '/x/usage-modelgo.jsonl', ...summarize([], { now: NOW }) } };
  const { page, nav } = await openUsage({ lang: 'zh', answer: usageHost(none), services: ['connection', 'uiConversation', 'uiWorkspace'] });
  // The usage tab only: the price tab, mounted behind it, lists real models.
  let text = '';
  page.find((n, said) => { if (n.props.id === 'mgo-panel-usage') text = said.replace(/\s+/g, ' '); return false; });
  // Under it only the folded self-check.
  text = text.split('连接自检与更新')[0];
  assert.match(text, /已连接，开始第一次对话吧/);
  assert.match(text, /选择一个 ModelGo 模型并发送消息/);
  assert.equal(page.find((n) => n.props.className === 'mgo-chart').length, 0);
  assert.doesNotMatch(text, /估算费用 \$0|Token 0|NaN|undefined/);
  button(page, /^选择模型$/).props.onClick();
  await page.settle();
  assert.equal(panel(page, 'models').props.hidden, false);
  button(page, /^用量统计$/).props.onClick();
  await page.settle();
  assert.doesNotMatch(text, /gpt-5|claude|deepseek|示例/i, 'no sample data');
  assert.doesNotMatch(text, /0\.7\.0/, 'no talk of older versions on a fresh start');
  const start = button(page, /^新建会话$/);
  assert.ok(start);
  start.props.onClick();
  assert.deepEqual(nav, [['startSession']]);

  // A host without uiWorkspace: the line is there, the button is not.
  const failed = await openUsage({ lang: 'zh', answer: usageHost(none), discover: async () => ({ ok: false, error: { message: 'timed out' } }) });
  assert.doesNotMatch(textOf(panel(failed.page, 'usage')), /已连接/);
  const plain = await openUsage({ lang: 'en', answer: usageHost(none) });
  assert.match(plain.page.text(), /Send a message to get started/);
  assert.equal(button(plain.page, /^New session$/), undefined);
});

const VIEW = 'conversation.view#modelgo-session';
const sessionAnswer = (sessionId) => {
  const rows = usageRows.filter((row) => row.s === sessionId);
  const s = summarize(rows, { now: NOW, range: 'all' });
  return { enabled: true, currency: 'USD', sessionId, total: s.total, byModel: s.byModel, shareBy: s.shareBy, timing: s.timing, recent: s.recent, since: s.since, calls: rows.map((row) => callOf(row)), catalog: 'ok' };
};
const openSession = async (options, sessionId = 'sess-b') => {
  const client = loadClient(options);
  await ticks();
  const view = client.mount(VIEW, { sessionId });
  await view.settle();
  return { ...client, view };
};

test('the session\'s "ModelGo" tab: this session\'s cost, models, cache hits and timing, and "Settings" to the sidebar page', async () => {
  const { slots, view, calls, nav } = await openSession({ lang: 'zh', answer: usageHost({ sessionUsage: sessionAnswer('sess-b') }), services: ['connection', 'uiConversation', 'layout'] });
  assert.equal(slots.get(VIEW).options.label(), 'ModelGo');
  assert.ok(slots.get(VIEW).options.order > 0, 'after Chat');
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.sessionUsage').map((c) => c.payload), [{ sessionId: 'sess-b' }]);
  const text = view.text();
  assert.match(text, /本会话用量/);
  assert.match(text, /估算费用 包含标题生成、上下文压缩等辅助调用。 \$0\.0443/, 'this session only');
  assert.match(text, /调用次数 2/);
  assert.match(text, /缓存命中率 缓存读 ÷ 全部输入 69%/, '18,400 of 26,600 input tokens read from the cache');
  assert.match(text, /平均首字 1\.14 s/);
  assert.match(text, /平均耗时 12\.6 s/);
  const models = within(view.find((n) => n.props.className === 'mgo-box mgo-box-models')[0], (n) => n.type === 'strong').map((n) => n.children.join(''));
  assert.deepEqual(models, ['claude-sonnet-5', 'deepseek-flash']);
  assert.doesNotMatch(text, /gpt-5|odd-one/, 'other sessions are left out');
  assert.match(text, /正在加载会话轮次/, 'turns come from the host\'s fold, not the Chat view');
  assert.doesNotMatch(text, /打开“对话”页签后/);
  const settings = button(view, /设置/);
  assert.ok(settings);
  settings.props.onClick();
  assert.deepEqual(nav, [['selectPanel', 'modelgo-usage']]);

  // Without the host's layout there is no Settings button, and nothing breaks.
  const bare = await openSession({ lang: 'en', answer: usageHost({ sessionUsage: sessionAnswer('sess-b') }) });
  assert.equal(button(bare.view, /Settings/), undefined);
  assert.match(bare.view.text(), /Session usage/);
});

test('the session tab lists the cost of each turn the Chat view has loaded', async () => {
  const client = loadClient({ lang: 'en', answer: host({ pricing: TABLE, sessionUsage: sessionAnswer('sess-t') }) });
  await ticks();
  const definition = client.definitions.find((d) => d.kind === 'modelgo-cost');
  const time = Date.parse('2026-12-21T05:00:00Z');
  const message = (turn, model, usage) => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider: 'modelgo', model } }, usage } });
  let previous;
  let state;
  for (const [turn, events] of [[1, [message(1, 'gpt-5', { inputTokens: 1000, outputTokens: 100 })]], [2, []], [3, [message(3, 'gpt-5', { inputTokens: 2000, outputTokens: 200 }), message(3, 'odd-one', { inputTokens: 5, outputTokens: 5 })]]]) {
    state = definition.start({}, { event: { type: 'turn/start', data: { turn } } }, { previous: () => previous });
    for (const event of events) state = definition.update({ state }, { event });
    previous = { state };
  }
  const tail = client.mount(TAIL, { sessionId: 'sess-t', turn: { data: new Map([['modelgo-cost', state]]) } });
  await tail.settle();
  const view = client.mount(VIEW, { sessionId: 'sess-t' });
  await view.settle();
  const turns = within(view.find((n) => n.props.className === 'mgo-box mgo-box-turns')[0], (n) => n.type === 'strong').map((n) => n.children.join(''));
  assert.deepEqual(turns, ['Turn 3', 'Turn 1'], 'latest first; a turn without ModelGo calls is left out');
  const cost = (input, output) => estimateCall(TABLE.prices['gpt-5'], { inputTokens: input, outputTokens: output }, time).cost;
  assert.match(view.text(), new RegExp(`Turn 3 gpt-5 · odd-one · 1 call has no price and is not counted .*\\$${cost(2000, 200).toFixed(4)}`));
  assert.match(view.text(), new RegExp(`Turn 1 gpt-5 .*\\$${cost(1000, 100).toFixed(4)}`));
  assert.doesNotMatch(view.text(), /Only the turns loaded/, 'the whole conversation is loaded');

  // Another session's tab does not show these turns.
  const other = client.mount(VIEW, { sessionId: 'sess-other' });
  await other.settle();
  assert.doesNotMatch(other.text(), /Turn 3/);
});

test('opened straight away, the session tab lists each turn from the host\'s fold, with no Chat view drawn', async () => {
  const time = Date.parse('2026-12-21T05:00:00Z');
  const start = (turn) => ({ type: 'turn/start', time, data: { turn } });
  const message = (turn, model, usage) => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider: 'modelgo', model } }, usage } });
  const other = (turn) => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider: 'deepseek', model: 'x' } }, usage: { inputTokens: 1 } } });
  const events = { 'sess-t': [
    start(1), message(1, 'gpt-5', { inputTokens: 1000, outputTokens: 100 }),
    start(2), other(2),
    start(3), message(3, 'gpt-5', { inputTokens: 2000, outputTokens: 200 }), message(3, 'odd-one', { inputTokens: 5, outputTokens: 5 }),
  ] };
  for (const lang of ['zh', 'en']) {
    const client = loadClient({ lang, events, answer: host({ pricing: TABLE, sessionUsage: sessionAnswer('sess-t') }) });
    await ticks();
    assert.ok(client.definitions.some((d) => d.target === 'modelgo-turns'), 'a target of its own');
    const view = client.mount(VIEW, { sessionId: 'sess-t' });
    await view.settle();
    const turns = within(view.find((n) => n.props.className === 'mgo-box mgo-box-turns')[0], (n) => n.type === 'strong').map((n) => n.children.join(''));
    assert.deepEqual(turns, lang === 'zh' ? ['第 3 轮', '第 1 轮'] : ['Turn 3', 'Turn 1'], 'latest first; a turn without ModelGo calls is left out');
    const cost = (input, output) => estimateCall(TABLE.prices['gpt-5'], { inputTokens: input, outputTokens: output }, time).cost;
    assert.match(view.text(), new RegExp(`\\$${cost(2000, 200).toFixed(4)}`));
    assert.match(view.text(), new RegExp(`\\$${cost(1000, 100).toFixed(4)}`));
    assert.doesNotMatch(view.text(), /Only the turns loaded|仅统计已加载的轮次/, 'turn 1 is loaded');
  }
  // Only later turns loaded: listed, and said to be partial.
  const later = loadClient({ lang: 'en', events: { 'sess-t': events['sess-t'].slice(4) }, answer: host({ pricing: TABLE, sessionUsage: sessionAnswer('sess-t') }) });
  await ticks();
  const view = later.mount(VIEW, { sessionId: 'sess-t' });
  await view.settle();
  assert.match(view.text(), /Only the turns loaded in the conversation are listed\. .*Turn 3/);
  // Loaded turns without any ModelGo call: says why the list is empty.
  const none = loadClient({ lang: 'en', events: { 'sess-b': [start(7), other(7)] }, answer: host({ pricing: TABLE, sessionUsage: sessionAnswer('sess-b') }) });
  await ticks();
  const quiet = none.mount(VIEW, { sessionId: 'sess-b' });
  await quiet.settle();
  assert.match(quiet.text(), /The loaded turns made no ModelGo calls/);
});

test('on a host without per-session folds the tab still waits for the Chat view', async () => {
  const client = loadClient({ lang: 'zh', fold: false, answer: host({ pricing: TABLE, sessionUsage: sessionAnswer('sess-b') }) });
  await ticks();
  assert.equal(client.definitions.some((d) => d.target === 'modelgo-turns'), false);
  const view = client.mount(VIEW, { sessionId: 'sess-b' });
  await view.settle();
  assert.match(view.text(), /打开“对话”页签后即可查看各轮费用/);
});

test('a session without ModelGo calls: zeros and a line on how to start', async () => {
  const { view } = await openSession({ lang: 'zh', answer: usageHost({ sessionUsage: sessionAnswer('nobody') }) }, 'nobody');
  const text = view.text();
  assert.match(text, /本会话暂无 ModelGo 调用记录/);
  assert.match(text, /估算费用 \$0 /);
  assert.match(text, /缓存命中率 缓存读 ÷ 全部输入 0%/);
  assert.doesNotMatch(text, /打开“对话”页签后/, 'nothing to wait for');
});

test('no session tab while estimates are off, or on a host without session views', async () => {
  const off = loadClient({ answer: host({ pricing: { enabled: false } }) });
  await ticks();
  assert.equal(off.slots.has(VIEW), false);
  const old = loadClient({ answer: host({ pricing: TABLE }), undeclared: ['conversation.view'] });
  await ticks();
  assert.equal(old.slots.has(VIEW), false, 'silently absent');
  assert.ok(old.slots.has(ENTRY), 'the sidebar entry is still there');
  const failing = await openSession({ lang: 'en', answer: async (method) => (method === 'modelgo.pricing' || method === 'pricing' ? { ok: true, value: TABLE } : { ok: false, error: { code: 'boom', message: 'down' } }) });
  assert.match(failing.view.text(), /Could not load: down Try again/, 'a failed read says so and offers to try again');
});

test('ranges ask again, and clearing asks first', async () => {
  const { page, calls } = await openUsage({ lang: 'en', answer: usageHost({ usageClear: { cleared: true } }) });
  button(page, /^Today$/).props.onClick();
  await page.settle();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.usage').map((c) => c.payload.range), ['7d', 'today']);

  button(page, /^Clear records$/).props.onClick();
  await page.settle();
  assert.equal(calls.filter((c) => c.method === 'modelgo.usageClear').length, 0, 'not on the first click');
  button(page, /^Yes, clear every record$/).props.onClick();
  await page.settle();
  assert.equal(calls.filter((c) => c.method === 'modelgo.usageClear').length, 1);
  assert.match(page.text(), /Records cleared/);
  assert.equal(page.text().match(/Records cleared/g).length, 1, "said once");
});

test('the sidebar entry stays with cost estimates off, and is absent without the plugin\'s own calls or on a host without the panel list', async () => {
  const off = loadClient({ answer: host({ pricing: { enabled: false } }) });
  await ticks();
  assert.equal(off.slots.has(ENTRY), true, 'the page holds the key and models too');
  assert.equal(off.slots.has(USAGE_SLOT), true);

  const bare = loadClient({ answer: host({ pricing: TABLE }), services: [] });
  await ticks();
  assert.equal(bare.slots.has(ENTRY), false);

  // DSH builds that do not declare these slots: nothing is registered and nothing throws.
  const old = loadClient({ answer: host({ pricing: TABLE }), undeclared: ['sidebar.panellist', 'main'] });
  await ticks();
  assert.equal(old.slots.has(ENTRY), false);
  assert.equal(old.slots.has(USAGE_SLOT), false);
  assert.ok(old.slots.has(PAGE), 'the plugin page is still there');

  const failing = loadClient({ answer: async () => ({ ok: false, error: { code: 'boom', message: 'down' } }) });
  await ticks();
  assert.equal(failing.slots.has(ENTRY), true, 'a host that cannot answer still gets the page, where the key can be fixed');
});

const dayText = (time) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('a custom range: two dates inside retention, the reason said, every section asked for that range', async () => {
  const base = host({ pricing: TABLE });
  const answer = async (method, payload) => (method === 'usage' ? { ok: true, value: USAGE(payload?.range, payload) } : base(method, payload));
  // The page's day is the test's: midnight may pass between reading this file and getting here (test:clock).
  const { page, calls } = await openUsage({ lang: 'zh', answer, clock: () => NOW });
  button(page, /^自选$/).props.onClick();
  await page.settle();
  const asked = () => calls.filter((c) => c.method === 'modelgo.usage').map((c) => c.payload);
  assert.deepEqual(asked().at(-1), { range: 'custom', from: dayText(NOW - 6 * DAY), to: dayText(NOW) }, 'the last 7 days to start with');
  const dates = page.find((n) => n.type === 'input' && n.props.type === 'date');
  assert.equal(dates.length, 2);
  const min = dayText(new Date(new Date(NOW).setHours(0, 0, 0, 0)).setDate(new Date(NOW).getDate() - 89));
  assert.ok(dates.every((n) => n.props.min === min && n.props.max === dayText(NOW)), 'days past retention cannot be picked');
  assert.deepEqual(dates.map((n) => n.props['aria-label']), ['开始日期', '结束日期']);
  assert.ok(page.text().includes(`本地保留近 90 天的用量记录，最早可选日期为 ${min}。`));

  dates[0].props.onChange({ target: { value: dayText(NOW - DAY) } });
  await page.settle();
  assert.deepEqual(asked().at(-1), { range: 'custom', from: dayText(NOW - DAY), to: dayText(NOW) });
  assert.match(page.text(), /估算费用 \$0\.0443/, 'the totals follow the range');

  const before = asked().length;
  dates[0].props.onChange({ target: { value: '2001-01-01' } });
  await page.settle();
  assert.equal(asked().length, before, 'a day past retention typed in is not asked for');
  const rangeError = `请选择 ${min} 至 ${dayText(NOW)} 范围内的日期。`;
  assert.ok(page.text().includes(rangeError));
  dates[1].props.onChange({ target: { value: '2999-12-31' } });
  await page.settle();
  assert.equal(asked().length, before, 'future dates are not requested');
  assert.ok(page.text().includes(rangeError));

  page.find((n) => n.type === 'input' && n.props.type === 'date')[1].props.onChange({ target: { value: dayText(NOW - 3 * DAY) } });
  await page.settle();
  assert.ok(!page.text().includes(rangeError));
  assert.deepEqual(asked().at(-1), { range: 'custom', from: dayText(NOW - 3 * DAY), to: dayText(NOW - 3 * DAY) }, 'an end before the start moves both');
});

test('latest calls show 15 by default, expand in place, and reset on a range change', async () => {
  for (const [lang, count, more, less] of [['zh', 30, '展开剩余 15 条', '收起'], ['en', 16, 'Show 1 more call', 'Show less'], ['zh', 15], ['en', 5]]) {
    const rows = Array.from({ length: count }, (_, i) => ({ ...usageRows[0], t: NOW - (count - i) * 1000, i: i + 1 }));
    const usage = { enabled: true, currency: 'USD', ...summarize(rows, { now: NOW, range: '7d' }) };
    const { page, calls } = await openUsage({ lang, answer: usageHost({ usage }) });
    const toggle = () => page.find((n) => n.props['aria-controls'] === 'mgo-recent-calls')[0];
    const inputs = () => within(page.find((n) => n.props.id === 'mgo-recent-calls')[0], (n) => n.type === 'tr').map((row) => textOf(row.children[2]));
    const expected = usage.recent.map((r) => String(r.input));
    assert.deepEqual(inputs(), expected.slice(0, 15));
    if (!more) {
      assert.equal(toggle(), undefined);
      continue;
    }
    assert.equal(textOf(toggle()), more);
    for (const expanded of [true, false, true]) {
      toggle().props.onClick();
      await page.settle();
      assert.equal(toggle().props['aria-expanded'], expanded);
      assert.equal(textOf(toggle()), expanded ? less : more);
      assert.deepEqual(inputs(), expanded ? expected : expected.slice(0, 15));
    }
    assert.equal(calls.filter((c) => c.method === 'modelgo.usage').length, 1);
    button(page, /^(今天|Today)$/).props.onClick();
    await page.settle();
    assert.equal(toggle().props['aria-expanded'], false);
    assert.deepEqual(inputs(), expected.slice(0, 15));
  }
});

test('the timing section: latency, duration, speed, failures, per model, and a time column', async () => {
  for (const [lang, words] of [
    ['zh', [/调用性能 耗时包含本机与 ModelGo 之间的网络传输时间/, /平均首字延迟 1\.14 s/, /首字延迟 P50 420 ms · P95 1\.85 s/, /平均总耗时 12\.6 s/, /输出速度/, /失败率 33%/, /1 次失败/, /模型性能/, /首字延迟 P95/, /1 次调用缺少耗时记录，未纳入性能统计/, /已统计 3 \/ 4 次调用/]],
    ['en', [/Request performance Times include network latency/, /Avg. first output 1\.14 s/, /First output P50 420 ms · P95 1\.85 s/, /Avg. duration 12\.6 s/, /Output speed/, /Failure rate 33%/, /First output P95/, /1 call was excluded due to missing timing data/, /1 failed/]],
  ]) {
    const { page } = await openUsage({ lang, answer: usageHost() });
    const text = page.text();
    for (const w of words) assert.match(text, w, `${lang}: ${w}`);
    const timing = page.find((n) => n.props.className === 'mgo-box mgo-box-timing')[0];
    const models = within(timing, (n) => n.props.className === 'mgo-ellipsis').map(textOf);
    assert.doesNotMatch(textOf(timing), /0\\.7\\.0/);
    const info = within(timing, (n) => n.props.id === 'mgo-timing-note')[0];
    assert.equal(info.props.role, 'tooltip');
    assert.match(textOf(info), lang === 'zh' ? /缺少耗时记录/ : /missing timing data/);
    assert.deepEqual(models, ['deepseek-flash', 'claude-sonnet-5', 'odd-one'], `${lang}: fastest first output first; one with no output last`);
    assert.ok(within(timing, (n) => n.props.className?.startsWith?.('mgo-logo')).length >= 3, 'vendor marks');
    const head = page.find((n) => n.props.className === 'mgo-box mgo-box-recent')[0];
    assert.ok(within(head, (n) => n.type === 'th').some((n) => n.children.join('') === (lang === 'zh' ? '耗时' : 'Time')));
    assert.match(text, /420 ms \/ 3\.42 s/);
    assert.doesNotMatch(text, /专属折扣|exclusive discount/i);
  }
});

test('performance clearly distinguishes calls without timing from zero latency', async () => {
  const usage = { enabled: true, currency: 'USD', ...summarize([usageRows[0]], { now: NOW, range: '7d' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  const timing = boxText(page, 'timing');
  assert.match(timing, /已统计 0 \/ 1 次调用/);
  assert.match(timing, /所选时段暂无耗时数据/);
  assert.doesNotMatch(timing, /0 ms|0%|0\.7\.0|模型性能|响应耗时构成/);
});

test('distribution distinguishes unknown cost shares from zero and falls back to tokens when unpriced', async () => {
  for (const priced of [true, false]) {
    const usage = { enabled: true, currency: 'USD', ...summarize(priced ? usageRows : [usageRows.at(-1)], { now: NOW, range: '7d' }) };
    const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
    const table = page.find((n) => n.type === 'table' && n.props['aria-label'] === '用量分布')[0];
    const row = within(table, (n) => n.type === 'tr').at(-1);
    const cells = within(row, (n) => n.type === 'td');
    assert.equal(cells[0].props['data-label'], priced ? '费用占比' : 'Token 占比');
    assert.equal(textOf(cells[0]), priced ? '—' : '100%');
    assert.equal(textOf(cells.at(-1)), '—');
  }
});

// ------------------------------------------------------------------ peak-hour hint
const DOCK = 'conversation.input.dock#@model-go/dsh-modelgo-provider/peak-hint';
const ENDS = Date.now() + 90 * 60_000;
const PEAK = { enabled: true, peak: true, model: 'peak-demo', currency: 'USD', rate: 2, endsAt: ENDS, end: '23:59', timeZone: 'Asia/Shanghai', current: { input: 1, output: 4 },
  cheaper: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', input: 0.25, output: 1, inputOff: 0.75, outputOff: 0.75 }, { id: 'gpt-5-mini', name: 'gpt-5-mini', input: 0.5, output: 2, inputOff: 0.5, outputOff: 0.5 }] };
const using = (model, provider = 'modelgo') => ({ sessionId: 'sess-1', useProjection: (key) => (key === 'modelSelection' ? { lastUsed: { provider, model }, next: { provider, model } } : undefined), useAccess: () => true });
const openDock = async ({ hint = PEAK, model = 'peak-demo', provider, lang = 'zh', session, props } = {}) => {
  const client = loadClient({ lang, answer: host({ pricing: TABLE, peakHint: hint }), session });
  await ticks();
  const dock = client.mount(DOCK, props ?? using(model, provider));
  await dock.settle();
  return { ...client, dock };
};

test('the peak hint sits above the message box: the multiplier, the end, two cheaper models with how much less, one click to switch', async () => {
  const picked = [];
  const { dock, calls } = await openDock({ session: { selectModel: async (request) => { picked.push(request); return { ok: true, value: { selected: request } }; } } });
  const text = dock.text();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.peakHint').map((c) => c.payload), [{ model: 'peak-demo' }]);
  assert.match(text, /高峰 ×2 peak-demo 至 \d\d:\d\d/);
  const info = dock.find((n) => n.props['aria-label'] === '高峰计费说明')[0];
  const tip = within(info, (n) => n.props.role === 'tooltip')[0];
  assert.equal(info.props['aria-describedby'], tip.props.id);
  assert.equal(info.props.tabIndex, 0);
  assert.equal(info.props.onFocus, info.props.onMouseEnter);
  assert.match(textOf(tip), /Asia\/Shanghai 时间 23:59 结束/, 'the rule\'s own clock when it differs from this one');
  assert.match(textOf(tip), /每百万 Token 输入 \$1.00 · 输出 \$4.00/);
  assert.match(textOf(tip), /实际费用以账单为准。/);
  assert.match(textOf(dock.find((n) => n.props.className === 'mgo-peak-note')[0]), /模型能力可能有所差异/, 'said on the bar itself, before any click');
  assert.match(text, /DeepSeek Flash 输入 −75% · 输出 −75% 切换并设为默认/);
  assert.match(text, /gpt-5-mini 输入 −50% · 输出 −50%/);
  assert.doesNotMatch(text, /专属折扣|折扣/);
  assert.equal(dock.find((n) => n.props.role === 'dialog' || n.props.autoFocus).length, 0, 'not a dialog, never takes focus');
  assert.equal(dock.find((n) => n.props.className?.startsWith?.('mgo-logo')).length, 2);
  dock.find((n) => n.type === 'button' && n.props['aria-label'] === '切换到 DeepSeek Flash 并设为新会话默认模型')[0].props.onClick();
  await dock.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(picked)), [{ sessionId: 'sess-1', provider: 'modelgo', model: 'deepseek-flash' }]);
  assert.match(dock.text(), /已切换至 DeepSeek Flash，下条消息生效。新会话默认使用该模型。/);
  assert.doesNotMatch(dock.text(), /高峰 ×2/, 'the peak line goes once switched');
});

test('the peak hint in English; without cheaper models it names the window only; without the host call it does not offer to switch', async () => {
  const en = await openDock({ lang: 'en', session: { selectModel: async () => ({ ok: true }) } });
  assert.match(en.dock.text(), /peak ×2 peak-demo until \d\d:\d\d/);
  assert.match(en.dock.text(), /DeepSeek Flash In −75% · Out −75% Switch & set default/);
  assert.equal(en.dock.find((n) => n.props.title === 'Mute all sessions for this peak period').length, 1);
  assert.match(en.dock.text(), /Based on current ModelGo rates/);
  assert.match(en.dock.text(), /Model capabilities may differ\./);

  const none = await openDock({ hint: { ...PEAK, cheaper: [] }, session: { selectModel: async () => ({ ok: true }) } });
  assert.match(none.dock.text(), /高峰 ×2/);
  assert.doesNotMatch(none.dock.text(), /更便宜|切换|模型能力可能有所差异/);

  const plain = await openDock({});
  assert.match(plain.dock.text(), /DeepSeek Flash/);
  assert.equal(button(plain.dock, /^切换并设为默认$/), undefined, 'a host without session.selectModel: the hint only informs');
  assert.match(plain.dock.text(), /模型能力可能有所差异/);
  assert.doesNotMatch(plain.dock.text(), /新会话/, 'nothing to switch, nothing to warn about');

  const denied = await openDock({ session: { selectModel: async () => ({ ok: true }) }, props: { ...using('peak-demo'), useAccess: () => false } });
  assert.equal(button(denied.dock, /^切换并设为默认$/), undefined, 'nor where this peer may not select');

  const failing = await openDock({ session: { selectModel: async () => ({ ok: false, error: { code: 'session/model-unavailable' } }) } });
  button(failing.dock, /^切换并设为默认$/).props.onClick();
  await failing.dock.settle();
  assert.match(failing.dock.text(), /切换失败，请在模型选择器中重试/);
});

test('a peak hint preserves an unchanged rate and a sub-percent reduction', async () => {
  const alt = { ...PEAK.cheaper[0], input: 1, output: 3.98, inputOff: 0, outputOff: 0.005 };
  const { dock } = await openDock({ hint: { ...PEAK, cheaper: [alt] } });
  assert.match(dock.text(), /DeepSeek Flash 输入 0% · 输出 −0.5%/);
});

/** The dock with a selection the test changes, as the host publishes it, and how often each draw asked for access. */
const liveDock = async ({ selection, hints = {}, access = () => true, localStorage, ...page }) => {
  const state = { selection, turns: [{ turn: 1, seq: 1 }] };
  let asked = 0;
  const client = loadClient({
    lang: 'zh', answer: async (name, payload) => (name === 'peakHint' ? { ok: true, value: (typeof hints === 'function' ? hints() : hints)[payload.model] ?? { enabled: true, peak: false } } : host({ pricing: TABLE })(name, payload)),
    session: { selectModel: async ({ provider, model }) => { state.selection = { ...state.selection, next: { provider, model } }; return { ok: true }; } },
    localStorage, ...page,
  });
  await ticks();
  const dock = client.mount(DOCK, { sessionId: 'sess-1', useProjection: (key) => ({ modelSelection: state.selection, turnOutline: state.turns })[key], useAccess: () => { asked += 1; return access(); } });
  await dock.settle();
  return { dock, state, asked: () => asked, calls: () => client.calls.filter((c) => c.method === 'modelgo.peakHint').map((c) => c.payload.model) };
};
const on = (model, provider = 'modelgo') => ({ provider, model });

test('the peak hint follows the model the next message uses, not the one last used', async () => {
  const picked = await liveDock({ selection: { lastUsed: on('gpt-5'), next: on('peak-demo') }, hints: { 'peak-demo': PEAK } });
  assert.match(picked.dock.text(), /^高峰 ×2 peak-demo 至/, 'switched to by hand, nothing sent yet');
  assert.deepEqual(picked.calls(), ['peak-demo']);
  const left = await liveDock({ selection: { lastUsed: on('peak-demo'), next: on('deepseek-chat', 'deepseek') }, hints: { 'peak-demo': PEAK } });
  assert.equal(left.dock.text(), '', 'already on another provider: nothing about the old model');
  assert.deepEqual(left.calls(), []);
  const initial = await liveDock({ selection: { lastUsed: on('peak-demo'), next: null }, hints: { 'peak-demo': PEAK } });
  assert.match(initial.dock.text(), /^高峰 ×2 peak-demo 至/, 'no choice recorded: the model last used');
});

test('switched from the hint: the confirmation stays until the next message or another choice', async () => {
  const swapped = async (lastUsed = 'peak-demo') => {
    const live = await liveDock({ selection: { lastUsed: on(lastUsed), next: on('peak-demo') }, hints: { 'peak-demo': PEAK } });
    button(live.dock, /^切换并设为默认$/).props.onClick();
    await live.dock.settle();
    assert.equal(live.state.selection.next.model, 'deepseek-flash');
    assert.match(live.dock.text(), /已切换至 DeepSeek Flash/, 'also once the host says the new model is next');
    return live;
  };
  const sent = await swapped();
  sent.state.selection = { lastUsed: on('deepseek-flash'), next: on('deepseek-flash') };
  await sent.dock.settle();
  assert.equal(sent.dock.text(), '');
  // The model switched to is the one used before the peak model was tried: only the new turn tells.
  const same = await swapped('deepseek-flash');
  same.state.turns = [...same.state.turns, { turn: 2, seq: 9 }];
  await same.dock.settle();
  assert.equal(same.dock.text(), '');
  const other = await swapped();
  other.state.selection = { ...other.state.selection, next: on('gpt-5') };
  await other.dock.settle();
  assert.equal(other.dock.text(), '');
  other.state.selection = { ...other.state.selection, next: on('deepseek-flash') };
  await other.dock.settle();
  assert.equal(other.dock.text(), '', 'picked by hand later: not said again');
  const back = await swapped();
  back.state.selection = { ...back.state.selection, next: on('peak-demo') };
  await back.dock.settle();
  assert.doesNotMatch(back.dock.text(), /已切换/, 'back on the model it was switched from');
  assert.match(back.dock.text(), /^高峰 ×2 peak-demo 至/);
});

test('the peak hint asks for access on every draw, shown or not, and never offers a switch that is not allowed', async () => {
  const quiet = await liveDock({ selection: { lastUsed: null, next: null } });
  assert.equal(quiet.dock.text(), '');
  let may = false;
  const denied = await liveDock({ selection: { lastUsed: null, next: on('peak-demo') }, hints: { 'peak-demo': PEAK }, access: () => may });
  assert.ok(quiet.asked() > 0);
  assert.equal(denied.asked(), quiet.asked(), 'a Hook of the host: called as often with a hint as without');
  assert.match(denied.dock.text(), /DeepSeek Flash/);
  assert.equal(button(denied.dock, /^切换并设为默认$/), undefined);
  assert.doesNotMatch(denied.dock.text(), /新会话/);
  may = true;
  await denied.dock.settle();
  assert.ok(button(denied.dock, /^切换并设为默认$/), 'allowed again');
});

test('no peak hint off peak, for another provider, when switched off, or on a host without the row', async () => {
  assert.equal((await openDock({ hint: { enabled: true, peak: false } })).dock.text(), '');
  const other = await openDock({ provider: 'deepseek' });
  assert.equal(other.dock.text(), '');
  assert.equal(other.calls.filter((c) => c.method === 'modelgo.peakHint').length, 0, 'not even asked');
  assert.equal((await openDock({ hint: { enabled: false } })).dock.text(), '');
  const blank = await openDock({ props: { sessionId: 'sess-1', useProjection: () => undefined } });
  assert.equal(blank.dock.text(), '', 'no model chosen yet');

  const old = loadClient({ answer: host({ pricing: TABLE, peakHint: PEAK }), undeclared: ['conversation.input.dock'] });
  await ticks();
  assert.equal(old.slots.has(DOCK), false);
});

const peakSwitch = (page) => page.find((n) => n.props.role === 'switch' && n.props['aria-label'] === '高峰计费提醒')[0];

test('the peak setting follows new-model alerts, restores a previous mute and updates mounted conversations', async () => {
  let stored = JSON.stringify({ closed: { ['*|' + ENDS]: true, ['other|' + ENDS]: true } });
  const localStorage = {
    getItem: (key) => key === 'modelgo.peakHint' ? stored : null,
    setItem(key, value) { if (key === 'modelgo.peakHint') stored = value; },
  };
  const state = keeper([model('peak-demo')]);
  state.stored.peakHint = true;
  const writes = [];
  const answer = async (name, payload) => {
    if (name === 'savePeakHint') {
      writes.push(payload.enabled);
      state.stored.peakHint = payload.enabled;
    }
    if (name === 'models') return state.answer(name);
    return host({ pricing: TABLE, peakHint: { ...PEAK, enabled: state.stored.peakHint },
      newModels: { available: true, notice: true, recent: [], models: [] } })(name);
  };
  const options = { lang: 'zh', answer, localStorage };
  const { page, mount } = await open(options);
  assert.match(textOf(panel(page, 'models')), /新模型上线提醒.*高峰计费提醒 已静音至 .*取消静音/);
  assert.doesNotMatch(textOf(panel(page, 'usage')), /高峰计费提醒/);
  assert.equal(peakSwitch(page).props.checked, true);
  const dock = mount(DOCK, using('peak-demo'));
  await dock.settle();
  assert.equal(dock.text(), '');
  button(page, /^取消静音$/).props.onClick();
  await page.settle();
  await dock.settle();
  assert.match(dock.text(), /高峰 ×2/);
  assert.deepEqual(JSON.parse(stored).closed, { ['other|' + ENDS]: true });
  assert.deepEqual(writes, []);
  dock.find((n) => n.props['aria-label'] === '本时段内所有会话不再提示')[0].props.onClick();
  await page.settle();
  assert.ok(button(page, /^取消静音$/));
  await peakSwitch(page).props.onChange({ target: { checked: false } });
  await page.settle();
  await dock.settle();
  assert.equal(dock.text(), '');
  assert.equal(button(page, /^取消静音$/), undefined);
  const reopened = await open(options);
  assert.equal(peakSwitch(reopened.page).props.checked, false);
  const other = reopened.mount(DOCK, using('peak-demo'));
  await other.settle();
  await peakSwitch(reopened.page).props.onChange({ target: { checked: true } });
  await reopened.page.settle();
  await other.settle();
  assert.match(other.text(), /高峰 ×2/);
  assert.deepEqual(writes, [false, true]);
});

test('the peak setting handles read-only settings, disabled pricing and failed writes', async () => {
  for (const [writable, enabled] of [[false, true], [true, false], [true, true]]) {
    const { page } = await open({ lang: 'zh', answer: host({
      models: { models: [model('peak-demo')], showNew: true, untouched: true, pinned: 0, writable, peakHint: true },
      pricing: { ...TABLE, enabled }, savePeakHint: { refuse: { message: 'disk is full' } },
    }) });
    assert.equal(peakSwitch(page).props.disabled, !writable || !enabled);
    if (writable && enabled) {
      await peakSwitch(page).props.onChange({ target: { checked: false } });
      await page.settle();
      assert.equal(peakSwitch(page).props.checked, true);
      assert.match(textOf(panel(page, 'models')), /disk is full/);
    }
  }
});

test('each peak model a session is switched to is hinted; closing one closes them all for this session and period', async () => {
  const stored = new Map();
  const localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const OTHER = { ...PEAK, model: 'peak-other' };
  const live = await liveDock({ selection: { lastUsed: on('gpt-5'), next: on('peak-demo') }, hints: { 'peak-demo': PEAK, 'peak-other': OTHER }, localStorage });
  const pick = async (model) => { live.state.selection = { ...live.state.selection, next: on(model) }; await live.dock.settle(); return live.dock.text(); };
  assert.match(live.dock.text(), /^高峰 ×2 peak-demo 至/);
  assert.match(await pick('peak-other'), /^高峰 ×2 peak-other 至/, 'tried one after another, nothing sent');
  assert.match(await pick('peak-demo'), /^高峰 ×2 peak-demo 至/, 'back on the first: still there');
  live.dock.find((n) => n.type === 'button' && n.props['aria-label'] === '关闭提示')[0].props.onClick();
  await live.dock.settle();
  assert.deepEqual([live.dock.text(), await pick('peak-other'), await pick('peak-demo')], ['', '', '']);
  // Opened again: closed is kept, for each of them.
  for (const model of ['peak-demo', 'peak-other']) assert.equal((await liveDock({ selection: { lastUsed: null, next: on(model) }, hints: { 'peak-demo': PEAK, 'peak-other': OTHER }, localStorage })).dock.text(), '', model);
});

/** A page's clock and timers: `until(to, dock)` moves it on, and what the page scheduled runs when it is due. */
const movingClock = (start) => {
  let now = start;
  let id = 0;
  const pending = new Map();
  return {
    now: () => now,
    timers: { setTimeout: (run, ms) => { id += 1; pending.set(id, { run, at: now + ms }); return id; }, clearTimeout: (key) => pending.delete(key) },
    async until(to, dock) {
      for (;;) {
        const [key, next] = [...pending].filter(([, timer]) => timer.at <= to).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!next) break;
        pending.delete(key);
        now = Math.max(now, next.at);
        next.run();
        await dock.settle();
      }
      now = to;
      await dock.settle();
    },
  };
};

test('closed for one peak period only: on a page left open the hint is back in the next one', async () => {
  const HOUR = 3600_000;
  const start = Date.parse('2026-12-21T10:00:00+08:00');
  // 09:00–12:00 and 14:00–18:00.
  const periods = [[start - HOUR, start + 2 * HOUR], [start + 4 * HOUR, start + 8 * HOUR]];
  for (const label of ['关闭提示', '本时段内所有会话不再提示']) {
    const page = movingClock(start);
    const hints = () => { const period = periods.find(([from, to]) => page.now() >= from && page.now() < to); return period ? { 'peak-demo': { ...PEAK, endsAt: period[1] } } : {}; };
    const { dock } = await liveDock({ selection: { lastUsed: on('peak-demo'), next: on('peak-demo') }, hints, timers: page.timers, clock: page.now });
    const until = (to) => page.until(to, dock);
    assert.match(dock.text(), /^高峰 ×2 peak-demo 至/);
    dock.find((n) => n.type === 'button' && n.props['aria-label'] === label)[0].props.onClick();
    await dock.settle();
    assert.equal(dock.text(), '');
    await until(start + 1.9 * HOUR);
    assert.equal(dock.text(), '', 'the same period');
    await until(start + 3.9 * HOUR);
    assert.equal(dock.text(), '', 'between the two');
    await until(start + 4.3 * HOUR);
    assert.match(dock.text(), /^高峰 ×2 peak-demo 至/, `the next period, after ${label}`);
  }
});

test('a page whose clock is 3 minutes ahead of DSH: few questions around the end of the period, and closing still closes', async () => {
  const MINUTE = 60_000;
  const ends = Date.parse('2026-12-21T12:00:00+08:00');
  const open = async () => {
    const page = movingClock(ends - MINUTE);
    // DSH's clock decides whether it is peak.
    const hints = () => (page.now() - 3 * MINUTE < ends ? { 'peak-demo': { ...PEAK, endsAt: ends } } : {});
    return { page, ...await liveDock({ selection: { lastUsed: on('peak-demo'), next: on('peak-demo') }, hints, timers: page.timers, clock: page.now }) };
  };
  const left = await open();
  const before = left.calls().length;
  await left.page.until(ends + 4 * MINUTE, left.dock);
  const asked = left.calls().length - before;
  assert.ok(asked >= 1 && asked < 10, `asked ${asked} times in 5 minutes`);
  assert.equal(left.dock.text(), '', 'gone once DSH says the period is over');
  for (const label of ['关闭提示', '本时段内所有会话不再提示']) {
    const { page, dock } = await open();
    await page.until(ends + MINUTE, dock);
    assert.match(dock.text(), /^高峰 ×2 peak-demo 至/, 'over here, not yet for DSH');
    dock.find((n) => n.type === 'button' && n.props['aria-label'] === label)[0].props.onClick();
    await dock.settle();
    assert.equal(dock.text(), '', `closed by ${label}`);
    await page.until(ends + 2.5 * MINUTE, dock);
    assert.equal(dock.text(), '', 'and stays closed');
  }
});

test('what earlier versions kept about the peak hint is read: closed stays closed, a model seen no longer silences another', async () => {
  const shown = async (kept, model = 'peak-demo') => (await liveDock({ selection: { lastUsed: null, next: on(model) }, hints: { 'peak-demo': PEAK }, localStorage: { getItem: () => kept, setItem() {} } })).dock.text();
  assert.match(await shown(JSON.stringify({ seen: { [`sess-1|${ENDS}`]: 'peak-other' }, closed: {} })), /高峰 ×2/);
  for (const who of ['sess-1', '*']) assert.equal(await shown(JSON.stringify({ seen: { [`sess-1|${ENDS}`]: 'peak-demo' }, closed: { [`${who}|${ENDS}`]: true } })), '', who);
  for (const kept of ['null', '{}', '{"closed":null}', '[]', '7', 'not json']) assert.match(await shown(kept), /高峰 ×2/, kept);
});

test('the peak hint, session by session: closing hides it here, "not again" everywhere until the period ends', async () => {
  const client = loadClient({ lang: 'zh', answer: host({ pricing: TABLE, peakHint: PEAK }) });
  await ticks();
  const first = client.mount(DOCK, using('peak-demo'));
  await first.settle();
  assert.match(first.text(), /高峰 ×2/);
  first.find((n) => n.type === 'button' && n.props['aria-label'] === '关闭提示')[0].props.onClick();
  await first.settle();
  assert.equal(first.text(), '');
  const again = client.mount(DOCK, using('peak-demo'));
  await again.settle();
  assert.equal(again.text(), '', 'same session, same period');

  const other = client.mount(DOCK, { ...using('peak-demo'), sessionId: 'sess-2' });
  await other.settle();
  assert.match(other.text(), /高峰 ×2/, 'another session is told');
  other.find((n) => n.props['aria-label'] === '本时段内所有会话不再提示')[0].props.onClick();
  await other.settle();
  const third = client.mount(DOCK, { ...using('peak-demo'), sessionId: 'sess-3' });
  await third.settle();
  assert.equal(third.text(), '', 'muted for this period in every session');

  const next = loadClient({ lang: 'zh', answer: host({ pricing: TABLE, peakHint: { ...PEAK, endsAt: ENDS + 6 * 3600_000 } }) });
  await ticks();
  const later = next.mount(DOCK, { ...using('peak-demo'), sessionId: 'sess-3' });
  await later.settle();
  assert.match(later.text(), /高峰 ×2/, 'the next period is told again');
});

// ------------------------------------------------------------------ official prices and discounts
const { loadOfficial, officialCost, officialFor, discountFor } = await import('../lib/official.js');
const OFFICIAL_LIST = loadOfficial(new URL('./fixtures/official-prices.sample.json', import.meta.url));
const CALM = Date.parse('2026-12-21T13:00:00+08:00');
const WITH_OFFICIAL = {
  ...TABLE,
  official: {
    currency: 'USD', updated: '2026-12-21',
    models: Object.fromEntries(Object.keys(TABLE.prices).map((id) => {
      const entry = officialFor(id, TABLE.prices[id], id === 'claude-sonnet-5' ? { models: {} } : OFFICIAL_LIST);
      if (!entry) return undefined;
      const discount = discountFor(TABLE.prices[id], entry, { time: CALM });
      return [id, { ...entry, ...(discount ? { discount: { ...discount, official: entry.official } } : {}) }];
    }).filter(Boolean)),
  },
};

test('a model row without a discount keeps the usual price in its peak window, marked as peak', async () => {
  const { page } = await openModels({ lang: 'zh', answer: pricedHost({ ...WITH_OFFICIAL, peakNow: { 'claude-sonnet-5': { input: 6, output: 30 } } }) });
  const row = textOf(rowOf(page, 'claude-sonnet-5'));
  assert.match(row, /高峰 \$3 \/ \$15/, 'the usual price, as in every other row');
  assert.doesNotMatch(row, /\$6/);
  assert.equal(within(rowOf(page, 'claude-sonnet-5'), (n) => /mgo-was|mgo-disc /.test(n.props.className ?? '')).length, 0, 'still no struck-out price or badge');
  assert.doesNotMatch(textOf(rowOf(page, 'gpt-5')), /高峰/, 'other rows unchanged');
});

const discountTip = (row) => within(row, (n) => n.props.role === 'tooltip' && n.props.className.includes('mgo-rate-tip'))[0];

const NO_PEAK_DEMO_OFFICIAL = { ...WITH_OFFICIAL, official: { ...WITH_OFFICIAL.official, models: Object.fromEntries(Object.entries(WITH_OFFICIAL.official.models).filter(([id]) => id !== 'peak-demo')) } };
const PEAK_DEMO_NOW = { 'peak-demo': { input: 1, output: 4, cacheRead: 0.02, rate: 2 } };
const PEAK_RULE_ZH = '工作日 09:00–12:00、14:00–18:00 高峰 ×2（北京时间）';
const PEAK_RULE_EN = 'Peak hours weekdays 09:00–12:00, 14:00–18:00: ×2 (Beijing time, UTC+8)';

test('a discounted model in its peak window keeps the usual price, the comparison price and the badge, and says what it costs now', async () => {
  const { page } = await openModels({ lang: 'zh', answer: pricedHost({ ...WITH_OFFICIAL, peakNow: PEAK_DEMO_NOW }) });
  const row = rowOf(page, 'peak-demo');
  assert.ok(discountTip(row), 'the official price stays in the tooltip');
  assert.ok(within(row, (n) => /mgo-disc /.test(n.props.className ?? '')).length, 'the badge stays');
  assert.match(textOf(within(row, (n) => n.props.className === 'mgo-now')[0]), /^高峰 ×2 \$0\.5 \/ \$2$/, 'the usual price stays the main price, marked as peak now');
  assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-peak-now')[0]), '现在是高峰时段：$1 / $4');
  assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-item-sub')[0]), `${PEAK_RULE_ZH} 现在是高峰时段：$1 / $4`);
  const en = await openModels({ lang: 'en', answer: pricedHost({ ...WITH_OFFICIAL, peakNow: PEAK_DEMO_NOW }) });
  assert.equal(textOf(within(rowOf(en.page, 'peak-demo'), (n) => n.props.className === 'mgo-peak-now')[0]), 'Peak hours now: $1 / $4');
  assert.equal(textOf(within(rowOf(en.page, 'peak-demo'), (n) => n.props.className === 'mgo-item-sub')[0]), `${PEAK_RULE_EN} Peak hours now: $1 / $4`);
  assert.match(textOf(within(rowOf(en.page, 'peak-demo'), (n) => n.props.className === 'mgo-now')[0]), /^peak ×2 /);
});

test('a discounted model outside its peak window shows the discount and its peak hours in a small line', async () => {
  for (const [lang, rule] of [['zh', PEAK_RULE_ZH], ['en', PEAK_RULE_EN]]) {
    const { page } = await openModels({ lang, answer: pricedHost(WITH_OFFICIAL) });
    const row = rowOf(page, 'peak-demo');
    assert.ok(within(row, (n) => /mgo-disc /.test(n.props.className ?? '')).length);
    assert.ok(discountTip(row));
    assert.equal(within(row, (n) => /mgo-peak-now|mgo-peak-chip/.test(n.props.className ?? '')).length, 0, 'nothing about now');
    assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-item-sub')[0]), rule);
    assert.equal(within(rowOf(page, 'gpt-5'), (n) => n.props.className === 'mgo-item-sub').length, 0, 'no line for a model without peak hours');
  }
});

test('a model with peak hours and no discount: the usual price in its window and outside, with the peak price said apart in it', async () => {
  for (const [lang, rule, mark, now] of [['zh', PEAK_RULE_ZH, '高峰 ×2', '现在是高峰时段：$1 / $4'], ['en', PEAK_RULE_EN, 'peak ×2', 'Peak hours now: $1 / $4']]) {
    const inPeak = await openModels({ lang, answer: pricedHost({ ...NO_PEAK_DEMO_OFFICIAL, peakNow: PEAK_DEMO_NOW }) });
    const row = rowOf(inPeak.page, 'peak-demo');
    assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-now')[0]), `${mark} $0.5 / $2`);
    assert.match(within(row, (n) => n.props.className === 'mgo-pcell')[0].props.title, /\$0\.5\D.*\$2\D/, 'the hint gives the price the cell shows');
    assert.equal(within(row, (n) => /mgo-disc |mgo-was/.test(n.props.className ?? '')).length, 0);
    assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-item-sub')[0]), `${rule} ${now}`);
    const calm = await openModels({ lang, answer: pricedHost(NO_PEAK_DEMO_OFFICIAL) });
    const quiet = rowOf(calm.page, 'peak-demo');
    assert.match(textOf(within(quiet, (n) => n.props.className === 'mgo-now')[0]), /^\$0\.5 \/ \$2$/);
    assert.equal(textOf(within(quiet, (n) => n.props.className === 'mgo-item-sub')[0]), rule);
  }
});

test('in peak hours every row shows the same kind of price: the usual one, discounted, undiscounted or kept off the public list', async () => {
  // deepseek-v4.1-flash as Howard saw it (#40): off the public list, so never compared and never discounted.
  const hiddenId = 'deepseek-v4.1-flash';
  const window = (start, end) => ({ ...TABLE.prices['peak-demo'].peaks[0], start, end, rate: 2, input: 0.1344, output: 0.5374 });
  const prices = { ...WITH_OFFICIAL.prices, [hiddenId]: { currency: 'USD', input: 0.0672, output: 0.2687, cacheRead: 0.0013, cacheWrite: 0.0672, peaks: [window(540, 720), window(840, 1080)] } };
  const peakNow = { ...PEAK_DEMO_NOW, [hiddenId]: { input: 0.1344, output: 0.5374, cacheRead: 0.0026, rate: 2 } };
  const pricing = { ...WITH_OFFICIAL, prices, peakNow, hidden: { ids: [hiddenId], at: Date.now(), expiresAt: Date.now() + 3600_000 } };
  const models = { models: Object.keys(prices).map((id) => model(id, { price: prices[id], ...(id === hiddenId ? { unlisted: true } : {}) })), showNew: true, untouched: true, pinned: 0, writable: true };
  for (const [lang, chip, line] of [['zh', '高峰 ×2', '现在是高峰时段：'], ['en', 'peak ×2', 'Peak hours now: ']]) {
    const { page } = await openModels({ lang, answer: host({ pricing, models }) });
    for (const [id, usual, now] of [['peak-demo', '$0.5 / $2', '$1 / $4'], [hiddenId, '$0.0672 / $0.2687', '$0.1344 / $0.5374']]) {
      const row = rowOf(page, id);
      assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-now')[0]), `${chip} ${usual}`, `${lang} ${id}`);
      assert.equal(textOf(within(row, (n) => n.props.className === 'mgo-peak-now')[0]), `${line}${now}`, `${lang} ${id}`);
    }
    // Outside the window nothing but the chip and the line about now changes.
    const calm = await openModels({ lang, answer: host({ pricing: { ...pricing, peakNow: {} }, models }) });
    assert.equal(textOf(within(rowOf(calm.page, hiddenId), (n) => n.props.className === 'mgo-now')[0]), '$0.0672 / $0.2687');
  }
});

test('the line under a model row starts below its price: no negative margin draws the peak notice over a two-line price (#40)', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const [, margin] = source.match(/^\s*\.mgo-item-sub\{[^}]*margin:([^;}]*)/m);
  assert.doesNotMatch(margin.split(' ')[0], /^-/, `the first line under the row is pulled up by ${margin.split(' ')[0]}`);
  // A second line may close part of the gap the first leaves below itself, never more than that.
  const [, next] = source.match(/^\s*\.mgo-item-sub\+\.mgo-item-sub\{margin-top:(-?\d+)px\}/m);
  assert.ok(parseInt(margin.split(' ')[2], 10) + Number(next) >= 0, `the second line is pulled ${next}px, over the first`);
});

test('the peak chip never runs over the column before the price: it wraps above the price where both do not fit (#40)', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const now = source.match(/^\s*\.mgo-now\{([^}]*)\}/m)[1];
  assert.match(now, /display:flex/);
  assert.match(now, /flex-wrap:wrap/);
  // Chip and price together take up to 176 px ("peak ×2 $0.6402 / $1.9206").
  const rule = source.match(/\.mgo-facts\{[^}]*grid-template-columns:\d+px (\d+)px/);
  assert.ok(Number(rule[1]) >= 176);
});

test('the facts of a model row go under its name up to 820 px, where the columns would cut the name off, and not on a desktop page (#40)', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const [, block] = source.split('/* Too narrow for the columns beside a readable name');
  assert.equal(block.match(/@container mgo \(max-width:(\d+)px\)/)[1], '820');
  assert.match(block.split('/* discount badges')[0], /\.mgo-facts\{display:flex/);
});

test('recommendations keep a short badge beside the price and only the comparison price in its tooltip', async () => {
  const pricing = usePrices(BY_USE);
  const original = { input: 2, output: 10 };
  const price = pricing.prices['gpt-x'];
  price.original = original;
  pricing.official.models['gpt-x'] = { ...original, from: 'catalog', discount: discountFor(price, original) };
  const state = keeper([model('gpt-x'), model('b'), model('c')], { more: { pricing } });
  const { page } = await openModels({ lang: 'zh', answer: state.answer });
  const pair = within(useBlock(page), (n) => n.props.className === 'mgo-use-price')[0];
  assert.equal(textOf(within(pair, (n) => n.props.className === 'mgo-now')[0]), '$1.64 / $8.2');
  for (const [container, badge] of [[pair, '82折'], [rowOf(page, 'gpt-x'), '限时82折']]) {
    const rate = within(container, (n) => n.props.className === 'mgo-rate')[0];
    assert.equal(textOf(within(rate, (n) => /mgo-disc /.test(n.props.className))[0]), badge);
    const tip = textOf(within(rate, (n) => n.props.role === 'tooltip')[0]);
    assert.equal(tip, '标价 $2 / $10');
    assert.doesNotMatch(textOf(rate), /省|%/);
  }
});

test('recommended unit and official prices show up to four decimal places', async () => {
  const pricing = usePrices(BY_USE);
  const price = Object.assign(pricing.prices['gpt-x'], { input: 0.73134, output: 2.92539 });
  const original = { input: 0.74911, output: 2.99631 };
  pricing.official.models['gpt-x'] = { ...original, from: 'catalog', official: true, discount: { ...discountFor(price, original), official: true } };
  for (const [lang, label] of [['zh', '官方价'], ['en', 'Official price']]) {
    const state = keeper([model('gpt-x'), model('b'), model('c')], { more: { pricing } });
    const { page } = await openModels({ lang, answer: state.answer });
    const pair = within(useBlock(page), (n) => n.props.className === 'mgo-use-price')[0];
    assert.equal(textOf(within(pair, (n) => n.props.className === 'mgo-now')[0]), '$0.7313 / $2.9254');
    for (const container of [pair, rowOf(page, 'gpt-x')]) {
      assert.equal(textOf(discountTip(container)), label + ' $0.7491 / $2.9963');
    }
  }
});

test('a model row: comparison in the discount tooltip, ModelGo price, a badge in its tier, none without a cheaper official price', async () => {
  const { page } = await openModels({ lang: 'zh', answer: pricedHost(WITH_OFFICIAL) });
  const badge = (id) => within(rowOf(page, id), (n) => /mgo-disc /.test(n.props.className ?? ''))[0];
  assert.match(badge('gpt-5').props.className, /\bblue\b/);
  assert.equal(textOf(badge('gpt-5')), '限时5折');
  const rate = within(rowOf(page, 'gpt-5'), (n) => n.props.className === 'mgo-rate')[0];
  assert.equal(rate.props.tabIndex, 0);
  assert.match(rate.props['aria-label'], /限时5折 · 官方价/);
  assert.equal(textOf(discountTip(rate)), '官方价 $2.5 / $20');
  assert.doesNotMatch(textOf(badge('long-context-demo')), /限时/, 'a vendor comparison alone is not a promotion');
  assert.match(badge('long-context-demo').props.className, /\bteal\b/);
  assert.match(badge('peak-demo').props.className, /\bband\b/);
  assert.equal(badge('claude-sonnet-5'), undefined, 'no list entry and no promotion: no badge');
  assert.equal(discountTip(rowOf(page, 'claude-sonnet-5')), undefined, 'and no comparison price');
  assert.match(page.text(), /厂商官方价核对日期 2026-12-21/);
  assert.doesNotMatch(page.text(), /专属折扣/);
  const en = await openModels({ lang: 'en', answer: pricedHost(WITH_OFFICIAL) });
  assert.match(textOf(rowOf(en.page, 'gpt-5')), /50% off/);
  assert.equal(textOf(discountTip(rowOf(en.page, 'gpt-5'))), 'Official price $2.5 / $20');
});

test('"New chat" shows only with the host\'s New Session and model choice; it opens a conversation and sets the model there', async () => {
  const plain = await openModels({ lang: 'zh', answer: pricedHost(WITH_OFFICIAL) });
  assert.equal(button(plain.page, /^开始会话$/), undefined, 'no host calls: no button');
  const halfway = await openModels({ lang: 'zh', answer: pricedHost(WITH_OFFICIAL), session: { selectModel: async () => ({ ok: true }) } });
  assert.equal(button(halfway.page, /^开始会话$/), undefined, 'no New Session: no button');

  const started = [];
  const picked = [];
  const client = await openModels({ lang: 'zh', answer: pricedHost(WITH_OFFICIAL), session: { selectModel: async (request) => { picked.push(request); return { ok: true }; } }, workspace: { startSession: (...args) => started.push(args) } });
  const main = within(rowOf(client.page, 'gpt-5'), (n) => n.props.className === 'mgo-item-main')[0];
  const go = within(main, (n) => n.type === 'button' && /mgo-go/.test(n.props.className))[0];
  const pencil = within(main, (n) => n.props.className === 'mgo-rename')[0];
  assert.equal(pencil.props['aria-label'], '改名: gpt-5');
  assert.equal(textOf(pencil), '');
  assert.equal(within(pencil, (n) => n.type === 'svg').length, 1);
  assert.equal(main.children.indexOf(pencil) + 1, main.children.indexOf(go));
  assert.equal(textOf(go), '开始会话');
  assert.equal(go.props['aria-label'], '开始会话，使用 gpt-5');
  go.props.onClick();
  assert.equal(started.length, 1);
  const dock = client.mount('conversation.input.dock#@model-go/dsh-modelgo-provider/start-model', { sessionId: 'new-1' });
  await dock.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(picked)), [{ sessionId: 'new-1', provider: 'modelgo', model: 'gpt-5' }]);
  assert.match(dock.text(), /已切换至 gpt-5，并设为新会话默认模型。/, 'the default changes too, and it says so');
  const other = client.mount('conversation.input.dock#@model-go/dsh-modelgo-provider/start-model', { sessionId: 'other' });
  await other.settle();
  assert.equal(picked.length, 1, 'applied once, to the conversation just opened');

  const refused = await openModels({ lang: 'zh', answer: pricedHost(WITH_OFFICIAL), session: { selectModel: async () => ({ ok: false, error: { code: 'session/model-unavailable' } }) }, workspace: { startSession() {} } });
  within(rowOf(refused.page, 'peak-demo'), (n) => n.type === 'button' && /mgo-go/.test(n.props.className))[0].props.onClick();
  const said = refused.mount('conversation.input.dock#@model-go/dsh-modelgo-provider/start-model', { sessionId: 'new-2' });
  await said.settle();
  assert.match(said.text(), /切换至 peak-demo 失败，请在模型选择器中重试。/);
});

test('the badge in a model row is the discount lib/official.js works out for that model, from the Host\'s own price list', async () => {
  const { createPanel } = await import('../lib/panel.js');
  const table = { fetchedAt: 1, ...parseCatalog(CATALOG) };
  const hostPanel = createPanel({
    site: () => ({ id: 'modelgo', models: [] }),
    requireKey: async () => { throw Object.assign(new Error('no key'), { code: 'MISSING_CREDENTIAL' }); },
    pricing: async () => ({ enabled: true, url: 'http://127.0.0.1:1/api/v1/catalog/models', table }),
    peakHint: { enabled: () => true, now: () => CALM },
    official: () => OFFICIAL_LIST,
  });
  const pricing = await hostPanel.pricing({});
  for (const lang of ['zh', 'en']) {
    const { page } = await openModels({ lang, answer: pricedHost(pricing) });
    for (const id of Object.keys(table.prices)) {
      const expected = discountFor(table.prices[id], officialFor(id, table.prices[id], OFFICIAL_LIST), { currency: table.prices[id].currency });
      const badge = within(rowOf(page, id), (n) => /mgo-disc /.test(n.props.className ?? ''))[0];
      if (!expected) { assert.equal(badge, undefined, `${lang} ${id}`); continue; }
      const official = pricing.official.models[id].official;
      assert.equal(typeof official, 'boolean');
      assert.equal(badge.props['aria-label'], lang === 'zh' ? `${textOf(badge)} · ${official ? '官方价' : '标价'}` : `${expected.off}% below the ${official ? 'official' : 'list'} price`, `${lang} ${id}`);
      assert.match(badge.props.className, new RegExp(`\\b${expected.tier}\\b`));
    }
  }
});

test('a comparison price is called the official price only when it was checked; any other is the list price, and never "official"', async () => {
  // gpt-5: the catalog's struck-out price, unchecked; peak-demo: the same, checked; long-context-demo: the vendor's price from the list.
  const catalogOnly = (id, official) => {
    const entry = { ...TABLE.prices[id].original ?? { input: TABLE.prices[id].input * 2, output: TABLE.prices[id].output * 2 }, from: 'catalog', official };
    return { ...entry, discount: { ...discountFor(TABLE.prices[id], entry, { time: CALM }), official } };
  };
  const pricing = { ...WITH_OFFICIAL, official: { ...WITH_OFFICIAL.official, models: {
    'gpt-5': catalogOnly('gpt-5', false),
    'peak-demo': catalogOnly('peak-demo', true),
    'long-context-demo': WITH_OFFICIAL.official.models['long-context-demo'],
  } } };
  for (const lang of ['zh', 'en']) {
    const { page } = await openModels({ lang, answer: pricedHost(pricing) });
    const was = (id) => textOf(discountTip(rowOf(page, id)));
    const badge = (id) => within(rowOf(page, id), (n) => /mgo-disc /.test(n.props.className ?? ''))[0];
    // What a reader hovers (the whole tooltip) and what a screen reader says (the badge's label), not the short badge alone.
    const tips = (id) => within(rowOf(page, id), (n) => n.props.className === 'mgo-rate').flatMap((n) => [n.props['aria-label'], textOf(within(n, (m) => m.props.role === 'tooltip')[0])]);
    const [list, checked] = lang === 'zh' ? [/标价/, /官方价/] : [/list price/i, /official price/i];
    assert.equal(tips('gpt-5').length, 2);
    for (const said of tips('gpt-5')) { assert.match(said, list, lang); assert.doesNotMatch(said, /官方|official/i, lang); }
    for (const said of tips('peak-demo')) assert.match(said, checked, lang);
    if (lang === 'zh') {
      assert.match(was('gpt-5'), /^标价/);
      assert.doesNotMatch(was('gpt-5'), /官方/);
      assert.doesNotMatch(`${badge('gpt-5').props['aria-label']} ${badge('gpt-5').props.title}`, /官方/);
      assert.match(badge('gpt-5').props['aria-label'], /折 · 标价/);
      assert.match(was('peak-demo'), /^官方价/);
      assert.match(badge('peak-demo').props['aria-label'], /折 · 官方价/);
      assert.match(was('long-context-demo'), /官方价/);
    } else {
      assert.match(was('gpt-5'), /^List price/);
      assert.doesNotMatch(`${was('gpt-5')} ${badge('gpt-5').props['aria-label']}`, /official/i);
      assert.match(was('peak-demo'), /^Official price/);
      assert.match(badge('peak-demo').props['aria-label'], /below the official price/);
    }
  }
  // The note under the list says which is which.
  for (const [lang, both] of [['zh', /官方价[\s\S]*标价/], ['en', /official price[\s\S]*list price/]]) {
    const { page } = await openModels({ lang, answer: pricedHost(pricing) });
    assert.match(page.text(), both, lang);
  }
});

test('"Discounted" keeps the models with a badge; "By discount" lists every match in one list, biggest saving first', async () => {
  for (const [lang, pillName, sortName] of [['zh', '折扣', '按折扣排序'], ['en', 'Discounted', 'By discount']]) {
    const { page } = await open({ lang, answer: pricedHost(WITH_OFFICIAL) });
    const names = () => page.find((n) => n.props.className === 'mgo-name').map((n) => n.props.title);
    const pill = page.find((n) => n.type === 'button' && n.props.className === 'mgo-pill' && textOf(n) === pillName)[0];
    pill.props.onClick();
    await page.settle();
    const discounted = Object.keys(WITH_OFFICIAL.official.models).filter((id) => WITH_OFFICIAL.official.models[id].discount);
    assert.deepEqual(names().sort(), discounted.sort(), lang);
    const sort = page.find((n) => n.type === 'button' && /mgo-sort/.test(n.props.className ?? ''))[0];
    assert.equal(textOf(sort), sortName);
    assert.equal(sort.props['aria-pressed'], false);
    sort.props.onClick();
    await page.settle();
    const tenths = names().map((id) => WITH_OFFICIAL.official.models[id].discount.tenths);
    assert.deepEqual(tenths, [...tenths].sort((a, b) => a - b), `${lang}: biggest discount (fewest tenths) first`);
    assert.equal(page.find((n) => n.props.className === 'mgo-group-head').length, 0, `${lang}: one list, no series heads`);
  }
  // No model with a discount: neither the filter nor the sort is offered.
  const plain = await open({ lang: 'en', answer: pricedHost(TABLE) });
  assert.equal(plain.page.find((n) => n.type === 'button' && /Discounted|By discount/.test(textOf(n))).length, 0);
});

test('the Images tab shows a picture model\'s official price and badge when the catalog has them, each price with its unit, and nothing made up otherwise', async () => {
  const pricing = { ...WITH_OFFICIAL, official: { ...WITH_OFFICIAL.official, models: { ...WITH_OFFICIAL.official.models, 'gpt-image-2': { input: 5, output: 30, from: 'catalog', official: false, discount: { ratio: 0.84, tenths: 8.4, off: 16, tier: 'clear', input: 4.2, output: 25.2, official: false } } } },
    shown: { 'gpt-image-2': { currency: 'USD', input: 4.2, output: 25.2, original: { input: 5, output: 30 } }, 'doubao-seedream-5.0-flash': { currency: 'USD', perCall: 0.0111 } } };
  const models = ['gpt-image-2', 'doubao-seedream-5.0-flash', 'doubao-seedream-5.0-pro'];
  for (const [lang, perM, perImage] of [['zh', /\$4\.2 \/ \$25\.2\s+\/ 1M/, /\$0\.0111\s+\/ 张/], ['en', /\$4\.2 \/ \$25\.2\s+\/ 1M/, /\$0\.0111 per image/]]) {
    const { page } = await open({ lang, answer: host({ pricing, image: { available: true, enabled: false, model: '', dir: '/images', models, unread: 0 } }) });
    const cards = within(panel(page, 'image'), (n) => n.props.className === 'mgo-pick');
    const card = (id) => cards.find((n) => within(n, (m) => m.type === 'input' && m.props.value === id).length);
    if (lang === 'zh') assert.equal(within(card('gpt-image-2'), (n) => /mgo-disc /.test(n.props.className ?? ''))[0].props['aria-label'], '限时84折 · 标价');
    assert.match(textOf(card('gpt-image-2')), perM, `${lang}: a token-priced model says per million tokens, input / output`);
    assert.match(textOf(card('doubao-seedream-5.0-flash')), perImage, `${lang}: a model billed per call says per image`);
    assert.equal(within(card('doubao-seedream-5.0-flash'), (n) => /mgo-disc |mgo-was/.test(n.props.className ?? '')).length, 0, 'per image: no badge');
    assert.equal(within(card('doubao-seedream-5.0-pro'), (n) => /mgo-disc |mgo-was|mgo-pick-price/.test(n.props.className ?? '')).length, 0, 'no price: no line at all');
  }
});

test('priced calls with no checked official price: "nothing to compare", never $0', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await openUsage({ lang, answer: usageHost({ usage: { ...USAGE('7d'), vsOfficial: { calls: 0, uncounted: 4, official: 0, cost: 0, saved: 0 } } }) });
    const first = tilesOf(page).children.filter(Boolean)[0];
    assert.equal(textIn(first.children[1]), '—');
    assert.equal(textIn(first.children[2]), lang === 'zh' ? '暂无可比调用' : 'No comparable calls');
    assert.match(textIn(first), lang === 'zh' ? /已对比 0 \/ 4 次调用/ : /Compared 0 of 4 calls/);
    assert.doesNotMatch(textIn(first), /\$0/);
  }
});

test('usage shows the matched prices together and explains excluded calls in a focusable info tip', async () => {
  const official = (row) => officialCost(OFFICIAL_LIST.models[row.m], row);
  const usage = USAGE('7d', { official });
  const [was, now] = [usage.vsOfficial.official, usage.vsOfficial.cost].map((n) => `$${n.toFixed(4)}`);
  for (const lang of ['zh', 'en']) {
    const { page } = await openUsage({ lang, answer: usageHost({ usage }) });
    const tiles = tilesOf(page);
    assert.equal(tiles.props.className, 'mgo-usage-tiles six');
    assert.equal(tiles.children.filter(Boolean).length, 6);
    const first = tiles.children.filter(Boolean)[0];
    assert.match(first.props.className, /\bwide\b.*\bmgo-save\b/);
    const [label, value, note] = first.children;
    assert.equal(textIn(value), '$0.0220');
    assert.equal(textIn(note), lang === 'zh' ? `官方价 ${was} · ModelGo ${now} · 2 次调用` : `Official ${was} · ModelGo ${now} · 2 calls`);
    const [info] = within(label, (n) => n.props['aria-describedby']);
    const [tip] = within(info, (n) => n.props.role === 'tooltip');
    assert.equal(info.props.tabIndex, 0);
    assert.equal(info.props['aria-describedby'], tip.props.id);
    assert.equal(info.props['aria-label'], lang === 'zh' ? '比官方价省' : 'Saved vs. official');
    assert.match(textIn(tip), lang === 'zh' ? /已对比 2 \/ 4 次调用。2 次缺少可比价格，未计入。.*0\.10\.0/ : /Compared 2 of 4 calls. Excluded 2 .*0\.10\.0/);
  }
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage: { ...USAGE('7d'), vsOfficial: undefined } }) });
  assert.equal(page.find((n) => /^mgo-usage-tiles/.test(n.props.className ?? ''))[0].props.className, 'mgo-usage-tiles', 'five totals (no official comparison) keep the fitting grid');
});

test('the glass strings exist in both languages', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const keys = (name) => [...source.match(new RegExp(`Object\\.assign\\(${name}, \\{\\n([\\s\\S]*?)\\n    \\}\\);`))[1].matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]);
  assert.ok(keys('ZH').length >= 10);
  assert.deepEqual(keys('ZH'), keys('EN'));
});

// ------------------------------------------------------------ new models
const MARK = 'sidebar.panellist.trailing#modelgo-usage';
const freshRow = (id, more = {}) => ({ id, image: false, ...more });
const FRESH_MODELS = [model('gpt-6.3-astra'), model('glm-5.4'), model('minimax-m4'), model('step-5'), model('claude-old')];
/** A Host with new models: `batch` announced, `recent` tagged; records what the page sends. */
const freshHost = ({ batch, recent = batch, notice = true, sent = [], images = ['gpt-image-2', 'flux-3-1-image'] } = {}) => {
  const state = { batch: [...batch], recent: [...recent], notice };
  const base = host({ models: { models: FRESH_MODELS, showNew: true, untouched: true, pinned: 0, writable: true }, image: { available: true, enabled: false, model: '', dir: '/images', models: images, unread: 0 } });
  state.answer = async (name, payload) => {
    if (name === 'newModels') return { ok: true, value: { available: true, notice: state.notice, writable: true, models: state.notice ? state.batch : [], recent: state.recent } };
    // As the Host does: recorded models leave the batch, and the tags unless the catalog flags them.
    if (name === 'dismissNew') { sent.push(['dismissNew', payload]); state.batch = state.batch.filter((m) => !payload.ids.includes(m.id)); state.recent = state.recent.filter((m) => m.flagged || !payload.ids.includes(m.id)); return { ok: true, value: {} }; }
    if (name === 'saveNewNotice') { sent.push(['saveNewNotice', payload]); state.notice = payload.enabled; return { ok: true, value: {} }; }
    return base(name, payload);
  };
  return state;
};
const notice = (page) => page.find((n) => n.type === 'aside' && /mgo-fresh/.test(n.props.className ?? ''))[0];
const promo = (page) => page.find((n) => n.type === 'aside' && n.props.className === 'mgo-promo')[0];

test('new models: "New" tags on the Models and Images tabs, in the lightweight tag style', async () => {
  for (const [lang, word] of [['zh', '新'], ['en', 'New']]) {
    const recent = [freshRow('gpt-6.3-astra'), freshRow('flux-3-1-image', { image: true })];
    const { page } = await openModels({ lang, answer: freshHost({ batch: [], recent }).answer });
    const tagged = (row) => within(row, (n) => /mgo-tag-new/.test(n.props.className ?? '')).map((n) => n.children.join(''));
    assert.deepEqual(tagged(rowOf(page, 'gpt-6.3-astra')), [word], lang);
    assert.deepEqual(tagged(rowOf(page, 'glm-5.4')), [], lang);
    assert.match(page.find((n) => /mgo-tag-new/.test(n.props.className ?? ''))[0].props.className, /^mgo-tag mgo-tag-new$/);
    const picks = within(panel(page, 'image'), (n) => n.props.className === 'mgo-pick');
    const flux = picks.find((n) => within(n, (m) => m.props.value === 'flux-3-1-image').length);
    assert.equal(within(flux, (n) => /mgo-tag-new/.test(n.props.className ?? '')).length, 1, lang);
    const plain = picks.find((n) => within(n, (m) => m.props.value === 'gpt-image-2').length);
    assert.equal(within(plain, (n) => /mgo-tag-new/.test(n.props.className ?? '')).length, 0, lang);
  }
});

const SWITCH_ZH = '新模型上线提醒';
const top = (page) => {
  // Everything between the top block and the tabs.
  const all = page.find(() => true);
  const tabs = all.findIndex((n) => n.props.role === 'tablist');
  return all.slice(0, tabs).filter((n) => n.type === 'aside');
};

test('new models: the top of the page holds the promo strip alone; no notice, no buttons for new models there', async () => {
  for (const lang of ['zh', 'en']) {
    const state = freshHost({ batch: ['gpt-6.3-astra', 'glm-5.4', 'minimax-m4', 'step-5'].map((id) => freshRow(id)).concat(freshRow('flux-3-1-image', { image: true })) });
    const { page } = await open({ lang, answer: state.answer, session: { selectModel: async () => ({ ok: true }) }, workspace: { startSession: () => {} } });
    assert.equal(notice(page), undefined, lang);
    assert.deepEqual(top(page).map((n) => n.props.className), ['mgo-promo'], `${lang}: the promo strip only`);
    assert.doesNotMatch(textOf(top(page)), /查看全部|See all|新上线 \d|new models on ModelGo|去生图页|Images tab/, lang);
  }
});

test('new models: opening the Models tab records the batch, image models included, and the sidebar count goes', async () => {
  const sent = [];
  const state = freshHost({ batch: [freshRow('gpt-6.3-astra'), freshRow('flux-3-1-image', { image: true })], sent });
  const client = await open({ lang: 'zh', answer: state.answer });
  const mark = client.mount(MARK, { wide: true });
  await mark.settle();
  assert.equal(mark.text(), '2 个新上线的模型 新 2');
  const rail = client.mount(MARK, { wide: false });
  await rail.settle();
  assert.equal(rail.text(), '2 个新上线的模型', 'the collapsed rail shows a dot; the count is for assistive technology');
  assert.equal(rail.find((n) => /mgo-fresh-mark dot/.test(n.props.className ?? '')).length, 1);
  // Another tab records nothing.
  button(client.page, /^图像生成$/).props.onClick();
  await client.page.settle();
  assert.deepEqual(sent, [], 'only the Models tab records');
  button(client.page, /^模型管理$/).props.onClick();
  await client.page.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['dismissNew', { ids: ['gpt-6.3-astra', 'flux-3-1-image'] }]]);
  await mark.settle();
  assert.equal(mark.text(), '', 'the count is gone');
  // While the page is open the recorded models keep their tags, on both tabs: they do not vanish under the reader.
  within(panel(client.page, 'models'), (n) => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: 'gpt-6.3' } });
  await client.page.settle();
  assert.ok(within(rowOf(client.page, 'gpt-6.3-astra'), (n) => /mgo-tag-new/.test(n.props.className ?? '')).length, 'chat model still tagged');
  const flux = within(panel(client.page, 'image'), (n) => n.type === 'label' && within(n, (m) => m.props.value === 'flux-3-1-image').length)[0];
  assert.ok(within(flux, (n) => /mgo-tag-new/.test(n.props.className ?? '')).length, 'image model still tagged');
  // Back on the tab later: nothing more to record.
  button(client.page, /^用量统计$/).props.onClick();
  button(client.page, /^模型管理$/).props.onClick();
  await client.page.settle();
  assert.equal(sent.length, 1);
});

test('new models: the "New" filter lists the tagged chat models and names the tagged image models, with a way to the Images tab', async () => {
  for (const [lang, pill, line, go, none] of [['zh', /^新上线$/, /另有 1 个新上线的生图模型：flux-3-1-image/, /^去生图页$/, /没有匹配的模型/], ['en', /^New$/, /Also 1 new image model: flux-3-1-image/, /^Images tab$/, /No matching models/]]) {
    // glm-5.4 is tagged new by the catalog though announced before; it is in the filter all the same.
    const recent = [freshRow('gpt-6.3-astra'), freshRow('glm-5.4'), freshRow('flux-3-1-image', { image: true })];
    const { page } = await open({ lang, answer: freshHost({ batch: [freshRow('gpt-6.3-astra')], recent }).answer });
    button(page, lang === 'zh' ? /^模型管理$/ : /^Models$/).props.onClick();
    await page.settle();
    button(page, pill).props.onClick();
    await page.settle();
    const models = panel(page, 'models');
    const rows = within(models, (n) => n.type === 'li' && /^mgo-item\b/.test(n.props.className ?? ''));
    assert.equal(rows.length, 2, `${lang}: the two tagged chat models`);
    assert.match(textOf(models), line, lang);
    within(models, (n) => n.type === 'button' && go.test(textOf(n)))[0].props.onClick();
    await page.settle();
    assert.equal(panel(page, 'image').props.hidden, false, `${lang}: the Images tab`);
    // Only image models tagged, and then no chat models at all: the line, never "no matching models".
    for (const chat of [true, false]) {
      const base = freshHost({ batch: [], recent: [freshRow('flux-3-1-image', { image: true })] }).answer;
      const answer = chat ? base : async (name, payload) => (name === 'models' ? { ok: true, value: { models: [], showNew: true, untouched: true, pinned: 0, writable: true } } : base(name, payload));
      const only = await open({ lang, answer });
      if (chat) { button(only.page, lang === 'zh' ? /^模型管理$/ : /^Models$/).props.onClick(); await only.page.settle(); button(only.page, pill).props.onClick(); await only.page.settle(); }
      const text = textOf(panel(only.page, 'models'));
      if (chat) assert.match(text, line, `${lang}: image models only`);
      assert.doesNotMatch(text, none, `${lang}, chat models ${chat}`);
    }
  }
});

test('new models: the switch now governs the sidebar count only; the tags and filter stay', async () => {
  const sent = [];
  const state = freshHost({ batch: [freshRow('gpt-6.3-astra')], sent });
  const client = await open({ lang: 'zh', answer: state.answer });
  const mark = client.mount(MARK, { wide: true });
  await mark.settle();
  assert.equal(mark.text(), '1 个新上线的模型 新 1');
  const { page } = client;
  const toggle = page.find((n) => n.type === 'input' && n.props['aria-label'] === SWITCH_ZH)[0];
  assert.equal(toggle.props.checked, true, 'on by default');
  assert.match(textOf(page.find((n) => n.props.id === 'mgo-fresh-hint')[0]), /侧边栏 ModelGo 入口显示新增数量.*访问模型管理页面后，提醒自动清除.*不影响「新」标识及「新上线」筛选/);
  toggle.props.onChange({ target: { checked: false } });
  await page.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['saveNewNotice', { enabled: false }]], 'the switch is not a visit: nothing recorded');
  await mark.settle();
  assert.equal(mark.text(), '');
  assert.equal(page.find((n) => n.type === 'input' && n.props['aria-label'] === SWITCH_ZH)[0].props.checked, false);
  assert.ok(page.find((n) => n.type === 'button' && n.children.join('') === '新上线').length, 'the filter stays');
});

test('new models: nothing is counted when the Host has nothing to say, or no new models at all', async () => {
  const { page } = await open({ lang: 'zh', answer: host() });
  assert.equal(notice(page), undefined);
  assert.ok(promo(page));
  assert.equal(page.find((n) => n.type === 'input' && n.props['aria-label'] === SWITCH_ZH).length, 0, 'an older Host has no switch to show');
  const failing = await open({ lang: 'zh', answer: async (name) => (name === 'newModels' ? { ok: false, error: { code: 'modelgo/FAILED', message: 'boom' } } : host()(name)) });
  assert.ok(promo(failing.page));
  const bare = loadClient({ undeclared: ['sidebar.panellist.trailing'] });
  assert.equal(bare.slots.has(MARK), false, 'a host without trailing row content gets no mark');
});

// ------------------------------------------------------------ review fixes (0.8.1, round 1)
test('"Read prices again" asks the catalog afresh; the page\'s own reads do not', async () => {
  const client = await openModels({ lang: 'zh', answer: pricedHost(TABLE) });
  const reads = () => client.calls.filter((c) => c.method === 'modelgo.pricing').map((c) => c.payload);
  assert.ok(reads().length >= 1);
  assert.ok(reads().every((p) => p?.refresh !== true), 'opening the page uses the held table');
  const before = reads().length;
  button(client.page, /^重新读取价格$/).props.onClick();
  await client.page.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(reads().slice(before))), [{ refresh: true }]);
  // A later ordinary read (a new key) does not force again.
  assert.ok(reads().slice(before + 1).every((p) => p?.refresh !== true));
});

test('a price table that has no price for a model does not fall back to the model list\'s older price', async () => {
  const [first, ...rest] = Object.keys(TABLE.prices);
  const fresh = { ...TABLE, prices: Object.fromEntries(rest.map((id) => [id, TABLE.prices[id]])), unpriced: [...TABLE.unpriced, { id: first, reason: 'no_price' }] };
  const answer = host({ pricing: fresh, models: { models: Object.keys(TABLE.prices).map((id) => model(id, { price: TABLE.prices[id] })), showNew: true, untouched: true, pinned: 0, writable: true } });
  const { page } = await openModels({ lang: 'en', answer });
  const row = rowOf(page, first);
  assert.ok(row, first);
  assert.ok(within(row, (n) => /mgo-nop/.test(n.props.className ?? '')).length, `${first}: shown as having no price`);
});

test('without a key, or with no models to list, the Models tab still shows the catalog\'s prices, read only', async () => {
  const keyless = { ...TABLE, keyed: false, unpriced: [], official: { currency: 'USD', models: { [Object.keys(TABLE.prices)[0]]: { input: 100, output: 100, from: 'list', discount: { ratio: 0.5, tenths: 5, off: 50, tier: 'blue', input: 1, output: 1 } } } } };
  const cases = [
    ['no key', { models: { refuse: { code: 'modelgo/MISSING_CREDENTIAL', message: 'no key set' } } }, /保存 API 密钥后可用/],
    ['list failed', { models: { refuse: { code: 'modelgo/TRANSPORT', message: 'cannot read the model list' } } }, /读取失败|没能读取|失败/],
    ['empty list', { models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true } }, /没有可用的对话模型/],
  ];
  for (const [name, over, note] of cases) {
    const { page } = await open({ lang: 'zh', answer: host({ pricing: { ...keyless, listFailed: name === 'list failed' }, ...over }), session: { selectModel: async () => ({ ok: true }) }, workspace: { startSession() {} } });
    const models = panel(page, 'models');
    const text = textOf(models);
    assert.match(text, /(ModelGo 官网价格目录|自定义目录) · USD · \d+ \/ \d+ 个模型有价格/, `${name}: the price source line`);
    assert.match(text, note, `${name}: says why there is nothing to switch`);
    const rows = within(models, (n) => n.type === 'li' && /^mgo-item\b/.test(n.props.className ?? ''));
    assert.ok(rows.length >= Object.keys(TABLE.prices).length - 1, `${name}: a row per catalog price (${rows.length})`);
    assert.equal(within(models, (n) => n.type === 'input' && n.props.role === 'switch').length, 0, `${name}: nothing to switch`);
    assert.equal(within(models, (n) => n.type === 'button' && /开始会话/.test(textOf(n))).length, 0, `${name}: no New chat`);
    assert.ok(within(models, (n) => /mgo-pcell/.test(n.props.className ?? '') && /\$/.test(textOf(n))).length >= 1, `${name}: prices shown`);
    assert.ok(within(models, (n) => /mgo-disc/.test(n.props.className ?? '') && /5折/.test(textOf(n))).length >= 1, `${name}: the discount shown`);
  }
});

test('the peak chip names the rate of the window in force now, and its tooltip gives the peak cache-read price', async () => {
  // Two windows at different rates; the second is the one in force.
  const peaks = [{ ...TABLE.prices['peak-demo'].peaks[0], rate: 2 }, { ...TABLE.prices['peak-demo'].peaks[1], rate: 3 }];
  const pricing = { ...WITH_OFFICIAL, prices: { ...WITH_OFFICIAL.prices, 'peak-demo': { ...TABLE.prices['peak-demo'], peaks } }, peakNow: { 'peak-demo': { input: 1.5, output: 6, cacheRead: 0.03, rate: 3 } } };
  for (const [lang, chip, tip] of [['zh', '高峰 ×3', /缓存读 \$0\.03/], ['en', 'peak ×3', /cache read \$0\.03/]]) {
    const { page } = await openModels({ lang, answer: pricedHost(pricing) });
    const row = rowOf(page, 'peak-demo');
    const mark = within(row, (n) => n.props.className === 'mgo-peak-chip')[0];
    assert.equal(textOf(mark), chip, `${lang}: the rate in force, not the first rule's`);
    assert.match(mark.props.title, tip, `${lang}: the peak cache-read price on hover`);
  }
});

test('the Images tab strikes out a per-image model\'s catalog price before the promotion and shows the same badge as the Models tab', async () => {
  const discount = discountFor({ currency: 'USD', input: 0.0111, output: 0.0111 }, { input: 0.0179, output: 0.0179 });
  const pricing = { ...WITH_OFFICIAL, official: { ...WITH_OFFICIAL.official, models: { ...WITH_OFFICIAL.official.models, 'doubao-seedream-5.0-flash': { perCall: 0.0179, from: 'catalog', official: false, discount: { ...discount, official: false } } } },
    shown: { 'doubao-seedream-5.0-flash': { currency: 'USD', perCall: 0.0111, original: { perCall: 0.0179 } } } };
  for (const [lang, line, badge] of [['zh', /\$0\.0111\s+\/ 张/, '限时62折 · 标价'], ['en', /\$0\.0111 per image/, undefined]]) {
    const { page } = await open({ lang, answer: host({ pricing, image: { available: true, enabled: false, model: '', dir: '/images', models: ['doubao-seedream-5.0-flash'], unread: 0 } }) });
    const card = within(panel(page, 'image'), (n) => n.props.className === 'mgo-pick')[0];
    assert.match(textOf(card), line, `${lang}: current price per image with the original in the tooltip`);
    assert.equal(textOf(within(card, (n) => n.props.className === 'mgo-was')[0]), '$0.0179');
    const mark = within(card, (n) => /mgo-disc /.test(n.props.className ?? ''))[0];
    assert.ok(mark, `${lang}: the badge`);
    if (badge) assert.equal(mark.props['aria-label'], badge);
  }
});

// ------------------------------------------------------------ review fixes (0.8.1, round 2)
test('a discount badge on the Images tab keeps the badge\'s own colours: the card\'s grey small text does not reach its "save N%"', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const rule = (selector) => source.match(new RegExp(`^\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
  // The picture card greys and blocks its own small text...
  assert.match(rule('.mgo-pick small'), /color:var\(--mgo-ink2\)/);
  // ...so inside a badge the small text takes the badge's colour (white on blue, teal and band; ink on clear) and stays on its line.
  const inBadge = rule('.mgo-pick .mgo-disc small');
  assert.match(inBadge, /color:inherit/);
  assert.match(inBadge, /display:inline/);
  assert.match(inBadge, /font-weight:600/, 'the same weight as on the Models tab');
});

test('a failed "read prices again" keeps the table last read, says the read failed, and never falls back to the model list\'s older prices', async () => {
  const id = 'gpt-5';
  const older = { ...TABLE.prices[id], input: 99, output: 99 };
  for (const [lang, again, failed] of [['zh', /^重新读取价格$/, /重新读取价格失败.*仍按上次读到的价格显示/], ['en', /^Read prices again$/, /Reading the prices again failed.*prices last read are still shown/]]) {
    let fail = false;
    const base = host({ pricing: TABLE, models: { models: Object.keys(TABLE.prices).map((m) => model(m, { price: m === id ? older : TABLE.prices[m] })), showNew: true, untouched: true, pinned: 0, writable: true } });
    const answer = async (name, payload) => (name === 'pricing' && fail ? { ok: false, error: { code: 'modelgo/TIMEOUT', message: 'timed out' } } : base(name, payload));
    const { page } = await openModels({ lang, answer });
    const priceOf = () => textOf(within(rowOf(page, id), (n) => n.props.className === 'mgo-now')[0]);
    assert.doesNotMatch(priceOf(), /\$99/, `${lang}: the table's price first`);
    const shown = priceOf();
    fail = true;
    button(page, again).props.onClick();
    await page.settle();
    assert.equal(priceOf(), shown, `${lang}: the table last read stays`);
    const bar = page.find((n) => n.props.className === 'mgo-pricebar')[0];
    assert.ok(bar, `${lang}: the price bar stays`);
    assert.match(textOf(panel(page, 'models')), failed, `${lang}: the failure is said`);
  }
});

test('in a narrow window the Usage tab\'s intro wraps onto a line of its own instead of being squeezed beside the range buttons', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const rule = source.match(/^\s*\.mgo-usage-head>\.mgo-grow\{([^}]*)\}/m)?.[1] ?? '';
  assert.match(rule, /min-width:\s*(1[6-9]\d|2\d\d)px/, 'a floor wide enough for a few words, so the header wraps first');
});

// ------------------------------------------------------------ the website's offers in the banner
test('every added block of strings has the same keys in both languages', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const blocks = (name) => [...source.matchAll(new RegExp(`Object\\.assign\\(${name}, \\{\\n([\\s\\S]*?)\\n    \\}\\);`, 'g'))].map((m) => [...m[1].matchAll(/^ {6}(\w+):/gm)].map((k) => k[1]));
  assert.ok(blocks('ZH').length >= 2);
  assert.deepEqual(blocks('ZH'), blocks('EN'));
});

const NEWS = [
  { id: 'ann_a', kind: 'custom_copy', text: { zh: '注册即赠 $0.50｜首充最高加赠 $25', en: '$0.50 free on signup' }, url: 'https://console.modelgo.ai/login?utm_source=dsh-plugin&utm_content=ann_a' },
  { id: 'ann_b', kind: 'model_discount', text: { zh: 'DeepSeek V4.1 Flash 限时 49 折，立即体验', en: 'DeepSeek V4.1 Flash · 51% Off' }, model: 'b' },
  { id: 'ann_c', kind: 'model_discount', text: { zh: '', en: 'Only in English' } },
];
const newsOf = (page) => page.find((n) => /\bmgo-news\b/.test(n.props.className ?? ''))[0];
const shownNews = (page) => within(newsOf(page), (n) => /\bmgo-news-item\b/.test(n.props.className ?? ''))[0];

test('the header lists all four points above the rotating offers', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host({ announcements: { items: NEWS } }) });
    const banner = promo(page);
    const order = page.find((n) => ['mgo-hero-head', 'mgo-promo', 'mgo-news'].includes(n.props.className)).map((n) => n.props.className);
    assert.deepEqual(order, ['mgo-hero-head', 'mgo-promo', 'mgo-news'], lang);
    assert.equal(within(banner, (n) => n.type === 'details' || n.type === 'summary').length, 0);
    assert.doesNotMatch(page.text(), /ModelGo 的优势|Why ModelGo/);
    assert.equal(within(banner, (n) => n.type === 'li').length, 4, `${lang}: the four lines stay`);
    assert.match(textOf(newsOf(page)), lang === 'zh' ? /^注册福利/ : /^Signup bonus/, lang);
    assert.equal(textOf(shownNews(page)).startsWith(lang === 'zh' ? '注册即赠 $0.50｜首充最高加赠 $25' : '$0.50 free on signup'), true, lang);
    assert.match(textOf(newsOf(page)), /1 \/ 3/);
    const next = within(newsOf(page), (n) => n.type === 'button' && n.props['aria-label'] === (lang === 'zh' ? '下一条' : 'Next'))[0];
    next.props.onClick();
    await page.settle();
    assert.match(textOf(newsOf(page)), lang === 'zh' ? /^限时优惠/ : /^Limited offer/);
    assert.match(textOf(shownNews(page)), lang === 'zh' ? /DeepSeek V4\.1 Flash 限时 49 折/ : /51% Off/, 'shown as the website wrote it');
    assert.match(textOf(newsOf(page)), /2 \/ 3/);
    next.props.onClick();
    await page.settle();
    assert.match(textOf(newsOf(page)), lang === 'zh' ? /^最新动态/ : /^Updates/);
    assert.match(textOf(shownNews(page)), /Only in English/, `${lang}: a text missing in one language falls back to the other`);
    within(newsOf(page), (n) => n.type === 'button' && n.props['aria-label'] === (lang === 'zh' ? '上一条' : 'Previous'))[0].props.onClick();
    await page.settle();
    assert.match(textOf(newsOf(page)), /2 \/ 3/);
    assert.equal(within(newsOf(page), (n) => n.type === 'button' && /关闭|close/i.test(`${n.props['aria-label'] ?? ''}${textOf(n)}`)).length, 0, 'still no close button');
  }
});

test('a model launch uses its own label even when the feed calls it a discount', async () => {
  const items = [{ id: 'launch', kind: 'model_discount', text: { zh: 'Claude Fable 5.2 已上线，立即体验', en: 'Claude Fable 5.2 · Try Now' } }];
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host({ announcements: { items } }) });
    assert.match(textOf(newsOf(page)), lang === 'zh' ? /^模型上新 Claude/ : /^New model Claude/);
  }
});

test('an offer with a link opens it in a new tab, safely; one for a model opens the Models tab on that model; one with neither is text', async () => {
  const { page } = await open({ lang: 'zh', answer: host({ announcements: { items: NEWS } }) });
  const link = shownNews(page);
  assert.equal(link.type, 'a');
  assert.equal(link.props.href, NEWS[0].url);
  assert.equal(link.props.target, '_blank');
  assert.equal(link.props.rel, 'noopener noreferrer');
  within(newsOf(page), (n) => n.type === 'button' && n.props['aria-label'] === '下一条')[0].props.onClick();
  await page.settle();
  const go = shownNews(page);
  assert.equal(go.type, 'button');
  go.props.onClick();
  await page.settle();
  assert.equal(page.find((n) => n.props['aria-selected'] === true)[0].props.id, 'mgo-tab-models');
  const search = page.find((n) => n.type === 'input' && n.props.type === 'search')[0];
  assert.equal(search.props.value, 'b', 'the list is narrowed to that model');
  assert.match(rowOf(page, 'b').props.className, /\bmgo-focus\b/, 'and its row is marked');
  assert.equal(rowOf(page, 'b').props.id, 'mgo-model-b');
  within(newsOf(page), (n) => n.type === 'button' && n.props['aria-label'] === '下一条')[0].props.onClick();
  await page.settle();
  assert.equal(shownNews(page).type, 'span', 'neither link nor model: plain text');
});

test('an offer for a model the page does not list is text only, and so is a link the Host did not send', async () => {
  const items = [{ id: 'x', kind: 'model_discount', text: { zh: '某模型限时折扣', en: 'x' }, model: 'not-listed' }];
  const { page } = await open({ lang: 'zh', answer: host({ announcements: { items } }) });
  assert.equal(shownNews(page).type, 'span');
  assert.equal(within(newsOf(page), (n) => n.type === 'button').length, 0, 'one item: nothing to turn');
});

test('no offers (none read, a failed read, an older Host): the banner is its four lines, as before', async () => {
  for (const answer of [host(), host({ announcements: { items: [] } }), host({ announcements: { refuse: { message: 'unknown method' } } })]) {
    const { page } = await open({ lang: 'zh', answer });
    assert.equal(newsOf(page), undefined);
    assert.equal(within(promo(page), (n) => n.type === 'li').length, 4);
  }
});

test('the offer text is plain text, never markup', async () => {
  const items = [{ id: 'x', kind: 'custom_copy', text: { zh: '<img src=x onerror=alert(1)>', en: '<b>x</b>' } }];
  const { page } = await open({ lang: 'zh', answer: host({ announcements: { items } }) });
  assert.deepEqual(shownNews(page).children, ['<img src=x onerror=alert(1)>']);
  assert.equal(page.find((n) => n.props.dangerouslySetInnerHTML).length, 0);
});

test('a model priced at the cheapest of several service tiers says its estimate may be low', async () => {
  const pricing = { ...TABLE, prices: { ...TABLE.prices, 'gpt-5': { ...TABLE.prices['gpt-5'], lowestTier: true } } };
  for (const [lang, line] of [['zh', '按最低档估算，可能偏低'], ['en', 'Estimated at the cheapest tier; may be low']]) {
    const { page } = await openModels({ lang, answer: pricedHost(pricing) });
    assert.ok(within(rowOf(page, 'gpt-5'), (n) => textOf(n) === line).length, lang);
    assert.equal(within(rowOf(page, 'claude-sonnet-5'), (n) => textOf(n) === line).length, 0, lang);
  }
});

test('when the plugin cannot say where the console is (no connection, or the call failed), Get a key still opens the API keys page', async () => {
  for (const [label, options] of [['no connection', { services: [] }], ['the call failed', { answer: async (name) => (name === 'links' ? { ok: false, error: { message: 'boom' } } : host()(name)) }]]) {
    const client = loadClient({ lang: 'zh', ...options });
    await ticks();
    const card = client.mount('settings.models.provider-card#modelgo', { keyConfigured: false });
    await card.settle();
    const link = card.find((n) => n.type === 'a')[0];
    assert.equal(link?.props.href, 'https://console.modelgo.ai/api-keys?lang=zh', label);
    assert.equal(link?.props['aria-disabled'], undefined, label);
  }
});

// ------------------------------------------- calls without a price; the session tab's two sources
// A model the price catalog does not list (Devin, 12-22): its calls have tokens but no estimate.
const UNLISTED = 'deepseek-v4.1-flash';
const flashUsage = { inputTokens: 3400, outputTokens: 260, cacheReadTokens: 40000 };
const turnStart = (turn) => ({ type: 'turn/start', time: NOW, data: { turn } });
const flashCall = (turn, model = UNLISTED, usage = flashUsage) => ({ type: 'assistant/message', time: NOW, data: { turn, step: 1, message: { source: { provider: 'modelgo', model } }, usage } });
const flashTurns = (from = 1) => [turnStart(from), flashCall(from), turnStart(from + 1), ...Array.from({ length: 7 }, () => flashCall(from + 1))];
const unpricedRows = (n, session = (i) => `s-${i % 4}`) => Array.from({ length: n }, (_, i) => ({ t: NOW - (n - i) * 60_000, m: UNLISTED, s: session(i), i: 3400, o: 260, cr: 40000, cw: 0, ft: 900, d: 6000 }));
const answerOf = (rows, sessionId) => {
  const mine = rows.filter((row) => row.s === sessionId);
  const s = summarize(mine, { now: NOW, range: 'all' });
  return { enabled: true, currency: 'USD', sessionId, total: s.total, byModel: s.byModel, shareBy: s.shareBy, timing: s.timing, recent: s.recent, since: s.since, calls: mine.map((row) => callOf(row)), catalog: 'ok' };
};
const tilesOf = (view) => view.find((n) => /^mgo-usage-tiles/.test(n.props.className ?? ''))[0];
const textIn = (node) => (Array.isArray(node) ? node.map(textIn).join(' ') : node && typeof node === 'object' ? textIn(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '').replace(/\s+/g, ' ').trim();
const tileTexts = (view) => within(tilesOf(view), (n) => /mgo-tile/.test(n.props.className ?? '')).map(textIn);
const boxText = (view, key) => {
  return textIn(view.find((n) => n.props.className === `mgo-box mgo-box-${key}`)[0]);
};

test('session tab: the conversation has ModelGo calls the usage file never recorded — counted from the conversation, no "no calls" line', async () => {
  for (const lang of ['zh', 'en']) {
    const client = loadClient({ lang, events: { 'sess-c': flashTurns() }, answer: host({ pricing: TABLE, links: LINKS, sessionUsage: answerOf([], 'sess-c') }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-c' });
    await view.settle();
    const text = view.text();
    assert.doesNotMatch(text, /本会话暂无 ModelGo 调用记录|No ModelGo calls in this session yet/, `${lang}: the conversation has calls`);
    assert.match(text, lang === 'zh' ? /调用次数 8 / : /Calls 8 /);
    assert.match(text, lang === 'zh' ? /Token 349\.3K 输入 27\.2K 输出 2,080/ : /Tokens 349\.3K Input 27\.2K Output 2,080/);
    assert.match(text, lang === 'zh' ? /缓存命中率 缓存读 ÷ 全部输入 92% 缓存读 320K/ : /Cache hit rate cache reads ÷ all input 92% Cache read 320K/);
    assert.doesNotMatch(boxText(view, 'models'), /这段时间没有调用|No calls in this period/, `${lang}: the models used are listed`);
    assert.match(boxText(view, 'models'), new RegExp(`${UNLISTED}.*8`));
  }
});

test('session tab: only later turns loaded — the totals say they cover the loaded turns', async () => {
  const client = loadClient({ lang: 'zh', events: { 'sess-c': flashTurns(4) }, answer: host({ pricing: TABLE, sessionUsage: answerOf([], 'sess-c') }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-c' });
  await view.settle();
  const hero = view.find((n) => n.props.className === 'mgo-usage-hero')[0];
  assert.match(textIn(hero), /本地暂无用量记录。费用按已加载的会话记录和当前价格估算/, 'where the totals come from');
  assert.match(boxText(view, 'turns'), /仅统计已加载的轮次/);
});

test('session tab: calls made outside the conversation (titles, compaction) still come from the usage file, on top', async () => {
  const rows = [...unpricedRows(2, () => 'sess-c'), { t: NOW - 1000, m: 'gpt-5', s: 'sess-c', p: 'session-title', i: 100, o: 10, cr: 0, cw: 0, c: 0.0002, d: 400 }];
  const client = loadClient({ lang: 'zh', events: { 'sess-c': [turnStart(1), flashCall(1), flashCall(1)] }, answer: host({ pricing: TABLE, sessionUsage: answerOf(rows, 'sess-c') }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-c' });
  await view.settle();
  assert.match(view.text(), /调用次数 3 /, 'two in the conversation, one title');
  assert.match(boxText(view, 'models'), /gpt-5/);
  assert.match(view.text(), /平均首字 /, 'timing still from the usage file');
});

test('session tab: no calls anywhere — then, and only then, the line on how to start', async () => {
  const client = loadClient({ lang: 'zh', events: { 'sess-n': [turnStart(1)] }, answer: host({ pricing: TABLE, sessionUsage: answerOf([], 'sess-n') }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-n' });
  await view.settle();
  assert.match(view.text(), /本会话暂无 ModelGo 调用记录/);
});

test('every call without a price: "not priced", which model, tokens only, the bill counts; no $0 anywhere', async () => {
  // Session tab, rows recorded under this session (state B), and the conversation's own events.
  for (const lang of ['zh', 'en']) {
    const rows = unpricedRows(3, () => 'sess-u');
    const client = loadClient({ lang, events: { 'sess-u': [turnStart(1), flashCall(1), flashCall(1), flashCall(1)] }, answer: host({ pricing: TABLE, links: LINKS, sessionUsage: answerOf(rows, 'sess-u') }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-u' });
    await view.settle();
    const tiles = tileTexts(view);
    assert.match(tiles[0], /^Token/, `${lang}: tokens first`);
    const cost = tiles.find((s) => /估算费用|Estimated cost/.test(s));
    assert.match(cost, lang === 'zh' ? /未定价/ : /Not priced/);
    assert.match(textIn(tilesOf(view)), new RegExp(UNLISTED));
    assert.match(textIn(tilesOf(view)), lang === 'zh' ? /仅统计 Token 用量.*ModelGo 账单/ : /tokens only.*ModelGo bill/);
    assert.doesNotMatch(view.text(), /\$0(?!\.)/, `${lang}: no $0`);
    assert.equal(within(tilesOf(view), (n) => n.type === 'a')[0]?.props.href, LINKS[lang].billing, `${lang}: the bill, in the console`);
    assert.match(view.text(), lang === 'zh' ? /缓存命中率 缓存读 ÷ 全部输入 92%/ : /Cache hit rate cache reads ÷ all input 92%/);
  }
});

test('usage page, every call without a price: tokens, calls and cache hits first; savings say why there is no figure; no cost chart', async () => {
  const rows = unpricedRows(79, (i) => `s-${i % 16}`);
  const usage = { enabled: true, currency: 'USD', file: '/x', ...summarize(rows, { now: NOW, range: '7d' }) };
  for (const lang of ['zh', 'en']) {
    const { page } = await openUsage({ lang, answer: usageHost({ usage, links: LINKS }) });
    const tiles = tileTexts(page);
    assert.match(tiles[0], /^Token/, `${lang}: tokens first`);
    assert.match(tiles[1], lang === 'zh' ? /^调用次数 79 共 16 个会话/ : /^Calls 79 16 sessions/);
    assert.match(tiles[2], lang === 'zh' ? /^缓存命中 92%/ : /^Cache hits 92%/);
    const cost = tiles.find((s) => /估算费用|Estimated cost/.test(s));
    assert.match(cost, lang === 'zh' ? /未定价/ : /Not priced/);
    assert.match(cost, new RegExp(UNLISTED));
    const saved = tiles.find((s) => /缓存省下|Cache savings/.test(s));
    assert.match(saved, lang === 'zh' ? /— .*缺少定价数据/ : /— .*no price/i);
    const official = tiles.find((s) => /比官方价省|Saved vs\. official/.test(s));
    assert.match(official, lang === 'zh' ? /— .*没有 ModelGo 价格/ : /— .*no ModelGo price/i);
    assert.doesNotMatch(tiles.join(' '), /\$0(?!\.)/, `${lang}: no $0 in the totals`);
    assert.equal(within(tilesOf(page), (n) => n.type === 'a')[0]?.props.href, LINKS[lang].billing);
    assert.equal(button(page, lang === 'zh' ? /^估算费用$/ : /^Estimated cost$/), undefined, `${lang}: nothing to chart by cost`);
    assert.match(page.text(), lang === 'zh' ? /缓存命中率 92%/ : /92% of the input was read from the cache/);
    assert.doesNotMatch(page.text(), /专属/);
  }
});

test('usage page, some calls priced: the estimate as before, the rest said to be left out', async () => {
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ links: LINKS }) });
  const tiles = tileTexts(page);
  assert.match(tiles[0], /^比官方价省/, 'the saving leads');
  assert.match(tiles[1], /^估算费用 \$0\.0518 1 次调用缺少定价，未计入估算/, 'the estimate comes right after it');
  assert.doesNotMatch(page.text(), /未定价/);
  assert.ok(button(page, /^估算费用$/), 'the cost chart is there');
});

test('the turn amount never reports an unpriced turn as zero', async () => {
  for (const lang of LANGS) {
    const client = costClient(lang);
    const one = { turn: 1, calls: [{ model: UNLISTED, time: NOW, usage: flashUsage }] };
    const tail = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', one]]) } });
    await tail.settle();
    assert.equal(tail.text(), lang === 'zh' ? '未定价' : 'Not priced');
    await openTurnCost(tail);
    assert.match(tail.text(), lang === 'zh' ? /1 次调用缺少定价/ : /1 call has no price/);
    assert.doesNotMatch(tail.text(), /\$0/);
  }
});

// ------------------------------------------- the session tab: events and the usage file, call by call (review of PR #16)
const G5 = { inputTokens: 2000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };
const g5Event = (turn, time, usage = G5, model = 'gpt-5') => ({ type: 'assistant/message', time, data: { turn, step: 1, message: { source: { provider: 'modelgo', model } }, usage } });
// A file row for the same call: it started `d` ms before the event was written.
const g5Row = (time, more = {}) => ({ t: time - 1000, m: 'gpt-5', s: 'sess-r', i: 2000, o: 100, cr: 0, cw: 0, c: 0.0035, d: 1000, ft: 300, ...more });
const openTab = async ({ lang = 'zh', events = [], rows = [], pricing = TABLE, sessionId = 'sess-r', more = {} } = {}) => {
  const asked = [];
  const answer = host({ pricing, links: LINKS, sessionUsage: { ...answerOf(rows, sessionId), ...more } });
  const client = loadClient({ lang, events: { [sessionId]: events }, answer: async (name, payload) => { asked.push(name); return answer(name, payload); } });
  await ticks();
  const view = client.mount(VIEW, { sessionId });
  await view.settle();
  return { view, asked, text: () => view.text() };
};

test('session tab: token counts appear below the total without an info tooltip', async () => {
  const rows = [g5Row(NOW - 60_000, { i: 179700, o: 6961, cr: 5060000, cw: 101500 })];
  const { view } = await openTab({ rows });
  const tile = within(tilesOf(view), (n) => n.props.className === 'mgo-tile' && textIn(n).startsWith('Token '))[0];
  assert.equal(textIn(tile), 'Token 5.35M 输入 179.7K 输出 6,961');
  assert.match(tileTexts(view).find((s) => s.startsWith('缓存命中率')), /% 缓存读 5.06M 缓存写 101.5K$/);
  assert.equal(view.find((n) => n.props.className === 'mgo-session-facts').length, 0);
  assert.equal(within(tile, (n) => n.props.role === 'tooltip' || n.props['aria-describedby']).length, 0);
});

test('session tab: a call only the usage file has (a stream cut off after it reported usage) is counted, and calls, failures and cost agree', async () => {
  const at = NOW - 60_000;
  const rows = [g5Row(at), g5Row(at + 10_000, { x: 'aborted' }), g5Row(at + 20_000, { x: 'aborted' })];
  const { view, text } = await openTab({ events: [turnStart(1), g5Event(1, at)], rows });
  const tiles = tileTexts(view);
  assert.match(tiles.find((s) => /^调用/.test(s)), /^调用次数 3 0 次失败 · 2 次中断|^调用次数 3 .*2 次中断/);
  assert.match(tiles.find((s) => /估算费用/.test(s)), /\$0\.0105/);
  assert.doesNotMatch(text(), /另有/, 'the interrupted calls are the file\'s own: nothing is left out');
});

test('session tab: the estimate saved with a call is used, as on the usage page', async () => {
  const at = NOW - 60_000;
  const { view } = await openTab({ events: [turnStart(1), g5Event(1, at)], rows: [g5Row(at, { c: 0.007 })] });
  assert.match(tileTexts(view).find((s) => /估算费用/.test(s)), /\$0\.0070/);
  assert.match(boxText(view, 'turns'), /\$0\.0070/, 'the turn too');
});

test('session tab: with the catalog out of reach it says so, never that the model has no price; saved estimates still count', async () => {
  const at = NOW - 60_000;
  for (const lang of ['zh', 'en']) {
    // One call matched to its saved estimate, one only in the conversation.
    const { view, text } = await openTab({ lang, pricing: { enabled: true, problem: { code: 'TIMEOUT' } }, events: [turnStart(1), g5Event(1, at), turnStart(2), g5Event(2, at + 30_000, { ...G5, outputTokens: 7 })], rows: [g5Row(at)], more: { catalog: 'unavailable' } });
    const cost = tileTexts(view).find((s) => /估算费用|Estimated cost/.test(s));
    assert.match(cost, /\$0\.0035/, `${lang}: the saved estimate`);
    assert.match(boxText(view, 'turns'), lang === 'zh' ? /价格目录暂不可用，1 次调用未计入/ : /price catalog cannot be read right now; 1 call is not counted/, `${lang}: the turn priced now says why it has no amount`);
    assert.match(text(), lang === 'zh' ? /另有 1 次调用缺少本地记录/ : /1 more call in the conversation is not in the usage file/, lang);
    assert.doesNotMatch(text(), /暂无公开定价|no list price/, lang);
  }
});

test('session tab: Refresh asks for prices again too', async () => {
  const { view, asked } = await openTab({ events: [turnStart(1), g5Event(1, NOW - 60_000)], rows: [] });
  const before = asked.filter((n) => n === 'pricing').length;
  await button(view, /^刷新$/).props.onClick();
  await view.settle();
  await ticks();
  assert.ok(asked.filter((n) => n === 'pricing').length > before, 'prices asked for again');
});

test('session tab: only purposes DSH never writes as an answer count apart; any other line matches its answer once', async () => {
  const at = NOW - 60_000;
  // Same model and tokens as the answer: a line marked as a title is still a call of its own, one marked otherwise is that answer.
  const title = await openTab({ events: [turnStart(1), g5Event(1, at)], rows: [g5Row(at), g5Row(at + 500, { p: 'session-title' })] });
  assert.match(tileTexts(title.view).find((s) => /^调用/.test(s)), /^调用次数 2 平均首字 /);
  const chat = await openTab({ events: [turnStart(1), g5Event(1, at)], rows: [g5Row(at, { p: 'chat' })] });
  assert.match(tileTexts(chat.view).find((s) => /^调用/.test(s)), /^调用次数 1 平均首字 /);
  assert.match(tileTexts(chat.view).find((s) => /估算费用/.test(s)), /\$0\.0035/);
});

test('session tab: only later turns loaded — earlier calls come from the usage file, and the line says where each count comes from', async () => {
  const at = NOW - 60_000;
  const rows = [g5Row(at - 600_000, { c: 1 }), g5Row(at - 500_000, { p: 'session-title', c: 0.02 }), g5Row(at)];
  const { view, text } = await openTab({ events: [turnStart(4), g5Event(4, at)], rows });
  assert.match(tileTexts(view).find((s) => /估算费用/.test(s)), /\$1\.02/, 'the whole session, as the usage file has it');
  assert.match(boxText(view, 'turns'), /仅统计已加载的轮次/);
  assert.doesNotMatch(text(), /另有/);
});

test('usage page: with the catalog out of reach it says so, never that a model has no price', async () => {
  const all = { enabled: true, currency: 'USD', file: '/x', catalog: 'unavailable', ...summarize(unpricedRows(4), { now: NOW, range: '7d' }) };
  for (const lang of ['zh', 'en']) {
    const { page } = await openUsage({ lang, answer: usageHost({ usage: all, links: LINKS }) });
    const cost = tileTexts(page).find((s) => /估算费用|Estimated cost/.test(s));
    assert.match(cost, lang === 'zh' ? /暂时无法估算.*价格目录暂不可用/ : /No estimate right now.*price catalog cannot be read right now/, lang);
    assert.doesNotMatch(page.text(), /暂无公开定价|no list price/, lang);
  }
  // Some calls keep the estimate saved with them; the rest wait for the catalog.
  const some = { enabled: true, currency: 'USD', file: '/x', catalog: 'unavailable', ...summarize([...usageRows, ...unpricedRows(2)], { now: NOW, range: '7d' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage: some, links: LINKS }) });
  assert.match(tileTexts(page).find((s) => /^估算费用/.test(s)), /^估算费用 \$\d.* 价格目录暂不可用，3 次调用未计入/);
});

test('session tab: a model this key is no longer served is still priced from the catalog', async () => {
  const pricing = { ...TABLE, prices: { 'gpt-5': TABLE.prices['gpt-5'] }, others: { 'claude-sonnet-5': TABLE.prices['claude-sonnet-5'] } };
  const { view } = await openTab({ pricing, events: [turnStart(1), g5Event(1, NOW - 60_000, G5, 'claude-sonnet-5')] });
  assert.match(tileTexts(view).find((s) => /估算费用/.test(s)), /\$0\.0075/);
});

test('trend hover shows exact hourly token counts, with cached tokens included once, and clears on leave', async () => {
  const now = new Date(2026, 11, 24, 14, 15).getTime();
  const row = { t: now, m: 'gpt-5', i: 125, cr: 45000, cw: 400, o: 336, c: 0.12 };
  const usage = { enabled: true, ...summarize([row], { now, range: 'today' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  const hits = page.find((n) => n.props.className === 'hit');
  const tip = () => page.find((n) => n.props.role === 'tooltip' && /mgo-trend-tip/.test(n.props.className))[0];
  assert.equal(tip(), undefined);
  hits[14].props.onPointerEnter();
  await page.settle();
  assert.match(textIn(tip()), /2026-12-24 14:00 1 次调用 总 Token 45,861 输入 45,525 非缓存输入 125 缓存读 45,000 缓存写 400 输出 336/);
  hits[0].props.onPointerEnter();
  await page.settle();
  assert.match(textIn(tip()), /00:00 0 次调用 总 Token 0 输入 0 输出 0/);
  page.find((n) => n.props.className === 'mgo-chart')[0].props.onPointerLeave();
  await page.settle();
  assert.equal(tip(), undefined);
});

test('usage chart by cost: a day whose calls all lack a price says so, not $0; a mixed day says how many were left out', async () => {
  const rows = [
    { t: NOW - DAY, m: UNLISTED, s: 's1', i: 100, o: 10, cr: 0, cw: 0 },
    // A second or two before now: the same day whatever the clock says (test:clock runs at 00:00:05 too).
    { t: NOW - 2000, m: 'gpt-5', s: 's2', i: 2000, o: 100, cr: 0, cw: 0, c: 0.0035 },
    { t: NOW - 1000, m: UNLISTED, s: 's2', i: 100, o: 10, cr: 0, cw: 0 },
  ];
  const usage = { enabled: true, currency: 'USD', file: '/x', catalog: 'ok', ...summarize(rows, { now: NOW, range: '7d' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  await button(page, /^估算费用$/).props.onClick();
  await page.settle();
  const hits = page.find((n) => n.props.className === 'hit');
  const tip = () => textIn(page.find((n) => n.props.role === 'tooltip' && /mgo-trend-tip/.test(n.props.className))[0]);
  hits.at(-2).props.onPointerEnter();
  await page.settle();
  assert.match(tip(), /估算费用 未定价/);
  assert.doesNotMatch(tip(), /\$0(?!\.)/);
  hits.at(-1).props.onPointerEnter();
  await page.settle();
  assert.match(tip(), /估算费用 \$0\.0035 1 次未定价/);
  const chart = page.find((n) => n.props.className === 'mgo-chart')[0];
  assert.doesNotMatch(chart.props['aria-label'], /\$0(?!\.)/, 'nor to a screen reader');
});

test('long-context and peak rules: no "all at the base price" when calls lack a price, no "$0 over the base" for a peak row with none', async () => {
  const all = { enabled: true, currency: 'USD', file: '/x', catalog: 'ok', ...summarize(unpricedRows(3), { now: NOW, range: '7d' }) };
  const one = await openUsage({ lang: 'zh', answer: usageHost({ usage: all }) });
  assert.doesNotMatch(boxText(one.page, 'rules'), /均按基础价计费/);
  assert.match(boxText(one.page, 'rules'), /缺少定价数据/);
  // A 0.6.0 peak row (no pv) of a model with no price now.
  const old = { enabled: true, currency: 'USD', file: '/x', catalog: 'ok', ...summarize([...usageRows, { t: NOW - 70_000, m: UNLISTED, s: 'x', i: 10, o: 1, cr: 0, cw: 0, c: 0.4, peak: '09:00–12:00' }], { now: NOW, range: '7d' }) };
  const two = await openUsage({ lang: 'zh', answer: usageHost({ usage: old }) });
  assert.doesNotMatch(boxText(two.page, 'rules'), /\$0 较基础价增加/);
  assert.match(boxText(two.page, 'rules'), /高峰时段 2 次调用 — 2 次缺少定价/);
});

test('earlier unpriced calls do not affect the current amount or its component fees', async () => {
  const client = costClient('zh');
  const two = { turn: 2, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }], before: { turn: 1, calls: [{ model: UNLISTED, time: NOW, usage: flashUsage }] } };
  const tail = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', two]]) } });
  await tail.settle();
  assert.equal(tail.text(), '$0.0035');
  await openTurnCost(tail);
  assert.match(tail.text(), /会话累计 \$0\.0035（之前 1 次无价格，未计入）/);
  assert.match(tail.text(), /本轮估算费用 \$0.0035 模型 gpt-5 未缓存输入 2,000 tok \$0.0025 输出 100 tok \$0.0010/);
  assert.doesNotMatch(tail.text(), /未定价|缺少定价/);
});

test('no toolbar to put it in: the turn cost gets a line of its own under the reply, with the same details', async () => {
  const two = { turn: 2, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }, { model: UNLISTED, time: NOW, usage: flashUsage }], before: { turn: 1, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }] } };
  const data = { turn: { data: new Map([['modelgo-cost', two]]) } };
  for (const [lang, line] of [['zh', '本轮 $0.0035 · 会话累计 $0.0070 · 1 次调用无价格'], ['en', 'This turn $0.0035 · Conversation $0.0070 · 1 call without a price']]) {
    const tail = barToolbar(lang).mount(TAIL, data);
    await tail.settle();
    assert.equal(tail.text(), line);
    assert.equal(tail.find((n) => n.type === 'portal').length, 0);
    assert.equal(tail.find((n) => n.props.className === 'mgo-cost-line').length, 1);
    await openTurnCost(tail);
    assert.match(tail.text(), lang === 'zh' ? /未缓存输入/ : /Uncached input/);
  }
  const off = costClient('en', { ...TABLE, enabled: false }).mount(TAIL, data);
  await off.settle();
  assert.equal(off.text(), '', 'estimates switched off: nothing anywhere');
  assert.equal(off.find((n) => n.type === 'button').length, 0);
});

test('a browser without popovers still opens the turn cost, and a press outside or Escape closes it', async () => {
  const inside = {};
  const dialog = { style: {}, removeAttribute(name) { this.removed = name; }, parentElement: { contains: (target) => target === inside, getBoundingClientRect: () => ({ top: 600, bottom: 628, left: 300 }) } };
  const client = loadClient({ lang: 'zh', answer: host({ pricing: TABLE }), elementFor: ({ props }) => (props.role === 'dialog' ? dialog : null) });
  const tail = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', { turn: 1, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }] }]]) } });
  await tail.settle();
  const shown = () => tail.find((n) => n.props.role === 'dialog').length;
  const before = client.pageListeners();
  const press = async () => { tail.find((n) => n.props.className === 'mgo-cost-trigger')[0].props.onClick(); await tail.settle(); };
  for (const [name, event] of [['pointerdown', { target: {} }], ['keydown', { key: 'Escape' }]]) {
    await press();
    assert.equal(shown(), 1);
    assert.equal(dialog.removed, 'popover', 'the attribute alone hides it where only half of popovers is there');
    client.onDocument('pointerdown', { target: inside });
    client.onDocument('keydown', { key: 'a' });
    await tail.settle();
    assert.equal(shown(), 1, 'its own button and box do not count as outside');
    client.onDocument(name, event);
    await tail.settle();
    assert.equal(shown(), 0, name);
  }
  await press();
  assert.equal(shown(), 1, 'one press opens it again');
  await press();
  assert.equal(shown(), 0, 'and its button closes it');
  assert.deepEqual(client.pageListeners(), before, 'nothing goes on listening once it is closed');
});

test('where CSS cannot anchor the turn cost, it stays beside its button through scrolling and resizing, and goes with it', async () => {
  for (const popover of [true, false]) {
    const at = { top: 600, bottom: 628, left: 300 };
    const box = { ...(popover ? costPopover() : {}), style: {}, offsetWidth: 336, offsetHeight: 240, parentElement: { contains: () => false, getBoundingClientRect: () => at }, removeAttribute() {} };
    const client = loadClient({ lang: 'zh', answer: host({ pricing: TABLE }), elementFor: ({ props }) => (props.role === 'dialog' ? box : null) });
    const tail = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', { turn: 1, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }] }]]) } });
    await tail.settle();
    const before = client.pageListeners();
    const shown = () => tail.find((n) => n.props.role === 'dialog').length;
    const place = () => [box.style.left, box.style.top];
    tail.find((n) => n.props.className === 'mgo-cost-trigger')[0].props.onClick();
    await tail.settle();
    assert.deepEqual(place(), ['300px', '352px'], 'above its button');
    Object.assign(at, { top: 500, bottom: 528 });
    client.onDocument('scroll', {});
    assert.deepEqual(place(), ['300px', '252px'], 'scrolled with it');
    Object.assign(at, { top: 100, bottom: 128 });
    client.onDocument('scroll', {});
    assert.deepEqual(place(), ['300px', '136px'], 'under it when there is no room above');
    client.resize(500, 500);
    assert.deepEqual(place(), ['152px', '136px'], 'inside a smaller window');
    Object.assign(at, { top: -60, bottom: -32 });
    client.onDocument('scroll', {});
    await tail.settle();
    assert.equal(shown(), 0, 'closed when its button is out of sight');
    assert.equal(tail.find((n) => n.props.className === 'mgo-cost-trigger')[0].props['aria-expanded'], false);
    assert.deepEqual(client.pageListeners(), before, 'nothing goes on listening once it is closed');
  }
});

test('the turn cost moves into the toolbar when DSH draws it later, and back to its line when it goes', async () => {
  let there = null;
  const watched = [];
  const tailElement = { querySelector: () => there };
  const anchor = { closest: (selector) => (selector === '[data-turn-tail]' ? tailElement : null) };
  const client = loadClient({ answer: host({ pricing: TABLE }), elementFor: (node) => (node.props.className === 'mgo-cost-anchor' ? anchor : undefined),
    MutationObserver: class { constructor(run) { this.run = run; } observe(target, options) { watched.push({ run: this.run, target, options }); } disconnect() {} } });
  const tail = client.mount(TAIL, { turn: { data: new Map([['modelgo-cost', { turn: 1, calls: [{ model: 'gpt-5', time: NOW, usage: G5 }] }]]) } });
  await tail.settle();
  const places = () => [tail.find((n) => n.type === 'portal').length, tail.find((n) => n.props.className === 'mgo-cost-line').length];
  assert.deepEqual(places(), [0, 1]);
  assert.equal(watched[0].target, tailElement);
  assert.equal(watched[0].options.subtree, true, 'the toolbar is not a direct child');
  there = costToolbar;
  watched[0].run();
  await tail.settle();
  assert.deepEqual(places(), [1, 0], 'shown once, never twice');
  there = null;
  watched[0].run();
  await tail.settle();
  assert.deepEqual(places(), [0, 1]);
});

test('usage page: a clear that failed says so; calls not yet written to the usage file are counted', async () => {
  const usage = { ...USAGE(), unwritten: 2 };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage, usageClear: { cleared: false, problem: { code: 'EACCES' } } }) });
  assert.match(page.text(), /有 2 次调用还没写入用量文件/);
  await button(page, /^清空记录$/).props.onClick();
  await page.settle();
  await button(page, /^确认清空全部记录$/).props.onClick();
  await page.settle();
  await ticks();
  await page.settle();
  assert.match(page.text(), /没能清空记录（EACCES），稍后再试/);
  assert.doesNotMatch(page.text(), /记录已清空/);
  const en = await openUsage({ lang: 'en', answer: usageHost({ usage }) });
  assert.match(en.page.text(), /2 calls are not in the usage file yet/);
  const tab = await openTab({ more: { unwritten: 1 } });
  assert.match(tab.text(), /有 1 次调用还没写入用量文件/);
});

// ------------------------------------------- second review of PR #16: the session tab's totals and turns
test('session tab: the totals are the usage file\'s whole summary, even past the calls the page is sent one by one', async () => {
  const at = NOW - 60_000;
  const rows = [g5Row(at - 9_000_000, { c: 1, x: 'error' }), ...Array.from({ length: 5000 }, (_, i) => g5Row(at - 5000 + i))];
  const answer = answerOf(rows, 'sess-r');
  const { view } = await openTab({ events: [turnStart(10), g5Event(10, at)], rows, more: { calls: answer.calls.slice(-5000) } });
  const tiles = tileTexts(view);
  assert.match(tiles.find((s) => /^调用/.test(s)), /^调用次数 5,001 1 次失败/);
  assert.match(tiles.find((s) => /估算费用/.test(s)), /\$18\.50/);
});

test('session tab: answers with the same model and tokens are never given another turn\'s saved price, and what the file lacks is listed apart', async () => {
  // Two answers 10 s apart; the file has only the second, saved at $0.0070 (the price now is $0.0035).
  const one = await openTab({ events: [turnStart(1), g5Event(1, NOW - 10_000), turnStart(2), g5Event(2, NOW)], rows: [g5Row(NOW, { c: 0.007 })] });
  assert.match(tileTexts(one.view).find((s) => /估算费用/.test(s)), /\$0\.0070/, 'the total is the file\'s');
  const turns = boxText(one.view, 'turns');
  assert.doesNotMatch(turns, /\$0\.0070/, 'no turn takes the saved price it cannot be sure is its own');
  assert.match(turns, /第 2 轮 gpt-5 · 未匹配记录，按当前价格估算 50% \$0\.0035/);
  assert.match(one.text(), /另有 1 次调用缺少本地记录，未计入汇总，按当前价格估算约为 \$0\.0035/);
  // An interrupted call only in the file, then a normal answer with the same tokens only in the conversation: two calls, not one.
  const two = await openTab({ events: [turnStart(2), g5Event(2, NOW)], rows: [g5Row(NOW - 20_000, { x: 'aborted' })] });
  assert.match(tileTexts(two.view).find((s) => /^调用/.test(s)), /^调用次数 1 0 次失败 · 1 次中断/);
  assert.match(two.text(), /另有 1 次调用缺少本地记录/);
  // As many answers as lines, each pair ending together: paired in time order as a group, whatever order they arrive in.
  const three = await openTab({ events: [turnStart(2), g5Event(2, NOW), turnStart(1), g5Event(1, NOW - 29 * 60_000)], rows: [g5Row(NOW, { c: 2 }), g5Row(NOW - 29 * 60_000, { c: 1 })] });
  assert.match(tileTexts(three.view).find((s) => /^调用/.test(s)), /^调用次数 2 平均首字 /);
  assert.match(tileTexts(three.view).find((s) => /估算费用/.test(s)), /\$3\.00/);
  assert.match(boxText(three.view, 'turns'), /第 2 轮 gpt-5 67% \$2\.00 第 1 轮 gpt-5 33% \$1\.00/);
  assert.doesNotMatch(three.text(), /另有|无法匹配本地记录/);
  // As many, but ending far apart (the review's greedy case): not paired; the totals stay the file's and say so.
  const four = await openTab({ events: [turnStart(1), g5Event(1, NOW - 29 * 60_000), turnStart(2), g5Event(2, NOW)], rows: [g5Row(NOW - 59 * 60_000, { c: 1 }), g5Row(NOW - 28 * 60_000, { c: 2 })] });
  assert.match(tileTexts(four.view).find((s) => /估算费用/.test(s)), /\$3\.00/);
  assert.doesNotMatch(boxText(four.view, 'turns'), /\$[12]\.00/);
  assert.match(four.text(), /2 次调用无法匹配本地记录/);
  // One earlier call only in the file, a later answer with the same tokens only in the conversation: not paired.
  const five = await openTab({ events: [turnStart(5), g5Event(5, NOW)], rows: [g5Row(NOW - 100_000, { c: 1 })] });
  assert.doesNotMatch(boxText(five.view, 'turns'), /\$1\.00/);
  assert.match(five.text(), /1 次调用无法匹配本地记录/);
  // A session the file has nothing of is counted from the conversation, and nothing is listed as left out.
  const six = await openTab({ events: [turnStart(1), g5Event(1, NOW)], rows: [] });
  assert.match(six.text(), /本地暂无用量记录/);
  assert.doesNotMatch(six.text(), /另有|无法匹配本地记录/);
});

test('a hidden model\'s price is not used past its expiry, on the session tab and under each turn', async () => {
  const hidden = (expiresAt) => ({ ...TABLE, prices: { ...TABLE.prices, [UNLISTED]: { currency: 'USD', input: 0.0672, output: 0.2687, cacheRead: 0.0013, cacheWrite: 0 } }, hidden: { ids: [UNLISTED], at: NOW - 23 * 3600_000, expiresAt } });
  const fresh = await openTab({ pricing: hidden(Date.now() + 60_000), events: [turnStart(1), flashCall(1)] });
  assert.match(tileTexts(fresh.view).find((s) => /估算费用/.test(s)), /\$0\.000/);
  const stale = await openTab({ pricing: hidden(Date.now() - 1), events: [turnStart(1), flashCall(1)] });
  assert.match(tileTexts(stale.view).find((s) => /估算费用/.test(s)), /未定价/);
});

test('the price line says when the hidden models\' prices were read, apart from the public list', async () => {
  const at = Date.parse('2026-12-22T09:30:00+08:00');
  const pricing = { ...TABLE, hidden: { ids: [UNLISTED], at, expiresAt: at + 24 * 3600_000 } };
  const { page } = await open({ lang: 'zh', answer: host({ pricing }) });
  await ticks();
  await page.settle();
  const when = new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  assert.match(page.text(), new RegExp(`模型广场未列出模型的价格读取时间 ${when.replace(/[/]/g, '\\/')}`));
});

test('cache savings need the current price: none for any cache read is "—", some missing says how many are left out', async () => {
  // A saved estimate, cache reads, and no current price for the model (the review's case).
  const rows = [{ t: NOW - 60_000, m: 'gone-model', s: 's1', i: 100, o: 10, cr: 8000, cw: 0, c: 0.02, pv: 2 }];
  const none = { enabled: true, currency: 'USD', file: '/x', catalog: 'ok', ...summarize(rows, { now: NOW, range: '7d', price: () => undefined }) };
  const one = await openUsage({ lang: 'zh', answer: usageHost({ usage: none }) });
  const saved = tileTexts(one.page).find((s) => /^缓存省下/.test(s));
  assert.match(saved, /^缓存省下 — /);
  assert.doesNotMatch(saved, /\$0(?!\.)/);
  const price = (row) => (row.m === 'gpt-5' ? { cost: 0.01, base: 0.01, saved: 0.005 } : undefined);
  const some = { enabled: true, currency: 'USD', file: '/x', catalog: 'ok', ...summarize([...rows, { t: NOW - 50_000, m: 'gpt-5', s: 's1', i: 100, o: 10, cr: 8000, cw: 0, c: 0.01 }], { now: NOW, range: '7d', price }) };
  const two = await openUsage({ lang: 'zh', answer: usageHost({ usage: some }) });
  assert.match(tileTexts(two.page).find((s) => /^缓存省下/.test(s)), /^缓存省下 \$0\.0050 .*1 次调用缺少当前定价，未计入估算/);
});

// ------------------------------------------- the session tab: saving against official prices, and one line of offers
const SAVE_TIME = Date.parse('2026-12-21T05:00:00Z');
const saveRows = [
  { t: SAVE_TIME, m: 'gpt-5', s: 'sess-v', i: 1000, o: 100, cr: 0, cw: 0, c: 0.01, d: 0 },
  { t: SAVE_TIME, m: 'gpt-5', s: 'sess-v', i: 2000, o: 200, cr: 0, cw: 0, c: 0.012, d: 0 },
  { t: SAVE_TIME, m: 'odd-one', s: 'sess-v', i: 5, o: 5, cr: 0, cw: 0, d: 0 },
];
// gpt-5 has a checked official price (two and a half times ModelGo's here); odd-one has none.
const saveOfficial = (row) => (row.m === 'gpt-5' ? row.c * 2.5 : undefined);
const saveAnswer = (rows = saveRows, official = saveOfficial) => {
  const kept = recorded(rows, official);
  const s = summarize(kept, { now: NOW, range: 'all', currency: 'USD' });
  return { enabled: true, currency: 'USD', sessionId: 'sess-v', total: s.total, byModel: s.byModel, shareBy: s.shareBy, vsOfficial: s.vsOfficial, timing: s.timing, recent: s.recent, since: s.since, calls: kept.map((row) => callOf(row, undefined, 'USD')), catalog: 'ok' };
};
const saveEvents = () => {
  const start = (turn) => ({ type: 'turn/start', time: SAVE_TIME, data: { turn } });
  const message = (turn, model, usage) => ({ type: 'assistant/message', time: SAVE_TIME, data: { turn, step: 1, message: { source: { provider: 'modelgo', model } }, usage } });
  return { 'sess-v': [
    start(1), message(1, 'gpt-5', { inputTokens: 1000, outputTokens: 100 }),
    start(2), message(2, 'odd-one', { inputTokens: 5, outputTokens: 5 }),
    start(3), message(3, 'gpt-5', { inputTokens: 2000, outputTokens: 200 }),
  ] };
};

const sessionComparison = (view) => within(tilesOf(view), (n) => n.props['data-saving'])[0];

test('session tab: four primary metrics, official price comparison under estimated cost, and savings per turn', async () => {
  const answer = saveAnswer();
  const saved = answer.vsOfficial.saved;
  assert.ok(Math.abs(saved - 0.033) < 1e-12);
  for (const [lang, lead, turn1, turn3, none] of [
    ['zh', /^比官方价省 \$0\.0330 同样的用量按官方价是 \$0\.0550，ModelGo 是 \$0\.0220 按本会话全部留存记录统计，2 次调用可对比，1 次缺少可比价格，未纳入对比/, /第 1 轮 gpt-5 · 比官方价省 \$0\.0150/, /第 3 轮 gpt-5 · 比官方价省 \$0\.0180/, /第 2 轮 odd-one · .*暂无对照/],
    ['en', /^Saved vs\. official \$0\.0330 The same usage at official prices: \$0\.0550; on ModelGo: \$0\.0220 Across all of this session's kept records, 2 comparable and 1 excluded for lack of comparable pricing/, /Turn 1 gpt-5 · Saved \$0\.0150 vs\. official/, /Turn 3 gpt-5 · Saved \$0\.0180 vs\. official/, /Turn 2 odd-one · .*No comparison yet/],
  ]) {
    const client = loadClient({ lang, events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: answer }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-v' });
    await view.settle();
    const tiles = tileTexts(view);
    assert.equal(tiles.length, 4);
    const tables = view.find((n) => n.props.className === 'mgo-stats-table');
    assert.deepEqual(tables.map((table) => table.props['aria-label']), lang === 'zh' ? ['模型用量', '轮次费用'] : ['Models used', 'Cost per turn']);
    assert.match(tiles[0], lang === 'zh' ? /^估算费用 .*比官方价省/ : /^Estimated cost .*Saved vs/);
    assert.match(textIn(sessionComparison(view)), lead, lang);
    assert.equal(within(sessionComparison(view), (n) => n.props.role === 'tooltip').length, 1);
    const turns = boxText(view, 'turns');
    for (const line of [turn1, turn3, none]) assert.match(turns, line, lang);
  }
});

test('session tab: nothing to compare is said so ("no comparison yet"), never $0, and the turns stay quiet about it', async () => {
  const answer = saveAnswer(saveRows, () => undefined);
  for (const [lang, line] of [['zh', /^官方价对比 暂无对照/], ['en', /^Official pricing No comparison yet/]]) {
    const client = loadClient({ lang, events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: answer }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-v' });
    await view.settle();
    const first = textIn(sessionComparison(view));
    assert.match(first, line, lang);
    assert.doesNotMatch(first, /\$0(?!\.)|\$0\.0000/, lang);
    assert.doesNotMatch(boxText(view, 'turns'), /暂无对照|No comparison yet|比官方价省|vs\. official/, `${lang}: the tile says it once`);
  }
  // An older Host that sends no comparison: no saving tile at all.
  const { vsOfficial, ...old } = saveAnswer();
  const client = loadClient({ lang: 'zh', events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: old }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-v' });
  await view.settle();
  assert.doesNotMatch(view.text(), /比官方价省/);
  assert.equal(vsOfficial.calls, 2);
});

test('the usage page\'s session list gives the same saving as that session\'s tab', async () => {
  const usage = { enabled: true, currency: 'USD', file: '/x', ...summarize(recorded(saveRows, saveOfficial), { now: NOW, range: 'all', currency: 'USD' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  assert.match(boxText(page, 'sessions'), /比官方价省 \$0\.0330/);
  const client = loadClient({ lang: 'zh', events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: saveAnswer() }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-v' });
  await view.settle();
  assert.match(view.text(), /比官方价省 \$0\.0330/);
});

test('session footer shares the dashboard carousel and opens model offers in the sidebar', async () => {
  for (const lang of ['zh', 'en']) {
    const client = loadClient({ lang, services: ['connection', 'uiConversation', 'layout'], events: saveEvents(),
      answer: host({ pricing: TABLE, sessionUsage: saveAnswer(), announcements: { items: NEWS } }) });
    await ticks();
    // DSH may retain the sidebar page or mount it on demand.
    const existing = lang === 'zh' ? client.mount(USAGE_SLOT) : undefined;
    await existing?.settle();
    const view = client.mount(VIEW, { sessionId: 'sess-v' });
    await view.settle();
    assert.match(textOf(newsOf(view)), lang === 'zh' ? /^注册福利/ : /^Signup bonus/);
    assert.match(textOf(newsOf(view)), /1 \/ 3/);
    assert.ok(textOf(shownNews(view)).startsWith(NEWS[0].text[lang]));
    assert.equal(shownNews(view).props.href, NEWS[0].url);
    assert.equal(shownNews(view).props.rel, 'noopener noreferrer');
    const arrows = within(newsOf(view), (n) => n.props.className === 'mgo-news-step');
    assert.equal(arrows.length, 2);
    arrows[1].props.onClick();
    await view.settle();
    assert.match(textOf(newsOf(view)), /2 \/ 3/);
    assert.ok(textOf(shownNews(view)).startsWith(NEWS[1].text[lang]));
    shownNews(view).props.onClick();
    assert.deepEqual(client.nav, [['selectPanel', 'modelgo-usage']]);
    const page = existing ?? client.mount(USAGE_SLOT);
    await page.settle();
    assert.equal(page.find((n) => n.props['aria-selected'] === true)[0].props.id, 'mgo-tab-models');
    assert.match(rowOf(page, 'b').props.className, /\bmgo-focus\b/);
  }
});

test('session footer omits navigation for a single offer and hides an empty feed', async () => {
  const items = [{ ...NEWS[0], url: 'http://console.modelgo.ai/x' }];
  const client = loadClient({ lang: 'zh', events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: saveAnswer(), announcements: { items } }) });
  await ticks();
  const view = client.mount(VIEW, { sessionId: 'sess-v' });
  await view.settle();
  assert.equal(shownNews(view).type, 'span');
  assert.equal(within(newsOf(view), (n) => n.type === 'button').length, 0);
  const none = loadClient({ lang: 'zh', events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: saveAnswer() }) });
  await ticks();
  const bare = none.mount(VIEW, { sessionId: 'sess-v' });
  await bare.settle();
  assert.equal(newsOf(bare), undefined);
});

test('a negative difference is never "saved": all four places say it cost more, with one signed rule, and losses offset savings', async () => {
  // Turn 1 is cheaper than official (official 0.015 against 0.01), turn 3 dearer (official 0.006 against 0.012): net 0.003 more.
  const official = (row) => (row.m === 'gpt-5' ? (row.c === 0.01 ? 0.015 : 0.006) : undefined);
  const answer = saveAnswer(saveRows, official);
  assert.ok(Math.abs(answer.vsOfficial.saved + 0.001) < 1e-12, 'the Host nets the loss against the saving');
  for (const [lang, more, saved, lead] of [
    ['zh', /第 3 轮 gpt-5 · 比官方价多花 \$0\.0060/, /第 1 轮 gpt-5 · 比官方价省 \$0\.0050/, /^比官方价多花 \$0\.0010 /],
    ['en', /Turn 3 gpt-5 · \$0\.0060 more than official/, /Turn 1 gpt-5 · Saved \$0\.0050 vs\. official/, /^More than official \$0\.0010 /],
  ]) {
    const client = loadClient({ lang, events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: answer }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-v' });
    await view.settle();
    const first = within(tilesOf(view), (n) => /mgo-tile/.test(n.props.className ?? ''))[0];
    const line = within(first, (n) => n.props['data-saving'])[0];
    assert.match(textIn(line), lead, lang);
    assert.match(line.props.className, /\bmgo-more\b/, `${lang}: not drawn as a saving`);
    assert.match(boxText(view, 'turns'), more, lang);
    assert.match(boxText(view, 'turns'), saved, lang);
  }
  const usage = { enabled: true, currency: 'USD', file: '/x', ...summarize(recorded(saveRows, official), { now: NOW, range: 'all', currency: 'USD' }) };
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage }) });
  const first = page.find((n) => /^mgo-usage-tiles/.test(n.props.className ?? ''))[0].children.filter(Boolean)[0];
  assert.match(textIn(first), /^比官方价多花 .* \$0\.0010 /);
  assert.match(boxText(page, 'sessions'), /比官方价多花 \$0\.0010/);
  assert.doesNotMatch(page.text(), /比官方价省 [<$]/);
});

test('the offers turn by themselves only while the page is in view, nobody points at or focuses them, and motion is welcome: each kept apart', async () => {
  const pending = new Set();
  const timers = { setTimeout: (fn, ms) => { const t = { fn, ms }; pending.add(t); return t; }, clearTimeout: (t) => pending.delete(t) };
  const turning = () => [...pending].filter((t) => t.ms === 7000).length;
  const items = ['A', 'B'].map((id) => ({ id, text: { zh: id, en: id } }));
  const client = loadClient({ lang: 'zh', timers, visibility: 'hidden', answer: host({ announcements: { items } }) });
  await ticks();
  const view = client.mount(USAGE_SLOT);
  await view.settle();
  const news = () => view.find((n) => n.props.className === 'mgo-news')[0];
  assert.equal(turning(), 0, 'out of view: still');
  client.visible();
  await view.settle();
  assert.equal(turning(), 1, 'in view: turns');
  news().props.onFocus();
  await view.settle();
  assert.equal(turning(), 0, 'focused');
  news().props.onMouseEnter();
  await view.settle();
  news().props.onMouseLeave();
  await view.settle();
  assert.equal(turning(), 0, 'the pointer left, the focus is still there');
  news().props.onBlur();
  await view.settle();
  assert.equal(turning(), 1);
  client.hidden();
  await view.settle();
  assert.equal(turning(), 0, 'out of view again');
  // Less motion asked for: never turns, in view and untouched.
  const calm = loadClient({ lang: 'zh', timers: { setTimeout: (fn, ms) => { if (ms === 7000) throw new Error('turned'); return 0; }, clearTimeout() {} }, reducedMotion: { matches: true, addEventListener() {}, removeEventListener() {} }, answer: host({ announcements: { items } }) });
  await ticks();
  const still = calm.mount(USAGE_SLOT);
  await still.settle();
  assert.ok(still.find((n) => n.props.className === 'mgo-news')[0]);
});

test('each place says which records its saving covers: the usage page\'s session rows the chosen period, the session tab every kept record', async () => {
  for (const [lang, period, kept] of [['zh', /按所选时段/, /按本会话全部留存记录/], ['en', /for the chosen period/i, /all of this session's kept records/i]]) {
    const usage = { enabled: true, currency: 'USD', file: '/x', ...summarize(recorded(saveRows, saveOfficial), { now: NOW, range: '7d', currency: 'USD' }) };
    const { page } = await openUsage({ lang, answer: usageHost({ usage }) });
    assert.match(boxText(page, 'sessions'), period, lang);
    const client = loadClient({ lang, events: saveEvents(), answer: host({ pricing: TABLE, sessionUsage: saveAnswer() }) });
    await ticks();
    const view = client.mount(VIEW, { sessionId: 'sess-v' });
    await view.settle();
    assert.match(textIn(sessionComparison(view)), kept, lang);
  }
});

// ------------------------------------------------------------------ input token breakdown
const BREAKDOWN_ROWS = [
  { t: NOW - 3 * DAY, m: 'gpt-5', s: 'sess-a', i: 2000, o: 400, cr: 8000, cw: 0, c: 0.0075 },
  { t: NOW - 60_000, m: 'gpt-5', s: 'sess-b', i: 6000, o: 900, cr: 54000, cw: 0, c: 0.02, cur: 'USD', ic: 0.01425, ft: 1500, d: 12000, sg: [6000, 3000, 1000], b: { sp: 2000, td: 3000, um: 200, tr: 9000, th: 500, ar: 300 } },
  { t: NOW - 30_000, m: 'gpt-5', s: 'sess-b', i: 4000, o: 300, cr: 36000, cw: 0, c: 0.01, cur: 'USD', ic: 0.0095, ft: 500, d: 4500, sg: [0, 3500, 0], b: { sp: 2000, td: 3000, um: 100, tr: 5000, ij: 400 } },
];
// $1.25 per million uncached input tokens, $0.125 per million cache reads; output $10.
const breakdownPrice = (r) => ({ cost: (r.i * 1.25 + r.cr * 0.125 + r.o * 10) / 1e6, base: 0, saved: r.cr * 1.125 / 1e6 });
const breakdownUsage = (rows = BREAKDOWN_ROWS) => ({ enabled: true, currency: 'USD', file: '/x/usage-modelgo.jsonl', catalog: 'ok', ...summarize(rows, { now: NOW, range: '7d', price: breakdownPrice }) });
const inputsBox = (node) => node.find((n) => n.props.className === 'mgo-box mgo-box-inputs')[0];

const inputBody = (box) => within(box, (n) => n.type === 'tbody')[0];
const inputRows = (box) => within(inputBody(box), (n) => n.type === 'tr').map(textOf);
const inputTip = (box) => within(box, (n) => n.props.role === 'tooltip')[0];

test('input breakdown aligns sources, shares, estimated tokens and costs, with methodology in a tooltip', async () => {
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage: breakdownUsage() }) });
  const box = inputsBox(page);
  assert.ok(box, 'the card is drawn');
  const text = textOf(box);
  assert.match(text, /输入 Token 构成/);
  assert.match(text, /输入来源 用量占比 估算 Token 数 估算费用/);
  const names = within(inputBody(box), (n) => n.props.scope === 'row').map(textOf);
  assert.deepEqual(names.slice(0, 3), ['工具结果', '工具定义', '系统提示词'], 'largest first');
  for (const name of ['用户消息', '附加上下文', '历史推理', '历史回复与调用']) assert.ok(names.includes(name), name);
  assert.ok(!names.includes('未分类'), 'a class with nothing in it is not listed');
  assert.match(text, /缓存命中率 90%/);
  assert.match(text, /已统计 2 \/ 3 次调用/);
  assert.doesNotMatch(textOf(inputBody(box)), /≈|Token|专属折扣/);
  const tip = inputTip(box);
  assert.match(textOf(tip), /输入 Token（含缓存读写）和当次记录的输入费用/);
  assert.match(textOf(tip), /限定文件读取范围/);
  const anchor = within(box, (n) => n.props['aria-describedby'] === tip.props.id)[0];
  assert.equal(anchor.props.tabIndex, 0);
  assert.equal(typeof anchor.props.onMouseEnter, 'function');
  assert.equal(typeof anchor.props.onFocus, 'function');
  assert.equal(within(box, (n) => n.type === 'p').length, 0, 'no permanent paragraphs for complete costs');

  const en = await openUsage({ lang: 'en', answer: usageHost({ usage: breakdownUsage() }) });
  const enText = textOf(inputsBox(en.page));
  for (const words of [/Input token breakdown/, /Tool results/, /Tool definitions/, /System prompt/, /2 of 3 calls included/, /Est. tokens/, /Cache hit rate 90%/]) assert.match(enText, words);
});

test('the input card: each tip only where it holds, and an honest empty state', async () => {
  const toolsHeavy = [{ ...BREAKDOWN_ROWS[1], b: { td: 9000, sp: 1000, tr: 500 } }];
  const tools = textOf(inputsBox((await openUsage({ lang: 'zh', answer: usageHost({ usage: breakdownUsage(toolsHeavy) }) })).page));
  assert.match(tools, /停用闲置工具或 MCP/);
  assert.match(tools, /已统计 1 \/ 1 次调用/, 'every call has a breakdown');
  // The largest class is the system prompt: nothing the user can change, so no tip.
  const fixed = [{ ...BREAKDOWN_ROWS[1], b: { sp: 9000, td: 1000 } }];
  const sys = textOf(inputsBox((await openUsage({ lang: 'zh', answer: usageHost({ usage: breakdownUsage(fixed) }) })).page));
  assert.doesNotMatch(sys, /建议|可以/);
  // Nothing at all, and only older calls.
  for (const rows of [[], [BREAKDOWN_ROWS[0]]]) {
    const empty = await openUsage({ lang: 'zh', answer: usageHost({ usage: breakdownUsage(rows) }) });
    const box = inputsBox(empty.page);
    if (!rows.length) { assert.equal(box, undefined, 'no history yet'); continue; }
    assert.ok(box, 'the card stays for older calls');
    assert.match(textOf(box), /所选时段暂无输入构成数据/);
    assert.doesNotMatch(textOf(box), /NaN|undefined|Infinity/);
  }
  const enEmpty = textOf(inputsBox((await openUsage({ lang: 'en', answer: usageHost({ usage: breakdownUsage([BREAKDOWN_ROWS[0]]) }) })).page));
  assert.match(enEmpty, /No input breakdown for this period/);
});

test('the timing card splits a response into waiting, thinking, text and tool arguments; tool runs are not in it', async () => {
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage: breakdownUsage() }) });
  const timing = textOf(page.find((n) => n.props.className === 'mgo-box mgo-box-timing')[0]);
  // Over 16.5 s of two calls: 2 s waiting, 6 s thinking, 6.5 s text, 1 s tool arguments, 1 s other; tenths that add up to 100%.
  assert.match(timing, /响应耗时构成/);
  assert.match(timing, /模型推理 36\.4%/);
  assert.match(timing, /文本生成 39\.4%/);
  assert.match(timing, /首字等待 12\.1%/);
  assert.match(timing, /工具参数生成 6\.1%/);
  assert.match(timing, /其他 6%/);
  assert.match(timing, /不含工具执行/);
  const en = textOf((await openUsage({ lang: 'en', answer: usageHost({ usage: breakdownUsage() }) })).page.find((n) => n.props.className === 'mgo-box mgo-box-timing')[0]);
  assert.match(en, /Reasoning 36\.4%/);
  assert.match(en, /Text generation 39\.4%/);
  // Without phases the line is not drawn.
  const old = textOf((await openUsage({ lang: 'zh', answer: usageHost() })).page.find((n) => n.props.className === 'mgo-box mgo-box-timing')[0]);
  assert.doesNotMatch(old, /响应耗时构成/);
});

test('the session tab shows the same input card for this session', async () => {
  const rows = BREAKDOWN_ROWS.map((r) => ({ ...r, s: 'sess-b' }));
  const s = summarize(rows, { now: NOW, range: 'all', price: breakdownPrice });
  const answer = { enabled: true, currency: 'USD', sessionId: 'sess-b', total: s.total, byModel: s.byModel, shareBy: s.shareBy, timing: s.timing, inputs: s.inputs, recent: s.recent, since: s.since, calls: rows.map((row) => callOf(row, breakdownPrice(row))), catalog: 'ok' };
  for (const lang of ['zh', 'en']) {
    const { view } = await openSession({ lang, answer: usageHost({ sessionUsage: answer }) });
    const box = inputsBox(view);
    assert.ok(box, lang);
    assert.match(textOf(box), lang === 'zh' ? /输入 Token 构成.*工具结果/ : /Input token breakdown.*Tool results/);
    const tip = within(box, (n) => n.props.id === 'mgo-session-input-method')[0];
    assert.ok(tip);
    assert.match(textOf(tip), lang === 'zh' ? /纳入构成统计的 2 次调用的缓存命中率为 90%/ : /2 calls included in this session’s breakdown is 90%/);
    assert.match(textOf(box), lang === 'zh' ? /已统计 2 \/ 3 次调用/ : /2 of 3 calls included/);
  }
  // A session without breakdown data: the card says so.
  const { view } = await openSession({ lang: 'zh', answer: usageHost({ sessionUsage: sessionAnswer('sess-b') }) });
  assert.match(textOf(inputsBox(view)), /本会话暂无输入构成数据/);
});

// Review round 1 of the input card: figures that add up, money only as stored, honest coverage and tips.
const cardRows = (rows) => ({ enabled: true, currency: 'USD', file: '/x/usage-modelgo.jsonl', catalog: 'ok', ...summarize(rows, { now: NOW, range: '7d', price: breakdownPrice, currency: 'USD' }) });
const cardRow = (over = {}) => ({ t: NOW - 60_000, m: 'gpt-5', s: 'sess-b', i: 1_000_000, o: 0, cr: 0, cw: 0, c: 1, cur: 'USD', ic: 1, b: { tr: 1 }, ...over });
const cardOf = async (rows, lang = 'zh') => inputsBox((await openUsage({ lang, answer: usageHost({ usage: cardRows(rows) }) })).page);
const numberIn = (text, re) => Number(text.match(re)[1]);

test('the input card\'s shares, tokens and money each add up to the total it shows', async () => {
  const thirds = await cardOf([cardRow({ i: 4_000_000, c: 4, ic: 4, b: { um: 1, td: 1, tr: 1 } })]);
  const rules = inputRows(thirds);
  assert.equal(rules.length, 3);
  const shares = rules.map((text) => numberIn(text, /([\d.]+)%/));
  assert.equal(Math.round(shares.reduce((a, b) => a + b, 0) * 10) / 10, 100, `shares ${shares}`);
  const tokens = rules.map((text) => numberIn(text, /([\d.]+)M/));
  assert.equal(Math.round(tokens.reduce((a, b) => a + b, 0) * 100) / 100, 4, `tokens ${tokens}`);
  const money = rules.map((text) => numberIn(text, /\$([\d.]+)/));
  assert.equal(Math.round(money.reduce((a, b) => a + b, 0) * 100) / 100, 4, `money ${money}`);
  assert.match(textOf(thirds), /合计 100% 4(\.00)?M \$4\.00/);
  // Bars keep their true ratio; a sliver stays visible but 0.6% and 0.3% are not drawn alike.
  const small = await cardOf([cardRow({ b: { tr: 991, um: 6, td: 3 } })]);
  const widths = within(small, (n) => n.props?.className === 'mgo-share').map((n) => n.children.flat()[0].props.style.width);
  assert.equal(new Set(widths).size, 3, `widths ${widths}`);
  assert.match(textOf(small), /0\.6%/);
  assert.match(textOf(small), /0\.3%/);
});

test('the input card adds only input costs stored with the calls, says how many, and never shows a made-up $0', async () => {
  // A call in another currency and one without a stored estimate: their tokens count, their money does not.
  const box = await cardOf([cardRow(), cardRow({ m: 'other', cur: 'CNY', c: 7, ic: 7, b: { um: 1 } }), cardRow({ c: undefined, cur: undefined, ic: undefined, cr: 9_000_000, b: { um: 1 } })]);
  const text = textOf(box);
  assert.match(text, /费用仅含 1 \/ 3 次调用的 USD 记录/);
  assert.doesNotMatch(text, /\$0(?![.\d])|\$0\.0000/);
  assert.doesNotMatch(text, /缓存帮你省下/, 'no cache amount on this card');
  assert.match(text, /缓存命中率/, 'the hit rate stays');
  // The class with calls whose money is missing does not look complete.
  const user = inputRows(box).find((line) => line.includes('用户消息'));
  assert.match(user, /—$/);
  // No stored input cost at all: tokens only, and it says so.
  const none = textOf(await cardOf([cardRow({ c: undefined, cur: undefined, ic: undefined })]));
  assert.doesNotMatch(none, /\$/);
  assert.match(none, /暂无输入费用记录/);
});

test('input table omits the entire cost column only when no input cost was recorded', async () => {
  for (const [ic, columns] of [[undefined, 3], [0, 4], [1, 4]]) {
    const box = await cardOf([cardRow({ ic })]);
    const rows = within(box, (n) => n.type === 'tr');
    assert.equal(rows.length, 3);
    for (const row of rows) assert.equal(within(row, (n) => n.type === 'th' || n.type === 'td').length, columns);
    assert.equal(textOf(rows[0]).includes('估算费用'), columns === 4);
  }
});

test('the input card says which calls it covers: only those with input, and from when', async () => {
  const some = textOf(await cardOf([cardRow(), cardRow({ t: NOW - 50_000, b: undefined }), cardRow({ t: NOW - 40_000, i: 0, c: 0, ic: 0 })]));
  assert.match(some, /已统计 1 \/ 2 次调用/);
  assert.doesNotMatch(some, /更早/);
  assert.match(some, /仅统计有输入且具备构成数据的调用/);
  const all = textOf(await cardOf([cardRow()]));
  assert.match(all, /最早记录于 \d{4}-\d{2}-\d{2}/, 'the start date even when every call is covered');
  const en = textOf(await cardOf([cardRow(), cardRow({ t: NOW - 50_000, b: undefined })], 'en'));
  assert.match(en, /1 of 2 calls included/i);
  assert.doesNotMatch(en, /older/);
});

test('the input card\'s tips only where they hold: a skill list is not a loaded skill, a tie gets none, nor does earlier thinking', async () => {
  const catalog = textOf(await cardOf([cardRow({ b: { ij: 9, um: 1 } })]));
  assert.doesNotMatch(catalog, /建议/);
  const tie = textOf(await cardOf([cardRow({ b: { tr: 5, td: 5 } })]));
  assert.doesNotMatch(tie, /建议/);
  const thinking = textOf(await cardOf([cardRow({ b: { th: 9, um: 1 } })]));
  assert.doesNotMatch(thinking, /建议/);
  const skills = textOf(await cardOf([cardRow({ b: { sk: 9, um: 1 } })]));
  assert.match(skills, /技能正文会保留/);
  assert.doesNotMatch(skills, /技能目录/);
});

test('the time bar\'s legend adds up to 100%, and its thinking tokens are of the same calls', async () => {
  const rows = [cardRow({ ft: 100, d: 300, sg: [100, 100, 0], rk: 7 }), cardRow({ ft: 20, d: 90, sg: [60, 0, 0], rk: 999, x: 'aborted' })];
  const { page } = await openUsage({ lang: 'zh', answer: usageHost({ usage: cardRows(rows) }) });
  const timing = page.find((n) => n.props.className === 'mgo-box mgo-box-timing')[0];
  const legend = within(timing, (n) => n.props?.className === 'mgo-legend-item').map(textOf);
  const sum = legend.map((text) => numberIn(text, /([\d.]+)%/)).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(sum * 10) / 10, 100, legend.join(' | '));
  assert.match(textOf(timing), /1 次调用共返回 7 个推理 Token/);
});

// Review round 2 of the input card.
const card2 = async (rows, lang = 'zh') => textOf(await cardOf(rows, lang));

test('round 2: the input card\'s money total is fixed by the stored costs, not by how they split', async () => {
  for (const [ic, want] of [[1.015, /\$1\.02/], [0.00015, /\$0\.0002/]]) {
    const totals = [];
    for (const b of [{ tr: 1 }, { tr: 7, um: 11 }, { tr: 1, um: 5 }]) {
      const text = await card2([cardRow({ i: 812_000, c: ic, ic, b })]);
      totals.push(text.match(/合计 100% \S+ (\$\S+)/)?.[1]);
    }
    assert.equal(new Set(totals).size, 1, `${ic}: ${totals}`);
    assert.match(totals[0], want);
  }
});

test('round 2: a card with money for only some calls says so up front, with a known subtotal and no inequality signs', async () => {
  const falseBound = await card2([cardRow({ i: 1_006_000, c: 1.006, ic: 1.006 }), cardRow({ i: 1000, c: 0.001, ic: undefined })]);
  assert.doesNotMatch(falseBound, /[≥≤]/);
  assert.match(falseBound, /费用仅含 1 \/ 2 次调用的 USD 记录/);
  assert.match(falseBound, /费用小计.*合计 100% \S+ \$1\.01/);
  const tiny = await card2([cardRow({ i: 9, c: 0.000129, ic: 0.000009, b: { um: 1 } }), cardRow({ i: 30, c: undefined, cur: undefined, ic: undefined, b: { um: 1 } })]);
  assert.doesNotMatch(tiny, /[≥≤]|≈</);
  assert.match(tiny, /<\$0\.0001/);
  const zero = await card2([cardRow({ i: 9000, c: 0, ic: 0, b: { um: 1 } })]);
  assert.doesNotMatch(zero, /<|0\.0000/);
  assert.match(zero, /合计 100% 9,000 \$0/);
  const euro = await card2([cardRow({ cur: 'EUR', b: { um: 1 } })]);
  assert.match(euro, /暂无 USD 输入费用记录/);
  assert.doesNotMatch(euro, /暂无输入费用记录/);
  const en = await card2([cardRow({ i: 1_006_000, c: 1.006, ic: 1.006 }), cardRow({ i: 1000, c: 0.001, ic: undefined })], 'en');
  assert.match(en, /Costs include 1 of 2 calls with prices in USD/);
  assert.match(en, /cost subtotal/i);
  // The method says how a missing cache-write price is estimated.
  assert.match(zero, /缺少缓存写入价时按输入价估算/);
});

test('round 2: the largest class and ties are judged as shown, and a sliver shows its allocated share', async () => {
  const tie = await card2([cardRow({ i: 100_000, b: { tr: 30051, um: 30049, sk: 15060, td: 15060, sp: 9780 } })]);
  assert.doesNotMatch(tie, /建议/);
  const sliver = await cardOf([cardRow({ i: 999_999, cr: 1, b: { tr: 999_999, td: 1 } })]);
  const text = textOf(sliver);
  const rules = inputRows(sliver).join(' | ');
  assert.doesNotMatch(rules, /<0\.1%/);
  assert.match(rules, /100% .* \| .* 0% /);
  assert.match(text, /缓存命中率 <0\.1%/, 'a real hit is not shown as none');
});

// ------------------------------------------------- models the marketplace does not show
const asideHost = () => {
  const list = [model('gpt-5'), model('claude-x'), model('deepseek-old', { shown: false, unlisted: true, heldBack: true, byDefault: false }), model('gemini-used', { unlisted: true, heldBack: false, byDefault: true })];
  const state = keeper(list);
  const answer = state.answer;
  // The Host's own rule: turned on or off here, it is the user's word, no longer the default.
  state.answer = async (name, payload) => {
    const result = await answer(name, payload);
    if (name === 'saveModels') for (const m of state.stored.models) if (m.unlisted && (m.shown || !m.heldBack)) m.heldBack = false;
    return result;
  };
  return state;
};
const rowIds = (page) => page.find((n) => /^mgo-model-/.test(n.props.id ?? '')).map((n) => n.props.id.slice('mgo-model-'.length)).sort();

test('models the marketplace does not show are left out of the list, have a filter of their own, and say why', async () => {
  for (const [lang, all, pill, tag, note, hidden, count] of [
    ['zh', /^全部$/, /^广场未收录/, '未在模型广场展示', /默认不列出/, /^隐藏模型/, /显示 3 \/ 3/],
    ['en', /^All$/, /^Not in marketplace/, 'Not shown in the model marketplace', /not listed by default/, /^Hidden/, /3 of 3 shown/],
  ]) {
    const state = asideHost();
    const { page } = await open({ lang, answer: state.answer });
    const menu = () => within(panel(page, 'models'), (n) => n.props.className === 'mgo-more-filters')[0];
    const summary = () => textOf(within(menu(), (n) => n.type === 'summary')[0]).trim();
    assert.equal(summary(), lang === 'zh' ? '更多筛选' : 'More filters');
    assert.equal(within(menu(), (n) => n.type === 'button').length, 2);
    // Within the tab: the Usage tab has an "All" of its own.
    const press = async (label) => { within(panel(page, 'models'), (n) => n.type === 'button' && label.test([n.children].flat(Infinity).join('')))[0].props.onClick(); await page.settle(); };
    const tags = () => page.find((n) => /\bmgo-unlisted\b/.test(n.props.className ?? '')).length;
    assert.match(page.text(), count, lang);
    // Looking for something opens every series; the used one is there with its mark, the other is not.
    await press(hidden);
    assert.match(summary(), hidden);
    assert.deepEqual(rowIds(page), [], `${lang}: nobody hid one`);
    await press(all);
    const search = () => page.find((n) => n.props.type === 'search')[0];
    search().props.onChange({ target: { value: 'gemini' } }); await page.settle();
    assert.deepEqual([rowIds(page), tags()], [['gemini-used'], 1]);
    assert.ok(page.text().includes(tag));
    search().props.onChange({ target: { value: 'deepseek-old' } }); await page.settle();
    assert.deepEqual(rowIds(page), []);
    await press(lang === 'zh' ? /^查看$/ : /^View$/);
    assert.deepEqual(rowIds(page), ['deepseek-old'], `${lang}: a search leads to it`);
    search().props.onChange({ target: { value: '' } }); await page.settle();
    assert.equal(button(page, pill).props['aria-pressed'], true);
    assert.match(summary(), pill);
    assert.deepEqual([rowIds(page), tags()], [['deepseek-old', 'gemini-used'], 2]);
    assert.match(page.text(), note);
    // Never called another model's old name or replacement, nor said to be going away.
    assert.doesNotMatch(page.text(), /别名|旧版|旧名|替代|下线|alias|formerly|replaced|deprecat|retir/i);

    switchFor(page, 'deepseek-old').props.onChange({ target: { checked: true } }); await page.settle();
    assert.deepEqual(state.writes.at(-1), { changes: { 'deepseek-old': true } });
    await press(all);
    assert.match(page.text(), lang === 'zh' ? /显示 4 \/ 4/ : /4 of 4 shown/);
    // Turned off by the user now: an ordinary hidden model, under that filter.
    await press(pill);
    switchFor(page, 'deepseek-old').props.onChange({ target: { checked: false } }); await page.settle();
    await press(hidden);
    assert.deepEqual(rowIds(page), ['deepseek-old'], lang);
  }
});

test('"Show all" and "Restore defaults" do not turn on what the marketplace does not show', async () => {
  const state = asideHost();
  const { page } = await open({ lang: 'zh', answer: state.answer });
  button(page, /^全部隐藏$/).props.onClick(); await page.settle();
  button(page, /^全部显示$/).props.onClick(); await page.settle();
  assert.deepEqual(state.writes.at(-1), { changes: { 'gpt-5': true, 'claude-x': true, 'gemini-used': true } });
  button(page, /^恢复默认$/).props.onClick(); await page.settle();
  assert.deepEqual(state.writes.at(-1), { reset: true });
});

/** The count above the list, for all of it; each series has one of its own. */
const countOf = (page) => page.find((n) => n.props.className === 'mgo-count' && n.props.role === 'status').map(textOf)[0]?.trim();
/** A Host whose list of models off by default changes: `now()` is what it says at the moment, `rest` holds the catalog read on its way. */
const movingHost = (first, more = {}) => {
  const state = { models: first, marks: 'v1', pending: false, reads: 0, writes: [], asked: [], ...more };
  state.answer = async (name, payload) => {
    state.asked.push(name);
    if (name === 'models') { state.reads += 1; return { ok: true, value: structuredClone({ models: state.models, marks: state.marks, showNew: true, untouched: true, pinned: 0, writable: true }) }; }
    if (name === 'pricing') { state.onPricing?.(); return { ok: true, value: { enabled: true, currency: 'USD', prices: {}, others: {}, unpriced: [], keyed: true, fetchedAt: 1, shown: {}, peakNow: {}, official: { models: {} }, marks: { version: state.marks, pending: state.pending } } }; }
    if (name === 'catalogRest') { await state.rest; return { ok: true, value: {} }; }
    if (name === 'saveModels') { state.writes.push(structuredClone(payload)); return { ok: true, value: {} }; }
    if (name === 'usageClear') { state.onClear?.(); return { ok: true, value: { cleared: true } }; }
    if (name === 'usage') return { ok: true, value: USAGE() };
    return host()(name);
  };
  return state;
};
const HELD = { shown: false, unlisted: true, heldBack: true, byDefault: false };

test('clearing the usage records lists the models again, and the next switch says nothing about the others', async () => {
  const state = movingHost([model('gpt-5'), model('deepseek-old', { unlisted: true, heldBack: false, byDefault: true })]);
  state.onClear = () => { state.models = [model('gpt-5'), model('deepseek-old', HELD)]; state.marks = 'v2'; };
  const { page } = await open({ lang: 'zh', answer: state.answer });
  assert.equal(countOf(page), '显示 2 / 2');
  button(page, /^清空记录$/).props.onClick(); await page.settle();
  button(page, /^确认清空全部记录$/).props.onClick(); await page.settle();
  assert.equal(countOf(page), '显示 1 / 1');
  switchFor(page, 'gpt-5').props.onChange({ target: { checked: false } }); await page.settle();
  assert.deepEqual(state.writes, [{ changes: { 'gpt-5': false } }]);
});

test('reading the prices again also brings the list up to date, both ways, once', async () => {
  const [open1, held1] = [[model('gpt-5'), model('deepseek-old')], [model('gpt-5'), model('deepseek-old', HELD)]];
  for (const [from, to, before, after] of [[held1, open1, '显示 1 / 1', '显示 2 / 2'], [open1, held1, '显示 2 / 2', '显示 1 / 1']]) {
    const state = movingHost(from);
    const { page } = await open({ lang: 'zh', answer: state.answer });
    assert.equal(countOf(page), before);
    const reads = state.reads;
    state.onPricing = () => { state.models = to; state.marks = 'v2'; };
    button(page, /^重新读取价格$/).props.onClick(); await page.settle(); await page.settle();
    assert.equal(countOf(page), after);
    assert.equal(state.reads, reads + 1, 'once, not in a loop');
    switchFor(page, 'gpt-5').props.onChange({ target: { checked: false } }); await page.settle();
    assert.deepEqual(state.writes, [{ changes: { 'gpt-5': false } }]);
  }
});

test('a catalog list that comes in after the prices were answered still reaches the page, with no price for the model', async () => {
  let ended;
  const state = movingHost([model('gpt-5'), model('per-call-chat')], { pending: true, rest: new Promise((done) => { ended = done; }) });
  const { page } = await open({ lang: 'zh', answer: state.answer });
  assert.equal(countOf(page), '显示 2 / 2');
  const priced = state.asked.filter((name) => name === 'pricing').length;
  Object.assign(state, { models: [model('gpt-5'), model('per-call-chat', HELD)], marks: 'v2', pending: false });
  ended();
  await page.settle(); await page.settle();
  assert.equal(countOf(page), '显示 1 / 1');
  assert.equal(state.asked.filter((name) => name === 'catalogRest').length, 1);
  assert.equal(state.asked.filter((name) => name === 'pricing').length, priced + 1);
});

test('"Restore defaults" and a change right after it go out together, the change on top', async () => {
  const waiting = [];
  const state = keeper([model('a', { shown: false }), model('b')], { gate: () => new Promise((go) => waiting.push(go)) });
  state.stored.untouched = false;
  const { page } = await open({ lang: 'zh', answer: state.answer });
  button(page, /^恢复默认$/).props.onClick();
  switchFor(page, 'b').props.onChange({ target: { checked: false } });
  await page.settle();
  while (waiting.length) { waiting.shift()(); await page.settle(); }
  assert.deepEqual(state.writes, [{ reset: true, changes: { b: false } }]);
});

const CARD = 'settings.models.provider-card#modelgo';
/** The key field in Settings → Models, with nothing in the filtered list. `usable` answers the raw count; left out, the call fails. */
const openCard = async ({ usable, keyConfigured = true, ...more } = {}) => {
  const client = loadClient({ lang: 'zh', discover: async () => ({ ok: true, value: [] }), answer: async (name) => (name === 'usable' && usable === undefined ? { ok: false, error: { message: 'no such call' } } : { ok: true, value: name === 'usable' ? { count: usable } : {} }), ...more });
  const card = client.mount(CARD, { keyConfigured });
  await card.settle();
  const asked = () => client.calls.filter((c) => c.method === 'modelgo.usable').length;
  const submit = async () => {
    button(card, /^更换密钥$/)?.props.onClick();
    await card.settle();
    card.find((n) => n.props.id === 'mgo-key-settings')[0].props.onChange({ target: { value: 'mgk_test_key_for_the_card_0001' } }); await card.settle();
    card.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await card.settle();
  };
  return { ...client, card, asked, submit };
};

test('Settings shows only the masked key until replacement, discards cancelled edits and refreshes after saving', async () => {
  let masked = 'mgk_ab…1234';
  const { card, submit } = await openCard({ answer: async (name) => host({ account: { key: { set: true, masked } } })(name) });
  const field = () => card.find((n) => n.type === 'input')[0];
  const click = async (name) => { button(card, name).props.onClick(); await card.settle(); };
  assert.equal(field(), undefined);
  assert.ok(card.text().includes(masked));
  assert.equal(card.find((n) => n.type === 'a' || n.props.className === 'mgo-head' || n.props.className?.includes('mgo-dot')).length, 0);
  await click(/^更换密钥$/);
  assert.equal(card.find((n) => n.type === 'a')[0].props.href, 'https://console.modelgo.ai/api-keys?lang=zh');
  assert.equal(field().props.value, '');
  assert.equal(field().props.type, 'password');
  assert.equal(button(card, /^移除$/), undefined);
  field().props.onChange({ target: { value: 'invalid' } });
  await card.settle();
  card.find((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await card.settle();
  assert.ok(card.find((n) => n.props.role === 'alert').length);
  await click(/^取消$/);
  assert.equal(field(), undefined);
  assert.ok(card.text().includes(masked));
  await click(/^更换密钥$/);
  assert.equal(field().props.value, '');
  masked = 'mgk_te…0001';
  await submit();
  assert.equal(field(), undefined);
  assert.ok(card.text().includes(masked));
  assert.doesNotMatch(card.text(), /mgk_ab|test_key_for_the_card/);
  await click(/^移除$/);
  assert.ok(button(card, /^确认移除$/));
  await click(/^取消$/);
  assert.ok(card.text().includes(masked));
  await click(/^移除$/);
  await click(/^确认移除$/);
  assert.equal(field().props.value, '');
  assert.ok(!card.text().includes(masked));
});

test('Settings shows a blank field for first setup and a masked summary after saving', async () => {
  const { card, submit } = await openCard({ keyConfigured: false, answer: host({ account: { key: { set: true, masked: 'mgk_te…0001' } } }) });
  assert.equal(card.find((n) => n.props.id === 'mgo-key-settings')[0].props.value, '');
  assert.equal(button(card, /^更换密钥$/), undefined);
  await submit();
  assert.match(card.text(), /mgk_te…0001/);
  assert.equal(card.find((n) => n.type === 'input').length, 0);
});

test('the key field in Settings: a key with only unlisted models is counted by what it can use, and one with none is told to check its permissions', async () => {
  for (const [usable, ready, saved] of [[1, /1 个可用模型/, /已保存，可用 1 个模型/], [0, /0 个可用模型/, /已保存，但这个密钥目前没有可用的对话模型.*检查它的模型权限/]]) {
    const { card, asked, submit } = await openCard({ usable });
    assert.match(card.text(), ready);
    assert.equal(asked(), 1);
    await submit();
    assert.match(card.text(), saved);
    if (usable) assert.doesNotMatch(card.text(), /检查它的模型权限/);
    assert.equal(asked(), 2, 'once for the stored key, once for the one saved');
  }
});

test('the key field in Settings: when the number a key can use is not known, nothing is said about permissions or a count of 0', async () => {
  for (const [more, calls] of [[{}, 2], [{ services: [] }, 0]]) {
    const { card, asked, submit } = await openCard(more);
    assert.match(card.text(), /已设置/);
    assert.doesNotMatch(card.text(), /0 个|正在/);
    await submit();
    assert.match(card.text(), /已保存。/);
    assert.doesNotMatch(card.text(), /0 个|检查它的模型权限/);
    assert.equal(asked(), calls);
  }
});

test('an older model list that arrives after newer prices is read again, once', async () => {
  const state = movingHost([model('gpt-5'), model('deepseek-old')]);
  const inner = state.answer;
  let deliver;
  let first = true;
  const answer = async (name, payload) => {
    if (name === 'models' && first) {
      first = false;
      // Taken now, delivered later; meanwhile the catalog tells, and the prices are answered from that.
      const old = await inner(name, payload);
      Object.assign(state, { models: [model('gpt-5'), model('deepseek-old', HELD)], marks: 'v2' });
      await new Promise((done) => { deliver = done; });
      return old;
    }
    if (name === 'pricing') await new Promise((done) => setImmediate(done));
    return inner(name, payload);
  };
  const { page } = await open({ lang: 'zh', answer });
  assert.ok(state.asked.includes('pricing'), 'answered already');
  assert.equal(countOf(page), undefined, 'no list yet');
  deliver();
  await page.settle(); await page.settle();
  assert.equal(countOf(page), '显示 1 / 1');
  assert.ok(button(page, /^广场未收录/));
  assert.equal(state.reads, 2);
});

test('answers that never agree are asked for a bounded number of times', async () => {
  const state = movingHost([model('gpt-5')]);
  const inner = state.answer;
  const { page } = await open({ lang: 'zh', answer: async (name, payload) => {
    const answer = await inner(name, payload);
    if (name === 'pricing') answer.value.marks.version = 'other';
    // As over a real connection: the page draws "reading" before the answer is there.
    if (name === 'models') await new Promise((done) => setTimeout(done, 10));
    return answer;
  } });
  const rest = async () => { for (let i = 0; i < 6; i += 1) { await page.settle(); await new Promise((done) => setTimeout(done, 20)); } await page.settle(); };
  await rest();
  assert.equal(state.reads, 2);
  // A save reads the list once, and that is all.
  for (let i = 0; i < 2; i += 1) { switchFor(page, 'gpt-5').props.onChange({ target: { checked: false } }); await rest(); }
  assert.equal(state.reads, 4);
});

test('two reads of the list that come back in the wrong order: the later one asked stays', async () => {
  const state = movingHost([model('gpt-5'), model('deepseek-old', { unlisted: true, heldBack: false, byDefault: true })]);
  const inner = state.answer;
  const gates = [];
  let hold = false;
  const { page } = await open({ lang: 'zh', answer: async (name, payload) => {
    const answer = await inner(name, payload);
    if (name === 'models' && hold) await new Promise((done) => gates.push(done));
    return answer;
  } });
  hold = true;
  // Two clears in a row, each asking for the list; the first answer still has the old one.
  const clear = async () => { button(page, /^清空记录$/).props.onClick(); await page.settle(); button(page, /^确认清空全部记录$/).props.onClick(); await page.settle(); };
  await clear();
  Object.assign(state, { models: [model('gpt-5'), model('deepseek-old', HELD)], marks: 'v2' });
  await clear();
  assert.ok(gates.length >= 2);
  gates[1](); await page.settle();
  assert.equal(countOf(page), '显示 1 / 1');
  gates[0](); await page.settle();
  assert.equal(countOf(page), '显示 1 / 1');
});

test('a key that can use only models the marketplace does not show is not told to check its permissions', async () => {
  const answers = host({ models: { models: [model('deepseek-old', HELD)], marks: 'v1', showNew: true, untouched: true, pinned: 0, writable: true }, usable: { count: 1 } });
  const { page } = await open({ lang: 'zh', answer: answers, discover: async () => ({ ok: true, value: [] }) });
  assert.doesNotMatch(page.text(), /检查它的模型权限/);
  assert.match(page.text(), /另有 1 个匹配的模型未在模型广场展示/);
});

test('image examples work without the suggested model and open an editable draft without sending', async () => {
  const image = { available: true, enabled: true, model: 'gpt-image-2', models: ['gpt-image-2', 'gemini-nano-banana-3'], dir: '/images' };
  const drafts = [];
  const { page, calls } = await open({ lang: 'zh', workspace: { startSession: (...args) => drafts.push(args) }, answer: async (name, payload) => {
    if (name === 'saveImage') Object.assign(image, payload);
    return host({ image, imageHistory: { total: 1, files: [FILE] } })(name);
  } });
  button(page, /^图像生成$/).props.onClick();
  await page.settle();
  button(page, /写实摄影/).props.onClick();
  await page.settle();
  assert.equal(within(panel(page, 'image'), (n) => n.props.className === 'mgo-tag mgo-art-rec').length, 0);
  assert.ok(!calls.some((c) => c.method === 'modelgo.saveImage'));
  assert.equal(drafts.length, 0);
  within(panel(page, 'image'), (n) => n.type === 'button' && textOf(n) === '开始会话')[0].props.onClick();
  assert.equal(drafts[0][1].whenDraftExists, 'append');
  assert.match(drafts[0][1].prompt, /高山湖泊/);
  assert.ok(!calls.some((c) => c.method === 'modelgo.imageHistory'));
  button(page, /^生成历史$/).props.onClick();
  await page.settle();
  const thumb = within(panel(page, 'image'), (n) => n.type === 'img' && n.props.alt === FILE)[0];
  assert.equal(thumb.props.src, 'http://dsh.local/api/modelgo.file?name=' + FILE);
});

test('with no image model chosen yet the Host\'s default is the one picked, wherever Gemini is in the list', async () => {
  const image = { available: true, enabled: false, model: '', models: ['gemini-3-pro-image', 'gpt-image-2'], defaultModel: 'gpt-image-2', dir: '/images' };
  const { page } = await open({ lang: 'zh', answer: host({ image }) });
  const chosen = () => within(panel(page, 'image'), (n) => n.props.name === 'mgo-image-model' && n.props.checked).map((n) => n.props.value);
  assert.deepEqual(chosen(), ['gpt-image-2']);
  const kept = await open({ lang: 'zh', answer: host({ image: { ...image, model: 'gemini-3-pro-image' } }) });
  assert.deepEqual(within(panel(kept.page, 'image'), (n) => n.props.name === 'mgo-image-model' && n.props.checked).map((n) => n.props.value), ['gemini-3-pro-image'], 'a choice made is kept');
});

test('image examples only change the prompt and recommendation, independent of model selection', async () => {
  const design = 'gemini-nano-banana-3', photo = 'flux-3-1-image';
  const image = { available: true, enabled: true, model: 'other-image', models: [photo, 'other-image', design] };
  const { page, calls } = await open({ lang: 'zh', answer: async (name, payload) => {
    if (name === 'saveImage') Object.assign(image, payload);
    return host({ image })(name);
  } });
  const list = () => within(panel(page, 'image'), (n) => n.props.name === 'mgo-image-model');
  const rows = () => within(panel(page, 'image'), (n) => n.props.className === 'mgo-pick');
  const saves = () => calls.filter((c) => c.method === 'modelgo.saveImage');
  assert.match(textOf(rows()[2]), /推荐/);
  for (const [label, prompt] of [[/文字海报/, /日落现场/], [/极速生成/, /蓝色闪电/], [/创意设计/, /玻璃花园/], [/写实摄影/, /薄雾/]]) {
    button(page, label).props.onClick();
    await page.settle();
    assert.match(textOf(panel(page, 'image')), prompt);
    assert.deepEqual(list().map((n) => n.props.value), image.models);
    assert.equal(list()[1].props.checked, true);
    assert.equal(saves().length, 0);
  }
  assert.match(textOf(rows()[0]), /推荐/);
  assert.doesNotMatch(textOf(rows()[2]), /推荐/);
  list()[2].props.onChange();
  await page.settle();
  assert.deepEqual(saves().map((c) => c.payload), [{ enabled: true, model: design }]);
  assert.match(textOf(panel(page, 'image')), /薄雾/);
  assert.equal(list()[2].props.checked, true);
});

test('image search matches names and vendors without reordering or changing the selected model', async () => {
  const image = { available: true, enabled: true, model: 'gpt-image-2', models: ['gemini-nano-banana-3', 'gpt-image-2', 'gemini-3-pro-image', 'doubao-seedream-5.5', 'flux-3-1-image'] };
  const { page, calls } = await open({ lang: 'zh', answer: host({ image }) });
  const find = (predicate) => within(panel(page, 'image'), predicate);
  const radios = () => find((n) => n.props.name === 'mgo-image-model');
  const search = async (value) => {
    find((n) => n.props.type === 'search')[0].props.onChange({ target: { value } });
    await page.settle();
    return radios().map((n) => n.props.value);
  };
  assert.deepEqual(await search(' GOOGLE '), [image.models[0], image.models[2]]);
  assert.deepEqual(await search('google  Pro'), [image.models[2]]);
  assert.deepEqual(await search('豆包'), [image.models[3]]);
  assert.deepEqual(await search('Black Forest'), [image.models[4]]);
  assert.deepEqual(await search('no-such-image'), []);
  assert.match(textOf(panel(page, 'image')), /没有匹配的模型/);
  assert.deepEqual(await search(''), image.models);
  assert.equal(radios().find((n) => n.props.checked).props.value, image.model);
  assert.ok(!calls.some((c) => c.method === 'modelgo.saveImage'));
});

test('the usage footer links the billing contact and keeps the punctuation outside the email', async () => {
  const { page } = await openUsage({ lang: 'zh', answer: usageHost() });
  const footer = within(panel(page, 'usage'), (n) => n.type === 'p' && textOf(n).includes('计费疑问'))[0];
  assert.equal(textOf(footer).replace(' 。', '。'), '相较于模型厂商官方定价，ModelGo 最高可节省 70% 的调用成本。如有计费疑问，请联系 feedback@modelgo.com。');
  const link = within(footer, (n) => n.type === 'a')[0];
  assert.equal(link.props.href, 'mailto:feedback@modelgo.com');
  assert.equal(textOf(link), 'feedback@modelgo.com');
});
