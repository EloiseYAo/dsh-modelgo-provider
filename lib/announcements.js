/**
 * The website's offers and launches, for the banner on the plugin page.
 *
 * Read from the same public list the ModelGo website's top bar shows,
 * `GET https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements`,
 * on the Host, without a key, and kept on disk like the price catalog. The
 * address is fixed here: a gateway this plugin does not know, or a catalog
 * address set by hand, reads nothing.
 *
 * The list is someone else's input, so everything is checked here before the
 * page sees it:
 *   - only the declared fields are kept (id, type, text_zh, text_en,
 *     target_url, logical_model, sort_order, enabled, starts_at, ends_at);
 *     the answer is at most 64 KB and the list at most {@link MAX_ITEMS};
 *   - `enabled` must be `true`, the type one of {@link KINDS};
 *   - text is plain: control, format and zero-width characters are removed,
 *     whitespace folded, and it is cut to {@link MAX_TEXT} characters with an
 *     ellipsis. The page renders it as a text node, never as markup;
 *   - a link must be https, without user, password or port, on modelgo.ai or
 *     modelgo.com or a subdomain of either (compared label by label). The
 *     list's own check lets http, relative paths and localhost through, so this
 *     one does not rely on it. A link that fails is dropped and the text stays.
 *     The plugin sets its own campaign tags ({@link withUtm});
 *   - nothing else is taken: no image, no style, nothing to run.
 *
 * Texts are shown as written, even where the price catalog says otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchJson, siteRoot } from './util.js';

/** An answer that is not the list (no `data.items`, or items none of which can be read): a failed read, not "no offers". */
class NotTheList extends Error {
  constructor() { super('the answer is not the list of announcements'); this.code = 'BAD_RESPONSE'; }
}

export const ANNOUNCEMENTS_TTL_MS = 12 * 60 * 1000;
export const MAX_BYTES = 64 * 1024;
/**
 * How old a list may be and still be shown when it cannot be read again
 * (offline, an error, an answer that is not the list): 24 hours. Past that the
 * banner keeps its own lines rather than show an offer that may have ended
 * (an item without `ends_at` would otherwise stay for as long as reads fail).
 */
export const MAX_STALE_MS = 24 * 60 * 60 * 1000;
export const MAX_ITEMS = 20;
// The longest live text (2026-12-22) is 87 characters, in English.
export const MAX_TEXT = 120;
const MAX_URL = 2048;
const FORMAT = 1;
export const KINDS = Object.freeze(['custom_copy', 'model_discount']);

/** The gateways whose website list this plugin reads, and where. */
const ORIGINS = [
  [/(^|\.)modelgo\.ai$/i, 'https://modelgo-web-api.modelgo.ai'],
];
const LINK_HOSTS = ['modelgo.ai', 'modelgo.com'];

/**
 * Where the list for a gateway is read, or undefined: only the website's own,
 * and not when the price catalog address was set by hand.
 */
export function announcementsUrlFor(baseURL, catalogOverride) {
  if (catalogOverride) return undefined;
  let host;
  try { host = new URL(siteRoot(baseURL)).hostname; } catch { return undefined; }
  const known = ORIGINS.find(([pattern]) => pattern.test(host));
  return known ? `${known[1]}/api/v1/catalog/site-announcements` : undefined;
}

/** Plain text: no control, format or zero-width characters, whitespace folded, at most `max` characters. */
export function cleanText(value, max = MAX_TEXT) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (/\s/.test(c) ? ' ' : '')).replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : text;
}

/** A link the page may open, or undefined. */
export function safeLink(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL || /[\s\\]/.test(value)) return undefined;
  let url;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
  const labels = url.hostname.toLowerCase().split('.');
  const ok = LINK_HOSTS.some((host) => {
    const want = host.split('.');
    return labels.length >= want.length && want.every((label, i) => labels[labels.length - want.length + i] === label);
  });
  return ok ? url.href : undefined;
}

/** The link with the plugin's own campaign tags; any the item carried are replaced. */
export function withUtm(link, id) {
  const url = new URL(link);
  url.searchParams.set('utm_source', 'dsh-plugin');
  url.searchParams.set('utm_medium', 'plugin-banner');
  url.searchParams.set('utm_campaign', 'site-announcement');
  url.searchParams.set('utm_content', id);
  return url.href;
}

const ID = /^[\w.:-]{1,64}$/;
const MODEL = /^[A-Za-z0-9][\w.:-]{0,99}$/;
const time = (value) => {
  if (value === undefined || value === null || value === '') return { ok: true };
  if (typeof value !== 'string') return { ok: false };
  const at = Date.parse(value);
  return Number.isFinite(at) ? { ok: true, at: new Date(at).toISOString() } : { ok: false };
};

/** One item of the list, checked; undefined when it is not to be shown at all. */
function readItem(raw) {
  if (!raw || typeof raw !== 'object' || raw.enabled !== true || !KINDS.includes(raw.type)) return undefined;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID.test(id)) return undefined;
  const zh = cleanText(raw.text_zh);
  const en = cleanText(raw.text_en);
  if (!zh && !en) return undefined;
  const starts = time(raw.starts_at);
  const ends = time(raw.ends_at);
  if (!starts.ok || !ends.ok) return undefined;
  const url = safeLink(raw.target_url);
  const model = raw.type === 'model_discount' && typeof raw.logical_model === 'string' && MODEL.test(raw.logical_model) ? raw.logical_model : undefined;
  const order = Number.isFinite(raw.sort_order) ? raw.sort_order : 0;
  return {
    id, kind: raw.type, zh, en,
    ...(url ? { url } : {}),
    ...(model ? { model } : {}),
    order,
    ...(starts.at ? { startsAt: starts.at } : {}),
    ...(ends.at ? { endsAt: ends.at } : {}),
  };
}

/**
 * The list's answer (`{ data: { items } }`), checked, in `sort_order` (then as
 * listed), at most {@link MAX_ITEMS}. Times are kept; {@link visibleAnnouncements} applies them.
 */
export function parseAnnouncements(body) {
  const items = Array.isArray(body?.data?.items) ? body.data.items : [];
  return items.slice(0, MAX_ITEMS * 5).map(readItem).filter(Boolean)
    .map((item, i) => ({ item, i })).sort((a, b) => a.item.order - b.item.order || a.i - b.i).map(({ item }) => item)
    .slice(0, MAX_ITEMS);
}

/** The items in force at `now` (epoch ms). */
export function visibleAnnouncements(items, now) {
  return items.filter((item) => (!item.startsAt || Date.parse(item.startsAt) <= now) && (!item.endsAt || Date.parse(item.endsAt) > now));
}

/** An item back in the list's own shape, for the disk copy (read back through the same checks). */
const toWire = (item) => ({
  id: item.id, type: item.kind, enabled: true, text_zh: item.zh, text_en: item.en, sort_order: item.order,
  ...(item.url ? { target_url: item.url } : {}),
  ...(item.model ? { logical_model: item.model } : {}),
  ...(item.startsAt ? { starts_at: item.startsAt } : {}),
  ...(item.endsAt ? { ends_at: item.endsAt } : {}),
});

export class Announcements {
  /**
   * @param options.cacheDir - where the last good list per site is kept across restarts.
   * @param options.headers - request headers (never a key: the list is public).
   */
  constructor({ ttlMs = ANNOUNCEMENTS_TTL_MS, fetchImpl, now = Date.now, headers = () => ({}), cacheDir, onError } = {}) {
    this.ttlMs = ttlMs;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.headers = headers;
    this.cacheDir = cacheDir;
    this.onError = onError;
    this.held = new Map();
    this.inflight = new Map();
    // Aborted by close(): a read in flight stops when the plugin is unloaded.
    this.closing = new AbortController();
  }

  /** Stop reads in flight (the plugin is being unloaded). */
  close() { this.closing.abort(new Error('closed')); }

  /** The value if it was read within {@link MAX_STALE_MS}, else none. */
  usable(value) {
    const age = this.now() - (value?.fetchedAt ?? 0);
    // Dated in the future (a clock set back, or a copy written by hand): not believed.
    return value && age >= 0 && age <= MAX_STALE_MS ? value : undefined;
  }

  diskFile(siteId) { return this.cacheDir && path.join(this.cacheDir, `announcements-${siteId}.json`); }

  loadDisk(siteId, url) {
    try {
      const file = this.diskFile(siteId);
      // Never more than the network answer may be: a copy that grew past it is not ours to read.
      if (fs.statSync(file).size > MAX_BYTES) return undefined;
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved?.format !== FORMAT || saved.url !== url || !Array.isArray(saved.items)) return undefined;
      return { fetchedAt: Number(saved.fetchedAt) || 0, items: parseAnnouncements({ data: { items: saved.items } }) };
    } catch { return undefined; }
  }

  saveDisk(siteId, url, value) {
    const file = this.diskFile(siteId);
    if (!file) return;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: FORMAT, url, fetchedAt: value.fetchedAt, items: value.items.map(toWire) }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* only a slower next start */ }
  }

  /** The list held now (memory, else disk), refreshed behind it when stale; undefined before any read. */
  peek(siteId, url) {
    const key = `${siteId}|${url}`;
    let hit = this.held.get(key);
    if (!hit) {
      const saved = this.loadDisk(siteId, url);
      // Read when it was written: a restart within the wait does not ask again.
      if (saved && this.usable(saved)) { hit = { at: saved.fetchedAt, value: saved }; this.held.set(key, hit); }
    }
    if ((!hit || this.now() - hit.at >= this.ttlMs) && !this.closing.signal.aborted) this.refresh(siteId, url).catch(() => {});
    return this.usable(hit?.value);
  }

  /** The list, waiting for a read when what is held is stale; the last good one when that read fails, else none. */
  async get(siteId, url) {
    const key = `${siteId}|${url}`;
    const hit = this.held.get(key) ?? (this.peek(siteId, url), this.held.get(key));
    // Fresh enough, or the plugin unloading (nothing more is asked): what is held.
    if ((hit && this.now() - hit.at < this.ttlMs) || this.closing.signal.aborted) return this.usable(hit?.value) ?? { items: [] };
    try { return await this.refresh(siteId, url); } catch { return this.usable(this.held.get(key)?.value) ?? { items: [] }; }
  }

  async settled() { await Promise.allSettled([...this.inflight.values()]); }

  refresh(siteId, url) {
    const key = `${siteId}|${url}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const task = (async () => {
      try {
        const body = await fetchJson(url, { headers: this.headers(), maxBytes: MAX_BYTES, signal: this.closing.signal, ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) });
        const raw = body?.data?.items;
        const items = parseAnnouncements(body);
        // Parsed but not the list: the good list held stays, in memory and on disk. Entries the
        // site switched off are the list all the same: every one off clears the banner.
        const off = (entry) => entry && typeof entry === 'object' && entry.enabled === false;
        if (!Array.isArray(raw) || (raw.length && !items.length && !raw.every(off))) throw new NotTheList();
        const value = { fetchedAt: this.now(), items };
        this.held.set(key, { at: this.now(), value });
        this.saveDisk(siteId, url, value);
        return value;
      } catch (error) {
        // Asked again after the usual wait, not on every page view.
        const hit = this.held.get(key);
        this.held.set(key, { at: this.now(), value: hit?.value ?? { fetchedAt: 0, items: [] }, failed: true });
        // Stopped by unloading: not a failure of the site.
        if (!this.closing.signal.aborted) this.onError?.(siteId, error);
        throw error;
      } finally {
        this.inflight.delete(key);
      }
    })();
    // Shared: whoever waits gets its failure; with nobody waiting, it is still handled.
    task.catch(() => {});
    this.inflight.set(key, task);
    return task;
  }
}
