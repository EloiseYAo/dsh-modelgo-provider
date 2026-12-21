/**
 * Runs client.js without a browser: the DSH module loader, the slots it
 * registers into, and just enough of React to mount a component, click and
 * read what it shows.
 */
import fs from 'node:fs';
import vm from 'node:vm';

const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

export function loadClient({ lang = 'en', services = ['connection', 'uiConversation'], answer = async () => ({ ok: true, value: {} }), discover = async () => ({ ok: true, value: ['a'] }), undeclared = [], titles, session, localStorage, workspace } = {}) {
  let current;
  const hook = (create) => { const i = current.at; current.at += 1; return (current.hooks[i] ??= create()); };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.flat(Infinity) } }),
    useState(initial) { const cell = hook(() => ({ value: initial })); return [cell.value, (next) => { cell.value = typeof next === 'function' ? next(cell.value) : next; }]; },
    useRef: (value) => hook(() => ({ current: value })),
    useEffect(run, deps) { const cell = hook(() => ({})); if (!same(cell.deps, deps)) { cell.deps = deps; current.effects.push(() => { cell.undo?.(); cell.undo = run(); }); } },
  };
  const document = { documentElement: { lang }, baseURI: 'http://dsh.local/', head: { appendChild() {} }, getElementById: () => null, createElement: () => ({}) };
  let client;
  vm.runInNewContext(fs.readFileSync(new URL('../../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: ({ factory }) => { client = factory(() => React); } } },
    document, navigator: { language: lang, clipboard: { writeText: async () => {} } }, URL, console, setTimeout: () => 0, clearTimeout() {},
    // Only when a test gives one: browsers in private mode may have none.
    ...(localStorage ? { localStorage } : {}),
  });

  const slots = new Map();
  const definitions = [];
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
      credentials: { status: async () => ({ ok: true, value: {} }) },
      llm: { discoverModels: discover },
      // The host's Session calls, when a test gives them (`selectModel`).
      ...(session ? { session } : {}),
    },
    connection: { rpc: { call: async (_channel, method, payload) => { calls.push({ method, payload: structuredClone(payload) }); return answer(method.replace('modelgo.', ''), payload); } } },
    uiConversation: { events: { register: (definition) => definitions.push(definition) } },
    layout: { selectPanel: (id) => nav.push(['selectPanel', id]) },
    uiWorkspace: { startSession: (...args) => nav.push(['startSession', ...args]) },
    // The host's public session list, with the titles a test gives.
    sessions: { list: { getSnapshot: () => ({ ids: Object.keys(titles ?? {}), byId: Object.fromEntries(Object.entries(titles ?? {}).map(([id, row]) => [id, { id, ...(typeof row === 'string' ? { title: row } : row) }])) }), subscribe: () => () => {} } },
    // The host's New Session, when a test gives it (`startSession`).
    ...(workspace ? { uiWorkspace: workspace } : {}),
    effect: (run) => run(),
    inject: (names, run) => { if (names.every((name) => services.includes(name) || (name === 'remote.session' && session) || (name === 'uiWorkspace' && workspace))) run(ctx); },
  };
  client.apply(ctx);

  /** Mount one registered component; `html()` is its visible text, `find()` its elements. */
  const mount = (slot, props = {}) => {
    const { options, component } = slots.get(slot);
    const instances = new Map();
    let tree;
    const expand = (node, at) => {
      if (Array.isArray(node)) return node.map((child, i) => expand(child, `${at}/${child?.props?.key ?? i}`));
      if (node == null || typeof node !== 'object') return node;
      if (typeof node.type !== 'function') return { ...node, children: expand(node.props.children, at) };
      const name = `${at}:${node.type.name}`;
      const mine = instances.get(name) ?? instances.set(name, { hooks: [] }).get(name);
      [current, mine.at, mine.effects] = [mine, 0, []];
      const out = node.type(node.props);
      const { effects } = mine;
      const expanded = expand(out, name);
      for (const run of effects) run();
      return expanded;
    };
    const settle = async () => { for (let i = 0; i < 12; i += 1) { tree = expand({ type: component, props: { ...options.inject?.(), ...props } }, ''); await new Promise((done) => setImmediate(done)); } };
    const walk = (node, visit) => { if (Array.isArray(node)) node.forEach((child) => walk(child, visit)); else if (node && typeof node === 'object') { visit(node); walk(node.children, visit); } };
    const text = (node) => (Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
    return {
      settle,
      text: () => text(tree).replace(/\s+/g, ' ').trim(),
      find: (test) => { const found = []; walk(tree, (node) => { if (test(node, text(node).trim())) found.push(node); }); return found; },
    };
  };
  return { slots, definitions, calls, nav, mount };
}
