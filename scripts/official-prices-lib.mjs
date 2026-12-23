/**
 * Vendor list prices next to the ModelGo catalog: the pure part of
 * scripts/official-prices.mjs, kept apart so tests can feed it fixed inputs.
 *
 * Three inputs, all public and keyless:
 *   - the ModelGo web catalog (`/api/v1/catalog/models`). Its list price is
 *     `promotion.original_*` when a model is on promotion, else `pricing.*`;
 *     the price a call pays is `pricing.*` (× `rate` inside a peak window).
 *   - models.dev `api.json` (MIT, github.com/anomalyco/models.dev): per
 *     provider, per model, USD per million tokens. Providers for China
 *     (`zhipuai`, `alibaba-cn`, `moonshotai-cn`, `minimax-cn`, `stepfun`)
 *     carry CNY prices already converted to USD by models.dev.
 *   - LiteLLM `model_prices_and_context_window.json` (MIT,
 *     github.com/BerriAI/litellm): USD per token.
 *
 * Which listing is the vendor's own is decided by hand, in
 * scripts/official-price-map.json; nothing here guesses a match by name.
 *
 * How a listing confirms the catalog's struck-out price ({@link confirms}):
 *   - a vendor's own USD price (`global`): the same figures, to the catalog's
 *     precision (four decimals). 5.10 is not a vendor's 5;
 *   - a price models.dev converted from CNY (`cn`): within
 *     {@link SAME_TOLERANCE} of it, and every figure at one common rate (the
 *     catalog converts at its own rate, the same for input, output and cache
 *     read). A figure off that rate is not the same price.
 * What is written as checked is the vendor listing's figures, never the
 * catalog's: the plugin shows, compares and counts those.
 */
import { CHECK_TOLERANCE } from '../lib/official.js';
import { parsePrice } from '../lib/pricing.js';

export const SOURCES = Object.freeze({
  catalog: 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models',
  modelsDev: 'https://models.dev/api.json',
  litellm: 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json',
});

/**
 * Relative difference within which two prices are the same price (CNY conversions differ in the 4th digit).
 * The plugin uses the same figure to tell whether a struck-out price is still the one checked (lib/official.js).
 */
export const SAME_TOLERANCE = CHECK_TOLERANCE;
/** A regenerated price that moved more than this is held for a person to look at. */
export const CHANGE_LIMIT = 0.2;

const num = (value) => {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
/** Per-token floats (0.0000025) back to clean per-million figures. */
const perMillion = (perToken) => {
  const n = num(perToken);
  return n === undefined ? undefined : Number((n * 1e6).toPrecision(6));
};
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * One catalog item as the check needs it, or undefined when the plugin does
 * not price it (per call, or not text out — same rule as lib/pricing.js).
 * @returns `{ id, vendor, currency, list, listFrom, actual, peakRates }`; prices are `{ input, output, cache_read? }` of the base band.
 */
export function catalogEntry(item) {
  const parsed = parsePrice(item);
  if (!parsed.price) return undefined;
  const p = item.pricing ?? {};
  const promo = item.promotion && typeof item.promotion === 'object' ? item.promotion : undefined;
  const promoIn = num(promo?.original_input_per_1m);
  const promoOut = num(promo?.original_output_per_1m);
  const onPromo = promoIn !== undefined && promoOut !== undefined && (promoIn > 0 || promoOut > 0);
  const list = onPromo
    ? clean({ input: promoIn, output: promoOut, cache_read: num(promo.original_cache_read_per_1m) })
    : clean({ input: num(p.input_per_1m), output: num(p.output_per_1m), cache_read: num(p.cache_read_per_1m) });
  const actual = clean({ input: parsed.price.input, output: parsed.price.output, cache_read: num(p.cache_read_per_1m) });
  return {
    id: parsed.id,
    vendor: typeof item.vendor === 'string' ? item.vendor : '',
    currency: parsed.price.currency ?? 'USD',
    list,
    listFrom: onPromo ? 'promotion' : 'pricing',
    actual,
    peakRates: (parsed.price.peaks ?? []).map((w) => w.rate).filter((r) => r !== undefined),
  };
}

/**
 * models.dev providers that publish a vendor's mainland-China price list
 * (CNY, converted to USD by models.dev). Every other listing, LiteLLM's
 * included, is the vendor's global USD price list. Two listings are only
 * expected to agree when they are from the same region.
 */
export const CN_PROVIDERS = Object.freeze(['zhipuai', 'alibaba-cn', 'moonshotai-cn', 'minimax-cn', 'stepfun']);

/** A models.dev reference `provider/model` (the model key may itself hold slashes). */
export function readModelsDev(api, ref) {
  const slash = ref.indexOf('/');
  if (slash < 1) return undefined;
  const provider = api?.[ref.slice(0, slash)];
  const cost = provider?.models?.[ref.slice(slash + 1)]?.cost;
  const input = num(cost?.input);
  const output = num(cost?.output);
  if (input === undefined || output === undefined) return undefined;
  const region = CN_PROVIDERS.includes(ref.slice(0, slash)) ? 'cn' : 'global';
  return clean({ source: 'models.dev', ref, region, input, output, cache_read: num(cost.cache_read), url: typeof provider.doc === 'string' ? provider.doc : undefined });
}

/** A LiteLLM key. */
export function readLitellm(table, key) {
  const row = table?.[key];
  const input = perMillion(row?.input_cost_per_token);
  const output = perMillion(row?.output_cost_per_token);
  if (input === undefined || output === undefined) return undefined;
  return clean({ source: 'litellm', ref: key, region: 'global', input, output, cache_read: perMillion(row.cache_read_input_token_cost), url: typeof row.source === 'string' && /^https:\/\//.test(row.source) ? row.source : undefined });
}

/** Every listing the map names for one model that the sources actually carry, in the map's order. */
export function observations(entry, sources) {
  const out = [];
  for (const ref of entry?.models_dev ?? []) { const o = readModelsDev(sources.modelsDev, ref); if (o) out.push(o); }
  for (const key of entry?.litellm ?? []) { const o = readLitellm(sources.litellm, key); if (o) out.push(o); }
  return out;
}

export const same = (a, b, tol = SAME_TOLERANCE) => {
  if (a === undefined || b === undefined) return false;
  if (a === b) return true;
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) <= tol;
};
const samePrice = (a, b) => same(a.input, b.input) && same(a.output, b.output);

/** Half a unit of the catalog's last decimal (it keeps four): a vendor's USD figure rounded there is the same figure. */
const CATALOG_STEP = 0.00005;
/**
 * The rate a CNY listing was converted at against the catalog's figures: the
 * output's (the largest figure, so the least rounded), or undefined.
 */
const rateOf = (listing, list) => (listing.output > 0 && list.output > 0 ? list.output / listing.output : undefined);
/**
 * Whether one figure of the catalog's is the listing's: for a USD listing the
 * same to the catalog's precision; for a converted one, the listing's at
 * `rate`, allowing the catalog's rounding and 0.2% for models.dev's own.
 */
function confirmsFigure(listing, list, field, rate) {
  const a = list[field];
  const b = listing[field];
  if (a === undefined || b === undefined) return false;
  if (listing.region !== 'cn') return Math.abs(a - b) <= CATALOG_STEP + 1e-12;
  return rate !== undefined && Math.abs(a - b * rate) <= 2 * CATALOG_STEP + 0.002 * a;
}

/**
 * Whether a listing confirms the catalog's list price (input and output):
 * see the module note. A converted listing must also be within
 * {@link SAME_TOLERANCE} overall.
 */
export function confirms(listing, list) {
  const rate = listing.region === 'cn' ? rateOf(listing, list) : undefined;
  if (listing.region === 'cn' && !(rate !== undefined && Math.abs(rate - 1) <= SAME_TOLERANCE)) return false;
  return confirmsFigure(listing, list, 'input', rate) && confirmsFigure(listing, list, 'output', rate);
}

/** Whether the listing confirms the catalog's cache-read figure too, by the same rule. */
export function confirmsCacheRead(listing, list) {
  return confirmsFigure(listing, list, 'cache_read', listing.region === 'cn' ? rateOf(listing, list) : undefined);
}

/**
 * The catalog against the vendors' listings, one row per priced catalog model.
 * status: `match` (some listing equals the catalog list price), `disputed`
 * (one does, but another listing for the same region does not, so which is
 * current is unknown), `mismatch` (listings exist, none equals it),
 * `no_source` (mapped, but no source carries it), `skip` (the map says no
 * first-party listing exists), `unmapped`. `conflict` marks listings that
 * disagree among themselves, across regions included.
 */
export function compare(items, map, sources) {
  const rows = [];
  for (const item of items) {
    const entry = catalogEntry(item);
    if (!entry) continue;
    const m = map?.models?.[entry.id];
    const obs = m && !m.skip ? observations(m, sources) : [];
    // The listings are USD: a catalog price in another currency is never the same price.
    const matched = entry.currency === 'USD' ? obs.find((o) => confirms(o, entry.list)) : undefined;
    const conflict = obs.some((o) => !samePrice(o, obs[0]));
    let status;
    if (!m) status = 'unmapped';
    else if (m.skip) status = 'skip';
    else if (!obs.length) status = 'no_source';
    else if (!matched) status = 'mismatch';
    else status = obs.some((o) => o.region === matched.region && !samePrice(o, matched)) ? 'disputed' : 'match';
    rows.push({ ...entry, vendor: m?.vendor ?? entry.vendor, status, obs, ...(matched ? { matched } : {}), conflict, ...(m?.skip ? { reason: m.skip } : {}) });
  }
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The vendor price for a row the catalog gets wrong, or undefined when it is
 * not certain: the map's preferred listing, and only when a listing from the
 * other source agrees with it (two independent places against the catalog).
 * Listings that disagree among themselves (CNY vs USD regions, or one source
 * stale) leave it out: an unsure price is not shown.
 */
export function corroborated(row) {
  if (row.status !== 'mismatch') return undefined;
  const [first, ...rest] = row.obs;
  return rest.some((o) => o.source !== first.source && o.region === first.region && samePrice(o, first)) ? first : undefined;
}

/**
 * The vendor price a row's discount is measured against: the catalog list
 * price when a listing confirmed it, else a corroborated listing when that
 * listing is above the catalog list price (the catalog understates the
 * vendor price). A listing below the catalog list price is not used: it is a
 * cheaper region's price, and would show a ModelGo price above "official".
 */
export function officialFor(row) {
  // The vendor's figures: the catalog's only said it is still that price.
  if (row.status === 'match') return { ...row.matched, from: 'catalog' };
  const o = corroborated(row);
  if (o && o.input >= row.list.input && o.output >= row.list.output) return { ...o, from: 'supplement' };
  return undefined;
}

/** `a` is at least `b`, or the same price within {@link SAME_TOLERANCE}. */
const atLeast = (a, b) => a >= b || same(a, b);

/**
 * Whether a row's struck-out price (a promotion's original price) is above
 * every vendor listing found for it by more than {@link SAME_TOLERANCE}, on
 * input or output. A candidate for a person to check, nothing more: the
 * catalog keeps many prices in CNY, converted at its own rounded rate, and a
 * listing may be the vendor's own promotion price, so either can look like an
 * overstated price when it is not. A row with no listing, or a list price
 * that is not struck out, is not named.
 */
export function aboveListings(row) {
  if (row.listFrom !== 'promotion' || !row.obs?.length) return false;
  return !row.obs.some((o) => atLeast(o.input, row.list.input) && atLeast(o.output, row.list.output));
}

/**
 * What a call pays as a share of the vendor price: input and output apart,
 * and `ratio`, the larger of the two (the badge must not overstate a saving).
 * `peakRatio` is the same at the highest peak multiplier, when there is one.
 */
export function discount(actual, official) {
  if (!official || !(official.input > 0) || !(official.output > 0)) return undefined;
  const input = actual.input / official.input;
  const output = actual.output / official.output;
  return { input, output, ratio: Math.max(input, output) };
}

/** The four badge bands Howard settled on (ratio = price ÷ vendor price, so 0.7 is 7折). */
export function band(ratio) {
  if (ratio === undefined) return 'none';
  if (ratio >= 0.7) return '≥7折';
  if (ratio >= 0.4) return '4–6.9折';
  if (ratio >= 0.2) return '2–3.9折';
  return '<2折';
}

const round = (n) => (n === undefined ? undefined : Number(n.toPrecision(6)));

/**
 * data/official-prices.json from the rows: `models` holds only the vendor
 * prices the catalog gets wrong (the supplement); `catalog_verified` holds,
 * per model whose catalog list price a vendor listing confirmed, the price
 * that was checked, each dimension apart: `{ currency, input, output,
 * cache_read? }`, the cache read only when the confirming listing has one and
 * it agrees too. The plugin calls a struck-out price official only while it is
 * still this price, and counts money saved at these figures and on these
 * dimensions only (lib/official.js). `catalog_overstated`, the
 * struck-out prices the plugin shows no discount against, is kept by hand
 * (each with its reason in scripts/official-price-map.json): pass the last
 * file's as `overstated` and it is written back as it was (anything but a
 * list writes no such field).
 */
export function buildFile(rows, { date, overstated } = {}) {
  const models = {};
  const verified = {};
  for (const row of rows) {
    const o = officialFor(row);
    if (!o) continue;
    if (o.from === 'catalog') {
      // The vendor listing's figures; its cache read only when the catalog's agrees by the same rule.
      verified[row.id] = clean({
        currency: row.currency ?? 'USD',
        input: round(row.matched.input),
        output: round(row.matched.output),
        cache_read: confirmsCacheRead(row.matched, row.list) ? round(row.matched.cache_read) : undefined,
      });
      continue;
    }
    models[row.id] = clean({
      input: round(o.input),
      output: round(o.output),
      cache_read: round(o.cache_read),
      vendor: row.vendor,
      vendor_model: o.ref.slice(o.ref.indexOf('/') + 1),
      source: o.url ?? (o.source === 'models.dev' ? SOURCES.modelsDev : SOURCES.litellm),
      via: o.source === 'models.dev' ? SOURCES.modelsDev : SOURCES.litellm,
      catalog_list: { input: row.list.input, output: row.list.output },
    });
  }
  const sorted = Object.fromEntries(Object.keys(verified).sort().map((id) => [id, verified[id]]));
  return { updated: date, currency: 'USD', models, catalog_verified: sorted, ...(Array.isArray(overstated) ? { catalog_overstated: [...new Set(overstated.filter((id) => typeof id === 'string' && id))].sort() } : {}) };
}

/**
 * Why a regenerated file must not replace the last one, or [] when it may:
 * a price moved more than {@link CHANGE_LIMIT} of its old value, a model it
 * had is gone (and is not now confirmed by the catalog instead), or a model
 * the map points at a listing for has no listing in any source this time.
 * @param missing - model ids the map names that no source carried.
 */
export function guard(prev, next, missing = []) {
  const problems = [];
  // `catalog_verified` is an object of checked prices; a file from before 0.10 had a list of names.
  const idsOf = (value) => (Array.isArray(value) ? value : Object.keys(value ?? {}));
  const verified = new Set(idsOf(next.catalog_verified));
  for (const [id, old] of Object.entries(prev?.models ?? {})) {
    const now = next.models?.[id];
    if (!now) { if (!verified.has(id)) problems.push({ id, kind: 'gone' }); continue; }
    for (const field of ['input', 'output', 'cache_read']) {
      const a = old[field];
      const b = now[field];
      if (a === undefined && b === undefined) continue;
      const moved = a === undefined || b === undefined || (a === 0 ? b !== 0 : Math.abs(b - a) / a > CHANGE_LIMIT);
      if (moved) problems.push({ id, kind: 'changed', field, from: a, to: b });
    }
  }
  for (const id of idsOf(prev?.catalog_verified)) {
    if (!next.models?.[id] && !verified.has(id)) problems.push({ id, kind: 'gone' });
  }
  for (const id of missing) problems.push({ id, kind: 'unfetched' });
  return problems;
}
