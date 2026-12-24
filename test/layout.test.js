/**
 * The model rows laid out in a real Chrome (#40): nothing covers anything else
 * and the model's name can be read, at every width the settings page has, in
 * both languages, at rest, pointed at, and on a touch screen. Skipped where
 * there is no Chrome, except in CI, where it must run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { discountFor } from '../lib/official.js';
import { parsePrice, ratesFor } from '../lib/pricing.js';
import { loadClient } from './support/browser.js';
import { chromePath, measureRows, toHtml } from './support/render.js';

const WIDTHS = [420, 560, 660, 661, 700, 760, 761, 800, 860, 900, 901, 920, 940, 980, 1040, 1100];
/** Up to here the facts go under the name; a desktop settings page (from about 908 px) keeps the columns. */
const STACKED = 900;
const PEAK = Date.UTC(2026, 11, 24, 9, 40); // Thursday 17:40 in Shanghai
const CALM = Date.UTC(2026, 11, 24, 11, 0);
const peak = (rate = '2') => [['09:00', '12:00'], ['14:00', '18:00']].map(([start_time, end_time]) => ({ dimension: 'peak_time', label: `${start_time}–${end_time}`, start_time, end_time, timezone: 'Asia/Shanghai', mode: 'multiplier', rate, input_per_1m: '1', output_per_1m: '1' }));
// id, input, output, struck-out price, rules, more of the row
const MODELS = [
  ['deepseek-flash', 0.0746, 0.2985, [0.1493, 0.597], peak()],
  ['deepseek-v4-pro', 0.6402, 1.9206, [0.66, 1.98], peak()],
  ['deepseek-v4.1-flash', 0.0672, 0.2687, null, peak(), { unlisted: true }],
  ['deepseek-calm', 0.25, 1, [0.5, 2], []],
  ['deepseek-very-long-model-name-instruct-2026-12-24-preview-thinking', 12.3456, 123.4567, [24.6912, 246.9134], peak('2.25')],
];
const DISCOUNTED = MODELS.filter(([, , , was]) => was).map(([id]) => id);
const RECOMMENDED = ['deepseek-flash', 'deepseek-v4-pro'];

const mounted = async (lang, time) => {
  const [prices, official, peakNow] = [{}, {}, {}];
  const models = MODELS.map(([id, input, output, was, rules, more]) => {
    const read = parsePrice({ id, model_id: id, name: id, display_name: id, pricing: { input_per_1m: String(input), output_per_1m: String(output), cache_read_per_1m: String(input / 50), currency: 'USD', mode: 'token', per_call_price: '0' }, pricing_rules: rules });
    const price = read.price ?? read;
    prices[id] = price;
    if (was) official[id] = { input: was[0], output: was[1], from: 'catalog', official: false, discount: discountFor(price, { input: was[0], output: was[1], currency: 'USD' }, { currency: 'USD' }) };
    const now = ratesFor(price, { time });
    if (now.peak) peakNow[id] = { input: now.input, output: now.output, cacheRead: now.cacheRead, rate: price.peaks[0].rate };
    return { id, defaultName: id, name: '', shown: true, image: true, contextWindow: 200000, price, ...more };
  });
  const byUse = { checked: '2026-12-23', scenes: [{ id: 'code', models: RECOMMENDED.map((id, i) => ({ id, position: i ? 'value' : 'best', figures: { score: 70 - i, cost: 1.2 + i, topScore: 70, topCost: 3 }, facts: [{ context: 200000 }, { peak: 2 }] })) }] };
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
  test(`model rows in a real Chrome, ${situation}: nothing covers anything, recommended names show in full, columns above 900 px (#40)`, { skip }, async () => {
    assert.ok(chrome, 'CI has a Chrome; without one the layout goes unchecked');
    const pages = { 'zh peak': await mounted('zh', PEAK), 'en peak': await mounted('en', PEAK), 'zh calm': await mounted('zh', CALM), 'en calm': await mounted('en', CALM) };
    const rows = await measureRows(chrome, { css: pages['en peak'].css, cases: Object.fromEntries(Object.entries(pages).map(([name, { html }]) => [name, html])), widths: WIDTHS, situation });
    assert.equal(rows.length, Object.keys(pages).length * WIDTHS.length * MODELS.length);
    assert.ok(rows.every((row) => row.name[1] > 0), 'the rows are laid out, not hidden');
    const at = (row) => `${row.case} ${row.width}px ${row.id}`;
    assert.deepEqual(rows.filter((row) => row.covered.length).map((row) => `${at(row)}: ${row.covered.join('; ')}`), []);
    // Just above the stacked layout, Rename takes room from the name while it shows.
    const full = (width) => situation === 'rest' || width <= STACKED || width >= 980;
    assert.deepEqual(rows.filter((row) => RECOMMENDED.includes(row.id) && full(row.width) && row.name[0] < row.name[1]).map((row) => `${at(row)}: ${row.name.join('/')}`), []);
    // What a discount is off from: shown wherever it fits on the price's line.
    assert.deepEqual(rows.filter((row) => row.struck !== (DISCOUNTED.includes(row.id) && row.width > 660)).map((row) => `${at(row)}: struck-out price ${row.struck ? 'shown' : 'missing'}`), []);
    assert.deepEqual(rows.filter((row) => row.stacked !== (row.width <= STACKED)).map(at), []);
  });
}
