/**
 * The words in a session's log, for the page to show and for nothing else.
 *
 * Everything else about Insight counts and drops the text (lib/insight-fold.js).
 * What is here is read from DSH's own log when someone opens it on the page, sent
 * to that page, and **never written to disk**: neither class touches a file, and
 * the kept summary (lib/insight-job.js `keep`) takes nothing from them.
 *
 * {@link TextReader} picks single messages (or what the user last said, and the session's title);
 * {@link Talk}, what the agents of a team told and gave each other, which
 * follows the reading of these events in dsh-context 0.100.0 (Apache-2.0, see
 * LICENSE-dsh-context) `src/host/fleet.ts`, rewritten and changed for this plugin.
 */

/** Characters handed on at most: of all that is asked for at once, of one block of a message, of a message between agents, of a prompt or closing reply, of a card's line. */
export const TEXT_MAX = Object.freeze({ answer: 600_000, block: 120_000, message: 6000, prompt: 4000, last: 200 });
/** At most this many: messages asked for at once, blocks of one, messages between agents (the latest), agents started, tasks. */
export const COUNT_MAX = Object.freeze({ seqs: 20, blocks: 60, messages: 200, started: 200, tasks: 200 });

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const word = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const cut = (text, max) => (text.length > max ? { text: text.slice(0, max), more: text.length - max } : { text });
const contentOf = (data) => { const message = isObject(data.message) ? data.message : data; return Array.isArray(message.content) ? message.content : typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : []; };
const plain = (data) => contentOf(data).filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n');
/** What DSH puts in front of a message another agent sent. */
const FRAME = /^(?:Team message \S+ from ([^:\n]{1,64}):\s*|Team message from ([^:\n]{1,64}):\s*|Agent \S+ sent a message: )/;
/** The ones between agents. Asked with `Object.hasOwn`: a log may name any kind, `constructor` too. */
const KINDS = { 'agent-message': 'relay', 'team-message': 'mailbox', 'subagent-settled': 'settled' };
const STATUSES = new Set(['pending', 'in_progress', 'completed', 'deleted']);
const MODES = new Set(['one-shot', 'continuable', 'external', 'unknown']);

/** One block, its text cut by `cutTo(text)`. */
function blockOf(block, cutTo) {
  if (!isObject(block)) return undefined;
  if (typeof block.text === 'string') return { type: block.type === 'reasoning' ? 'reasoning' : 'text', ...cutTo(block.text) };
  if (block.type === 'tool-call') return { type: 'call', name: word(block.name), ...cutTo(typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {})) };
  return { type: word(block.type, 40) ?? 'other', text: '' };
}

export class TextReader {
  /** @param want - `{ seqs, tool }`: messages by their place in the log; `tool`, which of the tools of a request header. `{ last: true }`: what the user said last. */
  constructor(want = {}) {
    this.last = want.last === true;
    this.seqs = new Set((Array.isArray(want.seqs) ? want.seqs : []).filter(Number.isInteger).slice(0, COUNT_MAX.seqs));
    this.tool = Number.isInteger(want.tool) ? want.tool : undefined;
    this.found = {};
    this.room = TEXT_MAX.answer;
  }

  /** As much of a block's text as one block may have, and as there is still room for in the answer. */
  cut(text) {
    const kept = cut(text, Math.min(TEXT_MAX.block, this.room));
    if (kept.text.length < Math.min(text.length, TEXT_MAX.block)) this.over = true;
    this.room -= kept.text.length;
    return kept;
  }

  take(event) {
    const data = isObject(event?.data) ? event.data : undefined;
    if (!data) return;
    if (this.last) {
      if (event.type === 'session/title') this.title = word(data.title);
      if (event.type !== 'user/message' || (data.source !== undefined && data.source?.kind !== 'user')) return;
      const text = plain(data).replace(/\s+/g, ' ').trim();
      if (text) this.said = text.slice(0, TEXT_MAX.last);
      return;
    }
    if (!this.seqs.has(event.seq)) return;
    if (event.type === 'request/header') {
      const tool = Array.isArray(data.header?.tools) ? data.header.tools[this.tool] : undefined;
      if (!isObject(tool)) return;
      this.found[event.seq] = { blocks: [{ type: 'text', ...this.cut(String(tool.description ?? '')) }, { type: 'schema', ...this.cut(JSON.stringify(tool.parameters ?? tool.inputSchema ?? {}, null, 2)) }] };
      return;
    }
    if (!/^(?:system|developer|user|assistant)\/message$|^tool\/result$/.test(event.type)) return;
    const blocks = contentOf(data);
    this.found[event.seq] = { blocks: blocks.slice(0, COUNT_MAX.blocks).map((block) => blockOf(block, (text) => this.cut(text))).filter(Boolean), ...(blocks.length > COUNT_MAX.blocks ? { left: blocks.length - COUNT_MAX.blocks } : {}) };
  }

  /**
   * `{ texts, more, over }`. `stopped`: the log was not read to its end. What was said by then is not what was said last, so it
   * is not given; a message that was found is whole, so there is `more` only while one is missing.
   */
  answer(stopped) {
    if (this.last) return { texts: { last: stopped ? undefined : this.said, title: this.title }, more: stopped };
    return { texts: this.found, more: stopped && [...this.seqs].some((seq) => !Object.hasOwn(this.found, seq)), ...(this.over ? { over: true } : {}) };
  }
}

/** What one agent was told, told others and gave them to do, from its own log. */
export class Talk {
  constructor() { this.started = new Map(); this.inbox = []; this.total = 0; this.tasks = new Map(); }

  take(event, data) {
    const { type, seq, time } = event;
    if (type === 'user/message') { this.message(event, data); return; }
    if (type === 'session/title') { this.title = word(data.title); return; }
    if (type === 'assistant/message') {
      const text = plain(data).trim();
      if (text) this.reply = { t: time, seq, ...cut(text, TEXT_MAX.prompt) };
      return;
    }
    if (type === 'subagent/descriptor') { this.role = { mode: MODES.has(data.mode) ? data.mode : undefined, label: word(data.label) }; return; }
    if (type === 'subagent/catalog') {
      if (word(data.childId)) this.start({ seq, t: Number.isFinite(data.childCreatedAt) ? data.childCreatedAt : time, to: data.childId, mode: MODES.has(data.mode) ? data.mode : 'unknown', label: word(data.label), name: word(data.name) });
      return;
    }
    if (type === 'team/member') {
      const member = isObject(data.member) ? data.member : {};
      if (!word(member.id) || member.id === data.teamId || member.phase === 'failed') return;
      this.start({ seq, t: time, mode: 'continuable', ...this.started.get(member.id), to: member.id, team: true, name: word(member.name), label: this.started.get(member.id)?.label ?? word(member.description) });
      return;
    }
    if (type === 'team/task') {
      const task = isObject(data.task) ? data.task : {};
      if (!word(task.id) || !STATUSES.has(task.status)) return;
      if (task.status === 'deleted') { this.tasks.delete(task.id); return; }
      if (this.tasks.size >= COUNT_MAX.tasks && !this.tasks.has(task.id)) return;
      const was = this.tasks.get(task.id);
      this.tasks.set(task.id, {
        id: task.id, status: task.status, subject: word(task.subject, 400) ?? was?.subject, about: word(task.description, 2000) ?? was?.about, owner: word(task.ownerId) ?? was?.owner, ownerName: word(task.ownerName) ?? was?.ownerName,
        after: (Array.isArray(task.blockedBy) ? task.blockedBy : []).filter((one) => typeof one === 'string').slice(0, 20), made: was?.made ?? time, t: time,
      });
    }
  }

  start(row) { if (this.started.size < COUNT_MAX.started || this.started.has(row.to)) this.started.set(row.to, row); }

  message({ seq, time }, data) {
    const source = isObject(data.source) ? data.source : undefined;
    const kind = typeof source?.kind === 'string' && Object.hasOwn(KINDS, source.kind) ? KINDS[source.kind] : undefined;
    const raw = plain(data).trim();
    if (!kind) { if (this.prompt === undefined && raw && (!source || source.kind === 'user')) this.prompt = cut(raw, TEXT_MAX.prompt); return; }
    const framed = FRAME.exec(raw);
    const text = raw.slice(kind === 'settled' ? 0 : framed?.[0].length ?? 0).trim() || word(source.summary, TEXT_MAX.message);
    if (!text) return;
    this.total += 1;
    this.inbox.push({ seq, t: time, kind, from: word(source.senderSessionId) ?? word(source.senderId), fromName: word(source.senderName) ?? framed?.[1] ?? framed?.[2], ...cut(text, TEXT_MAX.message) });
    if (this.inbox.length > COUNT_MAX.messages) this.inbox.shift();
  }

  result() {
    return { title: this.title, role: this.role, prompt: this.prompt, reply: this.reply, started: [...this.started.values()], inbox: this.inbox, left: this.total - this.inbox.length, tasks: [...this.tasks.values()] };
  }
}
