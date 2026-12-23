import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UNWRITTEN_MAX, UsageLog, callOf, customRange, dayOf, rangeBounds, summarize, timingOf, usageRow } from '../lib/usage.js';

const DAY = 24 * 60 * 60 * 1000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-usage-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fileFor = () => path.join(dir, `usage-${n += 1}.jsonl`);
const row = (t, m = 'gpt-5', more = {}) => ({ t, m, i: 100, o: 10, cr: 300, cw: 0, c: 0.001, ...more });
/** A log's files: the current one and its archives (`usage-N.<stamp>.jsonl`). */
const filesOf = (file) => { const base = path.basename(file); const stem = base.replace(/\.jsonl$/, ''); return fs.readdirSync(path.dirname(file)).filter((n) => n === base || /^\d+-\d+-[a-z0-9]+\.jsonl$/.test(n.slice(stem.length + 1)) && n.startsWith(`${stem}.`)).map((n) => path.join(path.dirname(file), n)); };
/** Every row on disk for a log, oldest first. */
const onDisk = (file) => filesOf(file).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r && typeof r === 'object' ? [r] : []; } catch { return []; } })).sort((a, b) => a.t - b.t);

test('a stored row holds counts and the estimate only', () => {
  const r = usageRow({ time: 1000.4, sessionId: 's', model: 'm', purpose: 'title', usage: { inputTokens: 5, outputTokens: 2.6, cacheReadTokens: -1, totalTokens: 9 }, estimate: { cost: 0.5, tier: { label: '128K+' }, peak: { label: '09:00–12:00' } } });
  assert.deepEqual(r, { t: 1000, m: 'm', i: 5, o: 3, cr: 0, cw: 0, s: 's', p: 'title', c: 0.5, cur: 'USD', tier: '128K+', peak: '09:00–12:00', pv: 2 });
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

test('rows survive a restart; what is past retention or the cap is not shown, a dead line is skipped, and nothing is rewritten', async () => {
  const file = fileFor();
  const now = Date.parse('2026-12-21T12:00:00Z');
  const first = new UsageLog({ file, now: () => now, maxRows: 3 });
  first.record(row(now - 100 * DAY));
  for (let i = 4; i >= 1; i -= 1) first.record(row(now - i * 1000));
  assert.deepEqual((await first.rows()).map((r) => now - r.t), [3000, 2000, 1000]);
  await first.settled();
  // A line whose writer died, after which another call was written on a line of its own.
  fs.appendFileSync(file, '{"t":1,"m":\n');
  const second = new UsageLog({ file, now: () => now, maxRows: 3 });
  assert.deepEqual((await second.rows()).map((r) => now - r.t), [3000, 2000, 1000]);
  await second.settled();
  assert.deepEqual(onDisk(file).map((r) => now - r.t), [100 * DAY, 4000, 3000, 2000, 1000], 'every call is still on disk: trimming deletes whole old archives only');
  assert.equal(fs.statSync(filesOf(file)[0]).mode & 0o777, 0o600);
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
  assert.equal(onDisk(file).length, 3, 'the two that were there and the new one, once');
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
  assert.equal(onDisk(file).length, 4);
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
  assert.equal(onDisk(file).length, 2, 'written once');
});

test('clearing forgets everything, on disk too', async () => {
  const file = fileFor();
  const log = new UsageLog({ file });
  log.record(row(Date.now()));
  await log.rows();
  await log.settled();
  await log.clear();
  assert.deepEqual(filesOf(file), [], 'no file and no archive left');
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

test('the cap: the newest calls are shown, another process\'s included, and none is dropped from disk while it is inside the window', async () => {
  const file = fileFor();
  const now = Date.now();
  const a = new UsageLog({ file, maxRows: 10 });
  for (let i = 100; i > 90; i -= 1) a.record(row(now - i * 1000));
  await a.rows();
  const b = new UsageLog({ file, maxRows: 10 });
  b.record(row(now - 50_000, 'theirs'));
  await b.settled();
  a.record(row(now - 10_000));
  a.record(row(now - 9_000));
  const shown = (await a.rows()).map((r) => r.t);
  assert.equal(shown.length, 10);
  assert.ok(shown.includes(now - 50_000), 'the other process\'s call is shown');
  assert.ok(onDisk(file).some((r) => r.t === now - 50_000), 'and on disk');
  assert.deepEqual((await new UsageLog({ file, maxRows: 10 }).rows()).map((r) => r.t), shown);
});

test('trimming is whole files: the current file becomes an archive when old or long enough, and an archive goes once all of it is out of the window', async () => {
  const file = fileFor();
  let now = Date.parse('2026-12-21T12:00:00Z');
  const log = new UsageLog({ file, now: () => now, retentionDays: 90, rotateRows: 3 });
  for (let i = 3; i >= 1; i -= 1) log.record(row(now - i * 1000, 'early'));
  await log.rows();
  assert.equal(filesOf(file).filter((f) => f !== file).length, 1, 'three rows: archived');
  log.record(row(now, 'later'));
  await log.rows();
  assert.deepEqual(onDisk(file).map((r) => r.m), ['early', 'early', 'early', 'later']);
  now += 91 * DAY;
  assert.deepEqual((await log.rows()).map((r) => r.m), [], 'all past retention: none shown');
  await log.settled();
  assert.deepEqual(onDisk(file).map((r) => r.m), ['later'], 'the archive past retention is deleted; the current file is renamed, never rewritten');
});

test('two processes turning the file into an archive at once lose nothing', async () => {
  const file = fileFor();
  const now = Date.now();
  const writer = new UsageLog({ file });
  for (let i = 0; i < 6; i += 1) writer.record(row(now - 10_000 + i, `r${i}`));
  await writer.settled();
  const a = new UsageLog({ file, rotateRows: 2 });
  const b = new UsageLog({ file, rotateRows: 2 });
  await Promise.all([a.rows(), b.rows(), a.rows(), b.rows()]);
  a.record(row(now, 'a'));
  b.record(row(now + 1, 'b'));
  await Promise.all([a.rows(), b.rows()]);
  assert.deepEqual(onDisk(file).map((r) => r.m), ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'a', 'b']);
  assert.deepEqual((await new UsageLog({ file }).rows()).map((r) => r.m), ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'a', 'b']);
});

test('an older version appending lines of its own (no leading newline) does not break or lose a line', async () => {
  const file = fileFor();
  const now = Date.now();
  const log = new UsageLog({ file });
  log.record(row(now - 3000, 'mine'));
  await log.settled();
  fs.appendFileSync(file, `${JSON.stringify(row(now - 2000, 'old-version'))}\n`);
  log.record(row(now - 1000, 'mine'));
  assert.deepEqual((await log.rows()).map((r) => r.m), ['mine', 'old-version', 'mine']);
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

// ------------------------------------------- second review of PR #16: what a failure may cost
test('a write asked for before a clear never takes a call recorded after it; that call is written', async () => {
  const file = fileFor();
  const log = new UsageLog({ file });
  await log.rows();
  log.record(row(Date.now() - 1000, 'pre'));
  const clearing = log.clear();
  log.record(row(Date.now(), 'post'));
  await clearing;
  await log.settled();
  assert.deepEqual(onDisk(file).map((r) => r.m), ['post']);
  assert.deepEqual((await log.rows()).map((r) => r.m), ['post']);
});

test('a batch cut short by a failed write is not written twice', async () => {
  const file = fileFor();
  const log = new UsageLog({ file, onError: () => {} });
  await log.rows();
  const open = fs.promises.open;
  let fail = true;
  let calls = 0;
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    if (fail && args[1] === 'a') {
      const write = handle.write.bind(handle);
      // The first call goes whole; the second gets half its bytes out, then the disk is full.
      handle.write = async (buffer, offset, length) => {
        calls += 1;
        if (calls === 1) return write(buffer, offset, length);
        if (calls === 2) return write(buffer, offset, Math.floor(length / 2));
        fail = false;
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      };
    }
    return handle;
  };
  try {
    log.record(row(Date.now() - 2000, 'A', { c: 1 }));
    log.record(row(Date.now() - 1000, 'B', { c: 1 }));
    await log.settled();
  } finally { fs.promises.open = open; }
  // B's half line is on disk; B was written again on a line of its own, A was not written again.
  assert.match(fs.readFileSync(file, 'utf8'), /"m":"B"\n?[^\n]*\n\{.*"m":"B"/s);
  assert.deepEqual((await log.rows()).map((r) => r.m), ['A', 'B'], 'once each');
  assert.deepEqual(onDisk(file).map((r) => r.m), ['A', 'B']);
  assert.equal(log.unwritten(), 0);
});

test('a folder that cannot be written: calls are kept and counted as unwritten, written once it can be; past the limit they are counted as lost', async () => {
  const folder = fs.mkdtempSync(path.join(dir, 'ro-'));
  const file = path.join(folder, 'usage.jsonl');
  fs.writeFileSync(file, `${JSON.stringify(row(Date.now() - 5000, 'old'))}\n`);
  fs.chmodSync(file, 0o400);
  fs.chmodSync(folder, 0o500);
  const log = new UsageLog({ file, onError: () => {} });
  try {
    log.record(row(Date.now() - 1000, 'x'));
    await log.settled();
    assert.equal(log.unwritten(), 1);
    assert.deepEqual((await log.rows()).map((r) => r.m), ['old', 'x'], 'still shown here');
    // Clearing cannot delete the file: it says so, and nothing is forgotten.
    await assert.rejects(log.clear(), (error) => ['EACCES', 'EPERM'].includes(error.code));
    assert.deepEqual((await log.rows()).map((r) => r.m), ['old', 'x']);
    assert.equal(log.unwritten(), 1, 'the unwritten call is still kept');
    for (let i = 0; i < UNWRITTEN_MAX + 5; i += 1) log.record(row(Date.now() + i, `n${i}`));
    await log.settled();
    assert.equal(log.unwritten(), UNWRITTEN_MAX + 6, 'kept ones and lost ones are both counted');
    assert.equal(log.pending.length, UNWRITTEN_MAX, 'memory is bounded');
  } finally {
    fs.chmodSync(folder, 0o700);
    fs.chmodSync(file, 0o600);
  }
  await log.rows();
  assert.equal(log.unwritten(), 6, 'the kept ones are written once the folder can be; the dropped ones stay counted');
  assert.equal(onDisk(file).length, 1 + UNWRITTEN_MAX);
});

test('a process that cannot write does not wait to exit', async () => {
  const { spawnSync } = await import('node:child_process');
  const folder = fs.mkdtempSync(path.join(dir, 'exit-'));
  fs.chmodSync(folder, 0o500);
  try {
    const started = Date.now();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const { UsageLog } = await import(${JSON.stringify(new URL('../lib/usage.js', import.meta.url).href)});
      const log = new UsageLog({ file: ${JSON.stringify(path.join(folder, 'u.jsonl'))} });
      for (const m of ['X', 'Y']) log.record({ t: Date.now(), m, i: 1, o: 1, cr: 0, cw: 0 });
      await log.settled();
      console.log(log.unwritten());`], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.stdout.trim(), '2', 'it knows the two calls are not written');
    assert.ok(Date.now() - started < 3000, `exited in ${Date.now() - started} ms`);
  } finally { fs.chmodSync(folder, 0o700); }
});

// ------------------------------------------- third check of PR #16
test('a read queued before a clear never writes a call recorded after it (it would be deleted with the rest)', async () => {
  const file = fileFor();
  const now = Date.now();
  const log = new UsageLog({ file });
  await log.load();
  log.record(row(now - 3000, 'old-a'));
  const reading = log.rows();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const clearing = log.clear();
  log.record(row(now, 'post'));
  await reading; await clearing; await log.settled();
  assert.deepEqual(onDisk(file).map((r) => r.m), ['post']);
  assert.deepEqual((await log.rows()).map((r) => r.m), ['post']);
});

test('calls pushed out of the unwritten queue while they are being written: the newest are not dropped, and those written are not counted as lost', async () => {
  const folder = fs.mkdtempSync(path.join(dir, 'over-'));
  const file = path.join(folder, 'usage.jsonl');
  const now = Date.now();
  const log = new UsageLog({ file, onError: () => {} });
  await log.load();
  fs.chmodSync(folder, 0o500);
  try {
    for (let k = 0; k < UNWRITTEN_MAX; k += 1) log.record(row(now - 100_000 + k, `f${k}`));
    await log.settled();
  } finally { fs.chmodSync(folder, 0o700); }
  log.record(row(now - 10, 'trigger'));
  await new Promise((done) => setImmediate(done));
  for (let k = 0; k < 5; k += 1) log.record(row(now + k, `late${k}`));
  await log.settled();
  await log.rows();
  const names = onDisk(file).map((r) => r.m);
  for (let k = 0; k < 5; k += 1) assert.ok(names.includes(`late${k}`), `late${k} on disk`);
  assert.equal(names.length, new Set(names).size, 'none twice');
  assert.equal(names.includes('f0'), false, 'f0 was pushed out before any write could take it');
  assert.equal(log.unwritten(), 1, 'only f0 is lost');
});


test('each session carries its own saving against official prices, the same figure the session alone gives', () => {
  const now = Date.now();
  const rows = [
    row(now - 5000, 'gpt-5', { s: 'a', c: 0.002 }),
    row(now - 4000, 'gpt-5', { s: 'a', c: 0.001 }),
    row(now - 3000, 'other', { s: 'a', c: 0.004 }),
    row(now - 2000, 'gpt-5', { s: 'b', c: 0.003 }),
    row(now - 1000, 'other', { s: 'b', c: undefined }),
  ];
  // gpt-5 calls were compared when made, at twice ModelGo's; `other` has no official price.
  for (const r of rows) if (r.m === 'gpt-5') Object.assign(r, { cur: 'USD', oc: r.c * 2 });
  const all = summarize(rows, { now, range: 'all', currency: 'USD' });
  const a = all.bySession.find((s) => s.sessionId === 'a');
  assert.deepEqual(a.vsOfficial, { calls: 2, uncounted: 1, official: 0.006, cost: 0.003, saved: 0.003 });
  assert.deepEqual(all.bySession.find((s) => s.sessionId === 'b').vsOfficial, { calls: 1, uncounted: 1, official: 0.006, cost: 0.003, saved: 0.003 });
  // The session tab asks for one session's rows: the very same numbers.
  const alone = summarize(rows.filter((r) => r.s === 'a'), { now, range: 'all', currency: 'USD' });
  assert.deepEqual(alone.vsOfficial, a.vsOfficial);
});

test('one call as the session tab reads it carries its official cost only when it has one and an estimate', () => {
  const r = row(1000, 'gpt-5', { c: 0.002, cur: 'USD', oc: 0.005 });
  assert.equal(callOf(r, undefined, 'USD').official, 0.005);
  assert.equal('official' in callOf({ ...r, oc: undefined }, undefined, 'USD'), false);
  assert.equal('official' in callOf({ ...r, c: undefined }, undefined, 'USD'), false, 'no estimate: nothing to compare');
});

test('only a call with a valid saved estimate is compared with official prices: priced now, it still counts in the cost, not in the saving', () => {
  const now = Date.now();
  const rows = [
    row(now - 3000, 'gpt-5', { s: 'a', c: 0.002, cur: 'USD', oc: 0.01 }),
    // Ended before the first price read: no saved estimate, priced now.
    row(now - 2000, 'gpt-5', { s: 'a', c: undefined, oc: 0.01 }),
    // A peak estimate made the 0.6.0 way: not a valid saved one either.
    row(now - 1000, 'gpt-5', { s: 'a', c: 0.004, peak: '09:00–12:00', oc: 0.01 }),
  ];
  const price = () => ({ cost: 0.003, base: 0.003, saved: 0 });
  const s = summarize(rows, { now, range: 'all', price, currency: 'USD' });
  assert.ok(Math.abs(s.total.cost - 0.008) < 1e-12, 'the cost still has every call');
  assert.deepEqual([s.vsOfficial.calls, s.vsOfficial.uncounted], [1, 2]);
  assert.ok(Math.abs(s.vsOfficial.saved - 0.008) < 1e-12);
  assert.deepEqual(s.bySession[0].vsOfficial, s.vsOfficial, 'the session the same');
  // One by one, the same rule.
  assert.equal(callOf(rows[0], price(rows[0]), 'USD').official, 0.01);
  assert.equal('official' in callOf(rows[1], price(rows[1]), 'USD'), false);
  assert.equal('official' in callOf(rows[2], price(rows[2]), 'USD'), false);
  assert.equal(callOf(rows[1], price(rows[1]), 'USD').cost, 0.003, 'priced now for the cost');
});

// ------------------------------------------------------------------ input breakdown and response phases
test('a stored row keeps the input breakdown as whole counts of known classes only, and the response phases', () => {
  const r = usageRow({ time: 1, model: 'm', usage: { inputTokens: 10, reasoningTokens: 41.6 }, input: { sp: 120.4, td: 300, tr: 0, um: -5, zz: 9, ar: 'many', th: Infinity }, timing: { firstMs: 100, totalMs: 900, phases: { reasoning: 300.4, text: 200, toolArgs: 0 } } });
  assert.deepEqual(r.b, { sp: 120, td: 300 }, 'zero, negative, unknown and non-numbers are dropped');
  assert.deepEqual(r.sg, [300, 200, 0], 'thinking, text, tool arguments');
  assert.equal(r.rk, 42);
  // Nothing measured: no field at all.
  const bare = usageRow({ time: 1, model: 'm', usage: {}, input: {}, timing: { totalMs: 5 } });
  assert.deepEqual([bare.b, bare.sg, bare.rk], [undefined, undefined, undefined]);
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, input: 'text of the prompt' }).b, undefined);
  // Phases longer than the call are not believed.
  assert.equal(usageRow({ time: 1, model: 'm', usage: {}, timing: { firstMs: 10, totalMs: 100, phases: { reasoning: 500, text: 0, toolArgs: 0 } } }).sg, undefined);
});

test('where the input went: each class\'s estimate spreads the call\'s real input tokens and input cost; calls without a breakdown are counted apart', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const t = new Date(2026, 11, 21, 10).getTime();
  const rows = [
    // Before the breakdown was recorded.
    row(t - 2, 'gpt-5', { i: 1000, cr: 0 }),
    // Estimated 300 / 100 tokens; really 1000 + 3000 cache read + 0 write = 4000.
    row(t, 'gpt-5', { i: 1000, cr: 3000, b: { tr: 300, sp: 100 } }),
    // No price now: tokens are spread, cost is not.
    row(t + 1, 'mystery', { i: 500, cr: 0, cw: 500, b: { td: 50, um: 50 } }),
    // A failed call with no usage carries a breakdown but nothing to spread.
    row(t + 2, 'gpt-5', { i: 0, cr: 0, o: 0, b: { tr: 999 }, x: 'error', d: 10 }),
  ];
  // Input cost: $1 per 1000 uncached input tokens, $0.1 per 1000 cache reads.
  const price = (r) => (r.m === 'gpt-5' ? { cost: (r.i + r.cr * 0.1 + r.o * 4) / 1000, base: 0, saved: r.cr * 0.9 / 1000 } : undefined);
  const s = summarize(rows, { now, range: 'today', price });
  const b = s.inputs;
  assert.equal(b.calls, 2, 'calls with a breakdown and some input');
  assert.equal(b.uncovered, 1, 'the older call has none');
  assert.equal(b.since, t);
  assert.equal(b.input, 4000 + 1000);
  assert.deepEqual(b.tokens, { tr: 3000, sp: 1000, td: 500, um: 500 });
  // gpt-5's input cost: (1000 + 300) / 1000 = $1.3, spread 3:1; the unpriced call adds no cost.
  assert.ok(Math.abs(b.cost.tr - 0.975) < 1e-12 && Math.abs(b.cost.sp - 0.325) < 1e-12);
  assert.equal(b.cost.td, undefined);
  assert.equal(b.unpriced, 1);
  assert.equal(b.cacheRead, 3000);
  assert.ok(Math.abs(b.saved - 2.7) < 1e-12, 'what cache reads saved on these calls');
  // Every allocated token adds up to the real input.
  assert.equal(Object.values(b.tokens).reduce((x, y) => x + y, 0), b.input);

  const none = summarize([row(t, 'gpt-5')], { now, range: 'today', price });
  assert.deepEqual([none.inputs.calls, none.inputs.uncovered, none.inputs.since], [0, 1, undefined]);
  assert.deepEqual(summarize([], { now }).inputs.tokens, {});
});

test('response phases: waiting, thinking, text and tool arguments summed over calls that ended normally; reasoning tokens when reported', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  const t = new Date(2026, 11, 21, 10).getTime();
  const rows = [
    row(t, 'a', { ft: 1000, d: 10000, sg: [6000, 2000, 500], rk: 300 }),
    row(t + 1, 'a', { ft: 500, d: 2000, sg: [0, 1400, 0] }),
    // Failed calls and old rows have no say.
    row(t + 2, 'a', { ft: 500, d: 900, sg: [100, 0, 0], x: 'aborted' }),
    row(t + 3, 'a', { ft: 300, d: 3000 }),
  ];
  const s = summarize(rows, { now, range: 'today' });
  assert.deepEqual(s.timing.phases, { calls: 2, total: 12000, wait: 1500, reasoning: 6000, text: 3400, toolArgs: 500, other: 600 });
  assert.deepEqual(s.timing.reasoningTokens, { calls: 1, tokens: 300 });
  const old = summarize([row(t, 'a', { ft: 1, d: 2 })], { now, range: 'today' });
  assert.equal(old.timing.phases.calls, 0);
});
