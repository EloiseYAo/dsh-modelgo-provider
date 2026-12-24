/**
 * Turning a catalog entry into the pi-ai model DSH serves.
 *
 * Every fact is taken from the first source that has it:
 *
 *   1. the user's entry for that model id in `sites.<id>.models`;
 *   2. what the site itself publishes (`/v1/models`, `/v1/models/{id}/endpoints`);
 *   3. the snapshot shipped in `data/model-profiles.json` — the wire quirks no
 *      listing discloses (thinking format, level map, compat switches, output
 *      caps), with corrections for limits the site sets lower than the vendor;
 *   4. a conservative default: text only, no reasoning levels, and an output
 *      cap of 32,768 tokens (less for a small context window).
 *
 * The capability defaults under-claim on purpose. DSH refuses an effort a model did not
 * advertise and a provider rejects an image it cannot read, so an unknown model
 * is offered plain rather than with capabilities nobody verified.
 */
import { readFileSync } from 'node:fs';
import { PROTOCOL_TO_API } from './catalog.js';
import { piCost } from './pricing.js';
import { baseUrlFor } from './util.js';

export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 32_768;
export const APIS = Object.freeze(['openai-completions', 'anthropic-messages', 'openai-responses']);
export const LEVELS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/**
 * The snapshot as one table. `models` is written by scripts/import-pi-models.mjs; `manual` holds what
 * is maintained here by hand: models the import has none of, and single fields that correct an imported one.
 * A manual field wins, and replaces the imported one whole: `thinkingLevelMap` and `compat` are not merged
 * key by key, so a manual one must list everything the model needs.
 */
export function mergeProfiles({ models = {}, manual = {} }) {
  const merged = { ...models };
  for (const [id, fields] of Object.entries(manual)) merged[id] = { ...models[id], ...fields };
  return merged;
}

let shipped;
const snapshot = () => {
  if (!shipped) {
    const file = JSON.parse(readFileSync(new URL('../data/model-profiles.json', import.meta.url), 'utf8'));
    shipped = { models: mergeProfiles(file), sites: file.sites };
  }
  return shipped;
};

/** The shipped snapshot, keyed by model id. */
export function shippedProfiles() { return snapshot().models; }

/**
 * Corrections that hold on one site, keyed by model id: a site may admit a
 * lower limit than the model's vendor documents.
 */
export function shippedSiteProfiles(siteId) { return snapshot().sites?.[siteId] ?? {}; }

const isClaude = (id) => /(^|\/)claude/i.test(id);

/**
 * The wire API for one model.
 * @param id - model id.
 * @param protocols - codes the site advertises for it, when known.
 * @param preferred - the snapshot's (or user's) choice, honoured while the site allows it.
 * @returns a pi-ai API id, or `undefined` when the site advertises no chat protocol.
 */
export function pickApi(id, protocols, preferred) {
  const fallback = preferred ?? (isClaude(id) ? 'anthropic-messages' : 'openai-completions');
  if (!protocols) return fallback;
  const offered = protocols.map((code) => PROTOCOL_TO_API[code]).filter(Boolean);
  if (!offered.length) return undefined;
  if (offered.includes(fallback)) return fallback;
  return APIS.find((api) => offered.includes(api));
}

/** A pi-ai `thinkingLevelMap` exposing exactly `levels`. */
function levelMap(levels) {
  const allowed = new Set(levels);
  return Object.fromEntries(LEVELS.map((level) => [level, allowed.has(level) ? level : null]));
}

/**
 * Resolve one model.
 * @param site - the resolved site (`id`, `baseURL`).
 * @param entry - the site's catalog entry; `{ id }` alone for a model the user added by hand.
 * @param options.override - the user's entry for this id, if any.
 * @param options.protocols - codes read from the endpoints listing, if it was asked.
 * @param options.price - the model's list price from the site's catalog (lib/pricing.js), if known.
 * @returns the pi-ai model, the output cap the user pinned, and whether DSH's own calls run on the vendor's default, or `undefined`
 *   when the site offers this model on no chat protocol.
 */
export function resolveModel(site, entry, { override = {}, protocols, price, profiles = shippedProfiles(), siteProfiles = shippedSiteProfiles(site.id) } = {}) {
  const known = { ...profiles[entry.id], ...siteProfiles[entry.id] };
  const api = pickApi(entry.id, protocols ?? entry.protocols, override.api ?? known.api);
  if (!api) return undefined;

  const published = entry.input?.filter((m) => m === 'text' || m === 'image');
  const input = override.input?.length ? override.input : published?.length ? published : known.input ?? ['text'];

  const levels = override.reasoningLevels;
  const reasoning = levels ? levels.some((level) => level !== 'off') : Boolean(known.reasoning);
  const thinkingLevelMap = levels ? levelMap(levels) : known.thinkingLevelMap;

  const contextWindow = override.contextWindow ?? entry.contextWindow ?? known.contextWindow ?? DEFAULT_CONTEXT_WINDOW;

  return {
    pinnedMaxTokens: override.maxTokens,
    // DSH's own calls (compaction and the like) run as the vendor does too, not at "off" (lib/adapter.js).
    vendorDefault: Boolean(known.vendorDefault),
    model: {
      id: entry.id,
      name: override.name || entry.id,
      api,
      provider: site.id,
      baseUrl: baseUrlFor(site.baseURL, api),
      reasoning,
      input,
      // List price per million tokens, in the site's currency; zero when the catalog has none.
      cost: piCost(price),
      contextWindow,
      // pi-ai sends this as the request's output cap when the caller names none,
      // so an unsized model gets a modest one that still fits its context.
      maxTokens: override.maxTokens ?? entry.maxTokens ?? known.maxTokens ?? Math.min(DEFAULT_MAX_TOKENS, Math.floor(contextWindow / 2)),
      ...(reasoning && thinkingLevelMap ? { thinkingLevelMap } : {}),
      ...(known.compat ? { compat: known.compat } : {}),
    },
  };
}
