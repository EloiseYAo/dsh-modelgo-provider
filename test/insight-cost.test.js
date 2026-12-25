/** Which usage record is which call's (lib/insight-cost.js), and what the page adds up from it: an amount is never another call's, nor lost without a word. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pairCosts } from '../lib/insight-cost.js';
import { Fold, brief } from '../lib/insight-fold.js';
import { sessionInsight, summarizeInsight } from '../lib/insight-summary.js';
import { estimateCall } from '../lib/pricing.js';
import { usageRow } from '../lib/usage.js';
import { Log, random, randomLog } from './support/session-log.js';

const HOUR = 3_600_000;
const DAY = new Date(2026, 11, 25).getTime();
const NOW = DAY + 15 * HOUR;
const at = (hour, minute = 0, second = 0) => DAY + hour * HOUR + minute * 60_000 + second * 1000;
const read = (log) => { const fold = new Fold({ now: NOW }); fold.take(log.head); for (const event of log.events) fold.take(event); return { id: log.id, sum: JSON.parse(JSON.stringify(brief(fold))) }; };
const cents = (n) => Math.round(n * 1e6);
const money = (cost, currency = 'USD') => cost.money.find((m) => m.currency === currency)?.cost ?? 0;
/** What the page says of the cost: `[calls, priced, amount, records left over]`. */
const said = (sessions, usage, options = { range: 'all' }) => {
  const s = summarizeInsight(sessions, { now: NOW, usage, ...options });
  for (const cost of [s.total.cost, ...s.sessions.map((row) => row.cost), ...s.series.points.map((point) => point.cost)]) assert.ok(cost.priced <= cost.calls, JSON.stringify(cost));
  for (const parts of [s.sessions, s.series.points]) assert.equal(cents(parts.reduce((n, part) => n + money(part.cost), 0)), cents(money(s.total.cost)));
  return [s.total.cost.calls, s.total.cost.priced, money(s.total.cost), s.unmatched ?? 0];
};
const opened = (one, sessions, usage) => { const s = sessionInsight(one.id, sessions, { sum: one.sum, lists: {} }, { usage, now: NOW }); return [s.total.cost.calls, s.total.cost.priced, money(s.total.cost), s.unmatched ?? 0]; };
const row = (t, c, more) => ({ t, s: 's', m: 'gpt-5', i: 100, o: 20, cr: 0, cw: 0, ...(c === undefined ? {} : { c, cur: 'USD' }), ...more });
const failed = (t, more) => ({ ...row(t, 0, more), i: 0, o: 0, d: 5, x: 'error', xc: 'RATE_LIMIT' });
/** A session of ModelGo calls at these times, each `[t, usage, ms]`. */
const session = (calls, id = 's') => { const log = new Log(id, { at: calls[0]?.[0] ?? at(9) }); log.use('modelgo', 'gpt-5').begin(); for (const [t, usage, ms = 500] of calls) { log.time = t; log.reply({ ...(usage ? { usage } : {}), wait: 0, write: ms }); } log.end(); return read(log); };

test('review, round 2: attempts that failed take no call\'s place: 10 calls at $1 are $10, however many failed before', () => {
  const price = { input: 1, output: 1, cacheRead: 0.1, cacheWrite: 1, currency: 'USD' };
  const usage = { inputTokens: 1e6, outputTokens: 0 };
  // As the provider writes them down.
  const noted = (t, used, timing) => usageRow({ time: t, sessionId: 's', model: 'gpt-5', usage: used, timing, estimate: estimateCall(price, used, t) });
  for (const fails of [0, 3, 10]) {
    const rows = Array.from({ length: fails }, (_, k) => noted(at(9, 0, k), {}, { totalMs: 5, outcome: 'error', code: 'RATE_LIMIT' }));
    if (fails) assert.deepEqual([rows[0].x, rows[0].c, rows[0].i], ['error', 0, 0]);
    const times = Array.from({ length: 10 }, (_, k) => at(9, 1 + k));
    rows.push(...times.map((t) => noted(t, usage, { totalMs: 500 })));
    const one = session(times.map((t) => [t, usage]));
    assert.deepEqual(said([one], rows, { range: 'today' }), [10, 10, 10, 0], `${fails} failed`);
    assert.deepEqual(opened(one, [one], rows), [10, 10, 10, 0], `${fails} failed, the session itself`);
  }
});

test('review, round 2: work across midnight: each day has its own calls\' cost, wherever the range starts', () => {
  const cases = (day) => [...Array.from({ length: 5 }, (_, k) => [at(day * 24 - 1, 10 + k * 8), 10]), ...Array.from({ length: 5 }, (_, k) => [at(day * 24, 5 + k * 8), 1])];
  const calls = [...cases(0), ...Array.from({ length: 3 }, (_, k) => [at(1, 5 + k * 8), 1]), [at(9, 1), 2]];
  const make = (list) => [[session(list.map(([t]) => [t]))], list.map(([t, c]) => row(t, c))];
  const [sessions, usage] = make(calls);
  assert.deepEqual(said(sessions, usage, { range: 'today' }), [9, 9, 10, 0]);
  const { series } = summarizeInsight(sessions, { now: NOW, usage, range: 'today' });
  assert.deepEqual(series.points.filter((p) => p.cost.priced).map((p) => [new Date(p.start).getHours(), money(p.cost)]), [[0, 5], [1, 3], [9, 2]]);
  assert.deepEqual(said(sessions, usage), [14, 14, 60, 0]);
  assert.deepEqual(said(sessions, usage, { range: 'custom', from: '2026-12-24', to: '2026-12-24' }), [5, 5, 50, 0]);
  assert.deepEqual(said(sessions, usage, { range: 'custom', from: '2026-12-25', to: '2026-12-25' }), [9, 9, 10, 0]);
  // The first day of the last 7 and of the last 30 days, with calls in the hour before it.
  assert.deepEqual(said(...make(cases(-6)), { range: '7d' }), [5, 5, 5, 0]);
  assert.deepEqual(said(...make(cases(-29)), { range: '30d' }), [5, 5, 5, 0]);
});

test('review, round 1: a session that is not listed gives nothing to one that is', () => {
  const one = session([[at(9)]]);
  assert.deepEqual(said([one], [row(at(9), 0.01), ...Array(4).fill(row(at(9), 5, { s: 'gone' }))]), [1, 1, 0.01, 0]);
  assert.deepEqual(said([one], [row(at(9)), ...Array(4).fill(row(at(9), 5, { s: 'gone' }))]), [1, 0, 0, 0], 'its own has no estimate');
});

test('several sessions in the same hour, one session over hours, a call longer than an hour', () => {
  const [a, b] = [session([[at(9, 1)], [at(9, 2)]], 'a'), session([[at(9, 1)], [at(10, 2)]], 'b')];
  const usage = [row(at(9, 1), 1, { s: 'a' }), row(at(9, 1), 100, { s: 'b' }), row(at(9, 2), 2, { s: 'a' }), row(at(10, 2), 200, { s: 'b' })];
  assert.deepEqual(said([a, b], usage), [4, 4, 303, 0]);
  assert.deepEqual([opened(a, [a, b], usage), opened(b, [a, b], usage)], [[2, 2, 3, 0], [2, 2, 300, 0]]);
  // One of the four is not written down: only its own call is without a price.
  assert.deepEqual(opened(a, [a, b], usage.slice(1)), [2, 1, 2, 0]);
  const long = session([[at(5, 55), undefined, 70 * 60_000]]);
  const { series } = summarizeInsight([long], { now: NOW, usage: [row(at(5, 55), 4)], range: 'today' });
  assert.deepEqual(series.points.filter((p) => p.cost.calls).map((p) => [new Date(p.start).getHours(), p.cost.calls, money(p.cost)]), [[5, 1, 4]]);
});

test('tried again until it worked; only failures; an attempt cut off that had cost something', () => {
  // DSH tries again within the step: the log has the one call, from the first attempt on.
  const again = session([[at(9), undefined, 40_000]]);
  assert.deepEqual(said([again], [failed(at(9)), failed(at(9, 0, 5)), row(at(9, 0, 30), 3)]), [1, 1, 3, 0]);
  assert.deepEqual(said([session([])], [failed(at(9)), failed(at(9, 1))]), [0, 0, 0, 0]);
  const cut = { ...row(at(9), 0.4), o: 7, x: 'aborted' };
  assert.deepEqual(said([again], [cut, row(at(9, 0, 30), 3)]), [1, 1, 3, 1], 'said, not added');
  assert.deepEqual(said([session([])], [cut]), [0, 0, 0, 1]);
});

test('more records than calls, and fewer: what is over is said, what is missing has no price', () => {
  const one = session([[at(9)], [at(9, 1)], [at(9, 2)]]);
  const three = [row(at(9), 1), row(at(9, 1), 2), row(at(9, 2), 4)];
  assert.deepEqual(said([one], three), [3, 3, 7, 0]);
  assert.deepEqual(said([one], [...three, row(at(9, 2), 50), row(at(9, 30), 60), row(at(9), 70, { p: 'session-title' })]), [3, 3, 7, 3]);
  for (const [k, rest] of [[0, 6], [1, 5], [2, 3]]) assert.deepEqual(said([one], three.filter((_, i) => i !== k)), [3, 2, rest, 0]);
  assert.deepEqual(said([one], []), [3, 0, 0, 0]);
  // What is over is of the day it was written down on.
  assert.deepEqual(said([one], [...three, row(at(-3), 9)], { range: 'today' }), [3, 3, 7, 0]);
  assert.deepEqual(said([one], [...three, row(at(-3), 9)]), [3, 3, 7, 1]);
});

test('clocks a second or two apart on both sides of an hour, and of midnight: at the call\'s own time', () => {
  for (const hour of [0, 9]) {
    for (const off of [-2000, -1000, 1000, 2000]) {
      const one = session([[at(hour, -1)], [at(hour, 0, -1)], [at(hour, 0, 1)], [at(hour, 1)]]);
      const usage = [row(at(hour, -1) + off, 10), row(at(hour, 0, -1) + off, 20), row(at(hour, 0, 1) + off, 1), row(at(hour, 1) + off, 2)];
      const { series, total, unmatched } = summarizeInsight([one], { now: NOW, usage, range: 'all' });
      assert.deepEqual([total.cost.priced, money(total.cost), unmatched], [4, 33, undefined], `${hour} ${off}`);
      if (hour) continue;
      assert.deepEqual(series.points.filter((p) => p.cost.calls).map((p) => p.cost.priced), [2, 2]);
      const today = said([one], usage, { range: 'today' });
      assert.deepEqual([today[0], today[1], today[3]], [2, 2, 0], `${off}`);
    }
  }
});

test('currencies stay apart; the summary of a compaction has its own record', () => {
  const one = session([[at(9)], [at(9, 1)]]);
  const { total } = summarizeInsight([one], { now: NOW, usage: [row(at(9), 1), row(at(9, 1), 7, { cur: 'CNY' })], range: 'all' });
  assert.deepEqual(total.cost, { calls: 2, priced: 2, money: [{ currency: 'CNY', cost: 7 }, { currency: 'USD', cost: 1 }] });
  const log = new Log('s', { at: at(9) });
  log.use('modelgo', 'gpt-5').begin().reply();
  log.add('compaction/start', { compactionId: 'k', turn: null });
  log.add('compaction/summary', { compactionId: 'k', summary: [], shadowedTokenCount: 9, provider: 'modelgo', model: 'gpt-5', usage: { inputTokens: 100, outputTokens: 20 } }, { after: 20_000 });
  const both = [row(at(9), 1), row(at(9, 0, 1), 5, { p: 'compaction' })];
  assert.deepEqual(said([read(log)], both), [2, 2, 6, 0]);
  assert.deepEqual(said([read(log)], both.slice(1)), [2, 1, 5, 0]);
});

const RANGES = [{ range: 'today' }, { range: '7d' }, { range: '30d' }];
const DAYS = Array.from({ length: 9 }, (_, k) => { const day = `2026-12-${17 + k}`; return { range: 'custom', from: day, to: day }; });

test('any records at all: no range has more than everything, the days add up to it, and every amount is one record\'s, used once or said to be left over', () => {
  for (let seed = 1; seed <= 150; seed += 1) {
    const rnd = random(seed * 53);
    const list = Array.from({ length: 1 + rnd.int(4) }, (_, k) => { const log = randomLog(rnd, `s${k}`).log; return { log, one: read(log) }; });
    const sessions = list.map(({ one }) => one);
    const calls = sessions.flatMap(({ id, sum }) => sum.calls.map((call) => ({ id, call })));
    const usage = [];
    // Some as they were, some with another clock, tokens, session or none; some twice, some not at all.
    for (const { id, call: [m, from, to, i, o, cr, cw] } of calls) for (let n = rnd.int(3); n > 0; n -= 1) {
      usage.push({ t: from + rnd.pick([0, 0, 0, Math.floor((to - from) / 2), 1500, -1500, HOUR, -HOUR, rnd.int(48) * HOUR]), s: rnd.pick([id, id, id, id, 's0', 'gone', undefined]), m: rnd.pick([m, m, m, 'other']), i: rnd.pick([i, i, i, 5]), o, cr, cw,
        ...(rnd.next() < 0.1 ? { p: 'session-title' } : {}), ...(rnd.next() < 0.1 ? { x: 'error' } : {}), ...(rnd.next() < 0.9 ? { c: rnd.int(1e6) / 1e6, cur: rnd.pick(['USD', 'CNY']) } : {}) });
    }
    const listed = new Set(sessions.map(({ id }) => id));
    const paired = pairCosts(sessions, usage);
    const used = paired.calls.flatMap((call) => (call.row ? [call.row] : []));
    assert.equal(paired.calls.length, calls.length);
    assert.equal(new Set(used).size, used.length, 'each once');
    for (const call of paired.calls) if (call.row) assert.ok(call.row.s === call.id && call.row.t >= call.from - 5000 && call.row.t <= call.to + 5000);
    const mine = usage.filter((r) => listed.has(r.s) && r.c > 0);
    assert.deepEqual(new Set([...used.filter((r) => r.c > 0), ...paired.left]), new Set(mine), 'paired or left over, none lost');
    const all = summarizeInsight(sessions, { now: NOW, usage, range: 'all' });
    const each = DAYS.map((options) => summarizeInsight(sessions, { now: NOW, usage, ...options }));
    for (const currency of ['USD', 'CNY']) {
      const sum = (rows) => cents(rows.reduce((n, r) => n + (r.cur === currency ? r.c ?? 0 : 0), 0));
      const own = (s) => cents(money(s.modelgo, currency));
      assert.equal(own(all), sum(used), `seed ${seed}`);
      assert.ok(own(all) <= sum(mine));
      for (const options of RANGES) assert.ok(own(summarizeInsight(sessions, { now: NOW, usage, ...options })) <= own(all), `seed ${seed} ${options.range}`);
      assert.equal(each.reduce((n, s) => n + own(s), 0), own(all), `seed ${seed}: the days`);
    }
    for (const s of [all, ...each]) assert.ok(s.total.cost.priced <= s.total.cost.calls && s.modelgo.unpriced >= 0);
  }
});

test('records as they are really written, with failures among them: every range has exactly what its calls cost', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const rnd = random(seed * 97);
    const sessions = Array.from({ length: 1 + rnd.int(4) }, (_, k) => read(randomLog(rnd, `s${k}`).log));
    const usage = [];
    const cost = new Map();
    for (const { id, sum } of sessions) for (const [m, from, to, i, o, cr, cw] of sum.calls) {
      for (let n = rnd.int(4); n > 0; n -= 1) usage.push(failed(from + rnd.int(to - from + 1), { s: id, m }));
      const c = (1 + rnd.int(1e6)) / 1e6;
      const day = new Date(from).getDate();
      cost.set(day, (cost.get(day) ?? 0) + c);
      usage.push(row(from + rnd.pick([0, 0, 1000, -1000]), c, { s: id, m, i, o, cr, cw }));
    }
    usage.sort(() => rnd.next() - 0.5);
    for (const options of DAYS) {
      const s = summarizeInsight(sessions, { now: NOW, usage, ...options });
      assert.equal(cents(money(s.modelgo)), cents(cost.get(Number(options.from.slice(-2))) ?? 0), `seed ${seed} ${options.from}`);
      assert.deepEqual([s.modelgo.unpriced, s.unmatched], [0, undefined]);
    }
  }
});

test('many calls alike are paired in little time', () => {
  const calls = Array.from({ length: 20_000 }, (_, k) => ['gpt-5', at(1) + k * 1000, at(1) + k * 1000 + 900, 100, 20, 0, 0]);
  const before = performance.now();
  const { calls: found, left } = pairCosts([{ id: 's', sum: { calls } }], [...Array(20_000).keys()].map((k) => row(at(1) + k * 1000, 1)));
  assert.ok(performance.now() - before < 3000);
  assert.deepEqual([found.filter((call) => call.row).length, left.length], [20_000, 0]);
});
