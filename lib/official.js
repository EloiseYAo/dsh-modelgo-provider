/**
 * Vendors' own list prices, and how ModelGo's price compares with them.
 *
 * The list is `data/official-prices.json`, produced outside this plugin:
 *
 *   { "updated": "2026-12-21", "currency": "USD",
 *     "models": { "<ModelGo model_id>": { "input": 0.28, "output": 1.1, "cache_read": 0.028,
 *       "vendor": "DeepSeek", "vendor_model": "…", "source": "<url>" } } }
 *
 * `catalog_verified` holds, per model, the catalog list price a vendor
 * listing confirmed, as it was when checked: `{ currency, input, output,
 * cache_read? }` (a cache-read price only when the vendor lists one and it
 * agreed too). `catalog_overstated`, kept by hand, names the models whose
 * struck-out price is above every vendor listing (scripts/official-prices.mjs).
 * Prices are per million tokens. {@link officialFor} picks the price a model's
 * discount is measured against: the list's entry first; else the catalog's
 * struck-out pre-promotion price, when it is above the billed one and not
 * overstated. Only the list's entries, and struck-out prices that are still
 * the price that was checked (same currency, each figure within
 * {@link CHECK_TOLERANCE}), are `official` ("官方价"); any other struck-out
 * price is the list price ("标价"), and the page says so. Money saved against
 * official prices counts official ones only, at the figures checked and on the
 * dimensions checked ({@link officialOnly}). Nothing here is guessed.
 *
 * A checked catalog price is shown, compared and counted at the figures
 * checked, never at the catalog's own: the catalog's struck-out price only
 * tells whether it is still that price. So the struck-out price, the discount
 * and the money saved are one set of figures, even while the catalog's drifts
 * within the tolerance.
 *
 * Whether a call is compared, and at what official cost, is decided when the
 * call is made ({@link officialAtCall}) and kept with it (lib/usage.js): what
 * the catalog says later never moves a recorded call in or out.
 *
 * The discount is ModelGo's actual price (promotion included, a peak window
 * billed as base × rate) over the vendor's, taken on input and output and the
 * higher of the two kept, so the figure shown holds for both. It is shown as
 * tenths ("2.7 折"), rounded up, so it never claims more than the prices give.
 */
import { readFileSync } from 'node:fs';
import { atBaseBand, ratesFor } from './pricing.js';

/**
 * Relative difference within which the catalog's struck-out price is still the
 * price that was checked: the catalog converts many CNY prices to USD at the
 * day's rate, so they drift in the third or fourth digit. The same tolerance
 * as the check itself (scripts/official-prices-lib.mjs SAME_TOLERANCE).
 */
export const CHECK_TOLERANCE = 0.02;
const near = (a, b) => a !== undefined && b !== undefined && (a === b || Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) <= CHECK_TOLERANCE);

// DeepSeek's own USD schedule is independent of the ModelGo catalog's windows.
// https://api-docs.deepseek.com/quick_start/pricing/ (checked 2026-12-25).
// Public holidays in Beijing, inclusive MMDD ranges. Even a make-up weekend stays off-peak.
// https://www.beijing.gov.cn/zhengce/zhengcefagui/202511/t20251104_4258873.html
// https://www.forestry.gov.cn/lyj/1/szxx/20261105/695102.html
const CN_HOLIDAYS = {
  2026: [[101, 103], [215, 223], [404, 406], [501, 505], [619, 621], [925, 927], [1001, 1007]],
  2027: [[101, 103], [205, 213], [403, 405], [501, 505], [609, 609], [915, 915], [1001, 1007]],
};
const DEEPSEEK_RULE = 'deepseek-cn-v1';
function vendorMultiplier(official, time) {
  if (!official.peakRule) return 1;
  if (official.peakRule !== DEEPSEEK_RULE || !Number.isFinite(time)) return undefined;
  // Both windows fall on the same UTC and Beijing date: 01–04 and 06–10 UTC.
  const date = new Date(time);
  const hour = date.getUTCHours();
  if (!Number.isFinite(hour)) return undefined;
  if (hour < 1 || (hour >= 4 && hour < 6) || hour >= 10 || [0, 6].includes(date.getUTCDay())) return 1;
  const holidays = CN_HOLIDAYS[date.getUTCFullYear()];
  if (!holidays) return undefined; // Never assume a peak price without a holiday calendar.
  const day = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  return holidays.some(([from, to]) => from <= day && day <= to) ? 1 : 2;
}

const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * The list, validated: entries without a positive input and output price are dropped.
 * @returns `{ updated, currency, models, verified, overstated }`: `verified` a Map of id → `{ currency, input, output, cacheRead? }`
 *   (the checked price), `overstated` a Set of ids; all empty for anything unreadable.
 */
export function parseOfficial(body) {
  const currency = text(body?.currency)?.toUpperCase() ?? 'USD';
  const models = {};
  const entries = body && typeof body.models === 'object' && body.models ? Object.entries(body.models) : [];
  for (const [id, entry] of entries) {
    const input = num(entry?.input);
    const output = num(entry?.output);
    if (!id || !input || !output) continue;
    const cacheRead = num(entry.cache_read);
    const cacheWrite = num(entry.cache_write);
    models[id] = {
      input,
      output,
      ...(cacheRead === undefined ? {} : { cacheRead }),
      ...(cacheWrite === undefined ? {} : { cacheWrite }),
      ...(entry.peak_rule !== undefined ? { peakRule: entry.peak_rule } : {}),
      ...(text(entry.checked_on) ? { checkedOn: text(entry.checked_on) } : {}),
      ...(text(entry.vendor) ? { vendor: text(entry.vendor) } : {}),
      ...(text(entry.vendor_model) ? { vendorModel: text(entry.vendor_model) } : {}),
      ...(/^https?:\/\//i.test(text(entry.source) ?? '') ? { source: text(entry.source) } : {}),
    };
  }
  const ids = (value) => new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && id));
  // The checked prices; an old list of names (no prices) checks nothing.
  const verified = new Map();
  const checked = body?.catalog_verified;
  if (checked && typeof checked === 'object' && !Array.isArray(checked)) {
    for (const [id, entry] of Object.entries(checked)) {
      const input = num(entry?.input);
      const output = num(entry?.output);
      if (!id || !input || !output) continue;
      const cacheRead = num(entry.cache_read);
      verified.set(id, { currency: text(entry.currency)?.toUpperCase() ?? currency, input, output, ...(cacheRead === undefined ? {} : { cacheRead }) });
    }
  }
  const overstated = ids(body?.catalog_overstated);
  return { ...(text(body?.updated) ? { updated: text(body.updated) } : {}), currency, models, verified, overstated };
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Every field the file gives with a type other than its own, as `<field>: <why>`
 * ([] when there is none). A field left out is fine; one given wrong is not
 * guessed around: {@link loadOfficial} then reads the whole file as broken, and
 * scripts/official-prices.mjs will not write over it.
 */
export function listProblems(body) {
  if (!isObject(body)) return ['the file: not an object'];
  const problems = [];
  const given = (name) => Object.hasOwn(body, name);
  if (given('updated') && !isText(body.updated)) problems.push('updated: not a text');
  if (given('currency') && !isText(body.currency)) problems.push('currency: not a text');
  if (given('models')) {
    if (!isObject(body.models)) problems.push('models: not an object');
    else {
      for (const [id, entry] of Object.entries(body.models)) {
        if (!isObject(entry)) { problems.push(`models.${id}: not an object`); continue; }
        for (const field of ['input', 'output']) if (!isPrice(entry[field])) problems.push(`models.${id}.${field}: not a price`);
        for (const field of ['cache_read', 'cache_write']) if (Object.hasOwn(entry, field) && !isPrice(entry[field])) problems.push(`models.${id}.${field}: not a price`);
        if (Object.hasOwn(entry, 'peak_rule') && entry.peak_rule !== DEEPSEEK_RULE) problems.push(`models.${id}.peak_rule: unknown schedule`);
        for (const field of ['vendor', 'vendor_model', 'source', 'checked_on']) if (Object.hasOwn(entry, field) && typeof entry[field] !== 'string') problems.push(`models.${id}.${field}: not a text`);
      }
    }
  }
  if (given('catalog_verified')) {
    if (!isObject(body.catalog_verified)) problems.push('catalog_verified: not an object');
    else {
      for (const [id, entry] of Object.entries(body.catalog_verified)) {
        if (!isObject(entry)) { problems.push(`catalog_verified.${id}: not an object`); continue; }
        if (Object.hasOwn(entry, 'currency') && !isText(entry.currency)) problems.push(`catalog_verified.${id}.currency: not a text`);
        for (const field of ['input', 'output']) if (!isPrice(entry[field])) problems.push(`catalog_verified.${id}.${field}: not a price`);
        if (Object.hasOwn(entry, 'cache_read') && !isPrice(entry.cache_read)) problems.push(`catalog_verified.${id}.cache_read: not a price`);
      }
    }
  }
  if (given('catalog_overstated')) {
    if (!Array.isArray(body.catalog_overstated)) problems.push('catalog_overstated: not a list');
    else if (!body.catalog_overstated.every(isText)) problems.push('catalog_overstated: an entry that is not a model id');
  }
  return problems;
}

/**
 * Read the list from a file. A file that is missing, not JSON or not an
 * object is `broken`: not an empty list, whose missing `catalog_overstated`
 * would bring back a discount the shipped list withholds. So is one with a
 * field of the wrong type ({@link listProblems}): a currency that is a number,
 * a name in `catalog_overstated` that is not a text, a price that is a string.
 * {@link officialFor} gives nothing against a broken list, so no discount and
 * no saving is shown until the file reads again. A valid file without an
 * optional field is a list like any other.
 */
export function loadOfficial(file) {
  let body;
  try {
    body = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { ...parseOfficial(undefined), broken: true };
  }
  if (listProblems(body).length) return { ...parseOfficial(undefined), broken: true };
  return parseOfficial(body);
}

/**
 * The price a model's discount is measured against, in order: the list's
 * entry, else the catalog's struck-out pre-promotion price (lib/pricing.js
 * keeps it only when higher). A model the catalog keeps hidden, or one the
 * list names as overstated, gets nothing at all, whatever else the list holds.
 * @param price - the model's ModelGo price from parsePrice() (or a picture model's display price), or undefined.
 * @param list - from {@link parseOfficial}.
 * @param options.hidden - ids of the models the public catalog keeps hidden (an array or a Set).
 * @returns `{ input, output, cacheRead?, cacheWrite?, vendor?, vendorModel?, source?, from, official, currency, checked?, checkedOn? }`,
 *   `from` being `list` or `catalog`, `official` whether it is the vendor's
 *   checked price (the list's, or a struck-out one that is still the price
 *   checked). For a checked catalog price, `input`/`output`/`cacheRead` are the
 *   figures checked (not the catalog's), `checked` the same per dimension and
 *   `checkedOn` the list's date; or undefined.
 */
export function officialFor(id, price, list, { hidden } = {}) {
  // The shipped list could not be read: nothing is compared, rather than everything (lib/official.js loadOfficial).
  if (list?.broken) return undefined;
  if (hidden && (typeof hidden.has === 'function' ? hidden.has(id) : Array.isArray(hidden) && hidden.includes(id))) return undefined;
  if (list?.overstated?.has(id)) return undefined;
  const currency = price?.currency ?? 'USD';
  const entry = list?.models?.[id];
  const on = list?.updated ? { checkedOn: list.updated } : {};
  if (entry && currency === (list.currency ?? 'USD')) return { ...on, ...entry, from: 'list', official: true, currency };
  if (!price?.original) return undefined;
  const was = price.original;
  const seen = list?.verified instanceof Map ? list.verified.get(id) : undefined;
  // Official only while it is the price that was checked: same currency, input and output both within the tolerance.
  const still = seen && seen.currency === currency && near(was.input, seen.input) && near(was.output, seen.output);
  if (!still) return { ...was, from: 'catalog', official: false, currency };
  const cacheRead = seen.cacheRead !== undefined && near(was.cacheRead, seen.cacheRead) ? seen.cacheRead : undefined;
  const checked = { input: seen.input, output: seen.output, ...(cacheRead === undefined ? {} : { cacheRead }) };
  // Shown, compared and counted at the figures checked: the catalog's own only said it is still that price.
  return { ...checked, from: 'catalog', official: true, currency, checked, ...on };
}

/**
 * {@link officialFor}'s answer when it is an official price, else undefined:
 * what money saved is counted against. For a checked catalog price, the
 * figures checked and only the dimensions checked, so a call that used
 * another (a cache read nobody checked) is left out by {@link officialCost}.
 */
export const officialOnly = (entry) => {
  if (!entry?.official) return undefined;
  if (entry.from !== 'catalog') return entry;
  return entry.checked ? { ...entry.checked, from: 'catalog', official: true, currency: entry.currency } : undefined;
};

/** The four badge tiers, by tenths: 7 and up, 4 to 6.9, 2 to 3.9, under 2. */
export function tierOf(tenths) {
  if (tenths >= 7) return 'clear';
  if (tenths >= 4) return 'blue';
  if (tenths >= 2) return 'teal';
  return 'band';
}

/**
 * ModelGo's price against the vendor's, at `time`.
 * @param price - a ModelGo price from parsePrice().
 * @param official - one entry of {@link parseOfficial}'s `models`.
 * @param options.currency - the official list's currency.
 * @param options.time - when (epoch ms); inside a peak window the peak price counts.
 * @returns `undefined` when there is nothing honest to show (no official price,
 *   another currency, not cheaper); else `{ ratio, tenths, off, tier, input, output, peak }`.
 */
export function discountFor(price, official, { currency = 'USD', time } = {}) {
  if (!price || !official || !(official.input > 0) || !(official.output > 0)) return undefined;
  if ((price.currency ?? 'USD') !== currency) return undefined;
  // Several service tiers, and which one a call uses is not known: no definite discount (the same rule as officialAtCall).
  if (price.lowestTier || price.serviceTiers) return undefined;
  const rates = ratesFor(price, { prompt: 0, time });
  // Without a timestamp the model picker compares both providers' off-peak rates.
  const multiplier = time === undefined ? 1 : vendorMultiplier(official, time);
  if (!multiplier) return undefined;
  const ratio = Math.max(rates.input / official.input, rates.output / official.output) / multiplier;
  if (!Number.isFinite(ratio) || ratio >= 1) return undefined;
  // Tenths rounded up: 0.2666 is 2.7, never 2.6. The catalog keeps prices to
  // four decimals (0.4000001 / 0.597 is 0.670017), so the ratio is first read
  // to 0.1%: a ratio that is 0.67 at the catalog's precision stays 6.7.
  const tenths = Math.ceil(Math.round(ratio * 1e3) / 10) / 10;
  if (tenths >= 10) return undefined;
  return {
    ratio,
    tenths,
    off: Math.round(100 - tenths * 10),
    tier: tierOf(tenths),
    input: rates.input,
    output: rates.output,
    ...(rates.peak ? { peak: true } : {}),
  };
}

/**
 * What one recorded call would have cost at the official price ({@link officialFor}), or `undefined`
 * when the list lacks a price the call needed (a cache read or write the
 * vendor's entry does not price). The call is then left out, not guessed.
 * @param row - a usage row (`i`, `o`, `cr`, `cw`).
 */
export function officialCost(official, row) {
  if (!official) return undefined;
  if (row.cr > 0 && official.cacheRead === undefined) return undefined;
  if (row.cw > 0 && official.cacheWrite === undefined) return undefined;
  const multiplier = vendorMultiplier(official, row.t);
  if (!multiplier) return undefined;
  return multiplier * (row.i * official.input + row.o * official.output + (row.cr ? row.cr * official.cacheRead : 0) + (row.cw ? row.cw * official.cacheWrite : 0)) / 1_000_000;
}

/**
 * What a call being made now would cost at the official price, decided at
 * that moment and stored with the call (lib/usage.js `oc`), or undefined when
 * it cannot honestly be compared:
 *
 *   - the model has no official price ({@link officialOnly}), or it is in
 *     another currency than the ModelGo price;
 *   - the call is not billed at the base price: it hits a context band that
 *     does not start at zero (by `min` and the band actually hit, not the
 *     band's place), or the catalog gives a billed dimension several service
 *     tiers (lib/pricing.js atBaseBand). Each side follows its own peak schedule;
 *   - a dimension it used has no price set on the ModelGo side (a cache read
 *     the catalog leaves out is not free; a free model's is), or none checked
 *     on the official side.
 * @param price - the model's ModelGo price from parsePrice(), as it is now.
 * @param official - {@link officialOnly}'s answer for it, as it is now.
 * @param usage - DSH `TokenUsage` of the call.
 * @param time - call start in epoch ms, required for time-dependent vendor rates.
 */
export function officialAtCall(price, official, usage, time) {
  if (!price || !official) return undefined;
  if ((official.currency ?? 'USD') !== (price.currency ?? 'USD')) return undefined;
  const row = { t: time, i: usage?.inputTokens ?? 0, o: usage?.outputTokens ?? 0, cr: usage?.cacheReadTokens ?? 0, cw: usage?.cacheWriteTokens ?? 0 };
  if (!atBaseBand(price, row.i + row.cr + row.cw)) return undefined;
  if (row.cr > 0 && price.cacheReadUnset) return undefined;
  if (row.cw > 0 && price.cacheWriteAssumed) return undefined;
  const cost = officialCost(official, row);
  return Number.isFinite(cost) ? cost : undefined;
}

/**
 * What a recorded call is compared at: the official cost stored with it when
 * it was made (`row.oc`), never one worked out again from today's catalog.
 * The other arguments are kept for callers of the 0.9 signature and not used.
 */
export function officialCallCost(_price, _official, row) {
  return Number.isFinite(row?.oc) ? row.oc : undefined;
}
