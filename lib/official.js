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
 * The discount is ModelGo's actual price (promotion included, a peak window
 * billed as base × rate) over the vendor's, taken on input and output and the
 * higher of the two kept, so the figure shown holds for both. It is shown as
 * tenths ("2.7 折"), rounded up, so it never claims more than the prices give.
 */
import { readFileSync } from 'node:fs';
import { ratesFor } from './pricing.js';

/**
 * Relative difference within which the catalog's struck-out price is still the
 * price that was checked: the catalog converts many CNY prices to USD at the
 * day's rate, so they drift in the third or fourth digit. The same tolerance
 * as the check itself (scripts/official-prices-lib.mjs SAME_TOLERANCE).
 */
export const CHECK_TOLERANCE = 0.02;
const near = (a, b) => a !== undefined && b !== undefined && (a === b || Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) <= CHECK_TOLERANCE);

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

/**
 * Read the list from a file. A file that is missing, not JSON or not an
 * object is `broken`: not an empty list, whose missing `catalog_overstated`
 * would bring back a discount the shipped list withholds. {@link officialFor}
 * gives nothing against a broken list, so no discount and no saving is shown
 * until the file reads again. A valid file without an optional field is a
 * list like any other.
 */
export function loadOfficial(file) {
  let body;
  try {
    body = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { ...parseOfficial(undefined), broken: true };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ...parseOfficial(undefined), broken: true };
  // A hand-kept or checked field that is there but not of its shape is a broken file too: read as empty,
  // a wrong `catalog_overstated` would bring back the discounts it withholds.
  if (Object.hasOwn(body, 'catalog_overstated') && !Array.isArray(body.catalog_overstated)) return { ...parseOfficial(undefined), broken: true };
  const checked = body.catalog_verified;
  if (Object.hasOwn(body, 'catalog_verified') && (!checked || typeof checked !== 'object' || Array.isArray(checked))) return { ...parseOfficial(undefined), broken: true };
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
 * @returns `{ input, output, cacheRead?, cacheWrite?, vendor?, vendorModel?, source?, from, official, checked? }`,
 *   `from` being `list` or `catalog`, `official` whether it is the vendor's
 *   checked price (the list's, or a struck-out one that is still the price
 *   checked), `checked` then the figures checked, per dimension; or undefined.
 */
export function officialFor(id, price, list, { hidden } = {}) {
  // The shipped list could not be read: nothing is compared, rather than everything (lib/official.js loadOfficial).
  if (list?.broken) return undefined;
  if (hidden && (typeof hidden.has === 'function' ? hidden.has(id) : Array.isArray(hidden) && hidden.includes(id))) return undefined;
  if (list?.overstated?.has(id)) return undefined;
  const currency = price?.currency ?? 'USD';
  const entry = list?.models?.[id];
  if (entry && currency === (list.currency ?? 'USD')) return { ...entry, from: 'list', official: true };
  if (!price?.original) return undefined;
  const was = price.original;
  const seen = list?.verified instanceof Map ? list.verified.get(id) : undefined;
  // Official only while it is the price that was checked: same currency, input and output both within the tolerance.
  const still = seen && seen.currency === currency && near(was.input, seen.input) && near(was.output, seen.output);
  if (!still) return { ...was, from: 'catalog', official: false };
  const cacheRead = seen.cacheRead !== undefined && near(was.cacheRead, seen.cacheRead) ? seen.cacheRead : undefined;
  return { ...was, from: 'catalog', official: true, checked: { input: seen.input, output: seen.output, ...(cacheRead === undefined ? {} : { cacheRead }) } };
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
  return entry.checked ? { ...entry.checked, from: 'catalog', official: true } : undefined;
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
  // The head price is the cheapest of several service tiers, and which one a call uses is not known: no definite discount.
  if (price.lowestTier) return undefined;
  const rates = ratesFor(price, { prompt: 0, time });
  const ratio = Math.max(rates.input / official.input, rates.output / official.output);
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
  return (row.i * official.input + row.o * official.output + (row.cr ? row.cr * official.cacheRead : 0) + (row.cw ? row.cw * official.cacheWrite : 0)) / 1_000_000;
}

/**
 * {@link officialCost} for one recorded call of a model priced at `price`, or
 * `undefined` when the call is not known to be at the price compared with:
 * it hit a context band other than the first (as {@link ratesFor} picks it,
 * so an open-ended first band does not hide a later one), it was recorded at
 * a higher band (`row.tier`, whatever the catalog says today), or the model's
 * head price is the cheapest of several service tiers (`lowestTier`), which
 * one the call used being unknown. The official price known here is the base
 * one; such a call is left out, not compared at the wrong price.
 * @param price - the model's ModelGo price from parsePrice().
 */
export function officialCallCost(price, official, row) {
  if (!price || !official) return undefined;
  if (row.tier || price.lowestTier) return undefined;
  const prompt = (row.i ?? 0) + (row.cr ?? 0) + (row.cw ?? 0);
  const first = price.tiers?.[0];
  if (first && first.max !== undefined && prompt > first.max) return undefined;
  if (ratesFor(price, { prompt }).tier) return undefined;
  return officialCost(official, row);
}
