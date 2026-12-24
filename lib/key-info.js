/**
 * What the key in use may still spend: `GET /v1/key`, asked with that key itself.
 *
 * It answers for one key only: its name, its limit, its budgets and, for a
 * personal key, the account balance. A gateway without it answers 404, and then
 * the page shows nothing at all. Kept in memory only: nothing read here is
 * written to disk or logged, and the key is held as a digest.
 */
import { createHash } from 'node:crypto';
import { fetchJson, raceAbort } from './util.js';

/** The gateway itself keeps an answer for 30 seconds and suggests asking once a minute. */
export const TTL_MS = 60 * 1000;
/** A gateway without this call is not going to have it a minute later. */
export const MISSING_MS = 60 * 60 * 1000;
/** An answer this version cannot read. */
export const UNREADABLE_MS = 10 * 60 * 1000;
/** The least wait after "try later" (429, 503), which itself often says one second. */
export const BUSY_MS = 30 * 1000;
const TIMEOUT_MS = 10 * 1000;

const PERIODS = new Set(['hour', 'day', 'week', 'month']);
const STATUSES = new Set(['ok', 'insufficient', 'arrears']);

class Mismatch extends Error {}
const need = (ok) => { if (!ok) throw new Mismatch('unexpected answer'); };
const amount = (value) => { need(typeof value === 'string' && value.length <= 40 && /^-?\d+(\.\d+)?$/.test(value)); return Number(value); };
const currency = (value) => { need(typeof value === 'string' && /^[A-Z]{3}$/.test(value)); return value; };
const time = (value) => { const at = typeof value === 'string' ? Date.parse(value) : NaN; need(Number.isFinite(at)); return at; };

/** One limit or budget: what was spent of how much, over which period. */
function allowance(row) {
  need(row && typeof row === 'object' && PERIODS.has(row.period) && Number.isInteger(row.period_length) && row.period_length > 0);
  return {
    amount: amount(row.amount), spent: amount(row.spent), remaining: amount(row.remaining), currency: currency(row.currency),
    period: row.period, every: row.period_length,
    // An hour slides: it has no moment at which it starts over.
    ...(row.resets_at === null ? {} : { resetsAt: time(row.resets_at) }),
  };
}

/**
 * The answer as the page draws it, or undefined when it is not what this version knows.
 * A null stays apart from 0 and from false: no balance to see is not an empty one, and
 * "cannot tell whether the shared budget is used up" is not "it is not".
 */
export function parseKeyInfo(body) {
  try {
    const data = body?.data;
    need(data && typeof data === 'object' && data.key && typeof data.key === 'object');
    need(typeof data.key.name === 'string' && typeof data.key.scope === 'string' && Array.isArray(data.budgets));
    need(data.limit === null || typeof data.limit === 'object');
    need([true, false, null].includes(data.shared_budget_exhausted));
    need(data.balance === null || typeof data.balance === 'object');
    const personal = data.key.scope === 'personal';
    let balance = null;
    // Any other key says nothing about the account.
    if (personal && data.balance) {
      need(STATUSES.has(data.balance.balance_status));
      balance = { available: amount(data.balance.available), currency: currency(data.balance.currency), status: data.balance.balance_status };
    }
    return {
      name: data.key.name.trim().slice(0, 120),
      personal,
      limit: data.limit && allowance(data.limit),
      budgets: data.budgets.map((row) => { need(typeof row?.scope === 'string'); return { scope: row.scope, ...allowance(row) }; }),
      canSpend: data.can_spend === null ? null : amount(data.can_spend),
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
  }

  /**
   * @returns `{ state, info?, nextMs }`: `ok`, `stale` (the gateway cannot say right now; `info` is what it said last)
   *   or `hidden` (nothing to show, whatever the reason); `nextMs`, how long until asking again can tell anything new.
   */
  async get(site, apiKey, { signal } = {}) {
    // Another key, address or header is another answer; the one before it is forgotten.
    const id = createHash('sha256').update(JSON.stringify([site.baseURL, site.headers, apiKey])).digest('hex');
    if (this.entry?.id !== id) this.entry = { id, until: 0, state: 'hidden', last: undefined };
    const entry = this.entry;
    if (this.now() >= entry.until) {
      entry.reading ??= this.read(site, apiKey, entry).finally(() => { entry.reading = undefined; });
      await raceAbort(entry.reading, signal);
    }
    return { state: entry.state, ...(entry.state === 'hidden' ? {} : { info: entry.last }), nextMs: Math.max(1000, entry.until - this.now()) };
  }

  async read(site, apiKey, entry) {
    const settle = (state, wait) => { entry.state = state; entry.until = this.now() + wait; };
    let body;
    try {
      body = await fetchJson(`${site.baseURL}/v1/key`, { timeoutMs: TIMEOUT_MS, maxBytes: 256 * 1024, ...this.request(site, apiKey) });
    } catch (error) {
      if (error?.status === 503 || error?.status === 429) {
        settle(entry.last ? 'stale' : 'hidden', Math.min(MISSING_MS, Math.max(BUSY_MS, error.retryAfterMs ?? 0)));
        return;
      }
      // Without a balance there is nothing to do about it here, so nothing is said: a refused key is told by the model list.
      if (error?.status === 404 || error?.code === 'AUTH') entry.last = undefined;
      settle('hidden', error?.status === 404 ? MISSING_MS : error?.code === 'BAD_RESPONSE' ? UNREADABLE_MS : TTL_MS);
      return;
    }
    entry.last = parseKeyInfo(body);
    settle(entry.last ? 'ok' : 'hidden', entry.last ? TTL_MS : UNREADABLE_MS);
  }
}
