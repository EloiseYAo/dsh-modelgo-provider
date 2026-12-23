/**
 * The labels the model picker shows beside a ModelGo model: "New", and the
 * discount against its struck-out price (the official price, or the catalog's list price).
 *
 * DSH 0.2.2 added `badge` to the models an adapter lists (`LlmModelBadge`: a
 * text, one literal or translations with an English entry, and a tone);
 * DSH 0.2.1 has no such field, so none is sent there.
 *
 * Both follow the Models tab: "New" is lib/new-models.js's rule (not yet seen
 * on the Models tab, or called new by the public catalog), so a model the
 * catalog does not list (a hidden one) is never new; the discount is
 * lib/official.js's, at the usual price, against the same struck-out price
 * as the Models tab (none when the list names it as overstated). Nothing is
 * shown that the Models tab would not show.
 */
import { newModels } from './new-models.js';
import { discountFor, officialFor } from './official.js';
import { compare, valid } from './semver.js';

/** Whether the host's picker shows badges: DSH 0.2.2 and later (an unknown version drops the field if it has none). */
export const badgesSupported = (dshVersion) => !valid(dshVersion) || compare(dshVersion, '0.2.2-0') >= 0;

/** One model's badge, or undefined. */
export function modelBadge({ isNew = false, discount } = {}) {
  const off = discount ? { en: `${discount.off}% off`, zh: `${discount.tenths} 折` } : undefined;
  if (isNew) return { text: off ? { en: `New · ${off.en}`, zh: `新 · ${off.zh}` } : { en: 'New', zh: '新' }, tone: 'info' };
  return off ? { text: off, tone: 'success' } : undefined;
}

/**
 * Badges for the models listed now.
 * @param options.ids - the chat model ids served to this key.
 * @param options.table - the price table (lib/pricing.js Pricing), or undefined before it is read.
 * @param options.list - the official prices (lib/official.js parseOfficial).
 * @param options.seen - the models already seen on the Models tab (lib/new-models.js), or undefined on a first run.
 * @param options.announce - false when the seen list cannot be read: no model is called new then.
 * @returns a Map of id → badge, holding only models that have one.
 */
export function badgesFor({ ids, table, list, seen, now, announce = true }) {
  const badges = new Map();
  if (!table) return badges;
  // `announce: false` (the seen list cannot be read): no "New" at all, as on the Models tab.
  const recent = new Set(announce ? newModels({ seen, usable: ids, fresh: table.fresh ?? {}, now }).recent : []);
  for (const id of ids) {
    const price = table.prices?.[id];
    const discount = price ? discountFor(price, officialFor(id, price, list, { hidden: table.hidden }), { currency: price.currency }) : undefined;
    const badge = modelBadge({ isNew: recent.has(id), discount });
    if (badge) badges.set(id, badge);
  }
  return badges;
}
