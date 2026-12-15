/**
 * Image limits for one site's pi-ai provider profile. No host imports, so the
 * unit tests can pin these numbers without a DSH install.
 */

const MIB = 1024 * 1024;

/** DSH's own default (`DEFAULT_REQUEST_IMAGE_BUDGET_COUNT`, 0.2.3+): the request image budget is split this many ways. */
export const REQUEST_IMAGE_BUDGET_COUNT = 20;

/**
 * Image payload bound for one site. The gateway publishes its inbound body cap
 * (`max_request_bytes`); half of it is left for text, tools and JSON.
 */
export function imageBytesBudget(maxRequestBytes) {
  const ceiling = 20 * MIB;
  return maxRequestBytes ? Math.max(MIB, Math.min(ceiling, Math.floor(maxRequestBytes / 2))) : ceiling;
}

/**
 * The image fields of a resolved pi-ai provider profile.
 *
 * The per-image cap and the request budget's divisor are named differently
 * across DSH lines: 0.2.1–0.2.2 read `requestImageMaxBytes`; 0.2.3 and later
 * (0.3 included) read `maxImageBytes` and divide the request budget by
 * `requestImageBudgetCount` — without that divisor every image target is NaN.
 * Each line ignores the other line's fields, so both are set.
 */
export function imageProfileFields(maxRequestBytes) {
  return {
    maxRequestImageBytes: imageBytesBudget(maxRequestBytes),
    maxRequestImages: 50,
    imageOffloadCountQuantum: 10,
    requestImagePixelBudget: 2048 * 2048,
    requestImageMaxBytes: MIB,
    maxImageBytes: MIB,
    requestImageBudgetCount: REQUEST_IMAGE_BUDGET_COUNT,
  };
}
