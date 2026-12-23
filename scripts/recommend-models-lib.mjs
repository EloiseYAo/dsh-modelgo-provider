/**
 * The figures behind scripts/recommend-models.mjs: candidates for each use on
 * the Models tab, and what is out of date in data/recommendations.json.
 */
import { isChatModel } from '../lib/catalog.js';
import { parseCatalog, parsePrice } from '../lib/pricing.js';
import { NEEDS, REFRESH_DAYS, ageInDays, recommendationProblems, refusal } from '../lib/recommend.js';

/** A score this far below the best is still good enough to be picked for its cost. */
export const SCORE_SHARE = 0.75;
/** Text models in the catalog that are not for conversations. */
const NOT_CHAT = /^jev-/;
const RETIRING = /下线|停止服务|\bretir(?:e|es|ed|ing)\b|\bdeprecat|\bdiscontinu|\bsunset/i;
/** The billed price, read as the plugin reads it; undefined when it has none to go by. */
const priceOf = (item) => parsePrice(item).price;
/** An estimate's mix: three parts input to one part output. */
export const blended = (item) => { const { input, output } = priceOf(item); return (input * 3 + output) / 4; };
/** A catalog item as the plugin would resolve it, taking the gateway to publish what the catalog says. */
const modelOf = (item) => ({ id: item.model_id, input: item.input_modalities ?? ['text'], contextWindow: item.context_length });

const has = (list, value) => Array.isArray(list) && list.includes(value);
export const isRetiring = (item) => RETIRING.test(`${item.description ?? ''} ${item.description_en ?? ''}`);
/** What the plugin would offer for a conversation; an item that does not say what it puts out is left out, not guessed at. */
const isChat = (item) => item.output_modalities?.length > 0 && isChatModel({ id: item.model_id, output: item.output_modalities, protocols: item.protocols });
/** Public conversation models billed per token with a price, not announced to retire. */
export const chatModels = (items) => items.filter((item) => isChat(item) && priceOf(item)?.input > 0 && !NOT_CHAT.test(item.model_id) && !isRetiring(item));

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
  const flatLong = new Set(usable.filter((item) => ['context_1m', 'flat_context'].every((need) => NEEDS[need]({ model: modelOf(item), price: priceOf(item) }))).map((item) => item.model_id));
  return {
    code: pickByCost(usable.filter((item) => item.coding_tools?.length), code),
    chat: pickByCost(usable, chat),
    long: byPrice.filter((m) => flatLong.has(m.id)),
    bulk: byPrice,
    vision: pickByCost(usable.filter((item) => has(item.input_modalities, 'image')), chat),
  };
}

const WHY = {
  hidden: 'hidden in the catalog', unlisted: 'not in the public catalog', unusable: 'not in the public catalog', unpriced: 'has no price', currency: 'priced in another currency',
  image: 'takes no images', context_1m: 'its context is under 1,000,000', flat_context: 'a longer context costs more now',
};

/**
 * What a person has to look at in the shipped list, as `<where>: <why>`.
 * `problems` are what the plugin already leaves out, or a claim that no longer
 * holds; `notices` are worth knowing and change nothing yet.
 */
export function staleness(list, items, now) {
  const broken = recommendationProblems(list);
  if (broken.length) return { problems: broken, notices: [] };
  const problems = [];
  const notices = [];
  const age = ageInDays(list, now);
  if (age > REFRESH_DAYS) problems.push(`checked: ${age} days ago`);
  const byId = new Map(items.map((item) => [item.model_id, item]));
  const table = parseCatalog(items);
  const served = [...byId.keys()];
  const refused = (id, needs) => refusal({ list, id, needs, model: byId.has(id) ? modelOf(byId.get(id)) : undefined, served, table });
  for (const [id, then] of Object.entries(list.prices)) {
    const item = byId.get(id);
    const why = refused(id);
    const price = table.prices[id];
    if (why === 'dearer') problems.push(`${id}: the price rose from ${then.input} / ${then.output} to ${price.input} / ${price.output}`);
    else if (why) problems.push(`${id}: ${WHY[why]}`);
    else if (price.input !== then.input || price.output !== then.output) notices.push(`${id}: the price is ${price.input} / ${price.output}, was ${then.input} / ${then.output}`);
    if (!item) continue;
    if (isRetiring(item)) problems.push(`${id}: its description says it retires`);
    // The catalog gives a price twice; the plugin bills by `pricing`.
    for (const side of ['input', 'output']) {
      const [top, billed] = [item[`${side}_price`], item.pricing?.[`${side}_per_1m`]];
      if (top !== undefined && Number(top) !== Number(billed)) notices.push(`${id}: the catalog gives two ${side} prices, ${side}_price ${top} and pricing.${side}_per_1m ${billed}`);
    }
  }
  for (const scene of list.scenes) {
    for (const row of scene.models) {
      if (refused(row.id)) continue;
      const at = `${scene.id}.${row.id}`;
      const why = refused(row.id, scene.needs);
      if (why) problems.push(`${at}: ${WHY[why]}`);
      if (row.source.quote && !byId.get(row.id).description?.includes(row.source.quote)) problems.push(`${at}: the description no longer says “${row.source.quote}”`);
    }
  }
  // These reasons state a rank by price, which any other model can change.
  const bulk = list.scenes.find((scene) => scene.id === 'bulk')?.models.map((row) => row.id) ?? [];
  const cheapest = [...chatModels(items)].sort((a, b) => blended(a) - blended(b)).slice(0, bulk.length).map((item) => item.model_id);
  if (bulk.join() !== cheapest.join()) problems.push(`bulk: the lowest blended prices are now ${cheapest.join(', ')}`);
  return { problems, notices };
}
