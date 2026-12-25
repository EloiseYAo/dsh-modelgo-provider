/**
 * What a call made elsewhere would have cost on ModelGo, against the vendor's
 * official price, for the Insight page.
 *
 * Only models whose official price was checked have a figure: the ones
 * `data/official-prices.json` ships (lib/official.js `officialOnly`), by the
 * rules the usage page already compares ModelGo's own calls with
 * ({@link officialAtCall}). Every other model has none, and is counted as
 * such. The two sides are the vendor's official price and ModelGo's price for
 * the same tokens; what the user really paid (a plan, another reseller) is not
 * known, and the page says so.
 *
 * A call is compared at the prices of the time it was made. The catalog has no
 * history, so this plugin keeps its own while Insight is on: each time the
 * catalog is read, the prices of the checked models are kept with the time
 * ({@link PriceHistory}). It is read when something else needs it (the Models
 * page, a call), and from time to time once the Insight tab has been opened. A reading holds until the next one, or a day
 * after it was last seen to be so. A call outside every reading (made before
 * the plugin was there, or while DSH was not reading prices) has no price of
 * its time and gets no figure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { compareUnits } from './usage.js';
import { officialAtCall, officialFor, officialOnly } from './official.js';
import { estimateCall } from './pricing.js';

/** How long after it was last read a price still counts as the price of the time. */
export const PRICE_GRACE_MS = 24 * 60 * 60 * 1000;
/** Readings older than this are dropped. */
export const PRICE_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const FORMAT = 1;

/** Why a call has no figure: its model is not a checked one, its time has no price, it used something the two sides do not both price, it reported no tokens (lib/insight-fold.js), or it ran on the user's own machine (lib/insight-provider.js). */
export const NO_FIGURE = ['model', 'time', 'rule', 'empty', 'local'];

const DATED = /[-@](?:20\d{6}|20\d{2}-\d{2}-\d{2})$/;
/** A model id as providers spell it, brought to one spelling: no route in front, no release date behind, `.` and `-` alike. */
const plain = (id) => String(id ?? '').trim().toLowerCase().split('/').at(-1).replace(DATED, '').replaceAll('.', '-');

/**
 * Tells which of `ids` a provider's model id names: the same id, else the only
 * one spelled the same ({@link plain}). A variant (`:free`, `-fast`) is another
 * model and matches nothing.
 */
export function modelMatcher(ids) {
  const exact = new Set(ids);
  const spelled = new Map();
  for (const id of exact) { const key = plain(id); spelled.set(key, spelled.has(key) ? undefined : id); }
  const memo = new Map();
  return (model) => {
    if (!memo.has(model)) memo.set(model, exact.has(model) ? model : spelled.get(plain(model)));
    return memo.get(model);
  };
}

/** The checked models of a price table, each with ModelGo's price and the official one: `{ id: { p, o } }`. */
export function checkedPrices(table, list) {
  const out = {};
  for (const [id, price] of Object.entries(table?.prices ?? {})) {
    let official;
    try { official = officialOnly(officialFor(id, price, list, { hidden: table.hidden })); } catch { official = undefined; }
    if (official) out[id] = { p: price, o: official };
  }
  return out;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const soundReading = (r) => isObject(r) && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to >= r.from && isObject(r.models)
  && Object.values(r.models).every((m) => isObject(m) && isObject(m.p) && isObject(m.o));

/** The kept readings, oldest first: `{ from, to, models }`, `to` the last time the same prices were read. */
export class PriceHistory {
  constructor({ file, now = Date.now, onError = () => {} }) { this.file = file; this.now = now; this.onError = onError; this.readings = undefined; }

  /** Forget every price and delete the file (the Insight tab was turned off). */
  clear() { this.readings = undefined; fs.rmSync(this.file, { force: true }); }

  load() {
    if (this.readings) return this.readings;
    let saved;
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet, or not readable: starts again */ }
    this.readings = saved?.format === FORMAT && Array.isArray(saved.readings) ? saved.readings.filter(soundReading).sort((a, b) => a.from - b.from) : [];
    return this.readings;
  }

  /**
   * Keep a table just read. The file is read again first: another DSH process may have added to it.
   * A table with no checked model (a failed or foreign list) is not a reading.
   */
  note(table, list) {
    const at = table?.fetchedAt;
    if (!Number.isFinite(at)) return;
    const models = checkedPrices(table, list);
    if (!Object.keys(models).length) return;
    this.readings = undefined;
    const readings = this.load();
    const last = readings.at(-1);
    if (last && at <= last.to) return;
    // The same prices as the last reading, and no gap in between: that reading goes on. After a gap it is a new one.
    if (last && at - last.to <= PRICE_GRACE_MS && JSON.stringify(last.models) === JSON.stringify(models)) last.to = at;
    else readings.push({ from: at, to: at, models });
    const floor = this.now() - PRICE_KEEP_MS;
    while (readings.length && readings[0].to + PRICE_GRACE_MS < floor) readings.shift();
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: FORMAT, readings }), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (error) { this.onError(error); }
  }
}

/**
 * Compares calls with a set of readings.
 * @param readings - {@link PriceHistory}'s, oldest first.
 * @returns `(row) => figure`: row `{ t, m, i, o, cr, cw }`; the figure `{ id, cur, oc, mg }` (the official and
 *   the ModelGo cost, in the fixed-point units of lib/usage.js), or `{ why }`, one of {@link NO_FIGURE}.
 */
export function comparer(readings) {
  const list = Array.isArray(readings) ? readings : [];
  const matchers = new Map();
  const matcher = (reading) => matchers.get(reading) ?? matchers.set(reading, modelMatcher(Object.keys(reading.models))).get(reading);
  // A model no reading knows is not a checked one, whenever the call was made.
  const known = (model) => list.some((reading) => matcher(reading)(model) !== undefined);
  const inForce = (t) => {
    for (let k = list.length - 1; k >= 0; k -= 1) if (list[k].from <= t) return t <= list[k].to + PRICE_GRACE_MS ? list[k] : undefined;
    return undefined;
  };
  return (row) => {
    const reading = inForce(row.t);
    if (!reading) return { why: !list.length || known(row.m) ? 'time' : 'model' };
    const id = matcher(reading)(row.m);
    if (id === undefined) return { why: 'model' };
    const { p, o } = reading.models[id];
    const usage = { inputTokens: row.i, outputTokens: row.o, cacheReadTokens: row.cr, cacheWriteTokens: row.cw };
    let official;
    let own;
    try { official = officialAtCall(p, o, usage, row.t); own = estimateCall(p, usage, row.t).cost; } catch { return { why: 'rule' }; }
    if (!Number.isFinite(official) || !Number.isFinite(own)) return { why: 'rule' };
    return { id, cur: p.currency ?? 'USD', oc: compareUnits(official), mg: compareUnits(own) };
  };
}
