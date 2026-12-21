import test, { mock as mocks } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLIENT_HEADER, KNOWN_ENTRIES, clientHeaders, clientValue, isModelGoGateway, readHost } from '../lib/client-id.js';
import { MOCK_KEY, startMockGateway } from '../scripts/mock-gateway.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-client-id-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const UA = 'deepseek-harness/0.3.0-rc.4 (+https://github.com/deepseek-ai/deepseek-harness)';
// What a value may look like: product/version, then an optional comment of dsh/<version> and a shipped entry.
const SHAPE = /^dsh-modelgo-provider\/[0-9A-Za-z.+-]+(?: \((?:dsh\/[0-9A-Za-z.+-]+(?:; [a-z-]+)?|[a-z-]+)\))?$/;

// ------------------------------------------------------------------ value
test('the value names the plugin, the DSH release and the shipped entry', () => {
  assert.equal(clientValue('0.7.0', `${UA} dsh-profile/desktop`), 'dsh-modelgo-provider/0.7.0 (dsh/0.3.0-rc.4; desktop)');
  assert.equal(clientValue('0.7.0', `${UA} dsh-profile/headless`), 'dsh-modelgo-provider/0.7.0 (dsh/0.3.0-rc.4; headless)');
  for (const entry of KNOWN_ENTRIES) assert.match(clientValue('0.7.0', `${UA} dsh-profile/${entry}`), SHAPE, entry);
});

test('a part that cannot be read is left out, not guessed', () => {
  // DSH before 0.2.2-rc.5 names no profile.
  assert.equal(clientValue('0.7.0', UA), 'dsh-modelgo-provider/0.7.0 (dsh/0.3.0-rc.4)');
  // A host that is not DSH, or no User-Agent at all.
  assert.equal(clientValue('0.7.0', 'something-else/1.0 dsh-profile/web'), 'dsh-modelgo-provider/0.7.0 (web)');
  assert.equal(clientValue('0.7.0', undefined), 'dsh-modelgo-provider/0.7.0');
  assert.equal(clientValue('0.7.0', ''), 'dsh-modelgo-provider/0.7.0');
  // A version that is not a plain token is dropped rather than sent.
  assert.equal(clientValue('0.7.0', 'deepseek-harness/0.3.0;evil (+x)'), 'dsh-modelgo-provider/0.7.0');
  assert.equal(clientValue(undefined, UA), 'dsh-modelgo-provider (dsh/0.3.0-rc.4)');
});

test('a profile the user named is never sent', () => {
  for (const name of ['howard', 'my%20web', 'acme-prod', 'Desktop', 'web2', '%2FUsers%2Fhoward']) {
    const value = clientValue('0.7.0', `${UA} dsh-profile/${name}`);
    assert.equal(value, 'dsh-modelgo-provider/0.7.0 (dsh/0.3.0-rc.4)', name);
    assert.equal(readHost(`${UA} dsh-profile/${name}`).entry, undefined, name);
  }
});

test('only a ModelGo gateway is a ModelGo gateway', () => {
  for (const url of ['https://api.modelgo.ai', 'https://api.modelgo.ai/v1', 'https://modelgo.ai', 'https://API.ModelGo.ai']) assert.equal(isModelGoGateway(url), true, url);
  for (const url of ['http://api.modelgo.ai', 'https://api.modelgo.ai.evil.example', 'https://evilmodelgo.ai', 'https://openrouter.ai/api',
    'http://127.0.0.1:8080', 'not a url', '', undefined]) assert.equal(isModelGoGateway(url), false, String(url));
  assert.deepEqual(clientHeaders({ baseURL: 'https://openrouter.ai/api' }, '0.7.0', UA), {});
  assert.deepEqual(Object.keys(clientHeaders({ baseURL: 'https://api.modelgo.ai' }, '0.7.0', UA)), [CLIENT_HEADER]);
});

// ------------------------------------------------------------------ on the wire
/**
 * Run the plugin against https://api.modelgo.ai with every request answered by
 * the local mock: the gateway, the web catalog and a CDN result link. Records
 * what each request carried.
 */
const asModelGo = (run, { siteHeaders } = {}) => async () => {
  const gateway = await startMockGateway();
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  const real = globalThis.fetch;
  const sent = [];
  const fake = mocks.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    sent.push({ host: url.host, path: url.pathname, headers: new Headers(init.headers) });
    const res = await real(`${gateway.origin}${url.pathname}${url.search}`, { ...init, dispatcher: undefined });
    // A result link the mock names on its own origin is served from a CDN host here.
    if (!(res.headers.get('content-type') ?? '').includes('json')) return res;
    const body = (await res.text()).replaceAll(`http://${new URL(gateway.origin).host}/files/`, 'https://cdn.example.com/files/');
    return new Response(body, { status: res.status, headers: res.headers });
  });
  try {
    const config = {
      sites: { modelgo: { baseURL: 'https://api.modelgo.ai', ...(siteHeaders ? { headers: siteHeaders } : {}) } },
      imageTool: { enabled: true, model: 'doubao-seedream-5.0-pro' },
    };
    await run({ plugin: startPlugin({ key: MOCK_KEY, config }), sent });
  } finally { fake.mock.restore(); gateway.close(); }
};
const signal = new AbortController().signal;

test('gateway requests carry the client header; the catalog and result links do not', asModelGo(async ({ plugin, sent }) => {
  await plugin.adapter.listModels('modelgo');
  await plugin.call('diagnose');
  await plugin.call('pricing');
  await plugin.tools.get('modelgo_generate_image').execute({ prompt: 'a cat', size: '1024x1024', n: 1 }, { signal });

  const gateway = sent.filter((s) => s.host === 'api.modelgo.ai');
  const routes = new Set(gateway.map((s) => s.path.replace(/\/models\/[^/]+\/endpoints$/, '/models/{id}/endpoints')));
  for (const route of ['/v1/models', '/v1/models/{id}/endpoints', '/v1/images/generations']) assert.ok(routes.has(route), `no ${route} request was made`);
  const expected = `dsh-modelgo-provider/${manifest.version} (dsh/0.3.0-rc.3)`;
  for (const s of gateway) assert.equal(s.headers.get(CLIENT_HEADER), expected, `${s.path} has no client header`);

  const catalog = sent.filter((s) => s.host === 'modelgo-web-api.modelgo.ai');
  const download = sent.filter((s) => s.host === 'cdn.example.com');
  assert.ok(catalog.length && download.length, 'the catalog and the result link were read');
  for (const s of [...catalog, ...download]) assert.equal(s.headers.get(CLIENT_HEADER), null, `${s.host}${s.path} got the client header`);
}));

test('conversations carry the client header, and site headers cannot replace it', asModelGo(async ({ plugin }) => {
  await plugin.adapter.listModels('modelgo');
  const { inner } = await plugin.adapter.bind('modelgo', signal);
  const headers = inner.config.profiles().get('modelgo').headers;
  assert.equal(headers[CLIENT_HEADER], `dsh-modelgo-provider/${manifest.version} (dsh/0.3.0-rc.3)`);
  assert.equal(headers['x-tenant'], 'acme', 'the site\'s own headers are still sent');
}, { siteHeaders: { 'x-tenant': 'acme', [CLIENT_HEADER]: 'spoofed' } }));

test('the client header holds nothing about the user, the key or the machine', asModelGo(async ({ plugin, sent }) => {
  await plugin.adapter.listModels('modelgo');
  await plugin.call('diagnose');
  const values = new Set(sent.map((s) => s.headers.get(CLIENT_HEADER)).filter(Boolean));
  assert.equal(values.size, 1);
  const [value] = values;
  assert.match(value, SHAPE);
  for (const secret of [MOCK_KEY, 'mgk_', os.userInfo().username, os.hostname(), home, os.homedir()]) {
    assert.ok(!value.includes(secret), `the header holds ${secret}`);
  }
}));

test('a site that is not ModelGo gets no client header at all', async () => {
  const gateway = await startMockGateway();
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  const seen = [];
  const real = globalThis.fetch;
  const fake = mocks.method(globalThis, 'fetch', (input, init = {}) => {
    seen.push(new Headers(init.headers).get(CLIENT_HEADER));
    return real(input, init);
  });
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: gateway.origin } }, imageTool: { enabled: true, model: 'gpt-image-2' } } });
    await plugin.adapter.listModels('modelgo');
    await plugin.call('diagnose');
    await plugin.call('pricing');
    await plugin.tools.get('modelgo_generate_image').execute({ prompt: 'a cat', size: '1024x1024', n: 1 }, { signal });
    const { inner } = await plugin.adapter.bind('modelgo', signal);
    assert.equal(inner.config.profiles().get('modelgo').headers[CLIENT_HEADER], undefined);
  } finally { fake.mock.restore(); gateway.close(); }
  assert.ok(seen.length >= 4, `expected several requests, saw ${seen.length}`);
  assert.deepEqual(seen.filter(Boolean), []);
});
