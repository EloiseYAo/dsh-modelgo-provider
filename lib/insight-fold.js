/**
 * What one session's log says, as numbers.
 *
 * {@link Fold} takes a session's events in order (DSH's session format 4) and
 * keeps counts: tokens by hour, provider and model, what the input and the
 * output were made of, how the time went, which tools, skills and programs
 * ran. Its state is plain JSON, so a log that grew is read on from where it
 * stopped. The state holds **no text of the conversation**: names (models,
 * tools, skills, programs), counts, times and ids only. Message text, command
 * lines, file contents, and arguments are measured or matched, then dropped.
 *
 * Tokens: a call's input (input + cache read + cache write, as the provider
 * reported them) is spread over the classes of lib/breakdown.js in proportion
 * to the estimated size of what was in the context at that moment; its output
 * over thinking, text and tool-call arguments. Each split is in whole tokens
 * and adds up to the reported figure exactly ({@link spread}).
 *
 * A forked session's log starts with a copy of its parent's. What comes before
 * the last `session/end-seed` marked `inherited` belongs to the parent: it
 * fills the context, and counts nothing here.
 *
 * Time of a turn: waiting for a model's first output, the model writing, tools
 * running, waiting for the user (an approval, a question), and the rest. The
 * five never overlap and add up to the turn.
 *
 * With `detail`, the same pass also collects the lists the page shows for one
 * session (steps, context events, files, commands, what is in the context
 * now). They go to the page and are never stored.
 */
import { INPUT_PARTS, messageParts, textTokens, toolTokens } from './breakdown.js';
import { programOf } from './insight-program.js';
import { dayOf } from './usage.js';

/** Bumped when the fold reads a log differently: states of another version are read again from the start. */
export const FOLD_VERSION = 3;
/** Classes of a call's output: thinking, text, tool-call arguments. */
export const OUTPUT_PARTS = ['ot', 'ox', 'oa'];
/**
 * Times outside these are a broken clock or a broken log. The floor is the year chats that DSH can import
 * begin (an import keeps their own times); a day ahead allows for a clock that was set back.
 */
export const TIME_FLOOR = Date.UTC(2023, 0, 1);
export const TIME_AHEAD_MS = 24 * 60 * 60 * 1000;
/** Where a turn's time goes. */
export const TIME_PARTS = ['wait', 'write', 'tools', 'user', 'rest'];
/** At most this many of each list in a session's detail, the latest (files and context items: the largest). */
export const DETAIL_MAX = Object.freeze({ steps: 1500, events: 500, files: 300, commands: 500, items: 300, tools: 300 });

const NAME_MAX = 80;
const DAY_NAMES = 2000;
const OPEN_CALLS = 2000;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const whole = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
/** A name as kept: one line, short. Anything that is not a text is no name. */
const nameOf = (value) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) : undefined);
const put = (map, key, make) => (Object.hasOwn(map, key) ? map[key] : (map[key] = make()));
/** `__proto__` and the like must be ordinary keys. */
const dict = (from) => Object.assign(Object.create(null), from);

/**
 * Whole numbers in proportion to `weights`, adding up to `total` exactly (the
 * largest remainders take what rounding leaves). Without any weight, `other` takes it all.
 */
export function spread(total, weights, other) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const sum = entries.reduce((a, [, w]) => a + w, 0);
  if (!(total > 0)) return {};
  if (!(sum > 0)) return { [other]: total };
  const out = {};
  let left = total;
  const rest = entries.map(([key, w]) => {
    const exact = (total * w) / sum;
    const n = Math.floor(exact);
    out[key] = n; left -= n;
    return [key, exact - n];
  }).sort((a, b) => b[1] - a[1]);
  for (let k = 0; left > 0; k = (k + 1) % rest.length, left -= 1) out[rest[k][0]] += 1;
  for (const key of Object.keys(out)) if (!out[key]) delete out[key];
  return out;
}

const SHELLS = new Set(['bash', 'pwsh']);

/** The exit marker DSH ends a failed command's output with (dsh-tool-bash render). */
const FAILED_TAIL = /\[(?:exit code: (-?\d+)|timed out after \d+ms|killed by signal: \w+|stopped: [^\]\n]*)\]\s*$/;
const tailOf = (message) => { const last = Array.isArray(message?.content) ? message.content.at(-1) : undefined; return typeof last?.text === 'string' ? last.text.slice(-300) : ''; };

const FILE_TOOLS = { read: 'r', read_image: 'r', write: 'w', edit: 'w', apply_patch: 'w', str_replace_editor: 'w', grep: 's', glob: 's' };
const parseArgs = (raw) => { if (isObject(raw)) return raw; try { const v = JSON.parse(raw); return isObject(v) ? v : {}; } catch { return {}; } };
/** The files a call names, with what it does to each. */
function filesOf(tool, args) {
  const kind = FILE_TOOLS[tool];
  if (!kind) return [];
  if (tool === 'apply_patch') return [...String(args.input ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => [m[1].trim(), 'w']);
  const file = typeof args.file_path === 'string' ? args.file_path : args.path;
  if (typeof file !== 'string' || !file) return [];
  return [[file, tool === 'str_replace_editor' && args.command === 'view' ? 'r' : kind]];
}
/** Lines added and removed by one applied hunk: what is left once the lines both sides share at each end are set aside. */
function linesChanged(diff) {
  const before = typeof diff?.oldText === 'string' ? diff.oldText.split('\n') : [];
  const after = typeof diff?.newText === 'string' ? diff.newText.split('\n') : [];
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return [after.length - head - tail, before.length - head - tail];
}

/** Total length of the union of `[start, end]` spans, less what `without` covers. */
function covered(spans, without = []) {
  const merge = (list) => {
    const out = [];
    for (const [a, b] of list.filter(([x, y]) => y > x).sort((p, q) => p[0] - q[0])) {
      const last = out.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
    }
    return out;
  };
  const holes = merge(without);
  let sum = 0;
  for (const [a, b] of merge(spans)) {
    sum += b - a;
    for (const [x, y] of holes) sum -= Math.max(0, Math.min(b, y) - Math.max(a, x));
  }
  return sum;
}

const USER_KINDS = new Set(['user', 'retry', 'user-question-reply']);
const isStream = (record) => record?.type === 'text-chunks' || record?.type === 'reasoning-chunks' || record?.type === 'tool-call-chunks';
/** When a reply's first output arrived: its first run of text, thinking or arguments. */
const firstOutput = (stream) => {
  if (!Array.isArray(stream)) return undefined;
  for (const record of stream) if (isStream(record) && Number.isFinite(record.time0)) return record.time0;
  return undefined;
};

/** What a day counts beside its times and its names. */
export const DAY_COUNTS = ['turns', 'steps', 'asks', 'stopped', 'failed', 'retries', 'unmetered', 'compactions', 'prunes', 'firsts', 'firstMs'];
const newDay = () => ({ turns: 0, steps: 0, asks: 0, stopped: 0, failed: 0, retries: 0, unmetered: 0, compactions: 0, prunes: 0, time: { wait: 0, write: 0, tools: 0, user: 0, rest: 0 }, firsts: 0, firstMs: 0, tools: dict(), skills: dict(), programs: dict() });
const newBucket = () => ({ n: 0, i: 0, o: 0, cr: 0, cw: 0, parts: {}, money: dict(), none: {} });

export class Fold {
  /**
   * @param options.state - what {@link state} gave last time, to go on from.
   * @param options.compare - lib/insight-price.js `comparer(...)`: asked once per call, when it is read.
   * @param options.ownProviders - provider routes that are ModelGo's own: their calls are not compared.
   * @param options.detail - collect the session's lists too.
   * @param options.now - times later than a day after this are not believed ({@link TIME_AHEAD_MS}).
   */
  constructor({ state, compare = () => ({ why: 'time' }), ownProviders = ['modelgo'], detail = false, now = Date.now() } = {}) {
    this.latest = now + TIME_AHEAD_MS;
    this.compare = compare;
    this.own = new Set(ownProviders);
    const from = state?.v === FOLD_VERSION ? structuredClone(state) : undefined;
    this.s = from ?? { v: FOLD_VERSION, seq: 0, head: {}, nodes: [], td: 0, open: [], days: dict(), hours: dict(), agents: 0, tasks: dict() };
    // Read back from JSON these are ordinary objects: a tool named `__proto__` must stay a key.
    this.s.days = dict(this.s.days); this.s.hours = dict(this.s.hours); this.s.tasks = dict(this.s.tasks);
    for (const day of Object.values(this.s.days)) for (const map of ['tools', 'skills', 'programs']) day[map] = dict(day[map]);
    this.open = new Map(this.s.open);
    this.sums = {};
    for (const [, parts] of this.s.nodes) this.sum(parts, 1);
    this.detail = detail ? { steps: [], events: [], files: new Map(), commands: [], names: new Map(), tools: [], dropped: { steps: 0, events: 0, commands: 0 } } : undefined;
  }

  /** Whether a time can be when something happened. */
  sane(time) { return Number.isFinite(time) && time >= TIME_FLOOR && time <= this.latest; }

  /** The state to keep, as plain JSON. */
  state() { return { ...this.s, open: [...this.open].slice(-OPEN_CALLS) }; }

  sum(parts, sign) { for (const key in parts) this.sums[key] = (this.sums[key] ?? 0) + sign * parts[key]; }

  day(time) { return put(this.s.days, dayOf(time), newDay); }

  tally(time, map, name) {
    const names = this.day(time)[map];
    // A log with thousands of different names in a day keeps the first ones apart and the rest together.
    const key = Object.hasOwn(names, name) || Object.keys(names).length < DAY_NAMES ? name : 'other';
    const t = put(names, key, () => ({ n: 0, bad: 0, ms: 0, last: 0 }));
    t.last = Math.max(t.last, time);
    return t;
  }

  note(kind, event, extra) {
    if (!this.detail) return;
    const list = this.detail.events;
    list.push({ t: event.time, kind, ...(this.s.turn ? { turn: this.s.turn.n } : {}), ...extra });
    if (list.length > DETAIL_MAX.events) { list.shift(); this.detail.dropped.events += 1; }
  }

  /** Take the header line (or the host's header object). */
  header(head) {
    this.s.head = {
      ...(typeof head.id === 'string' ? { id: head.id } : {}),
      ...(this.sane(head.createdAt) ? { at: head.createdAt } : {}),
      ...(typeof head.cwd === 'string' ? { cwd: head.cwd } : {}),
      ...(typeof head.parentSession === 'string' ? { parent: head.parentSession } : {}),
      ...(typeof head.origin === 'string' ? { origin: head.origin } : {}),
      ...(Number.isInteger(head.delegationDepth) && head.delegationDepth > 0 ? { depth: head.delegationDepth } : {}),
    };
  }

  /**
   * Take one event. One it does not know, or that is not shaped as expected, counts nothing. A time that
   * cannot be is not used: the event is taken at the time of the one before it (its tokens were spent all the
   * same), and left out and counted when there is none.
   */
  take(event) {
    if (event.type === 'session') { this.header(event); return; }
    if (!Number.isInteger(event.seq)) return;
    // The file was cut back and written on differently: what was counted no longer holds.
    if (event.seq < this.s.seq) throw Object.assign(new Error('the log was rewritten'), { code: 'REWOUND' });
    this.s.seq = event.seq + 1;
    const data = isObject(event.data) ? event.data : {};
    const before = this.s.lastAt;
    if (!this.sane(event.time)) {
      const time = before ?? this.s.head.at;
      if (time === undefined) { this.s.undated = (this.s.undated ?? 0) + 1; return; }
      event = { ...event, time };
    }
    try { this.apply(event, data, before); } catch (error) { if (error?.code) throw error; /* one event that does not hold is left out */ }
    this.s.lastAt = Math.max(before ?? 0, event.time);
  }

  apply(event, data, before) {
    const { time } = event;
    const { turn } = this.s;
    switch (event.type) {
      case 'session/end-seed':
        if (data.inherited === true) this.disown();
        break;
      case 'turn/start':
        if (turn) this.closeTurn(before ?? time);
        this.s.turn = { n: data.turn, at: time, wait: 0, write: 0, tools: 0, user: 0 };
        this.day(time).turns += 1;
        break;
      case 'turn/end': {
        const kind = data.reason?.kind;
        const day = this.day(time);
        if (kind === 'aborted') day.stopped += 1;
        if (kind === 'error') day.failed += 1;
        // Closed after the fact (a crash, a fork): the turn ended with its last real event, not now.
        this.closeTurn(kind === 'interrupted' || kind === 'forked' ? before ?? time : time);
        break;
      }
      case 'step/start':
        if (turn) this.settleStep(time);
        this.s.step = { at: time, n: data.step, spans: [], users: [], asks: {} };
        this.day(time).steps += 1;
        break;
      case 'step/end':
        this.settleStep(time);
        break;
      case 'request/header': {
        const config = data.header?.config;
        if (isObject(config)) this.use(event, config);
        const tools = Array.isArray(data.header?.tools) ? data.header.tools : [];
        this.s.td = toolTokens(tools);
        if (this.detail) this.detail.tools = tools.map((tool) => ({ name: nameOf(tool?.name) ?? 'other', tokens: toolTokens([tool]) }));
        break;
      }
      case 'request/context':
        this.s.window = whole(data.contextWindow) || undefined;
        break;
      case 'system/message': case 'developer/message':
        this.surface(event, data.message);
        break;
      case 'user/message': this.userMessage(event, data); break;
      case 'assistant/message': this.reply(event, data); break;
      case 'assistant/attempt': this.day(time).retries += 1; break;
      case 'tool/call': this.callTool(event, data.callId, data.name, data.arguments); break;
      case 'tool/result': this.toolResult(event, data); break;
      // A program (`run_code`) calling a tool: that tool ran too. Its time is already inside the program's.
      case 'tool/ptc-dispatch-start': this.callTool(event, data.subCallId, data.name, data.arguments, true); break;
      case 'tool/ptc-dispatch': this.endTool(event, data.subCallId, data.isError === true, data, true); break;
      case 'approval/asked': if (this.s.step && typeof data.id === 'string') this.s.step.asks[data.id] = time; break;
      case 'approval/decided': {
        const asked = this.s.step?.asks[data.id];
        if (asked !== undefined) { this.s.step.users.push([asked, time]); delete this.s.step.asks[data.id]; }
        break;
      }
      case 'compaction/summary':
        this.s.shadow = whole(data.shadowedTokenCount);
        // Writing the summary is a call of its own, over the conversation as it was.
        if (isObject(data.usage)) this.count(time, data.provider, data.model, data.usage, { ox: 1 });
        break;
      case 'compaction/end':
        if (data.error === undefined) { this.day(time).compactions += 1; this.note('compaction', event, { tokens: this.s.shadow }); }
        break;
      case 'compaction/prune':
        this.day(time).prunes += 1;
        this.note('prune', event, { tokens: whole(data.shadowedTokenCount) });
        break;
      case 'plan/mode': this.note('plan', event, { on: data.active === true }); break;
      case 'goal/change': if (data.operation === 'create' || data.operation === 'complete') this.note(`goal-${data.operation}`, event); break;
      case 'todo/write': if (Array.isArray(data.todos)) this.note('todo', event, { done: data.todos.filter((t) => t?.status === 'completed').length, count: data.todos.length }); break;
      case 'subagent/catalog': this.s.agents += 1; this.note('agent', event, { name: nameOf(data.name) }); break;
      case 'team/task': {
        const { id, status } = data.task ?? {};
        if (typeof id === 'string' && ['pending', 'in_progress', 'completed', 'deleted'].includes(status)) {
          if (this.s.tasks[id] !== status) this.note('task', event, { name: status });
          this.s.tasks[id] = status;
        }
        break;
      }
      case 'team/message/delivered': this.note('message', event); break;
      default:
    }
  }

  /** What was counted so far was the parent's: the context and the model in use stay, the counts go. */
  disown() {
    Object.assign(this.s, { days: dict(), hours: dict(), agents: 0, tasks: dict() });
    delete this.s.turn; delete this.s.step; delete this.s.firstAt;
    if (this.detail) { this.detail.steps = []; this.detail.events = []; this.detail.commands = []; this.detail.files.clear(); this.detail.dropped = { steps: 0, events: 0, commands: 0 }; }
  }

  use(event, { provider, model }) {
    const was = this.s.use;
    const now = { p: nameOf(provider) ?? 'other', m: nameOf(model) ?? 'other' };
    if (was && (was.p !== now.p || was.m !== now.m)) this.note('model', event, { from: was.m, name: now.m });
    this.s.use = now;
  }

  /** Put a message on the surface the model sees: at its end, or in place of a range (compaction, pruning). */
  surface(event, message) {
    const calls = { get: (id) => this.open.get(id)?.[0], set: () => {}, delete: () => {} };
    const parts = messageParts(message, calls) ?? {};
    const node = [event.seq, parts];
    const op = event.surfaceOp;
    const { nodes } = this.s;
    const from = isObject(op) ? nodes.findIndex(([seq]) => seq === op.startSeq) : -1;
    const to = isObject(op) ? nodes.findIndex(([seq]) => seq === op.endSeq) : -1;
    if (from !== -1 && to >= from) for (const [, gone] of nodes.splice(from, to - from + 1, node)) this.sum(gone, -1);
    else nodes.push(node);
    this.sum(parts, 1);
    if (this.detail) this.detail.names.set(event.seq, { t: event.time, ...(this.s.turn ? { turn: this.s.turn.n } : {}) });
    return Object.values(parts).reduce((a, b) => a + b, 0);
  }

  userMessage(event, message) {
    const tokens = this.surface(event, message);
    const source = message.source;
    const kind = source?.kind;
    if (kind === undefined || USER_KINDS.has(kind)) { if (kind !== 'retry') this.day(event.time).asks += 1; return; }
    if (kind === 'skill-invocation') { this.skill(event, source.name, tokens); return; }
    this.note('inject', event, { name: nameOf(kind), tokens });
  }

  skill(event, name, tokens) {
    const skill = nameOf(name) ?? 'other';
    this.tally(event.time, 'skills', skill).n += 1;
    this.note('skill', event, { name: skill, tokens });
    if (this.detail?.names.has(event.seq)) this.detail.names.get(event.seq).name = skill;
  }

  /** Count one model call: its tokens in the hour it started, what they were made of, and what it would have cost on ModelGo. */
  count(time, provider, model, usage, output) {
    const row = { t: time, m: nameOf(model) ?? 'other', i: whole(usage.inputTokens), o: whole(usage.outputTokens), cr: whole(usage.cacheReadTokens), cw: whole(usage.cacheWriteTokens) };
    const p = nameOf(provider) ?? 'other';
    const hour = new Date(time); hour.setMinutes(0, 0, 0);
    const bucket = put(this.s.hours, JSON.stringify([hour.getTime(), p, row.m]), newBucket);
    const input = row.i + row.cr + row.cw;
    const parts = { ...spread(input, { ...this.sums, td: (this.sums.td ?? 0) + this.s.td }, 'un'), ...spread(row.o, output, 'ox') };
    bucket.n += 1;
    for (const key of ['i', 'o', 'cr', 'cw']) bucket[key] += row[key];
    for (const key in parts) bucket.parts[key] = (bucket.parts[key] ?? 0) + parts[key];
    // ModelGo's own calls have their estimate in the usage record; a call that reported no tokens has nothing to compare.
    if (!this.own.has(p)) {
      const figure = input + row.o > 0 ? this.compare(row) : { why: 'empty' };
      if (figure.why) bucket.none[figure.why] = (bucket.none[figure.why] ?? 0) + 1;
      else {
        const sum = put(bucket.money, figure.cur, () => ({ n: 0, oc: 0, mg: 0 }));
        sum.n += 1; sum.oc += figure.oc; sum.mg += figure.mg;
        bucket.id = figure.id;
      }
    }
    this.s.last = { t: time, p, m: row.m, input };
    return { ...row, p, parts };
  }

  reply(event, data) {
    const { time } = event;
    const message = data.message;
    const started = this.s.step?.at ?? time;
    const shown = firstOutput(data.stream);
    const first = this.sane(shown) ? shown : undefined;
    if (this.s.step && !this.s.step.replied) {
      // Everything up to the reply is the model's: what is not yet output is waiting.
      const begun = Math.min(Math.max(first ?? time, started), time);
      this.s.step.replied = time;
      if (this.s.turn) { this.s.turn.wait += begun - started; this.s.turn.write += time - begun; }
      if (first !== undefined) { const day = this.day(started); day.firsts += 1; day.firstMs += begun - started; }
    }
    if (isObject(data.usage)) {
      const weights = { ot: 0, ox: 0, oa: 0 };
      let calls = 0;
      for (const block of Array.isArray(message?.content) ? message.content : []) {
        if (block?.type === 'reasoning') weights.ot += textTokens(block.text);
        else if (block?.type === 'text') weights.ox += textTokens(block.text);
        else if (block?.type === 'tool-call') { calls += 1; weights.oa += textTokens(block.name) + textTokens(block.arguments); }
      }
      const output = whole(data.usage.outputTokens);
      const thinking = Math.min(whole(data.usage.reasoningTokens), output);
      // The thinking a provider reports is a count, not an estimate; only the rest is split by size.
      const split = thinking ? { ...spread(output - thinking, { ox: weights.ox, oa: weights.oa }, 'ox'), ot: thinking } : weights;
      const row = this.count(started, message?.source?.provider ?? this.s.use?.p, message?.source?.model ?? this.s.use?.m, data.usage, split);
      if (this.detail) {
        const { steps } = this.detail;
        steps.push({ t: started, turn: data.turn, step: data.step, provider: row.p, model: row.m, input: row.i, output: row.o, cacheRead: row.cr, cacheWrite: row.cw, parts: row.parts, calls, ms: time - started, ...(first === undefined ? {} : { firstMs: Math.max(0, first - started) }) });
        if (steps.length > DETAIL_MAX.steps) { steps.shift(); this.detail.dropped.steps += 1; }
      }
    } else this.day(started).unmetered += 1;
    this.surface(event, message);
  }

  callTool(event, id, rawName, rawArgs, nested = false) {
    const name = nameOf(rawName) ?? 'other';
    const { time } = event;
    this.tally(time, 'tools', name).n += 1;
    const shell = SHELLS.has(name);
    const files = this.detail ? Object.hasOwn(FILE_TOOLS, name) : false;
    const args = shell || files || name === 'skill' ? parseArgs(rawArgs) : {};
    const program = shell ? programOf(args.command) : undefined;
    if (program) this.tally(time, 'programs', program).n += 1;
    if (this.detail && files) {
      for (const [file, kind] of filesOf(name, args)) {
        const f = this.detail.files.get(file) ?? this.detail.files.set(file, { path: file, r: 0, w: 0, s: 0, bad: 0, added: 0, removed: 0, last: 0 }).get(file);
        f[kind] += 1; f.last = time;
      }
    }
    if (typeof id === 'string' && id) this.open.set(id, [name, time, nested ? 1 : 0, program ?? (name === 'skill' ? nameOf(args.name) ?? 'other' : '')]);
    if (this.open.size > OPEN_CALLS * 2) this.open = new Map([...this.open].slice(-OPEN_CALLS));
    if (name === 'ask_user_question') this.note('ask', event);
  }

  toolResult(event, data) {
    const message = data.message;
    const id = typeof message?.toolCallId === 'string' ? message.toolCallId : message?.source?.callId;
    const [name, , , label] = this.open.get(id) ?? [];
    // Weighed while the call is still known: a skill's body is a skill, not a tool result.
    const tokens = this.surface(event, message);
    if (this.detail && name) this.detail.names.get(event.seq).name = name === 'skill' ? label : name;
    if (name === 'skill' && message?.isError !== true) this.skill(event, label, tokens);
    this.endTool(event, id, message?.isError === true, { ...data, content: message?.content });
  }

  endTool(event, id, isError, data, nested = false) {
    const call = this.open.get(id);
    if (!call) return;
    this.open.delete(id);
    const [name, start, , program] = call;
    const { time } = event;
    const ms = Math.max(0, time - start);
    const shell = SHELLS.has(name);
    const bad = isError || (shell && FAILED_TAIL.test(tailOf(data)));
    // Counted on the day the call started, beside its count.
    const tool = this.tally(start, 'tools', name);
    tool.ms += ms; if (bad) tool.bad += 1;
    if (shell) { const p = this.tally(start, 'programs', program); p.ms += ms; if (bad) p.bad += 1; }
    if (!nested && this.s.step) (name === 'ask_user_question' ? this.s.step.users : this.s.step.spans).push([start, time]);
    if (!this.detail) return;
    if (shell) {
      this.detail.commands.push({ t: start, program, ms, bad, ...(this.s.turn ? { turn: this.s.turn.n } : {}) });
      if (this.detail.commands.length > DETAIL_MAX.commands) { this.detail.commands.shift(); this.detail.dropped.commands += 1; }
    }
    for (const diff of Array.isArray(data.meta?.diffs) ? data.meta.diffs : []) {
      const f = this.detail.files.get(diff?.path);
      if (f) { const [added, removed] = linesChanged(diff); f.added += added; f.removed += removed; }
    }
  }

  /** The tools of a step have run: their time (at once or one after another), less what was spent waiting for the user. */
  settleStep(time) {
    const { step, turn } = this.s;
    delete this.s.step;
    if (!step || !turn) return;
    // The step's share starts where the model's ended, so the two cannot overlap.
    const from = step.replied ?? step.at;
    const clip = (list) => list.map(([a, b]) => [Math.max(a, from), Math.min(b, time)]);
    const users = clip(step.users);
    turn.user += covered(users);
    turn.tools += covered(clip(step.spans), users);
  }

  closeTurn(time) {
    const { turn } = this.s;
    if (!turn) return;
    this.settleStep(time);
    delete this.s.turn;
    const spent = turn.wait + turn.write + turn.tools + turn.user;
    const sum = this.day(turn.at).time;
    for (const key of ['wait', 'write', 'tools', 'user']) sum[key] += turn[key];
    sum.rest += Math.max(0, time - turn.at - spent);
  }

  /** What is in the context now, by class, as estimated tokens. */
  context() {
    const parts = {};
    for (const key of INPUT_PARTS) { const n = (this.sums[key] ?? 0) + (key === 'td' ? this.s.td : 0); if (n > 0) parts[key] = n; }
    return parts;
  }

  /** The session's lists, for the page (needs `detail`). */
  lists() {
    const { steps, events, files, commands, names, tools, dropped } = this.detail;
    const items = this.s.nodes.flatMap(([seq, parts]) => Object.entries(parts).map(([part, tokens]) => ({ part, tokens, ...names.get(seq) })));
    const largest = (list, by, max) => list.sort((a, b) => by(b) - by(a)).slice(0, max);
    return {
      steps, events, commands, dropped,
      files: largest([...files.values()], (f) => f.r + f.w + f.s, DETAIL_MAX.files), fileCount: files.size,
      items: largest(items, (n) => n.tokens, DETAIL_MAX.items), itemCount: items.length,
      toolDefs: largest([...tools], (n) => n.tokens, DETAIL_MAX.tools), toolDefCount: tools.length,
    };
  }
}

/** What the store keeps in memory and the page's summary reads: the state without what only going on needs. */
export function brief(fold) {
  const { days, hours, head, agents, tasks, last, lastAt, use, window, undated } = fold.s;
  return { days, hours, head, agents, tasks, last, lastAt, use, window, undated, context: fold.context() };
}
