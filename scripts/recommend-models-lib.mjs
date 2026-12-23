/**
 * The figures behind scripts/recommend-models.mjs: candidates for each use on
 * the Models tab, and what is out of date in data/recommendations.json.
 */
import { isChatModel } from '../lib/catalog.js';
import { parseCatalog, parsePrice } from '../lib/pricing.js';
import { NEEDS, POSITIONS, REFRESH_DAYS, ageInDays, recommendationProblems, refusal } from '../lib/recommend.js';

/** Balanced: at least this share of the top score, for at most this share of the top model's cost. */
export const NEAR_TOP = 0.8;
export const CHEAPER = 2 / 3;
/** On a budget: at least this share of the top score. */
export const GOOD_ENOUGH = 0.7;
/** Low cost: a blended price of at most this, in USD per million tokens. */
export const LOW_PRICE = 0.5;
/** Everyday questions: only answers finished within this, as the ranking timed them. */
export const PROMPT_MS = 30_000;
/** Never recommended, whatever a later catalog or ranking says of them. */
export const NEVER = Object.freeze(['deepseek-v4.1-flash', 'deepseek-v4-flash', 'gemini-helium']);
/** A description that speaks of what the model makes of a picture, not only that it takes one. */
const SEES = /截图|屏幕内容|视觉(?:方面|理解)|图像(?:和视频)?理解|多模态任务|\bvision\b|\bscreenshots|\bmultimodal tasks|\bimage understanding/i;
/** Text models in the catalog that are not for conversations. */
const NOT_CHAT = /^jev-/;
const RETIRING = /下线|停止服务|\bretir(?:e|es|ed|ing)\b|\bdeprecat|\bdiscontinu|\bsunset/i;
/** The billed price, read as the plugin reads it; undefined when it has none to go by. */
const priceOf = (item) => parsePrice(item).price;
/** An estimate's mix: three parts input to one part output. */
export const blended = (item) => { const { input, output } = priceOf(item); return (input * 3 + output) / 4; };
/** A catalog item as the plugin would resolve it, taking the gateway to publish what the catalog says. */
const modelOf = (item) => ({ id: item.model_id, input: item.input_modalities ?? ['text'], contextWindow: item.context_length });

export const isRetiring = (item) => RETIRING.test(`${item.description ?? ''} ${item.description_en ?? ''}`);
/** What the plugin would offer for a conversation; an item that does not say what it puts out is left out, not guessed at. */
const isChat = (item) => item.output_modalities?.length > 0 && isChatModel({ id: item.model_id, output: item.output_modalities, protocols: item.protocols });
/** Public conversation models billed per token with a price, not announced to retire. */
export const chatModels = (items) => items.filter((item) => isChat(item) && priceOf(item)?.input > 0 && !NOT_CHAT.test(item.model_id) && !NEVER.includes(item.model_id) && !isRetiring(item));

const meets = (item, needs = []) => needs.every((need) => NEEDS[need]({ model: modelOf(item), price: priceOf(item) }));

/**
 * What each use goes by. `ranking`: whose scores; `cost`: what a task cost in the
 * ranking, or the blended price where questions are short or price is the point;
 * `rows` and `items`: which of them count. The site ranks neither long documents
 * nor images, so those two go by the chat ranking among models that fit the use.
 */
export const USES = Object.freeze({
  code: { ranking: 'code', cost: 'task', items: (item) => item.coding_tools?.length > 0 },
  chat: { ranking: 'chat', cost: 'price', rows: (row) => row.end_to_end_latency_ms > 0 && row.end_to_end_latency_ms <= PROMPT_MS },
  long: { ranking: 'chat', cost: 'task', items: (item) => meets(item, ['context_1m', 'flat_context']) },
  bulk: { ranking: 'chat', cost: 'price', items: (item) => blended(item) <= LOW_PRICE },
  vision: { ranking: 'chat', cost: 'task', items: (item) => meets(item, ['image']) && SEES.test(`${item.description ?? ''} ${item.description_en ?? ''}`) },
});

/** Models with their best row of a ranking (one per reasoning level; the cheaper of two equal ones), best score first. */
export function scored(items, rows, { cost = 'task', rows: counts = () => true } = {}) {
  const best = new Map();
  for (const row of rows) {
    if (!row?.modelgo_id || !Number.isFinite(row.primary_score) || !counts(row)) continue;
    const kept = best.get(row.modelgo_id);
    if (!kept || row.primary_score > kept.primary_score || (row.primary_score === kept.primary_score && (row.cost_value ?? Infinity) < (kept.cost_value ?? Infinity))) best.set(row.modelgo_id, row);
  }
  return items.filter((item) => best.has(item.model_id)).map((item) => {
    const row = best.get(item.model_id);
    return { id: item.model_id, vendor: item.vendor, score: row.primary_score, cost: cost === 'price' ? blended(item) : row.cost_value ?? Infinity, variant: row.model_variant || undefined };
  }).sort((a, b) => b.score - a.score || a.cost - b.cost || a.id.localeCompare(b.id));
}

/**
 * One model per position ({@link POSITIONS}), from {@link scored} models:
 *   best      the top score, whatever it costs;
 *   budget    of those at 70% of it or more, the most points per dollar;
 *   balanced  of those at 80% of it or more, the top score.
 * The last two cost at least a third less than the best; the balanced one also
 * scores above the budget one. Each comes from a vendor not taken yet, unless no
 * other qualifies. A position nothing qualifies for stays empty.
 */
export function pickPositions(models) {
  const [best] = models;
  if (!best) return {};
  const taken = [best];
  const from = (list) => {
    const free = list.filter((m) => !taken.some((o) => o.id === m.id));
    const pick = free.find((m) => !taken.some((o) => o.vendor === m.vendor)) ?? free[0];
    if (pick) taken.push(pick);
    return pick;
  };
  const cheaper = models.filter((m) => Number.isFinite(m.cost) && m.cost <= best.cost * CHEAPER);
  const budget = from(cheaper.filter((m) => m.score >= best.score * GOOD_ENOUGH).sort((a, b) => b.score / b.cost - a.score / a.cost));
  const balanced = from(cheaper.filter((m) => m.score >= best.score * NEAR_TOP && !(m.score <= budget?.score)));
  return { best, ...(balanced ? { balanced } : {}), ...(budget ? { budget } : {}) };
}

/** For each use, its models by score and the one for each position. `rankings`: the rows of `code` and `chat`. */
export function candidates(items, rankings) {
  const usable = chatModels(items);
  return Object.fromEntries(Object.entries(USES).map(([id, use]) => {
    const models = scored(use.items ? usable.filter(use.items) : usable, rankings[use.ranking], use);
    return [id, { cost: use.cost, picks: pickPositions(models), models }];
  }));
}

const WHY = {
  hidden: 'hidden in the catalog', unlisted: 'not in the public catalog', unusable: 'not in the public catalog', unpriced: 'has no price', currency: 'priced in another currency',
  image: 'takes no images', context_1m: 'its context is under 1,000,000', flat_context: 'a longer context costs more now',
};

/**
 * What a person has to look at in the shipped list, as `<where>: <why>`.
 * `problems` are what the plugin already leaves out, or a claim that no longer
 * holds; `notices` are worth knowing and change nothing yet. With `rankings`
 * (as {@link candidates}) every position is worked out again by the same rules.
 */
export function staleness(list, items, now, rankings) {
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
    if (NEVER.includes(id)) problems.push(`${id}: never to be recommended`);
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
  // The reasons state these ranks, which any other model, score or price can change.
  if (rankings) {
    const found = candidates(items, rankings);
    for (const scene of list.scenes) {
      if (!found[scene.id]) { problems.push(`${scene.id}: no rule for this use`); continue; }
      for (const position of POSITIONS) {
        const [then, pick] = [scene.models.find((row) => row.position === position)?.id, found[scene.id].picks[position]?.id];
        if (then !== pick) problems.push(`${scene.id}.${position}: the rules now pick ${pick ?? 'none'}, not ${then ?? 'none'}`);
      }
    }
  }
  return { problems, notices };
}
