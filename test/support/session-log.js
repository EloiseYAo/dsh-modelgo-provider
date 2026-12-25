/** Builds DSH session logs (format 4) for tests: events as DSH writes them, in its two encodings. */
import fs from 'node:fs';
import path from 'node:path';
import { constants, zstdCompressSync } from 'node:zlib';

const frame = (text) => zstdCompressSync(Buffer.from(text), { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
export const line = (value) => `${JSON.stringify(value)}\n`;

/** A log being written: `events` holds what has been appended so far. */
export class Log {
  constructor(id, { at = Date.now(), cwd = '/work/demo', ...head } = {}) {
    this.id = id; this.time = at; this.events = []; this.turn = 0; this.step = 0; this.calls = 0;
    this.head = { type: 'session', version: 4, id, createdAt: at, cwd, isSeeded: false, delegationDepth: 0, ...head };
    this.route = { provider: 'modelgo', model: 'gpt-5' };
  }

  add(type, data, { after = 0, ...more } = {}) { this.time += after; const event = { type, seq: this.events.length, time: this.time, data, ...more }; this.events.push(event); return event; }

  use(provider, model, tools = []) { this.route = { provider, model }; this.add('request/header', { header: { config: { provider, model }, tools }, reason: 'change' }); return this; }

  begin(text = 'hello there', source = { kind: 'user' }) {
    this.turn += 1; this.step = 0;
    this.add('turn/start', { turn: this.turn });
    if (text !== undefined) this.say(text, source);
    return this;
  }

  say(text, source = { kind: 'user' }, op = 'append') { return this.add('user/message', { role: 'user', id: 'u', source, content: [{ type: 'text', text }] }, { surfaceOp: op }); }

  /** One model reply: `wait` ms to its first output, `write` ms writing; `tools` [[name, args, ms, result, more]] run after it, together. */
  reply({ usage = { inputTokens: 100, outputTokens: 20 }, text = 'done', thinking, wait = 200, write = 300, tools = [], route = this.route } = {}) {
    this.step += 1;
    const at = { turn: this.turn, step: this.step };
    this.add('step/start', at);
    const ids = tools.map(() => `call_${(this.calls += 1)}`);
    const content = [
      ...(thinking ? [{ type: 'reasoning', text: thinking }] : []), ...(text ? [{ type: 'text', text }] : []),
      ...tools.map(([name, args], k) => ({ type: 'tool-call', id: ids[k], name, arguments: JSON.stringify(args) })),
    ];
    const stream = [{ type: 'chunk', time: this.time + wait, chunk: { type: 'block-start', index: 0, blockType: 'text' } }, { type: 'text-chunks', time0: this.time + wait, index: 0, dt: [], texts: [text ?? ''] }];
    this.add('assistant/message', { ...at, message: { role: 'assistant', id: 'a', source: { kind: 'model', ...route }, content }, stream, ...(usage ? { usage } : {}) }, { after: wait + write, surfaceOp: 'append' });
    tools.forEach(([name, args], k) => this.add('tool/call', { ...at, callId: ids[k], name, arguments: JSON.stringify(args) }));
    const start = this.time;
    for (const [k, [, , ms = 50, result = 'ok', more = {}]] of [...tools.entries()].sort((a, b) => (a[1][2] ?? 50) - (b[1][2] ?? 50))) {
      this.time = start + ms;
      const { isError = false, ...data } = more;
      this.add('tool/result', { ...at, message: { role: 'tool', id: 't', source: { kind: 'tool', callId: ids[k] }, toolCallId: ids[k], content: [{ type: 'text', text: result }], isError }, ...data }, { surfaceOp: 'append' });
    }
    this.add('step/end', at);
    return this;
  }

  end(kind = 'completed') { this.add('turn/end', { turn: this.turn, reason: { kind } }); return this; }

  /** Write it as DSH does: `batch` events to a frame. Returns the file. */
  write(root, { raw = false, batch = 5, events = this.events } = {}) {
    const dir = path.join(root, '--work--', this.id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `session.v4.jsonl${raw ? '' : '.zstd'}`);
    fs.writeFileSync(file, this.bytes({ raw, batch, events }));
    return file;
  }

  bytes({ raw = false, batch = 5, events = this.events, head = true } = {}) {
    if (raw) return Buffer.from((head ? line(this.head) : '') + events.map(line).join(''));
    const frames = head ? [frame(line(this.head))] : [];
    for (let k = 0; k < events.length; k += batch) frames.push(frame(events.slice(k, k + batch).map(line).join('')));
    return Buffer.concat(frames);
  }
}

/** The host's session storage over the logs in a folder. `version` '0.2.1' names no file, as that DSH does. */
export function storage(root, { version = '0.3.0' } = {}) {
  const asked = { list: 0, open: 0 };
  const files = () => (fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).filter((f) => /session\.v\d\.jsonl/.test(f)).map((f) => path.join(root, f)) : []);
  return {
    asked,
    logs: new Map(),
    async list() {
      asked.list += 1;
      return files().map((file) => {
        const id = path.basename(path.dirname(file));
        const log = this.logs.get(id);
        const stat = fs.statSync(file);
        return {
          header: { ...(log?.head ?? {}), id, createdAt: log?.head.createdAt ?? 1 }, revision: `${stat.ino}:${stat.size}`, sizeBytes: stat.size,
          formatStatus: /\.v4\./.test(file) ? 'current' : 'migration-required', ...(version === '0.2.1' ? {} : { location: { kind: 'jsonl', path: file } }),
        };
      });
    },
    async open(id) {
      asked.open += 1;
      const log = this.logs.get(id);
      return { id, header: log.head, inheritedEventCount: 0, access: 'read', read: async (from = 0, n = Infinity) => ({ eventState: 'detached', events: log.events.slice(from, from + n) }), close: async () => {} };
    },
    put(log, options) { this.logs.set(log.id, log); return log.write(root, options); },
  };
}

/** A small seeded generator, so a random case that fails can be run again. */
export const random = (seed) => { let s = seed >>> 0; const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)] }; };

/** A log of random turns; with it, what was put in, counted apart from the fold (`wall`: how long its steps took). */
export function randomLog(rnd, id, options = {}) {
  const log = new Log(id, { at: new Date(2026, 11, 20, 10, 15).getTime() + rnd.int(3 * 86_400_000), ...options });
  const truth = { calls: 0, tokens: 0, input: 0, tools: 0, wall: 0, turns: 0 };
  for (let turn = 1 + rnd.int(6); turn > 0; turn -= 1) {
    if (rnd.next() < 0.5) log.use(...rnd.pick([['modelgo', 'gpt-5'], ['deepseek', 'deepseek-v4.1-pro'], ['openrouter', 'anthropic/claude-opus-5.5'], ['elsewhere', 'homemade-1']]), [{ name: 'bash', description: 'd'.repeat(rnd.int(900)) }]);
    log.begin('w'.repeat(rnd.int(3000)), rnd.pick([{ kind: 'user' }, { kind: 'user' }, { kind: 'skill-invocation', name: 'tdd' }, { kind: 'time-context' }]));
    truth.turns += 1;
    for (let step = 1 + rnd.int(4); step > 0; step -= 1) {
      const usage = rnd.next() < 0.1 ? null : { inputTokens: rnd.int(5000), outputTokens: rnd.int(900), cacheReadTokens: rnd.int(2) * rnd.int(90_000), cacheWriteTokens: rnd.int(2) * rnd.int(400), reasoningTokens: rnd.int(2) * rnd.int(1200) };
      const tools = Array.from({ length: rnd.int(4) }, () => [rnd.pick(['bash', 'read', 'ask_user_question', 'mcp__x__y', 'skill']), { command: 'git log', file_path: '/f', name: 'tdd' }, rnd.int(4000), 'r'.repeat(rnd.int(2000)), { isError: rnd.next() < 0.2 }]);
      const start = log.time;
      log.reply({ usage, wait: rnd.int(3000), write: rnd.int(9000), thinking: rnd.next() < 0.5 ? 'hm '.repeat(rnd.int(200)) : undefined, text: rnd.next() < 0.7 ? 'answer '.repeat(rnd.int(100)) : '', tools });
      truth.wall += log.time - start;
      truth.tools += tools.length;
      if (usage) { truth.calls += 1; truth.input += usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens; truth.tokens += usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + usage.outputTokens; }
      log.time += rnd.int(500);
    }
    log.end(rnd.pick(['completed', 'aborted', 'error', 'max-tokens']));
    log.time += rnd.int(7_200_000);
  }
  return { log, truth };
}
