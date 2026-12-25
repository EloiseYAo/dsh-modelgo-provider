/**
 * Load index.js without a DSH install: the host packages it imports are
 * replaced by the few exports it uses, and `startPlugin` runs it on a minimal
 * context whose optional services the test chooses. The real host is covered by
 * scripts/smoke-e2e.mjs.
 */
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const STUBS = {
  '@deepseek-ai/schemastery': `
    const any = new Proxy(function () {}, { get: () => any, apply: () => any });
    export default any;`,
  '@deepseek-ai/dsh-llm': `
    export class LlmError extends Error { constructor(message, code, options) { super(message, options); this.code = code; } }
    export class LlmAdapter { imageRequestTarget() {} }
    export const RetryPolicySchema = {};
    export const attributionHeaders = () => ({ 'user-agent': 'deepseek-harness/' + (globalThis.mockDshVersion ?? '0.3.0-rc.3') + ' (+https://example.invalid)' + (globalThis.mockDshProfile ? ' dsh-profile/' + globalThis.mockDshProfile : '') });
    export const resolveImageAttachmentAccess = () => undefined;
    export const resolveRetryPolicy = (policy) => policy;`,
  '@deepseek-ai/dsh-credentials': 'export const credentialRef = (name) => name;',
  '@deepseek-ai/dsh-llm-pi-ai': 'export class PiAiAdapter { constructor(config) { this.config = config; } }',
  '@earendil-works/pi-ai': 'export const createProvider = (options) => options;',
  '@earendil-works/pi-ai/api/openai-completions.lazy': 'export const openAICompletionsApi = () => globalThis.mockWireApis?.completions ?? {};',
  '@earendil-works/pi-ai/api/openai-responses.lazy': 'export const openAIResponsesApi = () => globalThis.mockWireApis?.responses ?? {};',
  '@earendil-works/pi-ai/api/anthropic-messages.lazy': 'export const anthropicMessagesApi = () => globalThis.mockWireApis?.messages ?? {};',
};

registerHooks({
  resolve: (specifier, context, next) => (Object.hasOwn(STUBS, specifier)
    ? { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true }
    : next(specifier, context)),
});

const { apply } = await import('../../index.js');

const within = (dir, file) => { const rest = path.relative(dir, file); return rest !== '..' && !rest.startsWith(`..${path.sep}`) && !path.isAbsolute(rest); };
let ownHome;
/**
 * The plugin writes to DSH_HOME, or to ~/.dsh without one. Unless the test chose a
 * folder under the temporary directory, it gets one of its own here: a variable left
 * unset, or one that came from the developer's shell, must not lead to real files.
 */
function isolateDshHome() {
  const set = process.env.DSH_HOME;
  const temporary = [os.tmpdir(), fs.realpathSync(os.tmpdir())];
  if (set && path.isAbsolute(set) && temporary.some((dir) => within(dir, set)) && !within(path.join(os.homedir(), '.dsh'), set)) return;
  if (!ownHome) {
    ownHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-host-'));
    process.on('exit', () => fs.rmSync(ownHome, { recursive: true, force: true }));
  }
  process.env.DSH_HOME = ownHome;
}

/**
 * @param options.config - the plugin's configuration, as stored.
 * @param options.key - the key the credential service holds.
 * @param options.llm - further methods of DSH's model service.
 * @param options.services - which optional services exist: `tools`, `connection`, `settings`.
 */
export function startPlugin({ config = {}, key, services = ['tools', 'connection', 'settings'], extra = {}, llm = {} } = {}) {
  isolateDshHome();
  let stored = config;
  const listeners = new Map();
  const emitted = [];
  const warnings = [];
  const tools = new Map();
  const routes = new Map();
  const writes = [];
  let adapter;
  let discover;
  // What the plugin set up and how to undo it, as DSH runs it when it unloads the plugin.
  const disposers = [];
  const available = {
    credentials: { resolve: async () => (key ? { value: key } : undefined) },
    ...(services.includes('tools') ? { tools: { register: (tool) => { tools.set(tool.name, tool); return () => tools.delete(tool.name); } } } : {}),
    ...(services.includes('connection') ? { connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path); } } } } : {}),
    ...(services.includes('settings') ? { settings: { writable: true, mutate: async (ns, ops) => { writes.push({ ns, ops }); } } } : {}),
    // Host services a test adds as they are (`pluginManager`, `agents`, `hmr`).
    ...extra,
  };
  // The plugin's own entry: `options.config` is the configuration as written, for a test that sets it.
  const entry = { options: { id: 'modelgo' } };
  const ctx = {
    fiber: { entry },
    logger: { warn: (line) => warnings.push(String(line)), error: (line) => warnings.push(String(line)) },
    llm: {
      registerAdapter: (_routes, value) => { adapter = value; return Object.assign(() => {}, { replace() {} }); },
      registerConfigurableProviders: () => Object.assign(() => {}, { replace() {} }),
      registerModelDiscovery: (_ns, run) => { discover = run; return () => {}; },
      ...llm,
    },
    get: (name) => available[name],
    effect: (run) => { const undo = run(); if (typeof undo === 'function') disposers.push(undo); },
    on: (event, listener) => listeners.set(event, listener),
    emit: (...args) => emitted.push(args),
    inject: (names, run) => { if (names.every((name) => available[name])) run({ ...ctx, ...available }); },
  };
  apply(ctx, { get: () => stored });
  return {
    adapter, tools, routes, writes, emitted, warnings, entry,
    /** Settings' "fetch available models". */
    discover: (request = {}) => discover({ provider: 'modelgo', ...request }),
    /** A host event, as DSH sends it. */
    fire(event, ...args) { listeners.get(event)?.(...args); },
    /** DSH unloads the plugin (a live update removes it, or DSH stops): everything it set up is undone, newest first; settled once each undo is, as DSH waits for them. */
    dispose() { return Promise.all(disposers.splice(0).reverse().map((undo) => undo())); },
    configure(next) { stored = next; listeners.get('loader/volatile-update')(); },
    /** Call one settings-page endpoint the way the browser does. */
    async call(name, payload = {}) {
      const response = await routes.get(`/api/modelgo.${name}`).fetch(new Request(`http://dsh/api/modelgo.${name}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method: `modelgo.${name}`, payload }),
      }));
      const body = await response.json();
      return { ...body.result, raw: JSON.stringify(body) };
    },
  };
}
