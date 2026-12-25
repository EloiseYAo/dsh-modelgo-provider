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
  const asked = () => client.calls.filter((c) => /insight/i.test(c.method));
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
  const { page, asked, before, press, panel, inside } = await open();
  assert.equal(inside((n, text) => n.props.className === 'mgo-note' && text.includes('All DSH sessions')).length, 1);
  assert.equal(before, 0);
  assert.equal(asked()[0].payload.range, '7d');
  for (const title of ['Token breakdown', 'Time breakdown', 'Top tools', 'Top skills', 'Top command programs', 'Sessions', 'Usage trend']) assert.ok(page.text().includes(title), title);
  await press((n, text) => text === 'All');
  assert.equal(asked().at(-1).payload.range, 'all');
  assert.doesNotMatch(panel(), /undefined|NaN|\[object/);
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
    assert.match(text, lang === 'zh' ? /本地或内网调用/ : /run on this computer or a private network/);
    assert.match(text, lang === 'zh' ? /缺少历史价格/ : /without historical prices/);
    assert.ok(!text.includes('home-made'));
    const link = page.find((n) => n.type === 'a' && /plugin_insight/.test(n.props.href ?? ''));
    assert.equal(link.length, 1);
  }
});

test('nothing to compare is said in words, never as an amount', async () => {
  const bare = (over, more) => (name, payload) => (name === 'insight' ? { ...data.answer(name, payload), elsewhere: { calls: 4, tokens: 9, compared: 0, money: [], models: [], none: { model: 4, time: 0, rule: 0, empty: 0 }, ...over }, modelgo: { calls: 0, unpriced: 0, money: [] }, ...more } : undefined);
  const saving = async (over, more) => { const { box, words } = await open('en', { answer: bare(over, more) }); return words(box('saving')); };
  assert.match(await saving({}), /No comparable calls.*4 on models without a checked official price/);
  assert.match(await saving({}, { pricing: false }), /Cost estimates are off/);
  assert.match(await saving({ calls: 0, none: {} }), /went through ModelGo/);
  assert.doesNotMatch(await saving({}), /\$|≈/);
  const dearer = await saving({ compared: 4, money: [{ currency: 'USD', calls: 4, official: 1, modelgo: 1.5, saved: -0.5 }], models: [{ id: 'gpt-5', currency: 'USD', calls: 4, official: 1, modelgo: 1.5, saved: -0.5 }], none: {} });
  assert.match(dearer, /Estimated increase/);
  assert.doesNotMatch(dearer, /Estimated savings/);
});

test('mixed currencies show the direction of each estimate under a neutral heading', async () => {
  const { box, words } = await open('zh', { answer: (name, payload) => {
    if (name !== 'insight') return undefined;
    const value = data.answer(name, payload);
    const money = [
      { currency: 'USD', calls: 1, official: 3, modelgo: 1.5, saved: 1.5 },
      { currency: 'CNY', calls: 1, official: 1, modelgo: 3, saved: -2 },
    ];
    return { ...value, elsewhere: { ...value.elsewhere, calls: 2, compared: 2, money, models: money.map((m) => ({ ...m, id: 'model' })) } };
  } });
  const text = words(box('saving'));
  assert.match(text, /^费用对比/);
  assert.match(text, /预估差额/);
  assert.equal(text.split('节省 ≈ $1.50').length, 3);
  assert.equal(text.split('增加 ≈ 2.00 CNY').length, 3);
});

test('a session card says what ModelGo would save, and as plainly what it would cost more', async () => {
  for (const [lang, more, less] of [['en', /≈ \$1\.50 more/, /Saving ≈ \$2\.25/], ['zh', /增加 ≈ \$1\.50/, /节省 ≈ \$2\.25/]]) {
    const money = (saved) => [{ currency: 'USD', calls: 1, official: 5, modelgo: 5 - saved, saved }];
    const { inside, words } = await open(lang, { answer: (name, payload) => {
      if (name !== 'insight') return undefined;
      const value = data.answer(name, payload);
      return { ...value, sessions: value.sessions.slice(0, 3).map((row, k) => ({ ...row, money: [money(-1.5), money(2.25), money(0)][k] })) };
    } });
    const cards = inside((n) => n.props.className === 'mgo-in-card').map(words);
    assert.equal(cards.length, 3);
    assert.equal(cards.filter((text) => more.test(text)).length, 1, String(cards));
    assert.equal(cards.filter((text) => less.test(text)).length, 1, String(cards));
    assert.equal(cards.filter((text) => text.includes('$')).length, 2);
    const loss = inside((n, text) => n.type === 'span' && more.test(text ?? '') && /mgo-in-(more|less)/.test(n.props.className ?? ''));
    assert.deepEqual(loss.map((n) => n.props.className), ['mgo-in-more']);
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
  await press((n) => n.props['aria-pressed'] !== undefined && /^bash /.test(words(n)));
  assert.deepEqual(asked().at(-1).payload.filter, { kind: 'tool', name: 'bash' });
  assert.match(words(box('sessions')), /Only sessions that used "bash"/);
  await press((n, text) => text === 'Show all sessions');
  assert.equal(asked().at(-1).payload.filter, undefined);
  await press((n, text) => text === 'Project');
  await press((n) => n.props.className === 'mgo-in-pick');
  assert.equal(asked().at(-1).payload.filter.kind, 'project');
  const weeks = inside((n) => n.props.className === 'mgo-heat-week');
  assert.equal(weeks.filter((n) => !n.props['aria-hidden']).length, 13, 'only the retained weeks are interactive');
  assert.ok(weeks.length > 45);
  assert.equal(inside((n) => n.props.className === 'mgo-months').length, 1);
  assert.ok(inside((n) => n.props.className === 'mgo-heat-day missing').every((n) => !n.props.onClick && n.props.tabIndex == null));
  assert.equal(inside((n) => n.props.id === 'mgo-insight-period').length, 1);
  const day = inside((n) => /mgo-heat-day.* go/.test(n.props.className ?? '')).at(-1);
  day.props.onClick();
  await page.settle();
  const last = asked().at(-1).payload;
  assert.deepEqual([last.range, last.from === last.to], ['custom', true]);
});

test('sessions: searched, sorted, grouped, and opened to their steps, files, commands and agents', async () => {
  const { press, box, words, page, inside, panel } = await open('en', { services: ['connection', 'uiConversation', 'sessions', 'uiWorkspace'], workspace: { startSession() {}, openSession(id) { this.opened = id; } } });
  await press((n, text) => text === 'All');
  const cards = () => inside((n) => n.props.className === 'mgo-in-card');
  assert.equal(cards().length, 12);
  await press((n, text) => text === 'Show more');
  assert.ok(cards().length > 12);
  inside((n) => n.props.type === 'search')[0].props.onChange({ target: { value: 'flaky' } });
  await page.settle();
  assert.ok(cards().length && cards().every((c) => words(c).includes('Fix flaky')));
  inside((n) => n.props.type === 'search')[0].props.onChange({ target: { value: '' } });
  inside((n) => n.type === 'select')[0].props.onChange({ target: { value: 'tokens' } });
  await press((n, text) => text === 'Group by project');
  assert.ok(inside((n) => n.props.className === 'mgo-in-group').length > 1);
  await press((n, text) => text === 'Group by project');
  inside((n) => n.type === 'select')[0].props.onChange({ target: { value: 'last' } });
  await page.settle();
  cards()[0].props.onClick();
  await page.settle();
  for (const key of ['now', 'steps', 'parts', 'time', 'events', 'files', 'commands', 'items', 'defs', 'agents']) assert.ok(box(key), key);
  assert.match(words(box('agents')), /2 shared tasks: 1 done, 1 in progress/);
  assert.doesNotMatch(page.text(), /git status|npm test|please look/);
  // One bar picked: its classes, and how each changed.
  const bars = inside((n) => n.props.className === 'hit' && n.type === 'rect');
  bars[1].props.onClick();
  await page.settle();
  const step = inside((n) => n.props['data-step'])[0];
  assert.match(words(step), /Turn 1, step 2/);
  assert.match(words(step), /System prompt/);
  for (const view of ['Change', 'Duration', 'Speed', 'Cache hits', 'By turn']) await press((n, text) => text === view);
  assert.doesNotMatch(panel(), /undefined|NaN|\[object/);
  await press((n, text) => text === 'Open session');
  await press((n, text) => text === 'Back to Insight');
  assert.ok(box('sessions'));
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
  for (const [turnedOff, words] of [[false, /Context now .* Context history/], [true, /Insight is off\. Turn it on/]]) {
    off = turnedOff;
    const view = client.mount(slot, { sessionId: 'sess-0' });
    await view.settle();
    const before = asked().length;
    assert.match(view.text(), /Context insight/);
    assert.doesNotMatch(view.text(), /Context now/);
    view.find((n) => n.type === 'details').at(-1).props.onToggle({ currentTarget: { open: true } });
    await view.settle();
    assert.equal(asked().length, before + 1);
    assert.deepEqual(asked().at(-1).payload, { sessionId: 'sess-0' });
    assert.match(view.text(), words);
  }
});
