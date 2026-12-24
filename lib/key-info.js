/**
 * What the key in use may still spend: `GET /v1/key`, asked with that key itself.
 *
 * It answers for one key only: its name, its limit, its budgets and, for a
 * personal key, the account balance. A gateway without it answers 404, and then
 * the page shows nothing at all. Kept in memory only: nothing read here is
 * written to disk or logged, and the key is held as a digest.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { fetchJson, raceAbort, redact } from './util.js';

/** The gateway itself keeps an answer for 30 seconds and suggests asking once a minute. */
export const TTL_MS = 60 * 1000;
/** A gateway without this call is not going to have it a minute later. */
export const MISSING_MS = 60 * 60 * 1000;
/** An answer this version cannot read. */
export const UNREADABLE_MS = 10 * 60 * 1000;
/** The least wait after "try later" (429, 503), which itself often says one second: no sooner than after a good answer. */
export const BUSY_MS = TTL_MS;
const TIMEOUT_MS = 10 * 1000;

const PERIODS = new Set(['hour', 'day', 'week', 'month']);
const SCOPES = new Set(['personal', 'member', 'workspace']);
const BUDGETS = new Set(['guardrail_total', 'per_member', 'per_api_key']);
const STATUSES = new Set(['ok', 'insufficient', 'arrears']);

class Mismatch extends Error {}
const need = (ok) => { if (!ok) throw new Mismatch('unexpected answer'); };
const amount = (value) => { need(typeof value === 'string' && value.length <= 40 && /^-?\d+(\.\d+)?$/.test(value)); return Number(value); };
const atLeastZero = (value) => { const n = amount(value); need(n >= 0); return n; };
const currency = (value) => { need(typeof value === 'string' && /^[A-Z]{3}$/.test(value)); return value; };
const object = (value) => { need(value && typeof value === 'object' && !Array.isArray(value)); return value; };
/** An ISO moment with its zone, on a day the calendar has (`Date.parse` reads February 31 as March 3). */
const time = (value) => {
  const [, year, month, day] = (typeof value === 'string' && /^(\d{4})-(\d\d)-(\d\d)T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.exec(value)) || [];
  const at = year ? Date.parse(value) : NaN;
  need(Number.isFinite(at) && Number(day) <= new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate());
  return at;
};

/** One limit or budget: what was spent of how much, over which period. */
function allowance(row) {
  need(PERIODS.has(object(row).period) && Number.isInteger(row.period_length) && row.period_length > 0);
  return {
    // Only what is left may be below zero (more was spent than allowed).
    amount: atLeastZero(row.amount), spent: atLeastZero(row.spent), remaining: amount(row.remaining), currency: currency(row.currency),
    period: row.period, every: row.period_length,
    // An hour slides: it has no moment at which it starts over.
    ...(row.resets_at === null ? {} : { resetsAt: time(row.resets_at) }),
  };
}

/**
 * The answer as the page draws it, or undefined when it is not what this version knows.
 * A null stays apart from 0 and from false: no balance to see is not an empty one, and
 * "cannot tell whether the shared budget is used up" is not "it is not".
 * What each kind of key gets is part of what is known: a personal key has a balance; any other has neither a balance nor budgets.
 * @param apiKey - the key that was asked with: never shown, not even where the answer repeats it.
 */
export function parseKeyInfo(body, apiKey) {
  try {
    const data = object(body?.data);
    need(typeof object(data.key).name === 'string' && SCOPES.has(data.key.scope) && Array.isArray(data.budgets));
    need([true, false, null].includes(data.shared_budget_exhausted));
    const personal = data.key.scope === 'personal';
    const canSpend = data.can_spend === null ? null : amount(data.can_spend);
    need(canSpend === null || canSpend >= 0);
    let balance = null;
    if (!personal) need(data.balance === null && data.budgets.length === 0);
    else {
      need(STATUSES.has(object(data.balance).balance_status));
      balance = { available: amount(data.balance.available), currency: currency(data.balance.currency), status: data.balance.balance_status };
    }
    return {
      name: redact(data.key.name, apiKey).trim().slice(0, 120),
      personal,
      limit: data.limit === null ? null : allowance(data.limit),
      budgets: data.budgets.map((row) => { need(typeof object(row).scope === 'string'); return { scope: BUDGETS.has(row.scope) ? row.scope : 'other', ...allowance(row) }; }),
      canSpend,
      sharedExhausted: data.shared_budget_exhausted,
      currency: currency(data.currency),
      balance,
      asOf: time(data.as_of),
    };
  } catch (error) {
    if (error instanceof Mismatch) return undefined;
    throw error;
  }
}

export class KeyInfo {
  /**
   * @param options.request - `(site, apiKey) => fetchJson options` (the catalog's own: same headers, same end of life).
   * @param options.now - injectable clock, for tests.
   */
  constructor({ request, now = Date.now }) {
    this.request = request;
    this.now = now;
    this.entry = undefined;
    // Made anew each start, and never leaves this process.
    this.salt = randomBytes(32);
  }

  /**
   * Which credential an answer is about: the same for the same key, address and headers, different for any other,
   * and nothing about them can be read from it. The page shows a key and its figures together only when both carry the same one.
   */
  rev(site, apiKey) {
    // Header names have no case and no order.
    const headers = Object.entries(site.headers ?? {}).map(([name, value]) => [name.toLowerCase(), String(value).trim()]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return createHmac('sha256', this.salt).update(JSON.stringify([site.baseURL, headers, apiKey])).digest('hex').slice(0, 24);
  }

  /**
   * @returns `{ rev, state, info?, nextMs }`: `ok`, `stale` (the gateway cannot say right now; `info` is what it said last)
   *   or `hidden` (nothing to show, whatever the reason; `refused` when the gateway did not accept the key); `nextMs`, how long until asking again can tell anything new.
   */
  async get(site, apiKey, { signal } = {}) {
    // Another key, address or header is another answer; the one before it is forgotten.
    const id = this.rev(site, apiKey);
    if (this.entry?.id !== id) this.entry = { id, until: 0, state: 'hidden', last: undefined };
    const entry = this.entry;
    if (this.now() >= entry.until) {
      entry.reading ??= this.read(site, apiKey, entry).finally(() => { entry.reading = undefined; });
      await raceAbort(entry.reading, signal);
    }
    return { rev: id, state: entry.state, ...(entry.state === 'hidden' ? {} : { info: entry.last }), ...(entry.refused ? { refused: true } : {}), nextMs: Math.max(1000, entry.until - this.now()) };
  }

  async read(site, apiKey, entry) {
    entry.refused = false;
    const settle = (state, wait) => { entry.state = state; entry.until = this.now() + wait; };
    let body;
    try {
      body = await fetchJson(`${site.baseURL}/v1/key`, { timeoutMs: TIMEOUT_MS, maxBytes: 256 * 1024, ...this.request(site, apiKey) });
    } catch (error) {
      if (error?.status === 503 || error?.status === 429) {
        settle(entry.last ? 'stale' : 'hidden', Math.min(MISSING_MS, Math.max(BUSY_MS, error.retryAfterMs ?? 0)));
        return;
      }
      // Nothing is said about a balance that cannot be read. A key no longer accepted is: the page checks it again.
      entry.refused = error?.status === 401;
      if (error?.status === 404 || error?.code === 'AUTH') entry.last = undefined;
      settle('hidden', error?.status === 404 ? MISSING_MS : error?.code === 'BAD_RESPONSE' ? UNREADABLE_MS : TTL_MS);
      return;
    }
    entry.last = parseKeyInfo(body, apiKey);
    settle(entry.last ? 'ok' : 'hidden', entry.last ? TTL_MS : UNREADABLE_MS);
  }
}
