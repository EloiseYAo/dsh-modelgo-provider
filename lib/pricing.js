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
const TABLE_FORMAT = 4;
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
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });
const PAGE_SIZE = 100;
/** The read that also lists the models kept off the public list for coding tools. */
export const HIDDEN_QUERY = 'coding_tool=claude-code&include_hidden=true';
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

const num = (value) => {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
/** A rule's `weekdays` in week order, or the default when it names none it can be read as. */
function daysOf(weekdays) {
  const named = new Set((Array.isArray(weekdays) ? weekdays : []).map((d) => String(d).trim().slice(0, 3).toLowerCase()));
  const days = WEEKDAYS.filter((d) => named.has(d));
  return days.length ? days : [...PEAK_DAYS_DEFAULT];
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (text) => { const m = HHMM.exec(String(text ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : undefined; };

/** Prices a rule names, with the cache prices it leaves out scaled from the base by its input ratio. */
function rulePrices(rule, base) {
  const input = num(rule.input_per_1m);
  const output = num(rule.output_per_1m);
  if (input === undefined || output === undefined) return undefined;
  const ratio = base.input > 0 ? input / base.input : 1;
  return {
    input,
    output,
    cacheRead: num(rule.cache_read_per_1m) ?? base.cacheRead * ratio,
    cacheWrite: num(rule.cache_write_per_1m) ?? base.cacheWrite * ratio,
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

/**
 * One catalog item as a price, or why it has none.
 * @returns `{ id, price }` or `{ id, reason }`; reason is `per_call`, `non_text`, `no_price` or `bad`.
 *   For display only, `shown`: a `non_text` model with a struck-out price carries `{ currency, input, output, original }`
 *   (per million tokens), a priced per-call model `{ currency, perCall, original? }` (`original.perCall`, struck out).
 */
export function parsePrice(item) {
  const id = typeof item?.model_id === 'string' ? item.model_id.trim() : '';
  if (!id) return { id, reason: 'bad' };
  const pricing = item.pricing ?? {};
  if (pricing.mode && pricing.mode !== 'token') {
    // Not estimated; a per-call price above zero is kept for display (the Images tab shows it per image).
    const perCall = num(pricing.per_call_price);
    // The struck-out price before a promotion (`promotion.original_price`), only when it is the higher one.
    const was = num(item.promotion?.original_price);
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
  if (input === undefined || output === undefined) return { id, reason: 'bad' };
  if (input === 0 && output === 0 && item.free !== true) return { id, reason: 'no_price' };
  const base = {
    input,
    output,
    cacheRead: num(pricing.cache_read_per_1m) ?? 0,
    // The bill's cache write is the 5-minute one unless a call asks for longer; DSH does not report which.
    cacheWrite: num(item.cache_write_5m_per_1m) ?? 0,
  };
  const rules = (Array.isArray(item.pricing_rules) ? item.pricing_rules : []).filter((rule) => rule && typeof rule === 'object');
  // A band that leaves out its cache prices scales those of the band from zero, else the base.
  const bottom = rules.find((rule) => rule.dimension === 'context_length' && (num(rule.min) ?? 0) === 0);
  const bandBase = (bottom && rulePrices(bottom, base)) || base;
  const tiers = [];
  const peaks = [];
  for (const rule of rules) {
    const rate = rule.dimension === 'peak_time' && rule.mode === 'multiplier' ? num(rule.rate) : undefined;
    const prices = rate !== undefined
      ? { input: base.input * rate, output: base.output * rate, cacheRead: base.cacheRead * rate, cacheWrite: base.cacheWrite * rate }
      : rulePrices(rule, rule.dimension === 'context_length' ? bandBase : base);
    if (!prices) continue;
    const label = typeof rule.label === 'string' ? rule.label : undefined;
    const labelEn = typeof rule.label_en === 'string' ? rule.label_en : label;
    if (rule.dimension === 'context_length') {
      const min = num(rule.min) ?? 0;
      const max = num(rule.max);
      tiers.push({ min, ...(max === undefined ? {} : { max }), ...prices, label, labelEn });
    } else if (rule.dimension === 'peak_time') {
      const start = minutesOf(rule.start_time);
      const end = minutesOf(rule.end_time);
      const timeZone = typeof rule.timezone === 'string' && rule.timezone ? rule.timezone : undefined;
      if (start === undefined || end === undefined || start === end || !timeZone || !validZone(timeZone)) continue;
      // `rate` set: the prices are the base ones × rate, and a call in a context band pays that band's × rate.
      peaks.push({ start, end, timeZone, days: daysOf(rule.weekdays), ...prices, ...(rate !== undefined ? { rate } : {}), label, labelEn });
    }
  }
  tiers.sort((a, b) => a.min - b.min);
  const original = originalOf(item, input, output);
  return {
    id,
    price: {
      currency: currencyOfItem(pricing),
      ...base,
      ...(tiers.length ? { tiers } : {}),
      ...(peaks.length ? { peaks } : {}),
      ...(original ? { original } : {}),
    },
  };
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
  return {
    input: rates.input, output: rates.output, cacheRead: rates.cacheRead, cacheWrite: rates.cacheWrite,
    // The first band is the base price; only a later one is worth naming.
    ...(tier && tier !== price.tiers[0] ? { tier: { label: tier.label, labelEn: tier.labelEn } } : {}),
    ...(peak ? { peak: { label: peak.label, labelEn: peak.labelEn } } : {}),
  };
}

/**
 * What one call costs at list price.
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
  const cost = (input * rates.input + cacheRead * rates.cacheRead + cacheWrite * rates.cacheWrite + output * rates.output) / 1_000_000;
  return { cost, currency: price.currency, ...(rates.tier ? { tier: rates.tier } : {}), ...(rates.peak ? { peak: rates.peak } : {}) };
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

export class Pricing {
  /**
   * @param options.cacheDir - where the last good table per site is kept across restarts.
   * @param options.fetchImpl - injectable fetch, for tests.
   * @param options.now - injectable clock, for tests.
   * @param options.headers - extra request headers (never a key: the catalog is public).
   * @param options.retryDelays - pauses before each further try after a transient failure.
   * @param options.wait - how a pause is waited out; tests pass one that does not touch timers.
   */
  constructor({ ttlMs = PRICES_TTL_MS, fetchImpl, now = Date.now, headers = () => ({}), cacheDir, onError, retryDelays = CATALOG_RETRY_DELAYS_MS, wait = pause } = {}) {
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
      if (saved.format !== TABLE_FORMAT || saved.url !== url || typeof saved.prices !== 'object' || !saved.prices) return undefined;
      return { url, fetchedAt: saved.fetchedAt, prices: saved.prices, unpriced: saved.unpriced ?? [], shown: saved.shown ?? {}, fresh: saved.fresh ?? {}, hidden: Array.isArray(saved.hidden) ? saved.hidden : [] };
    } catch {
      return undefined;
    }
  }

  saveDisk(siteId, value) {
    const file = this.diskFile(siteId);
    if (!file) return;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: TABLE_FORMAT, ...value }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* a cache that cannot be written is only a slower next start */ }
  }

  /**
   * The table held for a site right now, refreshed behind it when stale.
   * Never waits on the network: a chat must not wait on the price list.
   * @returns `{ url, fetchedAt, prices, unpriced }`, or `undefined` before the first read lands.
   */
  peek(siteId, url) {
    if (!url) return undefined;
    const key = `${siteId}|${url}`;
    let hit = this.tables.get(key);
    if (!hit) {
      const saved = this.loadDisk(siteId, url);
      if (saved) { hit = { at: -Infinity, value: saved }; this.tables.set(key, hit); }
    }
    const lifetime = hit?.failed ? RETRY_MS : this.ttlMs;
    if (!hit || this.now() - hit.at >= lifetime) this.refresh(siteId, url).catch(() => {});
    return hit?.value;
  }

  /** The table, waiting for the first read if there is none yet. `force` always asks. */
  async get(siteId, url, { signal, force = false } = {}) {
    if (!force) {
      const held = this.peek(siteId, url);
      if (held) return held;
    }
    return raceAbort(this.refresh(siteId, url), signal);
  }

  /** Resolves once every refresh in flight has finished. */
  async settled() { await Promise.allSettled([...this.inflight.values()]); }

  /**
   * The models the public list leaves out, from the coding-tool read: their
   * prices merged under the public list's (which always win), and their ids.
   * On a failed read, those of the last table the public list does not now have.
   */
  async hiddenPrices(siteId, url, table, patient) {
    const listed = (id) => Object.hasOwn(table.fresh, id);
    let found;
    try {
      const { prices } = parseCatalog(await patient(HIDDEN_QUERY));
      found = Object.fromEntries(Object.entries(prices).filter(([id]) => !listed(id))
        .map(([id, { original: _struck, ...price }]) => [id, price]));
    } catch (error) {
      this.onError?.(siteId, error);
      const last = this.tables.get(`${siteId}|${url}`)?.value;
      found = Object.fromEntries((last?.hidden ?? []).filter((id) => !listed(id) && last.prices?.[id]).map((id) => [id, last.prices[id]]));
    }
    return { prices: { ...found, ...table.prices }, hidden: Object.keys(found) };
  }

  refresh(siteId, url) {
    const key = `${siteId}|${url}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const read = async (extra = '') => {
      const items = [];
      let cursor;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = `page_size=${PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${extra ? `&${extra}` : ''}`;
        const body = await fetchJson(`${url}?${query}`, { headers: this.headers(), ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) });
        const data = body?.data;
        if (!Array.isArray(data?.items)) throw Object.assign(new Error(`${url} returned no catalog items`), { code: 'BAD_RESPONSE' });
        items.push(...data.items);
        const next = data.has_more ? data.next_cursor : undefined;
        if (next === undefined || next === null || next === '' || String(next) === String(cursor)) break;
        cursor = String(next);
      }
      return items;
    };
    const patient = async (extra) => {
      for (let attempt = 0; ; attempt += 1) {
        try { return await read(extra); } catch (error) {
          if (attempt >= this.retryDelays.length || !transientCatalogError(error)) throw error;
          await this.wait(this.retryDelays[attempt]);
        }
      }
    };
    const task = (async () => {
      try {
        const items = await patient();
        const table = parseCatalog(items);
        const value = { url, fetchedAt: this.now(), ...table, ...(await this.hiddenPrices(siteId, url, table, patient)) };
        this.tables.set(key, { at: this.now(), value });
        this.saveDisk(siteId, value);
        return value;
      } catch (error) {
        const hit = this.tables.get(key);
        this.tables.set(key, { at: this.now(), value: hit?.value, failed: true });
        this.onError?.(siteId, error);
        throw error;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, task);
    return task;
  }
}
