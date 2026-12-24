/**
 * List prices from the ModelGo site's public catalog, and what one call costs at them.
 *
 * The gateway's `/v1/models` carries no prices. The site's web catalog does,
 * without a key: `GET {web-api}/api/v1/catalog/models?page_size=100&cursor=…`,
 * paged by `data.has_more` / `data.next_cursor`. Prices are strings, per million
 * tokens, in the site's currency (modelgo.ai: USD). Two kinds
 * of rule change a price:
 *
 *   - `dimension: context_length` — the whole call is billed at the band its
 *     prompt (input + cache read + cache write) falls in, `min`/`max` inclusive;
 *   - `dimension: peak_time` — calls started between `start_time` and
 *     `end_time` in `timezone`, on the rule's `weekdays` (`["mon", …]`), are
 *     billed at peak prices. With `mode: multiplier` those are the base prices
 *     (input, output, cache read and cache write) × `rate`; the rule's own
 *     `input_per_1m` / `output_per_1m` are display figures the bill does not
 *     use, and are ignored. Any other mode bills at the rule's prices. A rule
 *     without `weekdays` applies on {@link PEAK_DAYS_DEFAULT}.
 *
 * A rule that leaves out the cache prices scales the base ones (for a context
 * band, those of the band from zero) by the rule's input ratio, the way the
 * published rules that do list them are built.
 * Three catalog habits the estimate does not take at face value (backend review,
 * 2026-12-22):
 *
 *   - a cache-write price of `"0"` (or none) means not configured, not free: a
 *     written token is at least an input token, so cache writes are estimated at
 *     the input price (`cacheWriteAssumed`), never at nothing;
 *   - on a service-tier matrix (`price_tiers` with several `input` prices, the
 *     Gemini 4 models), the head price is the cheapest tier (flex), and a call
 *     does not report which tier it used: the price keeps the head figure and
 *     says so (`lowestTier`), so the page can say the estimate may be low;
 *   - `promotion.original_price` on a model with `price_tiers` is the highest
 *     price of every tier, not a "before" price: it is not used then.
 *
 * `promotion.original_*` is a struck-out price for display only: no estimate uses
 * it. It is kept as `original` (input, output, and cache read when given) when it
 * is above the price billed, as a fallback for the vendor's own price (lib/official.js).
 * Per-call models and models whose output is not text alone (images, video,
 * audio, embeddings) are left unpriced: their bill does not follow tokens.
 *
 * Some models are served but hidden from the public list (deepseek-v4.1-flash,
 * deepseek-v4-flash): the catalog gives them only to a coding tool that asks,
 * `…&coding_tool=claude-code&include_hidden=true` (the website takes `claude-code`
 * or `codex`), and answers that read with the coding tools' models only. A second
 * read asks for them; a model it lists that the public list does not is priced
 * from its own entry, without a struck-out price (so never compared with an
 * official price) and without launch facts (so never announced as new). Its ids
 * are the table's `hidden`. The public list's own models are never taken from
 * this read. When it fails, the public list is used as ever and the last hidden
 * prices kept.
 *
 * The figures are estimates at list price, not the actual bill: no rounding the
 * bill applies. The ModelGo bill is what counts.
 *
 * DSH itself reports tokens only (`TokenUsage` has no cost field and the pi-ai
 * adapter drops pi-ai's computed cost), so the plugin prices calls itself — on
 * the host for `model.cost`, and in the page from the same table.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchJson, raceAbort, siteRoot } from './util.js';

export const PRICES_TTL_MS = 6 * 60 * 60 * 1000;
/**
 * Days a peak rule applies on when it names none: Monday to Friday, on the
 * rule's time zone's calendar. Public holidays are not treated apart. The one
 * place this default lives; the page reads each window's resolved `days`.
 */
export const PEAK_DAYS_DEFAULT = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri']);
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
// Bumped when parsePrice reads the catalog differently, so a table saved by an older version is read again.
// 4: the table also keeps each model's launch facts (`fresh`), for the new-model notice.
// 5: hidden models' prices are kept apart (`hiddenState`).
// 6: an unset cache-write price is the input price, and a service-tier matrix's head price is flagged.
// 7: a cache-write price of "0" inside a band or a priced peak rule is not free either.
// 8: a price says when its service tier or its cache-read price is not known (`serviceTiers`, `cacheReadUnset`).
// 9: image generation uses the image output tiers instead of the text output rate.
const TABLE_FORMAT = 9;
const RETRY_MS = 60 * 1000;
/**
 * Pauses before reading the catalog again after a read that failed on the way
 * (no connection, a timeout, a 5xx, a 429, a garbled answer): two more tries
 * before the failure is reported, so a blip on the first read of a session does
 * not leave the page waiting for "Try again".
 */
export const CATALOG_RETRY_DELAYS_MS = Object.freeze([1500, 4000]);
const TRANSIENT = new Set(['UNREACHABLE', 'TIMEOUT', 'BAD_RESPONSE', 'SERVER', 'RATE_LIMIT']);
/** Whether reading again soon may succeed: not for a redirect, an oversized answer or a 4xx that is not 429. */
export const transientCatalogError = (error) => TRANSIENT.has(error?.code)
  || (Number.isInteger(error?.status) && (error.status >= 500 || error.status === 429))
  || (!error?.code && !Number.isInteger(error?.status));
/** A pause that ends at once when `signal` aborts (the plugin is being unloaded). */
const pause = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  timer.unref?.();
  signal?.addEventListener('abort', done, { once: true });
});
/** The error a read stopped by unloading ends with: not a site failure, never tried again. */
const closed = () => Object.assign(new Error('price reads stopped: the plugin is unloading'), { code: 'CLOSED' });
const PAGE_SIZE = 100;
/** The read that also lists the models kept off the public list for coding tools. */
export const HIDDEN_QUERY = Object.freeze({ coding_tool: 'claude-code', include_hidden: 'true' });
/** Hidden prices last read longer ago than this are not used: those models show as not priced. */
export const HIDDEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** How long get() waits for a hidden read in flight; peek() never waits. */
const HIDDEN_WAIT_MS = 2000;
const incomplete = (url, why) => Object.assign(new Error(`${url}: ${why}`), { code: 'INCOMPLETE' });
// A runaway cursor must not page forever.
const MAX_PAGES = 20;

/** Which web catalog prices a gateway. A site this table does not know is asked on its own origin. */
const CATALOG_ORIGINS = [
  [/(^|\.)modelgo\.ai$/i, 'https://modelgo-web-api.modelgo.ai'],
];

/**
 * The catalog address for one gateway address.
 * @param baseURL - the site's gateway (`https://api.modelgo.ai`, with or without /v1).
 * @param override - a configured catalog address, used as given.
 */
export function catalogUrlFor(baseURL, override) {
  if (override) return String(override).trim().replace(/\/+$/, '');
  const root = siteRoot(baseURL);
  let host = '';
  try { host = new URL(root).hostname; } catch { return undefined; }
  const known = CATALOG_ORIGINS.find(([pattern]) => pattern.test(host));
  return `${known ? known[1] : root}/api/v1/catalog/models`;
}

/**
 * Who publishes a catalog, as the plugin page names it: the ModelGo website's
 * own catalog, or any other address (a configured `pricing.catalogURL`, or a
 * site this plugin does not know), named by its host. The full address is
 * never shown as the label; the page keeps it for the hover hint.
 * @param url - the catalog address in use.
 * @returns `{ kind, host }`: kind `official` or `custom`; host empty when the address cannot be parsed.
 */
export function catalogSource(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return { kind: 'custom', host: '' }; }
  const official = CATALOG_ORIGINS.some(([, origin]) => parsed.origin === origin && parsed.pathname.replace(/\/+$/, '') === '/api/v1/catalog/models');
  return { kind: official ? 'official' : 'custom', host: parsed.host };
}

/** A figure from the catalog: a number at or above zero, or a plain decimal string ("0.0672"); anything else is none. */
const num = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  return undefined;
};
/** Whether a field is given at all: missing, null and "" mean the catalog lists no price. */
const given = (value) => !(value === null || value === undefined || value === '');
/** A rule's `weekdays` in week order, or the default when it names none it can be read as. */
function daysOf(weekdays) {
  const named = new Set((Array.isArray(weekdays) ? weekdays : []).map((d) => String(d).trim().slice(0, 3).toLowerCase()));
  const days = WEEKDAYS.filter((d) => named.has(d));
  return days.length ? days : [...PEAK_DAYS_DEFAULT];
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (text) => { const m = HHMM.exec(String(text ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : undefined; };

/**
 * Prices a rule names, with the cache prices it leaves out scaled from the base by its input ratio.
 * A cache-write price of "0" is one nobody set, as at the top level: at least the rule's input price
 * (never free), except on a model marked free.
 */
function rulePrices(rule, base, free = false) {
  const input = num(rule.input_per_1m);
  const output = num(rule.output_per_1m);
  if (input === undefined || output === undefined) return undefined;
  const ratio = base.input > 0 ? input / base.input : 1;
  const write = num(rule.cache_write_per_1m);
  const scaledWrite = base.cacheWrite * ratio;
  return {
    input,
    output,
    cacheRead: num(rule.cache_read_per_1m) ?? base.cacheRead * ratio,
    cacheWrite: write > 0 ? write : write === 0 && !free ? Math.max(scaledWrite, input) : scaledWrite,
  };
}

const currencyOfItem = (pricing) => (typeof pricing.currency === 'string' && pricing.currency ? pricing.currency.toUpperCase() : 'USD');

/** The struck-out pre-promotion price, only when it is the higher one. */
function originalOf(item, input, output) {
  const promo = item.promotion && typeof item.promotion === 'object' ? item.promotion : {};
  const was = { input: num(promo.original_input_per_1m), output: num(promo.original_output_per_1m), cacheRead: num(promo.original_cache_read_per_1m) };
  return was.input !== undefined && was.output !== undefined && was.input >= input && was.output >= output && (was.input > input || was.output > output)
    ? { input: was.input, output: was.output, ...(was.cacheRead === undefined ? {} : { cacheRead: was.cacheRead }) } : undefined;
}

// A text prompt costs the text input rate. Image output has its own rate, or is billed per image.
// Never use a reference-image or layer-decomposition price as the starting price of generation.
function imageDisplayPrice(item) {
  if (!Array.isArray(item.price_tiers) || !item.output_modalities?.includes?.('image')) return undefined;
  const currency = currencyOfItem(item.pricing);
  const tiers = item.price_tiers.filter((t) => num(t?.price) > 0);
  const images = tiers.filter((t) => /^(image_output(_.*)?|per_call)$/.test(t.bucket)
    && (t.unit_en === 'image' || t.unit === '张') && !/图层拆分|layer decomposition/i.test(`${t.label} ${t.label_en}`));
  if (images.length) {
    const first = images.reduce((a, b) => num(a.price) <= num(b.price) ? a : b);
    const perCall = num(first.price);
    const was = num(first.original_price);
    return { currency, perCall, from: images.length > 1, ...(was > perCall ? { original: { perCall: was } } : {}) };
  }
  const tier = tiers.find((t) => t.bucket === 'image_output' && (t.unit_en === 'M' || t.unit === 'M'));
  const input = num(item.pricing.input_per_1m);
  if (!tier || input === undefined) return undefined;
  const output = num(tier.price);
  const before = num(item.promotion?.original_input_per_1m);
  const was = num(tier.original_price);
  const original = before >= input && was >= output && (before > input || was > output) ? { input: before, output: was } : undefined;
  return { currency, input, output, imageOutput: true, ...(original ? { original } : {}) };
}

/**
 * One catalog item as a price, or why it has none.
 * @returns `{ id, price }` or `{ id, reason }`; reason is `per_call`, `non_text`, `no_price` or `bad`.
 *   For display only, `shown`: image tiers or a `non_text` model with a struck-out price carry `{ currency, input, output, original? }`
 *   (per million tokens), a priced per-call model `{ currency, perCall, original? }` (`original.perCall`, struck out).
 */
export function parsePrice(item) {
  const id = typeof item?.model_id === 'string' ? item.model_id.trim() : '';
  if (!id) return { id, reason: 'bad' };
  // No pricing at all is broken data, not a model listed without a price.
  if (!item.pricing || typeof item.pricing !== 'object') return { id, reason: 'bad' };
  const pricing = item.pricing;
  const shown = imageDisplayPrice(item);
  if (shown) return { id, reason: pricing.mode === 'per_call' ? 'per_call' : 'non_text', shown };
  if (pricing.mode && pricing.mode !== 'token') {
    // Not estimated; a per-call price above zero is kept for display (the Images tab shows it per image).
    const perCall = num(pricing.per_call_price);
    // The struck-out price before a promotion (`promotion.original_price`), only when it is the higher one.
    // With tiers it is the highest tier's price, not the price before the promotion.
    const was = Array.isArray(item.price_tiers) && item.price_tiers.length ? undefined : num(item.promotion?.original_price);
    const original = was !== undefined && perCall > 0 && was > perCall ? { original: { perCall: was } } : {};
    return { id, reason: 'per_call', ...(pricing.mode === 'per_call' && perCall > 0 ? { shown: { currency: currencyOfItem(pricing), perCall, ...original } } : {}) };
  }
  const out = Array.isArray(item.output_modalities) ? item.output_modalities : ['text'];
  if (!out.length || out.some((m) => m !== 'text')) {
    // Not estimated; a picture model with a struck-out price still shows it, and its discount, on the Images tab.
    const input = num(pricing.input_per_1m);
    const output = num(pricing.output_per_1m);
    const original = input === undefined || output === undefined ? undefined : originalOf(item, input, output);
    return { id, reason: 'non_text', ...(original ? { shown: { currency: currencyOfItem(pricing), input, output, original } } : {}) };
  }
  const input = num(pricing.input_per_1m);
  const output = num(pricing.output_per_1m);
  if (input === undefined || output === undefined) return { id, reason: given(pricing.input_per_1m) || given(pricing.output_per_1m) ? 'bad' : 'no_price' };
  if (input === 0 && output === 0 && item.free !== true) return { id, reason: 'no_price' };
  // The bill's cache write is the 5-minute one unless a call asks for longer; DSH does not report which.
  // "0" or none is a price nobody set: at least the input price, never free (except on a free model).
  const write = num(item.cache_write_5m_per_1m);
  const writeAssumed = !(write > 0) && item.free !== true;
  // No cache-read price given: estimated at nothing, but not a price anyone set (a free model's is nothing).
  const readUnset = num(pricing.cache_read_per_1m) === undefined && item.free !== true;
  const base = {
    input,
    output,
    cacheRead: num(pricing.cache_read_per_1m) ?? 0,
    cacheWrite: writeAssumed ? input : write ?? 0,
  };
  const rules = (Array.isArray(item.pricing_rules) ? item.pricing_rules : []).filter((rule) => rule && typeof rule === 'object');
  // A band that leaves out its cache prices scales those of the band from zero, else the base.
  const bottom = rules.find((rule) => rule.dimension === 'context_length' && (num(rule.min) ?? 0) === 0);
  const free = item.free === true;
  const bandBase = (bottom && rulePrices(bottom, base, free)) || base;
  const tiers = [];
  const peaks = [];
  for (const rule of rules) {
    const rate = rule.dimension === 'peak_time' && rule.mode === 'multiplier' ? num(rule.rate) : undefined;
    const prices = rate !== undefined
      ? { input: base.input * rate, output: base.output * rate, cacheRead: base.cacheRead * rate, cacheWrite: base.cacheWrite * rate }
      : rulePrices(rule, rule.dimension === 'context_length' ? bandBase : base, free);
    if (!prices) continue;
    const label = typeof rule.label === 'string' ? rule.label : undefined;
    const labelEn = typeof rule.label_en === 'string' ? rule.label_en : label;
    if (rule.dimension === 'context_length') {
      const min = num(rule.min) ?? 0;
      const max = num(rule.max);
      // A band that leaves out its cache-read price scales an unset one: still unset.
      const unset = readUnset && num(rule.cache_read_per_1m) === undefined;
      tiers.push({ min, ...(max === undefined ? {} : { max }), ...prices, ...(unset ? { cacheReadUnset: true } : {}), label, labelEn });
    } else if (rule.dimension === 'peak_time') {
      const start = minutesOf(rule.start_time);
      const end = minutesOf(rule.end_time);
      const timeZone = typeof rule.timezone === 'string' && rule.timezone ? rule.timezone : undefined;
      if (start === undefined || end === undefined || start === end || !timeZone || !validZone(timeZone)) continue;
      // `rate` set: the prices are the base ones × rate, and a call in a context band pays that band's × rate.
      // A peak with its own prices and no cache-read one leaves it unset; one that scales keeps the band's.
      const unset = readUnset && rate === undefined && num(rule.cache_read_per_1m) === undefined;
      peaks.push({ start, end, timeZone, days: daysOf(rule.weekdays), ...prices, ...(rate !== undefined ? { rate } : {}), ...(unset ? { cacheReadUnset: true } : {}), label, labelEn });
    }
  }
  tiers.sort((a, b) => a.min - b.min);
  const original = originalOf(item, input, output);
  return {
    id,
    price: {
      currency: currencyOfItem(pricing),
      ...base,
      ...(writeAssumed ? { cacheWriteAssumed: true } : {}),
      ...(readUnset ? { cacheReadUnset: true } : {}),
      ...(tiers.length ? { tiers } : {}),
      ...(peaks.length ? { peaks } : {}),
      ...(original ? { original } : {}),
      ...(headIsLowestTier(item, input) ? { lowestTier: true } : {}),
      ...(severalServiceTiers(item) ? { serviceTiers: true } : {}),
    },
  };
}

/**
 * Whether the catalog bills a model at one of several service tiers
 * (`price_tiers` giving one billed dimension more than one price, whichever
 * it is): a call does not report its tier, so which price it paid is not
 * known, and no discount or saving is certain.
 */
function severalServiceTiers(item) {
  const byBucket = new Map();
  for (const tier of Array.isArray(item.price_tiers) ? item.price_tiers : []) {
    const price = num(tier?.price);
    if (price === undefined) continue;
    const bucket = String(tier?.bucket ?? '');
    byBucket.set(bucket, (byBucket.get(bucket) ?? new Set()).add(price));
  }
  return [...byBucket.values()].some((prices) => prices.size > 1);
}

/**
 * Whether the head input price is the cheapest of a service-tier matrix
 * (`price_tiers` listing several `input` prices, as default / flex / priority):
 * then a call on any other tier costs more than estimated.
 */
function headIsLowestTier(item, input) {
  const tiers = (Array.isArray(item.price_tiers) ? item.price_tiers : []).filter((tier) => tier?.bucket === 'input');
  const prices = tiers.map((tier) => num(tier.price)).filter((n) => n !== undefined);
  return new Set(prices).size > 1 && input <= Math.min(...prices) && input < Math.max(...prices);
}

const zones = new Map();
function validZone(timeZone) {
  if (!zones.has(timeZone)) {
    try { zones.set(timeZone, new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })); } catch { zones.set(timeZone, null); }
  }
  return zones.get(timeZone) !== null;
}

/** Minutes past midnight at `time` (epoch ms) on the wall clock of `timeZone`. */
export function wallMinutes(time, timeZone) {
  if (!validZone(timeZone)) return undefined;
  const parts = zones.get(timeZone).formatToParts(new Date(time));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value);
  return hour * 60 + minute;
}

/** The weekday (`mon` … `sun`) at `time` on the wall clock of `timeZone`. */
export function wallDay(time, timeZone) {
  if (!validZone(timeZone)) return undefined;
  return zones.get(timeZone).formatToParts(new Date(time)).find((p) => p.type === 'weekday')?.value.slice(0, 3).toLowerCase();
}

/**
 * Whether a call at `time` falls in a peak window. A window past midnight
 * belongs to the day it started on.
 */
export function inPeak(time, window) {
  const at = wallMinutes(time, window.timeZone);
  if (at === undefined) return false;
  const { start, end } = window;
  const days = window.days ?? PEAK_DAYS_DEFAULT;
  const today = wallDay(time, window.timeZone);
  const yesterday = WEEKDAYS[(WEEKDAYS.indexOf(today) + 6) % 7];
  if (start < end) return at >= start && at < end && days.includes(today);
  return (at >= start && days.includes(today)) || (at < end && days.includes(yesterday));
}

const scaled = (r, rate) => ({ input: r.input * rate, output: r.output * rate, cacheRead: r.cacheRead * rate, cacheWrite: r.cacheWrite * rate });

/**
 * The prices one call pays.
 * @param price - from {@link parsePrice}.
 * @param options.prompt - input + cache read + cache write tokens.
 * @param options.time - when the call was made (epoch ms); peak rules need it.
 * @returns the four prices per million tokens, and which band and window applied.
 */
export function ratesFor(price, { prompt = 0, time } = {}) {
  let rates = price;
  let tier;
  for (const band of price.tiers ?? []) {
    if (prompt >= band.min && (band.max === undefined || prompt <= band.max)) { rates = band; tier = band; }
  }
  let peak;
  if (time !== undefined && Number.isFinite(time)) {
    peak = (price.peaks ?? []).find((window) => inPeak(time, window));
    if (peak) rates = peak.rate === undefined ? peak : scaled(rates, peak.rate);
  }
  // Whether the cache-read rate charged is one nobody set: the band's (or base) own, unless a peak with its own prices replaced it.
  const readUnset = peak && peak.rate === undefined ? peak.cacheReadUnset : (tier ?? price).cacheReadUnset;
  return {
    input: rates.input, output: rates.output, cacheRead: rates.cacheRead, cacheWrite: rates.cacheWrite,
    ...(readUnset ? { cacheReadUnset: true } : {}),
    // The band from zero is the base price; only one starting higher is worth naming, wherever it sits in the list.
    ...(tier && tier.min > 0 ? { tier: { label: tier.label, labelEn: tier.labelEn } } : {}),
    ...(peak ? { peak: { label: peak.label, labelEn: peak.labelEn } } : {}),
  };
}

/**
 * Whether a call with this prompt (input + cache read + cache write tokens) is
 * billed at the model's base price: no context band applies except one from
 * zero (judged by each band's `min` and the band the call actually hits, not
 * by its place in the list), and no service tier makes the price uncertain.
 * A prompt past the band from zero with no band above it is not known to be
 * at base: false. Peak windows are left to the caller (a peak call is still at
 * the base band).
 */
export function atBaseBand(price, prompt) {
  if (price.serviceTiers || price.lowestTier) return false;
  const bands = price.tiers ?? [];
  if (!bands.length) return true;
  let hit;
  for (const band of bands) if (prompt >= band.min && (band.max === undefined || prompt <= band.max)) hit = band;
  if (hit) return hit.min === 0;
  return bands.every((band) => prompt < band.min);
}

/**
 * What one call costs at list price, and its input part (`inputCost`: input,
 * cache reads and cache writes at the same rates), which the usage page's
 * input breakdown spreads over the classes. `inputCost` is left out when the
 * call read from a cache whose price the catalog does not give (`cacheReadUnset`,
 * not a free model's): the estimate counts those reads at nothing, which is not
 * known. A cache-write price assumed from the input price (`cacheWriteAssumed`)
 * is used for both, as the page says.
 * @param price - from {@link parsePrice}.
 * @param usage - DSH `TokenUsage`: `inputTokens` is the uncached part, as pi-ai reports it.
 * @param time - when the call was made (epoch ms).
 */
export function estimateCall(price, usage, time) {
  const input = usage?.inputTokens ?? 0;
  const cacheRead = usage?.cacheReadTokens ?? 0;
  const cacheWrite = usage?.cacheWriteTokens ?? 0;
  const output = usage?.outputTokens ?? 0;
  const rates = ratesFor(price, { prompt: input + cacheRead + cacheWrite, time });
  // A cache read at a price nobody set is not known to be free: no input cost (the estimate itself keeps its old rule).
  const inputCost = cacheRead > 0 && rates.cacheReadUnset ? undefined : (input * rates.input + cacheRead * rates.cacheRead + cacheWrite * rates.cacheWrite) / 1_000_000;
  const cost = (input * rates.input + cacheRead * rates.cacheRead + cacheWrite * rates.cacheWrite + output * rates.output) / 1_000_000;
  return { cost, ...(inputCost === undefined ? {} : { inputCost }), currency: price.currency, ...(rates.tier ? { tier: rates.tier } : {}), ...(rates.peak ? { peak: rates.peak } : {}) };
}

/**
 * One recorded call at a price: its estimate, what it would cost at the
 * model's base price (no band, no peak), and what its cache reads saved
 * against the input price that applied.
 * @param row - a usage row (`t`, `i`, `o`, `cr`, `cw`).
 */
export function priceRow(price, row) {
  const usage = { inputTokens: row.i, outputTokens: row.o, cacheReadTokens: row.cr, cacheWriteTokens: row.cw };
  const { cost } = estimateCall(price, usage, row.t);
  const first = price.tiers?.[0]?.min === 0 ? price.tiers[0] : price;
  const base = (row.i * first.input + row.cr * first.cacheRead + row.cw * first.cacheWrite + row.o * first.output) / 1_000_000;
  const rates = ratesFor(price, { prompt: row.i + row.cr + row.cw, time: row.t });
  const saved = Math.max(0, row.cr * (rates.input - rates.cacheRead)) / 1_000_000;
  return { cost, base, saved };
}

/**
 * The pi-ai `model.cost` for a price: base prices plus context bands as
 * pi-ai `tiers` (it bills the whole call at the highest band whose
 * `inputTokensAbove` the prompt exceeds). Peak windows have no pi-ai form.
 * pi-ai's figures carry no currency; the catalog's are USD.
 */
export function piCost(price) {
  if (!price) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const rates = (r) => ({ input: r.input, output: r.output, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite });
  const tiers = (price.tiers ?? []).filter((band) => band.min > 0).map((band) => ({ inputTokensAbove: band.min - 1, ...rates(band) }));
  const first = price.tiers?.[0]?.min === 0 ? price.tiers[0] : price;
  return { ...rates(first), ...(tiers.length ? { tiers } : {}) };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What the catalog says about when a model launched: its `is_new` flag when it
 * carries one, and `released_at` as a day (`YYYY-MM-DD`). Either may be absent.
 */
export function launchOf(item) {
  const day = typeof item?.released_at === 'string' ? item.released_at.trim().slice(0, 10) : '';
  return {
    ...(typeof item?.is_new === 'boolean' ? { isNew: item.is_new } : {}),
    ...(DAY.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) ? { releasedAt: day } : {}),
  };
}

/**
 * Every item of a catalog body, normalized. `fresh` holds every listed model's
 * launch facts ({@link launchOf}), priced or not: the new-model notice reads it.
 */
export function parseCatalog(items) {
  const prices = {};
  const unpriced = [];
  const shown = {};
  const fresh = {};
  for (const item of Array.isArray(items) ? items : []) {
    const parsed = parsePrice(item);
    if (!parsed.id) continue;
    if (parsed.price) prices[parsed.id] = parsed.price;
    else unpriced.push({ id: parsed.id, reason: parsed.reason });
    if (parsed.shown) shown[parsed.id] = parsed.shown;
    fresh[parsed.id] = launchOf(item);
  }
  return { prices, unpriced, shown, fresh };
}

/** The currency most of a table's prices are in (USD when it has none): the site's. */
function siteCurrency(prices) {
  const votes = new Map();
  for (const price of Object.values(prices)) votes.set(price.currency ?? 'USD', (votes.get(price.currency ?? 'USD') ?? 0) + 1);
  let best = 'USD';
  let most = 0;
  for (const [currency, n] of votes) if (n > most) { best = currency; most = n; }
  return best;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const figure = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const RATES = ['input', 'output', 'cacheRead', 'cacheWrite'];
/** One price as parsePrice() makes it: the four figures, and well-formed bands and windows when it has them. */
function soundPrice(price) {
  if (!isObject(price) || !RATES.every((name) => figure(price[name]))) return false;
  if (price.currency !== undefined && typeof price.currency !== 'string') return false;
  if (price.tiers !== undefined && !(Array.isArray(price.tiers) && price.tiers.every((band) => isObject(band) && figure(band.min) && (band.max === undefined || figure(band.max)) && RATES.every((name) => figure(band[name]))))) return false;
  if (price.peaks !== undefined && !(Array.isArray(price.peaks) && price.peaks.every((w) => isObject(w) && figure(w.start) && figure(w.end) && typeof w.timeZone === 'string' && Array.isArray(w.days) && RATES.every((name) => figure(w[name])) && (w.rate === undefined || figure(w.rate))))) return false;
  if (price.original !== undefined && !(isObject(price.original) && figure(price.original.input) && figure(price.original.output))) return false;
  return true;
}
const soundPrices = (prices) => isObject(prices) && Object.values(prices).every(soundPrice);
/** A saved table, checked to the shape this version writes; anything else is read as no table. */
function soundTable(saved) {
  if (!isObject(saved) || !soundPrices(saved.prices)) return false;
  if (saved.unpriced !== undefined && !(Array.isArray(saved.unpriced) && saved.unpriced.every((u) => isObject(u) && typeof u.id === 'string'))) return false;
  if (saved.fresh !== undefined && !isObject(saved.fresh)) return false;
  if (saved.shown !== undefined && !isObject(saved.shown)) return false;
  if (saved.hiddenState !== undefined && !(isObject(saved.hiddenState) && soundPrices(saved.hiddenState.prices) && Number.isFinite(saved.hiddenState.at))) return false;
  if (saved.hiddenState?.ids != null && !(Array.isArray(saved.hiddenState.ids) && saved.hiddenState.ids.every((id) => typeof id === 'string'))) return false;
  return true;
}

export class Pricing {
  /**
   * @param options.cacheDir - where the last good table per site is kept across restarts.
   * @param options.fetchImpl - injectable fetch, for tests.
   * @param options.now - injectable clock, for tests.
   * @param options.headers - extra request headers (never a key: the catalog is public).
   * @param options.retryDelays - pauses before each further try after a transient failure.
   * @param options.wait - how a pause is waited out; tests pass one that does not touch timers.
   */
  /** Stop reads in flight (the plugin is being unloaded). */
  close() { this.closing.abort(new Error('closed')); }

  constructor({ ttlMs = PRICES_TTL_MS, fetchImpl, now = Date.now, headers = () => ({}), cacheDir, onError, onUpdate, retryDelays = CATALOG_RETRY_DELAYS_MS, wait = pause, hiddenWaitMs = HIDDEN_WAIT_MS } = {}) {
    this.hiddenWaitMs = hiddenWaitMs;
    // Aborted by close(): reads in flight stop when the plugin is unloaded.
    this.closing = new AbortController();
    // Called after each good read of either list (the picker may have labels to add, or rows to leave out).
    this.onUpdate = onUpdate;
    // Per table key: { prices, at (last good read), tried, failed, ids (see unlisted()), whole }, and the hidden read in flight.
    this.hiddenState = new Map();
    this.hiddenInflight = new Map();
    this.composed = new Map();
    this.retryDelays = retryDelays;
    this.wait = wait;
    this.ttlMs = ttlMs;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.headers = headers;
    this.cacheDir = cacheDir;
    this.onError = onError;
    this.tables = new Map();
    this.inflight = new Map();
  }

  diskFile(siteId) { return this.cacheDir && path.join(this.cacheDir, `prices-${siteId}.json`); }

  loadDisk(siteId, url) {
    const file = this.diskFile(siteId);
    if (!file) return undefined;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Checked all the way in: a copy of the right format whose inside is wrong is no copy at all.
      if (!soundTable(saved) || saved.format !== TABLE_FORMAT || saved.url !== url) return undefined;
      const key = `${siteId}|${url}`;
      const kept = saved.hiddenState;
      // `ids: null` is "not told yet", written so. Only a file with no `ids` at all is from 0.10.0 or before: there they are
      // the models it holds prices for less those on its public list, provided that has any. Told apart here, by the two
      // lists read together, and not left to whatever the public list is later.
      const listed = saved.fresh ?? {};
      const before = kept && !Object.hasOwn(kept, 'ids') && Object.keys(listed).length > 0;
      if (!this.hiddenState.has(key) && kept) this.hiddenState.set(key, { prices: kept.prices, at: kept.at, tried: -Infinity, failed: false, ids: before ? Object.keys(kept.prices).filter((id) => !Object.hasOwn(listed, id)) : kept.ids ?? undefined });
      return { url, fetchedAt: saved.fetchedAt, prices: saved.prices, unpriced: saved.unpriced ?? [], shown: saved.shown ?? {}, fresh: saved.fresh ?? {} };
    } catch {
      return undefined;
    }
  }

  saveDisk(siteId, url) {
    const file = this.diskFile(siteId);
    const key = `${siteId}|${url}`;
    const base = this.tables.get(key)?.value;
    if (!file || !base) return;
    const hidden = this.hiddenState.get(key);
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: TABLE_FORMAT, ...base, ...(hidden?.at > -Infinity ? { hiddenState: { prices: hidden.prices, at: hidden.at, ids: hidden.ids ?? null } } : {}) }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* a cache that cannot be written is only a slower next start */ }
  }

  /**
   * The public table with the hidden models' prices under it: only those read
   * within HIDDEN_MAX_AGE_MS, in the public list's currency, and not listed
   * publicly (the public list always wins). `hidden` their ids, `hiddenAt` when
   * they were read. The same object while nothing changed.
   */
  compose(key, base) {
    if (!base) return undefined;
    const state = this.hiddenState.get(key);
    const fresh = state && this.now() - state.at < HIDDEN_MAX_AGE_MS;
    const memo = this.composed.get(key);
    if (memo && memo.base === base && memo.state === state && memo.fresh === fresh) return memo.value;
    const currency = siteCurrency(base.prices);
    const extra = fresh ? Object.fromEntries(Object.entries(state.prices).filter(([id, price]) => !Object.hasOwn(base.fresh ?? {}, id) && (price.currency ?? 'USD') === currency)) : {};
    const value = { ...base, prices: { ...extra, ...base.prices }, hidden: Object.keys(extra), ...(fresh ? { hiddenAt: state.at } : {}) };
    this.composed.set(key, { base, state, fresh, value });
    return value;
  }

  /** Whether the hidden prices are due a read: never read, past the TTL, or a failed read a while ago. */
  hiddenDue(key) {
    if (this.hiddenInflight.has(key)) return false;
    const state = this.hiddenState.get(key);
    if (!state) return true;
    // The ids were not told apart yet (a file from 0.10.0, or a public list that could not be read then) and now can be.
    if (!state.whole && !state.failed && this.publicNow(key)) return true;
    const since = this.now() - Math.max(state.at, state.tried);
    return since >= (state.failed ? RETRY_MS : this.ttlMs);
  }

  /** The ids on the public list as this process last read it, or undefined when that read failed, is still to come, or gave none. */
  publicNow(key) {
    const hit = this.tables.get(key);
    const fresh = hit && !hit.failed && hit.at > -Infinity ? hit.value?.fresh : undefined;
    return fresh && Object.keys(fresh).length ? fresh : undefined;
  }

  /** The table held for a site, read from disk the first time; nothing is fetched. */
  held(siteId, url) {
    const key = `${siteId}|${url}`;
    let hit = this.tables.get(key);
    if (!hit) {
      const saved = this.loadDisk(siteId, url);
      if (saved) { hit = { at: -Infinity, value: saved }; this.tables.set(key, hit); }
    }
    return hit;
  }

  /**
   * The models the site serves but does not show in its public list, by the
   * last read that could tell, however old: unlike their prices, which
   * models they are does not go out of date in a day, and a failed read or
   * prices turned off must not change what the picker shows. Never fetches.
   * @returns ids, or undefined when no read ever told.
   */
  unlisted(siteId, url) {
    if (!url) return undefined;
    const listed = this.held(siteId, url)?.value?.fresh ?? {};
    return this.hiddenState.get(`${siteId}|${url}`)?.ids?.filter((id) => !Object.hasOwn(listed, id));
  }

  /**
   * The table held for a site right now, refreshed behind it when stale.
   * Never waits on the network: a chat must not wait on the price list.
   * @returns `{ url, fetchedAt, prices, unpriced, hidden, hiddenAt? }`, or `undefined` before the first read lands.
   */
  peek(siteId, url) {
    if (!url) return undefined;
    const key = `${siteId}|${url}`;
    const hit = this.held(siteId, url);
    const lifetime = hit?.failed ? RETRY_MS : this.ttlMs;
    if (!hit || this.now() - hit.at >= lifetime) this.refresh(siteId, url).catch(() => {});
    else if (hit.value && this.hiddenDue(key)) this.refreshHidden(siteId, url);
    return this.compose(key, hit?.value);
  }

  /**
   * The table, waiting for the first read if there is none yet. `force` always
   * asks. A hidden read in flight is waited for a moment only: the public list
   * never waits on it.
   */
  async get(siteId, url, { signal, force = false } = {}) {
    // A caller that has given up starts no read.
    signal?.throwIfAborted();
    const key = `${siteId}|${url}`;
    let value;
    // What is on disk is taken in first, also when asked afresh: a read builds on the list known before, and saves over it.
    this.held(siteId, url);
    if (!force) value = this.peek(siteId, url);
    if (!value) await raceAbort(this.refresh(siteId, url), signal);
    // Read again by hand: the hidden models too, whatever their age.
    if (force) this.refreshHidden(siteId, url);
    const hidden = this.hiddenInflight.get(key);
    if (hidden && !signal?.aborted) {
      // A timer of its own, kept alive while waited on and cleared after: an unref'd one lets
      // the process (Node 22) give up on this call while the hidden read hangs. A caller that gives up stops waiting.
      let timer;
      let stop;
      await Promise.race([hidden, new Promise((done) => { timer = setTimeout(done, this.hiddenWaitMs); stop = done; signal?.addEventListener('abort', done, { once: true }); })]);
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
    return this.compose(key, this.tables.get(key)?.value);
  }

  /** Whether a read of either list is on its way for a site: what is held may be about to change. */
  reading(siteId, url) {
    const key = `${siteId}|${url}`;
    return this.inflight.has(key) || this.hiddenInflight.has(key);
  }

  /** Resolves once no read is on its way for a site, one that starts when another ends included; rejects when `signal` aborts. */
  async rest(siteId, url, signal) {
    const key = `${siteId}|${url}`;
    while (this.reading(siteId, url)) await raceAbort(Promise.allSettled([this.inflight.get(key), this.hiddenInflight.get(key)]), signal);
  }

  /** Resolves once every refresh in flight has finished. */
  async settled() { await Promise.allSettled([...this.inflight.values(), ...this.hiddenInflight.values()]); }

  /**
   * Every item of the catalog at `url`, page by page. `strict`: an answer that
   * stops short (more pages but no usable cursor, the page cap reached with
   * more to come) is an error, not a shorter list.
   */
  async readAll(url, extra = {}, strict = false) {
    const items = [];
    let cursor;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const address = new URL(url);
      address.searchParams.set('page_size', String(PAGE_SIZE));
      if (cursor) address.searchParams.set('cursor', cursor);
      for (const [name, value] of Object.entries(extra)) address.searchParams.set(name, value);
      const body = await fetchJson(address.href, { headers: this.headers(), signal: this.closing.signal, ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) });
      const data = body?.data;
      if (!Array.isArray(data?.items)) throw Object.assign(new Error(`${url} returned no catalog items`), { code: 'BAD_RESPONSE' });
      items.push(...data.items);
      if (!data.has_more) return items;
      const next = data.next_cursor;
      if (next === undefined || next === null || next === '' || String(next) === String(cursor)) {
        if (strict) throw incomplete(url, 'more pages announced without a new cursor');
        return items;
      }
      cursor = String(next);
    }
    if (strict) throw incomplete(url, `more than ${MAX_PAGES} pages`);
    return items;
  }

  /**
   * The items of a whole list: every one an object with a model id. A null or
   * an entry without an id means the answer is not the whole list.
   */
  static whole(url, items) {
    if (items.some((item) => !item || typeof item !== 'object' || typeof item.model_id !== 'string' || !item.model_id.trim())) throw incomplete(url, 'an entry without a model id');
    return items;
  }

  /** readAll(), tried again after a pause when the failure may pass. */
  async patient(url, extra, strict) {
    for (let attempt = 0; ; attempt += 1) {
      // Unloading: nothing more is asked, and a read it stopped is not a failure to try again.
      if (this.closing.signal.aborted) throw closed();
      try { return await this.readAll(url, extra, strict); } catch (error) {
        if (this.closing.signal.aborted) throw closed();
        if (attempt >= this.retryDelays.length || !transientCatalogError(error)) throw error;
        await this.wait(this.retryDelays[attempt], this.closing.signal);
      }
    }
  }

  /**
   * Read the models kept off the public list (HIDDEN_QUERY), in the background.
   * Their prices are kept with the time of this good read; a failed or
   * incomplete read keeps the last ones (compose() stops using them after a
   * day) and is tried again after RETRY_MS.
   */
  refreshHidden(siteId, url) {
    const key = `${siteId}|${url}`;
    const running = this.hiddenInflight.get(key);
    if (running) return running;
    const task = (async () => {
      const was = this.hiddenState.get(key);
      try {
        const items = Pricing.whole(url, await this.patient(url, HIDDEN_QUERY, true));
        const { prices, unpriced } = parseCatalog(items);
        // An entry gone bad makes the read a failed one: the last prices stay, with the time they were read.
        if (unpriced.some(({ reason }) => reason === 'bad')) throw incomplete(url, 'an entry with a malformed price');
        const kept = Object.fromEntries(Object.entries(prices).map(([id, { original: _struck, ...price }]) => [id, price]));
        // Which models are off the public list takes both lists: against an old or empty public list a model
        // launched since would pass for one, so the ids known before stay until both could be read. So does an answer with nothing in it.
        const listed = this.publicNow(key);
        const told = listed && (items.length > 0 || !was?.ids?.length);
        const ids = told ? items.map((item) => item.model_id.trim()).filter((id) => !Object.hasOwn(listed, id)) : was?.ids;
        this.hiddenState.set(key, { prices: kept, at: this.now(), tried: this.now(), failed: false, ids, whole: Boolean(listed) });
        this.saveDisk(siteId, url);
        // The picker may have rows to leave out, or to bring back.
        try { await this.onUpdate?.(siteId); } catch { /* a listener's failure is not a failed read */ }
      } catch (error) {
        this.hiddenState.set(key, { prices: was?.prices ?? {}, at: was?.at ?? -Infinity, tried: this.now(), failed: true, ids: was?.ids, whole: was?.whole });
        if (error?.code !== 'CLOSED') this.onError?.(siteId, error);
      } finally {
        this.hiddenInflight.delete(key);
      }
    })();
    this.hiddenInflight.set(key, task);
    return task;
  }

  refresh(siteId, url) {
    const key = `${siteId}|${url}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const task = (async () => {
      try {
        // Only a whole list replaces the last one: an answer that stops short is a failed read.
        const items = Pricing.whole(url, await this.patient(url, {}, true));
        // No catalog is empty: an answer without a single model is a failed read too, and does not wipe the prices and the list held.
        if (!items.length) throw incomplete(url, 'no models');
        const table = parseCatalog(items);
        // An entry gone bad keeps the price it had: broken data does not take a price away.
        const last = this.tables.get(key)?.value;
        for (const { id, reason } of table.unpriced) {
          if (reason === 'bad' && last?.prices?.[id]) table.prices[id] = last.prices[id];
        }
        table.unpriced = table.unpriced.filter(({ id }) => !table.prices[id]);
        const value = { url, fetchedAt: this.now(), ...table };
        this.tables.set(key, { at: this.now(), value });
        this.saveDisk(siteId, url);
        // Waited for (a local file read at most), so whoever waits on this read finds the host already told.
        try { await this.onUpdate?.(siteId); } catch { /* a listener's failure is not a failed read */ }
        // The public list is ready now; the hidden models follow when their read lands.
        if (this.hiddenDue(key)) this.refreshHidden(siteId, url);
        return this.compose(key, value);
      } catch (error) {
        const hit = this.tables.get(key);
        this.tables.set(key, { at: this.now(), value: hit?.value, failed: true });
        if (error?.code !== 'CLOSED') this.onError?.(siteId, error);
        throw error;
      } finally {
        this.inflight.delete(key);
      }
    })();
    // Shared: whoever waits gets its failure; with nobody waiting, it is still handled.
    task.catch(() => {});
    this.inflight.set(key, task);
    return task;
  }
}
