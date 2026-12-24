/**
 * Why ModelGo refused a call for want of money, read from the gateway's own structured error and nothing else:
 * `error.metadata.error_class`, or the number that goes with it (`app_error_id`) where no class is given. A
 * sentence is never read, and what is not known here stays unknown: nobody is sent to top up on a guess.
 */
import { createHmac, randomBytes } from 'node:crypto';

/** The refusals that are the user's own money or limits, each with its `app_error_id`. All come with HTTP 402. */
const IDS = Object.freeze({
  billing_insufficient: 4021,
  api_key_limit_reached: 4022,
  workspace_budget_limit_reached: 4023,
  member_budget_limit_reached: 4024,
  key_budget_limit_reached: 4025,
});
const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : undefined);

/**
 * @param status - the HTTP status of the answer.
 * @param error - the `error` object of the gateway's answer.
 * @returns one of the classes above, or undefined: another failure, or one whose status, class and number do not agree.
 */
export function refusalOf(status, error) {
  const metadata = object(object(error)?.metadata);
  if (status !== 402 || !metadata) return undefined;
  const { error_class: cls, app_error_id: id } = metadata;
  // An integer, or the same written in digits. Anything else (a list, an object, true) is no number.
  const number = Number.isInteger(id) ? id : typeof id === 'string' && /^\d{1,9}$/.test(id) ? Number(id) : undefined;
  const numbered = number === undefined ? undefined : Object.keys(IDS).find((name) => IDS[name] === number) ?? 'unknown';
  if (cls === undefined || cls === null) return numbered === 'unknown' ? undefined : numbered;
  if (typeof cls !== 'string' || !Object.hasOwn(IDS, cls)) return undefined;
  return numbered === undefined || numbered === cls ? cls : undefined;
}

/**
 * The same, from a failed chat call as the SDK renders it: `402: {…}`, `402 {…}` or `modelgo API error (402): {…}`,
 * the JSON being the answer's body or its `error` object. Anything else, a body cut short included, is not read.
 * @param failure - `{ message, status? }`; where DSH gives the status, it is the one that counts.
 */
export function refusalIn(failure) {
  const [, named, leading, json] = /^(?:[\w.-]{1,40} API error \((\d{3})\): ?|(\d{3}):? ?)?(\{[\s\S]*\})\s*$/.exec(typeof failure?.message === 'string' ? failure.message : '') ?? [];
  if (!json) return undefined;
  const said = named ?? leading;
  const status = failure.status ?? Number(said);
  if (said !== undefined && Number(said) !== status) return undefined;
  let body;
  try { body = JSON.parse(json); } catch { return undefined; }
  const error = object(body.error) ?? body;
  // An HTTP status inside that is another one than outside: two that disagree.
  if (Number.isInteger(error.code) && error.code >= 100 && error.code < 600 && error.code !== status) return undefined;
  return refusalOf(status, error);
}

/**
 * Which failures of this plugin's own calls were such refusals. DSH keeps a failure's text, a code of its own and
 * maybe the status, and nothing that says who refused or why; adding that to the text would show it to people and to
 * the model. So the text goes on exactly as it came, and the page asks here about a failure it sees.
 *
 * Kept in memory only, as a digest of the text and of where it happened (a session, a tool call): never the text.
 * What was not noted, by another provider's failure say, or before DSH started, has no answer.
 */
export class Refusals {
  /** @param options.now - injectable clock, for tests. */
  constructor({ now = Date.now, max = 500, ttlMs = 24 * 60 * 60 * 1000 } = {}) {
    Object.assign(this, { now, max, ttlMs, salt: randomBytes(32), held: new Map() });
  }

  digest(where, text) { return createHmac('sha256', this.salt).update(JSON.stringify([where, text])).digest('base64'); }

  /** @param where - `{ sessionId }` of a chat call, `{ callId }` of a tool call. */
  note(where, text, refusal) {
    const place = placeOf(where);
    if (!place || typeof text !== 'string' || !Object.hasOwn(IDS, refusal)) return;
    const id = this.digest(place, text);
    this.held.delete(id);
    this.held.set(id, { refusal, at: this.now() });
    // Oldest first: a Map keeps the order things were noted in.
    for (const [old, { at }] of this.held) {
      if (this.held.size <= this.max && this.now() - at < this.ttlMs) break;
      this.held.delete(old);
    }
  }

  /** @returns the class noted for that very text at that place, or undefined. */
  of(where, text) {
    const place = placeOf(where);
    const hit = place && typeof text === 'string' ? this.held.get(this.digest(place, text)) : undefined;
    return hit && this.now() - hit.at < this.ttlMs ? hit.refusal : undefined;
  }
}
const placeOf = (where) => ['sessionId', 'callId'].filter((kind) => typeof where?.[kind] === 'string' && where[kind]).map((kind) => `${kind}:${where[kind]}`)[0];

/** A chat stream, every chunk as it came; `onRefusal(message, refusal)` hears of a failure that was such a refusal, before the failure goes on. */
export async function* watched(source, onRefusal) {
  for await (const chunk of source) {
    try {
      const failure = chunk?.type === 'finish' && chunk.reason?.kind === 'error' ? chunk.reason.failure : undefined;
      const refusal = failure && refusalIn(failure);
      if (refusal) onRefusal?.(failure.message, refusal);
    } catch { /* a chunk that cannot be read goes on as it came */ }
    yield chunk;
  }
}
