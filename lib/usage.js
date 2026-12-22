/**
 * The plugin's own record of ModelGo calls, for the "ModelGo usage" page.
 *
 * DSH keeps no spend anywhere (its `TokenUsage` has no cost field), so the
 * adapter writes one line per finished call here: when it started, the session
 * id, the model, the token counts the API returned and the estimate at list
 * price. Nothing of the conversation and no key is written.
 *
 * Since 0.7.0 a row also holds how long the call took, measured here: until the
 * first output arrived and until it ended, and whether it failed or was cut off
 * (the failure's code only, never its message). Older rows have none of these
 * and are left out of the timing figures.
 *
 * The file is JSON Lines in the plugin's data directory, readable only by the
 * user. Lines older than the retention period, and the oldest beyond the row
 * cap, are dropped when the file is read and whenever it has grown well past
 * the cap.
 */
import fs from 'node:fs';
import path from 'node:path';

export const USAGE_RETENTION_DAYS = 90;
export const USAGE_MAX_ROWS = 50_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT = 30;
// Marks a peak-hour row priced as the bill prices peaks (base × rate). Rows from
// 0.6.0 lack it: their stored estimate used the catalog row's display figures, so they are priced again.
const PEAK_PRICING = 2;

const count = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const ms = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined);
/** How a call ended, when not normally. */
export const OUTCOMES = ['error', 'aborted'];
// A failure code is a category (`RATE_LIMIT`, `AUTH`); anything else is not kept.
const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;

/**
 * One stored line from a finished call. Fields are short: the file holds tens
 * of thousands of them.
 * @param call - { time, sessionId, model, usage, estimate, purpose, timing }
 * @param call.timing - { firstMs, totalMs, outcome, code }: ms from the request to its
 *   first output and to its end; `outcome` one of {@link OUTCOMES} when it did not end normally.
 */
export function usageRow({ time, sessionId, model, usage, estimate, purpose, timing }) {
  const row = {
    t: Math.round(time),
    m: String(model),
    i: count(usage?.inputTokens),
    o: count(usage?.outputTokens),
    cr: count(usage?.cacheReadTokens),
    cw: count(usage?.cacheWriteTokens),
  };
  if (typeof sessionId === 'string' && sessionId) row.s = sessionId;
  if (typeof purpose === 'string' && purpose) row.p = purpose;
  if (estimate && Number.isFinite(estimate.cost)) {
    row.c = estimate.cost;
    for (const kind of ['tier', 'peak']) {
      const { label, labelEn } = estimate[kind] ?? {};
      if (!label) continue;
      row[kind] = label;
      if (labelEn && labelEn !== label) row[`${kind}En`] = labelEn;
    }
    if (row.peak) row.pv = PEAK_PRICING;
  }
  const total = ms(timing?.totalMs);
  if (total !== undefined) {
    row.d = total;
    const first = ms(timing.firstMs);
    if (first !== undefined && first <= total) row.ft = first;
    if (OUTCOMES.includes(timing.outcome)) {
      row.x = timing.outcome;
      if (typeof timing.code === 'string' && CODE.test(timing.code)) row.xc = timing.code;
    }
  }
  return row;
}

const validRow = (row) => row && typeof row === 'object' && Number.isFinite(row.t) && typeof row.m === 'string';

// The file is shared by every DSH process of this user (windows, the CLI). Appending,
// trimming and clearing take `<file>.lock` (created exclusively, holding the taker's pid),
// so none of them works on a copy another has just changed. A lock whose process is gone
// is taken over; one without a readable pid, once it is older than this.
const LOCK_STALE_MS = 10_000;
/** Whether the process that wrote a lock is gone (judged by its pid, not by the clock). */
async function deadLock(file) {
  const text = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return false;
  const pid = Number(text.trim());
  if (Number.isInteger(pid) && pid > 0) {
    try { process.kill(pid, 0); return false; } catch (error) { return error?.code === 'ESRCH'; }
  }
  const stat = await fs.promises.stat(file).catch(() => undefined);
  return Boolean(stat) && Date.now() - stat.mtimeMs > LOCK_STALE_MS;
}
/** How long a record or a clear waits for the lock; a trim does not wait. */
const LOCK_WAIT_MS = 2000;
/** Records that could not be written (lock busy, disk error) are tried again after this. */
const RETRY_MS = 1000;
// Waits a write depends on keep the process alive (a CLI run must not end with a record unwritten);
// only the later retry (later()) does not.
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
/** What identifies a version of the file: same inode, size and change time. */
const signature = (stat) => ({ ino: stat.ino, size: stat.size, mtime: stat.mtimeMs });
const same = (a, b) => Boolean(a && b) && a.ino === b.ino && a.size === b.size && a.mtime === b.mtime;
/** Insert keeping oldest first; a call that started earlier can end later. */
const insertByTime = (list, row) => {
  let at = list.length;
  while (at > 0 && list[at - 1].t > row.t) at -= 1;
  list.splice(at, 0, row);
};

export class UsageLog {
  /**
   * @param options.file - the JSON Lines file.
   * @param options.now - clock, for tests.
   * @param options.onError - told about a write or read that failed; recording never throws.
   * @param options.lockWaitMs - how long a record or a clear waits for the file lock.
   * @param options.retryMs - when records not yet written are tried again.
   */
  constructor({ file, now = Date.now, retentionDays = USAGE_RETENTION_DAYS, maxRows = USAGE_MAX_ROWS, onError = () => {}, lockWaitMs = LOCK_WAIT_MS, retryMs = RETRY_MS }) {
    this.file = file;
    this.lockFile = `${file}.lock`;
    this.now = now;
    this.retentionMs = retentionDays * DAY_MS;
    this.maxRows = maxRows;
    this.onError = onError;
    this.lockWaitMs = lockWaitMs;
    this.retryMs = retryMs;
    this.list = [];
    // Rows recorded here and not yet on disk.
    this.pending = [];
    // Rows this process recorded (a clear keeps those that came after it).
    this.mine = new WeakSet();
    this.writes = Promise.resolve();
    this.loaded = undefined;
    this.retry = undefined;
    // The version of the file `list` reflects (signature()), null for no file, undefined for not known.
    this.seen = undefined;
  }

  /** Read the file once; later calls share the first read. */
  load() {
    this.loaded ??= (async () => {
      const read = await this.readFile();
      if (!read) return;
      // Records made before the read finished are newer than the file.
      this.list = byTime([...read.rows, ...this.list]);
      // Whole lines that are not rows (a writer died mid-line, then others wrote) go at the next rewrite.
      if (this.trim() || read.bad) this.compact();
    })();
    return this.loaded;
  }

  /**
   * The file's whole lines as rows, and the version read (`seen`), so a later
   * look can tell whether anyone else has written to it. A last line without
   * its newline is still being written (or its writer died): it is not a row,
   * and `tail` says it is there. `bad` counts whole lines that are not rows.
   * `seen` is `null` for no file; the result is undefined when it could not be read.
   */
  async readFile() {
    let handle;
    try { handle = await fs.promises.open(this.file, 'r'); } catch (error) {
      if (error?.code !== 'ENOENT') { this.onError(error); return undefined; }
      this.seen = null;
      return { rows: [], tail: false, bad: 0 };
    }
    try {
      const stat = await handle.stat();
      const buffer = await handle.readFile();
      const text = buffer.toString('utf8');
      const end = text.lastIndexOf('\n') + 1;
      const rows = [];
      let bad = 0;
      for (const line of text.slice(0, end).split('\n')) {
        if (!line.trim()) continue;
        try { const row = JSON.parse(line); if (validRow(row)) rows.push(row); else bad += 1; } catch { bad += 1; }
      }
      // A version that changed while it was read is read again next time.
      this.seen = buffer.length === stat.size ? signature(stat) : undefined;
      return { rows: byTime(rows), tail: end < text.length, bad };
    } catch (error) {
      this.onError(error);
      return undefined;
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /**
   * Whether the file is no longer what this process last read or wrote: another
   * DSH process (a second window, the CLI) appended to it, rewrote it or removed it.
   */
  async changed() {
    if (this.seen === undefined) return true;
    let stat;
    try { stat = await fs.promises.stat(this.file); } catch (error) {
      if (error?.code === 'ENOENT') return this.seen !== null;
      this.onError(error);
      return false;
    }
    return !same(this.seen, signature(stat));
  }

  /** Rows inside retention and the cap, newest kept. */
  kept(rows) {
    const floor = this.now() - this.retentionMs;
    const recent = rows.filter((row) => row.t >= floor);
    return recent.length > this.maxRows ? recent.slice(recent.length - this.maxRows) : recent;
  }

  /** Drop from what is shown what is past retention or over the cap. @returns whether anything was dropped. */
  trim() {
    const before = this.list.length;
    this.list = this.kept(this.list);
    return this.list.length !== before;
  }

  queue(work) {
    this.writes = this.writes.then(work).catch((error) => this.onError(error));
    return this.writes;
  }

  /**
   * Run `work` holding the file lock; `{ locked: false }` when it stays busy
   * past `wait` ms. A dead process's lock is taken over (deadLock()).
   */
  async locked(work, wait) {
    await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
    const until = Date.now() + wait;
    for (;;) {
      try {
        const handle = await fs.promises.open(this.lockFile, 'wx', 0o600);
        await handle.writeFile(String(process.pid)).finally(() => handle.close().catch(() => {}));
        break;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        if (await deadLock(this.lockFile)) { await fs.promises.rm(this.lockFile, { force: true }); continue; }
        if (Date.now() >= until) return { locked: false };
        await pause(Math.min(25, Math.max(1, until - Date.now())));
      }
    }
    try { return { locked: true, value: await work() }; } finally { await fs.promises.rm(this.lockFile, { force: true }).catch(() => {}); }
  }

  /** Try the records not yet written again a little later. */
  later() {
    if (this.retry) return;
    this.retry = setTimeout(() => { this.retry = undefined; this.flush(); }, this.retryMs);
    this.retry.unref?.();
  }

  /** Write the records not yet on disk, at the end of the file, each on a line of its own. */
  flush() {
    return this.load().then(() => this.queue(() => this.append()));
  }

  async append() {
    const batch = this.pending.slice();
    if (!batch.length) return;
    const done = await this.locked(async () => {
      const handle = await fs.promises.open(this.file, 'a+', 0o600);
      try {
        let stat = await handle.stat();
        const known = this.seen === null ? stat.size === 0 : same(this.seen, signature(stat));
        // A last line without its newline: give its writer a moment, then start on a new line anyway.
        const lastByte = async (size) => { const one = Buffer.alloc(1); await handle.read(one, 0, 1, size - 1); return one[0]; };
        let lead = '';
        if (stat.size > 0 && (await lastByte(stat.size)) !== 0x0a) {
          await pause(50);
          stat = await handle.stat();
          if ((await lastByte(stat.size)) !== 0x0a) lead = '\n';
        }
        const bytes = Buffer.from(lead + batch.map((r) => `${JSON.stringify(r)}\n`).join(''));
        for (let at = 0; at < bytes.length;) {
          const { bytesWritten } = await handle.write(bytes, at, bytes.length - at);
          if (!(bytesWritten > 0)) throw Object.assign(new Error(`${this.file}: nothing written`), { code: 'SHORT_WRITE' });
          at += bytesWritten;
        }
        // Only this append since the last look: the file is still what this process knows.
        // Anything else (another process wrote too) makes the next look read the file again.
        const after = await handle.stat();
        this.seen = known && !lead && after.size === stat.size + bytes.length ? signature(after) : undefined;
      } finally { await handle.close().catch(() => {}); }
    }, this.lockWaitMs);
    if (!done.locked) { this.later(); return; }
    const written = new Set(batch);
    this.pending = this.pending.filter((row) => !written.has(row));
  }

  /**
   * Rewrite the file without what is past retention or over the cap. Under the
   * lock and from the file as it is now, so nothing another process wrote is
   * lost. Not now when another process holds the lock, or when the last line is
   * still being written: the next look tries again.
   */
  compact() {
    return this.queue(async () => {
      await this.locked(async () => {
        const read = await this.readFile();
        if (!read || read.tail) return;
        const written = new Set(this.pending);
        const rows = this.kept(byTime([...read.rows, ...this.pending]));
        if (rows.length === read.rows.length + written.size && !read.bad && !written.size) { this.list = rows; return; }
        const temp = `${this.file}.${process.pid}.tmp`;
        const text = rows.map((row) => `${JSON.stringify(row)}\n`).join('');
        await fs.promises.writeFile(temp, text, { mode: 0o600 });
        await fs.promises.rename(temp, this.file);
        this.pending = this.pending.filter((row) => !written.has(row));
        this.list = byTime([...rows, ...this.pending]);
        const stat = await fs.promises.stat(this.file).catch(() => undefined);
        this.seen = stat && stat.size === Buffer.byteLength(text) ? signature(stat) : undefined;
      }, 0);
    });
  }

  /** Keep one finished call. Never throws; the write happens in the background. */
  record(row) {
    if (!validRow(row)) return;
    this.mine.add(row);
    insertByTime(this.list, row);
    this.pending.push(row);
    void this.flush();
    if (this.list.length > this.maxRows * 1.1) { this.trim(); void this.load().then(() => this.compact()); }
  }

  /**
   * Every kept row, oldest first, after the file has been read. When another
   * process has changed the file since, it is read again; this process's own
   * records not yet written are kept on top of it.
   */
  async rows() {
    await this.load();
    await this.queue(async () => {
      if (!(await this.changed())) return;
      const read = await this.readFile();
      if (read) this.list = byTime([...read.rows, ...this.pending]);
    });
    if (this.pending.length) void this.flush();
    if (this.trim()) await this.compact();
    return this.list;
  }

  /**
   * Forget every call, on disk too. Calls recorded after this is asked are kept
   * (and written to the new file); a read already on its way cannot bring the
   * old ones back.
   */
  async clear() {
    const before = new Set([...this.list, ...this.pending]);
    const keep = (row) => this.mine.has(row) && !before.has(row);
    this.list = this.list.filter(keep);
    this.pending = this.pending.filter(keep);
    await this.load();
    await this.queue(async () => {
      const remove = async () => { await fs.promises.rm(this.file, { force: true }); this.seen = null; };
      // Clearing is what the user asked for: done even when the lock stays busy.
      const done = await this.locked(remove, this.lockWaitMs * 2);
      if (!done.locked) await remove();
      this.list = this.list.filter(keep);
      this.pending = this.pending.filter(keep);
    });
    if (this.pending.length) await this.flush();
  }

  /** Wait for pending writes (tests and shutdown), those a record has asked for included. */
  settled() { return Promise.resolve(this.loaded).then(() => this.writes); }
}

/** Local calendar day of a time, `YYYY-MM-DD`. */
export function dayOf(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const startOfDay = (time, back = 0) => { const d = new Date(time); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const startOfHour = (time) => { const d = new Date(time); d.setMinutes(0, 0, 0); return d.getTime(); };

/** Oldest first, as summarize() reads them: processes sharing the file append in the order calls end. */
const byTime = (rows) => rows.sort((a, b) => a.t - b.t);

const blank = () => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, unpriced: 0 });
const add = (sum, row, cost) => {
  sum.calls += 1;
  sum.input += row.i;
  sum.output += row.o;
  sum.cacheRead += row.cr;
  sum.cacheWrite += row.cw;
  if (cost === undefined) sum.unpriced += 1; else sum.cost += cost;
  return sum;
};
const tokens = (sum) => sum.input + sum.output + sum.cacheRead + sum.cacheWrite;
const finish = (sum) => {
  const prompt = sum.input + sum.cacheRead + sum.cacheWrite;
  return { ...sum, tokens: tokens(sum), hitRate: prompt ? sum.cacheRead / prompt : undefined };
};

export const RANGES = ['today', '7d', '30d', 'all', 'custom'];
/** Weeks in the activity grid. */
export const ACTIVITY_WEEKS = 13;

const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Start of a local `YYYY-MM-DD`, or undefined when it is not one. */
const parseDay = (text) => {
  const m = typeof text === 'string' ? DAY_TEXT.exec(text) : null;
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dayOf(d.getTime()) === text ? d.getTime() : undefined;
};
/** Start of the local day `n` days after the one starting at `start` (DST-safe). */
const nextDay = (start, n = 1) => { const d = new Date(start); d.setDate(d.getDate() + n); return d.getTime(); };

/**
 * The days a custom range may cover: the kept days, up to today. Earlier days
 * are past retention; their records are gone.
 */
export function rangeBounds(now = Date.now(), retentionDays = USAGE_RETENTION_DAYS) {
  return { min: dayOf(startOfDay(now, retentionDays - 1)), max: dayOf(now) };
}

/**
 * A custom range made valid: both ends inside {@link rangeBounds}, oldest first.
 * Missing or unreadable ends default to the last 7 days.
 */
export function customRange(from, to, now = Date.now(), retentionDays = USAGE_RETENTION_DAYS) {
  const bounds = rangeBounds(now, retentionDays);
  const lo = parseDay(bounds.min), hi = parseDay(bounds.max);
  const clamp = (t) => Math.min(hi, Math.max(lo, t));
  let a = parseDay(from), b = parseDay(to);
  if (a === undefined && b === undefined) { a = Math.max(lo, startOfDay(now, 6)); b = hi; }
  a = clamp(a ?? b);
  b = clamp(b ?? a);
  if (a > b) [a, b] = [b, a];
  return { from: dayOf(a), to: dayOf(b), start: a, end: nextDay(b) };
}

/** Nearest-rank quantile of sorted numbers. */
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : undefined);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : undefined);
// Output speed counts calls whose output streamed for at least this long; a reply that came in one piece has no rate.
const MIN_STREAM_MS = 100;

/**
 * Timing over the rows that carry it (0.7.0 on): first-output latency (mean,
 * P50, P95) and mean duration of calls that ended normally, output speed as
 * tokens over streaming seconds (first output to end), and how many failed or
 * were cut off.
 */
export function timingOf(rows) {
  const timed = rows.filter((row) => Number.isFinite(row.d));
  const ok = timed.filter((row) => !row.x);
  const firsts = ok.map((row) => row.ft).filter(Number.isFinite).sort((a, b) => a - b);
  let out = 0, secs = 0;
  for (const row of ok) {
    const window = Number.isFinite(row.ft) ? row.d - row.ft : undefined;
    if (window >= MIN_STREAM_MS && row.o > 0) { out += row.o; secs += window / 1000; }
  }
  const failed = timed.filter((row) => row.x === 'error').length;
  const aborted = timed.filter((row) => row.x === 'aborted').length;
  return {
    calls: timed.length,
    ok: ok.length,
    failed,
    aborted,
    failRate: timed.length ? failed / timed.length : undefined,
    firstAvg: mean(firsts),
    firstP50: quantile(firsts, 0.5),
    firstP95: quantile(firsts, 0.95),
    totalAvg: mean(ok.map((row) => row.d)),
    speed: secs > 0 ? out / secs : undefined,
  };
}

/**
 * A row's estimate: the one saved with the call, unless it was made the 0.6.0
 * way for a peak hour; else the call priced now (`priced`, from the summary's
 * `price`), or undefined when it has no price.
 */
export function rowCost(row, priced) {
  return Number.isFinite(row.c) && !(row.peak && row.pv !== PEAK_PRICING) ? row.c : priced?.cost;
}

/** One row as the session tab reads it: what it used, when, how it ended and its estimate. */
export function callOf(row, priced) {
  return {
    time: row.t, model: row.m, ...(row.p ? { purpose: row.p } : {}),
    input: row.i, output: row.o, cacheRead: row.cr, cacheWrite: row.cw,
    cost: rowCost(row, priced),
    ...(Number.isFinite(row.d) ? { durationMs: row.d } : {}), ...(Number.isFinite(row.ft) ? { firstMs: row.ft } : {}),
    ...(row.x ? { outcome: row.x } : {}),
  };
}

/** At most this many of one session's calls go to its tab, the latest. */
export const SESSION_CALLS = 5000;

/**
 * What the usage page shows, worked out from the rows.
 * @param rows - kept rows, oldest first.
 * @param options.range - one of {@link RANGES}; `custom` reads `from` and `to`
 *   (local `YYYY-MM-DD`, both included), kept inside the retention period.
 * @param options.price - (row) => { cost, base, saved } | undefined at the current list
 *   prices: the call's estimate, what it would cost at the model's base price
 *   (no band, no peak), and what its cache reads saved against the input price.
 * @param options.official - (row) => what the call would cost at the vendor's own
 *   price, or undefined when the vendor's price is not known (lib/official.js).
 */
export function summarize(rows, { now = Date.now(), range = '7d', from, to, price = () => undefined, official = () => undefined, retentionDays = USAGE_RETENTION_DAYS } = {}) {
  const pick = RANGES.includes(range) ? range : '7d';
  const custom = pick === 'custom' ? customRange(from, to, now, retentionDays) : undefined;
  const floor = custom ? custom.start : { today: startOfDay(now), '7d': startOfDay(now, 6), '30d': startOfDay(now, 29), all: -Infinity }[pick];
  const ceiling = custom ? custom.end : Infinity;
  // One day shows by the hour.
  const hourly = pick === 'today' || (custom && custom.from === custom.to);
  const sum = { ...blank(), saved: 0 };
  // `unpriced`: calls in the rule whose extra cannot be worked out (no price now, nor a usable saved one).
  const rules = { tier: { calls: 0, extra: 0, unpriced: 0 }, peak: { calls: 0, extra: 0, unpriced: 0 } };
  // Against vendors' own prices: only calls with both an estimate and an official price count.
  const vsOfficial = { calls: 0, uncounted: 0, official: 0, cost: 0 };
  const models = new Map();
  const sessions = new Map();
  const inRange = [];
  // The usage chart: hours of the day, or days of the range (all: since the first kept call).
  const first = rows.length ? rows[0].t : now;
  const series = new Map();
  if (hourly) {
    const day = custom ? custom.start : startOfDay(now);
    for (let h = 0; h < 24; h += 1) { const t = day + h * 3600_000; series.set(startOfHour(t), { start: startOfHour(t), ...blank() }); }
  } else if (custom) {
    for (let t = custom.start; t < custom.end; t = nextDay(t)) series.set(t, { start: t, day: dayOf(t), ...blank() });
  } else {
    const back = pick === '7d' ? 6 : pick === '30d' ? 29 : Math.min(retentionDays - 1, Math.max(6, Math.round((startOfDay(now) - startOfDay(first)) / DAY_MS)));
    for (let d = back; d >= 0; d -= 1) { const t = startOfDay(now, d); series.set(t, { start: t, day: dayOf(t), ...blank() }); }
  }
  // Activity: whole weeks ending with this one, Monday first.
  const today = new Date(startOfDay(now));
  const weekStart = startOfDay(now, (today.getDay() + 6) % 7);
  const gridFrom = weekStart - (ACTIVITY_WEEKS - 1) * 7 * DAY_MS;
  const activity = new Map();
  for (let t = gridFrom, i = 0; i < ACTIVITY_WEEKS * 7; i += 1) { const day = dayOf(startOfDay(t, -i)); activity.set(day, { day, future: startOfDay(t, -i) > now, calls: 0, tokens: 0 }); }

  for (const row of rows) {
    const priced = price(row);
    const cost = rowCost(row, priced);
    const cell = activity.get(dayOf(row.t));
    if (cell) { cell.calls += 1; cell.tokens += row.i + row.o + row.cr + row.cw; }
    if (row.t < floor || row.t >= ceiling) continue;
    inRange.push({ row, cost });
    add(sum, row, cost);
    if (priced?.saved) sum.saved += priced.saved;
    const vendor = cost === undefined ? undefined : official(row);
    if (vendor === undefined) vsOfficial.uncounted += 1;
    else { vsOfficial.calls += 1; vsOfficial.official += vendor; vsOfficial.cost += cost; }
    for (const kind of ['tier', 'peak']) {
      if (!row[kind]) continue;
      rules[kind].calls += 1;
      if (cost !== undefined && priced?.base !== undefined) rules[kind].extra += Math.max(0, cost - priced.base) / (row.tier && row.peak ? 2 : 1);
      else rules[kind].unpriced += 1;
    }
    const bucket = series.get(hourly ? startOfHour(row.t) : startOfDay(row.t));
    if (bucket) add(bucket, row, cost);
    add(models.get(row.m) ?? models.set(row.m, blank()).get(row.m), row, cost);
    const key = row.s ?? '';
    const session = sessions.get(key) ?? sessions.set(key, { ...blank(), last: 0 }).get(key);
    add(session, row, cost);
    session.last = Math.max(session.last, row.t);
  }
  const byModel = [...models].map(([model, s]) => finish({ model, ...s }))
    .sort((a, b) => (b.cost - a.cost) || (b.tokens - a.tokens) || a.model.localeCompare(b.model));
  const bySession = [...sessions].map(([id, s]) => finish({ sessionId: id || undefined, ...s })).sort((a, b) => b.last - a.last);
  const recent = inRange.slice(-RECENT).reverse().map(({ row, cost }) => ({
    time: row.t, sessionId: row.s, model: row.m, purpose: row.p,
    input: row.i, output: row.o, cacheRead: row.cr, cacheWrite: row.cw,
    cost, tier: row.tier, peak: row.peak, tierEn: row.tierEn, peakEn: row.peakEn,
    firstMs: row.ft, durationMs: row.d, outcome: row.x, code: row.xc,
  }));
  // Timing, overall and per model, fastest first output first.
  const ranged = inRange.map(({ row }) => row);
  const timing = timingOf(ranged);
  const timedBy = new Map();
  for (const row of ranged) if (Number.isFinite(row.d)) (timedBy.get(row.m) ?? timedBy.set(row.m, []).get(row.m)).push(row);
  const timingByModel = [...timedBy].map(([model, list]) => ({ model, ...timingOf(list) }))
    .sort((a, b) => ((a.firstP50 ?? Infinity) - (b.firstP50 ?? Infinity)) || a.model.localeCompare(b.model));
  return {
    range: pick,
    ...(custom ? { from: custom.from, to: custom.to } : {}),
    bounds: rangeBounds(now, retentionDays),
    total: { ...finish(sum), sessions: [...sessions.keys()].filter(Boolean).length },
    rules,
    vsOfficial: { ...vsOfficial, saved: vsOfficial.official - vsOfficial.cost },
    byModel,
    shareBy: sum.cost > 0 ? 'cost' : 'tokens',
    timing: { ...timing, untimed: ranged.length - timing.calls },
    timingByModel,
    series: { unit: hourly ? 'hour' : 'day', points: [...series.values()].map(finish) },
    activity: [...activity.values()],
    // Enough sessions to group by project in the page; the list shows the latest few.
    bySession: bySession.slice(0, 200),
    sessionCount: bySession.length,
    recent,
    since: rows.length ? rows[0].t : undefined,
    kept: rows.length,
    retentionDays,
  };
}
