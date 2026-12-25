/** A few weeks of made-up sessions, as the Insight tab gets them from the Host: read by the real fold from logs built here. */
import { Fold, brief } from '../../lib/insight-fold.js';
import { comparer } from '../../lib/insight-price.js';
import { TextReader } from '../../lib/insight-text.js';
import { sessionInsight, summarizeInsight, teamMember, topOf } from '../../lib/insight-summary.js';
import { Log, random } from './session-log.js';

const model = (currency, input, output, off) => ({ p: { currency, input: input * off, output: output * off, cacheRead: input * off / 10, cacheWrite: input * off * 1.25 }, o: { currency, input, output, cacheRead: input / 10, cacheWrite: input * 1.25, official: true, from: 'catalog' } });
const ROUTES = [['anthropic', 'claude-opus-5-5'], ['modelgo', 'claude-opus-5.5'], ['modelgo', 'gpt-6.2-sol'], ['openrouter', 'anthropic/claude-opus-5.5'], ['deepseek', 'deepseek-v4.1-pro'], ['ollama', 'home-made-model-with-a-rather-long-name-2026-12-24']];
const PROJECTS = ['/Users/me/dev/storefront', '/Users/me/dev/payments-gateway-integration-service', '/Users/me/dev/docs', undefined];
export const TITLES = {
  en: ['Refactor the coupon logic at checkout', 'Fix flaky checkout tests', 'Add search to the docs', 'Investigate the slow query on the orders table and add an index', 'Upgrade dependencies', 'Write release notes'],
  zh: ['重构结算页的优惠券逻辑', '修复不稳定的下单测试', '给文档加搜索', '排查订单表的慢查询并补上缺少的索引，再确认没有影响其他报表', '升级依赖', '写发版说明'],
};
const TOOLS = [['bash', { command: 'git status' }], ['bash', { command: 'npm test' }], ['bash', { command: 'cd web && pnpm run build' }], ['read', { file_path: '/Users/me/dev/storefront/src/checkout/coupon.ts' }], ['edit', { file_path: '/Users/me/dev/storefront/src/checkout/coupon.ts' }], ['grep', { path: '/Users/me/dev/storefront/src' }], ['write', { file_path: '/Users/me/dev/docs/a-very-long-folder-name-for-a-guide/getting-started-with-search.md' }], ['skill', { name: 'tdd' }], ['web_search', {}], ['mcp__browser__take_a_screenshot_of_the_whole_page', {}]];

/** `{ sessions, titles, usage, answer(name, payload) }`: what the Host's `insight` and `insightSession` answer at `now`. */
export function insightData({ now = Date.now(), count = 30, seed = 4, reading = false, lang = 'en' } = {}) {
  const readings = [{ from: now - 20 * 86_400_000, to: now, models: { 'claude-opus-5.5': model('USD', 4, 20, 0.5), 'deepseek-v4.1-pro': model('CNY', 4, 12, 0.7) } }];
  const rnd = random(seed);
  const compare = comparer(readings);
  const usage = [];
  const read = new Map();
  const events = new Map();
  for (let k = 0; k < count; k += 1) {
    const sub = k % 7 === 6;
    const log = new Log(`sess-${k}`, { at: now - 3_600_000 - Math.floor(k * k * 0.055 * 86_400_000), cwd: PROJECTS[rnd.int(4)], ...(sub ? { origin: 'subagent', parentSession: `sess-${k - 6}`, delegationDepth: 1 } : {}) });
    const route = ROUTES[k % ROUTES.length];
    log.use(...route, ['bash', 'read', 'edit', 'web_search', 'mcp__browser__take_a_screenshot_of_the_whole_page'].map((name, i) => ({ name, description: 'd'.repeat(900 - 150 * i) })));
    log.add('request/context', { contextWindow: 200_000 });
    log.add('system/message', { message: { role: 'system', id: 's', content: [{ type: 'text', text: 'before '.repeat(600) }, { type: 'text', text: 'rule '.repeat(1500) }, { type: 'text', text: 'after '.repeat(300) }], source: { kind: 'system-prompt', sections: [['deployment:persona-prefix', 0], ['harness:rules', 1], ['deployment:persona-suffix', 2]].map(([name, contentIndex], order) => ({ name, order, state: 'active', contentIndex })) } } }, { surfaceOp: 'append' });
    let context = 9000;
    for (let turn = 2 + rnd.int(5); turn > 0; turn -= 1) {
      log.begin('please look at this '.repeat(8 + rnd.int(60)));
      if (rnd.next() < 0.4) log.add('user/message', { role: 'user', id: 'u', source: { kind: 'project-instructions' }, content: [{ type: 'text', text: 'note '.repeat(300) }] }, { surfaceOp: 'append' });
      for (let step = 2 + rnd.int(7); step > 0; step -= 1) {
        const tools = step === 1 ? [] : Array.from({ length: 1 + rnd.int(2) }, () => { const [name, args] = rnd.pick(TOOLS); return [name, args, 200 + rnd.int(9000), 'line of output '.repeat(50 + rnd.int(900)), { isError: rnd.next() < 0.08 }]; });
        const fresh = 800 + rnd.int(6000);
        const output = 150 + rnd.int(2600);
        const sent = log.time;
        log.reply({ usage: { inputTokens: fresh, outputTokens: output, cacheReadTokens: context, reasoningTokens: Math.floor(output / 3) }, thinking: 'hmm '.repeat(200), text: 'I looked at it. '.repeat(20), wait: 600 + rnd.int(2500), write: 2000 + rnd.int(20_000), tools });
        if (route[0] === 'modelgo') usage.push({ t: sent, m: route[1], s: log.id, i: fresh, o: output, cr: context, cw: 0, c: (fresh * 2 + context * 0.2 + output * 10) / 1e6, cur: 'USD' });
        context += fresh + output;
      }
      if (rnd.next() < 0.3) log.add('todo/write', { todos: [{ status: 'completed' }, { status: 'pending' }] });
      log.end(rnd.next() < 0.1 ? 'aborted' : 'completed');
      log.time += rnd.int(400_000);
    }
    if (k === 0) { log.add('subagent/catalog', { childId: 'sess-6', childCreatedAt: log.time, mode: 'continuable', name: 'reviewer', label: 'Look over the change' }); log.add('user/message', { role: 'user', id: 'm1', source: { kind: 'subagent-settled', senderSessionId: 'sess-6' }, content: [{ type: 'text', text: 'Looked at 3 files, nothing left to fix.' }] }, { surfaceOp: 'append' }); log.add('team/task', { task: { id: 't1', status: 'completed', subject: 'Check the coupon change' } }); log.add('team/task', { task: { id: 't2', status: 'in_progress' } }); log.add('plan/mode', { active: true }); log.add('assistant/attempt', { turn: 1, step: 1, stream: [] }); }
    const fold = new Fold({ compare, detail: true });
    fold.take(log.head);
    for (const event of log.events) fold.take(event);
    events.set(log.id, log.events);
    read.set(log.id, { sum: brief(fold), lists: fold.lists() });
  }
  const sessions = [...read].map(([id, { sum }]) => ({ id, sum }));
  const progress = { running: reading, total: count, done: reading ? Math.floor(count * 0.4) : count, sessions: count, read: count, failed: reading ? 1 : 0, large: reading ? 2 : 0, bad: reading ? 3 : 0 };
  return {
    sessions, usage,
    titles: Object.fromEntries(sessions.filter((_, k) => k % 5 !== 4).map(({ id }, k) => [id, TITLES[lang][k % TITLES[lang].length]])),
    answer(name, payload = {}) {
      if (name === 'insight') return { available: true, enabled: true, writable: true, ...summarizeInsight(sessions, { now, usage, ...payload }), progress, pricesSince: readings[0].from, pricing: true };
      const reader = (id, want) => { const texts = new TextReader(want); for (const event of events.get(id) ?? []) texts.take(event); return texts.answer(false).texts; };
      if (name === 'insightText') return payload.last ? { found: true, said: Object.fromEntries(payload.sessionIds.map((id) => [id, reader(id, payload)])) } : { found: true, texts: reader(payload.sessionId, payload) };
      if (name === 'insightTeam') {
        const top = topOf(payload.sessionId, sessions);
        const { agents, ...root } = sessionInsight(top, sessions, read.get(top), { now, usage });
        const total = { tokens: root.total.tokens, calls: root.total.calls, steps: root.total.steps, toolCalls: root.total.toolCalls, ms: root.time.total, cost: root.total.cost };
        return { found: true, top, left: 0, members: [{ id: top, depth: 0, cwd: root.cwd, ...total, ...teamMember(read.get(top), now) }, ...agents.map((one) => ({ ...one, ...teamMember(read.get(one.id), now) }))] };
      }
      const one = read.get(payload.sessionId);
      return one ? { found: true, ...sessionInsight(payload.sessionId, sessions, one, { now, usage }) } : { found: false };
    },
  };
}

/** The page with the Insight tab open, mounted without a browser: `{ css, html }` for a real one to lay out. `view`: `list`, `cards`, `detail`, `session` (context), `execution`, `team`, `reading` or `off`. */
export async function insightPage(lang, view, { now = Date.now(), range = 'all' } = {}) {
  const { loadClient } = await import('./browser.js');
  const { toHtml } = await import('./render.js');
  const data = insightData({ now, lang, reading: view === 'reading' });
  // One session in the list was dearer on ModelGo (peak hours), so the card's words for it are laid out too.
  const insight = (name, payload) => {
    const value = data.answer(name, payload);
    if (value.sessions?.[1]) value.sessions[1].money = [{ currency: 'USD', calls: 9, official: 12.4, modelgo: 13.65, saved: -1.25 }];
    // Exercise the skill sort in the header, with and without a separate search field.
    if (value.ever?.skills && (view === 'list' || view === 'reading')) {
      const names = ['dsh-doc', 'dsh-plugin-upgrade', 'genui', 'official-plugins', 'browser-verify', 'modelgo-inspect', 'review', 'tests', 'build'];
      const rows = names.slice(0, view === 'list' ? 6 : 9).map((name, i) => ({ name, calls: i === 0 ? 3 : i < 4 ? 2 : 1, last: now - i * 60000 }));
      value.ever.skills = { rows, count: rows.length, calls: rows.reduce((sum, row) => sum + row.calls, 0) };
    }
    return value;
  };
  const answers = {
    models: { models: ['claude-opus-5.5', 'gpt-6.2-sol'].map((id) => ({ id, defaultName: id, name: '', shown: true })), showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 },
    links: Object.fromEntries(['zh', 'en'].map((l) => [l, { insight: 'https://console.modelgo.ai/api-keys', console: 'https://console.modelgo.ai/dashboard' }])),
  };
  const styles = [];
  const make = () => { const element = { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {} }; styles.push(element); return element; };
  const client = loadClient({
    lang, titles: data.titles, services: ['connection', 'uiConversation', 'sessions', 'uiWorkspace'], workspace: { startSession() {}, openSession() {} }, dom: { body: make(), make },
    answer: async (name, payload) => ({ ok: true, value: view === 'off' && name === 'insight' ? { available: true, enabled: false, writable: true } : /^insight/.test(name) ? insight(name, payload) : answers[name] ?? {} }),
  });
  const page = client.mount('plugins.bundle.config#@model-go/dsh-modelgo-provider', { view: 'page' });
  await page.settle();
  page.find((n) => n.props.id === 'mgo-tab-insight')[0].props.onClick();
  await page.settle();
  const inside = () => { const found = []; const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { found.push(n); walk(n.children); } }; walk(page.find((n) => n.props.id === 'mgo-panel-insight')); return found; };
  if (view !== 'off') { inside().find((n) => n.props['data-pick'] === range).props.onClick(); await page.settle(); }
  if (view === 'cards') { inside().find((n) => n.props['data-view'] === 'cards').props.onClick(); await page.settle(); }
  if (['detail', 'session', 'execution', 'team'].includes(view)) {
    inside().find((n) => n.props.className === 'mgo-in-open').props.onClick();
    await page.settle();
    if (view !== 'detail') {
      inside().find((n) => n.props['data-pick'] === (view === 'session' ? 'context' : view)).props.onClick();
      await page.settle();
    }
    if (view === 'session') {
      inside().filter((n) => n.props.className === 'hit')[7].props.onClick();
      // Every class of the context opened in turn would be too tall: the system prompt, with its sections.
      inside().find((n) => / mgo-in-cat( |$)/.test(n.props.className ?? '')).children[0].props.onClick();
      inside().find((n) => n.props.className === 'mgo-in-mapgo').props.onClick();
    }
    await page.settle();
    await page.settle();
  }
  return { css: styles.map((element) => element.textContent ?? '').join('\n'), html: toHtml(page.find((n) => n.props['data-mgo-panel'])[0].children) };
}
