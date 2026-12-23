/**
 * Models by use ("pick by scene" on the Models tab): a short list kept by hand
 * in `data/recommendations.json`, and what must still hold before any of it is
 * shown.
 *
 *   { "checked": "2026-12-23", "currency": "USD",
 *     "prices": { "<model id>": { "input": 1.64, "output": 8.2 } },
 *     "scenes": [ { "id": "code", "needs": ["image" | "context_1m" | "flat_context"], "order": ["balanced", "budget", "best"],
 *       "models": [ { "id": "…", "position": "best" | "balanced" | "budget", "facts": ["context" | "flat"],
 *         "basis": { "vendor": "OpenAI", "variant": "High", "score": 55, "cost": 3.28, "latencyMs": 19943 },
 *         "source": { "fields": ["description"], "quote": "…" } } ] } ] }
 *
 * `checked` is the day a person last checked the list (scripts/recommend-models.mjs
 * proposes candidates and tells what has gone stale); `prices` are the billed
 * catalog prices that day, per million tokens. `position` is what a model is
 * picked for in its scene, each at most once and in that order; one nothing
 * * qualifies for is left out. A scene's `order` shows them in another one. `basis`
 * is what the model was compared by, all from one row of the ranking: its vendor,
 * reasoning level (null when it has none), score, cost (per task, or the blended
 * price) and, for Everyday questions, how long the ranking timed it. The weekly
 * check goes over all of it. No reason is written here: the page words the score
 * and the cost ({@link recommend} `figures`; client.js), so the text cannot say
 * other than the data. `source` names what a pick rests on and, where that is the
 * catalog's description, its words in the Chinese one. The file holds no context
 * length and no pricing rule: those are worked out from the models and prices of
 * the moment ({@link factsOf}) and said after it.
 *
 * Everything else is read live, so an old plugin does not go on recommending a
 * model that is gone, hidden, dearer or not this key's. When something cannot
 * be told, the model is left out.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ratesFor } from './pricing.js';

const DAY_MS = 86_400_000;
/** A list not checked for longer than this is not shown at all. */
export const MAX_AGE_DAYS = 90;
/** Older than this the weekly check fails (.github/workflows/recommendations.yml), well before the list disappears. */
export const REFRESH_DAYS = 45;
/** A model whose input or output price rose by more than this since the check is left out. */
export const PRICE_RISE = 0.25;
/** Everyday questions: only answers finished within this, as the ranking timed them. */
export const PROMPT_MS = 30_000;
/** What a model may be picked for, in the order shown. */
export const POSITIONS = Object.freeze(['best', 'balanced', 'budget']);
/** What a scene may ask of a model, on top of the checks every model passes. */
export const NEEDS = Object.freeze({
  // As the plugin itself decides it: what it would send pictures to.
  image: ({ model }) => model.input?.includes('image') === true,
  // As the plugin resolved it: 128K where the gateway gives none.
  context_1m: ({ model }) => model.contextWindow >= 1_000_000,
  // No higher price for a longer context.
  flat_context: ({ price }) => surcharge(price) === undefined,
});
/** What a reason may add on top of the price rules, which are always said. */
const FACTS = ['context', 'flat'];

const RATES = ['input', 'output', 'cacheRead', 'cacheWrite'];
/** Whether any of the four rates is higher; a scaled rate's last digit is not. */
const dearer = (after, before) => RATES.some((rate) => after[rate] > before[rate] * (1 + 1e-9));
/**
 * Where a longer context starts to cost more, in tokens; undefined when it never
 * does. What a call pays on each side of a boundary (lib/pricing.js ratesFor),
 * not the catalog's head price: a band from zero may be priced apart from it.
 */
const surcharge = (price) => {
  const bands = [...(price.tiers ?? [])].sort((a, b) => a.min - b.min);
  return bands.find((band, i) => {
    if (!(band.min > 0)) return false;
    // The end of the band below, should the catalog leave a gap between the two.
    const below = Math.min(band.min - 1, bands[i - 1]?.max ?? Infinity);
    return dearer(ratesFor(price, { prompt: band.min }), ratesFor(price, { prompt: below }));
  })?.min;
};
/** Whether a price rose by more than {@link PRICE_RISE} on either side. The last digit of a product is not a rise. */
export const roseTooMuch = (now, then) => ['input', 'output'].some((side) => now[side] > then[side] * (1 + PRICE_RISE) * (1 + 1e-9));

/**
 * What can be said of a model from its resolved context and its price now, in
 * order: `{ context }`, `{ flat }`, `{ step }` (the first token count that costs
 * more) and `{ peak }` (the multiplier, or true when the windows differ). The
 * last two are said whether or not the list asks: they cost money.
 */
export function factsOf({ model, price, facts = [] }) {
  const from = surcharge(price);
  const usual = ratesFor(price);
  const peaks = (price.peaks ?? []).filter((peak) => (peak.rate === undefined ? dearer(peak, usual) : peak.rate > 1));
  const [rate] = peaks.map((peak) => peak.rate);
  return [
    ...(facts.includes('context') && model.contextWindow > 0 ? [{ context: model.contextWindow }] : []),
    ...(from !== undefined ? [{ step: from }] : facts.includes('flat') ? [{ flat: true }] : []),
    ...(peaks.length ? [{ peak: rate !== undefined && peaks.every((peak) => peak.rate === rate) ? rate : true }] : []),
  ];
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isMore = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
/** Only the best may be without a cost: nothing else is picked then. */
const isBasis = (basis, position) => isObject(basis) && (basis.variant === null || isText(basis.variant)) && isMore(basis.score)
  && (isMore(basis.cost) || (basis.cost === null && position === 'best')) && (basis.vendor === null || isText(basis.vendor));
const isOrder = (order) => Array.isArray(order) && order.length === POSITIONS.length && POSITIONS.every((position) => order.includes(position));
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
    if (scene?.order !== undefined && !isOrder(scene.order)) problems.push(`${at}.order: not each position once`);
    if (!Array.isArray(scene?.models)) { problems.push(`${at}.models: not a list`); continue; }
    const seen = new Set();
    let last = -1;
    for (const [n, row] of scene.models.entries()) {
      const where = `${at}.${isText(row?.id) ? row.id : n}`;
      if (!isText(row?.id)) { problems.push(`${where}: no id`); continue; }
      if (seen.has(row.id)) problems.push(`${where}: given twice`);
      seen.add(row.id);
      const position = POSITIONS.indexOf(row.position);
      if (position < 0) problems.push(`${where}.position: not known`);
      else if (position <= last) problems.push(`${where}.position: given twice, or out of order`);
      last = Math.max(last, position);
      if (row.facts !== undefined && !(Array.isArray(row.facts) && row.facts.every((fact) => FACTS.includes(fact)))) problems.push(`${where}.facts: not known`);
      if (!isBasis(row.basis, row.position)) problems.push(`${where}.basis: missing or incomplete`);
      else if (scene.id === 'chat' && !isMore(row.basis.latencyMs)) problems.push(`${where}.basis.latencyMs: no valid time`);
      else if (scene.id === 'chat' && row.basis.latencyMs > PROMPT_MS) problems.push(`${where}.basis.latencyMs: over ${PROMPT_MS / 1000} seconds`);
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
 * Why a model of the list may not be shown in a scene now, or undefined when it
 * may: `unusable` (not this key's), `hidden`, `unlisted` (not in the public
 * catalog), `unpriced`, `currency` (cannot be compared), `dearer`, or the need
 * it does not meet. The script and the plugin both decide here.
 */
export function refusal({ list, id, needs = [], model, served, table }) {
  if (!model || !served.includes(id)) return 'unusable';
  if (table.hidden?.includes(id)) return 'hidden';
  if (!Object.hasOwn(table.fresh, id)) return 'unlisted';
  const price = Object.hasOwn(table.prices ?? {}, id) ? table.prices[id] : undefined;
  if (!price) return 'unpriced';
  if ((price.currency ?? 'USD') !== list.currency) return 'currency';
  if (roseTooMuch(price, list.prices[id])) return 'dearer';
  return needs.find((need) => !NEEDS[need]({ model, price }));
}

/**
 * A short mark of everything {@link recommend} reads from a model list: which
 * models, what they take, their context and whether this key is served them. The
 * page shows scenes only beside the very list they were worked out from.
 */
export function listStamp(models, served) {
  const usable = new Set(served);
  const rows = models.map((model) => [model.id, model.input, model.contextWindow, usable.has(model.id)]);
  return createHash('sha256').update(JSON.stringify([served !== undefined, rows])).digest('hex').slice(0, 16);
}

/** What a card says of a model, and of the best of its scene to compare it with. */
const figuresOf = ({ score, cost }, top) => ({ score, ...(cost ? { cost } : {}), ...(top ? { topScore: top.score, ...(top.cost ? { topCost: top.cost } : {}) } : {}) });

/**
 * The scenes to show now, each with the models that still pass; a scene with none is left out.
 * @param options.list - the list ({@link loadRecommendations}).
 * @param options.models - the chat models offered here, as the plugin resolved them (`id`, `input`, `contextWindow`).
 * @param options.served - the ids the gateway listed for this key; undefined when it could not be read.
 * @param options.table - the price table (lib/pricing.js): `fresh` every publicly listed model, `hidden`, `prices`.
 * @returns `{ checked, scenes: [{ id, models: [{ id, position, figures, facts }] }] }`, or undefined when there is
 *   nothing to show. `figures` are `{ score, cost, topScore, topCost }` as checked, the last two of the scene's best
 *   even when that one is not shown; a cost that is not known is left out.
 */
export function recommend({ list, models, served, table, now }) {
  if (!list || !served || !table?.fresh || !(ageInDays(list, now) <= MAX_AGE_DAYS)) return undefined;
  const byId = new Map(models.map((model) => [model.id, model]));
  const scenes = list.scenes
    .map((scene) => ({ scene, top: scene.models.find((row) => row.position === 'best')?.basis }))
    .map(({ scene, top }) => ({
      id: scene.id,
      models: scene.models
        .filter(({ id }) => refusal({ list, id, needs: scene.needs, model: byId.get(id), served, table }) === undefined)
        .sort((a, b) => (scene.order ?? POSITIONS).indexOf(a.position) - (scene.order ?? POSITIONS).indexOf(b.position))
        .map(({ id, position, basis, facts }) => ({ id, position, figures: figuresOf(basis, top), facts: factsOf({ model: byId.get(id), price: table.prices[id], facts }) })),
    }))
    .filter((scene) => scene.models.length);
  return scenes.length ? { checked: list.checked, scenes } : undefined;
}
