/**
 * The model rows laid out in a real Chrome (#40): nothing covers anything else
 * and the model's name can be read, at every width the settings page has, in
 * both languages, at rest, on hover, from the keyboard and on a touch screen. Skipped where
 * there is no Chrome, except in CI, where it must run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { discountFor } from '../lib/official.js';
import { parsePrice, ratesFor } from '../lib/pricing.js';
import { summarize } from '../lib/usage.js';
import { loadClient } from './support/browser.js';
import { insightPage } from './support/insight-data.js';
import { chromePath, measureKeys, measurePages, measurePicks, measureRows, measureTips, toHtml } from './support/render.js';

const WIDTHS = [420, 560, 659, 660, 661, 700, 760, 761, 800, 820, 821, 830, 860, 880, 895, 900, 901, 920, 940, 980, 981, 1040, 1100];
/** Up to here the facts go under the name, and Rename and New chat always show; a desktop settings page keeps the columns. */
const STACKED = 820;
const PEAK = Date.UTC(2026, 11, 24, 9, 40); // Thursday 17:40 in Shanghai
const CALM = Date.UTC(2026, 11, 24, 11, 0);
const peak = (rate = '2') => [['09:00', '12:00'], ['14:00', '18:00']].map(([start_time, end_time]) => ({ dimension: 'peak_time', label: `${start_time}–${end_time}`, start_time, end_time, timezone: 'Asia/Shanghai', mode: 'multiplier', rate, input_per_1m: '1', output_per_1m: '1' }));
// id, input, output, comparison price, rules, more of the row
const MODELS = [
  ['deepseek-flash', 0.0746, 0.2985, [0.1493, 0.597], peak()],
  ['deepseek-v4-pro', 0.6402, 1.9206, [0.66, 1.98], peak()],
  ['deepseek-v4.1-flash', 0.0672, 0.2687, null, peak(), { unlisted: true }],
  ['deepseek-calm', 0.25, 1, [0.5, 2], []],
  // Recommended and priced by context length: the row with the most beside its name.
  ['claude-opus-5.5', 2.5, 12.5, [5, 25], [], {}, [{ min: 200000, label: '>200K', input: 5, output: 25 }]],
  ['deepseek-custom', 0.25, 1, null, [], { name: 'My model' }],
  ['deepseek-very-long-model-name-instruct-2026-12-24-preview-thinking', 12.3456, 123.4567, [24.6912, 246.9134], peak('2.25')],
];
const RECOMMENDED = ['claude-opus-5.5', 'deepseek-flash', 'deepseek-v4-pro'];

const mounted = async (lang, time, recommended = RECOMMENDED) => {
  const [prices, official, peakNow] = [{}, {}, {}];
  const models = MODELS.map(([id, input, output, was, rules, more, tiers]) => {
    const read = parsePrice({ id, model_id: id, name: id, display_name: id, pricing: { input_per_1m: String(input), output_per_1m: String(output), cache_read_per_1m: String(input / 50), currency: 'USD', mode: 'token', per_call_price: '0' }, pricing_rules: rules });
    const price = { ...(read.price ?? read), ...(tiers ? { tiers } : {}) };
    prices[id] = price;
    if (was) official[id] = { input: was[0], output: was[1], from: 'catalog', official: false, discount: discountFor(price, { input: was[0], output: was[1], currency: 'USD' }, { currency: 'USD' }) };
    const now = ratesFor(price, { time });
    if (now.peak) peakNow[id] = { input: now.input, output: now.output, cacheRead: now.cacheRead, rate: price.peaks[0].rate };
    return { id, defaultName: id, name: '', shown: true, image: true, contextWindow: 200000, price, ...more };
  });
  const byUse = { checked: '2026-12-23', scenes: [{ id: 'code', models: recommended.map((id, i) => ({ id, position: i ? 'value' : 'best', figures: { score: 70 - i, cost: 1.2 + i, topScore: 70, topCost: 3 }, facts: [{ context: 200000 }, { peak: 2 }] })) }] };
  const answers = {
    models: { models, showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 },
    pricing: { enabled: true, keyed: true, url: 'https://example.com/pricing', source: { kind: 'site', host: 'modelgo.ai' }, fetchedAt: time, currency: 'USD', prices, unpriced: [], official: { currency: 'USD', models: official }, peakNow, byUse },
  };
  const styles = [];
  const make = () => { const element = { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {} }; styles.push(element); return element; };
  const client = loadClient({ lang, services: ['connection', 'uiConversation', 'uiWorkspace'], workspace: { startSession() {} }, session: { selectModel: async () => ({ ok: true }) }, dom: { body: make(), make }, answer: async (name) => ({ ok: true, value: answers[name] ?? {} }) });
  const page = client.mount('plugins.bundle.config#@model-go/dsh-modelgo-provider', { view: 'page' });
  await page.settle();
  page.find((n) => n.props.role === 'tab' && n.props.id === 'mgo-tab-models')[0].props.onClick();
  await page.settle();
  // "By discount" lists every row in one list, unfolded.
  page.find((n) => n.type === 'button' && /mgo-sort/.test(n.props.className ?? ''))[0].props.onClick();
  await page.settle();
  return { css: styles.map((element) => element.textContent ?? '').join('\n'), html: toHtml(page.find((n) => n.props.id === 'mgo-panel-models')[0]) };
};

const chrome = chromePath();
const skip = !chrome && !process.env.CI ? 'no Chrome on this machine (set CHROME_PATH to use another one)' : false;
for (const situation of ['rest', 'hover', 'touch']) {
  test(`model rows in a real Chrome, ${situation}: nothing covers anything, recommended names show in full, columns above 820 px (#40)`, { skip }, async () => {
    assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
    const pages = { 'zh peak': await mounted('zh', PEAK), 'en peak': await mounted('en', PEAK), 'zh calm': await mounted('zh', CALM), 'en calm': await mounted('en', CALM) };
    const rows = await measureRows(chrome, { css: pages['en peak'].css, cases: Object.fromEntries(Object.entries(pages).map(([name, { html }]) => [name, html])), widths: WIDTHS, situation });
    assert.equal(rows.length, Object.keys(pages).length * WIDTHS.length * MODELS.length);
    assert.ok(rows.every((row) => row.name[1] > 0), 'the rows are laid out, not hidden');
    const at = (row) => `${row.case} ${row.width}px ${row.id}`;
    assert.deepEqual(rows.filter((row) => row.covered.length).map((row) => `${at(row)}: ${row.covered.join('; ')}`), []);
    assert.deepEqual(rows.filter((row) => RECOMMENDED.includes(row.id) && row.name[0] < row.name[1]).map((row) => `${at(row)}: ${row.name.join('/')}`), []);
    assert.deepEqual(rows.filter((row) => row.struck).map(at), []);
    assert.deepEqual(rows.filter((row) => row.reachable !== (situation !== 'rest' || row.stacked)).map(at), []);
    // A line of its own for a hidden button would be 26 px and more of nothing.
    assert.deepEqual(rows.filter((row) => row.blank > 16).map((row) => `${at(row)}: ${row.blank} px of nothing`), []);
    // The pencil's own box reaches 4 px further left than what is drawn in it.
    assert.deepEqual(rows.filter((row) => Math.abs(row.wrapped) > 4).map((row) => `${at(row)}: ${row.wrapped} px off the price line`), []);
    // Beside the columns a touch screen has both buttons in every row, and gives up the context for them up to 980 px.
    assert.deepEqual(rows.filter((row) => row.context !== (row.width > (situation === 'touch' ? 980 : STACKED))).map(at), []);
    if (situation === 'hover') {
      const rest = await measureRows(chrome, { css: pages['en peak'].css, cases: Object.fromEntries(Object.entries(pages).map(([name, { html }]) => [name, html])), widths: WIDTHS, situation: 'rest' });
      assert.deepEqual(rows.filter((row, i) => row.height !== rest[i].height).map(at), [], 'pointing at a row moves nothing');
    }
    if (situation === 'touch') assert.deepEqual(rows.filter(({ pencil: [w, h, apart] }) => w < 32 || h < 32 || apart < 8).map((row) => `${at(row)}: Rename ${row.pencil.join('/')}`), []);
    assert.deepEqual(rows.filter((row) => row.stacked !== (row.width <= STACKED)).map(at), []);
  });
}

test('a long discounted price and the chat action share one row, aligned with undiscounted cards', { skip }, async () => {
  const cards = ['deepseek-calm', 'deepseek-custom', 'deepseek-flash'];
  for (const lang of ['zh', 'en']) {
    const { css, html } = await mounted(lang, CALM, cards);
    const peak = await mounted(lang, PEAK, cards);
    const pages = await measurePages(chrome, { css, cases: { calm: html, peak: peak.html }, widths: [420, 541, 760, 761, 820, 821, 884, 885, 895, 1040], situation: 'rest' });
    for (const { width, recommendations, case: mode } of pages) {
      const at = `${lang} ${width}px ${mode}`;
      assert.equal(recommendations.length, 3, at);
      assert.ok(recommendations.every((row) => row.inline), at);
      if (width > 760) assert.equal(new Set(recommendations.map((row) => row.top)).size, 1, at);
    }
  }
});

test('model rows from the keyboard in a real Chrome: Tab stops at Rename and New chat of every row, both show then, and no row changes its height', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the keyboard goes unchecked');
  const { css, html } = await mounted('en', PEAK);
  const widths = [420, 895, 1100];
  for (const [i, stops] of (await Promise.all(widths.map((width) => measureKeys(chrome, { css, html, width })))).entries()) {
    const width = widths[i];
    for (const stop of ['mgo-rename', 'mgo-go']) assert.equal(stops.filter((at) => at.stop === stop).length, MODELS.length, `${width}px: ${stop} in every row`);
    assert.deepEqual(stops.filter((at) => !at.stop || !at.shows || !at.ring || !at.still), [], `${width}px`);
  }
});

test('the notes of a model row in a real Chrome: what its icons mean and what a discount is off from show when pointed at, reached with Tab and tapped', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the notes go unchecked');
  const { css, html } = await mounted('zh', CALM);
  for (const [selector, count, text] of [['.mgo-item .mgo-vis', MODELS.length, /^输入：文本、图片 · 输出：文本$/], ['.mgo-item .mgo-rate', MODELS.filter(([, , , was]) => was).length, /^标价 \$[\d.]+ \/ \$[\d.]+$/]]) {
    const widths = [420, 1100];
    for (const [i, tips] of (await Promise.all(widths.map((width) => measureTips(chrome, { css, html, width, selector })))).entries()) {
      const width = widths[i];
      assert.equal(tips.length, count);
      for (const { text: said, ...seen } of tips) {
        assert.match(said, text);
        assert.deepEqual(seen, { before: false, hover: true, key: true, tap: true }, `${selector} ${width}px`);
      }
    }
  }
});

/** The page as it opens, on usage, with the self-check folded (`folded`) or opened, and a saving or a loss against official prices. */
const usagePage = async (lang, { folded = false, dearer = false } = {}) => {
  const NOW = Date.now();
  const rows = Array.from({ length: 60 }, (_, i) => ({ t: NOW - i * 36 * 3_600_000, m: ['claude-opus-5.5', 'gpt-6.2-sol', MODELS.at(-1)[0]][i % 3], s: `s-${i % 7}`, i: 182_400 + i, o: 9_350, cr: 1_218_400, cw: 1_200, c: 12.3456, cur: 'USD', oc: dearer ? 11.1 : 41.2345, ft: 1850, d: 21850 }));
  const answers = {
    models: { models: MODELS.map(([id]) => ({ id, defaultName: id, name: '', shown: true })), showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 },
    usage: { enabled: true, currency: 'USD', file: '/home/me/.dsh/plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl', ...summarize(rows, { now: NOW, range: '30d', currency: 'USD' }) },
    updates: { mode: 'host', via: 'host', installed: '0.12.0', checkedAt: NOW, auto: false, hmr: true, writable: true },
    diagnose: { text: 'report', checks: [{ id: 'site', status: 'ok', code: 'OK', data: { origin: 'https://api.modelgo.ai', ms: 82 } }, { id: 'key', status: 'fail', code: 'REJECTED', data: { status: 401 } }] },
  };
  const styles = [];
  const make = () => { const element = { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {} }; styles.push(element); return element; };
  const client = loadClient({ lang, dom: { body: make(), make }, answer: async (name) => ({ ok: true, value: answers[name] ?? {} }) });
  const page = client.mount('plugins.bundle.config#@model-go/dsh-modelgo-provider', { view: 'page' });
  await page.settle();
  if (!folded) { page.find((n) => n.props.id === 'mgo-check-toggle')[0].props.onClick(); await page.settle(); }
  return { css: styles.map((element) => element.textContent ?? '').join('\n'), html: toHtml(page.find((n) => n.props['data-mgo-panel'])[0].children) };
};

test('the banner, the usage page and the self-check under it in a real Chrome: the header is compact and usage figures align', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
  const pages = {};
  for (const lang of ['zh', 'en']) for (const [name, options] of [['open', {}], ['folded', { folded: true }], ['dearer', { dearer: true }]]) pages[`${lang} ${name}`] = await usagePage(lang, options);
  const widths = [420, 700, 895, 1040];
  const cases = Object.fromEntries(Object.entries(pages).map(([name, { html }]) => [name, html]));
  for (const situation of ['rest', 'touch']) {
    const areas = await measurePages(chrome, { css: pages['zh open'].css, cases, widths, situation });
    assert.equal(areas.length, Object.keys(pages).length * widths.length);
    for (const area of areas) {
      const at = `${situation} ${area.case} ${area.width}px`;
      const shows = (text) => area.texts.some((t) => text.test(t));
      assert.deepEqual(area.covered, [], at);
      assert.ok(area.charts.square, `${at}: daily activity uses square cells`);
      assert.ok(area.charts.full, `${at}: activity spans the row above the charts`);
      assert.ok(area.width <= 740 ? area.charts.stacked : area.charts.paired, `${at}: trend and model mix`);
      assert.ok(shows(/^(连接自检与更新|Self-check and updates)$/), `${at}: the way to the self-check is there`);
      for (const text of [/^(重新自检|Run again)$/, /^(自动更新|Update automatically)$/, /^(立即检查|Check now)$/, /HTTP 401/]) assert.equal(shows(text), !area.case.endsWith('folded'), `${at}: ${text}`);
      assert.equal(area.promo.length, 4, at);
      assert.equal(area.promo[0].fontSize, '12px', at);
      for (const point of area.promo) assert.deepEqual(point, area.promo[0], at);
      const emphasis = area.case.endsWith('dearer') ? 0 : 2;
      assert.ok(area.figures.length === 6 && area.figures.slice(1).every((size) => Math.abs(area.figures[0] - size - emphasis) < 0.01), `${at}: ${area.figures}`);
    }
  }
});

test('dearer than official is not drawn in the colour of a saving, and both read well in light and dark, in a real Chrome', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the colours go unchecked');
  const [saved, dearer] = [await usagePage('zh', { folded: true }), await usagePage('zh', { folded: true, dearer: true })];
  const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = ({ ink, ground }) => { const [a, b] = [light(ink), light(ground)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  for (const dark of [false, true]) {
    const [good, bad] = await measurePages(chrome, { css: saved.css, cases: { saved: saved.html, dearer: dearer.html }, widths: [1040], situation: 'rest', dark });
    const at = `${dark ? 'dark' : 'light'}: ${JSON.stringify([good.first, bad.first])}`;
    assert.ok(good.first.ink[2] > good.first.ink[0], `a saving is blue, ${at}`);
    assert.ok(bad.first.ink[0] > bad.first.ink[2] + 60, `a loss is amber, ${at}`);
    for (const { first } of [good, bad]) assert.ok(contrast(first) >= 4.5, `${contrast(first)}, ${at}`);
  }
});

/** The Images tab in both languages. */
const imagePages = async () => {
  const cases = {};
  let css;
  const was = { 'gpt-image-2': { input: 5.1234, output: 30.4567 }, 'doubao-seedream-5.0-flash': { perCall: 0.0179 } };
  const shown = { 'gpt-image-2': { currency: 'USD', input: 4.2345, output: 25.2345 }, 'doubao-seedream-5.0-flash': { currency: 'USD', perCall: 0.0111, from: true }, 'gemini-3-pro-image': { currency: 'USD', perCall: 0.05 } };
  const discount = { ratio: 0.84, tenths: 8.4, off: 16, tier: 'clear', official: false };
  const answers = {
    models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: Object.keys(shown), unread: 0 },
    pricing: { enabled: true, keyed: true, url: 'https://example.com/pricing', source: { kind: 'site', host: 'modelgo.ai' }, currency: 'USD', prices: {}, unpriced: [], shown,
      official: { currency: 'USD', models: Object.fromEntries(Object.entries(was).map(([id, price]) => [id, { ...price, from: 'catalog', official: false, discount }])) } },
  };
  for (const lang of ['zh', 'en']) {
    const styles = [];
    const make = () => { const element = { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {} }; styles.push(element); return element; };
    const page = loadClient({ lang, dom: { body: make(), make }, answer: async (name) => ({ ok: true, value: answers[name] ?? {} }) }).mount('plugins.bundle.config#@model-go/dsh-modelgo-provider', { view: 'page' });
    await page.settle();
    page.find((n) => n.props.role === 'tab' && n.props.id === 'mgo-tab-image')[0].props.onClick();
    await page.settle();
    cases[lang] = toHtml(page.find((n) => n.props.id === 'mgo-panel-image')[0]);
    css = styles.map((element) => element.textContent ?? '').join('\n');
  }
  return { css, cases };
};

test('pressing a discount badge of an image model in a real Chrome opens its note and chooses nothing; pressing the row anywhere else chooses the model', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the rows go unchecked');
  const { css, cases } = await imagePages();
  const widths = [420, 550, 700, 1100];
  const measured = await Promise.all(widths.map((width) => measurePicks(chrome, { css, html: cases.zh, width })));
  for (const [i, { badges, rows }] of measured.entries()) {
    const width = widths[i];
    assert.deepEqual(badges, ['mouse', 'mouse', 'finger', 'finger'].map((how) => ({ how, note: true, chosen: '', asked: 0 })), `${width}px`);
    // Mouse and finger, three rows at three places, and two more beside each of the two badges.
    assert.equal(rows.length, 2 * (3 * 3 + 2 * 2));
    assert.deepEqual(rows.filter((row) => row.chosen !== row.id || row.asked !== 1), [], `${width}px`);
  }
});

test('the image models in a real Chrome: comparison prices stay in tooltips, and nothing covers anything', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
  const { css, cases } = await imagePages();
  for (const area of await measurePages(chrome, { css, cases, widths: [...WIDTHS, 590, 591, 775, 776], situation: 'rest' })) {
    const at = `${area.case} ${area.width}px`;
    assert.deepEqual(area.covered, [], at);
    assert.ok(area.texts.some((t) => /^(按张或按 Token 计费|Pricing varies by model)/.test(t)), `${at}: how images are charged is said by the switch`);
    for (const price of ['$5.1234 / $30.4567', '$0.0179']) assert.equal(area.texts.includes(price), false, `${at}: ${price}`);
    for (const price of [/^\$4\.2345 \/ \$25\.2345$/, /^\$0\.0111$/, /^\$0\.05$/]) assert.ok(area.texts.some((t) => price.test(t)), `${at}: ${price}`);
  }
});

test('the peak-hour line above the message box in a real Chrome: the models it offers can be read by name', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
  const cases = {};
  let css;
  for (const lang of ['zh', 'en']) for (const count of [1, 2]) {
    const cheaper = [{ id: 'glm-5.3-flash', name: 'glm-5.3-flash', input: 0.03, output: 0.12, inputOff: 0.54, outputOff: 0.6 }, { id: 'claude-sonnet-5.6', name: 'claude-sonnet-5.6', input: 0.03, output: 0.18, inputOff: 0.6, outputOff: 0.4 }].slice(0, count);
    const hint = { enabled: true, peak: true, model: 'deepseek-flash', rate: 2, end: '18:00', timeZone: 'Asia/Shanghai', endsAt: Date.now() + 3600_000, currency: 'USD', current: { input: 0.15, output: 0.6 }, cheaper };
    const styles = [];
    const make = () => { const element = { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {} }; styles.push(element); return element; };
    const client = loadClient({ lang, session: { selectModel: async () => ({ ok: true }) }, dom: { body: make(), make }, answer: async (name) => ({ ok: true, value: name === 'peakHint' ? hint : {} }) });
    await new Promise((done) => setTimeout(done, 20)); // the row is registered once the host's services are in
    const next = { provider: 'modelgo', model: 'deepseek-flash' };
    const dock = client.mount('conversation.input.dock#@model-go/dsh-modelgo-provider/peak-hint', { sessionId: 'sess-1', useProjection: (key) => (key === 'modelSelection' ? { lastUsed: next, next } : undefined), useAccess: () => true });
    await dock.settle();
    cases[`${lang} ${count}`] = toHtml(dock.find((n) => n.props.className === 'mgo-peak')[0]);
    css = styles.map((element) => element.textContent ?? '').join('\n');
  }
  // The room DSH gives the row: a narrow window up to its widest conversation.
  for (const situation of ['rest', 'touch']) for (const area of await measurePages(chrome, { css, cases, widths: [390, 420, 560, 700, 712, 760], situation })) {
    const at = `${situation} ${area.case} ${area.width}px`;
    assert.deepEqual([area.covered, area.cut], [[], []], at);
    for (const text of [/^glm-5\.3-flash$/, /^(切换并设为默认|Switch & set default)$/, /^(模型能力可能有所差异。|Model capabilities may differ\.)$/]) assert.ok(area.texts.some((t) => text.test(t)), `${at}: ${text}`);
  }
});

test('the Insight tab in a real Chrome: its lists, a session with a step opened, while logs are read, and off; nothing covers anything', { skip }, async () => {
  assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
  const cases = {};
  let css;
  for (const lang of ['zh', 'en']) for (const view of ['list', 'cards', 'detail', 'session', 'execution', 'team', 'reading', 'off']) { const page = await insightPage(lang, view); cases[`${lang} ${view}`] = page.html; css = page.css; }
  const widths = [420, 700, 1040];
  // Dark: with label and card colours like those DSH gives in its dark theme.
  const night = 'body{--dsw-alias-label-primary:#f2f3f5;--dsw-alias-label-secondary:#b4b9c2;--dsw-alias-label-tertiary:#8b919c;--dsw-alias-bg-layer-1:#1b1c20;--dsw-alias-border-l2:rgba(255,255,255,.14);color:#f2f3f5}';
  for (const [situation, dark] of [['rest', false], ['touch', false], ['rest', true]]) {
    const areas = await measurePages(chrome, { css: dark ? `${css}${night}` : css, cases, widths, situation, dark });
    assert.equal(areas.length, Object.keys(cases).length * widths.length);
    for (const area of areas) {
      const at = `${situation}${dark ? ' dark' : ''} ${area.case} ${area.width}px`;
      assert.deepEqual(area.covered, [], at);
      if (dark) assert.deepEqual(area.faint, [], at);
      const shows = (text) => area.texts.some((t) => text.test(t));
      const view = area.case.split(' ')[1];
      if (view === 'off') { assert.ok(shows(/^(开启会话洞察|Turn Insight on)$/), at); continue; }
      if (view === 'team') { for (const text of [/^(Agent 网络|Agent network)$/, /^(协作任务|Shared tasks)$/, /^reviewer$/]) assert.ok(shows(text), `${at}: ${text}`); continue; }
      if (view === 'session') { assert.ok(shows(/^(上下文浏览器|Context browser)$/), at); continue; }
      if (view === 'execution') { assert.ok(shows(/^(文件活动|File activity)$/), at); continue; }
      if (view === 'detail') {
        for (const text of [/^(用量概览|Usage)$/, /^(Token 构成|Token breakdown)$/, /^(耗时分布|Time breakdown)$/, /^(分步明细|Step breakdown)$/, /^≈ \$\d/]) assert.ok(shows(text), `${at}: ${text}`);
        assert.ok(shows(/失败或中断 \d+ 次|Failed or interrupted: \d+/), at);
        continue;
      }
      assert.deepEqual([shows(/^≈ \$\d/), shows(/^≈ [\d.]+ CNY/)], [true, true], `${at}: the saving, by currency`);
      assert.ok(shows(/^(技能加载|Skills loaded)$/), at);
      if (view === 'list' || view === 'reading') {
        assert.ok(shows(/^(次数|Count)$/) && shows(/^(最近|Recent)$/), `${at}: skill sorting controls`);
      }
      assert.ok(shows(/失败或中断 \d+ 次|Failed or interrupted: \d+/), `${at}: calls without usage`);
      if (view === 'list' || view === 'cards') assert.ok(shows(/^(增加 ≈ \$1\.25|≈ \$1\.25 more)$/), `${at}: a session that cost more`);
      assert.equal(shows(/正在统计会话|Reading session logs/), view === 'reading', at);
    }
  }
});
