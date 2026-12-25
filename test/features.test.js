import test, { mock as mocks } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CATALOG, MOCK_KEY, samplePng, startMockGateway } from '../scripts/mock-gateway.mjs';
import { compareVersions, inRange, rangeBounds } from '../lib/diagnose.js';
import { createPanel } from '../lib/panel.js';
import { explainImageError, parseImageArgs, renderImageResult } from '../lib/image-tool.js';
import { IMAGE_FILE, imageProtocol, imageRequest, patientFetch, saveImages, sniffImage } from '../lib/images.js';
import { editPicker, isDefaultPicker, normalizePicker, presentModels } from '../lib/picker.js';
import { maskKey } from '../lib/util.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-features-'));
process.env.DSH_HOME = home;
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const TOOL = 'modelgo_generate_image';
const withMock = (options, run) => async () => {
  const mock = await startMockGateway(options);
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try { await run(mock); } finally { mock.close(); }
};
const usageFile = () => path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'usage-modelgo.jsonl');
const settle = () => new Promise((done) => setTimeout(done, 30));
/**
 * Wait until the usage file holds `n` whole lines: the plugin
 * writes in the background, and a fixed pause was too short on a slow CI runner (Node 22).
 */
const written = async (n) => {
  const until = Date.now() + 5000;
  for (;;) {
    let text = '';
    try { text = fs.readFileSync(usageFile(), 'utf8'); } catch { /* not yet */ }
    // Whole lines only: one still being written does not parse.
    if (text.split('\n').filter((l) => { try { JSON.parse(l); return true; } catch { return false; } }).length >= n) return;
    if (Date.now() > until) throw new Error(`the usage file did not reach ${n} line(s): ${JSON.stringify(text)}`);
    await new Promise((done) => setTimeout(done, 5));
  }
};

const at = (mock, extra = {}, rest = {}) => ({ sites: { modelgo: { baseURL: mock.origin, ...extra } }, ...rest });
const pickerOf = async (plugin) => (await plugin.adapter.listModels('modelgo')).map((m) => `${m.id}|${m.name}`);

// ------------------------------------------------------------------ models
test('with nothing stored the picker shows every chat model under its id, as before', withMock({ models: ['a', 'b', 'claude-c'] }, async (mock) => {
  for (const picker of [undefined, {}, { showNew: true, hidden: [], shown: [], names: {} }]) {
    const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, picker ? { picker } : {}) });
    assert.deepEqual(await plugin.adapter.listModels('modelgo'), ['a', 'b', 'claude-c'].map((id) => ({ provider: 'modelgo', id, name: id, inputModalities: ['text', 'image'] })));
  }
}));

test('the picker honors visibility and ignores legacy aliases', withMock({ models: ['a', 'b', 'c'] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, { picker: { hidden: ['b'], names: { c: 'My C' } } }) });
  assert.deepEqual(await pickerOf(plugin), ['a|a', 'c|c']);
  const models = (await plugin.call('models')).value.models;
  assert.ok(models.every((m) => m.defaultName === m.id && !Object.hasOwn(m, 'name')));
  const { resolved } = await plugin.adapter.bind('modelgo');
  assert.deepEqual(resolved.items.map((r) => `${r.model.id}|${r.model.name}`), ['a|a', 'b|b', 'c|c'], 'a hidden model is still served where it is in use');
}));

test('a model the site adds later is shown, or waits, as the user chose', () => {
  const rows = ['a', 'b', 'new'].map((id) => ({ id, name: id }));
  const shown = (picker) => presentModels(normalizePicker(picker), rows).map((r) => r.id);
  assert.deepEqual(shown(editPicker(normalizePicker(), { changes: { b: false } }, ['a', 'b'])), ['a', 'new']);
  assert.deepEqual(shown(editPicker(normalizePicker(), { showNew: false, changes: { b: false } }, ['a', 'b'])), ['a']);
});

test('choices for a model that is not listed right now are kept', () => {
  const before = normalizePicker({ hidden: ['gone', 'b'], names: { gone: 'Old', a: 'A' } });
  assert.deepEqual(editPicker(before, { changes: { b: true, gone: true } }, ['a', 'b']), { showNew: true, hidden: ['gone'], shown: [], names: { gone: 'Old', a: 'A' }, turnedOn: ['b'] }, 'which models are unlisted is not known here, so a model turned on is remembered');
  assert.equal(isDefaultPicker(normalizePicker()), true);
  assert.equal(isDefaultPicker(before), false);
  assert.equal(isDefaultPicker(normalizePicker({ names: { a: 'Old' }, turnedOn: [] })), true);
});

test('the models list in the config file still decides what is served; the page only narrows it', withMock({ models: ['a', 'b', 'c'] }, async (mock) => {
  const models = [{ id: 'a', name: 'From file' }, { id: 'b' }];
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, { models, picker: { hidden: ['b'] } }) });
  assert.deepEqual(await pickerOf(plugin), ['a|From file']);
  const { value } = await plugin.call('models');
  assert.equal(value.pinned, 2);
  assert.deepEqual(value.models.map((m) => [m.id, m.defaultName, m.shown]), [['a', 'From file', true], ['b', 'b', false]]);
  await plugin.call('saveModels', { changes: { b: true } });
  assert.deepEqual(plugin.writes[0].ops.map((op) => op.path), [['sites', 'modelgo', 'picker']], 'nothing else in the configuration is written');
}));

test('model rows describe the inputs resolved for the chat picker, including overrides', withMock({
  models: ['a', 'b', 'c'], listing: { a: { input_modalities: ['text'] }, b: { input_modalities: ['text', 'image'] } },
}, async (mock) => {
  const models = [{ id: 'a' }, { id: 'b' }, { id: 'c', input: ['image'] }];
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, { models }) });
  const { value } = await plugin.call('models');
  assert.deepEqual(value.models.map((m) => [m.id, m.text, m.image]), [['a', true, false], ['b', true, true], ['c', false, true]]);
}));

test('saving stores the choice, reset removes it, and the picker is told', withMock({ models: ['a', 'b'] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.equal((await plugin.call('saveModels', { changes: { a: false } })).ok, true);
  assert.deepEqual(plugin.writes[0], { ns: 'modelgo', ops: [{ op: 'set', path: ['sites', 'modelgo', 'picker'], value: { showNew: true, hidden: ['a'], shown: [], turnedOn: [] } }] });
  plugin.configure(at(mock, { picker: plugin.writes[0].ops[0].value }));
  assert.ok(plugin.emitted.some(([event]) => event === 'llm/models-updated'));
  assert.deepEqual(await pickerOf(plugin), ['b|b']);
  await plugin.call('saveModels', { reset: true });
  assert.deepEqual(plugin.writes[1].ops, [{ op: 'unset', path: ['sites', 'modelgo', 'picker'] }]);
  for (const bad of [{}, { shown: ['b'], names: {}, showNew: true }, { changes: { a: 'no' } }, { changes: ['a'] }, { names: { a: 'Alias' } }, { showNew: 'x' }]) assert.equal((await plugin.call('saveModels', bad)).ok, false, JSON.stringify(bad));
  assert.equal(plugin.writes.length, 2, 'a whole list, as 0.10.0 pages send it, is refused: it cannot say what was changed');
}));

// --------------------------------------------------------------- self-check
const RANGE = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.dsh;

test('the version check agrees with the declared range', () => {
  for (const version of ['0.2.1-rc.1', '0.2.1', '0.2.2-rc.5', '0.2.3-alpha.4', '0.3.0-rc.3', '0.3.9', '0.4.0-alpha.1', '0.4.0', '0.4.9']) assert.equal(inRange(version, RANGE), true, version);
  for (const version of ['0.2.0', '0.2.1-alpha.5', '0.5.0-alpha.1', '0.5.0', '1.0.0']) assert.equal(inRange(version, RANGE), false, version);
  assert.ok(compareVersions('0.3.0-rc.10', '0.3.0-rc.9') > 0);
  assert.deepEqual(rangeBounds(RANGE), { from: '0.2.1-rc.1', below: '0.5.0' });
});

const statuses = (value) => Object.fromEntries(value.checks.map((c) => [c.id, `${c.status} ${c.code}`]));

test('the self-check passes on a working setup, with free reads only', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const { value } = await plugin.call('diagnose');
  assert.deepEqual(statuses(value), { dsh: 'ok OK', site: 'ok OK', key: 'ok OK', models: 'ok OK', protocols: 'ok OK', image: 'off OFF' });
  assert.ok(mock.seen.length > 0 && mock.seen.every((s) => s.method === 'GET' && s.route.startsWith('/v1/models')));
}));

test('each failure is told apart', withMock({ models: ['a'] }, async (mock) => {
  const check = async (options) => statuses((await startPlugin(options).call('diagnose')).value);
  const missing = await check({ config: at(mock) });
  assert.equal(missing.site, 'ok OK', 'the site can be reached without a key');
  assert.equal(missing.key, 'fail MISSING_CREDENTIAL');
  assert.equal(missing.models, 'skip NEEDS_KEY');
  assert.equal((await check({ key: 'mgk_wrong_key_00001', config: at(mock) })).key, 'fail REJECTED');
  assert.equal((await check({ key: 'sk-other-vendor', config: at(mock) })).key, 'fail NOT_MODELGO');
  const offline = await check({ key: MOCK_KEY, config: at({ origin: 'http://127.0.0.1:9' }) });
  assert.equal(offline.site, 'fail UNREACHABLE');
  assert.equal(offline.key, 'skip UNVERIFIED', 'a key is not called wrong when nobody could be asked');
  assert.equal((await check({ key: MOCK_KEY, config: at(mock, { picker: { hidden: ['a'] } }) })).models, 'warn ALL_HIDDEN');
  assert.equal((await check({ key: MOCK_KEY, config: at(mock, { models: [{ id: 'a' }, { id: 'left' }] }) })).models, 'warn PINNED_MISSING');
  assert.equal((await check({ key: MOCK_KEY, config: at(mock, {}, { imageTool: { enabled: true, model: 'left' } }) })).image, 'fail MODEL_GONE');
  globalThis.mockDshVersion = '0.5.0';
  try { assert.equal((await check({ key: MOCK_KEY, config: at(mock) })).dsh, 'fail UNSUPPORTED'); } finally { delete globalThis.mockDshVersion; }
}));

test('the page is told where the console is: overview, API keys and bill, by language', async () => {
  const { value } = await startPlugin({ config: at({ origin: 'http://127.0.0.1:9' }) }).call('links');
  assert.match(value.zh.console, /^https:\/\/console\.modelgo\.ai\/dashboard\?lang=zh&utm_source=dsh-market&utm_medium=sponsorship&utm_content=plugin_console/);
  assert.match(value.en.heroKey, /^https:\/\/console\.modelgo\.ai\/api-keys\?lang=en&/);
  assert.match(value.zh.billing, /^https:\/\/console\.modelgo\.ai\/billing\?lang=zh&/);
});

test('without a key the error says where to create one: the API keys page of the console', async () => {
  const plugin = startPlugin({ config: at({ origin: 'http://127.0.0.1:9' }) });
  await assert.rejects(() => plugin.adapter.bind('modelgo'), /create one at https:\/\/console\.modelgo\.ai\/api-keys\?/);
});

test('the page is told which credential the site reads its key from', async () => {
  assert.deepEqual((await startPlugin({ config: {} }).call('keyRef')).value, { ref: 'MODELGO_API_KEY' });
  assert.deepEqual((await startPlugin({ config: { sites: { modelgo: { apiKeyEnv: 'TEAM_MODELGO_KEY' } } } }).call('keyRef')).value, { ref: 'TEAM_MODELGO_KEY' });
});

test('the top of the page sees the key in use masked, or that there is none', async () => {
  const set = await startPlugin({ key: MOCK_KEY, config: at({ origin: 'http://127.0.0.1:9' }) }).call('account');
  assert.deepEqual(set.value.key, { set: true, masked: 'mgk_sm…0001', source: 'dsh' });
  assert.ok(!set.raw.includes(MOCK_KEY) && !set.raw.includes('smoke_test'), 'never the key itself');
  const none = await startPlugin({ config: at({ origin: 'http://127.0.0.1:9' }) }).call('account');
  assert.deepEqual(none.value, { key: { set: false } });
  const broken = await startPlugin({ key: 'mgk_bad key with spaces', config: at({ origin: 'http://127.0.0.1:9' }) }).call('account');
  assert.deepEqual(broken.value, { key: { set: true, problem: 'INVALID_CREDENTIAL' } });
  assert.equal(maskKey('sk-mg-0123456789a3f9'), 'sk-m…a3f9');
  assert.equal(maskKey('short'), '…', 'too short to show any of it');
  assert.equal(maskKey(''), '');
});

test('the report never holds the key, a header value or a password in the address', async () => {
  // A site that repeats everything it was sent, and a key of a shape no pattern knows.
  const http = await import('node:http');
  const echo = http.createServer((req, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: `bad ${req.headers.authorization} ${req.headers['x-tenant']}` } })); });
  await new Promise((done) => echo.listen(0, '127.0.0.1', done));
  try {
    const origin = `http://127.0.0.1:${echo.address().port}`;
    for (const key of ['mgk_secret_value_1234', 'odd.secret/value']) {
      const plugin = startPlugin({ key, config: at({ origin }, { headers: { 'x-tenant': 'tenant-secret' } }) });
      const { value, raw } = await plugin.call('diagnose');
      assert.equal(statuses(value).site, 'fail SERVER');
      assert.match(value.text, /plugin: \d/);
      for (const secret of [key, 'tenant-secret']) assert.ok(!raw.includes(secret), secret);
    }
    const plugin = startPlugin({ key: MOCK_KEY, config: at({ origin: origin.replace('//', '//user:hunter2@') }) });
    assert.ok(!(await plugin.call('diagnose')).raw.includes('hunter2'));
  } finally { echo.close(); }
});

test('a passing report holds no key either', withMock({}, async (mock) => {
  const { value, raw } = await startPlugin({ key: MOCK_KEY, config: at(mock) }).call('diagnose');
  assert.ok(!raw.includes(MOCK_KEY) && !/mgk_/.test(value.text));
  assert.match(value.text, /\[ok\] models OK listed=\d+ chat=2 shown=2/);
}));

// --------------------------------------------------------------- image tool
test('the image tool is off by default and registers nothing until it is on with a model', withMock({}, async (mock) => {
  for (const imageTool of [undefined, {}, { enabled: false, model: 'gpt-image-2' }, { enabled: true }]) {
    assert.equal(startPlugin({ key: MOCK_KEY, config: at(mock, {}, { imageTool }) }).tools.size, 0, JSON.stringify(imageTool));
  }
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  plugin.configure(at(mock, {}, { imageTool: { enabled: true, model: 'gpt-image-2' } }));
  assert.deepEqual([...plugin.tools.keys()], [TOOL]);
  assert.match(plugin.tools.get(TOOL).description, /gpt-image-2.*costs the user money/);
  plugin.configure(at(mock, {}, { imageTool: { enabled: false, model: 'gpt-image-2' } }));
  assert.equal(plugin.tools.size, 0);
}));

test('a host without tools or without extra routes still runs the rest', withMock({}, async (mock) => {
  const config = at(mock, {}, { imageTool: { enabled: true, model: 'gpt-image-2' } });
  const bare = startPlugin({ key: MOCK_KEY, config, services: [] });
  assert.equal(bare.routes.size, 0);
  assert.deepEqual(await pickerOf(bare), ['gpt-5|gpt-5', 'claude-sonnet-5|claude-sonnet-5']);
  const noTools = startPlugin({ key: MOCK_KEY, config, services: ['connection'] });
  assert.equal((await noTools.call('image')).value.available, false);
  assert.equal((await noTools.call('models')).value.writable, false);
  assert.equal((await noTools.call('saveModels', { reset: true })).error.code, 'modelgo/READ_ONLY');
  assert.ok(!(await noTools.call('diagnose')).value.checks.some((c) => c.id === 'image'));
}));

test('only models on a protocol the plugin speaks are offered for images', withMock({}, async (mock) => {
  const { value } = await startPlugin({ key: MOCK_KEY, config: at(mock) }).call('image');
  assert.deepEqual(value.models, ['gpt-image-2', 'doubao-seedream-5.0-pro', 'unified-image-demo', 'gemini-3-pro-image']);
  assert.equal(value.enabled, false);
  assert.equal(value.model, '', 'nothing is chosen for the user');
  assert.equal(value.defaultModel, 'gpt-image-2');
}));

test('the default image model stays what it was before Gemini was offered, unless Gemini is all there is', async () => {
  const defaultOf = async (models) => (await createPanel({
    site: () => ({ id: 'modelgo' }), requireKey: async () => 'k', toolsAvailable: () => true, imageTool: () => ({ enabled: false }), imagesDir: '/images',
    catalog: { imageModels: async () => ({ models, unread: 0 }) },
  }).image()).defaultModel;
  const gemini = { id: 'gemini-3-pro-image', protocol: 'gemini_generate_content_managed' };
  assert.equal(await defaultOf([gemini, { id: 'gpt-image-2', protocol: 'openai_images' }]), 'gpt-image-2');
  assert.equal(await defaultOf([gemini]), 'gemini-3-pro-image');
  assert.equal(await defaultOf([]), undefined);
});

test('the image settings can still be read, and so switched off, when the site refuses the key', withMock({}, async (mock) => {
  const { value } = await startPlugin({ key: 'mgk_not_the_right_one', config: at(mock, {}, { imageTool: { enabled: true, model: 'gpt-image-2' } }) }).call('image');
  assert.equal(value.enabled, true);
  assert.equal(value.problem.code, 'AUTH');
  assert.ok(!JSON.stringify(value).includes('mgk_not_the_right_one'));
}));

test('switching on needs a model', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.equal((await plugin.call('saveImage', { enabled: true })).ok, false);
  await plugin.call('saveImage', { enabled: true, model: 'gpt-image-2' });
  assert.deepEqual(plugin.writes.map((w) => w.ops), [[{ op: 'set', path: ['imageTool'], value: { enabled: true, model: 'gpt-image-2' } }]]);
}));

const signal = new AbortController().signal;
const draw = (mock, model, args) => {
  const tool = startPlugin({ key: MOCK_KEY, config: at(mock, {}, { imageTool: { enabled: true, model } }) }).tools.get(TOOL);
  return tool.execute(args, { signal }).then((value) => ({ value, content: tool.output.render(args, value) }));
};

test('images are generated on the protocol the site offers and saved', withMock({}, async (mock) => {
  const cases = [
    { model: 'gpt-image-2', route: '/v1/images/generations', sent: { model: 'gpt-image-2', prompt: 'a cat', size: '1024x1024' } },
    { model: 'unified-image-demo', route: '/v1/modelgo/images', sent: { model: 'unified-image-demo', prompt: 'a cat', size: '1024x1024', response_format: 'b64_json' } },
    { model: 'doubao-seedream-5.0-pro', route: '/v1/images/generations', sent: { model: 'doubao-seedream-5.0-pro', prompt: 'a cat', size: '1024x1024' } },
  ];
  for (const c of cases) {
    mock.seen.length = 0;
    const { value, content } = await draw(mock, c.model, { prompt: ' a cat ', size: '1024x1024', n: 1 });
    const post = mock.seen.filter((s) => s.method === 'POST');
    assert.deepEqual(post.map((s) => [s.route, s.key]), [[c.route, MOCK_KEY]], c.model);
    assert.deepEqual(post[0].body, c.sent);
    assert.equal(value.images.length, 1);
    const [saved] = value.images;
    assert.ok(saved.path.startsWith(path.join(home, 'plugin-data')) && IMAGE_FILE.test(path.basename(saved.path)));
    assert.deepEqual([saved.width, saved.height, saved.mediaType], [768, 512, 'image/png']);
    assert.deepEqual(fs.readFileSync(saved.path), samplePng());
    assert.equal(fs.statSync(saved.path).mode & 0o777, 0o600);
    assert.ok(content.every((block) => block.type === 'text'), 'no image block enters the conversation');
    assert.ok(content[0].text.includes(saved.path));
  }
  assert.equal(mock.seen.find((s) => s.download).authorization, undefined, 'a result link is fetched without the key');
}));

test('a refused parameter names what is allowed; a failed request never repeats the key', withMock({}, async (mock) => {
  await assert.rejects(draw(mock, 'unified-image-demo', { prompt: 'x', size: '9x9' }), /charged nothing\. size: .*allowed: 1024x1024/);
  mock.seen.length = 0;
  await assert.rejects(draw(mock, 'gpt-image-2', { prompt: 'x', aspect_ratio: '16:9' }), /does not take aspect_ratio.*Nothing was sent/);
  await assert.rejects(draw(mock, 'gpt-5', { prompt: 'x' }), /does not currently offer.*Nothing was sent/);
  assert.equal(mock.seen.filter((s) => s.method === 'POST').length, 0);
  const tool = startPlugin({ key: 'mgk_wrong_key_00001', config: at(mock, {}, { imageTool: { enabled: true, model: 'gpt-image-2' } }) }).tools.get(TOOL);
  await assert.rejects(tool.execute({ prompt: 'x' }, { signal }), (error) => !/wrong_key/.test(error.message));
}));

test('image arguments, requests and error wording', () => {
  assert.deepEqual(parseImageArgs({ prompt: 'x', size: '', n: 2 }), { prompt: 'x', n: 2 });
  for (const bad of [{}, { prompt: ' ' }, { prompt: 'x', n: 5 }, { prompt: 'x', n: '2' }, { prompt: 'x', seed: 1 }]) assert.throws(() => parseImageArgs(bad));
  assert.equal(imageProtocol(['openai_images', 'modelgo_images']), 'modelgo_images');
  assert.equal(imageProtocol(['gemini_generate_content_managed']), 'gemini_generate_content_managed');
  assert.equal('n' in imageRequest('openai_images', 'm', { prompt: 'x', n: 1 }), false);
  const say = (error) => explainImageError(error, { model: 'm', protocol: 'openai_images' });
  assert.match(say({ status: 402, code: 'HTTP' }), /refused to charge.*HTTP 402/);
  assert.match(say({ status: 403, code: 'AUTH' }), /may not use "m"/);
  assert.match(say({ code: 'TIMEOUT' }), /may still have been generated and charged/);
  assert.match(say({ code: 'SERVER', status: 504 }), /may still have been charged. Do not call again/);
});

test('how long to wait for the answer is set per request, through the process-wide dispatcher', async () => {
  const server = http.createServer((_req, res) => setTimeout(() => res.end('{}'), 1500));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await patientFetch(30_000)(url, { method: 'POST', body: 'x' })).status, 200);
    // A limit that takes effect when short is the one that takes effect when long.
    await assert.rejects(patientFetch(200)(url), (error) => error.cause?.code === 'UND_ERR_HEADERS_TIMEOUT');
    const slot = [2, 1].map((n) => Symbol.for(`undici.globalDispatcher.${n}`)).find((key) => globalThis[key]);
    const before = globalThis[slot];
    const through = [];
    globalThis[slot] = { dispatch: (options, handler) => { through.push(options.origin); return before.dispatch(options, handler); } };
    try { await patientFetch(30_000)(url); } finally { globalThis[slot] = before; }
    // Its own request only: a price read an earlier test left behind may be tried again meanwhile.
    assert.deepEqual(through.map(String).filter((origin) => origin === url), [url], 'a proxy installed there is used');
  } finally { server.closeAllConnections(); server.close(); }
});

test('the size of every image type is read from the file', () => {
  const bytes = (...parts) => Buffer.concat([...parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))), Buffer.alloc(16)]);
  const sizes = {
    // A thumbnail segment first, then a Huffman table, then the progressive frame header.
    'image/jpeg': bytes([0xff, 0xd8, 0xff, 0xe1, 0, 6, 0xff, 0xc0, 1, 1, 0xff, 0xc4, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 3, 0x40, 4, 0xe0, 1]),
    'image/gif': bytes('GIF89a', [0xe0, 4, 0x40, 3]),
    'image/webp': bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0, 0, 0, 0, 0xdf, 4, 0, 0x3f, 3, 0]),
  };
  for (const [mediaType, data] of Object.entries(sizes)) {
    const { width, height, ...kind } = sniffImage(data);
    assert.deepEqual([kind.mediaType, width, height], [mediaType, 1248, 832]);
  }
  assert.deepEqual(sniffImage(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8L', [0, 0, 0, 0, 0x2f, 0xdf, 0xc4, 0xcf, 0])).width, 1248);
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0xff, 0xff, 0, 0, 0, 0, 0, 0])).width, undefined, 'a damaged file is kept, without a size');
});

test('the model is told that the page shows the picture', () => {
  const text = renderImageResult({ model: 'm', images: [{ path: '/x/a.jpg', bytes: 2048, width: 10, height: 20 }] });
  assert.match(text, /^- \/x\/a\.jpg \(10x20, 2 KB\)$/m);
  assert.match(text, /do not embed them in Markdown/);
});

test('the image route serves only this plugin\'s own files', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const dir = path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'images');
  const [saved] = await saveImages(dir, [{ data: samplePng(), ...sniffImage(samplePng()) }]);
  const get = (name) => plugin.routes.get('/api/modelgo.file').fetch(new Request(`http://dsh/api/modelgo.file?name=${encodeURIComponent(name)}`));
  const ok = await get(path.basename(saved.path));
  assert.deepEqual([ok.status, ok.headers.get('content-type')], [200, 'image/png']);
  for (const name of ['', '../models-modelgo.json', `../images/${path.basename(saved.path)}`, 'other.png', 'modelgo-20260101-000000-abcdef-1.png']) assert.equal((await get(name)).status, 404, name);
}));

test('a settings call without a JSON body or with another method name is refused', withMock({}, async (mock) => {
  const route = startPlugin({ key: MOCK_KEY, config: at(mock) }).routes.get('/api/modelgo.saveImage');
  const post = (type, body) => route.fetch(new Request('http://dsh/api/modelgo.saveImage', { method: 'POST', headers: { 'content-type': type }, body }));
  assert.equal((await post('text/plain', '{}')).status, 415);
  assert.equal((await post('application/json', '{"type":"client-request","rpcId":"1","method":"modelgo.models"}')).status, 400);
}));

// ------------------------------------------------------------------ prices
const costOf = async (plugin, id) => (await plugin.adapter.bind('modelgo')).resolved.items.find((r) => r.model.id === id).model.cost;

test('models carry the site\'s list price once the catalog is read, and the catalog never gets the key', withMock({ models: ['gpt-5', 'long-context-demo', 'not-in-catalog'] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const first = await costOf(plugin, 'gpt-5');
  assert.deepEqual(first, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, 'a chat never waits for the price list');
  const answer = await plugin.call('pricing');
  assert.equal(answer.ok, true);
  assert.equal(answer.value.currency, 'USD');
  assert.deepEqual(Object.keys(answer.value.prices), ['gpt-5', 'long-context-demo']);
  assert.deepEqual(answer.value.unpriced, [{ id: 'not-in-catalog', reason: 'unlisted' }]);
  // Models this key is not served (another key used them before) keep a price for estimates only.
  assert.deepEqual(Object.keys(answer.value.others).sort(), ['claude-sonnet-5', 'peak-demo']);
  assert.equal(answer.value.url, `${mock.origin}/api/v1/catalog/models`);
  assert.deepEqual(answer.value.source, { kind: 'custom', host: new URL(mock.origin).host }, 'a catalog other than the website\'s is named by its host');
  // The mock catalog sets no cache-write price: a write is estimated at the input price, never as free.
  assert.deepEqual(await costOf(plugin, 'gpt-5'), { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 });
  assert.deepEqual((await costOf(plugin, 'long-context-demo')).tiers, [{ inputTokensAbove: 127_999, input: 4, output: 16, cacheRead: 0.4, cacheWrite: 4 }]);
  assert.deepEqual(await costOf(plugin, 'not-in-catalog'), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const rows = (await plugin.call('models')).value.models;
  assert.equal(rows.find((m) => m.id === 'gpt-5').price.output, 10);
  assert.equal(rows.find((m) => m.id === 'not-in-catalog').price, undefined);
  const catalogCalls = mock.seen.filter((s) => s.catalog);
  assert.ok(catalogCalls.length > 0 && catalogCalls.every((s) => s.authorization === undefined));
  assert.doesNotMatch(answer.raw, /mgk_/);
}));

test('with the catalog out of reach, the usage page and the session tab say so, not that a model has no price', withMock({ catalog: null }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 5 } });
  const usage = (await plugin.call('usage', { range: 'today' })).value;
  assert.deepEqual([usage.catalog, usage.total.calls], ['unavailable', 1]);
  assert.equal((await plugin.call('sessionUsage', { sessionId: 'sess-1' })).value.catalog, 'unavailable');
}));

test('an unreachable catalog costs nothing but the estimate', withMock({ catalog: null }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.deepEqual(await pickerOf(plugin), ['gpt-5|gpt-5', 'claude-sonnet-5|claude-sonnet-5']);
  const answer = await plugin.call('pricing');
  assert.equal(answer.ok, true);
  assert.equal(answer.value.problem.code, 'SERVER');
  assert.deepEqual(answer.value.problem, { code: 'SERVER', status: 503, source: { kind: 'custom', host: new URL(mock.origin).host } });
  assert.doesNotMatch(answer.raw, /api\/v1\/catalog/, 'the catalog address never reaches the page');
  assert.deepEqual(await costOf(plugin, 'gpt-5'), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
}));

test('with estimates switched off the catalog is never asked', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, {}, { pricing: { enabled: false } }) });
  await plugin.adapter.listModels('modelgo');
  assert.deepEqual((await plugin.call('pricing')).value, { enabled: false });
  assert.equal(mock.seen.filter((s) => s.catalog).length, 0);
}));

test('prices are listed before a key is saved', withMock({}, async (mock) => {
  const plugin = startPlugin({ config: at(mock) });
  const { value } = await plugin.call('pricing');
  assert.equal(value.keyed, false);
  assert.deepEqual(Object.keys(value.prices), ['gpt-5', 'claude-sonnet-5', 'long-context-demo', 'peak-demo']);
}));

test('a model list that cannot be read is told apart from a missing key', withMock({}, async (mock) => {
  const refused = (await startPlugin({ key: 'mgk_wrong_key_000000001', config: at(mock) }).call('pricing')).value;
  assert.deepEqual([refused.keyed, refused.listFailed], [false, true]);
  const keyless = (await startPlugin({ config: at(mock) }).call('pricing')).value;
  assert.deepEqual([keyless.keyed, keyless.listFailed], [false, undefined]);
}));

const HIDDEN_FLASH = {
  ...CATALOG[0], id: 'cat-deepseek-v4.1-flash', model_id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', display_name: 'DeepSeek V4.1 Flash',
  pricing: { input_per_1m: '0.0672', output_per_1m: '0.2687', cache_read_per_1m: '0.0013', currency: 'USD', mode: 'token', per_call_price: '0' },
  promotion: { original_input_per_1m: '0.1493', original_output_per_1m: '0.597', discount_label: '限时45折', discount_label_en: '55% OFF' },
  is_new: true, released_at: '2026-12-20', coding_tools: ['claude-code', 'codex'],
};

test('a model the website keeps off its list but serves to coding tools gets its price, and is not announced or compared', withMock({ models: ['gpt-5', 'deepseek-v4.1-flash'], hidden: [HIDDEN_FLASH] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const { value } = await plugin.call('pricing');
  assert.deepEqual(value.prices['deepseek-v4.1-flash'], { currency: 'USD', input: 0.0672, output: 0.2687, cacheRead: 0.0013, cacheWrite: 0.0672, cacheWriteAssumed: true });
  assert.equal(value.official.models['deepseek-v4.1-flash'], undefined, 'no official price to compare it with');
  // When it was read and until when the page may use it.
  assert.deepEqual(value.hidden.ids, ['deepseek-v4.1-flash']);
  assert.ok(Number.isFinite(value.hidden.at) && value.hidden.expiresAt === value.hidden.at + 24 * 3600_000);
  assert.equal(value.official.models['gpt-5'].from, 'catalog', 'a listed model keeps its own');
  assert.deepEqual(await costOf(plugin, 'deepseek-v4.1-flash'), { input: 0.0672, output: 0.2687, cacheRead: 0.0013, cacheWrite: 0.0672 });
  const rows = (await plugin.call('models')).value.models;
  assert.equal(rows.find((m) => m.id === 'deepseek-v4.1-flash').price.input, 0.0672, 'listed with its price where it can be picked');
  const news = (await plugin.call('newModels')).value;
  assert.ok(!news.models.some((m) => m.id === 'deepseek-v4.1-flash') && !news.recent.some((m) => m.id === 'deepseek-v4.1-flash'), 'never shown as new');
  assert.ok(mock.seen.filter((s) => s.catalog).every((s) => s.authorization === undefined));
  assert.ok(mock.seen.some((s) => s.hidden), 'the coding-tool read was made');
  // Without a key the plugin lists the catalog's own models, not the hidden ones.
  const keyless = (await startPlugin({ config: at(mock) }).call('pricing')).value;
  assert.equal(keyless.prices['deepseek-v4.1-flash'], undefined);
  // A call with it is priced on the usage page, and not counted against official prices.
  await plugin.call('pricing');
  await chatOnce(plugin, { model: 'deepseek-v4.1-flash', sessionId: 'sess-h', usage: { inputTokens: 3400, outputTokens: 260, cacheReadTokens: 40000, cacheWriteTokens: 0 } });
  await written(1);
  const usage = (await plugin.call('usage', { range: 'today' })).value;
  assert.equal(usage.total.unpriced, 0);
  assert.ok(Math.abs(usage.total.cost - (3400 * 0.0672 + 40000 * 0.0013 + 260 * 0.2687) / 1e6) < 1e-9, 'priced at its own rate');
  assert.deepEqual([usage.vsOfficial.calls, usage.vsOfficial.uncounted], [0, 1]);
  // Called new and discounted by its hidden entry, it still gets no label in the picker and no struck-out price.
  const picked = (await plugin.adapter.listModels('modelgo')).find((m) => m.id === 'deepseek-v4.1-flash');
  assert.ok(picked, 'it can be picked');
  assert.equal('badge' in picked, false, 'never "New", never a discount');
  assert.equal(value.official.models['deepseek-v4.1-flash']?.discount, undefined);
}));

test('a failed read for hidden models leaves the public list working', withMock({ models: ['gpt-5', 'deepseek-v4.1-flash'], hidden: null }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const { value } = await plugin.call('pricing');
  assert.equal(value.problem, undefined);
  assert.equal(value.prices['gpt-5'].input, 1.25);
  assert.deepEqual(value.unpriced, [{ id: 'deepseek-v4.1-flash', reason: 'unlisted' }]);
}));

// ------------------------------------------------------------------ usage records
/** One finished call through the plugin's adapter, with the inner adapter reporting `usage`. */
const chatOnce = async (plugin, { model = 'gpt-5', sessionId = 'sess-1', usage, purpose, wait = 0, fail, finish = { kind: 'stop' }, stopAfter } = {}) => {
  const { inner } = await plugin.adapter.bind('modelgo');
  inner.stream = async function* () {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    yield { type: 'text-delta', index: 0, text: 'pong' };
    if (wait) await new Promise((done) => setTimeout(done, wait));
    if (fail) throw fail;
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: finish };
  };
  const chunks = [];
  try {
    for await (const chunk of plugin.adapter.stream({ provider: 'modelgo', model, sessionId, purpose, reasoningEffort: 'high', signal })) {
      chunks.push(chunk);
      if (chunks.length === stopAfter) break;
    }
  } catch (error) { if (!fail) throw error; }
  return chunks;
};

test('each finished call is recorded with its estimate; nothing of the conversation is kept', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const chunks = await chatOnce(plugin, { usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 4000, cacheWriteTokens: 0 } });
  assert.deepEqual(chunks.map((c) => c.type), ['text-delta', 'usage', 'finish'], 'the stream passes through untouched');
  await chatOnce(plugin, { model: 'claude-sonnet-5', sessionId: 'sess-2', usage: { inputTokens: 10, outputTokens: 5 }, purpose: 'title' });
  await chatOnce(plugin, { model: 'gpt-5', usage: undefined });
  await written(2);
  const lines = fs.readFileSync(usageFile(), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  assert.equal(lines.length, 2, 'a call that reports no usage is not counted');
  // The estimate's currency with it; gpt-5's struck-out price is not a checked official one, so no official cost (`oc`).
  assert.deepEqual(Object.keys(lines[0]).sort(), ['c', 'cr', 'cur', 'cw', 'd', 'ft', 'i', 'm', 'o', 's', 'sg', 't'], 'counts, estimate and timing only');
  assert.equal(lines[0].cur, 'USD');
  assert.ok(lines[0].ft <= lines[0].d);
  assert.equal(lines[0].c, (1000 * 1.25 + 4000 * 0.125 + 200 * 10) / 1e6);
  assert.equal(lines[1].p, 'title');
  assert.doesNotMatch(fs.readFileSync(usageFile(), 'utf8'), /pong|mgk_/);
  assert.equal(fs.statSync(usageFile()).mode & 0o777, 0o600);

  const { value } = await plugin.call('usage', { range: 'today' });
  assert.equal(value.enabled, true);
  assert.equal(value.total.calls, 2);
  assert.equal(value.total.sessions, 2);
  // gpt-5's struck-out catalog price is a list price, not a checked official one: money saved does not count it.
  assert.deepEqual([value.vsOfficial.calls, value.vsOfficial.uncounted], [0, 2]);
  assert.deepEqual(value.byModel.map((m) => m.model), ['gpt-5', 'claude-sonnet-5']);
  assert.deepEqual(value.bySession.map((s) => s.sessionId).sort(), ['sess-1', 'sess-2']);
  assert.equal(value.recent[0].model, 'claude-sonnet-5');
  assert.equal(value.series.points.length, 24);
  assert.ok(value.total.saved > 0, 'cache reads saved money against the input price');

  // One session's calls, for the tab at the top of that session.
  const one = (await plugin.call('sessionUsage', { sessionId: 'sess-2' })).value;
  assert.equal(one.enabled, true);
  assert.equal(one.sessionId, 'sess-2');
  assert.equal(one.total.calls, 1);
  // Its saving against official prices is the usage page's figure for the same session, worked out once on the Host.
  assert.deepEqual(one.vsOfficial, value.bySession.find((s) => s.sessionId === 'sess-2').vsOfficial);
  assert.deepEqual([one.vsOfficial.calls, one.vsOfficial.uncounted], [0, 1]);
  assert.equal('official' in one.calls[0], false, 'no checked official price: no official cost on the call');
  assert.deepEqual(one.byModel.map((m) => m.model), ['claude-sonnet-5']);
  assert.ok(Number.isFinite(one.timing.totalAvg), 'with timing');
  // Every call of the session, one by one, with the estimate the usage page uses: the tab matches them to the conversation's events.
  assert.equal(one.catalog, 'ok');
  assert.deepEqual(one.calls.map((c) => [c.model, c.purpose, c.input, c.output, c.cost]), [['claude-sonnet-5', 'title', 10, 5, lines[1].c]]);
  assert.ok(Number.isFinite(one.calls[0].time) && Number.isFinite(one.calls[0].durationMs));
  const mine = (await plugin.call('sessionUsage', { sessionId: 'sess-1' })).value;
  assert.equal(mine.calls[0].cost, lines[0].c, 'the estimate saved with the call, not one made again');
  assert.equal((await plugin.call('sessionUsage', { sessionId: 'never-seen' })).value.total.calls, 0, 'a session without calls is all zeros');
  assert.equal((await plugin.call('sessionUsage', {})).ok, false, 'no session id, no answer');

  // Kept across a restart of the plugin.
  const again = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.equal((await again.call('usage', { range: 'all' })).value.total.calls, 2);
  assert.deepEqual((await again.call('usageClear')).value, { cleared: true });
  assert.equal(fs.existsSync(usageFile()), false);
  assert.equal((await again.call('usage')).value.kept, 0);
}));

const recorded = () => { try { return fs.readFileSync(usageFile(), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch { return []; } };
const USED = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 };

test('the first calls of a new install, ended before the first price read, are recorded with their estimate', withMock({ catalogDelayMs: 300 }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const begun = performance.now();
  await chatOnce(plugin, { usage: USED });
  await chatOnce(plugin, { usage: { ...USED, outputTokens: 5 }, purpose: 'title' });
  assert.ok(performance.now() - begun < 300, 'the calls themselves do not wait for the prices');
  await written(2);
  assert.deepEqual(recorded().map((row) => [row.p, row.c]), [[undefined, (1000 * 1.25 + 200 * 10) / 1e6], ['title', (1000 * 1.25 + 5 * 10) / 1e6]]);
}));

test('a call waiting for the prices is neither lost when the plugin is unloaded nor brought back after a clear', withMock({ catalogDelayMs: 1500 }, async (mock) => {
  const one = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(one, { usage: USED });
  assert.deepEqual(recorded(), [], 'waiting');
  // DSH exits once this is settled: the row is on disk by then, not on its way.
  await one.dispose();
  assert.deepEqual(recorded().map((row) => [row.i, row.c]), [[1000, undefined]], 'unloaded before the prices came: kept without an estimate');

  const two = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(two, { usage: USED });
  assert.deepEqual((await two.call('usageClear')).value, { cleared: true });
  await two.call('pricing');
  await settle();
  assert.deepEqual(recorded(), [], 'cleared with the rest, and not written once the prices are in');
}));

test('the usage page read while a call waits for the prices counts it', withMock({ catalogDelayMs: 200 }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { usage: USED });
  const { total } = (await plugin.call('usage', { range: 'today' })).value;
  assert.deepEqual([total.calls, total.unpriced], [1, 0]);
  await settle();
  assert.equal(recorded().length, 1, 'once');
}));

test('a call that waited for the prices is recorded at the time it began, not when it was written', withMock({ catalogDelayMs: 400 }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const begun = Date.now();
  await chatOnce(plugin, { usage: USED, wait: 60 });
  const ended = Date.now();
  await written(1);
  assert.ok(Date.now() - ended > 100, 'written well after the call');
  const [row] = recorded();
  assert.ok(row.t >= begun && row.t <= ended - 100, `${row.t - begun} ms after it began, of ${ended - begun}`);
}));

test('prices that never come: the call is recorded after 15 seconds, by a timer that does not keep DSH running', withMock({}, async (mock) => {
  const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };
  const waits = [];
  // The price list never answers.
  globalThis.fetch = (url, init) => (String(url).includes('/catalog/')
    ? new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); }) : real.fetch(url, init));
  globalThis.setTimeout = (run, ms, ...args) => { const timer = real.setTimeout(run, ms, ...args); if (ms === 15_000) waits.push({ run, timer }); return timer; };
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  try {
    await chatOnce(plugin, { usage: USED });
    await settle();
    assert.deepEqual(recorded(), [], 'waiting');
    assert.equal(waits.length, 1);
    assert.equal(waits[0].timer.hasRef(), false);
    waits[0].run();
    await written(1);
    assert.deepEqual(recorded().map((row) => [row.i, row.c]), [[1000, undefined]]);
  } finally {
    Object.assign(globalThis, real);
    await plugin.dispose();
  }
  assert.equal(recorded().length, 1, 'once');
}));

const HIDDEN_MODEL = { ...CATALOG.find((i) => i.model_id === 'gpt-5'), id: 'cat-hidden-demo', model_id: 'hidden-demo' };
// Longer than a price read waits for that list (2 s).
test('a model only the hidden list prices waits for that list', withMock({ models: ['gpt-5', 'hidden-demo'], hidden: [HIDDEN_MODEL], hiddenDelayMs: 2300 }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { model: 'hidden-demo', usage: USED });
  await written(1);
  assert.equal(recorded()[0].c, (1000 * 1.25 + 200 * 10) / 1e6);
}));
test('the usage page does not wait for the hidden list to count a call that does', withMock({ models: ['gpt-5', 'hidden-demo'], hidden: [HIDDEN_MODEL], hiddenDelayMs: 4000 }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { model: 'hidden-demo', usage: USED });
  assert.equal((await plugin.call('usage', { range: 'today' })).value.total.calls, 1);
  await plugin.dispose();
  assert.equal(recorded().length, 1, 'once');
}));

test('each call keeps its timing; a failed or stopped one is recorded with its kind, never its message', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 50 }, wait: 120 });
  const secret = Object.assign(new Error('upstream said: Bearer mgk_live_secret and the prompt "hello world"'), { code: 'RATE_LIMIT' });
  await chatOnce(plugin, { model: 'claude-sonnet-5', fail: secret });
  await chatOnce(plugin, { model: 'claude-sonnet-5', finish: { kind: 'error', failure: { code: 'TRANSPORT', message: 'socket hang up at 10.0.0.1' } } });
  await chatOnce(plugin, { model: 'claude-sonnet-5', finish: { kind: 'error', failure: { code: 'a message, not a code', message: 'x' } } });
  await chatOnce(plugin, { model: 'gpt-5', stopAfter: 1 });
  await written(5);
  const text = fs.readFileSync(usageFile(), 'utf8');
  const lines = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  assert.equal(lines.length, 5, 'failed and stopped calls count, with or without usage');
  const [ok, thrown, finished, odd, stopped] = lines;
  assert.ok(ok.ft >= 100 && ok.d >= ok.ft + 100, `first output and end are measured: ${ok.ft}/${ok.d}`);
  assert.equal(ok.x, undefined);
  assert.deepEqual([thrown.x, thrown.xc, thrown.i, thrown.o], ['error', 'RATE_LIMIT', 0, 0]);
  assert.deepEqual([finished.x, finished.xc], ['error', 'TRANSPORT']);
  assert.deepEqual([odd.x, odd.xc], ['error', undefined], 'only a code-shaped category is kept');
  assert.equal(stopped.x, 'aborted');
  assert.doesNotMatch(text, /upstream|mgk_|hello world|socket|10\.0\.0\.1|pong/);

  const { value } = await plugin.call('usage', { range: 'today' });
  assert.equal(value.timing.calls, 5);
  assert.equal(value.timing.failed, 3);
  assert.equal(value.timing.aborted, 1);
  assert.equal(value.timing.failRate, 3 / 5);
  assert.ok(value.timing.firstAvg >= 100);
  assert.deepEqual(value.timingByModel.map((m) => m.model), ['gpt-5', 'claude-sonnet-5']);
  assert.equal(value.recent[0].outcome, 'aborted');
  assert.equal(value.recent[1].code, undefined);
}));

test('each call also keeps how its input splits by class and how long it thought, wrote and built tool arguments; never the text', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const { inner } = await plugin.adapter.bind('modelgo');
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  inner.stream = async function* () {
    yield { type: 'block-start', index: 0, blockType: 'reasoning' };
    yield { type: 'reasoning-delta', index: 0, text: 'hmm' };
    await pause(60);
    yield { type: 'reasoning-delta', index: 0, text: 'hmm' };
    await pause(40);
    yield { type: 'text-delta', index: 1, text: 'pong' };
    await pause(30);
    yield { type: 'tool-call-delta', index: 2, id: 'c', argumentsDelta: '{}' };
    yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, reasoningTokens: 12 } };
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
  };
  const secret = 'PRIVATE-CONVERSATION-TEXT';
  const options = {
    provider: 'modelgo', model: 'gpt-5', sessionId: 'sess-b', signal,
    tools: [{ name: 'read', description: secret.repeat(20), parameters: {} }],
    messages: [
      { id: '1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: secret.repeat(40) }] },
      { id: '2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: secret }] },
    ],
  };
  const chunks = [];
  for await (const chunk of plugin.adapter.stream(options)) chunks.push(chunk);
  assert.equal(chunks.length, 7, 'the stream passes through untouched');
  // The request is left as it came: nothing is added to or taken from it.
  assert.deepEqual(Object.keys(options).sort(), ['messages', 'model', 'provider', 'sessionId', 'signal', 'tools']);
  assert.equal(options.messages.length, 2);
  await written(1);
  const text = fs.readFileSync(usageFile(), 'utf8');
  assert.doesNotMatch(text, /PRIVATE|pong|hmm/);
  const [line] = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  assert.deepEqual(Object.keys(line.b).sort(), ['sp', 'td', 'um']);
  assert.ok(line.b.sp > line.b.td && line.b.td > line.b.um);
  const [thinking, writing, args] = line.sg;
  assert.ok(thinking >= 50 && writing >= 30 && args >= 20, `phases ${line.sg}`);
  assert.ok(thinking + writing + args <= line.d - line.ft);
  assert.equal(line.rk, 12);

  const { value } = await plugin.call('usage', { range: 'today' });
  assert.equal(value.inputs.calls, 1);
  assert.equal(Math.round(Object.values(value.inputs.tokens).reduce((a, b) => a + b, 0)), 1000, 'spread over the real input');
  assert.equal(value.timing.phases.calls, 1);
  const tab = (await plugin.call('sessionUsage', { sessionId: 'sess-b' })).value;
  assert.equal(tab.inputs.calls, 1, 'the session tab gets the same breakdown');
}));

test('a breakdown that fails to count leaves the call as it was: recorded, without a breakdown', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const { inner } = await plugin.adapter.bind('modelgo');
  inner.stream = async function* () { yield { type: 'text-delta', index: 0, text: 'ok' }; yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } }; yield { type: 'finish', reason: { kind: 'stop' } }; };
  const options = { provider: 'modelgo', model: 'gpt-5', sessionId: 's', signal, get tools() { throw new Error('count me not'); }, messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }] };
  const chunks = [];
  for await (const chunk of plugin.adapter.stream(options)) chunks.push(chunk);
  assert.deepEqual(chunks.map((c) => c.type), ['text-delta', 'usage', 'finish']);
  await written(1);
  const line = JSON.parse(fs.readFileSync(usageFile(), 'utf8').trim());
  assert.equal(line.b, undefined);
  assert.equal(line.i, 5);
}));

test('a custom range reaches the summary', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 5 } });
  await written(1);
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const { value } = await plugin.call('usage', { range: 'custom', from: day, to: day });
  assert.deepEqual([value.range, value.from, value.to, value.total.calls, value.series.unit], ['custom', day, day, 1, 'hour']);
  const before = (await plugin.call('usage', { range: 'custom', from: '2000-01-01', to: '2000-01-02' })).value;
  assert.equal(before.from, value.bounds.min, 'a day past retention is moved to the first kept day');
}));

test('a call recorded without an estimate is priced when the page asks', withMock({ catalogDelayMs: 200 }, async (mock) => {
  const first = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(first, { usage: { inputTokens: 1_000_000, outputTokens: 0 } });
  // Unloaded before the prices came.
  first.dispose();
  await written(1);
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.equal(JSON.parse(fs.readFileSync(usageFile(), 'utf8')).c, undefined);
  assert.equal((await plugin.call('usage')).value.total.cost, 1.25);
}));

test('with estimates switched off nothing is recorded and the page says so', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, {}, { pricing: { enabled: false } }) });
  await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 5 } });
  await settle();
  assert.equal(fs.existsSync(usageFile()), false);
  assert.deepEqual((await plugin.call('usage')).value, { enabled: false });
}));

// ------------------------------------------------------------------ peak-hour hint
const FLASH = { ...CATALOG.find((i) => i.model_id === 'gpt-5'), id: 'cat-flash-demo', model_id: 'flash-demo', pricing: { input_per_1m: '0.1', output_per_1m: '0.4', cache_read_per_1m: '0', currency: 'USD', mode: 'token', per_call_price: '0' }, promotion: undefined };
const peakMock = { models: ['gpt-5', 'peak-demo', 'flash-demo'], catalog: [...CATALOG, FLASH] };
/** Shanghai wall clock on Monday 2026-12-21 (peak-demo: 09:00–12:00 and 14:00–18:00, ×2). */
const mondayCst = (h, m = 0) => Date.UTC(2026, 11, 21, h - 8, m);
const at$ = async (time, run) => { mocks.timers.enable({ apis: ['Date'], now: time }); try { return await run(); } finally { mocks.timers.reset(); } };

test('the peak hint preference persists independently of the picker and new-model notice', withMock(peakMock, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.equal((await plugin.call('models')).value.peakHint, true);
  assert.equal((await plugin.call('savePeakHint', { enabled: 'false' })).error.code, 'modelgo/BAD_REQUEST');
  assert.equal(plugin.writes.length, 0);
  for (const enabled of [false, true]) {
    assert.equal((await plugin.call('savePeakHint', { enabled })).ok, true);
    assert.deepEqual(plugin.writes.at(-1), { ns: 'modelgo', ops: [{ op: 'set', path: ['peakHint', 'enabled'], value: enabled }] });
    plugin.configure(at(mock, {}, { peakHint: { enabled } }));
    assert.equal((await plugin.call('models')).value.peakHint, enabled);
    assert.equal((await at$(mondayCst(10), () => plugin.call('peakHint', { model: 'peak-demo' }))).value.enabled, enabled);
  }
  const readOnly = startPlugin({ config: at(mock), services: ['connection'] });
  assert.equal((await readOnly.call('savePeakHint', { enabled: false })).error.code, 'modelgo/READ_ONLY');
}));

test('the mock gateway says each model\'s protocols, so one that is no chat model is not listed as one', withMock({ models: ['gpt-5', 'claude-sonnet-5', 'jev-1'] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  assert.deepEqual((await plugin.adapter.listModels('modelgo')).map((m) => m.id), ['gpt-5', 'claude-sonnet-5']);
  assert.equal(mock.seen.filter((s) => s.route?.endsWith('/endpoints')).length, 0, 'told by the list, not asked model by model');
}));

test('the peak hint: in the window, the multiplier, the end and a cheaper shown model', withMock(peakMock, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const hint = (await at$(mondayCst(10, 30), () => plugin.call('peakHint', { model: 'peak-demo' }))).value;
  assert.equal(hint.enabled, true);
  assert.equal(hint.peak, true);
  assert.deepEqual([hint.rate, hint.end, hint.endsAt, hint.timeZone], [2, '12:00', mondayCst(12), 'Asia/Shanghai']);
  assert.deepEqual(hint.current, { input: 1, output: 4 });
  assert.deepEqual(hint.cheaper.map((c) => c.id), ['flash-demo'], 'gpt-5 costs more; the image model and the model itself are not offered');
  assert.equal(hint.cheaper[0].outputOff, 0.9);
  assert.deepEqual((await at$(mondayCst(12, 30), () => plugin.call('peakHint', { model: 'peak-demo' }))).value, { enabled: true, peak: false }, 'between the windows');
  assert.deepEqual((await at$(Date.UTC(2026, 11, 19, 2), () => plugin.call('peakHint', { model: 'peak-demo' }))).value, { enabled: true, peak: false }, 'Saturday');
  assert.deepEqual((await at$(mondayCst(10), () => plugin.call('peakHint', { model: 'gpt-5' }))).value, { enabled: true, peak: false }, 'no peak hours');
}));

test('the peak hint offers only models the picker shows, and names the window without a key', withMock(peakMock, async (mock) => {
  const hidden = startPlugin({ key: MOCK_KEY, config: at(mock, { picker: { hidden: ['flash-demo'] } }) });
  const hint = (await at$(mondayCst(15), () => hidden.call('peakHint', { model: 'peak-demo' }))).value;
  assert.deepEqual([hint.peak, hint.end, hint.cheaper], [true, '18:00', []]);
  const keyless = startPlugin({ config: at(mock) });
  const bare = (await at$(mondayCst(15), () => keyless.call('peakHint', { model: 'peak-demo' }))).value;
  assert.deepEqual([bare.peak, bare.cheaper], [true, []]);
}));

test('the peak hint can be switched off, and is off with cost estimates', withMock(peakMock, async (mock) => {
  for (const rest of [{ peakHint: { enabled: false } }, { pricing: { enabled: false } }]) {
    const plugin = startPlugin({ key: MOCK_KEY, config: at(mock, {}, rest) });
    assert.deepEqual((await at$(mondayCst(10), () => plugin.call('peakHint', { model: 'peak-demo' }))).value, { enabled: false });
  }
}));

test('three models as seen in #40: the price list keeps the base price and gives the peak one apart; each call is estimated at base × 2 once in the window, at base outside it', async () => {
  // The catalog's figures read on 2026-12-24. A rule's own per_1m figures are before the discount: never billed.
  const item = (id, [input, output, read], was, rule) => ({
    ...CATALOG[0], id: `cat-${id}`, model_id: id, name: id, display_name: id,
    pricing: { input_per_1m: input, output_per_1m: output, cache_read_per_1m: read, currency: 'USD', mode: 'token', per_call_price: '0' },
    promotion: { original_input_per_1m: was[0], original_output_per_1m: was[1] },
    pricing_rules: [['09:00', '12:00'], ['14:00', '18:00']].map(([start_time, end_time]) => ({ dimension: 'peak_time', label: `${start_time}–${end_time}`, input_per_1m: rule[0], output_per_1m: rule[1], start_time, end_time, timezone: 'Asia/Shanghai', mode: 'multiplier', rate: '2' })),
  });
  const base = { 'deepseek-flash': [0.0746, 0.2985, 0.0015], 'deepseek-v4-pro': [0.6402, 1.9206, 0.0053], 'deepseek-v4.1-flash': [0.0672, 0.2687, 0.0013] };
  const of = (id, was, rule) => item(id, base[id].map(String), was, rule);
  const catalog = [CATALOG[0], of('deepseek-flash', ['0.1493', '0.597'], ['0.2985', '1.194']), of('deepseek-v4-pro', ['0.66', '1.98'], ['1.32', '3.96'])];
  const hidden = [of('deepseek-v4.1-flash', ['0.1493', '0.597'], ['0.2985', '1.194'])];
  const usage = { inputTokens: 1_000_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 0, outputTokens: 500_000 };
  const cost = ([input, output, read], rate) => rate * (input + 2 * read + 0.5 * output);
  const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, expected ${expected}`);
  const thursday = (h, m = 0) => Date.UTC(2026, 11, 24, h - 8, m);
  for (const [when, time, rate] of [['in the window', thursday(17, 40), 2], ['after it', thursday(19), 1], ['on a Saturday', Date.UTC(2026, 11, 26, 9, 40), 1]]) {
    await withMock({ models: ['gpt-5', ...Object.keys(base)], catalog, hidden }, async (mock) => at$(time, async () => {
      const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
      const { value } = await plugin.call('pricing');
      assert.deepEqual(value.hidden.ids, ['deepseek-v4.1-flash']);
      for (const [id, [input, output]] of Object.entries(base)) {
        assert.deepEqual([value.prices[id].input, value.prices[id].output], [input, output], `${when}: ${id} keeps its base price`);
        if (rate === 1) assert.equal(value.peakNow[id], undefined, `${when}: ${id}`);
        else { near(value.peakNow[id].input, input * 2, id); near(value.peakNow[id].output, output * 2, id); }
        const hint = (await plugin.call('peakHint', { model: id })).value;
        assert.equal(hint.peak, rate === 2, `${when}: the hint for ${id}`);
        if (hint.peak) { assert.equal(hint.rate, 2); near(hint.current.input, input * 2, `the hint for ${id}`); }
        plugin.adapter.host.onUsage({ provider: 'modelgo', model: id, sessionId: id, time, usage });
      }
      const total = (await plugin.call('usage', { range: 'today' })).value;
      for (const [id, prices] of Object.entries(base)) {
        near(total.byModel.find((m) => m.model === id).cost, cost(prices, rate), `${when}: the usage page for ${id}`);
        near((await plugin.call('sessionUsage', { sessionId: id })).value.calls[0].cost, cost(prices, rate), `${when}: the session tab for ${id}`);
      }
      plugin.dispose?.();
    }))();
  }
});

test('a clear that cannot delete the records says so; calls that could not be written are counted for the page', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 5 } });
  await written(1);
  const folder = path.dirname(usageFile());
  fs.chmodSync(folder, 0o500);
  try {
    const answer = (await plugin.call('usageClear')).value;
    assert.deepEqual(answer, { cleared: false, problem: { code: 'EACCES' } });
    assert.doesNotMatch(JSON.stringify(answer), /plugin-data/, 'no path reaches the page');
    // The folder cannot be written: a new call stays in memory and is counted.
    fs.chmodSync(usageFile(), 0o400);
    await chatOnce(plugin, { usage: { inputTokens: 10, outputTokens: 5 } });
    await settle();
    const usage = (await plugin.call('usage', { range: 'today' })).value;
    assert.equal(usage.total.calls, 2, 'both shown');
    assert.equal(usage.unwritten, 1);
    assert.equal((await plugin.call('sessionUsage', { sessionId: 'sess-1' })).value.unwritten, 1);
  } finally {
    fs.chmodSync(folder, 0o700);
    fs.chmodSync(usageFile(), 0o600);
  }
  assert.equal((await plugin.call('usage', { range: 'today' })).value.unwritten, 0, 'written at the next look');
}));

// ------------------------------------------------------------ website offers
test('the banner\'s offers are read on the Host from the website\'s list, without a key, and only for the website\'s own gateway', async () => {
  const ANN = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements';
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), headers: init?.headers ?? {} });
    if (String(url) === ANN) return new Response(JSON.stringify({ data: { items: [{ id: 'a1', type: 'custom_copy', enabled: true, text_zh: '活动\u200b一', text_en: 'Offer one', target_url: 'http://modelgo.ai/x' }] } }));
    throw new TypeError('offline');
  };
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: 'https://api.modelgo.ai' } } } });
    const answer = await plugin.call('announcements');
    assert.equal(answer.ok, true);
    assert.deepEqual(answer.value.items, [{ id: 'a1', kind: 'custom_copy', text: { zh: '活动一', en: 'Offer one' } }], 'checked on the Host: an http link is dropped');
    const call = asked.find((a) => a.url === ANN);
    assert.ok(call);
    assert.equal(call.headers.authorization, undefined);
    assert.doesNotMatch(JSON.stringify(call.headers), /mgk_/);
    assert.ok(fs.existsSync(path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'announcements-modelgo.json')), 'kept on disk');
    // A catalog address set by hand: the website's list is not read.
    asked.length = 0;
    fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
    const custom = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: 'https://api.modelgo.ai' } }, pricing: { catalogURL: 'https://prices.example/c' } } });
    assert.deepEqual((await custom.call('announcements')).value, { items: [] });
    assert.equal(asked.filter((a) => a.url === ANN).length, 0);
  } finally { globalThis.fetch = real; }
});

// ------------------------------------------------------------ picker badges
const newCatalog = CATALOG.map((item) => (item.model_id === 'gpt-5' ? { ...item, is_new: true } : { ...item, is_new: false }));
test('the picker shows "New" beside a model the Models tab calls new, on DSH 0.2.2 and later; 0.2.1 gets the plain list', withMock({ models: ['gpt-5', 'claude-sonnet-5'], catalog: newCatalog }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const listed = await plugin.adapter.listModels('modelgo');
  // gpt-5's struck-out catalog price (2.5 / 20 against 1.25 / 10) gives the discount too, as on the Models tab.
  assert.deepEqual(listed.find((m) => m.id === 'gpt-5').badge, { text: { en: 'New · 50% off', zh: '新 · 5 折' }, tone: 'info' });
  assert.equal('badge' in listed.find((m) => m.id === 'claude-sonnet-5'), false);
  globalThis.mockDshVersion = '0.2.1';
  try {
    const old = startPlugin({ key: MOCK_KEY, config: at(mock) });
    await old.call('pricing');
    assert.ok((await old.adapter.listModels('modelgo')).every((m) => !('badge' in m)));
  } finally { delete globalThis.mockDshVersion; }
  // Seen on the Models tab: the picker is told, so a label that only said "not seen yet" can go.
  plugin.emitted.length = 0;
  assert.equal((await plugin.call('dismissNew', { ids: ['claude-sonnet-5'] })).ok, true);
  assert.ok(plugin.emitted.some(([name, site]) => name === 'llm/models-updated' && site === 'modelgo'));
  // Legacy aliases never replace model names or interfere with badges.
  const legacy = startPlugin({ key: MOCK_KEY, config: at(mock, { picker: { hidden: ['claude-sonnet-5'], names: { 'gpt-5': 'Five' } } }) });
  await legacy.call('pricing');
  assert.deepEqual((await legacy.adapter.listModels('modelgo')).map((m) => [m.id, m.name, m.badge?.text.en]), [['gpt-5', 'gpt-5', 'New · 50% off']]);
}));

// ------------------------------------------------------------ public reads, the banner's way in, unloading
test('public reads carry no profile name the user chose; a configured model the gateway refused to list is no way in from the banner; unloading stops a banner read', async () => {
  const ANN = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements';
  const real = globalThis.fetch;
  const seen = [];
  globalThis.mockDshProfile = 'private%20client';
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    seen.push({ url: u, ua: init?.headers?.['user-agent'] ?? init?.headers?.['User-Agent'] });
    if (u === ANN) return Response.json({ data: { items: [{ id: 'a1', type: 'model_discount', text_zh: '示例', enabled: true, logical_model: 'claude-opus-5.5' }] } });
    if (u.includes('/catalog/models')) return Response.json({ data: { items: [{ model_id: 'claude-opus-5.5', pricing: { input_per_1m: 1, output_per_1m: 2 } }] } });
    if (u.includes('/v1/models')) return Response.json({ error: { message: 'denied' } }, { status: 403 });
    throw new TypeError('offline');
  };
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try {
    const plugin = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: 'https://api.modelgo.ai', models: [{ id: 'claude-opus-5.5' }] } } } });
    const { value } = await plugin.call('announcements');
    assert.equal(value.items[0].model, undefined, '403 on the model list: the configured model is no proof');
    await plugin.call('pricing');
    const publicReads = seen.filter((s) => s.url === ANN || s.url.includes('/catalog/models'));
    assert.ok(publicReads.length >= 2);
    for (const read of publicReads) {
      assert.match(read.ua, /^deepseek-harness\//, read.url);
      assert.doesNotMatch(read.ua, /dsh-profile|private/, read.url);
    }
    assert.ok((await plugin.adapter.listModels('modelgo')).some((m) => m.id === 'claude-opus-5.5'), 'chat still has the configured model');
    plugin.dispose();
    // A banner read in flight when the plugin is unloaded is stopped.
    fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
    let signals = [];
    globalThis.fetch = (url, init) => new Promise((resolve, reject) => { signals.push([String(url), init.signal]); init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
    const slow = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: 'https://api.modelgo.ai' } } } });
    const running = slow.call('announcements');
    await new Promise((done) => setImmediate(done));
    slow.dispose();
    assert.ok(signals.length && signals.every(([, sig]) => sig.aborted), JSON.stringify(signals.map(([u, sig]) => [u, sig.aborted])));
    await running;
    // The banner's list already on disk: the page's model-list read is what is in flight, and it stops too.
    signals = [];
    const cached = startPlugin({ key: MOCK_KEY, config: { sites: { modelgo: { baseURL: 'https://api.modelgo.ai' } } } });
    const announcementsFile = path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'announcements-modelgo.json');
    fs.mkdirSync(path.dirname(announcementsFile), { recursive: true });
    fs.writeFileSync(announcementsFile, JSON.stringify({ format: 1, url: ANN, fetchedAt: Date.now(), items: [{ id: 'a1', type: 'model_discount', text_zh: '示例', enabled: true, logical_model: 'claude-opus-5.5' }] }));
    const page = cached.call('announcements');
    await new Promise((done) => setImmediate(done));
    cached.dispose();
    assert.ok(signals.length && signals.every(([, sig]) => sig.aborted), JSON.stringify(signals.map(([u, sig]) => [u, sig.aborted])));
    await page;
  } finally { globalThis.fetch = real; delete globalThis.mockDshProfile; }
});

test('prices arriving after the model list tell the host to list again, once; a list of seen models that cannot be read gives the picker no "New", as on the Models tab', async () => {
  const id = 'claude-opus-5.5';
  const real = globalThis.fetch;
  let open;
  let gate = new Promise((done) => { open = done; });
  const item = { model_id: id, is_new: true, pricing: { input_per_1m: 4, output_per_1m: 20 }, promotion: { original_input_per_1m: 5, original_output_per_1m: 25 } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/v1/models')) return Response.json({ data: [{ id, public_protocols: ['anthropic_messages'] }] });
    if (u.includes('/catalog/models')) { await gate; return Response.json({ data: { items: [item] } }); }
    throw new TypeError('offline');
  };
  fs.rmSync(path.join(home, 'plugin-data'), { recursive: true, force: true });
  try {
    const plugin = startPlugin({ key: MOCK_KEY });
    const label = async () => (await plugin.adapter.listModels('modelgo')).find((m) => m.id === id)?.badge?.text.zh;
    assert.equal(await label(), undefined, 'listed at once, without waiting for prices');
    plugin.emitted.length = 0;
    open();
    await plugin.call('pricing');
    await new Promise((done) => setImmediate(done));
    assert.equal(plugin.emitted.filter(([name]) => name === 'llm/models-updated').length, 1, 'told once the prices are in');
    assert.equal(await label(), '新 · 8 折');
    // Read again with nothing new: not told again (no loop).
    plugin.emitted.length = 0;
    await plugin.call('pricing', { refresh: true });
    await new Promise((done) => setImmediate(done));
    assert.equal(plugin.emitted.filter(([name]) => name === 'llm/models-updated').length, 0);
    // The seen list broken: neither the Models tab nor the picker says "New"; the discount stays.
    fs.writeFileSync(path.join(home, 'plugin-data', 'dsh-modelgo-provider', 'seen-models-modelgo.json'), 'bad JSON');
    assert.deepEqual((await plugin.call('newModels')).value.recent, []);
    assert.equal(await label(), '8 折');
    plugin.dispose();
  } finally { globalThis.fetch = real; }
});

test('watching the stream never breaks it: odd chunk types pass through, only output deltas end the wait, and a huge request is not counted', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const { inner } = await plugin.adapter.bind('modelgo');
  const usage = { type: 'usage', usage: { inputTokens: 100, outputTokens: 15 } };
  const finish = { type: 'finish', reason: { kind: 'stop' } };
  const delta = { type: 'text-delta', index: 0, text: 'x' };
  const run = async (chunks, extra = {}) => {
    inner.stream = async function* () { for (const chunk of chunks) yield chunk; };
    const got = [];
    let last;
    for await (const chunk of plugin.adapter.stream({ provider: 'modelgo', model: 'gpt-5', sessionId: 's', signal, messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }], ...extra })) { got.push(chunk); last = performance.now(); }
    return { got, end: performance.now() - last };
  };
  // A type that cannot be read as text, and one named like an object's own key.
  const odd = [delta, { type: Object.create(null) }, usage, finish];
  assert.deepEqual((await run(odd)).got, odd);
  const own = [{ type: 'constructor' }, { type: '__proto__' }, usage, finish];
  assert.deepEqual((await run(own)).got, own);
  // A huge tool schema or a sparse list: the end of the stream is not held up.
  for (const extra of [{ tools: [{ parameters: { data: 'x'.repeat(32 * 1024 * 1024) } }] }, { messages: new Array(10_000_000) }]) {
    const { end } = await run([delta, usage, finish], extra);
    assert.ok(end < 5, `end held ${end} ms`);
  }
  await written(4);
  const rows = fs.readFileSync(usageFile(), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  assert.equal(rows[0].x, undefined, 'the odd chunk is not an error');
  assert.equal(rows[1].ft, undefined, '"constructor" is no output');
  assert.equal(rows[1].sg, undefined);
  assert.equal(rows[2].b, undefined, 'over budget: no breakdown');
  assert.equal(rows[3].b, undefined);
}));

test('a call keeps its input cost in its own currency, and the card adds only the page\'s', withMock({ catalog: (() => { const c = structuredClone(CATALOG); c[1].pricing.currency = 'CNY'; return c; })() }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const { inner } = await plugin.adapter.bind('modelgo');
  inner.stream = async function* () { yield { type: 'text-delta', index: 0, text: 'a' }; yield { type: 'usage', usage: { inputTokens: 50_000, cacheReadTokens: 50_000, outputTokens: 1000 } }; yield { type: 'finish', reason: { kind: 'stop' } }; };
  for (const model of ['gpt-5', 'claude-sonnet-5']) for await (const chunk of plugin.adapter.stream({ provider: 'modelgo', model, sessionId: 's', signal, messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] })) void chunk;
  await written(2);
  const [usd, cny] = fs.readFileSync(usageFile(), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  // gpt-5: 50K × 1.25 + 50K × 0.125 per million.
  assert.equal(usd.ic, 0.06875);
  assert.ok(usd.ic < usd.c);
  assert.equal(cny.cur, 'CNY');
  assert.equal(cny.ic, 0.165);
  for (const op of ['usage', 'sessionUsage']) {
    const { value } = await plugin.call(op, op === 'usage' ? { range: 'all' } : { sessionId: 's' });
    assert.equal(value.inputs.calls, 2, op);
    assert.equal(value.inputs.costCalls, 1, op);
    assert.equal(value.inputs.cost.um, 0.06875, op);
  }
}));

test('round 2: a failure whose details cannot be read is still a failure, and a large attachment or block list does not hold up the end of the stream', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const { inner } = await plugin.adapter.bind('modelgo');
  const delta = { type: 'text-delta', index: 0, text: 'x' };
  const usage = { type: 'usage', usage: { inputTokens: 20, outputTokens: 2 } };
  const run = async (chunks, extra = {}, fail) => {
    inner.stream = async function* () { for (const chunk of chunks) yield chunk; if (fail) throw fail; };
    let last, caught;
    try { for await (const chunk of plugin.adapter.stream({ provider: 'modelgo', model: 'gpt-5', sessionId: 's', signal, messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }], ...extra })) { void chunk; last = performance.now(); } } catch (error) { caught = error; }
    return { end: performance.now() - last, caught };
  };
  const unreadable = { type: 'finish', reason: { kind: 'error', get failure() { throw new Error('no'); } } };
  await run([delta, usage, unreadable]);
  const failure = new Error('upstream');
  Object.defineProperty(failure, 'code', { get() { throw new Error('no code'); } });
  const { caught } = await run([delta, usage], {}, failure);
  assert.equal(caught, failure, 'the caller gets the error the stream threw');
  for (const extra of [
    { messages: [{ role: 'tool', content: [{ type: 'file', attachment: { name: 'a', data: new Uint8Array(1024 * 1024) } }] }] },
    { messages: [{ role: 'assistant', content: new Array(8_000_000) }] },
  ]) {
    const { end } = await run([delta, usage, { type: 'finish', reason: { kind: 'stop' } }], extra);
    assert.ok(end < 5, `end held ${end} ms`);
  }
  await written(4);
  const rows = fs.readFileSync(usageFile(), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  assert.equal(rows[0].x, 'error', 'unreadable failure details');
  assert.equal(rows[1].x, 'error', 'a thrown error with an unreadable code');
  assert.ok(rows[2].b.tr > 0, 'a file attachment counts as its name and handle; its bytes are never walked');
  assert.equal(rows[3].b, undefined, 'eight million block slots: over budget');
}));

test('round 2: a call that read from a cache with no cache-read price keeps no input cost; an assumed cache-write price keeps one', withMock({ catalog: (() => {
  const c = structuredClone(CATALOG);
  const claude = c[1];
  return [...c, { ...claude, model_id: 'missing-read', pricing: { ...claude.pricing, cache_read_per_1m: undefined } }, { ...claude, model_id: 'missing-write', cache_write_5m_per_1m: undefined }];
})(), models: ['gpt-5', 'claude-sonnet-5', 'missing-read', 'missing-write'] }, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  await plugin.call('pricing');
  const { inner } = await plugin.adapter.bind('modelgo');
  const send = async (model, u) => {
    inner.stream = async function* () { yield { type: 'text-delta', index: 0, text: 'a' }; yield { type: 'usage', usage: u }; yield { type: 'finish', reason: { kind: 'stop' } }; };
    for await (const chunk of plugin.adapter.stream({ provider: 'modelgo', model, sessionId: 's', signal, messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] })) void chunk;
  };
  await send('missing-read', { inputTokens: 0, cacheReadTokens: 123_456, outputTokens: 23 });
  await send('missing-write', { inputTokens: 0, cacheWriteTokens: 65_432, outputTokens: 3 });
  await written(2);
  const [read, write] = fs.readFileSync(usageFile(), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  assert.ok(Number.isFinite(read.c), 'the estimate itself is as before');
  assert.equal(read.ic, undefined);
  assert.equal(write.ic, 0.196296);
}));

test('Gemini sends one native request, saves only the final inline image and validates unsupported settings before sending', withMock({}, async (mock) => {
  const model = 'gemini-3-pro-image';
  const { value } = await draw(mock, model, { prompt: ' panorama ', aspect_ratio: '16:9', resolution: '2k' });
  const posts = mock.seen.filter((s) => s.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].route, '/v1beta/models/gemini-3-pro-image:generateContent');
  assert.deepEqual(posts[0].body, {
    contents: [{ role: 'user', parts: [{ text: 'panorama' }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } },
  });
  assert.equal(value.images.length, 1);
  assert.deepEqual(fs.readFileSync(value.images[0].path), samplePng());
  const protocol = 'gemini_generate_content_managed';
  assert.deepEqual(imageRequest(protocol, 'gemini-nano-banana-3', { prompt: 'x' }).generationConfig, { responseModalities: ['IMAGE'] });
  assert.throws(() => imageRequest(protocol, 'gemini-3.1-flash-lite-image', { size: '2K' }), /1K/);
  for (const args of [{ n: 2 }, { quality: 'high' }, { resolution: '1K', size: '2K' }, { size: '1024x1024' }]) {
    await assert.rejects(draw(mock, model, { prompt: 'x', ...args }), /Nothing was sent/);
  }
  assert.equal(mock.seen.filter((s) => s.method === 'POST').length, 1);
}));

for (const [name, gemini, expected] of [
  ['a picture stopped for safety, with the model\'s words', { candidates: [{ content: { parts: [{ text: 'secret thinking', thought: true }, { text: 'I cannot draw\n that person.' }] }, finishReason: 'IMAGE_SAFETY', finishMessage: 'Blocked by the image policy.' }] },
    /\(stopped: IMAGE_SAFETY; Blocked by the image policy\.; the model said: I cannot draw that person\.\)/],
  ['a prompt blocked outright', { promptFeedback: { blockReason: 'PROHIBITED_CONTENT', blockReasonMessage: 'Not allowed.' } }, /\(prompt blocked: PROHIBITED_CONTENT; Not allowed\.\)/],
  ['only text, ended normally', { candidates: [{ content: { parts: [{ text: 'Which cat do you mean?' }] }, finishReason: 'STOP' }] }, /\(the model said: Which cat do you mean\?\)/],
  ['nothing at all', { candidates: [{ finishReason: 'STOP' }] }, /\(empty result\)/],
]) test(`Gemini without a picture says why: ${name}`, withMock({ gemini }, async (mock) => {
  await assert.rejects(draw(mock, 'gemini-3-pro-image', { prompt: 'x' }), (error) => {
    assert.match(error.message, expected);
    assert.match(error.message, /Do not call again by yourself/);
    assert.doesNotMatch(error.message, /secret thinking/);
    return true;
  });
  assert.equal(mock.seen.filter((s) => s.method === 'POST').length, 1, 'never sent twice');
}));

test('an image model set by hand that the site does not list is still asked about, and used when it draws', withMock({ unlisted: { 'my-studio-model': ['openai_images'], 'my-writer-model': ['openai_chat_completions'] } }, async (mock) => {
  const { value: page } = await startPlugin({ key: MOCK_KEY, config: at(mock) }).call('image');
  assert.ok(!page.models.includes('my-studio-model'), 'not in the list');
  const { value } = await draw(mock, 'my-studio-model', { prompt: 'a cat' });
  assert.equal(value.images.length, 1);
  await assert.rejects(draw(mock, 'my-writer-model', { prompt: 'a cat' }), /does not currently offer.*Nothing was sent/, 'one that draws on no protocol is refused');
  assert.deepEqual(mock.seen.filter((s) => s.method === 'POST').map((s) => [s.route, s.body.model]), [['/v1/images/generations', 'my-studio-model']]);
}));

test('a model on Gemini\'s protocol that the site does not list is judged by its name: a text model is sent nothing, and the error says what to do', withMock({ unlisted: { 'gemini-3.5-flash': ['gemini_generate_content_managed'], 'gemini-9-studio-image': ['gemini_generate_content_managed'] } }, async (mock) => {
  await assert.rejects(draw(mock, 'gemini-3.5-flash', { prompt: 'a cat' }), /not in the site's model list and its name does not say.*could charge.*pick one of the image models listed on the Images tab.*Nothing was sent/);
  assert.equal(mock.seen.filter((s) => s.method === 'POST').length, 0);
  assert.equal((await draw(mock, 'gemini-9-studio-image', { prompt: 'a cat' })).value.images.length, 1);
  assert.deepEqual(mock.seen.filter((s) => s.method === 'POST').map((s) => s.route), ['/v1beta/models/gemini-9-studio-image:generateContent']);
}));

test('a listed text model on Gemini\'s protocol is not asked for a picture: nothing is sent', withMock({ listing: { 'gpt-5': { public_protocols: ['gemini_generate_content_managed'] } } }, async (mock) => {
  await assert.rejects(draw(mock, 'gpt-5', { prompt: 'a cat' }), /does not list it as an image model.*Nothing was sent/);
  assert.equal(mock.seen.filter((s) => s.method === 'POST').length, 0);
}));

test('only a Gemini image model\'s tool carries Gemini\'s own limits', withMock({}, async (mock) => {
  const described = (model) => startPlugin({ key: MOCK_KEY, config: at(mock, {}, { imageTool: { enabled: true, model } }) }).tools.get(TOOL).description;
  for (const model of ['gemini-3-pro-image', 'gemini-nano-banana-3']) assert.match(described(model), /one image, omit quality.*1K/, model);
  for (const model of ['gpt-image-2', 'doubao-seedream-5.0-pro', 'unified-image-demo']) assert.doesNotMatch(described(model), /omit quality|1K|Gemini/i, model);
}));

test('Gemini\'s reason is cut short and never repeats a key', withMock({ gemini: { candidates: [{ content: { parts: [{ text: `${MOCK_KEY} ${'x'.repeat(5000)}` }] }, finishReason: 'SAFETY' }] } }, async (mock) => {
  await assert.rejects(draw(mock, 'gemini-3-pro-image', { prompt: 'x' }), (error) => {
    assert.equal(error.message.includes(MOCK_KEY), false);
    assert.ok(error.message.length < 700, String(error.message.length));
    return true;
  });
}));

test('history paginates local plugin images only, newest first, and does not serve symlinks', withMock({}, async (mock) => {
  const plugin = startPlugin({ key: MOCK_KEY, config: at(mock) });
  const dir = (await plugin.call('image')).value.dir;
  fs.mkdirSync(dir, { recursive: true });
  const files = Array.from({ length: 13 }, (_, i) => `modelgo-20991231-1200${String(i).padStart(2, '0')}-abcdef-1.png`);
  for (const file of files) fs.writeFileSync(path.join(dir, file), 'image');
  const link = 'modelgo-20991231-120059-abcdef-2.png';
  fs.symlinkSync(path.join(dir, files[0]), path.join(dir, link));
  fs.writeFileSync(path.join(dir, 'private.png'), 'other');
  const first = (await plugin.call('imageHistory')).value;
  assert.deepEqual(first.files, files.slice(1).reverse());
  assert.equal((await plugin.call('imageHistory', { offset: 12 })).value.files[0], files[0]);
  const response = await plugin.routes.get('/api/modelgo.file').fetch(new Request(`http://dsh/api/modelgo.file?name=${link}`));
  assert.equal(response.status, 404);
}));

// ------------------------------------------------------------------ reasoning
// DSH 0.2.3-alpha.4 and later name "off" as the default of a model that can turn thinking off, and send it for a user who
// chose nothing. Earlier versions (0.2.1) name no default and send no level. Either way the vendor's default must hold.
// The adapter inside is built anew when the price list arrives, which would drop a test's stand-ins.
const NO_PRICES = { pricing: { enabled: false } };
const EFFORTS = ['off', 'low', 'high'].map((id) => ({ id, name: id }));
test('no model names "off" as its default level, so nobody has thinking turned off without choosing it', withMock({ models: ['claude-sonnet-5', 'gpt-6-sol', 'deepseek-flash'] }, async (mock) => {
  const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, {}, NO_PRICES) });
  const { inner } = await adapter.bind('modelgo');
  let reasoning;
  const info = (provider, id) => ({ provider, id, name: id, ...(reasoning ? { reasoning } : {}) });
  inner.resolveModel = async (...args) => info(...args);
  inner.prepareCall = async (...args) => ({ model: info(...args), stream: async function* stream() { /* nothing */ } });
  const told = async (id) => {
    const model = await adapter.resolveModel('modelgo', id);
    assert.deepEqual((await adapter.prepareCall('modelgo', id)).model, model, 'both ways in say the same');
    return model.reasoning;
  };
  for (const id of ['claude-sonnet-5', 'gpt-6-sol', 'deepseek-flash']) {
    reasoning = { efforts: EFFORTS, defaultEffort: 'off' };
    assert.deepEqual(await told(id), { efforts: EFFORTS }, `${id}: every level is still offered, Off included`);
    reasoning = { efforts: EFFORTS };
    assert.deepEqual(await told(id), reasoning, `${id}: a host that names no default is passed on as it is`);
    reasoning = { efforts: EFFORTS, defaultEffort: 'high' };
    assert.deepEqual(await told(id), reasoning, `${id}: only the implied "off" is left out`);
    reasoning = undefined;
    assert.equal(await told(id), undefined, `${id}: a model without levels stays without`);
  }
}));

/**
 * The part of pi-ai's three clients that decides the thinking fields, as in pi-ai 1.11.0: each reads the model the plugin
 * resolved, writes "off" when no level is named, lets `onPayload` change the request, and posts it. The real ones are not
 * installed for unit tests.
 */
const wireApi = (route, build) => ({
  async *streamSimple(model, { messages, tools }, { apiKey, reasoning, onPayload }) {
    const level = reasoning === 'off' ? undefined : reasoning;
    const payload = { model: model.id, stream: true, tools, ...build(model, level && (model.thinkingLevelMap?.[level] ?? level), messages) };
    const body = (await onPayload?.(payload, model)) ?? payload;
    await (await fetch(`${model.baseUrl}${route}`, { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).text();
    yield { type: 'finish', reason: 'stop' };
  },
});
const canTurnOff = (model) => model.thinkingLevelMap?.off !== null;
const wireApis = {
  completions: wireApi('/chat/completions', (model, effort, messages) => {
    const replay = messages.map(({ role, content, thinking, toolCalls, toolCallId }) => ({
      role, content,
      ...(toolCalls ? { tool_calls: toolCalls } : {}),
      ...(toolCallId ? { tool_call_id: toolCallId } : {}),
      ...(thinking ? { reasoning_content: thinking } : role === 'assistant' && model.compat?.requiresReasoningContentOnAssistantMessages ? { reasoning_content: '' } : {}),
    }));
    const effortField = effort ? { reasoning_effort: effort } : {};
    switch (model.compat?.thinkingFormat) {
      case 'qwen': return { messages: replay, enable_thinking: Boolean(effort), ...effortField };
      case 'zai': return { messages: replay, thinking: effort ? { type: 'enabled', clear_thinking: false } : { type: 'disabled' }, ...effortField };
      case 'deepseek': return { messages: replay, ...(effort ? { thinking: { type: 'enabled' } } : canTurnOff(model) ? { thinking: { type: 'disabled' } } : {}), ...effortField };
      default: return { messages: replay, ...(effort ? effortField : typeof model.thinkingLevelMap?.off === 'string' ? { reasoning_effort: model.thinkingLevelMap.off } : {}) };
    }
  }),
  responses: wireApi('/responses', (model, effort, messages) => ({
    input: messages,
    ...(effort ? { reasoning: { effort, summary: 'auto' } } : canTurnOff(model) ? { reasoning: { effort: model.thinkingLevelMap?.off ?? 'none' } } : {}),
  })),
  messages: wireApi('/v1/messages', (model, effort, messages) => ({
    messages,
    // Without the switch pi-ai asks for a token budget instead, and the level's own name is lost.
    ...(effort ? model.compat?.forceAdaptiveThinking ? { thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort } } : { thinking: { type: 'enabled', budget_tokens: 1024, display: 'summarized' } } : canTurnOff(model) ? { thinking: { type: 'disabled' } } : {}),
  })),
};

const THINKING_FIELDS = ['thinking', 'enable_thinking', 'reasoning_effort', 'reasoning', 'output_config'];
const disabled = { thinking: { type: 'disabled' } };
/** For each wire format and vendor dialect: the route, what Off sends, and what High sends. Choosing nothing sends none of it. */
const WIRES = {
  'claude-sonnet-5': ['/v1/messages', disabled, { thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'high' } }],
  'gpt-6-sol': ['/v1/chat/completions', { reasoning_effort: 'none' }, { reasoning_effort: 'high' }],
  'gpt-5.6-sol': ['/v1/responses', { reasoning: { effort: 'none' } }, { reasoning: { effort: 'high', summary: 'auto' } }],
  'qwen4-max': ['/v1/chat/completions', { enable_thinking: false }, { enable_thinking: true, reasoning_effort: 'high' }],
  'glm-5.2': ['/v1/chat/completions', disabled, { thinking: { type: 'enabled', clear_thinking: false }, reasoning_effort: 'high' }],
  'deepseek-flash': ['/v1/chat/completions', disabled, { thinking: { type: 'enabled' }, reasoning_effort: 'high' }],
};
const listing = { 'gpt-5.6-sol': { public_protocols: ['openai_responses'] } };

const NAMES_OFF = 'names "off" as the default';
/**
 * Stand in for the host around the adapter, and give the two ways in. As DSH's own adapter does, the model and the wire API
 * come from the provider the plugin built; as DSH's registry does, a call without a level gets the default the adapter named.
 */
async function asDsh(adapter, host) {
  const { inner } = await adapter.bind('modelgo');
  const { piProvider } = inner.config.profiles().get('modelgo');
  inner.stream = async function* stream({ model: id, messages, tools, reasoningEffort }) {
    const model = piProvider.models.find((m) => m.id === id);
    yield* piProvider.api[model.api].streamSimple(model, { messages, tools }, { apiKey: MOCK_KEY, reasoning: reasoningEffort });
  };
  inner.prepareCall = async (provider, id) => ({
    model: { provider, id, reasoning: { efforts: EFFORTS, ...(host === NAMES_OFF ? { defaultEffort: 'off' } : {}) } },
    stream: (options) => inner.stream(options),
  });
  return {
    prepareCall: async (options) => {
      const call = await adapter.prepareCall('modelgo', options.model);
      const reasoningEffort = options.reasoningEffort ?? call.model.reasoning.defaultEffort;
      return call.stream({ ...options, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) });
    },
    stream: async (options) => adapter.stream(options),
  };
}
const thinkingFields = (body) => Object.fromEntries(THINKING_FIELDS.filter((field) => field in body).map((field) => [field, body[field]]));

for (const host of [NAMES_OFF, 'names no default']) {
  test(`what reaches the gateway for each choice of level, both rounds of a tool call, when DSH ${host}`, withMock({ models: Object.keys(WIRES), listing }, async (mock) => {
    globalThis.mockWireApis = wireApis;
    try {
      const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, {}, NO_PRICES) });
      const ways = await asDsh(adapter, host);
      const tools = [{ type: 'function', function: { name: 'read', parameters: { type: 'object', properties: {} } } }];
      const asked = { role: 'user', content: 'read it' };
      const call = { id: 'call_1', type: 'function', function: { name: 'read', arguments: '{}' } };
      for (const [model, [route, off, high]] of Object.entries(WIRES)) {
        for (const [level, expected] of [[undefined, {}], ['off', off], ['high', high]]) {
          // With thinking off the first round had no thinking to bring back.
          const thinking = level === 'off' ? undefined : 'I should read the file.';
          const rounds = [[asked], [asked, { role: 'assistant', content: null, thinking, toolCalls: [call] }, { role: 'tool', content: 'text', toolCallId: 'call_1' }]];
          for (const [way, open] of Object.entries(ways)) {
            for (const [round, messages] of rounds.entries()) {
              const label = `${model}, ${way}, ${level ?? 'nothing chosen'}, round ${round + 1}`;
              mock.seen.length = 0;
              for await (const chunk of await open({ provider: 'modelgo', model, sessionId: 's1', messages, tools, ...(level ? { reasoningEffort: level } : {}) })) assert.ok(chunk);
              const sent = mock.seen.filter((s) => s.method === 'POST');
              assert.deepEqual(sent.map((s) => s.route), [route], label);
              const { body } = sent[0];
              assert.deepEqual(thinkingFields(body), expected, label);
              assert.deepEqual(body.tools, tools, label);
              // DeepSeek needs the field back on every assistant turn, empty when there was no thinking.
              if (model === 'deepseek-flash' && round === 1) assert.deepEqual(body.messages[1], { role: 'assistant', content: null, tool_calls: [call], reasoning_content: thinking ?? '' }, label);
            }
          }
        }
      }
    } finally { delete globalThis.mockWireApis; }
  }));
}

const FIVE = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Every level each model offers. */
const ADDED = { 'gpt-6.3-astra': FIVE, 'claude-opus-5.6': FIVE, 'claude-sonnet-5.6': FIVE, 'step-5': FIVE, 'minimax-m4': FIVE, 'glm-5.4': ['low', 'high', 'max'], 'qwen4-35b-a3b': ['off', 'low', 'high', 'xhigh'], 'amazon.ergo-1.0': [] };
/** What a level sends on Chat Completions, where vendors differ; the others take the plain `reasoning_effort`. */
const ADDED_CHAT = {
  'glm-5.4': (effort) => ({ thinking: { type: 'enabled', clear_thinking: false }, reasoning_effort: effort }),
  'qwen4-35b-a3b': (effort) => (effort === 'off' ? { enable_thinking: false } : { enable_thinking: true, reasoning_effort: effort }),
};
const ADDED_WIRES = {
  openai_chat_completions: ['/v1/chat/completions', (level, id) => (ADDED_CHAT[id] ?? ((effort) => ({ reasoning_effort: effort })))(level)],
  openai_responses: ['/v1/responses', (level) => ({ reasoning: level === 'off' ? { effort: 'none' } : { effort: level, summary: 'auto' } })],
  anthropic_messages: ['/v1/messages', (level) => (level === 'off' ? disabled : { thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: level } })],
};
for (const [protocol, [route, fields]] of Object.entries(ADDED_WIRES)) {
  const only = Object.fromEntries(Object.keys(ADDED).map((id) => [id, { public_protocols: [protocol] }]));
  test(`models added on 2026-12-24, served on ${protocol} alone: nothing chosen and every level, both rounds of a tool call`, withMock({ models: Object.keys(ADDED), listing: only }, async (mock) => {
    globalThis.mockWireApis = wireApis;
    try {
      const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, {}, NO_PRICES) });
      const { prepareCall } = await asDsh(adapter, 'names no default');
      const tools = [{ type: 'function', function: { name: 'read', parameters: { type: 'object', properties: {} } } }];
      const asked = { role: 'user', content: 'read it' };
      const call = { id: 'call_1', type: 'function', function: { name: 'read', arguments: '{}' } };
      const rounds = [[asked], [asked, { role: 'assistant', content: null, thinking: 'I should read the file.', toolCalls: [call] }, { role: 'tool', content: 'text', toolCallId: 'call_1' }]];
      for (const [model, levels] of Object.entries(ADDED)) {
        for (const level of [undefined, ...levels]) {
          for (const [round, messages] of rounds.entries()) {
            const label = `${model}, ${level ?? 'nothing chosen'}, round ${round + 1}`;
            mock.seen.length = 0;
            for await (const chunk of await prepareCall({ provider: 'modelgo', model, sessionId: 's1', messages, tools, ...(level ? { reasoningEffort: level } : {}) })) assert.ok(chunk);
            const sent = mock.seen.filter((s) => s.method === 'POST');
            assert.deepEqual(sent.map((s) => s.route), [route], label);
            assert.deepEqual(thinkingFields(sent[0].body), level ? fields(level, model) : {}, label);
          }
        }
      }
    } finally { delete globalThis.mockWireApis; }
  }));
}

test('with nothing chosen, only a field that says "off" is taken out of the request', withMock({ models: ['claude-sonnet-5'] }, async (mock) => {
  const kept = { thinking: { type: 'adaptive' }, enable_thinking: true, reasoning_effort: 'low', reasoning: { effort: 'low' }, temperature: 0 };
  globalThis.mockWireApis = { messages: wireApi('/v1/messages', () => kept) };
  try {
    const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, {}, NO_PRICES) });
    const { inner } = await adapter.bind('modelgo');
    const { piProvider } = inner.config.profiles().get('modelgo');
    inner.stream = async function* stream(options) { yield* piProvider.api['anthropic-messages'].streamSimple(piProvider.models[0], options, { apiKey: MOCK_KEY }); };
    mock.seen.length = 0;
    for await (const chunk of adapter.stream({ provider: 'modelgo', model: 'claude-sonnet-5', sessionId: 's1', messages: [] })) assert.ok(chunk);
    const { body } = mock.seen.find((s) => s.method === 'POST');
    assert.deepEqual(Object.fromEntries(Object.keys(kept).map((field) => [field, body[field]])), kept);
  } finally { delete globalThis.mockWireApis; }
}));

// What DSH's own calls carry when they name no level (0.2.1-rc.2 to 0.4.0-alpha.1): a purpose, or, for auto-review in 0.2.1, neither.
const OWN_CALLS = {
  compaction: { sessionId: 's1', purpose: 'compaction' },
  'auto-review': { sessionId: 's1', purpose: 'auto-review', temperature: 0 },
  'auto-review in 0.2.1': { temperature: 0 },
  'Timeline report': { sessionId: 's1', purpose: 'timeline-report', maxTokens: 4096 },
  translation: { purpose: 'translation' },
};
// As sent by 0.12.1, before conversations ran on the vendor's default. A host that names no default leaves Off to the SDK,
// and the plugin has always taken the two Chat Completions switches out of that.
const OWN_CALLS_SEND = {
  [NAMES_OFF]: { 'claude-sonnet-5': WIRES['claude-sonnet-5'][1], 'gpt-6-sol': WIRES['gpt-6-sol'][1], 'gpt-5.6-sol': WIRES['gpt-5.6-sol'][1], 'qwen4-max': WIRES['qwen4-max'][1], 'glm-5.2': WIRES['glm-5.2'][1], 'deepseek-flash': {} },
  'names no default': { 'claude-sonnet-5': WIRES['claude-sonnet-5'][1], 'gpt-6-sol': WIRES['gpt-6-sol'][1], 'gpt-5.6-sol': WIRES['gpt-5.6-sol'][1], 'qwen4-max': {}, 'glm-5.2': {}, 'deepseek-flash': {} },
};
for (const [host, expected] of Object.entries(OWN_CALLS_SEND)) {
  test(`calls DSH makes on its own send the thinking fields they always sent, when DSH ${host}`, withMock({ models: Object.keys(WIRES), listing }, async (mock) => {
    globalThis.mockWireApis = wireApis;
    try {
      const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, {}, NO_PRICES) });
      const { prepareCall } = await asDsh(adapter, host);
      for (const [model, fields] of Object.entries(expected)) {
        for (const [name, marks] of Object.entries(OWN_CALLS)) {
          for (const [level, sent] of [[undefined, fields], ['off', WIRES[model][1]], ['high', WIRES[model][2]]]) {
            const label = `${model}, ${name}, ${level ?? 'no level'}`;
            mock.seen.length = 0;
            // DSH hands over frozen options.
            for await (const chunk of await prepareCall(Object.freeze({ provider: 'modelgo', model, messages: [], ...marks, ...(level ? { reasoningEffort: level } : {}) }))) assert.ok(chunk);
            assert.deepEqual(mock.seen.filter((s) => s.method === 'POST').map((s) => thinkingFields(s.body)), [sent], label);
          }
        }
      }
    } finally { delete globalThis.mockWireApis; }
  }));
}

test('a model whose levels the user wrote is turned off in its own word: not sent when nothing is chosen, sent for Off', withMock({ models: ['mine', 'mine-responses'], listing: { 'mine-responses': { public_protocols: ['openai_responses'] } } }, async (mock) => {
  globalThis.mockWireApis = wireApis;
  try {
    const models = ['mine', 'mine-responses'].map((id) => ({ id, reasoningLevels: ['off', 'low', 'high'] }));
    const { adapter } = startPlugin({ key: MOCK_KEY, config: at(mock, { models }, NO_PRICES) });
    const { prepareCall } = await asDsh(adapter, NAMES_OFF);
    const sent = async (model, more) => {
      mock.seen.length = 0;
      for await (const chunk of await prepareCall({ provider: 'modelgo', model, sessionId: 's1', messages: [], ...more })) assert.ok(chunk);
      return thinkingFields(mock.seen.find((s) => s.method === 'POST').body);
    };
    for (const [model, off] of [['mine', { reasoning_effort: 'off' }], ['mine-responses', { reasoning: { effort: 'off' } }]]) {
      assert.deepEqual(await sent(model), {}, `${model}: nothing chosen`);
      assert.deepEqual(await sent(model, { reasoningEffort: 'off' }), off, `${model}: Off`);
      assert.deepEqual(await sent(model, { purpose: 'compaction' }), off, `${model}: compaction`);
    }
  } finally { delete globalThis.mockWireApis; }
}));
