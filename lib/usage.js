/**
 * The plugin's own record of ModelGo calls, for the "ModelGo usage" page.
 *
 * DSH keeps no spend anywhere (its `TokenUsage` has no cost field), so the
 * adapter writes one line per finished call here: when it started, the session
 * id, the model, the token counts the API returned and the estimate at list
 * price. Nothing of the conversation and no key is written.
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

/**
 * One stored line from a finished call. Fields are short: the file holds tens
 * of thousands of them.
 * @param call - { time, sessionId, model, usage, estimate, purpose }
 */
export function usageRow({ time, sessionId, model, usage, estimate, purpose }) {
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
  return row;
}

const validRow = (row) => row && typeof row === 'object' && Number.isFinite(row.t) && typeof row.m === 'string';

export class UsageLog {
  /**
   * @param options.file - the JSON Lines file.
   * @param options.now - clock, for tests.
   * @param options.onError - told about a write or read that failed; recording never throws.
   */
  constructor({ file, now = Date.now, retentionDays = USAGE_RETENTION_DAYS, maxRows = USAGE_MAX_ROWS, onError = () => {} }) {
    this.file = file;
    this.now = now;
    this.retentionMs = retentionDays * DAY_MS;
    this.maxRows = maxRows;
    this.onError = onError;
    this.list = [];
    // Rows not yet on disk; a rewrite writes them too and empties this.
    this.pending = [];
    this.writes = Promise.resolve();
    this.loaded = undefined;
  }

  /** Read the file once; later calls share the first read. */
  load() {
    this.loaded ??= (async () => {
      let text = '';
      try { text = await fs.promises.readFile(this.file, 'utf8'); } catch (error) { if (error?.code !== 'ENOENT') this.onError(error); return; }
      const rows = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try { const row = JSON.parse(line); if (validRow(row)) rows.push(row); } catch { /* a torn last line */ }
      }
      // Records made before the read finished are newer than the file.
      this.list = [...rows, ...this.list];
      if (this.trim() || rows.length !== text.split('\n').filter((l) => l.trim()).length) await this.rewrite();
    })();
    return this.loaded;
  }

  /** Drop what is past retention or over the cap. @returns whether anything was dropped. */
  trim() {
    const before = this.list.length;
    const floor = this.now() - this.retentionMs;
    let rows = this.list.filter((row) => row.t >= floor);
    if (rows.length > this.maxRows) rows = rows.slice(rows.length - this.maxRows);
    this.list = rows;
    return rows.length !== before;
  }

  queue(work) {
    this.writes = this.writes.then(work).catch((error) => this.onError(error));
    return this.writes;
  }

  rewrite() {
    return this.queue(async () => {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      this.pending = [];
      const temp = `${this.file}.${process.pid}.tmp`;
      await fs.promises.writeFile(temp, this.list.map((row) => `${JSON.stringify(row)}\n`).join(''), { mode: 0o600 });
      await fs.promises.rename(temp, this.file);
    });
  }

  /** Keep one finished call. Never throws; the write happens in the background. */
  record(row) {
    if (!validRow(row)) return;
    this.list.push(row);
    this.pending.push(row);
    if (this.list.length > this.maxRows * 1.1) { this.trim(); void this.load().then(() => this.rewrite()); return; }
    void this.load().then(() => this.queue(async () => {
      const batch = this.pending.splice(0);
      if (!batch.length) return;
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.appendFile(this.file, batch.map((r) => `${JSON.stringify(r)}\n`).join(''), { mode: 0o600 });
    }));
  }

  /** Every kept row, oldest first, after the file has been read. */
  async rows() {
    await this.load();
    if (this.trim()) await this.rewrite();
    return this.list;
  }

  /** Forget every call, on disk too. */
  async clear() {
    await this.load();
    this.list = [];
    this.pending = [];
    await this.queue(() => fs.promises.rm(this.file, { force: true }));
  }

  /** Wait for pending writes (tests and shutdown). */
  settled() { return this.writes; }
}

/** Local calendar day of a time, `YYYY-MM-DD`. */
export function dayOf(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const startOfDay = (time, back = 0) => { const d = new Date(time); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const startOfHour = (time) => { const d = new Date(time); d.setMinutes(0, 0, 0); return d.getTime(); };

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

export const RANGES = ['today', '7d', '30d', 'all'];
/** Weeks in the activity grid. */
export const ACTIVITY_WEEKS = 13;

/**
 * What the usage page shows, worked out from the rows.
 * @param rows - kept rows, oldest first.
 * @param options.range - one of {@link RANGES}.
 * @param options.price - (row) => { cost, base, saved } | undefined at the current list
 *   prices: the call's estimate, what it would cost at the model's base price
 *   (no band, no peak), and what its cache reads saved against the input price.
 */
export function summarize(rows, { now = Date.now(), range = '7d', price = () => undefined, retentionDays = USAGE_RETENTION_DAYS } = {}) {
  const pick = RANGES.includes(range) ? range : '7d';
  const floor = { today: startOfDay(now), '7d': startOfDay(now, 6), '30d': startOfDay(now, 29), all: -Infinity }[pick];
  const sum = { ...blank(), saved: 0 };
  const rules = { tier: { calls: 0, extra: 0 }, peak: { calls: 0, extra: 0 } };
  const models = new Map();
  const sessions = new Map();
  const inRange = [];
  // The usage chart: hours of today, or days of the range (all: since the first kept call).
  const first = rows.length ? rows[0].t : now;
  const series = new Map();
  if (pick === 'today') {
    for (let h = 0; h < 24; h += 1) { const t = startOfDay(now) + h * 3600_000; series.set(t, { start: t, ...blank() }); }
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
    const cost = Number.isFinite(row.c) && !(row.peak && row.pv !== PEAK_PRICING) ? row.c : priced?.cost;
    const cell = activity.get(dayOf(row.t));
    if (cell) { cell.calls += 1; cell.tokens += row.i + row.o + row.cr + row.cw; }
    if (row.t < floor) continue;
    inRange.push({ row, cost });
    add(sum, row, cost);
    if (priced?.saved) sum.saved += priced.saved;
    for (const kind of ['tier', 'peak']) {
      if (!row[kind]) continue;
      rules[kind].calls += 1;
      if (cost !== undefined && priced?.base !== undefined) rules[kind].extra += Math.max(0, cost - priced.base) / (row.tier && row.peak ? 2 : 1);
    }
    const bucket = series.get(pick === 'today' ? startOfHour(row.t) : startOfDay(row.t));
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
  }));
  return {
    range: pick,
    total: { ...finish(sum), sessions: [...sessions.keys()].filter(Boolean).length },
    rules,
    byModel,
    shareBy: sum.cost > 0 ? 'cost' : 'tokens',
    series: { unit: pick === 'today' ? 'hour' : 'day', points: [...series.values()].map(finish) },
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
