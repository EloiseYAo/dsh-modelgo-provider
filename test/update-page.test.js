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
  assert.match(page.text(), /Update from v0\.9\.0 to v0\.9\.1\. DSH stops ModelGo before installing the new version, so a ModelGo conversation in progress may be cut off\. If the install fails, DSH tries to put v0\.9\.0 back; that is not guaranteed\./);
  await click(page, /^Cancel$/);
  assert.equal(manager.calls.length, 0);
  await click(page, /^Update$/);
  await click(page, /^Update now$/);
  assert.deepEqual(calls.filter((c) => /^modelgo\.update(Begin|Finish)$/.test(c.method)).map((c) => [c.method, { ...c.payload, id: /^[a-f0-9]{16}$/.test(c.payload.id) }]), [['modelgo.updateBegin', { to: '0.9.1', id: true }]]);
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
  // Reported too, to whichever copy runs now (review round 2, M3): the record no longer guesses from version numbers.
  const finish = calls.filter((c) => c.method === 'modelgo.updateFinish');
  assert.equal(finish.length, 1);
  assert.equal(finish[0].payload.application, 'applied');
});

test('without live reload: installed for the next start, and the record is told', async () => {
  const manager = managerWith(() => ({ ok: true, value: { from: '0.9.0', to: '0.9.1', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr' } } }));
  const { page, calls } = await open({ lang: 'zh', answer: host(offer({ hmr: false })), pluginManager: manager });
  assert.match(page.text(), /ModelGo 插件有新版本 v0\.9\.1/);
  await click(page, /^更新$/);
  await click(page, /^确认更新$/);
  assert.match(page.text(), /已安装 v0\.9\.1，重启 DSH 后生效。/);
  const finish = calls.find((c) => c.method === 'modelgo.updateFinish');
  assert.deepEqual(finish.payload, { id: calls.find((c) => c.method === 'modelgo.updateBegin').payload.id, to: '0.9.1', application: 'restart-required', step: 'install', changed: true });
});

test('a failed install the host undid, one it could not undo, and a dropped connection each say what is true now', async () => {
  for (const [answer, said] of [
    [{ ok: true, value: { step: 'install', result: { application: 'failed', error: { code: 'operation-error' } }, restore: { application: 'applied' } } }, /Could not update to v0\.9\.1\. DSH put v0\.9\.0 back, and it works as before\./],
    [{ ok: true, value: { step: 'install', result: { application: 'failed' }, restore: { application: 'failed' } } }, /the old version could not be put back; ModelGo may be gone from the Plugins page\. Use Add plugin to install @model-go\/dsh-modelgo-provider again, then turn it on\./],
    [{ ok: true, value: { step: 'check', result: { changed: false, application: 'failed', error: { code: 'invalid-spec' } } } }, /Could not update to v0\.9\.1\. Nothing was changed; v0\.9\.0 keeps working\./],
    [{ ok: false, error: { message: 'socket closed' } }, /The connection to DSH dropped, so the result is unknown; DSH may still be installing\. Do not quit DSH;/],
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
  assert.match(page.text(), /The last update has not been answered yet, so another cannot begin\./);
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

test('self-check keeps update conditions in a keyboard-accessible tooltip beside the heading', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host(offer()) });
    const hint = page.find((n) => n.props.id === 'mgo-update-hint')[0].children.join('');
    assert.match(hint, /24 /);
    assert.doesNotMatch(hint, /10 |1–2/);
    const info = page.find((n) => n.props['aria-describedby'] === 'mgo-update-rules')[0];
    assert.equal(info.props.tabIndex, 0);
    assert.equal(typeof info.props.onMouseEnter, 'function');
    assert.equal(typeof info.props.onFocus, 'function');
    assert.equal(typeof info.props.onKeyDown, 'function');
    assert.equal(page.find((n) => n.props.id === 'mgo-update-rules' && n.props.role === 'tooltip')[0].children.flat().length, 3);
    if (lang === 'zh') {
      assert.match(page.text(), /检测 API 密钥、网络连接、模型配置及插件版本。自检过程不调用模型，不产生费用。/);
      assert.match(page.text(), /最近 10 分钟.*1–2 分钟.*重启 DSH/);
    }
  }
});

test('the check tab: the version, "Check now", and "Update automatically", off by default and stored when switched on', async () => {
  let auto = false;
  const { page, calls } = await open({ answer: host(() => offer({ auto }), { saveAutoUpdate: (payload) => { auto = payload.enabled; return { ok: true, value: {} }; } }) });
  assert.match(page.text(), /Plugin updates Version v0\.9\.0 · v0\.9\.1 is available/);
  const toggle = () => page.find((n) => n.type === 'input' && n.props['aria-label'] === 'Update automatically')[0];
  assert.equal(toggle().props.checked, false);
  toggle().props.onChange({ target: { checked: true } });
  await page.settle();
  assert.deepEqual(calls.filter((c) => c.method === 'modelgo.saveAutoUpdate').map((c) => c.payload), [{ enabled: true }]);
  assert.equal(toggle().props.checked, true);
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
    [{ step: 'install', result: { changed: true, application: 'failed' } }, /Could not confirm how the update to v0\.9\.1 ended; DSH may still be installing\. Do not quit DSH; later, open ModelGo under Plugins to see its version and whether it is on\./],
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
  await click(page, /^Self-check and updates/);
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
  await click(page, /^Self-check and updates/);
  const toggle = page.find((n) => n.type === 'input' && n.props['aria-label'] === 'Update automatically')[0];
  assert.equal(toggle.props.disabled, true);
  assert.match(page.text(), /Only someone who may manage plugins on this DSH can change this\./);
});

test('1. the wording does not promise that no conversation is ever cut off', async () => {
  for (const lang of ['zh', 'en']) {
    const { page } = await open({ lang, answer: host(offer()), pluginManager: managerWith(() => ({})) });
    await click(page, lang === 'zh' ? /^连接自检与更新/ : /^Self-check and updates/);
    assert.doesNotMatch(page.text(), /不会打断|no conversation is cut off/);
    assert.match(page.text(), lang === 'zh' ? /插件将暂时不可用.*部分请求可能需要重试/ : /plugin is temporarily unavailable.*may need to retry some requests/);
  }
});

// ---------------------------------------------------------------- review round 2

test('M1. the confirmation is refused when the version cannot be looked up now', async () => {
  const manager = managerWith(() => assert.fail('not handed over'));
  const { page } = await open({ lang: 'zh', answer: host(offer(), { updateBegin: () => ({ ok: false, error: { code: 'modelgo/UNCHECKED', message: 'x' } }) }), pluginManager: manager });
  await click(page, /^更新$/);
  await click(page, /^确认更新$/);
  assert.match(page.text(), /现在查不到版本信息，请稍后再试。/);
  assert.equal(manager.calls.length, 0);
});

test('M3/S3. every answer goes back with the update\'s id, applied included; one that cannot be delivered is kept and sent next time', async () => {
  let sent;
  const store = new Map();
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  {
    const manager = managerWith(() => ({ ok: true, value: { step: 'install', result: { changed: true, application: 'applied' } } }));
    const { page, calls } = await open({ localStorage, answer: host(offer(), { updateBegin: (p) => ({ ok: true, value: { id: 'a1b2c3d4e5f60718', to: p.to, registry: REGISTRY } }) }), pluginManager: manager });
    await click(page, /^Update$/);
    await click(page, /^Update now$/);
    const finish = calls.filter((c) => c.method === 'modelgo.updateFinish');
    assert.equal(finish.length, 1);
    sent = calls.find((c) => c.method === 'modelgo.updateBegin').payload.id;
    assert.match(sent, /^[a-f0-9]{16}$/);
    assert.equal(finish[0].payload.id, sent);
    assert.equal(finish[0].payload.application, 'applied');
  }
  {
    // The plugin is gone when the answer comes (its removal failed): the answer waits in the browser.
    const manager = managerWith(() => ({ ok: true, value: { step: 'remove', result: { changed: true, application: 'failed' } } }));
    const { page, calls } = await open({ localStorage, answer: host(offer(), { updateBegin: (p) => ({ ok: true, value: { id: p.id, to: p.to, registry: REGISTRY } }), updateFinish: () => ({ ok: false, error: { code: 'NOT_FOUND' } }) }), pluginManager: manager });
    await click(page, /^Update$/);
    await click(page, /^Update now$/);
    assert.equal(store.size, 1);
    sent = calls.find((c) => c.method === 'modelgo.updateBegin').payload.id;
  }
  {
    const { calls } = await open({ localStorage, answer: host(offer({ latest: undefined })) });
    const finish = calls.filter((c) => c.method === 'modelgo.updateFinish');
    assert.equal(finish.length, 1, 'sent when the page opens again');
    assert.equal(finish[0].payload.id, sent);
    assert.equal(finish[0].payload.step, 'remove');
    assert.equal(store.size, 0, 'and forgotten once delivered');
  }
});

test('M3. an update whose end nobody could confirm says only what is known now', async () => {
  const { page } = await open({ lang: 'zh', answer: host(offer({ latest: undefined, lastFailure: { version: '0.9.1', outcome: 'unknown', auto: true } })) });
  assert.match(page.text(), /没能确认自动更新到 v0\.9\.1 的结果，现在运行的是 v0\.9\.0。/);
  assert.doesNotMatch(page.text(), /没有成功|照常|已恢复|已自动更新/);
});

test('S1. the page\'s update waiting for a restart says to restart first', async () => {
  const manager = managerWith(() => assert.fail('not handed over'));
  const { page } = await open({ answer: host(offer(), { updateBegin: () => ({ ok: false, error: { code: 'modelgo/RESTART' } }) }), pluginManager: manager });
  await click(page, /^Update$/);
  await click(page, /^Update now$/);
  assert.match(page.text(), /An update waits for a DSH restart; restart DSH first\./);
});

test('S2. the confirmation promises no rollback, and says nothing stops where DSH has no live reload', async () => {
  {
    const { page } = await open({ answer: host(offer()), pluginManager: managerWith(() => ({})) });
    await click(page, /^Update$/);
    assert.match(page.text(), /a ModelGo conversation in progress may be cut off\. If the install fails, DSH tries to put v0\.9\.0 back; that is not guaranteed\./);
  }
  {
    const { page } = await open({ lang: 'zh', answer: host(offer({ hmr: false })), pluginManager: managerWith(() => ({})) });
    await click(page, /^更新$/);
    assert.match(page.text(), /将从 v0\.9\.0 更新到 v0\.9\.1。DSH 会把新版本装在当前版本旁边，重启 DSH 后生效，不会停下正在运行的对话。/);
    assert.doesNotMatch(page.text(), /先停下 ModelGo|尝试装回/);
  }
  {
    const { page } = await open({ lang: 'zh', answer: host(offer({ hmr: false, pending: { to: '0.9.1', auto: true } })) });
    assert.match(page.text(), /正在自动更新到 v0\.9\.1。/);
    assert.doesNotMatch(page.text(), /短暂停止/);
  }
});

test('S2. put back but not known to run, and an empty restore, are said as such', async () => {
  const cases = [
    [{ step: 'install', result: { changed: true, application: 'failed' }, restore: { application: 'restart-required' } }, /DSH installed v0\.9\.0 again, but it may need a DSH restart or a look at the Plugins page before it runs\./],
    [{ step: 'install', result: { changed: true, application: 'failed' }, restore: {} }, /Could not confirm how the update to v0\.9\.1 ended/],
  ];
  for (const [answer, said] of cases) {
    const manager = managerWith(() => ({ ok: true, value: answer }));
    const { page, calls } = await open({ answer: host(offer()), pluginManager: manager });
    await click(page, /^Update$/);
    await click(page, /^Update now$/);
    assert.match(page.text(), said);
    assert.doesNotMatch(page.text(), /works as before/);
    const sent = calls.find((c) => c.method === 'modelgo.updateFinish').payload;
    // A restore without a stated result goes back as such, so the record says unknown too.
    if (!answer.restore.application) assert.equal(sent.restore, '');
  }
});

test('S7. the page reads the record again when it becomes visible', async () => {
  let value = offer({ pending: { to: '0.9.1', auto: true } });
  const { page, visible } = await open({ answer: host(() => value) });
  assert.match(page.text(), /Updating to v0\.9\.1 automatically/);
  value = offer({ latest: undefined, done: { from: '0.9.0', to: '0.9.1', auto: true } });
  visible();
  await page.settle();
  assert.match(page.text(), /Updated automatically to v0\.9\.1\./);
});

test('a failure line closes with one ×', async () => {
  let value = offer({ latest: '0.9.1' });
  const manager = managerWith(() => ({ ok: true, value: { step: 'remove', result: { changed: true, application: 'failed' } } }));
  const { page, calls } = await open({ answer: host(() => value, { updateDismiss: () => { value = offer({ latest: undefined }); return { ok: true, value: {} }; } }), pluginManager: manager });
  await click(page, /^Update$/);
  value = offer({ latest: undefined, lastFailure: { version: '0.9.1', outcome: 'stopped', auto: false } });
  await click(page, /^Update now$/);
  assert.match(page.text(), /DSH stopped ModelGo/);
  await click(page, /^×$/);
  assert.doesNotMatch(page.text(), /DSH stopped ModelGo/);
  assert.ok(calls.some((c) => c.method === 'modelgo.updateDismiss'));
});

test('automatic updates unavailable on this DSH: the switch is off and greyed, with the reason', async () => {
  const { page } = await open({ answer: host(offer({ autoBroken: true })) });
  await click(page, /^Self-check and updates/);
  const sw = page.find((n) => n.props?.role === 'switch')[0];
  assert.equal(sw.props.disabled, true);
  assert.equal(sw.props.checked, false);
  assert.match(page.text(), /Automatic updates are not available on this DSH/);
});

test('the setting\'s description gives the quiet time the plugin uses', async () => {
  const fs = await import('node:fs');
  const index = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /two minutes/);
  assert.match(index, /QUIET_MS \/ 60_000/);
});
