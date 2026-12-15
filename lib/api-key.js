/**
 * Accept one supplied API key, or refuse it as unusable.
 *
 * DSH 0.2.1–0.2.2 export `assertUsableApiKey` from `@deepseek-ai/dsh-llm`;
 * 0.2.3 and later (0.3 included) do not — the predicate moved to
 * `@deepseek-ai/dsh-credentials` as `normalizeApiKey` and each consumer words
 * its own diagnostic. A static named import of a missing export fails the
 * whole module at link time (issue #2), so the host's copy is looked up on the
 * namespace object and the same rule is applied locally when the host has none.
 */
import * as dshLlm from '@deepseek-ai/dsh-llm';
import { normalizeApiKey } from './util.js';

/**
 * The diagnosis `assertUsableApiKey` gave on DSH 0.2.x: trims silently,
 * refuses a blank key or one no HTTP header can carry, never echoes the key.
 * @param {string} raw - the key exactly as stored, configured or typed.
 * @param {string} pkg - prefix for the diagnostic.
 * @param {string} ref - the credential reference the value resolved through.
 * @returns {string} the trimmed key.
 */
export function localAssertUsableApiKey(raw, pkg, ref) {
  const checked = normalizeApiKey(raw);
  if (checked.ok) return checked.value;
  throw new dshLlm.LlmError(
    checked.reason === 'empty'
      ? `${pkg}: the API key resolved from ${ref} is blank; set ${ref} to the raw key`
        + ' (the web Models page writes it) or export it in the launching environment'
      : `${pkg}: the API key resolved from ${ref} contains characters no HTTP header can carry;`
        + ` set ${ref} to the raw key alone (the web Models page writes it)`,
    'INVALID_CREDENTIAL',
  );
}

/** The host's implementation when it still exports one, else the local copy. */
export const assertUsableApiKey = typeof dshLlm.assertUsableApiKey === 'function'
  ? dshLlm.assertUsableApiKey
  : localAssertUsableApiKey;
