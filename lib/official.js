/**
 * Vendors' own list prices, and how ModelGo's price compares with them.
 *
 * The list is `data/official-prices.json`, produced outside this plugin:
 *
 *   { "updated": "2026-12-21", "currency": "USD",
 *     "models": { "<ModelGo model_id>": { "input": 0.28, "output": 1.1, "cache_read": 0.028,
 *       "vendor": "DeepSeek", "vendor_model": "…", "source": "<url>" } } }
 *
 * `catalog_overstated` names the models whose struck-out catalog price is above
 * every vendor listing (scripts/official-prices.mjs); a discount measured against
 * it would say more than the vendors' prices give.
 *
 * Prices are per million tokens. {@link officialFor} picks a model's official
 * price: the list's entry first; else the catalog's struck-out pre-promotion
 * price, when it is above the billed one and the model is not named as
 * overstated. With neither there is no official price, and so no discount:
 * nothing here is guessed.
 *
 * The discount is ModelGo's actual price (promotion included, a peak window
 * billed as base × rate) over the vendor's, taken on input and output and the
 * higher of the two kept, so the figure shown holds for both. It is shown as
 * tenths ("2.7 折"), rounded up, so it never claims more than the prices give.
 */
import { readFileSync } from 'node:fs';
import { ratesFor } from './pricing.js';

const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * The list, validated: entries without a positive input and output price are dropped.
 * @returns `{ updated, currency, models, overstated }`; `models` is empty and `overstated` (a Set of ids) too for anything unreadable.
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
  const overstated = new Set((Array.isArray(body?.catalog_overstated) ? body.catalog_overstated : []).filter((id) => typeof id === 'string' && id));
  return { ...(text(body?.updated) ? { updated: text(body.updated) } : {}), currency, models, overstated };
}

/** Read the list from a file; a missing or broken file is an empty list. */
export function loadOfficial(file) {
  try {
    return parseOfficial(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return parseOfficial(undefined);
  }
}

/**
 * A model's official price, in order: the list's entry, else the catalog's
 * struck-out pre-promotion price (lib/pricing.js keeps it only when higher)
 * unless the list names it as overstated.
 * @param price - the model's ModelGo price from parsePrice(), or undefined.
 * @param list - from {@link parseOfficial}.
 * @returns `{ input, output, cacheRead?, cacheWrite?, vendor?, vendorModel?, source?, from }`,
 *   `from` being `list` or `catalog`; or undefined.
 */
export function officialFor(id, price, list) {
  const entry = list?.models?.[id];
  if (entry && (price?.currency ?? 'USD') === (list.currency ?? 'USD')) return { ...entry, from: 'list' };
  if (price?.original && !list?.overstated?.has(id)) return { ...price.original, from: 'catalog' };
  return undefined;
}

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
