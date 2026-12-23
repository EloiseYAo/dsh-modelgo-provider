/**
 * The figures behind scripts/recommend-models.mjs: candidates for each use on
 * the Models tab, and what is out of date in data/recommendations.json.
 */
import { PRICE_RISE, REFRESH_DAYS, ageInDays, recommendationProblems } from '../lib/recommend.js';

/** A score this far below the best is still good enough to be picked for its cost. */
export const SCORE_SHARE = 0.75;
/** Text models in the catalog that are not for conversations. */
const NOT_CHAT = /^jev-/;
const RETIRING = /下线|停止服务|\bretir(?:e|es|ed|ing)\b|\bdeprecat|\bdiscontinu|\bsunset/i;
/** An estimate's mix: three parts input to one part output. */
export const blended = (item) => (Number(item.input_price) * 3 + Number(item.output_price)) / 4;

const has = (list, value) => Array.isArray(list) && list.includes(value);
export const isRetiring = (item) => RETIRING.test(`${item.description ?? ''} ${item.description_en ?? ''}`);
/** Whether a longer context costs more. */
export const hasSurcharge = (item) => (item.pricing_rules ?? []).some((rule) => rule?.dimension === 'context_length' && Number(rule.min) > 0);
/** Public conversation models billed per token with a price, not announced to retire. */
export const chatModels = (items) => items.filter((item) => item.pricing?.mode === 'token' && item.output_modalities?.length && item.output_modalities.every((m) => m === 'text')
  && Number(item.input_price) > 0 && Number(item.output_price) > 0 && !NOT_CHAT.test(item.model_id) && !isRetiring(item));

/** The best row of each model in a ranking: a model is ranked once per reasoning level. */
function bestRows(rows) {
  const best = new Map();
  for (const row of rows) {
    if (!row?.modelgo_id || !Number.isFinite(row.primary_score)) continue;
    const kept = best.get(row.modelgo_id);
    if (!kept || row.primary_score > kept.primary_score) best.set(row.modelgo_id, row);
  }
  return best;
}

/** Good enough, then cheapest per task; a model its own vendor beats on both is dropped. */
export function pickByCost(items, rows, { share = SCORE_SHARE } = {}) {
  const best = bestRows(rows);
  const top = Math.max(...[...best.values()].map((row) => row.primary_score));
  const scored = items.filter((item) => best.has(item.model_id)).map((item) => {
    const row = best.get(item.model_id);
    return { id: item.model_id, vendor: item.vendor, score: row.primary_score, cost: row.cost_value, variant: row.model_variant };
  }).filter((m) => m.score >= top * share && Number.isFinite(m.cost));
  return scored.filter((m) => !scored.some((o) => o !== m && o.vendor === m.vendor && o.score > m.score && o.cost < m.cost)).sort((a, b) => a.cost - b.cost);
}

/** Candidates for each use, first ones first. Everyday questions have no figure to go by: a person picks. */
export function candidates(items, { code, chat }) {
  const usable = chatModels(items);
  const byPrice = [...usable].sort((a, b) => blended(a) - blended(b)).map((item) => ({ id: item.model_id, blended: +blended(item).toFixed(4), context: item.context_length }));
  const flatLong = new Set(usable.filter((item) => item.context_length >= 1_000_000 && !hasSurcharge(item)).map((item) => item.model_id));
  return {
    code: pickByCost(usable.filter((item) => item.coding_tools?.length), code),
    chat: pickByCost(usable, chat),
    long: byPrice.filter((m) => flatLong.has(m.id)),
    bulk: byPrice,
    vision: pickByCost(usable.filter((item) => has(item.input_modalities, 'image')), chat),
  };
}

/** What a person has to look at in the shipped list, as `<where>: <why>`. */
export function staleness(list, items, now) {
  const problems = recommendationProblems(list);
  if (problems.length) return problems;
  const out = [];
  const age = ageInDays(list, now);
  if (age > REFRESH_DAYS) out.push(`checked: ${age} days ago`);
  const byId = new Map(items.map((item) => [item.model_id, item]));
  for (const [id, then] of Object.entries(list.prices)) {
    const item = byId.get(id);
    if (!item) { out.push(`${id}: not in the public catalog`); continue; }
    if (isRetiring(item)) out.push(`${id}: its description says it retires`);
    if ((item.pricing?.currency ?? 'USD') !== list.currency) out.push(`${id}: priced in another currency`);
    for (const side of ['input', 'output']) {
      const price = Number(item[`${side}_price`]);
      if (!(price > 0)) out.push(`${id}: no ${side} price`);
      else if (price > then[side] * (1 + PRICE_RISE)) out.push(`${id}: ${side} price rose from ${then[side]} to ${price}; hidden in the plugin`);
      else if (price !== then[side]) out.push(`${id}: ${side} price is ${price}, was ${then[side]}`);
    }
  }
  for (const scene of list.scenes) {
    for (const row of scene.models) {
      const item = byId.get(row.id);
      if (!item) continue;
      const at = `${scene.id}.${row.id}`;
      if (row.source.quote && !item.description?.includes(row.source.quote)) out.push(`${at}: the description no longer says “${row.source.quote}”`);
      if (scene.needs?.includes('image') && !has(item.input_modalities, 'image')) out.push(`${at}: takes no images`);
      if (scene.needs?.includes('flat_context') && hasSurcharge(item)) out.push(`${at}: a longer context costs more now`);
    }
  }
  // These reasons state a rank by price, which any other model can change.
  const cheapest = [...chatModels(items)].sort((a, b) => blended(a) - blended(b)).slice(0, 3).map((item) => item.model_id);
  const bulk = list.scenes.find((scene) => scene.id === 'bulk')?.models.map((row) => row.id) ?? [];
  if (bulk.length && bulk.join() !== cheapest.slice(0, bulk.length).join()) out.push(`bulk: the lowest blended prices are now ${cheapest.join(', ')}`);
  return out;
}
