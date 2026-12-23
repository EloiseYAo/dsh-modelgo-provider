/**
 * What one ModelGo site offers to one key.
 *
 * `GET /v1/models` is filtered by the key's policy, so the cache is keyed by
 * site AND key fingerprint: two keys on the same site may see different lists.
 * Each entry carries the facts the gateway publishes about a model
 * (`context_length`, `input_modalities`, `output_modalities`,
 * `max_request_bytes`). The wire protocols a model accepts are not in that
 * listing, so they are read from `GET /v1/models/{model}/endpoints` — once per
 * model per day — because the gateway refuses a call made on a protocol the
 * model does not advertise, and because modalities alone cannot tell a chat
 * model from one served only on a non-chat surface.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { imageProtocol, mayBeImageModel } from './images.js';
import { fetchJson, fingerprint, raceAbort, siteRoot } from './util.js';

export const DEFAULT_TTL_MS = 10 * 60 * 1000;
// How soon a failed or incomplete refresh is tried again.
const RETRY_MS = 30 * 1000;
// A model's protocols change far less often than the list does, and reading them costs one request per model.
const PROTOCOL_TTL_MS = 24 * 60 * 60 * 1000;
const PROTOCOL_CONCURRENCY = 8;
// A model whose endpoints read failed is not asked again within this window.
const PROTOCOL_RETRY_MS = 60 * 1000;
// Total time one refresh may spend reading protocols before serving what it has.
const PROTOCOL_FILL_DEADLINE_MS = 20 * 1000;

/** Gateway protocol code → pi-ai wire API. Only the chat surfaces DSH can drive. */
export const PROTOCOL_TO_API = Object.freeze({
  openai_chat_completions: 'openai-completions',
  anthropic_messages: 'anthropic-messages',
  openai_responses: 'openai-responses',
});

const NON_CHAT_ID = /(embedding|rerank|whisper|tts|speech|transcri|image|imagen|video|veo|seedance|seedream|kling|wan\d|t2a|sora)/i;

const stringList = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : undefined);
const positiveInt = (value) => (Number.isInteger(value) && value > 0 ? value : undefined);

/**
 * Normalize a `/v1/models` body into catalog entries, in site order.
 * @param body - `{ object: 'list', data: [...] }` as the gateway returns it.
 * @returns entries; fields the site did not publish are `undefined`.
 */
export function parseModelList(body) {
  const data = Array.isArray(body?.data) ? body.data : [];
  const seen = new Set();
  const entries = [];
  for (const item of data) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      id,
      contextWindow: positiveInt(item.context_length),
      // Not published today; read when the gateway starts sending them.
      maxTokens: positiveInt(item.max_output_tokens),
      protocols: stringList(item.public_protocols),
      input: stringList(item.input_modalities),
      output: stringList(item.output_modalities),
      maxRequestBytes: positiveInt(item.max_request_bytes),
    });
  }
  return entries;
}

/**
 * Whether an entry could be a chat model, judged from the listing alone:
 * text-only output, or the id pattern for an entry that publishes no
 * modalities. Only these are worth an endpoints read.
 */
export function mayBeChatModel(entry) {
  if (entry.output?.length) return entry.output.every((m) => m === 'text');
  return !NON_CHAT_ID.test(entry.id);
}

/**
 * Whether the picker should offer an entry. Advertised protocols decide when
 * they are known — an empty list is the gateway saying the model is offered on
 * no public surface — and the listing decides otherwise.
 */
export function isChatModel(entry) {
  if (!mayBeChatModel(entry)) return false;
  if (entry.protocols) return entry.protocols.some((code) => code in PROTOCOL_TO_API);
  return true;
}

/** Protocol codes from a `/v1/models/{model}/endpoints` body. */
export function parseEndpoints(body) {
  const data = Array.isArray(body?.data) ? body.data : [];
  return data.map((item) => item?.code).filter((code) => typeof code === 'string');
}

/** The gateway takes the query form for ids containing `/`. */
export function endpointsUrl(baseURL, model) {
  const root = siteRoot(baseURL);
  return model.includes('/')
    ? `${root}/v1/models/endpoints?model=${encodeURIComponent(model)}`
    : `${root}/v1/models/${encodeURIComponent(model)}/endpoints`;
}

export class Catalog {
  /**
   * @param options.ttlMs - how long a fetched list is served without asking again.
   * @param options.fetchImpl - injectable fetch, for tests.
   * @param options.now - injectable clock, for tests.
   * @param options.headers - extra request headers for a site, called with the site on each request.
   * @param options.onChange - called with the site id when a refresh changed its model ids.
   * @param options.onError - called with the site id and error when a refresh fails.
   * @param options.cacheDir - where the last good list per site is kept across restarts; omitted keeps none.
   */
  constructor({ ttlMs = DEFAULT_TTL_MS, fetchImpl, now = Date.now, headers = () => ({}), onChange, onError, cacheDir } = {}) {
    this.ttlMs = ttlMs;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.headers = headers;
    this.onChange = onChange;
    this.onError = onError;
    this.cacheDir = cacheDir;
    this.lists = new Map();
    this.inflight = new Map();
    this.protocols = new Map();
    // Aborted by close(): reads in flight stop when the plugin is unloaded.
    this.closing = new AbortController();
  }

  keyOf(site, apiKey) { return `${site.id}|${site.baseURL}|${fingerprint(apiKey)}`; }

  /** Forget fetched lists. Protocol answers are kept: they are keyed by site address and key. */
  invalidate() { this.lists.clear(); }

  // ---------------------------------------------------------------- disk copy
  // One file per site holding the last good list, so a restart serves models at
  // once and survives the site being unreachable at boot. It holds model facts
  // only. The key is represented by a one-way digest, used to tell whether the
  // copy was fetched with the key now in use — lists differ per key.
  diskFile(site) { return this.cacheDir && path.join(this.cacheDir, `models-${site.id}.json`); }
  keyDigest(apiKey) { return createHash('sha256').update(`modelgo-catalog:${apiKey}`).digest('hex').slice(0, 16); }

  loadDisk(site, apiKey) {
    const file = this.diskFile(site);
    if (!file) return undefined;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.baseURL !== site.baseURL || saved.key !== this.keyDigest(apiKey) || !Array.isArray(saved.entries)) return undefined;
      return { siteId: site.id, fetchedAt: saved.fetchedAt, entries: saved.entries };
    } catch {
      return undefined;
    }
  }

  saveDisk(site, apiKey, value) {
    const file = this.diskFile(site);
    if (!file) return;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ baseURL: site.baseURL, key: this.keyDigest(apiKey), fetchedAt: value.fetchedAt, entries: value.entries }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* a cache that cannot be written is only a slower next start */ }
  }

  dropDisk(site) {
    const file = this.diskFile(site);
    if (file) fs.rmSync(file, { force: true });
  }

  /** Resolves once every refresh in flight has finished, whatever its outcome. */
  async settled() { await Promise.allSettled([...this.inflight.values()]); }

  /**
   * The site's model list for this key.
   *
   * A cached list is returned at once. Past its TTL it is still returned at
   * once and refreshed in the background, and the copy kept from the previous
   * run does the same for the first read after a restart, so only a key never
   * seen before waits on the network. `force` always asks the site and reports its failure.
   * A key the site rejects drops the cached list: a revoked key must not keep
   * a full picker.
   */
  async get(site, apiKey, { signal, force = false } = {}) {
    // A caller that has given up, or a plugin being unloaded, starts no read.
    signal?.throwIfAborted();
    this.closing.signal.throwIfAborted();
    const key = this.keyOf(site, apiKey);
    let hit = this.lists.get(key);
    if (!hit && !force) {
      // First read since start: the copy from the previous run answers, and is refreshed behind it.
      const saved = this.loadDisk(site, apiKey);
      if (saved) { hit = { at: -Infinity, value: saved }; this.lists.set(key, hit); }
    }
    if (hit && !force) {
      const lifetime = hit.failed || hit.partial ? RETRY_MS : this.ttlMs;
      if (this.now() - hit.at >= lifetime && !this.closing.signal.aborted) this.refresh(site, apiKey, key).catch(() => {});
      return hit.value;
    }
    return raceAbort(this.refresh(site, apiKey, key), signal);
  }

  /**
   * One shared refresh per site and key. It is bound to no caller's signal: a
   * caller that gives up stops waiting, and the others still get the list.
   */
  refresh(site, apiKey, key) {
    const running = this.inflight.get(key);
    if (running) return running;
    const task = (async () => {
      const hit = this.lists.get(key);
      try {
        const body = await fetchJson(`${site.baseURL}/v1/models`, this.request(site, apiKey));
        const value = { siteId: site.id, fetchedAt: this.now(), entries: parseModelList(body) };
        const complete = await this.fillProtocols(site, apiKey, value.entries);
        this.lists.set(key, { at: this.now(), value, partial: !complete });
        if (complete) this.saveDisk(site, apiKey, value);
        const ids = (list) => list.entries.filter(isChatModel).map((e) => e.id).join('\n');
        if (hit && ids(hit.value) !== ids(value)) this.onChange?.(site.id);
        return value;
      } catch (error) {
        if (error.code === 'AUTH') { this.lists.delete(key); this.dropDisk(site); }
        else if (hit) this.lists.set(key, { at: this.now(), value: hit.value, failed: true });
        this.onError?.(site.id, error);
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

  /** Stop reads in flight (the plugin is being unloaded). */
  close() { this.closing.abort(new Error('closed')); }

  request(site, apiKey, signal) {
    signal = signal ? AbortSignal.any([signal, this.closing.signal]) : this.closing.signal;
    return { apiKey, signal, headers: { ...site.headers, ...this.headers(site) }, ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) };
  }

  /**
   * Attach advertised protocols to every chat candidate the listing left without them.
   * @returns whether every candidate got an answer; a `false` list is retried soon.
   */
  async fillProtocols(site, apiKey, entries) {
    const pending = entries.filter((entry) => !entry.protocols && mayBeChatModel(entry));
    const deadline = AbortSignal.timeout(PROTOCOL_FILL_DEADLINE_MS);
    for (let i = 0; i < pending.length; i += PROTOCOL_CONCURRENCY) {
      await Promise.all(pending.slice(i, i + PROTOCOL_CONCURRENCY).map(async (entry) => {
        entry.protocols = await this.protocolsFor(site, apiKey, entry.id, { signal: deadline });
      }));
    }
    return pending.every((entry) => entry.protocols);
  }

  /**
   * The image models this key may use on a protocol the plugin speaks. Asked
   * only when the image settings or the image tool need it.
   * @returns `models` in site order with their protocol, and how many candidates could not be read.
   */
  async imageModels(site, apiKey, { signal } = {}) {
    const { entries } = await this.get(site, apiKey, { signal });
    const candidates = entries.filter(mayBeImageModel);
    const deadline = AbortSignal.timeout(PROTOCOL_FILL_DEADLINE_MS);
    const codes = [];
    for (let i = 0; i < candidates.length; i += PROTOCOL_CONCURRENCY) {
      codes.push(...await raceAbort(Promise.all(candidates.slice(i, i + PROTOCOL_CONCURRENCY)
        .map((entry) => entry.protocols ?? this.protocolsFor(site, apiKey, entry.id, { signal: deadline }))), signal));
    }
    return {
      models: candidates.map((entry, i) => ({ id: entry.id, protocol: imageProtocol(codes[i]) })).filter((m) => m.protocol),
      unread: codes.filter((c) => !c).length,
    };
  }

  /**
   * Protocol codes one model advertises, or `undefined` when the site could not
   * be asked — the caller then falls back to what it ships for that model.
   */
  async protocolsFor(site, apiKey, model, { signal } = {}) {
    const key = `${this.keyOf(site, apiKey)}|${model}`;
    const hit = this.protocols.get(key);
    if (hit && this.now() - hit.at < (hit.failed ? PROTOCOL_RETRY_MS : PROTOCOL_TTL_MS)) return hit.value;
    if (signal?.aborted) return hit?.value;
    try {
      const value = parseEndpoints(await fetchJson(endpointsUrl(site.baseURL, model), this.request(site, apiKey, signal)));
      this.protocols.set(key, { at: this.now(), value });
      return value;
    } catch {
      // Remember the miss briefly, keeping an earlier answer if there was one.
      this.protocols.set(key, { at: this.now(), value: hit?.value, failed: true });
      return hit?.value;
    }
  }
}
