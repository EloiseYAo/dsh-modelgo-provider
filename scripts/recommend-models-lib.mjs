/**
 * The figures behind scripts/recommend-models.mjs: candidates for each use on
 * the Models tab, and what is out of date in data/recommendations.json.
 */
import { isChatModel } from '../lib/catalog.js';
import { parseCatalog, parsePrice } from '../lib/pricing.js';
import { NEEDS, POSITIONS, PROMPT_MS, REFRESH_DAYS, ageInDays, recommendationProblems, refusal } from '../lib/recommend.js';

/** Balanced: at least this share of the top score, for at most this share of the top model's cost. */
export const NEAR_TOP = 0.8;
export const CHEAPER = 2 / 3;
/** A bound met exactly counts as met, whatever the last digit of a product says. */
const atLeast = (value, bound) => value >= bound * (1 - 1e-9);
const atMost = (value, bound) => value <= bound * (1 + 1e-9);
/** A cost that can be compared: a missing, zero or negative one cannot. */
const costOf = (value) => (Number.isFinite(value) && value > 0 ? value : undefined);
/** One vendor however it is written; a model without one is on its own. */
const vendorName = (vendor) => (typeof vendor === 'string' && vendor.trim() ? vendor.trim().toLowerCase() : undefined);
const vendorOf = (m) => vendorName(m.vendor) ?? Symbol(m.id);
/** On a budget: at least this share of the top score. */
export const GOOD_ENOUGH = 0.7;
/** Low cost: a blended price of at most this, in USD per million tokens. */
export const LOW_PRICE = 0.5;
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
  bulk: { ranking: 'chat', cost: 'price', items: (item) => atMost(blended(item), LOW_PRICE) },
  vision: { ranking: 'chat', cost: 'task', items: (item) => meets(item, ['image']) && SEES.test(`${item.description ?? ''} ${item.description_en ?? ''}`) },
});

/**
 * Models with their best row of a ranking, best score first. A ranking has a row
 * per reasoning level; each model is compared at its top-scoring one only (the
 * cheaper of two equal ones), since a new chat takes a model and sets no level.
 */
export function scored(items, rows, { cost = 'task', rows: counts = () => true } = {}) {
  const best = new Map();
  for (const row of rows) {
    if (!row?.modelgo_id || !Number.isFinite(row.primary_score) || !counts(row)) continue;
    const kept = best.get(row.modelgo_id);
    if (!kept || row.primary_score > kept.primary_score || (row.primary_score === kept.primary_score && (costOf(row.cost_value) ?? Infinity) < (costOf(kept.cost_value) ?? Infinity))) best.set(row.modelgo_id, row);
  }
  return items.filter((item) => best.has(item.model_id)).map((item) => {
    const row = best.get(item.model_id);
    return { id: item.model_id, vendor: item.vendor, score: row.primary_score, cost: costOf(cost === 'price' ? blended(item) : row.cost_value), variant: row.model_variant || null, latencyMs: row.end_to_end_latency_ms };
  }).sort((a, b) => b.score - a.score || (a.cost ?? Infinity) - (b.cost ?? Infinity) || a.id.localeCompare(b.id));
}

/**
 * One model per position ({@link POSITIONS}), from {@link scored} models:
 *   best      the top score, whatever it costs;
 *   budget    of those at 70% of it or more, the most points per dollar;
 *   balanced  of those at 80% of it or more, the top score, above the budget one's.
 * The last two cost at least a third less than the best, and no other model that
 * qualifies is as good for less or better for as much: so the budget one is never
 * the dearer. Each comes from a vendor not taken yet, unless none of those is left.
 * A position nothing qualifies for stays empty; both do when the best has no cost
 * to compare with.
 */
export function pickPositions(models) {
  const [best] = models;
  if (!best) return {};
  if (costOf(best.cost) === undefined) return { best };
  const qualified = models.filter((m) => costOf(m.cost) !== undefined && atMost(m.cost, best.cost * CHEAPER) && atLeast(m.score, best.score * GOOD_ENOUGH));
  const beats = (a, b) => a.score >= b.score && a.cost <= b.cost && (a.score > b.score || a.cost < b.cost);
  const worthy = qualified.filter((m) => !qualified.some((o) => beats(o, m)));
  const taken = new Set([vendorOf(best)]);
  const isFree = (m) => !taken.has(vendorOf(m));
  // Beaten models are out before any is picked, so one that cannot win changes nothing.
  const byValue = [...worthy].sort((a, b) => b.score / b.cost - a.score / a.cost);
  const budget = byValue.find(isFree) ?? byValue[0];
  if (budget) taken.add(vendorOf(budget));
  const near = worthy.filter((m) => atLeast(m.score, best.score * NEAR_TOP) && m.score > budget.score);
  const balanced = near.find(isFree) ?? near[0];
  return { best, ...(balanced ? { balanced } : {}), ...(budget ? { budget } : {}) };
}

/** Catalog fields no rule and no price is read from; anything else is kept, a field added later too. */
const NOT_READ = new Set(['id', 'name', 'display_name', 'provider', 'modalities', 'max_output_tokens', 'tags', 'providers_count', 'knowledge_cutoff', 'zero_data_retention', 'in_region_routing', 'logo_url', 'experience_disabled', 'supports_web_search', 'compare_enabled', 'slug', 'tagline', 'price_unit', 'price_unit_en']);
const READ = ['modelgo_id', 'model_variant', 'primary_score', 'cost_value', 'end_to_end_latency_ms'];
/** The catalog and the rankings cut down to what the rules read: every item and row, so played back they give the same picks and findings. */
export function snapshotOf(items, { code, chat }) {
  const rows = (list) => list.map((row) => Object.fromEntries(READ.filter((key) => row[key] !== undefined).map((key) => [key, row[key]])));
  return { catalog: items.map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => !NOT_READ.has(key)))), code: rows(code), chat: rows(chat) };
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
  // The cards state these ranks and figures, which any other model, score, cost or time can change.
  if (rankings) {
    const found = candidates(items, rankings);
    for (const scene of list.scenes) {
      const use = USES[scene.id];
      if (!use) { problems.push(`${scene.id}: no rule for this use`); continue; }
      const { picks } = found[scene.id];
      if (picks.best && picks.best.cost === undefined) problems.push(`${scene.id}.best: ${picks.best.id} has no cost to compare with, so nothing else can be picked`);
      for (const position of POSITIONS) {
        const [then, pick] = [scene.models.find((row) => row.position === position), picks[position]];
        const at = `${scene.id}.${position}`;
        if (then?.id !== pick?.id) problems.push(`${at}: the rules now pick ${pick?.id ?? 'none'}, not ${then?.id ?? 'none'}`);
        if (!then) continue;
        const { variant, score, cost, latencyMs, vendor } = then.basis;
        const name = (level) => level ?? 'no level';
        // What became of the row the list was made from: it explains most of what follows.
        const rows = rankings[use.ranking].filter((row) => row?.modelgo_id === then.id && (row.model_variant || null) === variant);
        const timed = rows[0]?.end_to_end_latency_ms;
        if (!rows.length) problems.push(`${at}: ${then.id} (${name(variant)}) is no longer in the ranking`);
        else if (use.rows && !rows.some(use.rows)) problems.push(`${at}: ${then.id} (${name(variant)}) ${timed > 0 ? `is now timed at ${timed} ms, over ${PROMPT_MS / 1000} seconds` : 'has no valid time now'}`);
        if (byId.has(then.id) && vendorName(byId.get(then.id).vendor) !== vendorName(vendor)) notices.push(`${at}: the vendor of ${then.id} is now ${byId.get(then.id).vendor || 'not given'}, was ${vendor ?? 'not given'}`);
        if (then.id !== pick?.id) continue;
        // The figures of the one row it is picked by now, all from that row.
        if (pick.variant !== variant) problems.push(`${at}: ${then.id} is now compared at ${name(pick.variant)}, was ${name(variant)}`);
        if (pick.score !== score) problems.push(`${at}: ${then.id} now scores ${pick.score}, was ${score}`);
        if (!(Math.abs((pick.cost ?? 0) - (cost ?? 0)) <= 1e-9)) problems.push(`${at}: ${then.id} now costs ${pick.cost ?? 'nothing known'}, was ${cost ?? 'nothing known'}`);
        if (use.rows && pick.latencyMs !== latencyMs) notices.push(`${at}: ${then.id} is now timed at ${pick.latencyMs} ms, was ${latencyMs}`);
        if (position !== 'best' && vendorOf(pick) === vendorOf(picks.best)) notices.push(`${at}: ${then.id} is of the same vendor as ${picks.best.id}, the top score: no other vendor's qualifies`);
      }
    }
  }
  return { problems, notices };
}
