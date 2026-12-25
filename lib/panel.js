/**
 * The calls behind the plugin's settings page, and the route that shows saved
 * images. They are mounted on DSH's own `/api` channel, which admits only the
 * signed-in owner of this DSH; nothing here listens by itself. A key value is
 * never part of an answer.
 */
import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { diagnose } from './diagnose.js';
import { GEMINI_IMAGE, IMAGE_FILE, mediaTypeOf } from './images.js';
import { editPicker, heldBack, isDefaultPicker, isShown, normalizePicker, shownByDefault, standingStamp } from './picker.js';
import { newModels } from './new-models.js';
import { peakHint, peakNow as peakWindow } from './peak.js';
import { withUtm } from './announcements.js';
import { discountFor, officialFor } from './official.js';
import { HIDDEN_MAX_AGE_MS, catalogSource, ratesFor } from './pricing.js';
import { listStamp, recommend } from './recommend.js';
import { consoleLinks } from './sites.js';
import { compare, valid } from './semver.js';
import { maskKey, redact } from './util.js';

export const PREFIX = 'modelgo.';
/** How many of the website's offers the banner turns through. */
export const MAX_SHOWN = 5;

/** The currency most of a table's prices are in; a site prices in one. */
const currencyOf = (table) => {
  const counts = new Map();
  for (const price of Object.values(table.prices)) counts.set(price.currency, (counts.get(price.currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
};

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const UPDATE_ID = /^[a-f0-9]{16}$/;

/**
 * DSH looks for a request it already has again right before queueing it since 0.2.2-rc.2. Before that it looks once,
 * then waits: two windows at the same moment could queue two messages (dsh-api-session-controller `prompt`).
 */
export const promptsOnce = (dsh) => valid(dsh) && compare(dsh, '0.2.2-rc.2') >= 0;

const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param host - what index.js supplies: `site()`, `picker()`, `standing(site)` (which models are off by default, lib/picker.js; optional), `imageTool()`, `toolsAvailable()`,
 *   `findKey(site)`, `requireKey(site)`, `catalog`, `modelsFor(site, key)`, `settings()`,
 *   `settingsNs`, `versions()`, `range`, `imagesDir`, `pricing(site, options)`,
 *   `usage` ({ enabled(), summary(options; `sessionId` keeps one session's rows), clear(), file }), `peakHint` ({ enabled(), now() }),
 *   `official()` (vendors' own prices, lib/official.js; optional),
 *   `newModels` ({ enabled(), seen (lib/new-models.js SeenModels), now() }; optional),
 *   `recommendations()` (the models-by-use list, lib/recommend.js; optional),
 *   `keyInfo(site, key, { signal })` (what the key may still spend, lib/key-info.js; optional),
 *   `keyRev(site, key)` (which credential that is, saying nothing about it; optional, with `keyInfo`),
 *   `refusalOf(where, text)` (why ModelGo refused one of this plugin's calls, lib/refusal.js; optional),
 *   `usableCount(site, key, { signal })` (chat models the key may use, shown or not; optional),
 *   `catalogReading(site)` and `catalogRest(site, signal)` (whether the catalog is being read, and the end of that; optional),
 *   `updater` (lib/updates.js Updater; optional),
 *   `insight` ({ enabled(), summary(options), session(id, { signal }), texts(id, want, { signal }), lastSaid(ids, { signal }), team(id, { signal }), clear(), off(), obey() }, lib/insight-store.js; optional),
 *   `announcements(site)` (the website's offers in force now, lib/announcements.js; optional).
 */
export function createPanel(host) {
  /** Words from the logs. Insight cleared or turned off while they were read (`{ cleared }`): none of them, and which of the two it was. */
  const insightAnswer = (read) => (!host.insight.enabled() ? { found: false, enabled: false } : read && !read.cleared && !read.unopened ? { found: true, ...read } : { found: false, ...read });
  const writable = () => host.settings()?.writable !== false && typeof host.settings()?.mutate === 'function';
  const write = async (ops) => {
    const settings = host.settings();
    if (typeof settings?.mutate !== 'function') throw refuse('READ_ONLY', 'this DSH has no settings service');
    await settings.mutate(host.settingsNs, ops);
  };

  // Saves go one at a time: each is worked out from what the one before stored.
  let saving = Promise.resolve();
  const inTurn = (task) => {
    const run = saving.then(task);
    saving = run.catch(() => {});
    return run;
  };

  /** What the page compares to know that the models on screen were listed by an older reading; `pending`, that another is on its way. */
  const marksOf = async (site) => {
    // Asked first: a read that ends in between is then announced once too often, never missed.
    const pending = host.catalogReading?.(site) === true;
    return { version: standingStamp(await host.standing?.(site)), pending };
  };

  const listed = async (signal) => {
    const site = host.site();
    const { items, prices, served } = await host.modelsFor(site, await host.requireKey(site), { signal });
    return { site, items, prices, served };
  };

  /**
   * The new-model reading: what the key can use (chat models, and image models
   * while the host has tools), checked against the catalog and the stored list.
   * Any read that fails ends it with `{ ready: false }`, before anything is written.
   */
  const freshNow = async (signal) => {
    const site = host.site();
    let state;
    try { state = await host.pricing(site, { signal }); } catch { return { ready: false }; }
    if (!state?.enabled || !state.table?.fresh) return { ready: false };
    let chat;
    let images = [];
    try {
      chat = (await listed(signal)).items.map(({ model }) => model.id);
      if (host.toolsAvailable?.()) {
        const read = await host.catalog.imageModels(site, await host.requireKey(site), { signal });
        // An image model whose protocols could not be read is left out of that list: a partial read, so nothing is said or stored.
        if (read.unread) return { ready: false };
        images = read.models.map((m) => m.id);
      }
    } catch { return { ready: false }; }
    const usable = [...chat, ...images];
    // A catalog that lists none of these models is not a reading (an empty answer, another site's catalog):
    // stored as a first run it would make every model new once the catalog is back.
    if (!usable.some((id) => Object.hasOwn(state.table.fresh, id))) return { ready: false };
    let seen;
    try { seen = await host.newModels.seen.read(); } catch { return { ready: false }; }
    const found = newModels({ seen, usable, fresh: state.table.fresh, now: host.newModels.now?.() ?? Date.now() });
    // The first reading stores everything not announced, so the next launch is known by the list alone.
    // The catalog lists a usable model (checked above), so this is a real reading: the list is made even when the baseline is empty.
    if (found.firstRun) { try { await host.newModels.seen.add(found.baseline, { create: true }); } catch { /* tried again next time */ } }
    return { ready: true, ...found, images: new Set(images), fresh: state.table.fresh };
  };

  return {
    /** Everything the model section draws. */
    async models(_payload, signal) {
      const picker = host.picker();
      const { site, items, prices, served } = await listed(signal);
      const standing = await host.standing?.(site);
      return {
        // Which list this is; the price answer names the one its scenes (`byUse`) were worked out from.
        stamp: listStamp(items.map(({ model }) => model), served),
        // Which models are off by default, as this list has them; the price answer says the same of its own moment (`marks`).
        marks: standingStamp(standing),
        currency: prices ? currencyOf(prices) : undefined,
        models: items.map(({ model }) => ({
          id: model.id,
          // What the picker says without a custom name: the config file's name, else the id.
          defaultName: model.name,
          name: picker.names[model.id] ?? '',
          shown: isShown(picker, model.id, standing),
          // Not shown in the model marketplace: `heldBack` while that alone keeps it off, `byDefault` what "Restore defaults" gives.
          ...(standing?.unlisted.has(model.id) ? { unlisted: true, heldBack: heldBack(picker, model.id, standing), byDefault: shownByDefault(model.id, standing) } : {}),
          text: model.input.includes('text'),
          image: model.input.includes('image'),
          contextWindow: model.contextWindow,
          ...(prices?.prices[model.id] ? { price: prices.prices[model.id] } : {}),
        })),
        showNew: picker.showNew,
        untouched: isDefaultPicker(picker) && !standing?.earlier,
        pinned: site.models.length,
        writable: writable(),
        ...(host.peakHint ? { peakHint: host.peakHint.enabled() } : {}),
      };
    },

    /**
     * New models for this key: `models` to count in the sidebar (empty while the
     * switch is off), and `recent`, every usable model to tag as new. Nothing to
     * say while the catalog, the model list or the stored list cannot be read.
     */
    async newModels(_payload, signal) {
      if (!host.newModels) return { available: false };
      const notice = host.newModels.enabled();
      const writable = host.settings()?.writable !== false && typeof host.settings()?.mutate === 'function';
      const found = await freshNow(signal);
      if (!found.ready) return { available: true, notice, writable, models: [], recent: [] };
      const row = (id) => ({ id, image: found.images.has(id), ...(found.fresh[id]?.releasedAt ? { releasedAt: found.fresh[id].releasedAt } : {}) });
      return { available: true, notice, writable, firstRun: found.firstRun, models: notice ? found.ids.map(row) : [], recent: found.recent.map(row) };
    },

    /** The Models tab was opened: the counted models join the stored list and are not counted again. */
    async dismissNew(payload, signal) {
      if (!host.newModels) return {};
      const ids = Array.isArray(payload?.ids) ? payload.ids.filter((id) => typeof id === 'string' && id) : [];
      if (!ids.length) throw refuse('BAD_REQUEST', 'ids must name the models closed');
      // With no list yet, the reading writes it first; else the list would hold these alone and every other model would look new.
      if (!(await host.newModels.seen.read())) {
        const found = await freshNow(signal);
        if (!found.ready) throw refuse('NOT_READY', 'the model list cannot be read right now');
      }
      await host.newModels.seen.add(ids);
      // The picker's "New" labels follow the same list.
      host.newModels.onSeen?.();
      return {};
    },

    /**
     * This plugin's own updates (lib/updates.js): the running version, a newer
     * one when there is, what the host lets the page do about it, and how the
     * last update went. Looks for a new version when the last look is out of date:
     * a day old, or due for a second look within the hour (lib/updates.js `look`).
     */
    async updates() {
      if (!host.updater) return { mode: 'none' };
      await host.updater.check().catch(() => undefined);
      return { ...(await host.updater.view()), writable: writable() };
    },

    /** "Check now": look for a new version whatever the day's check said. */
    async updateCheck() {
      if (!host.updater) return { mode: 'none' };
      await host.updater.check({ force: true });
      return { ...(await host.updater.view()), writable: writable() };
    },

    /**
     * The page is about to hand an update to the host. The host is asked again first, and only the
     * version it offers now may begin (`STALE` otherwise, for a button the page drew earlier); the
     * answer names the version and the registry to hand over. This one answer releases the update: it is
     * written down before it is given, and refused when it cannot be, or when the page has left.
     * The id is the page's own, so that it can take the update back without this answer (`updateCancel`).
     */
    async updateBegin(payload, signal) {
      const to = payload?.to;
      if (!host.updater || typeof to !== 'string' || !VERSION.test(to)) throw refuse('BAD_REQUEST', 'to must name a version');
      if (payload.id !== undefined && (typeof payload.id !== 'string' || !UPDATE_ID.test(payload.id))) throw refuse('BAD_REQUEST', 'id must name an update');
      // Only on a look that worked just now (`UNCHECKED` otherwise): never the offer or registry from before.
      const look = await host.updater.check({ force: true });
      return host.updater.begin(to, { auto: false, look, signal, ...(payload.id !== undefined ? { id: payload.id } : {}) });
    },

    /** The page gave the update up before it called the host: not under way, and not a failure. */
    async updateCancel(payload) {
      if (!host.updater || typeof payload?.id !== 'string' || !UPDATE_ID.test(payload.id)) throw refuse('BAD_REQUEST', 'id must name an update');
      if (!(await host.updater.cancel(payload.id))) throw refuse('UNSAVED', 'the update record could not be written');
      return {};
    },

    /**
     * The host's answer to the page's update: its stage, whether anything changed, and the restore; sent
     * to this copy or, after a live reload, to the next one. `UNSAVED` when it did not reach the disk: the page keeps it.
     */
    async updateFinish(payload) {
      const to = payload?.to;
      if (!host.updater || typeof to !== 'string' || !VERSION.test(to)) throw refuse('BAD_REQUEST', 'to must name a version');
      const word = (value, max = 40) => (typeof value === 'string' && /^[\w.-]+$/.test(value) ? value.slice(0, max) : undefined);
      const application = word(payload?.application) ?? 'failed';
      const code = word(payload?.code, 80);
      const step = word(payload?.step);
      const restore = word(payload?.restore);
      const kind = word(payload?.kind);
      // The update's id from updateBegin: an answer for any other update (a late one included) is dropped.
      const id = typeof payload?.id === 'string' && UPDATE_ID.test(payload.id) ? payload.id : undefined;
      const kept = await host.updater.finish(to, {
        ...(step ? { step } : {}),
        result: { application, ...(typeof payload?.changed === 'boolean' ? { changed: payload.changed } : {}), ...(code ? { error: { code } } : {}), ...(kind ? { packageResult: { kind } } : {}) },
        ...(restore ? { restore: { application: restore } } : payload?.restore !== undefined ? { restore: {} } : {}),
      }, { id });
      if (!kept) throw refuse('UNSAVED', 'the answer could not be written');
      return host.updater.view();
    },

    /** "Updated to vX", or a failure line, was closed. */
    async updateDismiss() {
      if (host.updater) await host.updater.dismissDone();
      return {};
    },

    /** The "Update automatically" switch. */
    async saveAutoUpdate(payload) {
      await write([{ op: 'set', path: ['autoUpdate', 'enabled'], value: payload?.enabled !== false }]);
      return {};
    },

    /** The setting that turns the sidebar count off (and back on). */
    async saveNewNotice(payload) {
      await write([{ op: 'set', path: ['newModelNotice', 'enabled'], value: payload?.enabled !== false }]);
      return {};
    },

    /** Persistent preference. Muting a single peak period stays on the client. */
    async savePeakHint(payload) {
      if (typeof payload?.enabled !== 'boolean') throw refuse('BAD_REQUEST', 'enabled must be a boolean');
      if (!writable()) throw refuse('READ_ONLY', 'peak hints cannot be changed');
      await write([{ op: 'set', path: ['peakHint', 'enabled'], value: payload.enabled }]);
      return {};
    },

    /**
     * Store a change to which models are shown: `changes` (id → on or off), `names` (id → name) and `showNew`, each
     * only when the user changed it. `reset` forgets the stored choice first; alone, altogether. The page never sends
     * its whole list: that may be older than what is stored or in use now, and would change models nobody touched.
     */
    async saveModels(payload, signal) {
      const { changes, names, showNew, reset } = payload ?? {};
      const fields = (value, type) => value === undefined || (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === type));
      if (payload?.shown !== undefined) throw refuse('BAD_REQUEST', 'this page is from an older version of the plugin; reload it');
      if (!fields(changes, 'boolean') || !fields(names, 'string') || (showNew !== undefined && typeof showNew !== 'boolean')) throw refuse('BAD_REQUEST', 'changes, names or showNew is malformed');
      const edited = changes !== undefined || names !== undefined || showNew !== undefined;
      if (!edited && reset !== true) throw refuse('BAD_REQUEST', 'nothing to change');
      return inTurn(async () => {
        const at = ['sites', host.site().id, 'picker'];
        if (!edited) { await write([{ op: 'unset', path: at }]); return {}; }
        const { site, items } = await listed(signal);
        const standing = await host.standing?.(site);
        const [previous, known] = reset === true ? [normalizePicker(), standing && { ...standing, earlier: false }] : [host.picker(), standing];
        await write([{ op: 'set', path: at, value: editPicker(previous, { changes, names, showNew }, items.map(({ model }) => model.id), known) }]);
        return {};
      });
    },

    /** How many chat models the stored key may use, shown or not: only none of them is a matter of the key's permissions. */
    async usable(_payload, signal) {
      const site = host.site();
      return { count: await host.usableCount(site, await host.requireKey(site), { signal }) };
    },

    /** Answers when the catalog reads on their way have ended, for a page whose price answer said `marks.pending`. */
    async catalogRest(_payload, signal) {
      await host.catalogRest?.(host.site(), signal);
      return {};
    },

    /** The image tool's switch and the models it could use. */
    async image(_payload, signal) {
      const { enabled, model } = host.imageTool();
      const base = { available: host.toolsAvailable(), enabled, model: model ?? '', dir: host.imagesDir };
      if (!base.available) return { ...base, models: [] };
      const site = host.site();
      try {
        const { models, unread } = await host.catalog.imageModels(site, await host.requireKey(site), { signal });
        // Who never chose keeps the default from before Gemini was listed: the first model of the other two protocols.
        const first = models.find((m) => m.protocol !== GEMINI_IMAGE) ?? models[0];
        return { ...base, models: models.map((m) => m.id), ...(first ? { defaultModel: first.id } : {}), unread };
      } catch (error) {
        // The switch must stay within reach: a tool that costs money can be turned off without the site.
        return { ...base, models: [], problem: { code: String(error?.code ?? 'FAILED'), message: redact(error?.message ?? error) } };
      }
    },

    // Read history on demand, even offline. Only saved filenames leave the host, never prompts or arbitrary paths.
    async imageHistory(payload) {
      let files;
      try {
        files = await readdir(host.imagesDir, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return { files: [], total: 0 };
        throw refuse('READ_FAILED', 'Could not list saved images');
      }
      const names = files.filter((file) => file.isFile() && IMAGE_FILE.test(file.name)).map((file) => file.name).sort().reverse();
      const start = Number.isSafeInteger(payload?.offset) && payload.offset > 0 ? payload.offset : 0;
      return { files: names.slice(start, start + 12), total: names.length };
    },

    async saveImage(payload) {
      const enabled = payload?.enabled === true;
      const model = typeof payload?.model === 'string' ? payload.model.trim() : '';
      if (enabled && !model) throw refuse('BAD_REQUEST', 'choose an image model first');
      await write([{ op: 'set', path: ['imageTool'], value: { enabled, ...(model ? { model } : {}) } }]);
      return {};
    },

    /**
     * The list prices the page and the conversation estimate with: the price of
     * every model served to this key, and which of them have none. Works
     * without a key too, for the models the catalog lists.
     */
    async pricing(payload, signal) {
      const site = host.site();
      let state;
      try {
        state = await host.pricing(site, { signal, force: payload?.refresh === true });
      } catch (error) {
        // No message: it carries the catalog's full address. The code, HTTP status and host are enough to tell what failed.
        return {
          enabled: true,
          problem: {
            code: String(error?.code ?? 'FAILED'),
            ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
            ...(typeof error?.catalogUrl === 'string' ? { source: catalogSource(error.catalogUrl) } : {}),
          },
          marks: await marksOf(site),
        };
      }
      if (!state.enabled) return { enabled: false };
      const { table, url } = state;
      let served;
      let mine;
      let listFailed = false;
      try { mine = await listed(signal); served = mine.items.map(({ model }) => model.id); } catch (error) { listFailed = error?.code !== 'MISSING_CREDENTIAL'; }
      // Without a key, the catalog's own list: models it keeps hidden are priced only for those who are served them.
      const hidden = new Set(table.hidden ?? []);
      const ids = served ?? Object.keys(table.prices).filter((id) => !hidden.has(id));
      const why = new Map(table.unpriced.map((u) => [u.id, u.reason]));
      const models = mine?.items.map(({ model }) => model);
      const byUse = mine ? recommend({ list: host.recommendations?.(), models, served: mine.served, table, now: Date.now() }) : undefined;
      // Struck-out prices (official, or the catalog's list price), for the models that have one, and the
      // discount at the usual (off-peak) price, as the website shows it; peak hours are marked apart.
      const list = host.official?.();
      const now = host.peakHint?.now?.() ?? Date.now();
      const official = {};
      // Every catalog model, not only the served chat models: the Images tab shows picture models' discounts too.
      // Picture models are not estimated; their display price (`shown`) only finds their struck-out price and discount.
      for (const id of new Set([...ids, ...Object.keys(table.prices).filter((id) => !hidden.has(id)), ...Object.keys(table.shown ?? {})])) {
        const price = table.prices[id] ?? table.shown?.[id];
        if (price?.perCall !== undefined) {
          // Per image: one price against one, through the same discountFor as per million tokens.
          const was = price.original?.perCall;
          if (!was || list?.broken || list?.overstated?.has(id) || hidden.has(id)) continue;
          // A per-image price is never in the checked list (the check reads prices per million tokens): the list price.
          const confirmed = false;
          const discount = discountFor({ currency: price.currency, input: price.perCall, output: price.perCall }, { input: was, output: was }, { currency: price.currency });
          official[id] = { perCall: was, from: 'catalog', official: confirmed, ...(discount ? { discount: { ...discount, official: confirmed } } : {}) };
          continue;
        }
        const entry = officialFor(id, price, list, { hidden });
        if (!entry) continue;
        // The discount says which price it is against: official (checked) or the catalog's list price.
        const discount = discountFor(price, entry, { currency: price?.currency });
        official[id] = { ...entry, ...(discount ? { discount: { ...discount, official: entry.official } } : {}) };
      }
      // Models in a peak window right now, with the price a call pays at this moment.
      const peakNow = {};
      for (const id of ids) {
        if (!table.prices[id]) continue;
        const rates = ratesFor(table.prices[id], { time: now });
        if (!rates.peak) continue;
        // The multiplier of the window in force now (windows can differ), for the chip.
        const rate = peakWindow(table.prices[id], now)?.window.rate;
        peakNow[id] = { input: rates.input, output: rates.output, cacheRead: rates.cacheRead, ...(rate !== undefined ? { rate } : {}) };
      }
      return {
        enabled: true,
        url,
        source: catalogSource(url),
        fetchedAt: table.fetchedAt,
        currency: currencyOf(table),
        prices: Object.fromEntries(ids.filter((id) => table.prices[id]).map((id) => [id, table.prices[id]])),
        // For estimates only: calls made earlier with a model this key is not served (another key, a model since withdrawn).
        // Without a key, not the models the catalog keeps hidden.
        others: Object.fromEntries(Object.entries(table.prices).filter(([id]) => !ids.includes(id) && (served !== undefined || !hidden.has(id)))),
        unpriced: ids.filter((id) => !table.prices[id]).map((id) => ({ id, reason: why.get(id) ?? 'unlisted' })),
        keyed: served !== undefined,
        // Models by use, checked against this very table; absent when there is nothing to show.
        // The page's "recommended" mark, filter and button go by this too, and by nothing else.
        ...(byUse ? { byUse } : {}),
        ...(mine ? { stamp: listStamp(models, mine.served) } : {}),
        official: { currency: list?.currency ?? 'USD', ...(list?.updated ? { updated: list.updated } : {}), models: official },
        peakNow,
        // Prices of models the public catalog keeps hidden: when they were read, and until when the page may estimate with them.
        ...(table.hidden?.length && Number.isFinite(table.hiddenAt) ? { hidden: { ids: table.hidden, at: table.hiddenAt, expiresAt: table.hiddenAt + HIDDEN_MAX_AGE_MS } } : {}),
        // Display prices of models never estimated (picture models): per call, or per million tokens with a struck-out price.
        shown: table.shown ?? {},
        // Last, so nothing read meanwhile is missed.
        marks: await marksOf(site),
        ...(listFailed ? { listFailed: true } : {}),
      };
    },

    /**
     * The "ModelGo usage" page for `payload.range` (with `from`/`to` for a
     * custom range): totals, the split by model and session, timing, and the
     * latest calls. Off with cost estimates.
     */
    async usage(payload) {
      if (!host.usage?.enabled()) return { enabled: false };
      const summary = await host.usage.summary({ range: payload?.range, from: payload?.from, to: payload?.to });
      // The currency the calls were priced in (lib/usage.js summarize), not a fixed one.
      return { enabled: true, file: host.usage.file, ...summary, currency: summary.currency ?? 'USD' };
    },

    /**
     * One session's calls, for the "ModelGo" tab at the top of that session:
     * every kept call with `payload.sessionId`, summed as the usage page does,
     * and `calls`, the same calls one by one with their estimate, which the tab
     * matches against the conversation's own events (each with `official`, its cost at a checked
     * official price, when it has one); `vsOfficial`, the session's saving against official prices,
     * summed as the usage page sums it for this session; `inputs`, where its input went (lib/usage.js inputsOf). `catalog` says whether
     * prices could be read. Off with cost estimates; no session id, nothing to show.
     */
    async sessionUsage(payload) {
      if (!host.usage?.enabled()) return { enabled: false };
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
      if (!sessionId) throw refuse('BAD_REQUEST', 'sessionId is required');
      const summary = await host.usage.summary({ range: 'all', sessionId });
      return { enabled: true, currency: summary.currency ?? 'USD', sessionId, total: summary.total, byModel: summary.byModel, shareBy: summary.shareBy, vsOfficial: summary.vsOfficial, timing: summary.timing, inputs: summary.inputs, recent: summary.recent, since: summary.since, calls: summary.calls ?? [], catalog: summary.catalog ?? 'ok', unwritten: summary.unwritten ?? 0 };
    },

    /**
     * Whether `payload.model` is in a peak window now, and which shown models
     * cost less at this moment. Off with cost estimates or the hint's switch.
     */
    async peakHint(payload, signal) {
      if (!host.peakHint?.enabled()) return { enabled: false };
      const model = typeof payload?.model === 'string' ? payload.model : '';
      const site = host.site();
      const read = await host.pricing(site, { signal }).catch(() => undefined);
      const prices = read?.table?.prices;
      if (!model || !prices?.[model]) return { enabled: true, peak: false };
      // The models the picker shows; without a working key there are none to suggest.
      let candidates = [];
      try {
        const picker = host.picker();
        const { items } = await listed(signal);
        const standing = await host.standing?.(site);
        candidates = items.filter(({ model: m }) => isShown(picker, m.id, standing)).map(({ model: m }) => ({ id: m.id, name: picker.names[m.id] ?? m.name }));
      } catch { /* the hint still names the window */ }
      return { enabled: true, ...peakHint({ prices, model, candidates, now: host.peakHint.now?.() ?? Date.now() }) };
    },

    /** Forget every recorded call. */
    async usageClear() {
      if (!host.usage) return { cleared: false };
      // A file that could not be deleted: said, with the error's code only (its message holds a path).
      try { await host.usage.clear(); } catch (error) { return { cleared: false, problem: { code: String(error?.code ?? 'FAILED') } }; }
      return { cleared: true };
    },

    /**
     * The Insight tab for `payload.range` (`from`/`to` for a custom one; `filter`, which sessions to list): every session on
     * this computer, whatever its provider (lib/insight-summary.js). Answers with what is read so far; `progress.running` says
     * more is being read behind it. `force` looks at the logs again at once; `poll`, the page only asks how far it is: a reading
     * that another DSH process has stopped by clearing is not started again then, and the answer says `cleared`.
     */
    async insight(payload) {
      if (!host.insight) return { available: false };
      if (!host.insight.enabled()) {
        // Switched off since it was last looked at: nothing kept stays. Off all along: another profile's files are left alone.
        await host.insight.obey();
        return { available: true, enabled: false, writable: writable() };
      }
      const { range, from, to, filter, force, poll } = payload ?? {};
      const named = typeof filter?.kind === 'string' && typeof filter.name === 'string' ? { kind: filter.kind, name: filter.name } : undefined;
      return { available: true, enabled: true, writable: writable(), ...await host.insight.summary({ range, from, to, filter: named, force: force === true, poll: poll === true }) };
    },

    /** One session's own figures and lists, read from its log for this answer and not stored; `found: false` when DSH does not have it. */
    async insightSession(payload, signal) {
      if (!host.insight?.enabled()) return { found: false, enabled: false };
      const id = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
      if (!id) throw refuse('BAD_REQUEST', 'sessionId is required');
      return insightAnswer(await host.insight.session(id, { signal }));
    },

    /**
     * Some of a session's own words, read from DSH's log for this answer and kept nowhere: `seqs`, messages by their place in
     * the log (`tool`: which tool of a request header), or `last` with `sessionIds`: each one's title and what the user last said.
     * `more`: the reading stopped before it was all found; `over`: there was more text than one answer holds.
     */
    async insightText(payload, signal) {
      if (!host.insight?.enabled()) return { found: false, enabled: false };
      const { sessionId, sessionIds, seqs, tool, last } = payload ?? {};
      if (last === true) {
        return insightAnswer(await host.insight.lastSaid((Array.isArray(sessionIds) ? sessionIds : []).filter((one) => typeof one === 'string' && one).slice(0, 24), { signal }));
      }
      if (typeof sessionId !== 'string' || !sessionId || !Array.isArray(seqs)) throw refuse('BAD_REQUEST', 'sessionId and seqs are required');
      return insightAnswer(await host.insight.texts(sessionId, { seqs, tool }, { signal }));
    },

    /** The agents that worked together on a session (whichever of them is asked for), each read from its own log for this answer. */
    async insightTeam(payload, signal) {
      if (!host.insight?.enabled()) return { found: false, enabled: false };
      const id = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
      if (!id) throw refuse('BAD_REQUEST', 'sessionId is required');
      return insightAnswer(await host.insight.team(id, { signal }));
    },

    /** Switch the Insight tab's reading on or off; off also deletes what was kept. */
    async setInsight(payload) {
      const enabled = payload?.enabled !== false;
      await inTurn(() => write([{ op: 'set', path: ['insight', 'enabled'], value: enabled }]));
      if (enabled) return { cleared: false };
      try { await host.insight?.off(); } catch (error) { return { cleared: false, problem: { code: String(error?.code ?? 'FAILED') } }; }
      return { cleared: true };
    },

    /** Delete what the Insight tab kept; the next look at the tab reads the logs again. */
    async insightClear() {
      if (!host.insight) return { cleared: false };
      try { await host.insight.clear(); } catch (error) { return { cleared: false, problem: { code: String(error?.code ?? 'FAILED') } }; }
      return { cleared: true };
    },

    /** Where the page's console links go, per place and language (lib/sites.js). */
    async links() {
      return consoleLinks(host.site());
    },

    /**
     * The website's offers and launches for the banner, at most {@link MAX_SHOWN}:
     * each item's text in both languages (checked on the Host, lib/announcements.js),
     * its link with the plugin's campaign tags, and its model only when this key
     * can use it and the public catalog lists it (a hidden model is no way in).
     * Nothing to read, or nothing read yet: no items; the banner keeps its own lines.
     */
    async announcements(_payload, signal) {
      const site = host.site();
      const read = await host.announcements?.(site).catch(() => undefined);
      // The page gone or the plugin unloading while that was read: nothing more is started.
      signal?.throwIfAborted();
      const items = (read?.items ?? []).slice(0, MAX_SHOWN);
      if (!items.length) return { items: [] };
      let usable = new Set();
      try {
        // Only models the gateway's own list gave: a configured model kept for chat while that list cannot be read is no way in.
        const got = await listed(signal);
        const served = new Set(got.served ?? []);
        usable = new Set(got.items.map(({ model }) => model.id).filter((id) => served.has(id)));
      } catch { /* the texts still show */ }
      signal?.throwIfAborted();
      const state = usable.size ? await host.pricing?.(site, { signal }).catch(() => undefined) : undefined;
      signal?.throwIfAborted();
      // Only what the public catalog lists: before it is read (or with prices off) no model is a way in,
      // and a model held only as a hidden price never is.
      const fresh = state?.table?.fresh ?? {};
      const hidden = new Set(state?.table?.hidden ?? []);
      const open = (id) => usable.has(id) && Object.hasOwn(fresh, id) && !hidden.has(id);
      return {
        items: items.map((item) => ({
          id: item.id,
          kind: item.kind,
          text: { zh: item.zh, en: item.en },
          ...(item.url ? { url: withUtm(item.url, item.id) } : {}),
          ...(item.model && open(item.model) ? { model: item.model } : {}),
        })),
      };
    },

    /** The credential reference the site's key is read from (`apiKeyEnv`): where the page saves and removes it. A name, never a value. */
    async keyRef() { return { ref: host.site().apiKeyEnv }; },

    /**
     * What the top of the page says about the key in use: the key, masked. Its name, limits and
     * the balance are `balance`, asked apart so that the key shows without waiting for the site;
     * `rev` in both says which credential was read, so that the page never puts two keys' answers together.
     */
    async account() {
      const site = host.site();
      const key = await host.findKey(site);
      if (key.code === 'MISSING_CREDENTIAL') return { key: { set: false } };
      if (!key.value) return { key: { set: true, problem: key.code } };
      return { key: { set: true, masked: maskKey(key.value), source: key.source }, rev: host.keyRev?.(site, key.value) };
    },

    /**
     * The key's name, what it may still spend and, for a personal key, the balance (lib/key-info.js):
     * `state` is `ok`, `stale` or `hidden`, with why it is hidden left unsaid, as the page shows nothing then, except
     * `refused`: the key itself was not accepted. `topup` is where this gateway's balance is topped up, when that is known.
     */
    async balance(_payload, signal) {
      if (!host.keyInfo) return { state: 'hidden' };
      const site = host.site();
      const key = await host.findKey(site);
      if (!key.value) return { state: 'hidden' };
      const links = consoleLinks(site);
      return { ...await host.keyInfo(site, key.value, { signal }), topup: { zh: links.zh.topup, en: links.en.topup } };
    },

    /**
     * Whether a failure the page sees was ModelGo refusing one of this plugin's own calls for want of money
     * (lib/refusal.js `Refusals`): asked with the failure's text as it stands and where it happened. `by` is left out
     * when it was not noted. `retry`: whether this DSH takes the same request once, however it arrives.
     */
    async refusal(payload) {
      const by = host.refusalOf?.({ sessionId: payload?.sessionId, callId: payload?.callId }, payload?.text);
      return by ? { by, retry: promptsOnce(host.versions().dsh) } : {};
    },

    async diagnose(_payload, signal) {
      const site = host.site();
      return diagnose({
        site, key: await host.findKey(site), catalog: host.catalog, picker: host.picker(), standing: await host.standing?.(site), signal,
        imageTool: { available: host.toolsAvailable(), ...host.imageTool() }, versions: host.versions(), range: host.range,
      });
    },
  };
}

/** One call as an exact route, in the envelope `ctx.connection.rpc.call()` speaks in the browser. */
function callRoute(name, handle, lifetime) {
  const method = `${PREFIX}${name}`;
  return {
    path: `/api/${method}`,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      // A JSON content type cannot be sent cross-site without a preflight.
      if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return new Response('expected JSON', { status: 415 });
      let envelope;
      try { envelope = await request.json(); } catch { return new Response('expected JSON', { status: 400 }); }
      if (envelope?.type !== 'client-request' || typeof envelope.rpcId !== 'string' || envelope.method !== method) return new Response('invalid envelope', { status: 400 });
      let result;
      try {
        // The page leaving, or the plugin being unloaded, stops what the call is waiting for.
        const signal = lifetime ? AbortSignal.any([request.signal, lifetime].filter(Boolean)) : request.signal;
        result = { ok: true, value: await handle(envelope.payload, signal) };
      } catch (error) {
        result = { ok: false, error: { code: `modelgo/${error?.code ?? 'FAILED'}`, message: redact(error?.message ?? error), details: {} } };
      }
      return Response.json({ type: 'server-response', rpcId: envelope.rpcId, result });
    },
  };
}

/** A saved image by its file name. Only names this plugin produces, only from its own folder. */
function imageRoute(dir) {
  return {
    path: `/api/${PREFIX}file`,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      const name = new URL(request.url).searchParams.get('name') ?? '';
      const headers = { 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' };
      if (!IMAGE_FILE.test(name)) return new Response('not found', { status: 404, headers });
      try {
        const file = await open(path.join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        let data;
        try {
          if (!(await file.stat()).isFile()) return new Response('not found', { status: 404, headers });
          data = await file.readFile();
        } finally {
          await file.close();
        }
        return new Response(data, { headers: { ...headers, 'content-type': mediaTypeOf(name), 'cache-control': 'private, max-age=31536000, immutable' } });
      } catch {
        return new Response('not found', { status: 404, headers });
      }
    },
  };
}

/**
 * The page's routes.
 * @param lifetime - an AbortSignal aborted when the plugin is unloaded: calls in flight then stop their reads.
 */
export function panelRoutes(panel, imagesDir, lifetime) {
  return [...Object.entries(panel).map(([name, handle]) => callRoute(name, handle, lifetime)), imageRoute(imagesDir)];
}
