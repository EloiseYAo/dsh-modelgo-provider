/**
 * The calls behind the plugin's settings page, and the route that shows saved
 * images. They are mounted on DSH's own `/api` channel, which admits only the
 * signed-in owner of this DSH; nothing here listens by itself. A key value is
 * never part of an answer.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { diagnose } from './diagnose.js';
import { IMAGE_FILE, mediaTypeOf } from './images.js';
import { editPicker, isDefaultPicker, isShown, RECOMMENDED } from './picker.js';
import { redact } from './util.js';

export const PREFIX = 'modelgo.';

const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param host - what index.js supplies: `site()`, `picker()`, `imageTool()`, `toolsAvailable()`,
 *   `findKey(site)`, `requireKey(site)`, `catalog`, `modelsFor(site, key)`, `settings()`,
 *   `settingsNs`, `versions()`, `range`, `imagesDir`.
 */
export function createPanel(host) {
  const write = async (ops) => {
    const settings = host.settings();
    if (typeof settings?.mutate !== 'function') throw refuse('READ_ONLY', 'this DSH has no settings service');
    await settings.mutate(host.settingsNs, ops);
  };

  const listed = async (signal) => {
    const site = host.site();
    const { items } = await host.modelsFor(site, await host.requireKey(site), { signal });
    return { site, items };
  };

  return {
    /** Everything the model section draws. */
    async models(_payload, signal) {
      const picker = host.picker();
      const { site, items } = await listed(signal);
      return {
        models: items.map(({ model }) => ({
          id: model.id,
          // What the picker says without a custom name: the config file's name, else the id.
          defaultName: model.name,
          name: picker.names[model.id] ?? '',
          shown: isShown(picker, model.id),
          recommended: RECOMMENDED.includes(model.id),
          image: model.input.includes('image'),
          contextWindow: model.contextWindow,
        })),
        showNew: picker.showNew,
        untouched: isDefaultPicker(picker),
        pinned: site.models.length,
        writable: host.settings()?.writable !== false && typeof host.settings()?.mutate === 'function',
      };
    },

    /** Store which models are shown. `reset` forgets the choice altogether. */
    async saveModels(payload, signal) {
      const at = ['sites', host.site().id, 'picker'];
      if (payload?.reset === true) { await write([{ op: 'unset', path: at }]); return {}; }
      if (!Array.isArray(payload?.shown)) throw refuse('BAD_REQUEST', 'shown must be a list of model ids');
      const { items } = await listed(signal);
      await write([{ op: 'set', path: at, value: editPicker(host.picker(), payload, items.map(({ model }) => model.id)) }]);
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
        return { ...base, models: models.map((m) => m.id), unread };
      } catch (error) {
        // The switch must stay within reach: a tool that costs money can be turned off without the site.
        return { ...base, models: [], problem: { code: String(error?.code ?? 'FAILED'), message: redact(error?.message ?? error) } };
      }
    },

    async saveImage(payload) {
      const enabled = payload?.enabled === true;
      const model = typeof payload?.model === 'string' ? payload.model.trim() : '';
      if (enabled && !model) throw refuse('BAD_REQUEST', 'choose an image model first');
      await write([{ op: 'set', path: ['imageTool'], value: { enabled, ...(model ? { model } : {}) } }]);
      return {};
    },

    async diagnose(_payload, signal) {
      const site = host.site();
      return diagnose({
        site, key: await host.findKey(site), catalog: host.catalog, picker: host.picker(), signal,
        imageTool: { available: host.toolsAvailable(), ...host.imageTool() }, versions: host.versions(), range: host.range,
      });
    },
  };
}

/** One call as an exact route, in the envelope `ctx.connection.rpc.call()` speaks in the browser. */
function callRoute(name, handle) {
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
        result = { ok: true, value: await handle(envelope.payload, request.signal) };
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
        const data = await readFile(path.join(dir, name));
        return new Response(data, { headers: { ...headers, 'content-type': mediaTypeOf(name), 'cache-control': 'private, max-age=31536000, immutable' } });
      } catch {
        return new Response('not found', { status: 404, headers });
      }
    },
  };
}

export function panelRoutes(panel, imagesDir) {
  return [...Object.entries(panel).map(([name, handle]) => callRoute(name, handle)), imageRoute(imagesDir)];
}
