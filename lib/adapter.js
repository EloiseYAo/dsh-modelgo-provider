/**
 * LLM adapter for the ModelGo route.
 *
 * Wire protocols are served by the pi-ai SDK that DeepSeek Harness itself
 * ships, and the harness ↔ pi-ai conversion is delegated to the official
 * `PiAiAdapter`, so streaming, tool calls, reasoning replay, image budgets and
 * error classification stay identical to the built-in providers and follow DSH
 * upgrades.
 *
 * This module only turns one site's catalog into one pi-ai provider profile.
 * Each operation captures its site and settings before its first await and
 * works on one immutable snapshot, so a settings change reaches the next
 * request and never the one in flight.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm';
import { fingerprint } from './util.js';
import { watched } from './refusal.js';
import { imageProfileFields } from './image-limits.js';
import { inputBreakdown } from './breakdown.js';
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai';
import { createProvider } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';

export { imageBytesBudget } from './image-limits.js';

// Set while a call that named no reasoning level is on its way out: { conversation }, whether it is a turn of a conversation.
const providerDefault = new AsyncLocalStorage();

/**
 * Whether a call is a turn of a conversation, and not one DSH makes on its own.
 *
 * Told by what the turn itself carries (the same in DSH 0.2.1-rc.2, 0.2.3-alpha.4, 0.3.0-rc.4 and
 * 0.4.0-alpha.1): the session's id and no `purpose`. DSH's own calls (compaction, auto-review,
 * Timeline reports, titles, translation) name a purpose, except auto-review in 0.2.1, which carries neither.
 */
const isConversation = (options) => options.purpose === undefined && options.sessionId !== undefined;

/**
 * A request without the field that turns thinking off, whichever wire format it is in.
 *
 * With no level named, the SDK writes "off" in the model's own terms: `thinking: { type: 'disabled' }`
 * (Anthropic Messages, and GLM, DeepSeek, Kimi, MiniMax and Doubao on Chat Completions),
 * `enable_thinking: false` (Qwen), `reasoning_effort` (OpenAI on Chat Completions) or `reasoning.effort`
 * (Responses) at the model's own word for off. Only a field that says off is taken out.
 *
 * DSH's own calls keep what they sent before conversations ran on the vendor's default: only the two
 * switches of the Chat Completions dialects are taken out of them.
 */
function withoutThinkingOff(payload, model, { conversation }) {
  if (!conversation && model?.api !== 'openai-completions') return payload;
  const off = model?.thinkingLevelMap?.off ?? 'none';
  const out = { ...payload };
  if (out.thinking?.type === 'disabled') delete out.thinking;
  if (out.enable_thinking === false) delete out.enable_thinking;
  if (!conversation) return out;
  if (out.reasoning_effort === off) delete out.reasoning_effort;
  if (out.reasoning?.effort === off) delete out.reasoning;
  return out;
}

/**
 * Leave a model's own default alone when the user picked no reasoning level.
 *
 * The SDK takes "no level" to mean "off" and says so in the request. That
 * overrides the vendor's default (thinking is on by default for most of these
 * models). With no level chosen, that field is taken out of the serialized
 * request, so the model behaves as its vendor documents. A level the user did
 * pick, "off" included, is sent as chosen.
 *
 * On 2026-12-24 every model of this kind that the site served took a request
 * with no such field and with tools, second round included, so none is excepted.
 */
function withProviderDefault(api) {
  const wrap = (method) => (model, context, options) => {
    const call = providerDefault.getStore();
    if (!call) return api[method](model, context, options);
    return api[method](model, context, {
      ...options,
      onPayload: async (payload, nativeModel) => {
        const next = (await options?.onPayload?.(payload, nativeModel)) ?? payload;
        return next && typeof next === 'object' ? withoutThinkingOff(next, nativeModel, call) : next;
      },
    });
  };
  return { ...api, stream: wrap('stream'), streamSimple: wrap('streamSimple') };
}

/**
 * Drive a stream with the marker set on every step. An async generator resumes
 * in its consumer's context, so setting the marker once around the call would
 * not reach the request the SDK sends later.
 */
async function* asProviderDefault(source, call) {
  const iterator = source[Symbol.asyncIterator]();
  try {
    for (;;) {
      const step = await providerDefault.run(call, () => iterator.next());
      if (step.done) return;
      yield step.value;
    }
  } finally {
    await iterator.return?.();
  }
}

/**
 * What DSH is told about a model. DSH 0.2.3-alpha.4 and later name "off" as the
 * default of any model that can turn thinking off, show it as chosen, and send
 * it for a user who chose nothing, which cannot be told apart from a user who
 * chose it. That default is left out, so the menu shows Default and nothing is
 * sent. Earlier versions name no default; what they say is passed on as it is.
 */
function describe(info) {
  if (info?.reasoning?.defaultEffort !== 'off') return info;
  const { defaultEffort, ...reasoning } = info.reasoning;
  return { ...info, reasoning };
}

/**
 * A call as the inner adapter gets it. DSH fills in the default level it was told for every call that names none, its own
 * included. With "off" no longer told (`describe`), it is filled in here for DSH's own calls, which would otherwise start
 * to think: they cannot be given a level in most versions, and some have a small output cap. `keepsNone` is a model
 * marked `vendorDefault` (lib/profiles.js): DSH was never told "off" for it, so its own calls stay without.
 */
const withOwnDefault = (options, info, keepsNone) => (options.reasoningEffort === undefined && !isConversation(options) && info?.reasoning?.defaultEffort === 'off' && !keepsNone
  ? { ...options, reasoningEffort: 'off' } : options);

/** A call's stream, with the provider default respected when it names no reasoning level, and a refusal for want of money told to `onRefusal`, the stream itself unchanged. */
const streamOf = (source, options, onRefusal) => watched(options.reasoningEffort === undefined ? asProviderDefault(source, { conversation: isConversation(options) }) : source, (message, refusal) => onRefusal?.({ sessionId: options.sessionId, message, refusal }));

// Chunks that are the model's output (the first one ends the wait for the reply), by the phase of the response they belong to.
// A Map, read with a string only: a chunk type like `constructor` or one that is not text is no output.
const PHASE = new Map([['reasoning-delta', 'reasoning'], ['text-delta', 'text'], ['tool-call-delta', 'toolArgs']]);
const ABORT = new Set(['ABORTED', 'AbortError', 'ABORT_ERR']);

/** A field read that may throw: its value, or undefined. */
const tryRead = (read) => { try { return read(); } catch { return undefined; } };

/**
 * How a finish chunk ended the call: { outcome, code } or undefined when normal.
 * A reason that cannot be read is an error; a failure code that cannot be read is none.
 */
function endOf(chunk) {
  let reason, kind;
  try { reason = chunk.reason; kind = typeof reason === 'string' ? reason : reason?.kind; } catch { return { outcome: 'error' }; }
  if (kind === 'error' || kind === 'aborted') return { outcome: kind, code: tryRead(() => reason?.failure?.code) };
  return undefined;
}

/** How a thrown value ended the call, read field by field: nothing it holds may replace the error itself. */
function thrownEnd(error, signal) {
  const code = tryRead(() => (typeof error?.code === 'string' ? error.code : undefined));
  const aborted = tryRead(() => signal?.aborted) || ABORT.has(code) || tryRead(() => error?.name) === 'AbortError';
  return aborted ? { outcome: 'aborted', code: code === 'ABORTED' ? code : undefined } : { outcome: 'error', code };
}

/**
 * Pass a stream through, telling `onUsage` once the call is over: the token
 * counts it reported, how long it took to its first output and to its end,
 * how much of the time between outputs went to thinking, text and tool
 * arguments (each gap is put down to the kind of output that ends it), and
 * whether it failed or was cut off (the failure's code only). A call that ends
 * normally without reporting usage is not counted; one that fails is, so the
 * failure rate sees it. A failing listener never touches the stream.
 *
 * `input()` tells how the request's input splits by class (lib/breakdown.js),
 * worked out only when asked, after the call: the request goes out as it came,
 * no sooner or later, and a count that fails leaves the call without one.
 */
async function* metered(source, options, onUsage, begin) {
  // Counted as running to its end: an update waits for it (lib/updates.js). `begin` is the count a
  // caller already opened, from the call's first step; a bare function opens one here.
  const done = typeof begin === 'function' ? begin() : begin?.end;
  const time = Date.now();
  let first;
  let last;
  const phases = { reasoning: 0, text: 0, toolArgs: 0 };
  let usage;
  let end;
  let finished = false;
  try {
    for await (const chunk of source) {
      // Watching only: whatever a chunk holds, reading it never stops the chunk from going on.
      try {
        const type = chunk?.type;
        const phase = typeof type === 'string' ? PHASE.get(type) : undefined;
        if (phase) {
          const now = Date.now();
          if (first === undefined) first = now; else phases[phase] += now - last;
          last = now;
        }
        if (type === 'usage' && chunk.usage) usage = chunk.usage;
        if (type === 'finish') { finished = true; end = endOf(chunk); }
      } catch { /* an unreadable chunk is passed on as it is, and not counted */ }
      yield chunk;
    }
  } catch (error) {
    finished = true;
    end = thrownEnd(error, tryRead(() => options.signal));
    throw error;
  } finally {
    done?.();
    // The consumer stopped reading before the call finished.
    if (!finished) end = { outcome: 'aborted' };
    if (onUsage && (usage || end)) {
      const now = Date.now();
      const timing = { firstMs: first === undefined ? undefined : first - time, totalMs: now - time, ...(first === undefined ? {} : { phases }), ...(end ?? {}) };
      const input = () => inputBreakdown(options);
      try { onUsage({ provider: options.provider, model: options.model, sessionId: options.sessionId, purpose: options.purpose, usage: usage ?? {}, time, timing, input }); } catch { /* counting is best effort */ }
    }
  }
}

function piProviderFor(site, models) {
  return createProvider({
    id: site.id,
    name: site.displayName,
    baseUrl: `${site.baseURL}/v1`,
    auth: {
      apiKey: {
        name: site.displayName,
        resolve: ({ credential }) => Promise.resolve({
          auth: credential?.key === undefined ? {} : { apiKey: credential.key },
          source: site.displayName,
        }),
      },
    },
    models,
    api: {
      'openai-completions': withProviderDefault(openAICompletionsApi()),
      'openai-responses': withProviderDefault(openAIResponsesApi()),
      'anthropic-messages': withProviderDefault(anthropicMessagesApi()),
    },
  });
}

export class ModelGoAdapter extends LlmAdapter {
  /** @param host - the plugin's site/credential/catalog services (see index.js). */
  constructor(host) { super(); this.host = host; this.bound = new Map(); }

  /**
   * The request path downsizes images, so the host's accounting must see the
   * same target. Answered from the route's current snapshot; before the first
   * call there is none, and the unscaled default applies.
   */
  imageRequestTarget(provider, model, image) {
    const inner = this.bound.get(provider)?.value.inner;
    try { if (inner) return inner.imageRequestTarget(provider, model, image); } catch { /* model left the list */ }
    return super.imageRequestTarget(provider, model, image);
  }

  providerInfo(provider) { return { id: provider, name: this.host.site(provider).displayName }; }
  providerRetryPolicy() { return this.host.retryPolicy(); }

  /**
   * One immutable snapshot: site, key, resolved models, and the inner adapter
   * built from them. Rebuilt only when one of those changes, so the inner
   * adapter keeps its own memoized state across the steps of a turn.
   */
  async bind(provider, signal) {
    const bound = this.host.capture(provider);
    const site = bound.site;
    const retryPolicy = this.host.retryPolicy();
    const streamIdleTimeoutMs = this.host.streamIdleTimeoutMs();
    const apiKey = await bound.requireApiKey();
    const resolved = await bound.models({ signal });
    const stamp = JSON.stringify([site, fingerprint(apiKey), resolved.stamp, streamIdleTimeoutMs, retryPolicy]);
    const cached = this.bound.get(provider);
    if (cached?.stamp === stamp) return cached.value;
    const profile = {
      provider: site.id,
      displayName: site.displayName,
      apiKeyEnv: bound.apiKeyRef,
      // The site's own headers, then the client header, which they cannot replace.
      headers: { ...site.headers, ...this.host.clientHeaders?.(site) },
      streamIdleTimeoutMs,
      ...imageProfileFields(resolved.maxRequestBytes),
      retryPolicy,
      configuredMaxTokens: new Map(resolved.items.filter((r) => r.pinnedMaxTokens).map((r) => [r.model.id, r.pinnedMaxTokens])),
      modelErrors: new Map(),
      piProvider: piProviderFor(site, resolved.items.map((r) => r.model)),
    };
    const profiles = new Map([[site.id, profile]]);
    const inner = new PiAiAdapter({
      profiles: () => profiles,
      resolveApiKey: async () => apiKey,
      auth: undefined,
      resolveAttachments: this.host.resolveAttachments,
      resolveImageAccess: this.host.resolveImageAccess,
      onReplayDegrade: ({ model: id, reason }) => this.host.logger?.warn?.(`modelgo: replay degraded for ${id}: ${reason}`),
    });
    const value = { inner, resolved };
    this.bound.set(provider, { stamp, value });
    return value;
  }

  async listModels(provider) {
    const bound = this.host.capture(provider);
    let resolved;
    // No key yet, or the site is unreachable: offer nothing rather than fail the picker.
    try { resolved = await bound.models(); } catch (error) { this.host.reportError(provider, error); return []; }
    // "New" and the discount beside a model, where the host shows them (lib/badges.js); never a reason to fail the list.
    let badges;
    try { badges = await this.host.badges?.(provider, resolved); } catch { badges = undefined; }
    // The user's choice of models narrows this list only; a hidden model still answers where it is in use.
    return this.host.present(provider, resolved.items.map(({ model }) => {
      const badge = badges?.get(model.id);
      return { provider, id: model.id, name: model.name, inputModalities: model.input, ...(badge ? { badge } : {}) };
    }));
  }

  async resolveModel(provider, model, signal) {
    const { inner } = await this.bind(provider, signal);
    return describe(await inner.resolveModel(provider, model, signal));
  }

  /** A call counts from its first step (reading the key and the models), so an update never starts in between. */
  opened() { return this.host.beginCall?.() ?? (() => {}); }

  async prepareCall(provider, model, signal) {
    // Preparing counts as a call of its own; its end starts the quiet time before an update.
    const done = this.opened();
    try {
      const { inner, resolved } = await this.bind(provider, signal);
      const prepared = await inner.prepareCall(provider, model, signal);
      const keepsNone = resolved.items.find((r) => r.model.id === model)?.vendorDefault;
      const stream = (asked) => {
        const options = withOwnDefault(asked, prepared.model, keepsNone);
        return metered(streamOf(prepared.stream(options), options, this.host.onRefusal), { provider, model, ...options }, this.host.onUsage, this.host.beginCall);
      };
      return { model: describe(prepared.model), stream };
    } finally { done(); }
  }

  async *stream(options) {
    const done = this.opened();
    try {
      const { inner, resolved } = await this.bind(options.provider, options.signal);
      if (!resolved.items.some((r) => r.model.id === options.model)) {
        throw new LlmError(`modelgo: "${options.provider}" offers no chat model "${options.model}"`, 'UNKNOWN_MODEL');
      }
      yield* metered(streamOf(inner.stream(options), options, this.host.onRefusal), options, this.host.onUsage, { end: done });
    } finally {
      // Always: also when the stream could not even be created (`metered` never ran). Ending twice does nothing.
      done();
    }
  }
}
