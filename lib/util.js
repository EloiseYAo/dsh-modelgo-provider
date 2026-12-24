/**
 * Shared helpers: site URLs, bounded HTTP, secret redaction.
 */

import { refusalOf } from './refusal.js';

/** Site root without trailing slash or version segment (`https://api.modelgo.ai`). */
export function siteRoot(baseURL) {
  return String(baseURL ?? '').trim().replace(/\/+$/, '').replace(/\/v\d+$/, '');
}

/** SDK base per pi-ai wire API: OpenAI protocols under /v1, Anthropic Messages at the root. */
export function baseUrlFor(baseURL, api) {
  const root = siteRoot(baseURL);
  return api === 'anthropic-messages' ? root : `${root}/v1`;
}

/** Replace every occurrence of a secret (and anything shaped like a ModelGo key) in text. */
export function redact(text, secret) {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('<redacted>');
  return out.replace(/mgk_[A-Za-z0-9_-]{8,}/g, 'mgk_<redacted>');
}

/**
 * A key as the page may show it: its first and last few characters, so a person
 * can tell which key is in use without the key being readable (`mgk_ab…a3f9`).
 * Short values show less, and one too short to mask shows nothing of itself.
 */
export function maskKey(secret) {
  const value = String(secret ?? '').trim();
  if (value.length < 12) return value ? '…' : '';
  const head = value.startsWith('mgk_') ? 6 : 4;
  return `${value.slice(0, head)}…${value.slice(-4)}`;
}

/** Stable short fingerprint of a secret, for cache keys (never the secret itself). */
export function fingerprint(secret) {
  let h = 2166136261;
  for (const ch of String(secret ?? '')) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * Wait for a shared promise on behalf of one caller: the caller's abort ends
 * its wait without cancelling the work others are waiting on.
 */
export function raceAbort(promise, signal) {
  if (!signal) return promise;
  // The shared work's own failure is handled here too, whether or not this caller still waits for it.
  promise.catch(() => {});
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const plain = (value) => ['string', 'number', 'boolean'].includes(typeof value);
/** One parameter's problem with its plain fields only: `param`, `code`, `reason`, `allowed`. */
const plainDetail = ({ param, code, reason, allowed }) => ({
  param, ...(plain(code) ? { code } : {}), ...(plain(reason) ? { reason } : {}), ...(Array.isArray(allowed) ? { allowed: allowed.filter(plain) } : {}),
});

/** `Retry-After` in milliseconds, given as seconds or as an HTTP date; undefined when it is neither. */
export function retryAfterMs(value, now = Date.now()) {
  const text = String(value ?? '').trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = /^[A-Z][a-z]+,? .*\d/.test(text) ? Date.parse(text) : NaN;
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export class SiteError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = 'SiteError';
    this.code = code;
    Object.assign(this, details);
  }
}

/**
 * A response's body as text, at most `maxBytes` bytes of it as delivered (after
 * any decompression): counted chunk by chunk as it arrives, the read cancelled
 * the moment it goes over, so an oversized answer is never held whole.
 * @param tooLarge - () => the error to throw then.
 */
export async function readCapped(res, maxBytes, tooLarge) {
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : undefined;
  if (!reader) {
    // A response without a stream (a test double): measured once read.
    const text = await res.text();
    if (Buffer.byteLength(text) > maxBytes) throw tooLarge();
    return text;
  }
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
}

/**
 * Fetch JSON from a ModelGo site: a GET, or a POST when a `body` is given.
 * Redirects are not followed, so the bearer token is never replayed to another
 * host. Every error message is redacted.
 */
export async function fetchJson(url, { apiKey, headers = {}, timeoutMs = 15_000, signal, maxBytes = 8 * 1024 * 1024, fetchImpl = fetch, body } = {}) {
  const clean = (message) => redact(message, apiKey);
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);
  let res;
  try {
    res = await fetchImpl(url, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'manual',
      signal: AbortSignal.any(signals),
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        ...headers,
      },
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError';
    throw new SiteError(clean(`${timedOut ? 'timed out' : 'network error'} calling ${url}: ${error?.message ?? error}`), timedOut ? 'TIMEOUT' : 'UNREACHABLE');
  }
  if (res.status >= 300 && res.status < 400) {
    throw new SiteError(clean(`${url} redirected to ${res.headers.get('location') ?? '?'}; check the base URL`), 'REDIRECT', { status: res.status });
  }
  let text;
  try {
    text = await readCapped(res, maxBytes, () => new SiteError(`response from ${url} is larger than ${maxBytes} bytes`, 'TOO_LARGE', { status: res.status }));
  } catch (error) {
    if (error instanceof SiteError) throw error;
    // The body stopped after the headers: a timeout or a dropped connection, as when no answer came at all.
    const timedOut = error?.name === 'TimeoutError';
    throw new SiteError(clean(`${timedOut ? 'timed out' : 'network error'} reading ${url}: ${error?.message ?? error}`), timedOut ? 'TIMEOUT' : 'UNREACHABLE', { status: res.status });
  }
  let json;
  try { json = text.length > 0 ? JSON.parse(text) : undefined; } catch { json = undefined; }
  if (!res.ok) {
    // Whatever the body holds, only text and numbers are taken from it: making text of anything else can itself throw.
    const said = [json?.error?.message, json?.message].find((value) => typeof value === 'string');
    const message = said ?? text.slice(0, 300);
    const code = res.status === 401 || res.status === 403 ? 'AUTH' : res.status === 429 ? 'RATE_LIMIT' : res.status >= 500 ? 'SERVER' : 'HTTP';
    // Per-parameter problems, as the unified endpoints report them.
    const details = Array.isArray(json?.error?.details) ? json.error.details.filter((d) => d && typeof d.param === 'string').map(plainDetail) : [];
    // Why it was refused, when that is the user's money or limits: one of our own words, never the gateway's text.
    const refusal = refusalOf(res.status, json?.error);
    const retryAfter = retryAfterMs(res.headers?.get?.('retry-after'));
    throw new SiteError(clean(`HTTP ${res.status} from ${url}: ${message}`), code, {
      status: res.status, ...(refusal ? { refusal } : {}), ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }), ...(details.length ? { details: JSON.parse(clean(JSON.stringify(details))) } : {}),
    });
  }
  if (json === undefined) throw new SiteError(`${url} returned a non-JSON body`, 'BAD_RESPONSE', { status: res.status });
  return json;
}

/**
 * DSH's rule for a well-formed API key (`normalizeApiKey` in dsh-credentials
 * 0.2.3+): trimmed, non-empty, printable ASCII without space.
 * @returns `{ ok: true, value }` or `{ ok: false, reason: 'empty' | 'illegalCharacters' }`.
 */
export function normalizeApiKey(raw) {
  const value = String(raw ?? '').trim();
  if (value.length === 0) return { ok: false, reason: 'empty' };
  if (!/^[\x21-\x7E]+$/.test(value)) return { ok: false, reason: 'illegalCharacters' };
  return { ok: true, value };
}
