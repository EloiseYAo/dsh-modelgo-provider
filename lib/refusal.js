/**
 * Why ModelGo refused a call for want of money, read from the gateway's own structured error and nothing else:
 * `error.metadata.error_class`, or the number that goes with it (`app_error_id`) where no class is given. A
 * sentence is never read, and what is not known here stays unknown: nobody is sent to top up on a guess.
 */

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
  const numbered = id === undefined || id === null ? undefined : Object.keys(IDS).find((name) => String(IDS[name]) === String(id)) ?? 'unknown';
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
  const [, named, leading, json] = /^(?:[^\n{]{0,80}\((\d{3})\): ?|(\d{3}):? ?)?(\{[\s\S]*\})\s*$/.exec(typeof failure?.message === 'string' ? failure.message : '') ?? [];
  if (!json) return undefined;
  const said = named ?? leading;
  const status = failure.status ?? Number(said);
  if (said !== undefined && Number(said) !== status) return undefined;
  let body;
  try { body = JSON.parse(json); } catch { return undefined; }
  return refusalOf(status, object(body.error) ?? body);
}

/**
 * How a text about such a refusal starts: DSH keeps a failure's text and a code of its own, and nothing else, so this
 * is how the page learns the reason (client.js REFUSED). Only calls this plugin made get it, and always in front, where
 * neither the gateway's words nor another provider's failure can put it.
 */
export const mark = (refusal) => `[modelgo:${refusal}] `;

/** A chat stream whose failure starts with the mark when ModelGo refused the call for want of money. Everything else passes as it is. */
export async function* marked(source) {
  for await (const chunk of source) {
    let out = chunk;
    try {
      const failure = chunk?.type === 'finish' && chunk.reason?.kind === 'error' ? chunk.reason.failure : undefined;
      const refusal = failure && refusalIn(failure);
      if (refusal) out = { ...chunk, reason: { ...chunk.reason, failure: { ...failure, message: mark(refusal) + failure.message } } };
    } catch { /* a chunk that cannot be read goes on as it came */ }
    yield out;
  }
}
