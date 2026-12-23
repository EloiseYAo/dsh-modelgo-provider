/**
 * Models by use ("pick by scene" on the Models tab): a short list kept by hand
 * in `data/recommendations.json`, and what must still hold before any of it is
 * shown.
 *
 *   { "checked": "2026-12-23", "currency": "USD",
 *     "prices": { "<model id>": { "input": 1.64, "output": 8.2 } },
 *     "scenes": [ { "id": "code", "needs": ["image" | "flat_context"],
 *       "models": [ { "id": "…", "reason": { "zh": "…", "en": "…" },
 *         "source": { "fields": ["description"], "quote": "…" } } ] } ] }
 *
 * `checked` is the day a person last checked the list (scripts/recommend-models.mjs
 * proposes candidates and tells what has gone stale); `prices` are the billed
 * catalog prices that day, per million tokens. A reason says only what the
 * catalog's own model description says, or what its figures give; `source`
 * names the fields, and the words of the Chinese description it rests on.
 *
 * Everything else is read live, so an old plugin does not go on recommending a
 * model that is gone, hidden, dearer or not this key's. When something cannot
 * be told, the model is left out.
 */
import { readFileSync } from 'node:fs';

const DAY_MS = 86_400_000;
/** A list not checked for longer than this is not shown at all. */
export const MAX_AGE_DAYS = 90;
/** Older than this the tests fail, so the list is looked at again well before it disappears. */
export const REFRESH_DAYS = 45;
/** A model whose input or output price rose by more than this since the check is left out. */
export const PRICE_RISE = 0.25;
/** What a scene may ask of a model, on top of the checks every model passes. */
export const NEEDS = Object.freeze({
  // As the plugin itself decides it: what it would send pictures to.
  image: ({ model }) => model.input?.includes('image') === true,
  // One price whatever the length of the context.
  flat_context: ({ price }) => !price.tiers?.some((tier) => tier.min > 0),
});

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const checkedAt = (list) => (/^\d{4}-\d{2}-\d{2}$/.test(list?.checked ?? '') ? Date.parse(`${list.checked}T00:00:00Z`) : NaN);

/** Everything wrong with a list, as `<where>: <why>` ([] when nothing is). */
export function recommendationProblems(list) {
  if (!isObject(list)) return ['the file: not an object'];
  const problems = [];
  if (!Number.isFinite(checkedAt(list))) problems.push('checked: not a date');
  if (!isText(list.currency)) problems.push('currency: not a text');
  if (!isObject(list.prices)) problems.push('prices: not an object');
  if (!Array.isArray(list.scenes)) return [...problems, 'scenes: not a list'];
  const scenes = new Set();
  for (const [i, scene] of list.scenes.entries()) {
    const at = `scenes.${isText(scene?.id) ? scene.id : i}`;
    if (!isText(scene?.id)) problems.push(`${at}: no id`);
    else if (scenes.has(scene.id)) problems.push(`${at}: given twice`);
    scenes.add(scene?.id);
    if (scene?.needs !== undefined && !(Array.isArray(scene.needs) && scene.needs.every((need) => Object.hasOwn(NEEDS, need)))) problems.push(`${at}.needs: not known`);
    if (!Array.isArray(scene?.models)) { problems.push(`${at}.models: not a list`); continue; }
    const seen = new Set();
    for (const [n, row] of scene.models.entries()) {
      const where = `${at}.${isText(row?.id) ? row.id : n}`;
      if (!isText(row?.id)) { problems.push(`${where}: no id`); continue; }
      if (seen.has(row.id)) problems.push(`${where}: given twice`);
      seen.add(row.id);
      for (const lang of ['zh', 'en']) if (!isText(row.reason?.[lang])) problems.push(`${where}.reason.${lang}: missing`);
      if (!Array.isArray(row.source?.fields) || !row.source.fields.length || !row.source.fields.every(isText)) problems.push(`${where}.source: names no field`);
      const price = isObject(list.prices) && Object.hasOwn(list.prices, row.id) ? list.prices[row.id] : undefined;
      if (!isPrice(price?.input) || !isPrice(price?.output)) problems.push(`${where}: no price from the day of the check`);
    }
  }
  return problems;
}

/** The shipped list, or undefined when it cannot be read or is wrong anywhere: then nothing is recommended. */
export function loadRecommendations(file) {
  try {
    const list = JSON.parse(readFileSync(file, 'utf8'));
    return recommendationProblems(list).length ? undefined : list;
  } catch { return undefined; }
}

/** Whole days since the list was checked; negative while the clock is behind it. */
export const ageInDays = (list, now) => Math.floor((now - checkedAt(list)) / DAY_MS);

/**
 * The scenes to show now, each with the models that still pass; a scene with none is left out.
 * @param options.list - the list ({@link loadRecommendations}).
 * @param options.models - the chat models offered here, as the plugin resolved them (`id`, `input`).
 * @param options.served - the ids the gateway listed for this key; undefined when it could not be read.
 * @param options.table - the price table (lib/pricing.js): `fresh` every publicly listed model, `hidden`, `prices`.
 * @returns `{ checked, scenes: [{ id, models: [{ id, reason }] }] }`, or undefined when there is nothing to show.
 */
export function recommend({ list, models, served, table, now }) {
  if (!list || !served || !table?.fresh || !(ageInDays(list, now) <= MAX_AGE_DAYS)) return undefined;
  const usable = new Set(served);
  const hidden = new Set(table.hidden ?? []);
  const byId = new Map(models.map((model) => [model.id, model]));
  const passes = (id, needs) => {
    const model = byId.get(id);
    // Not this key's, no longer public, or never on the model square.
    if (!model || !usable.has(id) || hidden.has(id) || !Object.hasOwn(table.fresh, id)) return false;
    const price = Object.hasOwn(table.prices ?? {}, id) ? table.prices[id] : undefined;
    const then = list.prices[id];
    // A price in another currency cannot be compared.
    if (!price || !then || (price.currency ?? 'USD') !== list.currency) return false;
    // The last digit of a product is not a rise.
    const limit = (value) => value * (1 + PRICE_RISE) * (1 + 1e-9);
    if (!(price.input <= limit(then.input) && price.output <= limit(then.output))) return false;
    return needs.every((need) => NEEDS[need]({ model, price }));
  };
  const scenes = list.scenes
    .map((scene) => ({ id: scene.id, models: scene.models.filter((row) => passes(row.id, scene.needs ?? [])).map(({ id, reason }) => ({ id, reason })) }))
    .filter((scene) => scene.models.length);
  return scenes.length ? { checked: list.checked, scenes } : undefined;
}

/** Every model in any of the scenes shown: the ones marked "recommended". */
export const recommendedIds = (shown) => new Set((shown?.scenes ?? []).flatMap((scene) => scene.models.map((row) => row.id)));
