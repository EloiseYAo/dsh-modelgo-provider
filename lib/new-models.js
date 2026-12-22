/**
 * Which models are new to this user: the notice at the top of the plugin page,
 * the "New" tag on the Models and Images tabs, and the mark beside the sidebar entry.
 *
 * The plugin keeps the models it has already told the user about ("seen") in
 * its own data folder. A model is new when the key can use it, the site's
 * public catalog lists it, and it is not in that list. Closing the notice adds
 * its models to the list.
 *
 * The first time (a fresh install, or the first start after upgrading to a
 * version with the notice) there is no list yet, and every model would count.
 * Instead the catalog decides: a model is new when its `is_new` flag says so;
 * a model the catalog gives no flag is new when its `released_at` lies within
 * the last {@link FRESH_DAYS} days. On 2026-12-22 the two agreed: the 13 models
 * flagged were exactly those released in the last 30 days. Every other usable
 * model is written to the list straight away, so a model launched later is
 * recognised by the list alone.
 *
 * Nothing is written while the model list, the image models or the catalog
 * cannot be read, nor when the catalog lists none of the usable models (an
 * empty answer is not a reading): a failed read never shrinks or replaces the
 * list, and a list file this version cannot read is left as it is. The list
 * only grows.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

/** How recent `released_at` must be for a model without an `is_new` flag to count as new. */
export const FRESH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const FORMAT = 1;

/**
 * Whether the catalog calls a model new at `now`.
 * @param launch - from lib/pricing.js launchOf(): `{ isNew?, releasedAt? }`.
 * @param now - epoch ms.
 */
export function launchedRecently(launch, now) {
  if (typeof launch?.isNew === 'boolean') return launch.isNew;
  if (!launch?.releasedAt) return false;
  const at = Date.parse(`${launch.releasedAt}T00:00:00Z`);
  // A day in the future is a scheduled launch, not a launch.
  return Number.isFinite(at) && at <= now && now - at < FRESH_DAYS * DAY_MS;
}

/** Newest release first; a model without a date after those with one; then by id. */
const byRelease = (fresh) => (a, b) => (fresh[b]?.releasedAt ?? '').localeCompare(fresh[a]?.releasedAt ?? '') || a.localeCompare(b);

/**
 * The models to announce now.
 * @param options.seen - the stored list (a Set of ids), or undefined when there is none yet.
 * @param options.usable - ids this key can use (chat models and image models).
 * @param options.fresh - launch facts by id for every model the catalog lists.
 * @param options.now - epoch ms.
 * @returns `{ ids, recent, firstRun, baseline? }`: `ids` the models to announce,
 *   newest first; `recent` every usable model to tag as new (those announced,
 *   and those the catalog calls new); with `firstRun`, `baseline` is the list to store.
 */
export function newModels({ seen, usable, fresh, now }) {
  const listed = [...new Set(usable)].filter((id) => Object.hasOwn(fresh, id));
  const recentByCatalog = listed.filter((id) => launchedRecently(fresh[id], now));
  const ids = seen ? listed.filter((id) => !seen.has(id)) : recentByCatalog;
  const order = byRelease(fresh);
  const recent = [...new Set([...ids, ...recentByCatalog])].sort(order);
  if (seen) return { ids: ids.sort(order), recent, firstRun: false };
  const announced = new Set(ids);
  return { ids: ids.sort(order), recent, firstRun: true, baseline: listed.filter((id) => !announced.has(id)) };
}

/**
 * The stored list, one file per site in the plugin's data folder. Writes go
 * one at a time, through a temporary file, so a crash never leaves half a list.
 */
export class SeenModels {
  constructor(file) {
    this.file = file;
    this.queue = Promise.resolve();
  }

  /**
   * @returns a Set of ids, or undefined when there is no file (ENOENT) only.
   *   A file that cannot be opened, or holds something this version cannot
   *   read (broken JSON, another format), throws: it is kept as it is, and
   *   nothing is announced or written over it.
   */
  async read() {
    let text;
    try { text = await fs.readFile(this.file, 'utf8'); } catch (error) {
      if (error?.code === 'ENOENT') return undefined;
      throw error;
    }
    let saved;
    try { saved = JSON.parse(text); } catch { saved = undefined; }
    if (saved?.format !== FORMAT || !Array.isArray(saved.ids)) {
      throw Object.assign(new Error(`${this.file} is not a list of seen models this version can read`), { code: 'BAD_LIST' });
    }
    return new Set(saved.ids.filter((id) => typeof id === 'string' && id));
  }

  /**
   * Adds `ids` to the list (creating it when there is none). Resolves to the list as stored.
   * @param options.create - store a list even with nothing in it: a first reading of a real
   *   catalog whose usable models are all new, so the next start is not a first run again.
   */
  add(ids, { create = false } = {}) {
    const run = this.queue.then(async () => {
      const before = await this.read();
      const next = new Set([...(before ?? []), ...ids.filter((id) => typeof id === 'string' && id)]);
      // Nothing to add: an existing list stays as it is, and no list is not made an empty one.
      if (before ? next.size === before.size : next.size === 0 && !create) return before;
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ format: FORMAT, ids: [...next].sort() }), { mode: 0o600 });
      await fs.rename(tmp, this.file);
      return next;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
