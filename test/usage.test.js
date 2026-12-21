import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageLog, dayOf, summarize, usageRow } from '../lib/usage.js';

const DAY = 24 * 60 * 60 * 1000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-usage-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fileFor = () => path.join(dir, `usage-${n += 1}.jsonl`);
const row = (t, m = 'gpt-5', more = {}) => ({ t, m, i: 100, o: 10, cr: 300, cw: 0, c: 0.001, ...more });

test('a stored row holds counts and the estimate only', () => {
  const r = usageRow({ time: 1000.4, sessionId: 's', model: 'm', purpose: 'title', usage: { inputTokens: 5, outputTokens: 2.6, cacheReadTokens: -1, totalTokens: 9 }, estimate: { cost: 0.5, tier: { label: '128K+' }, peak: { label: '09:00–12:00' } } });
  assert.deepEqual(r, { t: 1000, m: 'm', i: 5, o: 3, cr: 0, cw: 0, s: 's', p: 'title', c: 0.5, tier: '128K+', peak: '09:00–12:00', pv: 2 });
  const en = usageRow({ time: 1, model: 'm', usage: {}, estimate: { cost: 1, tier: { label: '12.8 万以上', labelEn: 'over 128K' }, peak: { label: '09:00–12:00', labelEn: '09:00–12:00' } } });
  assert.deepEqual([en.tier, en.tierEn, en.peak, en.peakEn], ['12.8 万以上', 'over 128K', '09:00–12:00', undefined], 'the English name is kept only when it differs');
  assert.deepEqual(usageRow({ time: 1, model: 'm', usage: {} }), { t: 1, m: 'm', i: 0, o: 0, cr: 0, cw: 0 });
});

test('a peak-hour row from 0.6.0 is priced again; one priced as the bill prices peaks keeps its estimate', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const t = new Date(2026, 11, 21, 10).getTime();
  const price = () => ({ cost: 0.2, base: 0.1, saved: 0 });
  const old = summarize([row(t, 'deepseek-flash', { c: 0.4, peak: '09:00–12:00' })], { now, range: 'today', price });
  assert.equal(old.total.cost, 0.2, 'the 0.6.0 estimate used the catalog row\'s display figures');
  assert.ok(Math.abs(old.rules.peak.extra - 0.1) < 1e-12);
  const current = summarize([row(t, 'deepseek-flash', { c: 0.25, peak: '09:00–12:00', pv: 2 })], { now, range: 'today', price });
  assert.equal(current.total.cost, 0.25);
  assert.equal(summarize([row(t, 'gpt-5', { c: 0.7 })], { now, range: 'today', price }).total.cost, 0.7, 'off-peak rows keep theirs');
});

test('rows survive a restart; old ones, the overflow and a torn line are dropped', async () => {
  const file = fileFor();
  const now = Date.parse('2026-12-21T12:00:00Z');
  const first = new UsageLog({ file, now: () => now, maxRows: 3 });
  first.record(row(now - 100 * DAY));
  for (let i = 4; i >= 1; i -= 1) first.record(row(now - i * 1000));
  await first.rows();
  await first.settled();
  fs.appendFileSync(file, '{"t":1,"m":');
  const second = new UsageLog({ file, now: () => now, maxRows: 3 });
  const kept = await second.rows();
  assert.deepEqual(kept.map((r) => now - r.t), [3000, 2000, 1000]);
  await second.settled();
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3, 'the file is rewritten without them');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a record made while the file is still being read is written once', async () => {
  const file = fileFor();
  fs.writeFileSync(file, `${JSON.stringify(row(Date.now() - 200 * DAY))}\n${JSON.stringify(row(Date.now() - 1000))}\n`);
  const log = new UsageLog({ file });
  log.record(row(Date.now()));
  await log.rows();
  await log.settled();
  await new Promise((done) => setTimeout(done, 20));
  await log.settled();
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 2);
});

test('clearing forgets everything, on disk too', async () => {
  const file = fileFor();
  const log = new UsageLog({ file });
  log.record(row(Date.now()));
  await log.rows();
  await log.settled();
  await log.clear();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(await log.rows(), []);
  assert.deepEqual(await new UsageLog({ file }).rows(), []);
});

test('the summary: one range at a time, by model and session, a chart, activity, rules and savings', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const at = (daysBack, hour = 10) => new Date(2026, 11, 21 - daysBack, hour).getTime();
  const rows = [
    row(at(40), 'old-model', { s: 'a', c: 1 }),
    row(at(5), 'gpt-5', { s: 'a', c: 0.2 }),
    row(at(0, 9), 'claude-sonnet-5', { s: 'b', c: 0.5, tier: '200K+' }),
    row(at(0, 11), 'gpt-5', { s: 'b', c: undefined }),
    row(at(0, 12), 'deepseek-flash', { c: undefined, peak: '09:00–12:00' }),
  ];
  const price = (r) => (r.m === 'gpt-5' ? { cost: 0.3, base: 0.3, saved: 0.01 } : r.m === 'claude-sonnet-5' ? { cost: 0.5, base: 0.2, saved: 0.02 } : undefined);
  const s = summarize(rows, { now, range: 'today', price });
  assert.equal(s.total.calls, 3);
  assert.equal(s.total.sessions, 1, 'calls outside a session are not a session');
  assert.equal(s.total.cost, 0.8);
  assert.equal(s.total.unpriced, 1);
  assert.equal(s.total.hitRate, 0.75);
  assert.ok(Math.abs(s.total.saved - 0.03) < 1e-12);
  assert.deepEqual(s.rules, { tier: { calls: 1, extra: 0.3 }, peak: { calls: 1, extra: 0 } });
  assert.deepEqual(s.byModel.map((m) => m.model), ['claude-sonnet-5', 'gpt-5', 'deepseek-flash']);
  assert.equal(s.shareBy, 'cost');
  assert.deepEqual(s.bySession.map((x) => x.sessionId), [undefined, 'b'], 'latest first; calls outside a session together');
  assert.deepEqual(s.recent.map((r) => r.model), ['deepseek-flash', 'gpt-5', 'claude-sonnet-5']);
  assert.equal(s.recent[1].cost, 0.3, 'priced now when it had no price then');
  assert.equal(s.series.unit, 'hour');
  assert.equal(s.series.points.length, 24);
  assert.deepEqual(s.series.points.filter((p) => p.calls).map((p) => new Date(p.start).getHours()), [9, 11, 12]);
  assert.equal(s.activity.length, 13 * 7);
  assert.equal(new Date(s.activity[0].day).getDay() === 1 || s.activity[0].day.length === 10, true);
  assert.equal(s.activity.find((d) => d.day === dayOf(now)).calls, 3);
  assert.equal(s.activity.find((d) => d.day === dayOf(at(5))).calls, 1, 'activity covers weeks, not the range');
  assert.ok(s.activity.at(-1).future || s.activity.at(-1).day === dayOf(now));

  const week = summarize(rows, { now, range: '7d', price });
  assert.equal(week.total.calls, 4);
  assert.equal(week.series.points.length, 7);
  assert.equal(summarize(rows, { now, range: '30d' }).series.points.length, 30);
  const all = summarize(rows, { now, range: 'all' });
  assert.equal(all.total.calls, 5);
  assert.equal(all.series.points.length, 41, 'all: from the first kept day');
  assert.equal(all.since, rows[0].t);
  assert.equal(summarize(rows, { now, range: 'nonsense' }).range, '7d');
  assert.equal(summarize([], { now }).series.points.every((d) => d.calls === 0), true);
});
