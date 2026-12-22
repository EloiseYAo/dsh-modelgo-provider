import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageLog, customRange, dayOf, rangeBounds, summarize, timingOf, usageRow } from '../lib/usage.js';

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
  // A line whose writer died, after which another call was written on a line of its own.
  fs.appendFileSync(file, '{"t":1,"m":\n');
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

test('records another DSH process adds to the same file are seen without a restart', async () => {
  const file = fileFor();
  const now = Date.now();
  const page = new UsageLog({ file });
  const other = new UsageLog({ file });
  page.record(row(now - 3000, 'gpt-5', { s: 'mine' }));
  await page.rows();
  await page.settled();
  // The other process starts after this one read the file, and adds its own calls.
  other.record(row(now - 2000, 'deepseek-v4.1-flash', { s: 'theirs' }));
  await other.rows();
  await other.settled();
  assert.deepEqual((await page.rows()).map((r) => r.s), ['mine', 'theirs'], 'the page process sees the other\'s call');
  // Both keep writing; neither loses or doubles a row.
  page.record(row(now - 1000, 'gpt-5', { s: 'mine' }));
  other.record(row(now - 500, 'deepseek-v4.1-flash', { s: 'theirs' }));
  await page.rows();
  await page.settled();
  await other.rows();
  await other.settled();
  assert.deepEqual((await page.rows()).map((r) => r.t), [now - 3000, now - 2000, now - 1000, now - 500]);
  assert.deepEqual((await other.rows()).map((r) => r.t), [now - 3000, now - 2000, now - 1000, now - 500]);
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 4);
  // Cleared by the other process: gone here too.
  await other.clear();
  assert.deepEqual(await page.rows(), []);
});

test('a record not yet on disk survives a reread of a file another process changed', async () => {
  const file = fileFor();
  const now = Date.now();
  const page = new UsageLog({ file });
  await page.rows();
  fs.appendFileSync(file, `${JSON.stringify(row(now - 2000, 'gpt-5', { s: 'theirs' }))}\n`);
  page.record(row(now - 1000, 'gpt-5', { s: 'mine' }));
  const seen = await page.rows();
  assert.deepEqual(seen.map((r) => r.s).sort(), ['mine', 'theirs']);
  await page.settled();
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 2, 'written once');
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
  assert.deepEqual(s.rules, { tier: { calls: 1, extra: 0.3, unpriced: 0 }, peak: { calls: 1, extra: 0, unpriced: 1 } }, 'the peak call has no price: its extra is not known');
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

test('a stored row keeps timing and the kind of failure, never a message', () => {
  const ok = usageRow({ time: 1, model: 'm', usage: {}, timing: { firstMs: 812.4, totalMs: 4100.6 } });
  assert.deepEqual([ok.ft, ok.d, ok.x, ok.xc], [812, 4101, undefined, undefined]);
  const failed = usageRow({ time: 1, model: 'm', usage: {}, timing: { totalMs: 300, outcome: 'error', code: 'RATE_LIMIT', message: 'secret' } });
  assert.deepEqual([failed.ft, failed.d, failed.x, failed.xc, failed.message], [undefined, 300, 'error', 'RATE_LIMIT', undefined]);
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, timing: { totalMs: 3, outcome: 'error', code: 'upstream said no' } }).xc, undefined, 'a code that is not a category is dropped');
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, timing: { totalMs: 3, outcome: 'weird' } }).x, undefined);
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, timing: { firstMs: 9, totalMs: 5 } }).ft, undefined, 'a first output after the end is not believed');
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, timing: { firstMs: 1 } }).d, undefined, 'no duration, no timing');
});

test('timing: latency quantiles, duration, speed and failures; rows without timing are skipped', () => {
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ({ t: i, m: 'a', i: 0, o: 100, cr: 0, cw: 0, ft: (i + 1) * 100, d: (i + 1) * 100 + 1000 })),
    { t: 30, m: 'a', i: 0, o: 0, cr: 0, cw: 0, d: 50, x: 'error', xc: 'AUTH' },
    { t: 31, m: 'a', i: 0, o: 5, cr: 0, cw: 0, ft: 10, d: 60, x: 'aborted' },
    { t: 32, m: 'a', i: 0, o: 500, cr: 0, cw: 0, ft: 10, d: 20 },
    { t: 33, m: 'a', i: 1, o: 1, cr: 0, cw: 0 },
  ];
  const s = timingOf(rows);
  assert.equal(s.calls, 23, 'the old row has no timing');
  assert.equal(s.ok, 21);
  assert.deepEqual([s.failed, s.aborted], [1, 1]);
  assert.equal(s.failRate, 1 / 23, 'stopping a call is not a failure');
  assert.equal(s.firstP50, 1000);
  assert.equal(s.firstP95, 1900);
  assert.equal(s.firstAvg, (21000 + 10) / 21);
  assert.equal(s.speed, 100, '2000 tokens over 20 streaming seconds; a reply in one piece has no rate');
  assert.deepEqual(timingOf([{ t: 1, m: 'a', i: 0, o: 0, cr: 0, cw: 0 }]), { calls: 0, ok: 0, failed: 0, aborted: 0, failRate: undefined, firstAvg: undefined, firstP50: undefined, firstP95: undefined, totalAvg: undefined, speed: undefined });
});

test('the summary has timing overall and per model, fastest first, and in the latest calls', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const t = new Date(2026, 11, 21, 10).getTime();
  const rows = [
    row(t - 1, 'old-model'),
    row(t, 'slow', { ft: 3000, d: 9000 }),
    row(t + 1, 'fast', { ft: 400, d: 1400 }),
    row(t + 2, 'fast', { ft: 600, d: 2600, x: 'error', xc: 'TRANSPORT' }),
  ];
  const s = summarize(rows, { now, range: 'today' });
  assert.equal(s.timing.calls, 3);
  assert.equal(s.timing.untimed, 1);
  assert.deepEqual(s.timingByModel.map((m) => [m.model, m.firstP50, m.failRate]), [['fast', 400, 0.5], ['slow', 3000, 0]]);
  assert.deepEqual([s.recent[0].firstMs, s.recent[0].durationMs, s.recent[0].outcome, s.recent[0].code], [600, 2600, 'error', 'TRANSPORT']);
  assert.equal(s.recent.at(-1).durationMs, undefined);
});

test('a custom range: both days included, inside retention, oldest first', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  assert.deepEqual(rangeBounds(now), { min: '2026-09-23', max: '2026-12-21' });
  assert.deepEqual([customRange('2026-12-01', '2026-12-03', now).from, customRange('2026-12-01', '2026-12-03', now).to], ['2026-12-01', '2026-12-03']);
  assert.deepEqual([customRange('2026-12-03', '2026-12-01', now).from, customRange('2026-12-03', '2026-12-01', now).to], ['2026-12-01', '2026-12-03'], 'swapped');
  assert.equal(customRange('2026-01-01', '2026-12-01', now).from, '2026-09-23', 'not before the first kept day');
  assert.equal(customRange('2026-12-01', '2027-03-01', now).to, '2026-12-21', 'not after today');
  assert.deepEqual([customRange(undefined, undefined, now).from, customRange(undefined, undefined, now).to], ['2026-12-15', '2026-12-21'], 'last 7 days by default');
  assert.equal(customRange('2026-02-30', '2026-12-05', now).from, '2026-12-05', 'not a real day');

  const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).getTime();
  const rows = [row(at(2026, 11, 30)), row(at(2026, 12, 1, 0)), row(at(2026, 12, 3, 23)), row(at(2026, 12, 4, 0)), row(at(2026, 12, 20))];
  const s = summarize(rows, { now, range: 'custom', from: '2026-12-01', to: '2026-12-03' });
  assert.deepEqual([s.range, s.from, s.to], ['custom', '2026-12-01', '2026-12-03']);
  assert.equal(s.total.calls, 2, 'from the start of the first day to the end of the last');
  assert.deepEqual(s.series.points.map((p) => p.day), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(s.recent.map((r) => r.time), [at(2026, 12, 3, 23), at(2026, 12, 1, 0)]);
  assert.equal(s.byModel[0].calls, 2);
  const one = summarize(rows, { now, range: 'custom', from: '2026-12-20', to: '2026-12-20' });
  assert.equal(one.series.unit, 'hour');
  assert.equal(one.series.points.length, 24);
  assert.equal(one.series.points.find((p) => p.calls).calls, 1);
  assert.equal(one.activity.length, 13 * 7, 'activity still shows its weeks');
});

test('calls two processes append out of time order are read oldest first', async () => {
  const file = fileFor();
  const now = Date.now();
  const page = new UsageLog({ file });
  page.record(row(now - 3000, 'gpt-5', { s: 'mine' }));
  await page.rows();
  await page.settled();
  // The other process finishes a call that started earlier, after one that started later.
  fs.appendFileSync(file, `${JSON.stringify(row(now - 1000, 'gpt-5', { s: 'theirs' }))}\n${JSON.stringify(row(now - 2000, 'gpt-5', { s: 'theirs' }))}\n`);
  assert.deepEqual((await page.rows()).map((r) => r.t), [now - 3000, now - 2000, now - 1000]);
  // And a fresh start reads them the same way.
  assert.deepEqual((await new UsageLog({ file }).rows()).map((r) => r.t), [now - 3000, now - 2000, now - 1000]);
});

// ------------------------------------------- several DSH processes on one file (review of PR #16)
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
const times = (file) => lines(file).flatMap((l) => { try { return [JSON.parse(l).t]; } catch { return []; } });

test('a trim never drops a call another process wrote since this one last read the file', async () => {
  const file = fileFor();
  const now = Date.now();
  const a = new UsageLog({ file, maxRows: 10 });
  for (let i = 100; i > 90; i -= 1) a.record(row(now - i * 1000));
  await a.rows();
  await a.settled();
  // B appends; A does not look again before it grows past its cap and trims.
  const b = new UsageLog({ file, maxRows: 10 });
  b.record(row(now - 50_000, 'theirs'));
  await b.settled();
  a.record(row(now - 10_000));
  a.record(row(now - 9_000));
  await a.settled();
  await a.settled();
  assert.ok(times(file).includes(now - 50_000), 'the other process\'s call is still on disk');
  assert.equal(lines(file).length, 10, 'and the file is held to the cap');
  assert.deepEqual((await new UsageLog({ file, maxRows: 10 }).rows()).map((r) => r.t), times(file).sort((x, y) => x - y));
});

test('while another process holds the file, a trim waits for another time and a record is written later, not lost', async () => {
  const file = fileFor();
  const now = Date.parse('2026-12-21T12:00:00Z');
  fs.writeFileSync(file, [now - 200 * DAY, now - 2000].map((t) => `${JSON.stringify(row(t))}\n`).join(''));
  // Held by a process that is alive (this one stands in for it).
  fs.writeFileSync(`${file}.lock`, String(process.pid));
  const log = new UsageLog({ file, now: () => now, lockWaitMs: 30, retryMs: 20 });
  assert.deepEqual((await log.rows()).map((r) => r.t), [now - 2000], 'the old row is left out of what is shown');
  await log.settled();
  assert.equal(lines(file).length, 2, 'but the file is not rewritten without the lock');
  log.record(row(now - 1000));
  await log.settled();
  assert.equal(lines(file).length, 2, 'nor appended to');
  fs.rmSync(`${file}.lock`);
  await new Promise((done) => setTimeout(done, 80));
  await log.rows();
  await log.settled();
  assert.ok(times(file).includes(now - 1000), 'the record is written once the lock is free');
  assert.equal(times(file).filter((t) => t === now - 1000).length, 1, 'once');
  assert.equal(fs.existsSync(`${file}.lock`), false, 'and the lock is given back');
});

test('a lock left behind by a process that died is taken over', async () => {
  const file = fileFor();
  // A pid no process has: the one that wrote the lock is gone.
  let gone = 999_999;
  for (;; gone -= 1) { try { process.kill(gone, 0); } catch (error) { if (error.code === 'ESRCH') break; } }
  fs.writeFileSync(`${file}.lock`, String(gone));
  const log = new UsageLog({ file, lockWaitMs: 30 });
  log.record(row(Date.now()));
  await log.settled();
  assert.equal(lines(file).length, 1);
});

test('after clearing, calls read before the clear never come back; calls made after it are kept', async () => {
  const file = fileFor();
  const log = new UsageLog({ file });
  await log.rows();
  fs.appendFileSync(file, `${JSON.stringify(row(Date.now() - 5000, 'x'))}\n`);
  await Promise.all([log.rows(), log.clear()]);
  assert.deepEqual(await log.rows(), []);
  assert.equal(fs.existsSync(file), false);
  // A call that ends while the clear is still on its way is after it: kept.
  const clearing = log.clear();
  log.record(row(Date.now(), 'y'));
  await clearing;
  await log.settled();
  assert.deepEqual((await log.rows()).map((r) => r.m), ['y']);
  assert.deepEqual((await new UsageLog({ file }).rows()).map((r) => r.m), ['y']);
});

test('an unfinished last line: not counted, not rewritten away, and the next call starts on a line of its own', async () => {
  const file = fileFor();
  const now = Date.now();
  const log = new UsageLog({ file, maxRows: 1 });
  await log.rows();
  fs.appendFileSync(file, `${JSON.stringify(row(now - 3000))}\n${JSON.stringify(row(now - 2000))}\n{"t":${now - 1500},"m":"gpt`);
  assert.deepEqual((await log.rows()).map((r) => r.t), [now - 2000], 'over the cap: the newest whole row shown');
  await log.settled();
  assert.match(fs.readFileSync(file, 'utf8'), /"m":"gpt$/, 'another process may still be writing that line: the file is not rewritten under it');
  // That process finishes its line: it is read.
  fs.appendFileSync(file, '-5","i":1,"o":1,"cr":0,"cw":0}\n');
  assert.deepEqual((await log.rows()).map((r) => r.m), ['gpt-5'], 'its line, now whole, is the newest');
  await log.settled();
  // A line that will never be finished (its writer died): the next call still gets a line of its own.
  const other = fileFor();
  const writer = new UsageLog({ file: other });
  await writer.rows();
  fs.appendFileSync(other, '{"t":1,"m":');
  await writer.rows();
  writer.record(row(now, 'next'));
  await writer.settled();
  assert.deepEqual((await new UsageLog({ file: other }).rows()).map((r) => r.m), ['next']);
});

test('a file rewritten in place to the same length is read again', async () => {
  const file = fileFor();
  fs.writeFileSync(file, `${JSON.stringify(row(1000, 'aaaaa'))}\n`);
  const log = new UsageLog({ file, now: () => 2000 });
  assert.deepEqual((await log.rows()).map((r) => r.m), ['aaaaa']);
  const fd = fs.openSync(file, 'r+');
  fs.writeSync(fd, `${JSON.stringify(row(1000, 'bbbbb'))}\n`, 0);
  fs.closeSync(fd);
  const later = (Date.now() + 5000) / 1000;
  fs.utimesSync(file, later, later);
  assert.deepEqual((await log.rows()).map((r) => r.m), ['bbbbb']);
});

test('calls this process finishes out of time order are kept oldest first', async () => {
  const file = fileFor();
  const now = Date.now();
  const log = new UsageLog({ file });
  await log.rows();
  log.record(row(now, 'later'));
  log.record(row(now - 8 * DAY, 'earlier'));
  assert.deepEqual((await log.rows()).map((r) => r.m), ['earlier', 'later']);
});
