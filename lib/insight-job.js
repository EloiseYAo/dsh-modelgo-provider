/**
 * One session's log folded into its kept summary (lib/insight-fold.js), and the
 * file that summary is kept in. Run in a worker thread (lib/insight-worker.js)
 * so a large log does not hold up DSH; in place where there are no workers.
 *
 * A kept file is two lines of JSON: what the page's summary reads, then what
 * only going on reading needs. Both hold counts, times, ids and names; the
 * only paths in them are the session's folder and its log's.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { CONTEXT_PARTS, DAY_COUNTS, Fold, FOLD_VERSION, OUTPUT_PARTS, TIME_AHEAD_MS, TIME_FLOOR, TIME_PARTS, brief } from './insight-fold.js';
import { readLog } from './insight-log.js';
import { TextReader } from './insight-text.js';
import { NO_FIGURE, comparer } from './insight-price.js';

const FORMAT = 1;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const amounts = (value) => isObject(value) && Object.values(value).every((n) => Number.isFinite(n) && n >= 0);
const each = (value, test) => isObject(value) && Object.values(value).every(test);
const PARTS = new Set([...CONTEXT_PARTS, ...OUTPUT_PARTS]);
const soundHour = ([key, b]) => {
  let at;
  try { at = JSON.parse(key); } catch { return false; }
  return Array.isArray(at) && at.length === 3 && at[0] >= TIME_FLOOR - TIME_AHEAD_MS && at[0] < 8.64e15 && typeof at[1] === 'string' && typeof at[2] === 'string'
    && isObject(b) && ['n', 'i', 'o', 'cr', 'cw'].every((k) => Number.isFinite(b[k]) && b[k] >= 0)
    && amounts(b.parts) && Object.keys(b.parts).every((k) => PARTS.has(k)) && amounts(b.none) && Object.keys(b.none).every((k) => NO_FIGURE.includes(k))
    && each(b.money, (m) => ['n', 'oc', 'mg'].every((k) => Number.isFinite(m?.[k]))) && (typeof b.id === 'string' || !Object.keys(b.money).length);
};
const soundDay = ([day, d]) => /^\d{4}-\d\d-\d\d$/.test(day) && isObject(d) && DAY_COUNTS.every((k) => Number.isFinite(d[k]))
  && isObject(d.time) && TIME_PARTS.every((k) => Number.isFinite(d.time[k]))
  && ['tools', 'skills', 'programs'].every((k) => each(d[k], (t) => ['n', 'bad', 'ms', 'last'].every((key) => Number.isFinite(t?.[key]))));
const soundCall = (call) => Array.isArray(call) && typeof call[0] === 'string' && call.length >= 7 && call.slice(1).every(Number.isFinite);
/** Whether a kept summary holds what the page's figures are worked out from: one odd value would otherwise fail the whole page. */
const soundSum = (sum) => isObject(sum) && isObject(sum.head) && isObject(sum.hours) && isObject(sum.days) && Array.isArray(sum.calls) && sum.calls.every(soundCall) && amounts(sum.context) && (sum.tasks === undefined || isObject(sum.tasks))
  && Object.entries(sum.hours).every(soundHour) && Object.entries(sum.days).every(soundDay);

/** The first line of a kept file, or undefined when it is not one this version wrote: `{ id, key, sum }`. */
export function parseKept(text) {
  const nl = text.indexOf('\n');
  if (nl === -1) return undefined;
  try {
    const kept = JSON.parse(text.slice(0, nl));
    return kept?.format === FORMAT && kept.fold === FOLD_VERSION && typeof kept.id === 'string' && isObject(kept.key) && soundSum(kept.sum) ? { id: kept.id, key: kept.key, sum: kept.sum } : undefined;
  } catch { return undefined; }
}

async function resume(file) {
  try {
    const text = await fs.readFile(file, 'utf8');
    const kept = parseKept(text);
    if (!kept) return undefined;
    const { context: _worked, ...sum } = kept.sum;
    return { key: kept.key, state: { ...JSON.parse(text.slice(text.indexOf('\n') + 1)), ...sum } };
  } catch { return undefined; }
}

/** Write a session's summary: whole or not at all. */
export async function keep(file, id, key, fold) {
  const sum = brief(fold);
  const rest = Object.fromEntries(Object.entries(fold.state()).filter(([name]) => !Object.hasOwn(sum, name)));
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify({ format: FORMAT, fold: FOLD_VERSION, id, key, sum })}\n${JSON.stringify(rest)}\n`, { mode: 0o600 });
  await fs.rename(tmp, file);
  return sum;
}

/** Go on from the kept state while `same(key)` says it is of this log; else from the start. */
export async function startFold(job, same) {
  const kept = job.lists ? undefined : await resume(job.kept);
  const on = kept && same(kept.key) ? kept : undefined;
  return { key: on?.key, make: (state) => new Fold({ state, compare: comparer(job.readings), ownProviders: job.own, detail: job.lists }), state: on?.state };
}

/** Read some of a log's own text for the page (lib/insight-text.js). It goes back to whoever asked; nothing is written. */
async function textsOf(job, options) {
  const reader = new TextReader(job.texts);
  const read = await readLog(job.file, { offset: 0, onLine: (line) => reader.take(line), budget: job.budget, ...options });
  return reader.answer(read.more);
}

/**
 * Read what a log file has new.
 * @param job - `{ id, file, kept, readings, own, budget, lists }`: the log, where its summary is kept, the
 *   price readings, ModelGo's own routes, ms to spend, and whether the session's lists are wanted (then all of
 *   it is read again, and nothing is written). With `texts`, only {@link textsOf}.
 * @returns `{ sum, key, more, lists? }`: `key` says which log and how far; `more`, that the budget ran out first.
 */
export async function foldFile(job, { pause, signal, unzip } = {}) {
  if (job.texts) return textsOf(job, { pause, signal, unzip });
  const stat = await fs.stat(job.file);
  const start = await startFold(job, (key) => key.file === job.file && key.ino === stat.ino && key.offset <= stat.size);
  const run = async (state, from, bad) => {
    const fold = start.make(state);
    const read = await readLog(job.file, { offset: from, onLine: (line) => fold.take(line), pause, signal, unzip, budget: job.budget });
    return { fold, read, bad: bad + read.bad };
  };
  let done;
  try { done = await run(start.state, start.state ? start.key.offset : 0, start.state ? start.key.bad : 0); } catch (error) {
    // The log was rewritten, or what was kept does not hold: from the start. An error of reading itself comes again there.
    if (!start.state) throw error;
    done = await run(undefined, 0, 0);
  }
  const { fold, read, bad } = done;
  const key = { file: job.file, ino: stat.ino, size: read.more ? -1 : read.size, offset: read.offset, bad };
  if (job.lists) return { sum: brief(fold), key, more: read.more, lists: fold.lists() };
  return { sum: await keep(job.kept, job.id, key, fold), key, more: read.more };
}
