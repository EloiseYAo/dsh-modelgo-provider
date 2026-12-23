/**
 * The plugin's own record of ModelGo calls, for the "ModelGo usage" page.
 *
 * DSH keeps no spend anywhere (its `TokenUsage` has no cost field), so the
 * adapter writes one line per finished call here: when it started, the session
 * id, the model, the token counts the API returned and the estimate at list
 * price. Nothing of the conversation and no key is written.
 *
 * Since 0.10 a priced row says the currency of its estimate (`cur`), and a
 * call that could be compared with an official price when it was made holds
 * what it would have cost at that price (`oc`, lib/official.js officialAtCall).
 * The saving against official prices is read from those alone: rows without
 * `oc` (every row from before 0.10 among them) keep their cost and are not
 * compared, whatever the catalog says later.
 *
 * Since 0.7.0 a row also holds how long the call took, measured here: until the
 * first output arrived and until it ended, and whether it failed or was cut off
 * (the failure's code only, never its message). Older rows have none of these
 * and are left out of the timing figures.
 *
 * The files are JSON Lines in the plugin's data directory, readable only by
 * the user, shared by every DSH process (windows, the CLI). There is no lock;
 * each operation is safe on its own:
 *
 *   - Append: one call, one write with O_APPEND of "\n" + its JSON + "\n" (the
 *     leading newline also ends a line someone else left cut short; the
 *     trailing one keeps a writer that does not lead with one, such as an older
 *     version of this plugin, off this line). A write cut short before the JSON's
 *     closing "}" leaves a fragment that is not a row, so writing the call
 *     again cannot count it twice; one cut after it has written the row. A call that could not be written stays in memory
 *     (at most UNWRITTEN_MAX), is tried again with the next record or read,
 *     and is counted in unwritten() so the page can say so.
 *   - Trim: nothing is rewritten. The current file is renamed, whole, to an
 *     archive (`usage-modelgo.<stamp>.jsonl`) once it is old or long enough; an
 *     archive is deleted, whole, once every row in it is past retention or
 *     behind the newest maxRows. A write still under way when the file is
 *     renamed lands in the archive, which is read like the rest. Two processes
 *     doing either at once cost at most a small extra archive.
 *   - Clear: deletes the current file and every archive; it fails (and says
 *     so) when one cannot be deleted. In this process, writes asked for before
 *     a clear never carry calls recorded after it.
 *   - Read: every file, again only when it changed (inode, size, change time).
 *     A line that does not parse (being written, or cut short) is not a row.
 *
 * Later rows may also hold how its input split by class (`b`, estimated
 * tokens per class, lib/breakdown.js), how long the response spent thinking,
 * writing text and writing tool arguments (`sg`), and the reasoning tokens the
 * API reported (`rk`). These are numbers only; older rows have none and are
 * left out of those figures.
 */
import fs from 'node:fs';
import path from 'node:path';
import { INPUT_PARTS } from './breakdown.js';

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
 * @param call - { time, sessionId, model, usage, estimate, official, purpose, timing }
 * @param call.estimate - from lib/pricing.js estimateCall(): `{ cost, currency, tier?, peak? }`.
 * @param call.official - what the call would have cost at the official price, decided now
 *   (lib/official.js officialAtCall), or undefined when it is not compared. Kept only with an estimate.
 * @param call.timing - { firstMs, totalMs, outcome, code, phases }: ms from the request to its
 *   first output and to its end; `outcome` one of {@link OUTCOMES} when it did not end normally;
 *   `phases`, { reasoning, text, toolArgs }: ms of the stream spent on each kind of output.
 * @param call.input - estimated input tokens by class ({@link INPUT_PARTS}); with it, `ic`, the
 *   input part of the estimate (`estimate.inputCost`, in the estimate's currency, never above `c`).
 */
export function usageRow({ time, sessionId, model, usage, estimate, official, purpose, timing, input }) {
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
    row.cur = typeof estimate.currency === 'string' && estimate.currency ? estimate.currency : 'USD';
    if (Number.isFinite(official) && official >= 0) row.oc = official;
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
    const phases = timing.phases;
    if (phases && typeof phases === 'object') {
      const sg = [ms(phases.reasoning) ?? 0, ms(phases.text) ?? 0, ms(phases.toolArgs) ?? 0];
      // Only phases that fit in the call after its first output are believed.
      if (row.ft !== undefined && sg[0] + sg[1] + sg[2] <= total - row.ft) row.sg = sg;
    }
  }
  const reasoning = count(usage?.reasoningTokens);
  if (reasoning) row.rk = reasoning;
  const parts = breakdownOf(input);
  if (parts) {
    row.b = parts;
    // The input part of the estimate, kept only beside a breakdown: the one thing that reads it.
    const inputCost = estimate?.inputCost;
    if (row.c !== undefined && Number.isFinite(inputCost) && inputCost >= 0 && inputCost <= row.c) row.ic = inputCost;
  }
  return row;
}

/** Whole positive counts of the known input classes only, or undefined when there are none. */
function breakdownOf(input) {
  if (!input || typeof input !== 'object') return undefined;
  let parts;
  for (const key of INPUT_PARTS) {
    const value = count(input[key]);
    if (value) (parts ??= {})[key] = value;
  }
  return parts;
}

const validRow = (row) => row && typeof row === 'object' && Number.isFinite(row.t) && typeof row.m === 'string';

/** Calls kept in memory that could not be written yet; past this the oldest are dropped and counted as lost. */
export const UNWRITTEN_MAX = 1000;
/** The current file becomes an archive once its oldest row is this old, or it holds this many rows. */
const ROTATE_DAYS = 7;
const ROTATE_ROWS = 10_000;
/** What identifies a version of a file: same inode, size and change time. */
const signature = (stat) => `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
/** Insert keeping oldest first; a call that started earlier can end later. */
const insertByTime = (list, row) => {
  let at = list.length;
  while (at > 0 && list[at - 1].t > row.t) at -= 1;
  list.splice(at, 0, row);
};
const gone = (error) => error?.code === 'ENOENT';

/** How long to wait before a lone unfinished line is looked at again. */
const TAIL_WAIT_MS = 30;

/** The rows in a file's text; a line that is not one is skipped. */
function parseRows(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); if (validRow(row)) rows.push(row); } catch { /* not a row */ }
  }
  return rows;
}

export class UsageLog {
  /**
   * @param options.file - the current JSON Lines file; archives sit beside it.
   * @param options.now - clock, for tests.
   * @param options.onError - told about a write, read or delete that failed; recording never throws.
   * @param options.rotateRows - rows after which the current file becomes an archive (tests).
   * @param options.rotateDays - age of its oldest row after which it does.
   */
  constructor({ file, now = Date.now, retentionDays = USAGE_RETENTION_DAYS, maxRows = USAGE_MAX_ROWS, onError = () => {}, rotateRows = ROTATE_ROWS, rotateDays = ROTATE_DAYS }) {
    this.file = file;
    this.dir = path.dirname(file);
    // The current file's name, and the stem its archives are named after (`<stem>.<stamp>.jsonl`).
    this.current = path.basename(file);
    this.stem = this.current.replace(/\.jsonl$/, '');
    this.now = now;
    this.retentionMs = retentionDays * DAY_MS;
    this.maxRows = maxRows;
    this.rotateRows = rotateRows;
    this.rotateMs = rotateDays * DAY_MS;
    this.onError = onError;
    // Per file name: { signature, rows, damaged, at (last written) }.
    this.files = new Map();
    // Calls recorded here and not on disk yet: { row, gen, failed }.
    this.pending = [];
    // Calls dropped from `pending` past UNWRITTEN_MAX.
    this.lost = 0;
    // Bumped by clear(): a write only takes calls of its own generation, read when it is asked for, never when it runs.
    this.gen = 0;
    // Calls pushed out of `pending` past UNWRITTEN_MAX (counted in `lost`) that a write may still take.
    this.dropped = new WeakSet();
    this.list = [];
    // Whether the last look at the files failed, or found one with nothing readable in it: `list` may then lack calls that were made.
    this.unread = false;
    this.work = Promise.resolve();
  }

  /** Run `task` after everything asked for before; the returned promise carries its outcome. */
  queue(task) {
    const run = this.work.then(task);
    this.work = run.catch((error) => this.onError(error));
    return run;
  }

  /** Calls recorded here that could not be written to disk (still in memory, or dropped). */
  unwritten() { return this.pending.filter((p) => p.failed).length + this.lost; }

  /** The archives and the current file, by name. */
  async names() {
    let entries;
    try { entries = await fs.promises.readdir(this.dir); } catch (error) { if (gone(error)) return []; throw error; }
    const archive = new RegExp(`^${this.stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+-\\d+-[a-z0-9]+\\.jsonl$`);
    return entries.filter((name) => name === this.current || archive.test(name));
  }

  /** Read again every file that changed since the last look; forget those gone. */
  async refresh() {
    const names = await this.names();
    for (const name of [...this.files.keys()]) if (!names.includes(name)) this.files.delete(name);
    for (const name of names) {
      const file = path.join(this.dir, name);
      let stat;
      try { stat = await fs.promises.stat(file); } catch (error) { if (gone(error)) { this.files.delete(name); continue; } throw error; }
      const sig = signature(stat);
      if (this.files.get(name)?.signature === sig) continue;
      let text;
      try {
        text = await fs.promises.readFile(file, 'utf8');
        // Nothing but a line without its end may be the first call being written: looked at once more.
        if (!parseRows(text).length && text.trim() && !text.endsWith('\n')) {
          await new Promise((done) => { setTimeout(done, TAIL_WAIT_MS); });
          text = await fs.promises.readFile(file, 'utf8');
        }
      } catch (error) { if (gone(error)) { this.files.delete(name); continue; } throw error; }
      const rows = parseRows(text);
      // Beside good rows, a broken line is a call being written or cut short. A file with text and no row at all is
      // damaged: it held calls nobody can read any more. An empty one held none.
      const damaged = !rows.length && text.trim() !== '';
      // Changed while it was read: read again next time.
      this.files.set(name, { signature: Buffer.byteLength(text) === stat.size ? sig : undefined, rows: byTime(rows), damaged, at: stat.mtimeMs });
    }
    const all = [];
    for (const { rows } of this.files.values()) all.push(...rows);
    for (const { row } of this.pending) all.push(row);
    this.list = this.kept(byTime(all));
  }

  /** Whether a file that may hold calls inside retention cannot be read at all; what it held is unknown until then. */
  damaged() {
    return [...this.files.values()].some((f) => f.damaged && f.at >= this.now() - this.retentionMs);
  }

  /** Rows inside retention and the cap, newest kept. */
  kept(rows) {
    const floor = this.now() - this.retentionMs;
    const recent = rows.filter((row) => row.t >= floor);
    return recent.length > this.maxRows ? recent.slice(recent.length - this.maxRows) : recent;
  }

  /**
   * Write this generation's calls not yet on disk, one write each. One that
   * fails stays in memory and is tried again later; those after it wait too.
   */
  async write(gen) {
    const batch = this.pending.filter((p) => p.gen === gen);
    if (!batch.length) return;
    let handle;
    try {
      await fs.promises.mkdir(this.dir, { recursive: true });
      handle = await fs.promises.open(this.file, 'a', 0o600);
      for (const entry of batch) {
        const bytes = Buffer.from(`\n${JSON.stringify(entry.row)}\n`);
        let at = 0;
        try {
          while (at < bytes.length) {
            const { bytesWritten } = await handle.write(bytes, at, bytes.length - at);
            if (!(bytesWritten > 0)) throw Object.assign(new Error(`${this.file}: nothing written`), { code: 'SHORT_WRITE' });
            at += bytesWritten;
          }
        } finally {
          // The JSON is whole on disk (only the last newline may be missing): written, not to be written again.
          if (at >= bytes.length - 1) {
            const index = this.pending.indexOf(entry);
            // Pushed out of the queue (UNWRITTEN_MAX) while this write took it: written after all, so not lost.
            if (index >= 0) this.pending.splice(index, 1); else if (this.dropped.has(entry)) { this.dropped.delete(entry); this.lost -= 1; }
          }
        }
      }
    } catch (error) {
      for (const entry of batch) if (this.pending.includes(entry)) entry.failed = true;
      this.onError(error);
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  /**
   * Turn the current file into an archive when it is old or long enough, and
   * delete archives whose every row is past retention or behind the newest
   * maxRows. Each step is one rename or unlink; one that fails is tried at the next look.
   */
  async maintain() {
    const all = [...this.files.values()].flatMap((f) => f.rows);
    if (!all.length) return;
    byTime(all);
    const floor = Math.max(this.now() - this.retentionMs, all.length > this.maxRows ? all[all.length - this.maxRows].t : -Infinity);
    for (const [name, { rows, damaged, at }] of this.files) {
      const file = path.join(this.dir, name);
      try {
        if (name === this.current) {
          if (rows.length && (rows.length >= this.rotateRows || this.now() - rows[0].t >= this.rotateMs)) {
            await fs.promises.rename(file, path.join(this.dir, `${this.stem}.${Math.round(this.now())}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.jsonl`));
          }
        } else if (damaged ? at < this.now() - this.retentionMs : !rows.length || rows[rows.length - 1].t < floor) {
          await fs.promises.unlink(file);
        }
      } catch (error) { if (!gone(error)) this.onError(error); }
    }
  }

  /** Read the files once; later calls share the first read. */
  load() {
    this.loaded ??= this.queue(() => this.refresh()).catch(() => {});
    return this.loaded;
  }

  /** Keep one finished call. Never throws; the write happens in the background. */
  record(row) {
    if (!validRow(row)) return;
    insertByTime(this.list, row);
    this.pending.push({ row, gen: this.gen, failed: false });
    if (this.pending.length > UNWRITTEN_MAX) {
      const dropped = this.pending.splice(0, this.pending.length - UNWRITTEN_MAX);
      for (const entry of dropped) this.dropped.add(entry);
      this.lost += dropped.length;
    }
    const gen = this.gen;
    void this.queue(() => this.write(gen)).catch(() => {});
  }

  /**
   * Every kept row, oldest first: the files as they are now, and this
   * process's calls not on disk yet. Calls that could not be written are tried again first.
   */
  async rows() {
    // The generation when this read is asked for (before any await): a clear asked for after it must not
    // have its later calls written here, to be deleted with the rest.
    const gen = this.gen;
    await this.load();
    await this.queue(async () => {
      await this.write(gen);
      await this.refresh();
      this.unread = this.damaged();
      await this.maintain();
    }).catch(() => { this.unread = true; });
    return this.list;
  }

  /**
   * Forget every call, on disk too: the current file and every archive.
   * Rejects when one of them could not be deleted; what is left stays shown.
   * Calls recorded after this is asked are kept and written to a new file.
   */
  clear() {
    const gen = (this.gen += 1);
    return this.queue(async () => {
      const failures = [];
      // Listed again after deleting: another process may have just turned the current file into an archive.
      for (let round = 0; round < 5 && !failures.length; round += 1) {
        const names = await this.names();
        if (!names.length) break;
        for (const name of names) {
          try { await fs.promises.unlink(path.join(this.dir, name)); } catch (error) { if (!gone(error)) failures.push(error); }
        }
      }
      if (failures.length) {
        // Not cleared: this process's earlier calls not yet written stay, to be written as before.
        for (const entry of this.pending) if (entry.gen < gen) entry.gen = gen;
        await this.refresh().catch(() => {});
        throw failures[0];
      }
      this.pending = this.pending.filter((p) => p.gen >= gen);
      this.lost = 0;
      this.files.clear();
      this.list = this.pending.map((p) => p.row);
    });
  }

  /** Wait for the writes, reads and deletes asked for so far (tests and shutdown). */
  settled() { return this.work; }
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

const wholeMs = (value) => Number.isInteger(value) && value >= 0;

/**
 * A row's phases as read back, or undefined when they do not hold: three whole
 * non-negative ms (thinking, text, tool arguments) that fit in the call after
 * its first output. Only this field is dropped; the rest of the row counts.
 */
export function phasesIn(row) {
  const { sg, d, ft } = row;
  if (!Array.isArray(sg) || sg.length !== 3 || !sg.every(wholeMs) || !wholeMs(d) || !wholeMs(ft) || ft > d) return undefined;
  return ft + sg[0] + sg[1] + sg[2] <= d ? sg : undefined;
}

/**
 * Where the response time of calls that ended normally went, summed over the
 * rows that carry phases ({@link phasesIn}): waiting for the first output,
 * thinking, text, tool arguments, and the rest (after the last output, and gaps
 * the stream does not attribute). Tool runs happen in DSH between calls and
 * are not in it. `reasoningTokens`: the thinking tokens the API reported over
 * these same calls, so the two figures speak of one sample.
 */
export function phasesOf(rows) {
  const sum = { calls: 0, total: 0, wait: 0, reasoning: 0, text: 0, toolArgs: 0, other: 0, reasoningTokens: { calls: 0, tokens: 0 } };
  for (const row of rows) {
    const sg = row.x ? undefined : phasesIn(row);
    if (!sg) continue;
    const [reasoning, text, toolArgs] = sg;
    sum.calls += 1;
    sum.total += row.d;
    sum.wait += row.ft;
    sum.reasoning += reasoning;
    sum.text += text;
    sum.toolArgs += toolArgs;
    sum.other += row.d - row.ft - reasoning - text - toolArgs;
    if (Number.isInteger(row.rk) && row.rk > 0) { sum.reasoningTokens.calls += 1; sum.reasoningTokens.tokens += row.rk; }
  }
  return sum;
}

const INPUT_SET = new Set(INPUT_PARTS);

/**
 * A row's breakdown as read back, and its estimated total, or undefined when
 * it does not hold: an object of known classes only, each a whole positive count.
 */
export function partsIn(row) {
  const parts = row.b;
  if (!parts || typeof parts !== 'object' || Array.isArray(parts)) return undefined;
  let estimate = 0;
  for (const key in parts) {
    if (!INPUT_SET.has(key)) return undefined;
    const value = parts[key];
    if (!Number.isSafeInteger(value) || value <= 0 || value > PARTS_MAX) return undefined;
    estimate += value;
  }
  return estimate > 0 && estimate <= PARTS_MAX ? { parts, estimate } : undefined;
}

// More estimated tokens than one call can have (lib/breakdown.js stops far below): a breakdown past it is not one.
const PARTS_MAX = 1_000_000_000;
const tokenCount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A row's stored input cost in the page's `currency`, or undefined: none, another currency, or one that does not hold. */
const inputCostIn = (row, currency) => {
  const { ic, c } = row;
  if (!Number.isFinite(ic) || ic < 0 || !savedEstimate(row) || ic > c) return undefined;
  if (currency ? row.cur !== currency : false) return undefined;
  return ic;
};

/**
 * Where the input of the rows with a breakdown went: each call's real input
 * tokens (input + cache read + cache write) spread over its classes in
 * proportion to their estimates; and the input cost stored with the call when
 * it was made (`ic`, in the page's `currency`; never priced again) spread the
 * same way, over the `costCalls` that have one.
 * `costUnits` is the stored input costs added in fixed point ({@link COMPARE_UNITS}),
 * the total the page shows whatever the split; `otherCurrency` counts calls
 * whose estimate is in another currency than the page's. `uncovered` counts
 * calls with input but no (valid) breakdown; calls without input, or whose
 * token counts are not counts, are in neither. Cache reads are given for these calls as a whole:
 * which class they hit is not known.
 */
export function inputsOf(entries, currency) {
  const out = { calls: 0, uncovered: 0, since: undefined, input: 0, cacheRead: 0, cacheWrite: 0, costCalls: 0, costUnits: 0, otherCurrency: 0, cost: {}, tokens: {} };
  for (const { row } of entries) {
    if (!tokenCount(row.i) || !tokenCount(row.o) || !tokenCount(row.cr) || !tokenCount(row.cw)) continue;
    const input = row.i + row.cr + row.cw;
    if (!(input > 0)) continue;
    const read = partsIn(row);
    if (!read) { out.uncovered += 1; continue; }
    const { parts, estimate } = read;
    out.calls += 1;
    if (out.since === undefined || row.t < out.since) out.since = row.t;
    out.input += input;
    out.cacheRead += row.cr;
    out.cacheWrite += row.cw;
    const cost = inputCostIn(row, currency);
    if (cost !== undefined) { out.costCalls += 1; out.costUnits += compareUnits(cost); }
    else if (savedEstimate(row) && otherCurrency(row, currency)) out.otherCurrency += 1;
    for (const key of INPUT_PARTS) {
      if (!(parts[key] > 0)) continue;
      const share = parts[key] / estimate;
      out.tokens[key] = (out.tokens[key] ?? 0) + input * share;
      // Weights for spreading the total over the classes, not amounts to add up.
      if (cost !== undefined) out.cost[key] = (out.cost[key] ?? 0) + cost * share;
    }
  }
  return out;
}

/**
 * A row's estimate: the one saved with the call, unless it was made the 0.6.0
 * way for a peak hour; else the call priced now (`priced`, from the summary's
 * `price`), or undefined when it has no price. One saved in another currency
 * than the page's (`currency`) is not one: two currencies are never added.
 */
export function rowCost(row, priced, currency) {
  if (savedEstimate(row)) return otherCurrency(row, currency) ? undefined : row.c;
  return priced?.cost;
}

/** Whether a row's estimate is in a currency other than `currency` (rows from before 0.10 name none: the site's). */
const otherCurrency = (row, currency) => Boolean(currency && row.cur && row.cur !== currency);

/**
 * Money in the fixed-point units every saving against official prices is added
 * in (10⁻⁸ of the currency): the totals, each session and the session tab's
 * turns add the same rounded amounts, so a net zero is exactly zero and a real
 * difference of a millionth is still one.
 */
export const COMPARE_UNITS = 1e8;
export const compareUnits = (amount) => Math.round(amount * COMPARE_UNITS);

/**
 * The official cost a row was compared at, or undefined when it is not
 * compared: it was made before 0.10 or could not be compared then (no `oc`),
 * it has no valid saved estimate, or its estimate is in another currency.
 */
export function comparedAt(row, currency) {
  return savedEstimate(row) && Number.isFinite(row.oc) && !otherCurrency(row, currency) && (!currency || row.cur === currency) ? row.oc : undefined;
}

/**
 * Whether a row carries a valid estimate saved with the call (not one made the
 * 0.6.0 way for a peak hour). Only such a call is compared with official
 * prices, in the totals, per session and one by one alike: one priced after
 * the fact (it ended before prices were read) still counts in the cost.
 */
export function savedEstimate(row) {
  return Number.isFinite(row.c) && !(row.peak && row.pv !== PEAK_PRICING);
}

/**
 * One row as the session tab reads it: what it used, when, how it ended and its estimate;
 * `official`, the official cost it was compared at when made ({@link comparedAt}), for the tab's turn by turn saving.
 * @param currency - the page's currency; a row priced in another has no cost here.
 */
export function callOf(row, priced, currency) {
  const page = typeof currency === 'string' ? currency : undefined;
  const cost = rowCost(row, priced, page);
  const official = comparedAt(row, page);
  return {
    time: row.t, model: row.m, ...(row.p ? { purpose: row.p } : {}),
    input: row.i, output: row.o, cacheRead: row.cr, cacheWrite: row.cw,
    cost,
    ...(official !== undefined ? { official } : {}),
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
 * @param options.currency - the page's currency: rows saved in another are not added (none given: every row counts).
 *   The saving against official prices reads the rows alone ({@link comparedAt}); nothing priced now enters it.
 */
export function summarize(rows, { now = Date.now(), range = '7d', from, to, price = () => undefined, currency, retentionDays = USAGE_RETENTION_DAYS } = {}) {
  const pick = RANGES.includes(range) ? range : '7d';
  const custom = pick === 'custom' ? customRange(from, to, now, retentionDays) : undefined;
  const floor = custom ? custom.start : { today: startOfDay(now), '7d': startOfDay(now, 6), '30d': startOfDay(now, 29), all: -Infinity }[pick];
  const ceiling = custom ? custom.end : Infinity;
  // One day shows by the hour.
  const hourly = pick === 'today' || (custom && custom.from === custom.to);
  const sum = { ...blank(), saved: 0, cacheCalls: 0, savedUnknown: 0 };
  // `unpriced`: calls in the rule whose extra cannot be worked out (no price now, nor a usable saved one).
  const rules = { tier: { calls: 0, extra: 0, unpriced: 0 }, peak: { calls: 0, extra: 0, unpriced: 0 } };
  // Against vendors' own prices: only calls compared when they were made count, in fixed-point units.
  const vsOfficial = { calls: 0, uncounted: 0, official: 0, cost: 0, units: 0 };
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
    const cost = rowCost(row, priced, currency);
    const cell = activity.get(dayOf(row.t));
    if (cell) { cell.calls += 1; cell.tokens += row.i + row.o + row.cr + row.cw; }
    if (row.t < floor || row.t >= ceiling) continue;
    inRange.push({ row, cost, priced });
    add(sum, row, cost);
    if (priced?.saved) sum.saved += priced.saved;
    // A saving needs the current price (cache price against input price); a saved estimate alone does not give it.
    if (row.cr > 0) { sum.cacheCalls += 1; if (!priced) sum.savedUnknown += 1; }
    const vendor = comparedAt(row, currency);
    const key = row.s ?? '';
    const session = sessions.get(key) ?? sessions.set(key, { ...blank(), last: 0, vs: { calls: 0, uncounted: 0, official: 0, cost: 0, units: 0 } }).get(key);
    // The whole range and each session alike, so the session tab and the usage page give one figure.
    for (const to of [vsOfficial, session.vs]) {
      if (vendor === undefined) to.uncounted += 1;
      else { to.calls += 1; to.official += vendor; to.cost += cost; to.units += compareUnits(vendor) - compareUnits(cost); }
    }
    for (const kind of ['tier', 'peak']) {
      if (!row[kind]) continue;
      rules[kind].calls += 1;
      if (cost !== undefined && priced?.base !== undefined) rules[kind].extra += Math.max(0, cost - priced.base) / (row.tier && row.peak ? 2 : 1);
      else rules[kind].unpriced += 1;
    }
    const bucket = series.get(hourly ? startOfHour(row.t) : startOfDay(row.t));
    if (bucket) add(bucket, row, cost);
    add(models.get(row.m) ?? models.set(row.m, blank()).get(row.m), row, cost);
    add(session, row, cost);
    session.last = Math.max(session.last, row.t);
  }
  const byModel = [...models].map(([model, s]) => finish({ model, ...s }))
    .sort((a, b) => (b.cost - a.cost) || (b.tokens - a.tokens) || a.model.localeCompare(b.model));
  const saving = ({ units, ...vs }) => ({ ...vs, saved: units / COMPARE_UNITS });
  const bySession = [...sessions].map(([id, { vs, ...s }]) => finish({ sessionId: id || undefined, ...s, vsOfficial: saving(vs) })).sort((a, b) => b.last - a.last);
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
    ...(currency ? { currency } : {}),
    ...(custom ? { from: custom.from, to: custom.to } : {}),
    bounds: rangeBounds(now, retentionDays),
    total: { ...finish(sum), sessions: [...sessions.keys()].filter(Boolean).length },
    rules,
    vsOfficial: saving(vsOfficial),
    byModel,
    shareBy: sum.cost > 0 ? 'cost' : 'tokens',
    timing: { ...timing, untimed: ranged.length - timing.calls, phases: phasesOf(ranged) },
    // Where the input went; its money is the input part of each call's estimate, stored when it was made.
    inputs: inputsOf(inRange, currency),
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
