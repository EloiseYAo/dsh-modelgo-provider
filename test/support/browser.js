/**
 * Runs client.js without a browser: the DSH module loader, the slots it
 * registers into, and just enough of React to mount a component, click and
 * read what it shows.
 */
import fs from 'node:fs';
import vm from 'node:vm';

const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

/**
 * A small stand-in for the host's per-session fold (uiConversation.binding →
 * target): every Definition of the target runs over the session's events in
 * order, and the target's builder gets the nodes they build. `events` maps a
 * session id to its loaded events; `fold: false` is a host without targets.
 */
const conversationHost = (definitions, viewDefs, events, fold) => {
  const service = { events: { register: (definition) => definitions.push(definition) } };
  if (fold === false) return service;
  service.views = { register: (definition) => viewDefs.push(definition) };
  service.binding = (sessionId) => ({
    target(target) {
      const view = viewDefs.find((v) => v.target === target);
      const builder = view.create();
      const build = () => {
        const contexts = new Map();
        for (const definition of definitions.filter((d) => d.target === target)) {
          for (const event of events?.[sessionId] ?? []) {
            const match = definition.match(event);
            if (!match) continue;
            const key = `${definition.kind}:${match.id}`;
            const context = contexts.get(key);
            if (!context) {
              contexts.set(key, { definition, key, kind: definition.kind, id: match.id, state: definition.start({}, { event }, { previous: () => undefined }) });
            } else context.state = definition.update({ state: context.state }, { event });
          }
        }
        return builder.replace({ nodes: [...contexts.values()].map((c) => c.definition.buildViewNode(c)).filter(Boolean), timeline: { turnOrder: [], turns: new Map() } });
      };
      let snapshot = build();
      return { getSnapshot: () => snapshot, subscribe: () => { snapshot = build(); return () => {}; } };
    },
  });
  return service;
};

export function loadClient({ lang = 'en', services = ['connection', 'uiConversation'], answer = async () => ({ ok: true, value: {} }), discover = async () => ({ ok: true, value: ['a'] }), undeclared = [], titles, session, localStorage, workspace, events, fold, pluginManager, timers, visibility = 'visible', reducedMotion, dom, elementFor, clock, MutationObserver, credentials } = {}) {
  let current;
  const hook = (create) => { const i = current.at; current.at += 1; return (current.hooks[i] ??= create()); };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.flat(Infinity) } }),
    useState(initial) { const cell = hook(() => ({ value: typeof initial === 'function' ? initial() : initial })); return [cell.value, (next) => { cell.value = typeof next === 'function' ? next(cell.value) : next; }]; },
    useRef: (value) => hook(() => ({ current: value })),
    useEffect(run, deps) { const cell = hook(() => ({})); if (!same(cell.deps, deps)) { cell.deps = deps; current.effects.push(() => { cell.undo?.(); cell.undo = run(); }); } },
  };
  const docListeners = {};
  const document = {
    documentElement: { lang }, baseURI: 'http://dsh.local/', head: { appendChild() {} }, getElementById: () => null, createElement: () => (dom ? dom.make() : {}),
    // A page body, only when a test gives one ({ body, make }).
    ...(dom ? { body: dom.body } : {}),
    visibilityState: visibility,
    addEventListener: (name, listener) => { (docListeners[name] ??= new Set()).add(listener); },
    removeEventListener: (name, listener) => { docListeners[name]?.delete(listener); },
  };
  const ReactDOM = { createPortal: (child, target) => ({ type: 'portal', props: { target, children: [child] } }) };
  let client;
  const winListeners = {};
  const window = {
    innerWidth: 1000, innerHeight: 800,
    addEventListener: (name, listener) => { (winListeners[name] ??= new Set()).add(listener); },
    removeEventListener: (name, listener) => { winListeners[name]?.delete(listener); },
    __ModuleLoader__: { load: ({ factory }) => { client = factory((name) => name === 'react-dom' ? ReactDOM : React); } },
  };
  vm.runInNewContext(fs.readFileSync(new URL('../../client.js', import.meta.url), 'utf8'), {
    window, document, navigator: { language: lang, clipboard: { writeText: async () => {} } }, URL, console,
    // Timers run only when a test brings its own (to watch them); otherwise nothing is scheduled.
    setTimeout: timers?.setTimeout ?? (() => 0), clearTimeout: timers?.clearTimeout ?? (() => {}),
    AbortController, crypto: globalThis.crypto,
    // The page's clock, when a test moves it.
    ...(clock ? { Date: class extends Date { constructor(...args) { if (args.length) super(...args); else super(clock()); } static now() { return clock(); } } } : {}),
    ...(reducedMotion ? { matchMedia: () => reducedMotion } : {}),
    // Only when a test gives one: browsers in private mode may have none.
    ...(localStorage ? { localStorage } : {}),
    // Only when a test drives one.
    ...(MutationObserver ? { MutationObserver } : {}),
  });

  const slots = new Map();
  const remoteListeners = {};
  const definitions = [];
  const viewDefs = [];
  const calls = [];
  // What the plugin asked of the host's navigation (layout, uiWorkspace), when a test offers them.
  const nav = [];
  const ctx = {
    // A slot this host does not declare never runs its inject, as in DSH.
    slots: {
      inject: (name, run) => (undeclared.includes(name) ? undefined : run()),
      register: (options, component) => {
        const id = `${options.name}#${options.key ?? options.id}`;
        slots.set(id, { options, component });
        return () => slots.delete(id);
      },
    },
    remote: {
      credentials: { status: async () => ({ ok: true, value: {} }), set: async () => ({ ok: true, value: {} }), unset: async () => ({ ok: true, value: {} }), ...credentials },
      llm: { discoverModels: discover },
      // The host's Session calls, when a test gives them (`selectModel`).
      ...(session ? { session } : {}),
      // The host's plugin manager, when a test gives it (`updateBundle`), and its events.
      ...(pluginManager ? { pluginManager } : {}),
      $on: (name, listener) => { (remoteListeners[name] ??= new Set()).add(listener); return () => remoteListeners[name].delete(listener); },
    },
    connection: { rpc: { call: async (_channel, method, payload, signal) => { calls.push({ method, payload: structuredClone(payload) }); return answer(method.replace('modelgo.', ''), payload, signal); } } },
    uiConversation: conversationHost(definitions, viewDefs, events, fold),
    layout: { selectPanel: (id) => nav.push(['selectPanel', id]) },
    uiWorkspace: { startSession: (...args) => nav.push(['startSession', ...args]) },
    // The host's public session list, with the titles a test gives.
    sessions: { list: { getSnapshot: () => ({ ids: Object.keys(titles ?? {}), byId: Object.fromEntries(Object.entries(titles ?? {}).map(([id, row]) => [id, { id, ...(typeof row === 'string' ? { title: row } : row) }])) }), subscribe: () => () => {} } },
    // The host's New Session, when a test gives it (`startSession`).
    ...(workspace ? { uiWorkspace: workspace } : {}),
    effect: (run) => run(),
    inject: (names, run) => { if (names.every((name) => services.includes(name) || (name === 'remote.session' && session) || (name === 'remote.pluginManager' && pluginManager) || (name === 'uiWorkspace' && workspace))) run(ctx); },
  };
  client.apply(ctx);

  /** Mount one registered component; `html()` is its visible text, `find()` its elements. */
  const mount = (slot, props = {}) => {
    const { options, component } = slots.get(slot);
    const instances = new Map();
    let tree;
    let drawn = new Set();
    const expand = (node, at) => {
      if (Array.isArray(node)) return node.map((child, i) => expand(child, `${at}/${child?.props?.key ?? i}`));
      if (node == null || typeof node !== 'object') return node;
      if (typeof node.type !== 'function') {
        if (elementFor && node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = elementFor(node);
        return { ...node, children: expand(node.props.children, at) };
      }
      const name = `${at}:${node.type.name}`;
      drawn.add(name);
      const mine = instances.get(name) ?? instances.set(name, { hooks: [] }).get(name);
      [current, mine.at, mine.effects] = [mine, 0, []];
      const out = node.type(node.props);
      const { effects } = mine;
      const expanded = expand(out, name);
      for (const run of effects) run();
      return expanded;
    };
    // A component that is no longer drawn is gone, as in React: its effects are undone and its state is forgotten.
    const leave = () => { for (const [name, { hooks }] of instances) if (!drawn.has(name)) { instances.delete(name); for (const cell of hooks) cell.undo?.(); } };
    const settle = async () => { for (let i = 0; i < 12; i += 1) { drawn = new Set(); tree = expand({ type: component, props: { ...options.inject?.(props.sessionId), ...props } }, ''); leave(); await new Promise((done) => setImmediate(done)); } };
    const walk = (node, visit) => { if (Array.isArray(node)) node.forEach((child) => walk(child, visit)); else if (node && typeof node === 'object') { visit(node); walk(node.children, visit); } };
    const text = (node) => (Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
    return {
      settle,
      text: () => text(tree).replace(/\s+/g, ' ').trim(),
      find: (test) => { const found = []; walk(tree, (node) => { if (test(node, text(node).trim())) found.push(node); }); return found; },
    };
  };
  /** A host event, as `ctx.remote.$on` delivers it. */
  const emit = (name, payload) => { for (const listener of remoteListeners[name] ?? []) listener(payload); };
  /** The tab comes back into view (`visibilitychange`). */
  const visible = () => { document.visibilityState = 'visible'; for (const listener of docListeners.visibilitychange ?? []) listener(); };
  /** The tab goes out of view. */
  const hidden = () => { document.visibilityState = 'hidden'; for (const listener of docListeners.visibilitychange ?? []) listener(); };
  /** Something the reader does anywhere on the page (`pointerdown`, `keydown`). */
  const onDocument = (name, event) => { for (const listener of [...docListeners[name] ?? []]) listener(event); };
  /** The window changes size. */
  const resize = (width, height) => { Object.assign(window, { innerWidth: width, innerHeight: height }); for (const listener of [...winListeners.resize ?? []]) listener(); };
  /** How many listeners the page and the window have, by event. */
  const pageListeners = () => Object.fromEntries(Object.entries({ ...docListeners, ...winListeners }).filter(([, set]) => set.size).map(([name, set]) => [name, set.size]));
  /** How many of the plugin's listeners a host event has. */
  const listening = (name) => remoteListeners[name]?.size ?? 0;
  return { slots, definitions, calls, nav, mount, emit, listening, visible, hidden, onDocument, resize, pageListeners };
}
