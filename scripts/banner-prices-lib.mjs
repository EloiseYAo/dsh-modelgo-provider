/**
 * The three price examples on the README banner: which models, and their
 * figures from ModelGo's public price catalog (the one lib/pricing.js reads; no
 * key, GET only). Nothing here is typed in by hand but the model ids.
 *
 * A figure is only used when the plugin itself would call the vendor's price
 * "official": the model is in `catalog_verified` of data/official-prices.json and
 * the catalog still agrees with it (lib/official.js officialFor). Prices are the
 * catalog's base output prices per million tokens: a model priced by context
 * length is shown at its base band. Peak-hour rules are left out, and so is any model with peak hours or more than one service tier, whose price
 * is not one figure.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadOfficial, officialFor } from '../lib/official.js';
import { parseCatalog } from '../lib/pricing.js';

export const CATALOG = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
/** The text model with the deepest discount, then two widely known ones. */
export const PICKS = Object.freeze(['kimi-k3.1-pro', 'gpt-5.5', 'claude-sonnet-5']);
/** What the images show, with a digest of each image: written by render-banner.mjs together with them. */
export const RECORD = fileURLToPath(new URL('../docs/images/banner-src/prices.json', import.meta.url));
export const IMAGES = Object.freeze(['modelgo-zh.webp', 'modelgo-zh-motion.webp', 'modelgo-en.webp', 'modelgo-en-motion.webp']);
export const imageFile = (name) => fileURLToPath(new URL(`../docs/images/banner/${name}`, import.meta.url));
export const officialList = () => loadOfficial(fileURLToPath(new URL('../data/official-prices.json', import.meta.url)));

export async function readCatalog(where = CATALOG) {
  const items = [];
  let cursor;
  for (let page = 1; page <= 20; page += 1) {
    const url = new URL(where);
    url.searchParams.set('page_size', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'dsh-modelgo-provider banner check' }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    const { data } = await res.json();
    if (!Array.isArray(data?.items)) throw new Error(`no items from ${url}`);
    items.push(...data.items);
    if (!data.has_more) {
      if (!items.length) throw new Error('the catalog is empty');
      return items;
    }
    if (!data.next_cursor) throw new Error(`no next page given by ${url}`);
    cursor = String(data.next_cursor);
  }
  throw new Error(`more pages than expected from ${where}`);
}

/** One image's digest, over the figures drawn on it and its bytes: changing either without the other shows. */
export const digestOf = (record, bytes) => {
  const { images, ...figures } = record;
  return createHash('sha256').update(JSON.stringify(figures)).update('\0').update(bytes).digest('hex');
};

/** The images that are not the ones drawn with the record's figures ([] when all are). */
export function staleImages(record, read = (name) => readFileSync(imageFile(name))) {
  return IMAGES.filter((name) => {
    try { return record.images?.[name] !== digestOf(record, read(name)); } catch { return true; }
  });
}

export const cents = (value) => Math.round(value * 100) / 100;

/** One model as the banner shows it, `{ id, official, modelgo, off }`, or `{ id, why }` when it may not be shown. */
export function exampleOf(id, prices, list) {
  const price = prices[id];
  if (!price) return { id, why: 'no token price in the catalog' };
  if (price.currency !== 'USD') return { id, why: `priced in ${price.currency}, not USD` };
  if (price.peaks) return { id, why: 'has peak hours' };
  if (price.serviceTiers || price.lowestTier) return { id, why: 'has several service tiers' };
  const official = officialFor(id, price, list);
  if (!official?.official) return { id, why: 'no checked official price that the catalog still agrees with' };
  // Rounded down, never up: 62.07 is 62 and 62.9 is 62. The epsilon is for 1 - 0.79 = 0.20999….
  // Never above what the two prices as shown, rounded to cents, work out to either.
  const saving = (modelgo, vendor) => Math.floor((1 - modelgo / vendor) * 100 + 1e-6);
  const off = Math.min(saving(price.output, official.output), saving(cents(price.output), cents(official.output)));
  if (off < 1) return { id, why: 'not cheaper than the official price' };
  return { id, official: cents(official.output), modelgo: cents(price.output), off };
}

/** Every model that may be shown, deepest discount first. */
export function eligible(items, list) {
  const { prices } = parseCatalog(items);
  return [...list.verified.keys()].map((id) => exampleOf(id, prices, list)).filter((one) => !one.why).sort((a, b) => b.off - a.off || a.id.localeCompare(b.id));
}

/** The picks with today's figures; throws when one may not be shown. */
export function bannerPrices(items, list, now = new Date()) {
  const { prices } = parseCatalog(items);
  const rows = PICKS.map((id) => exampleOf(id, prices, list));
  const bad = rows.filter((row) => row.why);
  if (bad.length) throw new Error(`cannot be shown on the banner: ${bad.map((row) => `${row.id} (${row.why})`).join(', ')}`);
  return { checked: now.toISOString().slice(0, 10), basis: 'output', per: 1_000_000, currency: 'USD', rows };
}

/** What the images say that the catalog no longer does (`problems`), and what is worth knowing (`notices`). */
export function compareRecord(record, items, list) {
  const { prices } = parseCatalog(items);
  const problems = [];
  if (JSON.stringify(record.rows.map((row) => row.id)) !== JSON.stringify(PICKS)) problems.push(`the images show ${record.rows.map((row) => row.id).join(', ')}, the picks are ${PICKS.join(', ')}`);
  for (const row of record.rows) {
    const today = exampleOf(row.id, prices, list);
    if (today.why) { problems.push(`${row.id}: ${today.why}`); continue; }
    for (const field of ['official', 'modelgo', 'off']) if (today[field] !== row[field]) problems.push(`${row.id}: ${field} is ${row[field]} on the banner, ${today[field]} today`);
  }
  const [deepest] = eligible(items, list);
  const first = record.rows[0];
  const notices = deepest && deepest.id !== first?.id && deepest.off > (first?.off ?? 0) ? [`${deepest.id} now has a deeper discount (${deepest.off}%) than ${first?.id} (${first?.off}%)`] : [];
  return { problems, notices };
}
