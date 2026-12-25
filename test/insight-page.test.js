/** The Insight tab as the page draws it, on made-up sessions read by the real fold. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './support/browser.js';
import { insightData } from './support/insight-data.js';

const CONFIG = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const data = insightData();
const LINKS = { zh: { insight: 'https://console.modelgo.ai/api-keys?utm_content=plugin_insight' }, en: { insight: 'https://console.modelgo.ai/api-keys?utm_content=plugin_insight' } };
const BASE = { links: LINKS, models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true }, image: { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 } };
async function open(lang = 'en', { answer, ...options } = {}) {
  const client = loadClient({ lang, titles: data.titles, services: ['connection', 'uiConversation', 'sessions'], ...options, answer: async (name, payload) => ({ ok: true, value: answer?.(name, payload) ?? (/^insight/.test(name) ? data.answer(name, payload) : BASE[name] ?? {}) }) });
  const page = client.mount(CONFIG, { view: 'page' });
  await page.settle();
  const asked = () => client.calls.filter((c) => /insight(?!Text)/i.test(c.method));
  const before = asked().length;
  const tab = page.find((n) => n.props.id === 'mgo-tab-insight')[0];
  tab.props.onClick();
  await page.settle();
  // The other tabs stay mounted: only what is in this one counts.
  const inside = (test_) => { const panel = page.find((n) => n.props.id === 'mgo-panel-insight')[0]; const own = new Set(); const walk = (node) => { if (Array.isArray(node)) node.forEach(walk); else if (node && typeof node === 'object') { own.add(node); walk(node.children); } }; walk(panel); return page.find(test_).filter((n) => own.has(n)); };
  const press = async (test_) => { const found = inside((n, text) => n.type === 'button' && test_(n, text)); assert.ok(found.length, String(test_)); found[0].props.onClick(); await page.settle(); };
  const box = (key) => page.find((n) => n.props['data-insight'] === key)[0];
  const words = (node) => (Array.isArray(node) ? node.map(words).join(' ') : node && typeof node === 'object' ? words(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '').replace(/\s+/g, ' ').trim();
  return { client, page, asked, before, press, box, words, inside, panel: () => words(page.find((n) => n.props.id === 'mgo-panel-insight')[0]) };
}

test('nothing is asked before the tab is opened; then the range\'s figures', async () => {
  const { page, asked, before, press, panel } = await open();
  assert.equal(before, 0);
  assert.equal(asked()[0].payload.range, '30d');
  for (const title of ['All sessions', 'Tokens used', 'Usage over time', 'Activity', 'Token breakdown', 'Time breakdown', 'Projects', 'Skills loaded', 'Tool calls', 'Commands', 'Sessions']) assert.ok(page.text().includes(title), title);
  await press((n, text) => text === 'All');
  assert.equal(asked().at(-1).payload.range, 'all');
  assert.doesNotMatch(panel(), /undefined|NaN|\[object/);
});

test('the ModelGo comparison leads the session overview, followed by metrics, activity and selectable trends', async () => {
  const { inside, panel, press, asked, words, box, page } = await open('zh');
  const headings = ['会话概览', '涵盖所有服务商', '改用 ModelGo 预计节省', '模型调用次数', '会话活动', '用量趋势', '用量分布'];
  const positions = headings.map((text) => panel().indexOf(text));
  assert.ok(positions.every((p, i) => p >= 0 && (!i || p > positions[i - 1])), positions.join());
  assert.equal(inside((n) => n.props['data-insight'] === 'saving').length, 1);
  assert.equal(inside((n) => n.props.className === 'mgo-tile').length, 8);
  assert.match(words(box('usage')), /其他服务商/);
  await press((n) => n.props['data-pick'] === 'tokens');
  assert.match(words(box('usage')), /输入.*输出/);
  await press((n) => n.props['data-pick'] === 'models');
  const model = inside((n) => n.props.className === 'mgo-in-pick')[0];
  const name = words(model);
  model.props.onClick();
  await page.settle();
  assert.deepEqual(asked().at(-1).payload.filter, { kind: 'model', name });
  assert.ok(words(box('sessions')).includes(`模型 · ${name}`));
});

test('daily session counts remain selectable and weekly token totals do not select a single day', async () => {
  const { inside, press, asked } = await open('zh');
  const days = () => inside((n) => n.type === 'button' && /mgo-heat-day/.test(n.props.className ?? ''));
  await press((_, text) => text === '每周');
  assert.equal(days().length, 0);
  await press((_, text) => text === '每日会话数');
  const active = days().find((n) => /[1-9]\d* 个会话/.test(n.props['aria-label']));
  assert.ok(active && !active.props.className.includes('l0'));
  const date = active.props['aria-label'].slice(0, 10);
  await press((n) => n === active);
  assert.deepEqual(asked().at(-1).payload, { range: 'custom', from: date, to: date });
});

test('the saving: about signs, currencies apart, what has no figure is counted, and a way to ModelGo', async () => {
  for (const lang of ['en', 'zh']) {
    const { page, press, box, words } = await open(lang);
    await press((n, text) => text === (lang === 'zh' ? '全部' : 'All'));
    const text = words(box('saving'));
    const { elsewhere } = data.answer('insight', { range: 'all' });
    assert.equal(elsewhere.money.length, 2);
    const sums = page.find((n) => /^mgo-in-sum( |$)/.test(n.props.className ?? '')).map(words);
    assert.equal(sums.length, 2);
    assert.ok(sums.some((s) => /^≈ \$\d/.test(s)) && sums.some((s) => /^≈ [\d.]+ CNY$/.test(s)), String(sums));
    for (const amount of text.match(/(\S+ )(?:\$[\d.]+|[\d.]+ CNY)/g)) assert.match(amount, /^≈ /, `${lang}: ${amount}`);
    const excluded = Object.values(elsewhere.none).reduce((sum, n) => sum + n, 0);
    const tip = page.find((n) => n.props.id === 'mgo-in-excluded')[0];
    assert.equal(tip.props.role, 'tooltip');
    assert.ok(text.includes(lang === 'zh' ? `${excluded} 次未参与对比` : `${excluded} calls excluded`));
    assert.match(words(tip), lang === 'zh' ? /本地或内网调用/ : /run on this computer or a private network/);
    assert.match(words(tip), lang === 'zh' ? /缺少历史价格/ : /without historical prices/);
    assert.ok(!text.includes('home-made'));
    const link = page.find((n) => n.type === 'a' && /plugin_insight/.test(n.props.href ?? ''));
    assert.equal(link.length, 1);
  }
});

test('only positive differences receive the savings highlight when currencies disagree', async () => {
  const money = [
    { currency: 'USD', calls: 1, official: 5, modelgo: 3, saved: 2 },
    { currency: 'CNY', calls: 1, official: 1, modelgo: 2, saved: -1 },
    { currency: 'EUR', calls: 1, official: 1, modelgo: 1, saved: 0 },
  ];
  const { inside, words, box } = await open('zh', { answer: (name, payload) => {
    if (name !== 'insight') return undefined;
    const value = data.answer(name, payload);
    return { ...value, elsewhere: { ...value.elsewhere, money, models: [] } };
  } });
  assert.match(words(box('saving')), /^ModelGo 费用对比/);
  const sums = inside((n) => /^mgo-in-sum( |$)/.test(n.props.className ?? ''));
  assert.deepEqual(sums.map((n) => n.props.className), ['mgo-in-sum saving', 'mgo-in-sum more', 'mgo-in-sum']);
  assert.match(words(sums[0]), /节省 ≈ \$2/);
  assert.match(words(sums[1]), /增加 ≈ 1.* CNY/);
});

test('nothing to compare is said in words, never as an amount', async () => {
  const bare = (over, more) => (name, payload) => (name === 'insight' ? { ...data.answer(name, payload), elsewhere: { calls: 4, tokens: 9, compared: 0, money: [], models: [], none: { model: 4, time: 0, rule: 0, empty: 0 }, ...over }, modelgo: { calls: 0, unpriced: 0, money: [] }, ...more } : undefined);
  const saving = async (over, more) => { const { box, words } = await open('en', { answer: bare(over, more) }); return words(box('saving')); };
  assert.match(await saving({}), /No comparable calls for this period.*4 on models without a checked official price/);
  assert.match(await saving({}, { pricing: false }), /Cost estimates are off/);
  assert.match(await saving({ calls: 0, none: {} }), /went through ModelGo/);
  assert.doesNotMatch(await saving({}), /\$|≈/);
  const dearer = await saving({ compared: 4, money: [{ currency: 'USD', calls: 4, official: 1, modelgo: 1.5, saved: -0.5 }], models: [{ id: 'gpt-5', currency: 'USD', calls: 4, official: 1, modelgo: 1.5, saved: -0.5 }], none: {} });
  assert.match(dearer, /Estimated increase/);
  assert.doesNotMatch(dearer, /Estimated savings/);
});

test('a session card says what ModelGo would save, and as plainly what it would cost more', async () => {
  for (const [lang, more, less] of [['en', /≈ \$1\.50 more/, /Saving ≈ \$2\.25/], ['zh', /增加 ≈ \$1\.50/, /节省 ≈ \$2\.25/]]) {
    const money = (saved) => [{ currency: 'USD', calls: 1, official: 5, modelgo: 5 - saved, saved }];
    const { inside, words, press } = await open(lang, { answer: (name, payload) => {
      if (name !== 'insight') return undefined;
      const value = data.answer(name, payload);
      return { ...value, sessions: value.sessions.slice(0, 3).map((row, k) => ({ ...row, money: [money(-1.5), money(2.25), money(0)][k] })) };
    } });
    await press((n) => n.props['data-view'] === 'cards');
    const cards = inside((n) => n.props.className === 'mgo-in-card').map(words);
    assert.equal(cards.length, 3);
    assert.equal(cards.filter((text) => more.test(text)).length, 1, String(cards));
    assert.equal(cards.filter((text) => less.test(text)).length, 1, String(cards));
    const loss = inside((n, text) => n.type === 'span' && more.test(text ?? '') && /mgo-in-(more|less)/.test(n.props.className ?? ''));
    assert.deepEqual(loss.map((n) => n.props.className), ['mgo-in-more']);
  }
});

test('the overview keeps exclusion counts inline, details in the tip and lifetime totals next to titles', async () => {
  const { inside, words, box } = await open('zh', { answer: (name, payload) => {
    if (name !== 'insight') return undefined;
    const value = data.answer(name, payload);
    return { ...value, total: { ...value.total, unmetered: 2, retries: 8 }, unmatched: 1 };
  } });
  const row = inside((n) => n.props.className === 'mgo-row mgo-in-exclusions')[0];
  assert.equal(words(row.children[0]), '未返回用量 2 次 · 失败或中断 8 次 · 未匹配计费记录 1 条');
  assert.match(words(inside((n) => n.props.id === 'mgo-in-exclusions')[0]), /未计入用量.*仅计入「用量统计」/);
  for (const kind of ['project', 'skill', 'tool', 'program']) {
    const title = box(kind).children.flat()[0].children.flat().find((n) => n?.props?.className === 'mgo-stat-title mgo-grow');
    assert.match(words(title), /全部时间/);
  }
});

test('usage that was not reported is said by how many calls; none, nothing is said', async () => {
  const saying = async (lang, unmetered, retries) => { const { box, words } = await open(lang, { answer: (name, payload) => { if (name !== 'insight') return undefined; const value = data.answer(name, payload); return { ...value, total: { ...value.total, unmetered, retries } }; } }); return box('unmetered') && words(box('unmetered')); };
  assert.equal(await saying('en', 2, 1), 'Usage not counted: 2 calls that reported no usage, 1 failed or interrupted attempt.');
  assert.equal(await saying('zh', 1, 3), '1 次调用未返回用量，3 次请求失败或中断，未计入用量。');
  assert.equal(await saying('zh', 0, 3), '3 次请求失败或中断，未计入用量。');
  assert.equal(await saying('en', 0, 0), undefined);
});

test('no log could be read: that is said, and not that there are no sessions', async () => {
  const empty = (progress) => open('en', { answer: (name, payload) => (name === 'insight' ? { ...data.answer(name, payload), since: undefined, total: { ...data.answer(name, payload).total, sessions: 0 }, progress: { running: false, total: 4, done: 4, sessions: 4, read: 0, failed: 0, large: 0, bad: 0, ...progress } } : undefined) });
  for (const left of [{ failed: 4 }, { large: 4 }]) {
    const { panel } = await empty(left);
    assert.match(panel(), /4 session logs/);
    assert.doesNotMatch(panel(), /No sessions yet/);
  }
  assert.match((await empty({ sessions: 0 })).panel(), /No sessions yet/);
});

test('cleared by another window while this one reads: said, and not read again by itself', async () => {
  const due = [];
  let cleared = false;
  const reading = insightData({ reading: true, count: 8 });
  const { asked, page, panel } = await open('en', { timers: { setTimeout: (run, ms) => { due.push([run, ms]); return due.length; }, clearTimeout() {} }, answer: (name, payload) => (name === 'insight' ? { ...reading.answer(name, payload), ...(cleared ? { cleared: true, progress: { running: false } } : {}) } : undefined) });
  assert.equal(asked().at(-1).payload.poll, undefined);
  cleared = true;
  due.filter(([, ms]) => ms === 1500).at(-1)[0]();
  await page.settle();
  assert.equal(asked().at(-1).payload.poll, true);
  assert.match(panel(), /Cleared\. The session logs were not touched/);
  const n = asked().length;
  const polls = due.filter(([, ms]) => ms === 1500).length;
  await page.settle();
  assert.deepEqual([asked().length, due.filter(([, ms]) => ms === 1500).length], [n, polls]);
});

test('a name in a ranking, a model, a project or a day narrows what is shown, and can be undone', async () => {
  const { page, asked, press, box, words, inside } = await open();
  await press((n, text) => text === 'All');
  await press((n) => n.props['aria-pressed'] !== undefined && /^bash ×/.test(words(n)));
  assert.deepEqual(asked().at(-1).payload.filter, { kind: 'tool', name: 'bash' });
  assert.match(words(box('sessions')), /Only sessions that used "bash"/);
  await press((n, text) => text === 'Show all sessions');
  assert.equal(asked().at(-1).payload.filter, undefined);
  await press((n) => n.props['aria-pressed'] !== undefined && /^storefront ×/.test(words(n)));
  assert.deepEqual(asked().at(-1).payload.filter, { kind: 'project', name: '/Users/me/dev/storefront' });
  assert.match(words(box('sessions')), /Only project "storefront"/);
  assert.equal(inside((n) => n.props.className === 'mgo-heat-week' && !n.props['aria-hidden']).length, 13);
  assert.equal(inside((n) => n.props.className === 'mgo-months')[0].children.flat().length, 12);
  const day = inside((n) => n.type === 'button' && /mgo-heat-day/.test(n.props.className ?? '')).at(-1);
  day.props.onClick();
  await page.settle();
  const last = asked().at(-1).payload;
  assert.deepEqual([last.range, last.from === last.to], ['custom', true]);
  await press((n) => n.props['aria-label'] === `Stop showing only ${last.from}`);
  assert.equal(asked().at(-1).payload.range, '30d');
});

test('sessions start compact and switching views keeps the current page, sort and search', async () => {
  const { press, inside, words, page } = await open('zh');
  const titles = () => inside((n) => n.props.className === 'mgo-in-open' || n.props.className === 'mgo-in-cardtitle').map(words);
  const switchTo = async (key) => {
    await press((n) => n.props['data-view'] === key);
    assert.deepEqual(inside((n) => n.props['data-view'] && n.props['aria-pressed']).map((n) => n.props['data-view']), [key]);
  };
  assert.equal(inside((n) => n.props.className === 'mgo-in-card').length, 0);
  assert.equal(inside((n) => n.props.className === 'mgo-in-open').length, 12);
  assert.match(words(inside((n) => n.props.className === 'mgo-in-list')[0]), /会话 最近更新 Token 估算费用 预估差额/);
  await press((_, text) => text === '全部');
  await press((_, text) => text === 'Token 总用量');
  await press((n) => n.props['aria-label'] === '下一页');
  const second = titles();
  await switchTo('cards');
  assert.deepEqual(titles(), second);
  inside((n) => n.props.type === 'search').at(-1).props.onChange({ target: { value: 'flaky' } });
  await page.settle();
  const matches = titles();
  assert.ok(matches.length && matches.every((title) => title.includes('flaky')));
  await switchTo('list');
  assert.deepEqual(titles(), matches);
});

test('missing update times stay unknown in both session views', async () => {
  const { press, box, words } = await open('en', { answer: (name, payload) => {
    if (name !== 'insight') return undefined;
    const value = data.answer(name, payload);
    return { ...value, sessions: [{ ...value.sessions[0], last: 0 }] };
  } });
  assert.doesNotMatch(words(box('sessions')), /1970|days ago/);
  await press((n) => n.props['data-view'] === 'cards');
  assert.doesNotMatch(words(box('sessions')), /1970|days ago/);
});

test('sessions: a page of cards at a time, searched, sorted, narrowed to a project; each says what was last asked in it', async () => {
  const { client, press, words, page, inside } = await open('en');
  await press((n, text) => text === 'All');
  await press((n) => n.props['data-view'] === 'cards');
  const cards = () => inside((n) => n.props.className === 'mgo-in-card');
  const find = async (value) => { inside((n) => n.props.type === 'search').at(-1).props.onChange({ target: { value } }); await page.settle(); };
  assert.equal(cards().length, 12);
  assert.ok(cards().every((c) => /Last message please look at this/.test(words(c))));
  assert.ok(client.calls.filter((c) => c.method === 'modelgo.insightText').every((c) => c.payload.last === true && c.payload.sessionIds.length <= 12));
  const first = words(cards()[0]);
  await press((n) => n.props['aria-label'] === 'Next page');
  assert.notEqual(words(cards()[0]), first);
  await find('flaky');
  assert.ok(cards().length && cards().every((c) => words(c).includes('Fix flaky')));
  await find('no such words');
  assert.equal(cards().length, 0);
  assert.match(page.text(), /No session matches/);
  await find('');
  await press((n, text) => text === 'Total tokens');
  const tokens = data.answer('insight', { range: 'all' }).sessions.map((row) => row.tokens).sort((a, b) => b - a);
  assert.ok(tokens[0] > tokens[1]);
  await press((n) => n.props.className === 'mgo-in-chip' && n.props.title === '/Users/me/dev/docs');
  assert.ok(cards().length && cards().every((c) => / docs /.test(words(c))));
});

test('one session: its sections, one call picked, text shown only once it is opened', async () => {
  const { client, press, box, words, page, inside, panel } = await open('en', { services: ['connection', 'uiConversation', 'sessions', 'uiWorkspace'], workspace: { startSession() {}, openSession(id) { this.opened = id; } } });
  await press((n, text) => text === 'All');
  await press((n) => n.props.className === 'mgo-in-open');
  for (const key of ['stats', 'parts', 'time', 'saving']) assert.ok(box(key), key);
  const texts = () => client.calls.filter((c) => c.method === 'modelgo.insightText' && !c.payload.last);
  assert.equal(texts().length, 0);
  assert.equal(box('browser'), undefined);
  await press((n) => n.props['data-pick'] === 'context');
  for (const key of ['now', 'steps', 'browser']) assert.ok(box(key), key);
  // The picked call's own lines, and nothing else.
  assert.equal(texts().length, 1);
  assert.ok(texts()[0].payload.seqs.length <= 2);
  const bars = inside((n) => n.props.className === 'hit' && n.type === 'rect');
  bars[1].props.onClick();
  await page.settle();
  const step = inside((n) => n.props['data-step'])[0];
  assert.match(words(step), /Turn 1, step 2 of \d+/);
  assert.match(words(step), /System prompt/);
  for (const view of ['Change', 'Turns', 'Shares', 'Overview', 'Full', 'Steps']) await press((n, text) => text === view);
  for (const curve of ['speed', 'hit', '', 'ms']) { inside((n) => n.type === 'select' && n.props['aria-label'] === 'Curve')[0].props.onChange({ target: { value: curve } }); await page.settle(); }
  // The system prompt: what goes before and after DSH's own text, and the share each takes.
  const open_ = async (test_) => { const found = inside((n) => n.type === 'button' && n.props['aria-expanded'] !== undefined && test_(words(n))); assert.ok(found.length, String(test_)); found[0].props.onClick(); await page.settle(); };
  await open_((text) => /^System prompt/.test(text));
  await open_((text) => /^System prompt/.test(text) && !/item/.test(text));
  assert.match(words(box('browser')), /Put together from 3 sections.*Prefix ≈ \S+ [\d.]+%.*harness:rules ≈ \S+ [\d.]+%.*Suffix ≈ \S+ [\d.]+%/);
  const n = texts().length;
  await open_((text) => /^Prefix/.test(text));
  assert.equal(texts().length, n + 1);
  assert.match(words(box('browser')), /before before/);
  assert.doesNotMatch(words(box('browser')), /rule rule/);
  assert.doesNotMatch(panel(), /undefined|NaN|\[object/);
  await press((n) => n.props['data-pick'] === 'execution');
  for (const key of ['events', 'files', 'commands']) assert.ok(box(key), key);
  await press((_, text) => text === 'Open session');
  await press((_, text) => text === 'Back to Insight');
  assert.ok(box('sessions'));
});

test('a team: who started whom, how each grew, what they told each other, their tasks and files', async () => {
  for (const [lang, all, team, words_] of [['en', 'All', 'Fleet', [/Lead/, /reviewer/, /Hand-over/, /Report/, /Looked at 3 files, nothing left to fix\./, /Check the coupon change/]], ['zh', '全部', '智能体协作', [/reviewer/, /Looked at 3 files/]]]) {
    const { press, box, words, inside, panel, page } = await open(lang);
    await press((n, text) => text === all);
    await press((n) => n.props.className === 'mgo-in-open');
    await press((n) => n.props['data-pick'] === 'team');
    for (const key of ['team', 'growth', 'spent', 'graph', 'lanes', 'tasks', 'talks', 'team-files']) assert.ok(box(key), `${lang} ${key}`);
    for (const word of words_) assert.match(panel(), word);
    assert.doesNotMatch(panel(), /undefined|NaN|\[object/);
    // An agent in the drawing opens its own context.
    inside((n) => /^mgo-in-agent/.test(n.props.className ?? '') && /reviewer/.test(words(n)))[0].props.onClick();
    await page.settle();
    assert.ok(box('steps'));
  }
});

test('the cost of the chart: a bar only where a call has a price, each currency on its own', async () => {
  const at = (series) => (name, payload) => { if (name !== 'insight') return undefined; const value = data.answer(name, payload); return { ...value, total: { ...value.total, cost: { calls: 9, priced: series.length, money: ['USD', 'CNY'].map((currency) => ({ currency, cost: series.flat().filter((m) => m.currency === currency).reduce((n, m) => n + m.cost, 0) })).filter((m) => m.cost) } }, series: { unit: 'day', points: value.series.points.map((p, k) => ({ ...p, cost: { calls: p.calls, priced: 0, money: series[k] ?? [] } })) } }; };
  const bars = async (series) => { const { inside, box, words, press } = await open('en', { answer: at(series) }); await press((n) => n.props['data-pick'] === 'cost'); return [inside((n) => n.props['data-cost']).map((n) => n.props['data-cost']), words(box('usage'))]; };
  const [none, said] = await bars([]);
  assert.deepEqual(none, []);
  assert.match(said, /Cost: no call with a price/);
  assert.doesNotMatch(said, /\$|≈/);
  const [two, both] = await bars([[{ currency: 'USD', cost: 1 }], [{ currency: 'CNY', cost: 30 }, { currency: 'USD', cost: 2 }]]);
  assert.deepEqual([...two].sort(), ['CNY', 'USD', 'USD']);
  assert.match(both, /Cost in USD.*Cost in CNY|Cost in CNY.*Cost in USD/);
});

test('while logs are read the page asks again and says how far it is; what was left out is counted', async () => {
  const due = [];
  const reading = insightData({ reading: true, count: 8 });
  const { asked, page } = await open('en', { timers: { setTimeout: (run, ms) => { due.push([run, ms]); return due.length; }, clearTimeout() {} }, answer: (name, payload) => (name === 'insight' ? reading.answer(name, payload) : undefined) });
  assert.match(page.text(), /Reading session logs in the background: 3 of 8/);
  assert.match(page.text(), /2 session logs are too large and not counted; 1 session log could not be read and is not counted; 3 damaged records were skipped/);
  const n = asked().length;
  due.filter(([, ms]) => ms === 1500).at(-1)[0]();
  await page.settle();
  assert.equal(asked().length, n + 1);
});

test('clearing asks first; off reads nothing and can be turned on again; a DSH without logs says so', async () => {
  let enabled = true;
  const answer = (name, payload) => { if (name === 'setInsight') { enabled = payload.enabled; return { cleared: !enabled }; } if (name === 'insightClear') return { cleared: true }; return name === 'insight' && !enabled ? { available: true, enabled: false, writable: true } : undefined; };
  const { page, asked, press } = await open('en', { answer });
  await press((n, text) => text === 'Clear Insight figures');
  assert.ok(!asked().some((c) => c.method === 'modelgo.insightClear'));
  await press((n, text) => text === 'Clear them');
  assert.ok(asked().some((c) => c.method === 'modelgo.insightClear'));
  assert.match(page.text(), /Cleared\. The session logs were not touched/);
  await press((n, text) => text === 'Turn Insight off');
  assert.match(page.text(), /Insight is off.*Turned off\. The figures and prices kept have been deleted/);
  await press((n, text) => text === 'Turn Insight on');
  assert.match(page.text(), /Token breakdown/);
  const none = await open('zh', { answer: (name) => (name === 'insight' ? { ...data.answer(name, {}), total: { sessions: 0 }, since: undefined, progress: { running: false, problem: 'UNSUPPORTED' } } : undefined) });
  assert.match(none.page.text(), /不支持读取会话日志/);
});

test('the session\'s ModelGo tab has the same view, read only once it is unfolded', async () => {
  const total = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, unpriced: 0, tokens: 0 };
  let off = false;
  const client = loadClient({ titles: data.titles, services: ['connection', 'uiConversation', 'sessions'], answer: async (name, payload) => ({ ok: true, value: name === 'insightSession' ? (off ? { found: false, enabled: false } : data.answer(name, payload)) : name === 'pricing' ? { enabled: true, currency: 'USD', prices: {} } : name === 'sessionUsage' ? { enabled: true, currency: 'USD', total, byModel: [], calls: [], timing: {} } : BASE[name] ?? {} }) });
  await new Promise((done) => setTimeout(done, 20));
  const slot = [...client.slots.keys()].find((key) => key.startsWith('conversation.view#'));
  const asked = () => client.calls.filter((c) => c.method === 'modelgo.insightSession');
  for (const [turnedOff, words] of [[false, /Current context .* Context timeline/], [true, /Insight is off\. Turn it on/]]) {
    off = turnedOff;
    const view = client.mount(slot, { sessionId: 'sess-0' });
    await view.settle();
    const before = asked().length;
    assert.match(view.text(), /Context insight/);
    assert.doesNotMatch(view.text(), /Current context/);
    view.find((n) => n.type === 'details').at(-1).props.onToggle({ currentTarget: { open: true } });
    await view.settle();
    assert.equal(asked().length, before + 1);
    assert.deepEqual(asked().at(-1).payload, { sessionId: 'sess-0' });
    assert.match(view.text(), words);
  }
});

const openSession = async (lang, answer, tab = 'context') => {
  const at = await open(lang, { answer });
  await at.press((n, text) => text === (lang === 'zh' ? '全部' : 'All'));
  await at.press((n) => n.props.className === 'mgo-in-open');
  if (tab !== 'usage' && at.box('stats')) await at.press((n) => n.props['data-pick'] === tab);
  return at;
};

test('a single agent opens on usage with no empty team or unrelated activity', async () => {
  const { inside, box, words, press } = await openSession('zh', (name, payload) =>
    name === 'insightSession' ? { ...data.answer(name, payload), agents: [], parent: undefined } : undefined, 'usage');
  assert.equal(inside((n) => n.props['data-pick'] === 'team').length, 0);
  assert.equal(inside((n) => n.props.className === 'mgo-tile').length, 4);
  assert.match(words(box('stats')), /Token 用量.*估算费用.*累计耗时.*模型调用次数/);
  assert.doesNotMatch(words(box('stats')), /子 Agent/);
  assert.equal(box('commands'), undefined);
  assert.equal(inside((n) => n.props.className === 'mgo-in-bars').length, 2);
  const breakdown = () => inside((n) => n.props.className === 'mgo-in-bars')[0].children;
  const toggle = (n) => n.props.className === 'mgo-in-pick mgo-in-expand';
  assert.equal(breakdown().length, 5);
  const first = words(breakdown()[0]);
  await press(toggle);
  assert.ok(breakdown().length > 5);
  assert.equal(words(breakdown()[0]), first);
  await press(toggle);
  assert.equal(breakdown().length, 5);
  await press((n) => n.props['data-pick'] === 'execution');
  assert.ok(box('commands'));
  assert.equal(box('stats'), undefined);
  await press((n) => n.props['data-pick'] === 'usage');
  assert.ok(box('stats'));
});

test('a log not read to its end is not called empty: on a card, and where a message is opened', async () => {
  const unread = (name, payload) => (name !== 'insightText' ? undefined : payload.last ? { found: true, said: Object.fromEntries(payload.sessionIds.map((id) => [id, { more: true }])) } : { found: true, texts: {}, more: true });
  for (const [lang, card, text, none] of [['en', /log too large, not read to its end/, /reading stopped before this was found/, /No text\./], ['zh', /日志超出读取上限/, /日志超出读取上限，未找到对应内容/, /没有文字内容/]]) {
    const { press, inside, words, box } = await open(lang, { answer: unread });
    await press((n, text_) => text_ === (lang === 'zh' ? '全部' : 'All'));
    await press((n) => n.props['data-view'] === 'cards');
    const cards = inside((n) => n.props.className === 'mgo-in-card');
    assert.ok(cards.length && cards.every((one) => card.test(words(one))));
    await press((n) => n.props.className === 'mgo-in-card');
    await press((n) => n.props['data-pick'] === 'context');
    assert.match(words(inside((n) => n.props['data-step'])[0]), text);
    await press((n) => n.props['data-pick'] === 'execution');
    await press((n) => n.props['aria-expanded'] === false && inside((x) => x === n).length && box('commands') && JSON.stringify(words(box('commands'))).includes(words(n)));
    assert.match(words(box('commands')), text);
    assert.doesNotMatch(words(box('commands')), none);
  }
});

test('cards the time did not reach are asked for again; one that was read and not finished is not', async () => {
  const asked = [];
  const { press, inside, words } = await open('en', { answer: (name, payload) => {
    if (name !== 'insightText' || !payload.last) return undefined;
    asked.push(payload.sessionIds);
    const [first, second] = payload.sessionIds;
    return { found: true, more: payload.sessionIds.length > 2, said: { [first]: { more: true }, ...(second ? { [second]: { last: `words of ${second}` } } : {}) } };
  } });
  await press((n, text) => text === 'All');
  await press((n) => n.props['data-view'] === 'cards');
  const last = asked.slice(asked.findLastIndex((ids) => ids.length === 12));
  assert.deepEqual(last.map((ids) => ids.length), [12, 10, 8, 6, 4, 2]);
  assert.equal(inside((n) => n.props.className === 'mgo-in-card').filter((one) => /words of|not read to its end/.test(words(one))).length, 12);
});

test('cleared or turned off while a session is open: its text, itself and its team say so', async () => {
  for (const [value, says] of [[{ found: false, cleared: true }, /Cleared\. The session logs were not touched/], [{ found: false, enabled: false }, /Insight is off\. Turn it on/]]) {
    const step = await openSession('en', (name, payload) => (name === 'insightText' && !payload.last ? value : undefined));
    assert.match(step.words(step.inside((n) => n.props['data-step'])[0]), says);
    assert.match((await openSession('en', (name) => (name === 'insightTeam' ? value : undefined), 'team')).panel(), says);
    assert.match((await openSession('en', (name) => (name === 'insightSession' ? value : undefined))).panel(), says);
  }
});

test('a command cut short says so; too much text says so', async () => {
  const { box, words, inside, page } = await openSession('en', (name, payload) => {
    if (name === 'insightText' && !payload.last) return { ...data.answer(name, payload), over: true };
    if (name !== 'insightSession') return undefined;
    const value = data.answer(name, payload);
    return { ...value, commands: value.commands.map((c) => ({ ...c, cmdMore: 3021 })) };
  }, 'execution');
  assert.ok(box('commands'));
  const row = inside((n) => n.type === 'button' && n.props['aria-expanded'] === false && words(box('commands')).includes(words(n)) && /T\d+ S\d+/.test(words(n)))[0];
  row.props.onClick();
  await page.settle();
  assert.match(words(box('commands')), /3,021 more characters not shown/);
  assert.match(words(box('commands')), /Too much text: only part of it was fetched/);
});

test('a long message leaves no room for the answer: that is said, not left blank', async () => {
  for (const [lang, says] of [['en', /Too much text: only part of it was fetched/], ['zh', /内容超出读取上限，仅显示部分结果/]]) {
    // The answer was reached with nothing left of what one request may hold.
    const answer = (blank) => (name, payload) => {
      if (name !== 'insightText' || payload.last) return undefined;
      const value = data.answer(name, payload);
      const last = payload.seqs.at(-1);
      return { ...value, over: blank, texts: { ...value.texts, [last]: { ...value.texts[last], blocks: [{ type: 'text', text: '', ...(blank ? { more: 900 } : {}) }] } } };
    };
    const step = async (blank) => { const { inside, words } = await openSession(lang, answer(blank)); return words(inside((n) => n.props['data-step'])[0]); };
    assert.match(await step(true), says);
    assert.doesNotMatch(await step(false), says, 'an answer without words is no part of one');
  }
});

test('cards whose last words could not be read say so instead of waiting for ever, and are asked for again with a refresh', async () => {
  for (const [lang, all, refresh, says] of [['en', 'All', 'Refresh', /could not be read/], ['zh', '全部', '刷新', /读取失败/]]) {
    for (const [what, none] of [['none reached', () => ({ found: true, said: {}, more: true })], ['each failed', ({ sessionIds }) => ({ found: true, said: Object.fromEntries(sessionIds.map((id) => [id, { failed: true }])) })], ['restarted', () => ({ found: false, unopened: true })]]) {
      let well = false, n = 0;
      const { press, inside, words } = await open(lang, { answer: (name, payload) => { if (name !== 'insightText' || !payload.last) return undefined; n += 1; return well ? data.answer(name, payload) : none(payload); } });
      await press((node, text) => text === all);
      await press((node) => node.props['data-view'] === 'cards');
      const said = () => inside((node) => node.props.className === 'mgo-in-said').map(words);
      assert.ok(said().length && said().every((one) => says.test(one) && !one.includes('…')), `${what}: ${said()[0]}`);
      assert.ok(n < 8, `${what}: asked ${n} times`);
      well = true;
      await press((node, text) => text === refresh);
      assert.ok(said().every((one) => !says.test(one)), `${what}: ${said()[0]}`);
    }
  }
});

test('DSH restarted under an open session: its text and team say to refresh, and are there once that is done', async () => {
  for (const [lang, refresh, says, gone] of [['en', 'Refresh', /DSH was restarted, so this has to be read again/, /no longer there/], ['zh', '刷新', /DSH 已重启，请刷新以重新加载内容/, /已不存在/]]) {
    for (const [name, tab] of [['insightText'], ['insightTeam', 'team']]) {
      let opened = false;
      const at = await openSession(lang, (asked, payload) => (asked === name && !payload.last && !opened ? { found: false, unopened: true } : undefined), tab);
      assert.match(at.panel(), says, name);
      assert.doesNotMatch(at.panel(), gone);
      opened = true;
      await at.press((n, text) => text === refresh);
      assert.doesNotMatch(at.panel(), says, name);
    }
  }
});

test('records with a cost that are no call of a log are counted in words, over all and in one session', async () => {
  for (const [lang, one, many] of [['en', /1 more ModelGo usage record has a cost but matches no call .* is not in the estimated cost\. The Usage tab has it\./, /1,234 more ModelGo usage records have a cost but match no call .* are not in the estimated cost/], ['zh', /1 条 ModelGo 计费记录未匹配到会话调用/, /1,234 条 ModelGo 计费记录未匹配到会话调用/]]) {
    for (const [n, says] of [[1, one], [1234, many]]) {
      const { box, words } = await open(lang, { answer: (name, payload) => (name === 'insight' ? { ...data.answer(name, payload), unmatched: n } : undefined) });
      assert.match(words(box('unmatched')), says);
      const session = await openSession(lang, (name, payload) => (name === 'insightSession' ? { ...data.answer(name, payload), unmatched: n } : undefined), 'usage');
      assert.match(session.words(session.box('unmatched')), says);
    }
    assert.equal((await open(lang)).box('unmatched'), undefined);
  }
});

test('the timeline: as shares it is always of the whole, whatever was chosen before; a curve stays in the drawing', async () => {
  const { press, inside, page } = await openSession('en', (name, payload) => {
    if (name !== 'insightSession') return undefined;
    const value = data.answer(name, payload);
    // The context shrinks at the third call, as after a compaction; the clock went back at the second.
    return { ...value, steps: value.steps.map((step, k) => ({ ...step, ms: k === 1 ? -60_000 : step.ms, parts: k >= 2 ? Object.fromEntries(Object.entries(step.parts).map(([key, n]) => [key, Math.ceil(n / 50)])) : step.parts })) };
  });
  const bars = () => inside((n) => n.type === 'rect' && n.props.fill && n.props.height !== undefined && !/over|hit/.test(n.props.className ?? '')).map((n) => [n.props.x, n.props.y, n.props.height, n.props.fill]);
  const timeline = () => { const svg = inside((n) => n.type === 'svg' && /mgo-in-plot steps/.test(n.props.className ?? ''))[0]; const own = []; const walk = (node) => { if (Array.isArray(node)) node.forEach(walk); else if (node && typeof node === 'object') { own.push(node); walk(node.children); } }; walk(svg); return own; };
  const drawn = () => timeline().filter((n) => n.type === 'rect' && n.props.fill).map((n) => [n.props.x, n.props.y, n.props.height, n.props.fill]);
  assert.ok(bars().length);
  await press((n) => n.props['data-pick'] === 'dna');
  const shares = drawn();
  await press((n) => n.props['data-pick'] === 'dna');
  await press((n) => n.props['data-pick'] === 'delta');
  assert.notDeepEqual(drawn(), shares);
  await press((n) => n.props['data-pick'] === 'dna');
  assert.deepEqual(drawn(), shares);
  const columns = Map.groupBy(shares, ([x]) => x);
  assert.ok(columns.size > 2);
  for (const list of columns.values()) {
    assert.ok(Math.abs(list.reduce((n, [, , height]) => n + height, 0) - 130) < 0.01);
    for (const [, y, height] of list) assert.ok(y >= -0.01 && y + height <= 130.01, `${y} ${height}`);
  }
  const mode = (key) => inside((n) => n.type === 'button' && n.props['data-pick'] === key)[0].props;
  assert.deepEqual([mode('full')['aria-pressed'], mode('delta').disabled], [true, true]);
  await press((n) => n.props['data-pick'] === 'dna');
  assert.deepEqual([mode('delta')['aria-pressed'], mode('delta').disabled], [true, false]);
  inside((n) => n.type === 'select' && n.props['aria-label'] === 'Curve')[0].props.onChange({ target: { value: 'ms' } });
  await page.settle();
  const points = timeline().filter((n) => n.type === 'polyline').flatMap((n) => n.props.points.split(' ').map((p) => Number(p.split(',')[1])));
  assert.ok(points.length > 2 && points.every((y) => y >= 0 && y <= 130), String(points));
});

/** A team of a stopped lead, a stopped agent it started and a running one that one started; `inbox` messages to the lead. */
const bigTeam = (inbox, more = {}) => (name, payload) => {
  if (name !== 'insightTeam') return undefined;
  const value = data.answer(name, payload);
  const [lead, one] = value.members;
  const make = (id, parent, busy, over) => ({ ...one, id, parent, busy, talk: { ...one.talk, started: [], inbox: [], title: id }, ...over });
  return { ...value, members: [
    { ...lead, busy: false, talk: { ...lead.talk, started: [], tasks: [], inbox: Array.from({ length: inbox }, (_, k) => ({ seq: 1000 + k, t: lead.start + k * 1000, kind: 'relay', from: 'mid', text: `message ${k}` })) } },
    make('mid', lead.id, false), make('low', 'mid', true), make('idle', lead.id, false), make('gone', lead.id, false, { grown: undefined, talk: undefined, files: undefined, context: undefined, ...more }),
  ] };
};
test('a team: a long list of events a part at a time; what was not read is said', async () => {
  const { box, words, press, inside, page, panel } = await openSession('en', bigTeam(450, { skipped: true }), 'team');
  const rows = () => inside((n) => n.type === 'ul' && n.props.className === 'mgo-in-talks').flatMap((n) => n.children).flat(3).filter((n) => n?.type === 'li').length;
  assert.match(words(box('talks')), /200 of 450 shown/);
  assert.equal(rows(), 200);
  await press((n, text) => text === 'Show 200 more (250 left)');
  assert.equal(rows(), 400);
  await press((n, text) => text === 'Show 50 more (50 left)');
  assert.equal(rows(), 450);
  assert.doesNotMatch(words(box('talks')), /more \(/);
  inside((n) => n.props.type === 'search' && n.props['aria-label'] === 'Search events')[0].props.onChange({ target: { value: 'message' } });
  await page.settle();
  assert.equal(rows(), 200);
  assert.match(panel(), /1 more agent is listed with totals only/);
  assert.match((await openSession('zh', bigTeam(3, { partial: true }), 'team')).panel(), /1 个 Agent 的日志超出读取上限，仅显示部分内容/);
});

test('a team, running agents only: the one that started a running agent stays, faded, and no line says otherwise', async () => {
  const { press, inside, words, box } = await openSession('en', bigTeam(1), 'team');
  const cards = () => inside((n) => /^mgo-in-agent/.test(n.props.className ?? ''));
  assert.equal(cards().length, 5);
  await press((n) => n.props['data-pick'] === 'busy');
  assert.deepEqual(cards().map((n) => [/ dim/.test(n.props.className), /\bRunning\b/.test(words(n)), /\bstopped\b/.test(words(n))]), [[true, false, false], [true, false, true], [false, true, false]]);
  assert.match(words(box('graph')), /2 faded agents are not running, and shown only to tell who started whom/);
  // Two lines: lead to mid, mid to low.
  assert.equal(inside((n) => n.type === 'circle' && n.props.r === 3).length, 2);
});

test('the team\'s timeline: a stretch of time is chosen with the keys', async () => {
  const { inside, words, box, page } = await openSession('en', undefined, 'team');
  const strip = () => inside((n) => n.props.className === 'mgo-in-grown')[0];
  const key = async (name) => { let stopped = false; strip().props.onKeyDown({ key: name, preventDefault() { stopped = true; } }); await page.settle(); return stopped; };
  const said = () => words(strip().children.flat().find((n) => n?.props?.['aria-live']));
  assert.equal(strip().props.tabIndex, 0);
  assert.equal(said(), '');
  assert.equal(await key('ArrowRight'), true);
  const first = said();
  assert.match(first, /^added at 0:00: This agent grew \+/);
  assert.match(words(box('spent')), /added at 0:00/);
  await key('ArrowLeft');
  assert.equal(said(), first);
  await key('End');
  const last = said();
  assert.notEqual(last, first);
  await key('ArrowRight');
  assert.equal(said(), last);
  await key('Home');
  assert.equal(said(), first);
  assert.equal(await key('Tab'), false);
  await key('Escape');
  assert.equal(said(), '');
});

test('left behind: what is still being read for a view that was closed is called off', async () => {
  const signals = [];
  const client = loadClient({ lang: 'en', titles: data.titles, services: ['connection', 'uiConversation', 'sessions'], answer: async (name, payload, signal) => {
    if (/^insight(Text|Session|Team)$/.test(name)) signals.push([name, signal]);
    if (name === 'insightSession') return new Promise(() => {});
    return { ok: true, value: /^insight/.test(name) ? data.answer(name, payload) : BASE[name] ?? {} };
  } });
  const page = client.mount(CONFIG, { view: 'page' });
  await page.settle();
  const press = async (test_) => { page.find((n, text) => n.type === 'button' && test_(n, text))[0].props.onClick(); await page.settle(); };
  await press((n) => n.props.id === 'mgo-tab-insight');
  await press((n) => n.props.className === 'mgo-in-open');
  const [, signal] = signals.findLast(([name]) => name === 'insightSession');
  assert.equal(signal.aborted, false);
  await press((n, text) => text === 'Back to Insight');
  assert.equal(signal.aborted, true);
});
