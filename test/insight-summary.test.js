/** The Insight page's figures (lib/insight-summary.js): every total is the sum of what is shown beside it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Fold, brief } from '../lib/insight-fold.js';
import { comparer } from '../lib/insight-price.js';
import { providerKinds } from '../lib/insight-provider.js';
import { POINTS_MAX, RANK_MAX, sessionInsight, shares, summarizeInsight, teamMember, topOf } from '../lib/insight-summary.js';
import { compareUnits } from '../lib/usage.js';
import { Log, random, randomLog } from './support/session-log.js';

const NOW = new Date(2026, 11, 24, 15, 30).getTime();
const HALF = 'anthropic/claude-opus-5.5';
const model = (currency, input, output) => ({ p: { currency, input, output, cacheRead: input / 10, cacheWrite: input }, o: { currency, input: input * 2.5, output: output * 1.7, cacheRead: input / 4, official: true, from: 'catalog' } });
const readings = [{ from: 0, to: NOW, models: { 'claude-opus-5.5': model('USD', 2.03, 10.7), 'deepseek-v4.1-pro': model('CNY', 1.37, 4.11) } }];
const session = (log, detail) => { const f = new Fold({ compare: comparer(readings), detail, now: NOW }); f.take(log.head); for (const event of log.events) f.take(event); return { id: log.id, sum: JSON.parse(JSON.stringify(brief(f))), lists: detail && f.lists() }; };
/** One reply of ModelGo's in the log, and the record of it: `c` undefined, one without an estimate. */
const paid = (log, c, { cur = 'USD', usage = { inputTokens: 100, outputTokens: 20 } } = {}) => { const row = { t: log.time, s: log.id, m: log.route.model, i: usage.inputTokens, o: usage.outputTokens, cr: 0, cw: 0, ...(c === undefined ? {} : { c, cur }) }; log.reply({ usage }); return row; };
const add = (list, by) => list.reduce((n, row) => n + by(row), 0);
const units = (n) => Math.round(n * 1e8);

test('shares add up to 100, to one decimal', () => {
  const rnd = random(3);
  for (let k = 0; k < 1000; k += 1) {
    const amounts = Array.from({ length: 1 + rnd.int(12) }, () => rnd.int(3) * rnd.int(1e6));
    const of = shares(amounts);
    assert.equal(Math.round(add(of, (n) => n * 10)), amounts.some(Boolean) ? 1000 : 0);
    amounts.forEach((n, i) => { if (!n) assert.equal(of[i], 0); });
  }
  assert.deepEqual(shares([1, 1, 1]), [33.4, 33.3, 33.3]);
});

test('random sessions: tokens, calls, time and money add up however they are split', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const rnd = random(seed * 31);
    const logs = Array.from({ length: 1 + rnd.int(9) }, (_, k) => randomLog(rnd, `s${k}`, { cwd: rnd.pick(['/a', '/b', undefined]), ...(k && rnd.next() < 0.4 ? { origin: 'subagent', parentSession: `s${rnd.int(k + 1)}` } : {}) }));
    const sessions = logs.map(({ log }) => session(log));
    const usage = Array.from({ length: rnd.int(30) }, () => ({ s: rnd.pick(['gone', ...sessions.map(({ id }) => id)]), t: NOW - rnd.int(9 * 86_400_000), m: 'gpt-5', i: 1, o: 1, cr: 0, cw: 0, ...(rnd.next() < 0.8 ? { c: rnd.next() / 7, cur: rnd.pick(['USD', 'CNY']) } : {}) }));
    for (const options of [{ range: 'today' }, { range: '7d' }, { range: '30d' }, { range: 'all' }, { range: 'custom', from: '2026-12-21', to: '2026-12-22' }, { range: 'custom', from: '2026-12-21', to: '2026-12-21' }]) {
      const s = summarizeInsight(sessions, { now: NOW, usage, ...options });
      const at = `seed ${seed} ${JSON.stringify(options)}`;
      const { total } = s;
      assert.equal(total.tokens, total.input + total.output + total.cacheRead + total.cacheWrite, at);
      assert.equal(add(s.parts, (p) => p.tokens), total.tokens, at);
      for (const split of [s.providers, s.models, s.projects, s.series.points, s.sessions]) { assert.equal(add(split, (r) => r.tokens), total.tokens, at); assert.equal(add(split, (r) => r.calls), total.calls, at); }
      for (const split of [s.parts, s.providers, s.models, s.projects, s.time.rows]) if (add(split, (r) => r.tokens ?? r.ms)) assert.equal(Math.round(add(split, (r) => r.share * 10)), 1000, at);
      assert.equal(add(s.time.rows, (r) => r.ms), s.time.total);
      assert.equal(total.toolCalls, s.tools.calls);
      assert.equal(s.sessions.length + add(s.sessions, (r) => r.agents), total.sessions + total.agents);
      assert.equal(total.own + s.elsewhere.tokens, total.tokens, at);
      // Money: every call elsewhere is either compared or counted by why not; currencies stay apart.
      const e = s.elsewhere;
      assert.equal(e.compared + add(Object.values(e.none), (n) => n), e.calls, at);
      assert.equal(add(e.money, (m) => m.calls), e.compared);
      assert.equal(new Set(e.money.map((m) => m.currency)).size, e.money.length);
      for (const m of e.money) {
        assert.equal(units(m.saved), units(m.official) - units(m.modelgo));
        for (const rows of [e.models, s.sessions.flatMap((r) => r.money)]) {
          const mine = rows.filter((r) => r.currency === m.currency);
          for (const key of ['calls', 'official', 'modelgo', 'saved']) assert.equal(add(mine, (r) => (key === 'calls' ? r.calls : units(r[key]))), key === 'calls' ? m.calls : units(m[key]), `${at} ${key}`);
        }
      }
      // Cost: ModelGo's own as recorded, the others at the official price; the same by point of the chart, currencies apart.
      const sums = (list) => { const by = {}; for (const { currency, cost } of list.flatMap((c) => c.money)) by[currency] = (by[currency] ?? 0) + units(cost); return by; };
      const expected = {};
      for (const m of e.money) expected[m.currency] = units(m.official);
      for (const m of s.modelgo.money) expected[m.currency] = (expected[m.currency] ?? 0) + units(m.cost);
      assert.deepEqual(sums([total.cost]), Object.fromEntries(total.cost.money.map((m) => [m.currency, expected[m.currency]])), at);
      assert.deepEqual(Object.keys(expected).sort(), total.cost.money.map((m) => m.currency).sort(), at);
      assert.deepEqual(sums(s.series.points.map((p) => p.cost)), sums([total.cost]), at);
      assert.equal(add(s.series.points, (p) => p.cost.calls), total.calls, at);
    }
    // Everything ever, against what went into the logs.
    const all = summarizeInsight(sessions, { now: NOW, range: 'all' });
    assert.equal(all.total.tokens, add(logs, (l) => l.truth.tokens), `seed ${seed}`);
    assert.equal(all.total.calls, add(logs, (l) => l.truth.calls));
    assert.equal(all.time.total, add(logs, (l) => l.truth.wall));
    assert.equal(all.total.toolCalls, add(logs, (l) => l.truth.tools));
  }
});

test('money: what ModelGo\'s own calls cost comes from the usage record, by currency; the others are compared one by one', () => {
  const log = new Log('m', { at: NOW - 3_600_000 });
  log.use('openrouter', HALF).begin().reply({ usage: { inputTokens: 1e6, outputTokens: 0 } }).reply({ usage: { inputTokens: 0, outputTokens: 0 } });
  log.use('ds', 'deepseek-v4.1-pro').reply({ usage: { inputTokens: 1e6, outputTokens: 1e6 } }).use('x', 'homemade-1').reply().use('modelgo', 'gpt-5');
  const usage = [paid(log, 0.1), paid(log, 0.2), paid(log, 3, { cur: 'CNY' }), paid(log)];
  usage.unshift({ ...usage[0], t: NOW - 40 * 86_400_000, c: 9 });
  log.end();
  const s = summarizeInsight([session(log)], { now: NOW, range: 'today', usage });
  assert.deepEqual(s.modelgo, { calls: 4, unpriced: 1, money: [{ currency: 'CNY', cost: 3 }, { currency: 'USD', cost: compareUnits(0.3) / 1e8 }] });
  assert.deepEqual(s.elsewhere.none, { model: 1, time: 0, rule: 0, empty: 1, local: 0 });
  assert.deepEqual(s.elsewhere.models.map((m) => [m.id, m.currency, m.calls]).sort(), [['claude-opus-5.5', 'USD', 1], ['deepseek-v4.1-pro', 'CNY', 1]]);
  const usd = s.elsewhere.money.find((m) => m.currency === 'USD');
  assert.deepEqual([usd.official, usd.modelgo, usd.saved], [5.075, 2.03, 3.045]);
});

test('subagents are listed under the session that started them, however deep; an orphan stands by itself', () => {
  const make = (id, head) => { const log = new Log(id, { at: NOW - 7_200_000, ...head }); log.begin().reply({ usage: { inputTokens: 10, outputTokens: 1 } }).end(); return session(log, id === 'root'); };
  const sub = (parentSession) => ({ origin: 'subagent', parentSession });
  const list = [make('root'), make('a', sub('root')), make('b', sub('a')), make('lost', sub('gone')), make('loop1', sub('loop2')), make('loop2', sub('loop1')), make('side', { origin: 'side', parentSession: 'root' })];
  const s = summarizeInsight(list, { now: NOW });
  assert.equal(add(s.sessions, (r) => r.calls), 7);
  const root = s.sessions.find((r) => r.id === 'root');
  assert.deepEqual([root.agents, root.tokens, root.turns], [2, 33, 1]);
  assert.ok(['lost', 'side'].every((id) => s.sessions.some((r) => r.id === id)));
  const one = sessionInsight('root', list, { sum: list[0].sum, lists: list[0].lists }, { now: NOW });
  assert.deepEqual(one.agents.map((a) => [a.id, a.depth, a.tokens]), [['a', 1, 11], ['b', 2, 11]]);
  assert.equal(one.total.tokens, 11);
  assert.equal(one.steps.length, 1);
  assert.equal(Math.round(add(one.context, (r) => r.share * 10)), 1000);
});

test('a filter narrows the list of sessions and leaves the totals; long rankings say what was left out', () => {
  const a = new Log('a', { at: NOW - 60_000, cwd: '/a' }); a.begin().reply({ tools: [['bash', { command: 'git log' }], ['skill', { name: 'tdd' }]] }).end();
  const b = new Log('b', { at: NOW - 50_000, cwd: '/b' }); b.begin().reply({ tools: Array.from({ length: RANK_MAX + 5 }, (_, k) => [`tool_${k}`, {}, 1]) }).end();
  const list = [session(a), session(b)];
  const all = summarizeInsight(list, { now: NOW });
  for (const [kind, name] of [['tool', 'bash'], ['skill', 'tdd'], ['program', 'git'], ['project', '/a']]) {
    const s = summarizeInsight(list, { now: NOW, filter: { kind, name } });
    assert.deepEqual(s.sessions.map((r) => r.id), ['a'], kind);
    assert.deepEqual(s.total, all.total);
  }
  assert.equal(summarizeInsight(list, { now: NOW, filter: { kind: 'other', name: 'x' } }).sessions.length, 2);
  assert.deepEqual([all.tools.rows.length, all.tools.more, all.tools.calls], [RANK_MAX, 7, RANK_MAX + 7]);
});

test('nothing yet: zeros, whole charts, no money', () => {
  for (const range of ['today', '7d', '30d', 'all', 'custom', 'nonsense']) {
    const s = summarizeInsight([], { now: NOW, range });
    assert.equal(s.total.tokens, 0);
    assert.equal(s.series.points.length, { today: 24, '30d': 30 }[range] ?? 7, range);
    assert.deepEqual([s.elsewhere.money, s.parts, s.sessions], [[], [], []]);
    assert.equal(s.activity.length, 91);
  }
});

test('dearer on ModelGo is a loss everywhere it is shown: the total, the model and the session', () => {
  const dear = [{ from: 0, to: NOW, models: { 'claude-opus-5.5': { p: { ...model('USD', 3, 3).p }, o: { ...model('USD', 1, 1).o, input: 2 } } } }];
  const log = new Log('dear', { at: NOW - 3_600_000 });
  log.use('openrouter', HALF).begin().reply({ usage: { inputTokens: 1e6, outputTokens: 0 } }).end();
  const f = new Fold({ compare: comparer(dear), now: NOW });
  f.take(log.head); for (const event of log.events) f.take(event);
  const s = summarizeInsight([{ id: 'dear', sum: brief(f) }], { now: NOW });
  for (const list of [s.elsewhere.money, s.elsewhere.models, s.sessions[0].money]) assert.deepEqual([list[0].official, list[0].modelgo, list[0].saved], [2, 3, -1]);
});

test('calls through ModelGo\'s gateway under another name are its own; calls to a local model have no amount', () => {
  const log = new Log('k', { at: NOW - 3_600_000 });
  const usage = { inputTokens: 1e6, outputTokens: 0 };
  for (const provider of ['my-gateway', 'ollama', 'office-server', 'openrouter']) log.use(provider, HALF).begin().reply({ usage }).end();
  const list = [session(log)];
  const kindOf = providerKinds({ addresses: { 'my-gateway': 'https://api.modelgo.ai/v1', 'office-server': 'http://192.168.1.9:8000/v1', openrouter: 'https://openrouter.ai/api/v1' } });
  for (const s of [summarizeInsight(list, { now: NOW, kindOf }), sessionInsight('k', list, { sum: list[0].sum }, { now: NOW, kindOf })]) {
    assert.equal(s.elsewhere.calls, 3);
    assert.equal(s.elsewhere.compared, 1);
    assert.deepEqual(s.elsewhere.none, { model: 0, time: 0, rule: 0, empty: 0, local: 2 });
    assert.deepEqual(s.elsewhere.money.map((m) => [m.calls, m.official]), [[1, 5.075]]);
    assert.equal(s.total.own, 1e6);
    assert.deepEqual(s.models.filter((m) => m.modelgo).map((m) => m.provider), ['my-gateway']);
  }
  assert.equal(summarizeInsight(list, { now: NOW, kindOf }).sessions[0].money[0].calls, 1);
});

test('a project lists the sessions whose subagents worked there', () => {
  const main = new Log('main', { at: NOW - 60_000, cwd: '/a' }); main.begin().reply().end();
  const sub = new Log('sub', { at: NOW - 50_000, cwd: '/worktree', origin: 'subagent', parentSession: 'main' }); sub.begin().reply().end();
  const list = [session(main), session(sub)];
  const s = summarizeInsight(list, { now: NOW });
  assert.deepEqual(s.projects.map((p) => p.cwd).sort(), ['/a', '/worktree']);
  for (const { cwd } of s.projects) assert.deepEqual(summarizeInsight(list, { now: NOW, filter: { kind: 'project', name: cwd } }).sessions.map((r) => r.id), ['main'], cwd);
  assert.equal(summarizeInsight(list, { now: NOW, filter: { kind: 'project', name: '/b' } }).sessionCount, 0);
});

test('calls that reported no usage, and failed attempts, are counted by how many', () => {
  const log = new Log('u', { at: NOW - 60_000 });
  log.begin().reply({ usage: null }).reply();
  log.add('assistant/attempt', { turn: 1, step: 3, stream: [] }); log.add('assistant/attempt', { turn: 1, step: 3, stream: [] });
  log.end();
  const { total } = summarizeInsight([session(log)], { now: NOW });
  assert.deepEqual([total.calls, total.unmetered, total.retries], [1, 1, 2]);
});

test('years of sessions: the chart stays a few hundred points and still adds up', () => {
  for (const years of [1, 2, 4, 40]) {
    const list = Array.from({ length: 30 }, (_, k) => {
      const at = NOW - Math.floor((k / 29) * years * 365 * 86_400_000);
      const log = new Log(`y${k}`, { at }); log.begin().reply().end();
      const f = new Fold({ now: NOW }); f.take(log.head); for (const event of log.events) f.take(event);
      return { id: log.id, sum: brief(f) };
    });
    const s = summarizeInsight(list, { now: NOW, range: 'all' });
    assert.ok(s.series.points.length <= POINTS_MAX, `${years}: ${s.series.points.length}`);
    assert.equal(add(s.series.points, (p) => p.tokens), s.total.tokens);
    assert.ok(s.series.points.every((p, k, all) => !k || p.start > all[k - 1].start));
    if (years > 1) assert.ok(s.series.points[0].to > s.series.points[0].day);
  }
  // A kept summary with an hour from long ago, as an earlier build could have stored.
  const odd = session((() => { const log = new Log('o', { at: NOW - 60_000 }); log.begin().reply().end(); return log; })());
  odd.sum.hours[JSON.stringify([-1e14, 'p', 'm'])] = structuredClone(Object.values(odd.sum.hours)[0]);
  assert.ok(summarizeInsight([odd], { now: NOW, range: 'all' }).series.points.length <= POINTS_MAX);
});

test('a call with no checked price has no cost, whoever answered it: local, unknown, or not noted at the time', () => {
  const log = new Log('c', { at: NOW - 3_600_000 });
  const usage = { inputTokens: 1e6, outputTokens: 0 };
  for (const [provider, id] of [['ollama', HALF], ['someone', 'homemade-1'], ['openrouter', HALF]]) log.use(provider, id).begin().reply({ usage }).end();
  const kindOf = providerKinds({ addresses: { ollama: 'http://localhost:11434/v1' } });
  log.use('modelgo', 'gpt-5').begin();
  const rows = [paid(log, 0.25)];
  log.end();
  const { total, sessions, series } = summarizeInsight([session(log)], { now: NOW, range: 'today', kindOf, usage: rows });
  for (const cost of [total.cost, sessions[0].cost]) assert.deepEqual(cost, { calls: 4, priced: 2, money: [{ currency: 'USD', cost: 5.325 }] });
  assert.equal(add(series.points.flatMap((p) => p.cost.money), (m) => m.cost), 5.325);
  const early = new Log('e', { at: NOW - 3_600_000 });
  early.use('openrouter', HALF).begin().reply({ usage }).end();
  const f = new Fold({ compare: comparer([]), now: NOW });
  f.take(early.head); for (const event of early.events) f.take(event);
  assert.deepEqual(summarizeInsight([{ id: 'e', sum: brief(f) }], { now: NOW }).total.cost, { calls: 1, priced: 0, money: [] });
});

test('a cost is only put on a call that is counted: not on a session that is gone, a title, or more records than calls; nor at a point of the chart', () => {
  const at = NOW - 3_600_000;
  const log = new Log('here', { at });
  log.use('modelgo', 'gpt-5').begin().reply().reply().end();
  const row = (more) => ({ t: at + 700, s: 'here', m: 'gpt-5', i: 100, o: 20, cr: 0, cw: 0, c: 1, cur: 'USD', ...more });
  const look = (usage, options) => {
    const s = summarizeInsight([session(log)], { now: NOW, range: 'today', usage, ...options });
    for (const cost of [s.total.cost, s.sessions[0].cost, ...s.series.points.map((p) => p.cost)]) assert.ok(cost.priced <= cost.calls, JSON.stringify(cost));
    assert.equal(add(s.series.points.flatMap((p) => p.cost.money), (m) => m.cost), add(s.total.cost.money, (m) => m.cost));
    assert.deepEqual([s.modelgo.calls - s.modelgo.unpriced, s.modelgo.money], [s.total.cost.priced, s.total.cost.money]);
    return [s.total.cost.calls, s.total.cost.priced, s.total.cost.money[0]?.cost ?? 0, s.unmatched ?? 0];
  };
  assert.deepEqual(look([row()]), [2, 1, 1, 0]);
  assert.deepEqual(look([row(), ...Array(4).fill(row({ s: 'gone' })), row({ s: undefined })]), [2, 1, 1, 0], 'a session whose log is gone, or none');
  assert.deepEqual(look([row({ p: 'session-title' }), row({ p: 'compaction' })]), [2, 0, 0, 2], 'neither is an answer in the log');
  assert.deepEqual(look(Array.from({ length: 9 }, () => row())), [2, 2, 2, 7], 'more records than calls');
  assert.deepEqual(look([row({ t: at - 7_200_000 })]), [2, 0, 0, 1], 'no call at that time');
  assert.deepEqual(look([row({ t: at + 3_600_000 })]), [2, 0, 0, 1], 'nor an hour later');
  for (const other of [{ m: 'gpt-5-mini' }, { i: 101 }, { o: 19 }, { cr: 1 }, { cw: 1 }]) assert.deepEqual(look([row(other)]), [2, 0, 0, 1], JSON.stringify(other));
});

test('projects, skills, tools and programs are counted over everything, whatever the range', () => {
  const old = new Log('old', { at: NOW - 200 * 86_400_000, cwd: '/a' });
  old.begin().reply({ tools: [['bash', { command: 'git log' }], ['skill', { name: 'tdd' }]] }).end();
  const { total, ever, tools } = summarizeInsight([session(old)], { now: NOW, range: 'today' });
  assert.deepEqual([total.tokens, tools.rows.length], [0, 0]);
  assert.deepEqual(['projects', 'skills', 'tools', 'programs'].map((kind) => ever[kind].rows.map((row) => row.name)), [['/a'], ['tdd'], ['bash', 'skill'], ['git']]);
  assert.deepEqual([ever.projects.tokens, ever.tools.calls], [120, 2]);
});

test('a team: found from any of its agents; how each grew adds up; at work only while something happens', () => {
  const root = new Log('root', { at: NOW - 60_000 });
  root.begin('do it').reply({ usage: { inputTokens: 100, outputTokens: 1 } }).reply({ usage: { inputTokens: 50, cacheReadTokens: 250, outputTokens: 1 } });
  root.add('subagent/catalog', { childId: 'kid', mode: 'continuable', name: 'helper', label: 'Help' });
  const kid = new Log('kid', { at: NOW - 50_000, origin: 'subagent', parentSession: 'root' });
  kid.begin('Look at a.js').reply({ text: 'Looked.' }).end();
  const list = [session(root, true), session(kid, true)];
  assert.deepEqual(['root', 'kid', 'none'].map((id) => topOf(id, list)), ['root', 'root', 'none']);
  const [top, one] = list.map((read) => teamMember(read, NOW));
  assert.deepEqual(top.grown.map((row) => row[1]), [100, 200]);
  assert.deepEqual([top.busy, one.busy, teamMember(list[0], NOW + 11 * 60_000).busy], [true, false, false]);
  assert.deepEqual(top.talk.started.map((row) => [row.to, row.name, row.label]), [['kid', 'helper', 'Help']]);
  assert.deepEqual([one.talk.prompt.text, one.talk.reply.text], ['Look at a.js', 'Looked.']);
});
