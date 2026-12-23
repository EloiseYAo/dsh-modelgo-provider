import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { NPM, chooseSource, findSource, publicRegistries, signedByNpm } from '../lib/sources.js';
import { Activity, CHECK_EVERY_MS, CHECK_RETRY_MS, MATURE_MS, PACKAGE, QUIET_MS, RETRY_AFTER_MS, Updater } from '../lib/updates.js';
import { loadClient } from './support/browser.js';

const MIRROR = 'https://registry.npmmirror.com/';
const T0 = Date.parse('2026-12-23T14:00:00Z');
const HOUR = 60 * 60 * 1000;
/** 0.10.1 as npm published it: its checksum and npm's signature over it. */
const DIST = {
  integrity: 'sha512-NFk9ZfjKPFOnjchae8+ZiuefDkzZu6X7O96+3KExatm4qoh/O5aIOMZQfsj/y4PROqmXayiwBvWWWC/2+EOqDQ==',
  signatures: [{ keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U', sig: 'MEUCIQDmrZfAuVb5rdfWz/vjFlhSpdVeptRzfRzGt1bSjzBENwIgaUu+Q6UNCecW6/6rEoCEbdaLwse8SbOxQ9MJ0TVJAag=' }],
};
const registries = (more = {}) => ({ registry: null, fallbackRegistries: [MIRROR], resolved: NPM, ...more });

// ---------------------------------------------------------------- which registry

test('a mirror\'s copy counts only with npm\'s own signature over its checksum', () => {
  assert.equal(signedByNpm(PACKAGE, '0.10.1', DIST), true);
  assert.equal(signedByNpm(PACKAGE, '0.10.1', { ...DIST, integrity: 'sha512-changed' }), false, 'another file');
  assert.equal(signedByNpm(PACKAGE, '0.10.2', DIST), false, 'another version');
  assert.equal(signedByNpm(PACKAGE, '0.10.1', { integrity: DIST.integrity }), false, 'no signature');
  // Signed, but by a key that is not npm's.
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const sig = sign('sha256', Buffer.from(`${PACKAGE}@0.10.1:${DIST.integrity}`), privateKey).toString('base64');
  assert.equal(signedByNpm(PACKAGE, '0.10.1', { ...DIST, signatures: [{ keyid: DIST.signatures[0].keyid, sig }] }), false);
  assert.equal(signedByNpm(PACKAGE, '0.10.1', { ...DIST, signatures: [{ keyid: 'constructor', sig }] }), false);
});

test('only registries DSH itself names are asked; a private one is left alone', () => {
  assert.deepEqual(publicRegistries(registries()), [NPM, MIRROR]);
  assert.deepEqual(publicRegistries(registries({ resolved: MIRROR })), [MIRROR]);
  assert.equal(publicRegistries(registries({ resolved: 'https://npm.corp.example/' })), undefined, 'a company registry');
  assert.equal(publicRegistries(registries({ registry: 'https://npm.corp.example/' })), undefined, 'DSH set to a registry of the user\'s choice');
  assert.equal(publicRegistries(registries({ resolved: null })), undefined, 'unknown');
  assert.equal(publicRegistries(undefined), undefined);
});

test('npm while it is quick, else the quickest that has the newest version', () => {
  const read = (registry, ms, newest) => ({ registry, ms, newest });
  assert.deepEqual(chooseSource([read(NPM, 900, '0.10.1'), read(MIRROR, 100, '0.10.1')]), { registry: NPM, slow: false, all: true });
  assert.deepEqual(chooseSource([read(NPM, 6000, '0.10.1'), read(MIRROR, 100, '0.10.1')]), { registry: MIRROR, slow: false, all: true });
  assert.deepEqual(chooseSource([read(NPM, 6000, '0.10.1'), read(MIRROR, 100, '0.10.0')]), { registry: NPM, slow: true, all: true }, 'a mirror without the version is no use');
  assert.deepEqual(chooseSource([undefined, read(MIRROR, 100, '0.10.0')]), { registry: MIRROR, slow: false, all: false });
  assert.equal(chooseSource([undefined, undefined]), undefined);
});

test('the registries are asked in the form pnpm add uses, and an unsigned mirror copy is passed over', async () => {
  const asked = [];
  const answer = (dist) => ({ ok: true, json: async () => ({ versions: { '0.10.1': { dist } } }) });
  const run = (dist) => findSource({ registries: async () => registries() }, PACKAGE, {
    now: () => 0,
    fetch: async (url, { headers }) => { asked.push([url, headers.accept]); if (url.startsWith(NPM)) throw new Error('UND_ERR_SOCKET'); return answer(dist); },
  });
  assert.deepEqual(await run(DIST), { registry: MIRROR, slow: false, all: false });
  assert.deepEqual(asked.map(([url]) => url), [`${NPM}@model-go%2Fdsh-modelgo-provider`, `${MIRROR}@model-go%2Fdsh-modelgo-provider`]);
  assert.match(asked[0][1], /^application\/vnd\.npm\.install-v1\+json; q=1\.0/);
  assert.equal(await run({ integrity: 'sha512-x' }), undefined);
  assert.equal(await findSource({}, PACKAGE), undefined, 'a DSH that does not name its registries decides alone');
});

// ---------------------------------------------------------------- the updater

const rig = ({ state = {}, installed = '0.10.0', source, publishedAt = new Date(T0 - 2 * MATURE_MS).toISOString(), versions = ['0.10.1'], startedAt, receipt, update } = {}) => {
  const clock = { now: T0 };
  const calls = { list: [], update: [] };
  let value = structuredClone(state);
  const store = { read: async () => structuredClone(value), write: async (next) => { value = structuredClone(next); }, readReceipt: async () => receipt, dropReceipt: async () => {}, get value() { return value; } };
  const updater = new Updater({
    store, installed, now: () => clock.now, hmr: () => true, agents: () => ({ list: () => [] }), activity: new Activity(() => clock.now),
    auto: () => true, dsh: () => '0.3.0-rc.4', log: () => {}, startedAt, ...(source ? { source: async () => source } : {}),
    command: (version, registry) => `dsh plugin add ${version} ${registry}`,
    manager: () => ({
      listVersions: async (_name, options) => { calls.list.push(options); return { status: 'listed', installed, registry: options.registry ?? null, attempts: [], versions: versions.map((version) => ({ version, publishedAt, bundle: true, prerelease: false })) }; },
      updateBundle: async (_name, version, options) => { calls.update.push([version, options]); return update ?? { result: { changed: true, application: 'applied' } }; },
    }),
  });
  return { updater, store, clock, calls };
};

test('the registry chosen is used for the look and handed over with the update, with a command to run instead', async () => {
  const { updater, calls } = rig({ source: { registry: MIRROR, slow: false, all: true } });
  const look = await updater.check({ force: true });
  assert.deepEqual(calls.list, [{ registry: MIRROR }]);
  const begun = await updater.begin('0.10.1', { look });
  assert.equal(begun.registry, MIRROR);
  assert.equal(begun.command, `dsh plugin add 0.10.1 ${MIRROR}`);
});

test('"nothing newer" from some of the registries only is asked again within the hour', async () => {
  for (const [all, wait] of [[false, CHECK_RETRY_MS], [true, CHECK_EVERY_MS]]) {
    const { updater, store } = rig({ versions: [], source: { registry: MIRROR, slow: false, all } });
    await updater.check();
    assert.equal(store.value.nextCheckAt, T0 + wait);
  }
});

test('automatic: a version less than a day old, or slow registries, wait; the page\'s own update does not', async () => {
  const fresh = rig({ publishedAt: new Date(T0 - HOUR).toISOString() });
  assert.equal(await fresh.updater.tick(), 'fresh');
  assert.ok((await fresh.updater.begin('0.10.1', { look: await fresh.updater.check({ force: true }) })).id);
  const slow = rig({ source: { registry: NPM, slow: true, all: true } });
  assert.equal(await slow.updater.tick(), 'slow');
  assert.deepEqual([...fresh.calls.update, ...slow.calls.update], []);
  const ready = rig();
  assert.equal(await ready.updater.tick(), 'started');
});

test('automatic: each further failure of a version doubles the wait', async () => {
  const { updater, clock, calls } = rig({ update: { result: { changed: false, application: 'failed', packageResult: { kind: 'timeout' } } } });
  await updater.tick();
  assert.equal((await updater.view()).lastFailure.kind, 'timeout');
  clock.now += RETRY_AFTER_MS + QUIET_MS;
  await updater.tick();
  assert.equal(calls.update.length, 2);
  clock.now += RETRY_AFTER_MS + QUIET_MS;
  assert.equal(await updater.tick(), 'failed', 'a day is no longer enough');
  clock.now += RETRY_AFTER_MS;
  await updater.tick();
  assert.equal(calls.update.length, 3);
});

const handed = { id: '771fa369516dfc34', from: '0.10.0', to: '0.10.1', at: T0 - HOUR / 6, auto: false };

test('DSH was closed during the update: said at once, not after half an hour, and held against the automatic update', async () => {
  // The record as DSH 0.3.0-rc.4 left it on 2026-12-23 (plugin 0.10.0), read by a DSH started since.
  const { updater, store } = rig({ state: { seen: '0.10.0', handed }, startedAt: T0 - 1000 });
  const view = await updater.view();
  assert.deepEqual(view.lastFailure, { version: '0.10.1', outcome: 'interrupted', auto: false });
  assert.equal(store.value.handed, undefined);
  assert.equal(await updater.tick(), 'failed');
});

test('closed during the update, but the version is there: done; an answer left before that is read', async () => {
  for (const installed of ['0.10.1', '0.10.2']) {
    const { updater } = rig({ installed, state: { seen: '0.10.0', handed }, startedAt: T0 - 1000, versions: [] });
    const view = await updater.view();
    assert.deepEqual(view.done, { from: '0.10.0', to: installed, auto: false });
    assert.equal(view.lastFailure, undefined);
  }
  const { updater } = rig({ state: { seen: '0.10.0', handed }, startedAt: T0 - 1000, receipt: { id: handed.id, outcome: 'restored', reason: 'operation-error', kind: 'network' } });
  assert.deepEqual((await updater.view()).lastFailure, { version: '0.10.1', outcome: 'restored', auto: false, kind: 'network' });
});

test('an update of this same DSH run still waits for its answer', async () => {
  const { updater, store } = rig({ state: { seen: '0.10.0', handed }, startedAt: T0 - HOUR });
  assert.equal((await updater.view()).lastFailure, undefined);
  assert.equal(store.value.handed.id, handed.id);
});

// ---------------------------------------------------------------- the page

const PAGE = `plugins.bundle.config#${PACKAGE}`;
const offer = (more = {}) => ({ installed: '0.10.0', mode: 'host', auto: false, hmr: true, latest: '0.10.1', via: 'host', writable: true, ...more });
/** Just enough of a page body to see what the plugin puts there. */
const fakeBody = () => {
  const make = () => {
    const node = {
      style: {}, attrs: {}, children: [], own: '', parent: undefined,
      set textContent(text) { node.own = text; node.children = []; },
      setAttribute(name, v) { node.attrs[name] = v; },
      append(...more) { for (const child of more) { child.parent = node; node.children.push(child); } },
      appendChild(child) { node.append(child); },
      replaceChildren(...more) { node.children = []; node.append(...more); },
      remove() { node.parent.children = node.parent.children.filter((c) => c !== node); },
      text: () => [node.own, ...node.children.map((c) => c.text())].join(' ').replace(/\s+/g, ' ').trim(),
    };
    return node;
  };
  return { make, body: make() };
};
const openPage = async ({ value = offer(), update, begin = { id: 'ab', to: '0.10.1', registry: MIRROR, command: 'dsh plugin --profile web add x' }, lang = 'en' } = {}) => {
  const dom = fakeBody();
  const client = loadClient({
    lang, dom,
    pluginManager: { updateBundle: update ?? (async () => ({ ok: false })) },
    answer: async (name) => ({ ok: true, value: name === 'updates' || name === 'updateCheck' ? value : name === 'updateBegin' ? begin : name === 'models' ? { models: [], showNew: true, untouched: true, pinned: 0, writable: true } : name === 'image' ? { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 } : {} }),
  });
  const page = client.mount(PAGE, { view: 'page' });
  await page.settle();
  const click = async (label) => { page.find((n, text) => n.type === 'button' && label.test(text))[0].props.onClick(); await page.settle(); };
  return { ...client, dom, page, click };
};

test('progress is shown outside the plugin\'s page, from the click to the result, and closes', async () => {
  let done; let requestId;
  const { dom, click, emit, page } = await openPage({ update: (_n, _v, options) => { requestId = options.requestId; return new Promise((r) => { done = r; }); } });
  await click(/^Update$/);
  assert.equal(dom.body.text(), '', 'nothing before the confirmation');
  await click(/^Update now$/);
  assert.match(dom.body.text(), /Updating to v0\.10\.1….*Do not quit DSH/);
  emit('plugin-manager/update-state', { requestId, step: 'removing' });
  assert.match(dom.body.text(), /Stopping the current version, then installing the new one/, "the later steps may never reach a stopped plugin");
  done({ ok: true, value: { step: 'install', result: { application: 'failed', changed: true, packageResult: { kind: 'no-matching-version' } }, restore: { application: 'applied' } } });
  await page.settle();
  const said = dom.body.text();
  assert.match(said, /DSH put v0\.10\.0 back/);
  assert.match(said, /does not have this version yet/);
  assert.match(said, /dsh plugin --profile web add x/);
  assert.doesNotMatch(said, /Updating to/);
  const box = dom.body.children[0];
  assert.equal(box.attrs.role, 'alert');
  box.children.find((c) => c.own === '×').onclick();
  assert.equal(dom.body.children.length, 0);
});

test('why it failed goes back to the record', async () => {
  const { calls, click } = await openPage({ update: async () => ({ ok: true, value: { step: 'install', result: { application: 'failed', packageResult: { kind: 'network' } }, restore: { application: 'applied' } } }) });
  await click(/^Update$/);
  await click(/^Update now$/);
  assert.equal(calls.find((c) => c.method === 'modelgo.updateFinish').payload.kind, 'network');
});

test('after DSH was closed half-way, the page says so, with and without a version on offer', async () => {
  const lastFailure = { version: '0.10.1', outcome: 'interrupted', auto: false };
  assert.match((await openPage({ value: offer({ lastFailure }) })).page.text(), /v0\.10\.1 is available The last update to it did not finish: DSH was closed half-way\./);
  assert.match((await openPage({ value: offer({ lastFailure, latest: undefined }) })).page.text(), /did not finish: DSH was closed half-way\. v0\.10\.0 is running now\./);
  assert.match((await openPage({ lang: 'zh', value: offer({ lastFailure }) })).page.text(), /上次更新途中 DSH 被关闭，没有完成。/);
});
