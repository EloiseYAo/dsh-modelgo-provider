import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './support/browser.js';

const PAGE = 'plugins.bundle.config#@model-go/dsh-modelgo-provider';
const MAIN = 'main#modelgo-usage';
const PACKAGE = '@model-go/dsh-modelgo-provider';
const REGISTRY = 'https://registry.example/';

const offer = (more = {}) => ({ installed: '0.9.0', mode: 'host', auto: true, hmr: true, latest: '0.9.1', via: 'host', registry: REGISTRY, checkedAt: Date.parse('2026-12-23T02:00:00Z'), writable: true, ...more });
/** A Host answering the page's calls; `updates` is what lib/panel.js `updates` would say. */
const host = (updates, answers = {}) => async (name, payload) => {
  if (name === 'updates' || name === 'updateCheck') return { ok: true, value: typeof updates === 'function' ? updates() : updates };
  if (name in answers) return answers[name](payload);
  // The plugin's answer to a confirmation: the version still on offer, and where the host listed it.
  if (name === 'updateBegin') return { ok: true, value: { to: payload?.to, registry: REGISTRY } };
  const defaults = {
    models: { models: [], showNew: true, untouched: true, pinned: 0, writable: true },
    image: { available: true, enabled: false, model: '', dir: '/images', models: [], unread: 0 },
  };
  return { ok: true, value: defaults[name] ?? {} };
};
const open = async (options, props = {}) => {
  const client = loadClient(options);
  const page = client.mount(PAGE, { view: 'page', ...props });
  await page.settle();
  return { ...client, page };
};
const notice = (page) => page.find((n) => /(^|\s)mgo-update(\s|$)/.test(n.props.className ?? ''))[0];
const button = (page, label) => page.find((n, text) => n.type === 'button' && label.test(text))[0];
const click = async (page, label) => { const b = button(page, label); assert.ok(b, `no button ${label}`); b.props.onClick(); await page.settle(); };
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const managerWith = (answer) => {
  const calls = [];
  return { calls, updateBundle: async (...args) => { calls.push(args); return answer(...args); } };
};

test('a new version: "Update", then a confirmation naming both versions and what stops, then the host does the rest', async () => {
  const gate = deferred();
  const manager = managerWith(() => gate.promise);
  const { page, calls, emit } = await open({ answer: host(offer()), pluginManager: manager });
  assert.match(notice(page) ? page.text() : '', /ModelGo plugin v0\.9\.1 is available/);
  assert.equal(manager.calls.length, 0, 'nothing happens before the person asks');
  await click(page, /^Update$/);
  assert.match(page.text(), /Update from v0\.9\.0 to v0\.9\.1\. DSH stops ModelGo before installing the new version, so a ModelGo conversation in progress is cut off; if the install fails, DSH puts v0\.9\.0 back\./);
  await click(page, /^Cancel$/);
  assert.equal(manager.calls.length, 0);
  await click(page, /^Update$/);
  await click(page, /^Update now$/);
  assert.deepEqual(calls.filter((c) => /^modelgo\.update(Begin|Finish)$/.test(c.method)).map((c) => [c.method, c.payload]), [['modelgo.updateBegin', { to: '0.9.1' }]]);
  assert.equal(manager.calls.length, 1);
  const [name, version, options] = manager.calls[0];
  assert.equal(name, PACKAGE);
  assert.equal(version, '0.9.1');
  assert.equal(options.registry, REGISTRY);
  assert.match(options.requestId, /^modelgo-update-/);
  assert.match(page.text(), /Updating to v0\.9\.1…/);
  emit('plugin-manager/update-state', { requestId: 'someone-else', step: 'removing' });
  emit('plugin-manager/update-state', { requestId: options.requestId, step: 'removing' });
  await page.settle();
  assert.match(page.text(), /Updating to v0\.9\.1: Stopping the current version…/);
  emit('plugin-manager/update-state', { requestId: options.requestId, step: 'installing' });
  await page.settle();
  assert.match(page.text(), /Installing the new version/);
  gate.resolve({ ok: true, value: { from: '0.9.0', to: '0.9.1', step: 'install', result: { changed: true, application: 'applied' } } });
  await page.settle();
  assert.match(page.text(), /Updated to v0\.9\.1\. The new version is running\./);
  // The new version reads the outcome from its own record; nothing is reported to the old one.
  assert.equal(calls.filter((c) => c.method === 'modelgo.updateFinish').length, 0);
});

test('without live reload: installed for the next start, and the record is told', async () => {
  const manager = managerWith(() => ({ ok: true, value: { from: '0.9.0', to: '0.9.1', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr' } } }));
  const { page, calls } = await open({ lang: 'zh', answer: host(offer({ hmr: false })), pluginManager: manager });
  assert.match(page.text(), /ModelGo 插件有新版本 v0\.9\.1/);
  await click(page, /^更新$/);
  await click(page, /^确认更新$/);
  assert.match(page.text(), /已安装 v0\.9\.1，重启 DSH 后生效。/);
  const finish = calls.find((c) => c.method === 'modelgo.updateFinish');
  assert.deepEqual(finish.payload, { to: '0.9.1', application: 'restart-required', step: 'install', changed: true });
});

test('a failed install the host undid, one it could not undo, and a dropped connection each say what is true now', async () => {
  for (const [answer, said] of [
    [{ ok: true, value: { step: 'install', result: { application: 'failed', error: { code: 'operation-error' } }, restore: { application: 'applied' } } }, /Could not update to v0\.9\.1\. DSH put v0\.9\.0 back, and it works as before\./],
    [{ ok: true, value: { step: 'install', result: { application: 'failed' }, restore: { application: 'failed' } } }, /the old version could not be put back; ModelGo may be gone from the Plugins page\. Use Add plugin to install @model-go\/dsh-modelgo-provider again, then turn it on\./],
    [{ ok: true, value: { step: 'check', result: { changed: false, application: 'failed', error: { code: 'invalid-spec' } } } }, /Could not update to v0\.9\.1\. Nothing was changed; v0\.9\.0 keeps working\./],
    [{ ok: false, error: { message: 'socket closed' } }, /The connection to DSH dropped, so the result is unknown\./],
  ]) {
    const manager = managerWith(() => answer);
    const { page, calls } = await open({ answer: host(offer()), pluginManager: manager });
    await click(page, /^Update$/);
    await click(page, /^Update now$/);
    assert.match(page.text(), said);
    if (answer.ok) assert.equal(calls.find((c) => c.method === 'modelgo.updateFinish').payload.application, 'failed');
    // Closed, the line goes back to what the record says.
    await click(page, /^×$/);
    assert.doesNotMatch(page.text(), said);
  }
});

test('another update already running: said plainly, the host is not asked', async () => {
  const manager = managerWith(() => assert.fail('not asked'));
  const { page } = await open({ answer: host(offer(), { updateBegin: () => ({ ok: false, error: { code: 'modelgo/BUSY', message: 'an update is already running' } }) }), pluginManager: manager });
  await click(page, /^Update$/);
  await click(page, /^Update now$/);
  assert.match(page.text(), /Another update is running\. Try again shortly\./);
});

test('where the page cannot update: DSH 0.2.1, no plugin-manager call, or no right to use it. It says where to update, without a button or an error', async () => {
  const cases = [
    [{ answer: host(offer({ mode: 'registry', via: 'registry', registry: undefined })), pluginManager: managerWith(() => assert.fail()) }, {}, /This DSH cannot update plugins in place: uninstall ModelGo on the Plugins page, then install it again\./],
    [{ answer: host(offer()) }, {}, /Update it from ModelGo's page under Plugins\./],
    [{ answer: host(offer()), pluginManager: managerWith(() => assert.fail()) }, { useRemoteAccess: (action) => action !== 'pluginManager/updateBundle' }, /Update it from ModelGo's page under Plugins\./],
    [{ answer: host(offer({ mode: 'list' })), pluginManager: managerWith(() => assert.fail()) }, {}, /Update it from ModelGo's page under Plugins\./],
  ];
  for (const [options, props, said] of cases) {
    const { page } = await open(options, props);
    assert.match(page.text(), said);
    assert.equal(button(page, /^Update$/), undefined);
    assert.equal(page.find((n) => n.props.role === 'alert').length, 0);
  }
  const zh = await open({ lang: 'zh', answer: host(offer({ mode: 'registry', via: 'registry' })) });
  assert.match(zh.page.text(), /这个版本的 DSH 不能直接更新插件：请在「插件」页卸载 ModelGo，再重新安装。/);
});

test('the right to update is the host\'s answer: an owner gets the button', async () => {
  const { page } = await open({ answer: host(offer()), pluginManager: managerWith(() => ({ ok: true, value: {} })) }, { useRemoteAccess: () => true });
  assert.ok(button(page, /^Update$/));
});

test('after an automatic update, one line says so until closed; an update under way and one waiting for a restart are said too', async () => {
  const { page, calls } = await open({ lang: 'zh', answer: host(offer({ installed: '0.9.1', latest: undefined, done: { from: '0.9.0', to: '0.9.1', auto: true } })) });
  assert.match(page.text(), /已自动更新到 v0\.9\.1。/);
  await click(page, /^×$/);
  assert.doesNotMatch(page.text(), /已自动更新/);
  assert.ok(calls.some((c) => c.method === 'modelgo.updateDismiss'));

  const manual = await open({ answer: host(offer({ installed: '0.9.1', latest: undefined, done: { from: '0.9.0', to: '0.9.1', auto: false } })) });
  assert.match(manual.page.text(), /Updated to v0\.9\.1\./);
  const running = await open({ answer: host(offer({ pending: { to: '0.9.1', auto: true } })) });
  assert.match(running.page.text(), /Updating to v0\.9\.1 automatically; ModelGo stops for a moment\./);
  const restart = await open({ answer: host(offer({ restart: '0.9.1' })) });
  assert.match(restart.page.text(), /v0\.9\.1 is installed and takes effect when DSH restarts\./);
  const failedBefore = await open({ answer: host(offer({ failed: '0.9.1' })), pluginManager: managerWith(() => ({ ok: true, value: {} })) });
  assert.match(failedBefore.page.text(), /v0\.9\.1 is available The last try to update to it did not go through\./);
  assert.ok(button(failedBefore.page, /^Update$/), 'the person may still try');
});

test('nothing to say: no line at all', async () => {
  const { page } = await open({ answer: host(offer({ latest: undefined })), pluginManager: managerWith(() => ({})) });
  assert.equal(notice(page), undefined);
  const none = await open({ answer: host({ mode: 'none' }) });
  assert.equal(notice(none.page), undefined);
});

test('the check tab: the version, "Check now", and "Update automatically", on by default and stored when switched', async () => {
  let auto = true;
  const { page, calls } = await open({ answer: host(() => offer({ auto }), { saveAutoUpdate: (payload) => { auto = payload.enabled; return { ok: true, value: {} }; } }) });
  assert.match(page.text(), /Plugin updates Version v0\.9\.0 · v0\.9\.1 is available/);
  const toggle = () => page.find((n) => n.type === 'input' && n.props['aria-label'] === 'Update automatically')[0];
  assert.equal(toggle().props.checked, true);
  toggle().props.onChange({ target: { checked: false } });
  await page.settle();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.saveAutoUpdate').map((c) => c.payload), [{ enabled: false }]);
  assert.equal(toggle().props.checked, false);
  await click(page, /^Check now$/);
  assert.ok(calls.some((c) => c.method === 'modelgo.updateCheck'));

  const old = await open({ lang: 'zh', answer: host(offer({ mode: 'registry', via: 'registry' })) });
  assert.match(old.page.text(), /这个版本的 DSH 不支持插件自动更新，有新版本时只在这里提示。/);
  assert.equal(old.page.find((n) => n.type === 'input' && n.props['aria-label'] === '自动更新').length, 0);
  const readOnly = await open({ answer: host(offer({ writable: false })) });
  assert.equal(readOnly.page.find((n) => n.type === 'input' && n.props['aria-label'] === 'Update automatically')[0].props.disabled, true);
});

test('the sidebar page carries the same line, with the host\'s access answer', async () => {
  const client = loadClient({ answer: host(offer()), pluginManager: managerWith(() => ({})) });
  const page = client.mount(MAIN, { useRemoteAccess: () => false });
  await page.settle();
  assert.match(page.text(), /Update it from ModelGo's page under Plugins\./);
});

test('the update wording promises nothing it does not do', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host(offer()), pluginManager: managerWith(() => ({})) });
    assert.doesNotMatch(page.text(), /专属|exclusive/i);
  }
});

test('the update line sits under the promo strip, which stays as it is; closing the line touches nothing else', async () => {
  const { page } = await open({ answer: host(offer({ latest: undefined, done: { from: '0.9.0', to: '0.9.1', auto: true, at: 1 } })) });
  const classes = [];
  page.find((n) => { const c = n.props.className ?? ''; if (/(^|\s)(mgo-promo|mgo-update)(\s|$)/.test(c)) classes.push(c.split(' ').find((x) => x === 'mgo-promo' || x === 'mgo-update')); return false; });
  assert.deepEqual(classes, ['mgo-promo', 'mgo-update'], 'promo first, then the update line');
  const promo = page.find((n) => /(^|\s)mgo-promo(\s|$)/.test(n.props.className ?? ''))[0];
  const buttons = (node) => (Array.isArray(node) ? node.flatMap(buttons) : node && typeof node === 'object' ? [...(node.type === 'button' ? [node] : []), ...buttons(node.children)] : []);
  assert.equal(buttons(promo).length, 0, 'the promo strip has no close button');
  await click(page, /^×$/);
  assert.equal(notice(page), undefined);
  assert.ok(page.find((n) => /(^|\s)mgo-promo(\s|$)/.test(n.props.className ?? ''))[0], 'the promo strip is still there');
});

test('a version newer than the one just installed is offered, instead of "updated to"', async () => {
  const { page } = await open({ answer: host(offer({ installed: '0.9.1', latest: '0.9.2', done: { from: '0.9.0', to: '0.9.1', auto: true, at: 1 } })), pluginManager: managerWith(() => ({})) }, { useRemoteAccess: () => true });
  assert.match(page.text(), /ModelGo plugin v0\.9\.2 is available/);
  assert.doesNotMatch(page.text(), /Updated automatically/);
});

// ---------------------------------------------------------------- review round 1

test('5. a failure says what it left: nothing changed, ModelGo stopped mid-way, or unknown; never a blanket "kept"', async () => {
  const cases = [
    [{ step: 'check', result: { changed: false, application: 'failed', error: { code: 'invalid-spec' } } }, /Could not update to v0\.9\.1\. Nothing was changed; v0\.9\.0 keeps working\./],
    [{ step: 'remove', result: { changed: true, application: 'failed', error: { code: 'operation-error' } } }, /DSH stopped ModelGo but could not finish; ModelGo is now off and its files may be gone\. On the Plugins page, turn ModelGo on if it is listed; if not, use Add plugin to install @model-go\/dsh-modelgo-provider again, then turn it on\./],
    [{ step: 'install', result: { changed: true, application: 'failed' } }, /Could not confirm how the update to v0\.9\.1 ended\. Open ModelGo under Plugins to see its version and whether it is on/],
  ];
  for (const [answer, said] of cases) {
    const manager = managerWith(() => ({ ok: true, value: answer }));
    const { page } = await open({ answer: host(offer(), { updateBegin: () => ({ ok: true, value: { to: '0.9.1', registry: REGISTRY } }) }), pluginManager: manager });
    await click(page, /^Update$/);
    await click(page, /^Update now$/);
    await page.settle();
    assert.match(page.text(), said);
    assert.doesNotMatch(page.text(), /DSH kept the current version/);
  }
});

test('5. a failure the record kept, after the page was gone, gives the same guidance', async () => {
  const { page } = await open({ lang: 'zh', answer: host(offer({ latest: undefined, lastFailure: { version: '0.9.1', outcome: 'stopped', auto: true } })) });
  assert.match(page.text(), /自动更新到 v0\.9\.1 没有完成：DSH 停下了 ModelGo，但没能完成更新，ModelGo 现在是停用的，文件也可能已被删掉。请到「插件」页：列表里有 ModelGo 就打开它的开关；没有就点「添加插件」重新安装 @model-go\/dsh-modelgo-provider，装好后打开开关。/);
});

test('5. when the old version could not be put back, it says how to install ModelGo again (it may be gone from the list)', async () => {
  const { page } = await open({ answer: host(offer({ latest: undefined, lastFailure: { version: '0.9.1', outcome: 'broken', auto: true } })) });
  assert.match(page.text(), /The automatic update to v0\.9\.1 did not finish, and the old version could not be put back; ModelGo may be gone from the Plugins page\. Use Add plugin to install @model-go\/dsh-modelgo-provider again, then turn it on\./);
});

test('6. an update under way says who began it', async () => {
  const manual = await open({ answer: host(offer({ pending: { to: '0.9.1', auto: false } })) });
  assert.match(manual.page.text(), /Updating to v0\.9\.1…/);
  assert.doesNotMatch(manual.page.text(), /Updating to v0\.9\.1 automatically/);
  const auto = await open({ answer: host(offer({ pending: { to: '0.9.1', auto: true } })) });
  assert.match(auto.page.text(), /Updating to v0\.9\.1 automatically/);
});

test('7. waiting for a restart comes first, and the check tab offers nothing more (a real view: restart set, no offer)', async () => {
  const { page } = await open({ answer: host(offer({ hmr: false, latest: undefined, via: undefined, restart: '0.9.1', waiting: undefined })) });
  assert.match(page.text(), /v0\.9\.1 is installed and takes effect when DSH restarts\./);
  await click(page, /^Self-check$/);
  assert.doesNotMatch(page.text(), /is available/);
  assert.match(page.text(), /v0\.9\.1 takes effect when DSH restarts/);
});

test('10. the page reads the record again each time it opens, and a confirmation the host no longer backs is not sent', async () => {
  let latest = '0.9.1';
  const manager = managerWith(() => ({ ok: true, value: {} }));
  const client = loadClient({ answer: host(() => offer({ latest }), { updateBegin: () => ({ ok: false, error: { code: 'modelgo/STALE', message: 'changed' } }) }), pluginManager: manager });
  const first = client.mount(PAGE, { view: 'page' });
  await first.settle();
  assert.match(first.text(), /v0\.9\.1 is available/);
  latest = '0.9.2';
  const second = client.mount(PAGE, { view: 'page' });
  await second.settle();
  assert.match(second.text(), /v0\.9\.2 is available/);
  await click(second, /^Update$/);
  await click(second, /^Update now$/);
  await second.settle();
  assert.equal(manager.calls.length, 0, 'the host was not asked');
  assert.match(second.text(), /The version on offer has changed; look again before updating\./);
});

test('without the right to manage plugins, the automatic switch is greyed out and says why', async () => {
  const { page } = await open({ answer: host(offer()) }, { useRemoteAccess: () => false });
  await click(page, /^Self-check$/);
  const toggle = page.find((n) => n.type === 'input' && n.props['aria-label'] === 'Update automatically')[0];
  assert.equal(toggle.props.disabled, true);
  assert.match(page.text(), /Only someone who may manage plugins on this DSH can change this\./);
});

test('1. the wording does not promise that no conversation is ever cut off', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host(offer()), pluginManager: managerWith(() => ({})) });
    await click(page, lang === 'zh' ? /^自检$/ : /^Self-check$/);
    assert.doesNotMatch(page.text(), /不会打断|no conversation is cut off/);
    assert.match(page.text(), lang === 'zh' ? /刚好在更新的几秒内开始的对话可能需要重发/ : /a conversation started in the few seconds of the update may need to be sent again/);
  }
});
