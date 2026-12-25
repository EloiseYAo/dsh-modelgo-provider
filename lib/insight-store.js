/**
 * The summaries of every session on this computer, for the Insight page: which
 * logs there are (asked of the host's session storage), which of them changed
 * since they were last read, and reading those behind the page's back.
 *
 * Nothing is read until the page asks. Then what is kept from before is shown
 * at once, and the changed logs are read one at a time, the latest first, in a
 * worker thread, each for a few seconds at most before the next has its turn.
 *
 * Several DSH processes may share the folder. A small file beside it
 * (`insight-state.json`) says that the page has been opened here, and holds an id
 * that changes whenever what is kept is cleared. It is looked at before and after
 * each log: a process that finds another id, or none, was cleared from elsewhere,
 * and stops and takes back what it had just written, until its own user looks again.
 *
 * Two ways to a log. DSH says where each session's file is (from 0.2.2 on):
 * the current format is read from the file, only what is new. Everything else
 * (DSH 0.2.1, which names no file; logs of an older format; the SQLite
 * storage) is asked of the host, which decodes it in its own thread: there a
 * log past {@link HOST_MAX} is left out, and counted as left out.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { askStop, guardExit, newGate } from './insight-gate.js';
import { foldFile, keep, parseKept, startFold } from './insight-job.js';
import { brief } from './insight-fold.js';
import { logKind } from './insight-log.js';
import { TextReader } from './insight-text.js';

/** Largest stored log (bytes on disk) the host is asked to decode in its own thread. */
export const HOST_MAX = 24 << 20;
/** How long one log is read before the next has its turn; what is left goes on after the others. */
const TURN_MS = 4000;
/** A session's lists are read in one go, for at most this long. */
export const LISTS_MS = 20_000;
/** A worker that does not answer by then is stopped, and the log left out until it changes. */
const STUCK_MS = 90_000;
/** Clearing waits at most this long for a log being read to be put down. */
const WRITE_MS = 10_000;
/** The worker is let go after this long without a log to read. */
const IDLE_MS = 30_000;
/** The host is not asked for its list of sessions more often than this. */
const LIST_MS = 5000;
/** As many as a team shown has (lib/insight-summary.js `TEAM_MAX`): asked for again, its logs are not all read again. */
const LISTS_KEPT = 40;
/** How many sessions' last words are kept in memory for their cards. */
const SAID_KEPT = 400;

const nameFor = (id) => `${createHash('sha256').update(id).digest('hex').slice(0, 32)}.json`;
/** A summary half written when its process ended (lib/insight-job.js `keep`). */
const TMP = /^[0-9a-f]{32}\.json\.(\d+)\.tmp$/;
/** Whether a process is there; one that may not be signalled is. */
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== 'ESRCH'; } };
const codeOf = (error) => String(error?.code ?? error?.name ?? 'FAILED').slice(0, 60);

/** `each` over a list, `width` at a time. */
async function pool(list, width, each) {
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => { while (at < list.length) { at += 1; await each(list[at - 1]); } }));
}

/** Runs jobs in a worker thread, or here when none can be started. */
export class Reader {
  constructor({ Worker, stuckMs = STUCK_MS, idleMs = IDLE_MS } = {}) { this.Worker = Worker; this.stuckMs = stuckMs; this.idleMs = idleMs; this.n = 0; this.stops = 0; this.waiting = new Map(); }

  async start() {
    if (this.worker || this.here) return;
    try {
      const Worker = this.Worker ?? (await import('node:worker_threads')).Worker;
      const gate = newGate();
      const worker = new Worker(new URL('./insight-worker.js', import.meta.url), { workerData: { gate }, execArgv: [], stdout: false, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
      const gone = (error) => {
        if (this.worker !== worker) return;
        this.worker = undefined;
        for (const { reject } of this.waiting.values()) reject(Object.assign(new Error('the reader stopped'), { code: codeOf(error ?? { code: 'STOPPED' }) }));
        this.waiting.clear();
      };
      worker.on('message', ({ n, done, failed }) => {
        const call = this.waiting.get(n);
        this.waiting.delete(n);
        if (failed) call?.reject(Object.assign(new Error('not read'), { code: failed })); else call?.resolve(done);
      });
      worker.on('error', gone);
      const free = guardExit(gate);
      worker.on('exit', () => { free(); gone(); });
      // After the listeners: listening for messages takes a hold on the process again.
      worker.unref?.();
      this.worker = worker;
      this.gate = gate;
    } catch { this.here = true; }
  }

  /** Run a job. `signal`: nobody waits for it any more, and it ends at its next step. With `hold`, someone waits for its answer: the process stays up until it is there. Reading ahead must not keep DSH from ending. */
  async run(job, { hold = false, signal } = {}) {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    const { stops } = this;
    await this.start();
    if (stops !== this.stops) throw Object.assign(new Error('stopped'), { code: 'STOPPED' });
    if (!this.worker) return foldFile(job, { pause: nextTurn, signal });
    const { worker } = this;
    this.n += 1;
    const { n } = this;
    let timer;
    let left;
    if (hold) worker.ref?.();
    try {
      return await new Promise((resolve, reject) => {
        this.waiting.set(n, { resolve, reject, hold });
        timer = setTimeout(() => { reject(Object.assign(new Error('took too long'), { code: 'SLOW' })); this.stop(); }, this.stuckMs);
        timer.unref?.();
        worker.postMessage({ n, job });
        left = () => { this.waiting.delete(n); worker.postMessage({ n, stop: true }); reject(signal.reason); };
        if (signal?.aborted) left(); else signal?.addEventListener('abort', left, { once: true });
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', left);
      if (![...this.waiting.values()].some((call) => call.hold)) this.worker?.unref?.();
      if (!this.waiting.size) { this.idle = setTimeout(() => this.stop(), this.idleMs); this.idle.unref?.(); }
    }
  }

  /** Stop the thread; what it was asked is refused. Resolves once it is gone. */
  stop() {
    clearTimeout(this.idle);
    this.stops += 1;
    const { worker, gate } = this;
    this.worker = undefined;
    for (const { reject } of this.waiting.values()) reject(Object.assign(new Error('stopped'), { code: 'STOPPED' }));
    this.waiting.clear();
    // Never while it is at a frame: see lib/insight-gate.js.
    return worker ? askStop(gate).then(() => worker.terminate?.()).catch(() => {}) : Promise.resolve();
  }
}

export class InsightStore {
  /**
   * @param options.dir - the folder the summaries are kept in, this plugin's alone.
   * @param options.on - whether the user has Insight on now; asked again around each log.
   * @param options.persistence - `() => ctx.sessionPersistence`, or undefined on a host without one.
   * @param options.readings - `() => ` the price readings (lib/insight-price.js).
   * @param options.own - ModelGo's own provider routes.
   */
  constructor({ dir, on = () => true, persistence, readings = () => [], own = ['modelgo'], now = Date.now, onError = () => {}, reader = new Reader(), hostMax = HOST_MAX, turnMs = TURN_MS, listMs = LIST_MS }) {
    Object.assign(this, { dir, on, persistence, readings, own, now, onError, reader, hostMax, turnMs, listMs });
    this.stateFile = path.join(path.dirname(dir), `${path.basename(dir)}-state.json`);
    // The id in the state file when this process last looked at the logs, and whether it was cleared from elsewhere since.
    this.epoch = undefined;
    this.halted = false;
    // By session id: { key, sum } as kept; what could not be read, by id: { mark, code }.
    this.kept = new Map();
    this.failed = new Map();
    // As the host last listed them, by id.
    this.listed = new Map();
    this.lists = new Map();
    this.said = new Map();
    this.gen = 0;
    this.scan = { running: false, total: 0, done: 0 };
  }

  /** How far the reading is, and what is left out: `{ running, total, done, sessions, read, failed, large, bad }`. */
  progress() {
    let failed = 0, large = 0, bad = 0, read = 0;
    for (const id of this.listed.keys()) {
      const miss = this.failed.get(id);
      if (miss?.code === 'LARGE') large += 1; else if (miss) failed += 1;
      const kept = this.kept.get(id);
      if (kept) { read += 1; bad += (kept.key.bad ?? 0) + (kept.sum.undated ?? 0); }
    }
    return { ...this.scan, sessions: this.listed.size, read, failed, large, bad, ...(this.problem ? { problem: this.problem } : {}) };
  }

  /** The sessions read so far: `[{ id, sum }]`. */
  sessions() { return [...this.kept].filter(([id]) => this.listed.has(id)).map(([id, { sum }]) => ({ id, sum })); }

  fileFor(id) { return path.join(this.dir, nameFor(id)); }

  /** The id in the state file, or undefined when there is none. */
  readEpoch() { try { const { id } = JSON.parse(readFileSync(this.stateFile, 'utf8')); return typeof id === 'string' && id ? id : undefined; } catch { return undefined; } }

  /** Put a new id in place, whole. `first`: only where there is no state yet (throws EEXIST otherwise). */
  writeEpoch({ first = false } = {}) {
    const id = randomUUID();
    mkdirSync(path.dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ id })}\n`, { mode: 0o600 });
    try { if (first) linkSync(tmp, this.stateFile); else renameSync(tmp, this.stateFile); } finally { rmSync(tmp, { force: true }); }
    return id;
  }

  /** Whether the page has been opened on this computer since Insight was last turned off. */
  opened() { return existsSync(this.stateFile); }

  /** Whether reading may go on: still on, and not cleared, here or by another process. */
  may(gen) { return gen === this.gen && this.on() && this.readEpoch() === this.epoch; }

  /** The user is looking: note it, and forget what another process has cleared since. Not interrupted, so a clear here is either before or after it. */
  begin() {
    this.halted = false;
    let id = this.readEpoch();
    let fresh = false;
    if (id === undefined) {
      // Not there, or damaged: written anew. A process that was quicker has made the one that counts.
      try { id = this.writeEpoch({ first: !this.opened() }); fresh = true; } catch { id = this.readEpoch(); }
    }
    if (this.epoch !== undefined && this.epoch !== id) this.drop();
    this.epoch = id;
    return fresh;
  }

  /** Forget everything in memory; what is under way ends without a trace. */
  drop() {
    this.gen += 1;
    this.queue = [];
    this.scan = { running: false, total: 0, done: 0 };
    for (const map of [this.kept, this.failed, this.listed, this.lists, this.said]) map.clear();
    this.askedAt = undefined;
    this.asking = undefined;
    this.loading = undefined;
  }

  /** Reading was found to be no longer wanted: stop, and take back `id`'s summary. */
  async halt(id) {
    if (id !== undefined) await fs.rm(this.fileFor(id), { force: true }).catch(() => {});
    if (!this.on()) { this.clear({ off: true }).catch(this.onError); return; }
    this.halted = true;
    this.drop();
    // Made again by the last write; left alone when another process keeps something there.
    await fs.rmdir(this.dir).catch(() => {});
  }

  /** Read the kept summaries once, and delete what processes that are gone left half written. */
  load() {
    this.loading ??= (async () => {
      let names = [];
      try { names = await fs.readdir(this.dir); } catch { /* none kept yet */ }
      const left = names.filter((name) => { const pid = Number(TMP.exec(name)?.[1]); return pid > 0 && !alive(pid); });
      await pool(left, 16, (name) => fs.rm(path.join(this.dir, name), { force: true }).catch(() => {}));
      names = names.filter((name) => name.endsWith('.json'));
      const { gen } = this;
      await pool(names, 16, async (name) => {
        let kept;
        try { kept = parseKept(await fs.readFile(path.join(this.dir, name), 'utf8')); } catch { return; }
        if (kept && gen === this.gen && nameFor(kept.id) === name && !this.kept.has(kept.id)) this.kept.set(kept.id, { key: kept.key, sum: kept.sum });
      });
    })();
    return this.loading;
  }

  /**
   * Ask the host what there is now and start reading what changed. Resolves
   * once the list is known; the reading goes on behind. `poll`: the page asks by itself how far it is, nobody is opening it.
   */
  refresh({ force = false, poll = false } = {}) {
    if (!this.on()) return Promise.resolve();
    // Only waiting for a reading that was stopped, here or from elsewhere: that does not start it again.
    if (poll && this.halted) return Promise.resolve();
    if (poll && this.goneElsewhere()) return this.halt();
    if (this.asking) return this.asking;
    if (!force && !this.goneElsewhere() && this.now() - (this.askedAt ?? -Infinity) < this.listMs) return Promise.resolve();
    const asking = this.look().finally(() => { if (this.asking === asking) this.asking = undefined; });
    this.asking = asking;
    return asking;
  }

  /** Whether another process has cleared, or turned Insight off, since this one last looked. */
  goneElsewhere() { return this.epoch !== undefined && this.readEpoch() !== this.epoch; }

  async look() {
    const asked = this.gen;
    await this.clearing;
    // Cleared since it was asked: that was not a look at what is there now.
    if (asked !== this.gen || !this.on()) return;
    const fresh = this.begin();
    const { gen } = this;
    // Files without a state are what a process left that was stopped while Insight was being turned off.
    if (fresh) await fs.rm(this.dir, { recursive: true, force: true, maxRetries: 3 }).catch(this.onError);
    await this.load();
    if (gen !== this.gen) return;
    const persistence = this.persistence();
    if (typeof persistence?.list !== 'function' || typeof persistence.open !== 'function') { this.problem = 'UNSUPPORTED'; return; }
    let snaps;
    try { snaps = await persistence.list(); } catch (error) { this.problem = 'LIST'; this.onError(error); return; } finally { this.askedAt = this.now(); }
    if (gen !== this.gen) return;
    this.problem = undefined;
    const listed = new Map();
    await pool([...snaps], 16, async (snap) => {
      const id = snap?.header?.id;
      if (typeof id !== 'string' || !id) return;
      const file = snap.location?.kind === 'jsonl' && snap.formatStatus !== 'migration-required' && logKind(snap.location.path) ? snap.location.path : undefined;
      let at = Number.isFinite(snap.header.createdAt) ? snap.header.createdAt : 0;
      let mark;
      if (file) {
        try { const stat = await fs.stat(file); mark = `${file}:${stat.ino}:${stat.size}`; at = stat.mtimeMs; } catch { return; /* gone since */ }
      } else mark = snap.sizeBytes !== undefined ? `size:${snap.sizeBytes}` : snap.eventCount !== undefined ? `events:${snap.eventCount}` : undefined;
      listed.set(id, { file, mark, at, size: snap.sizeBytes, ...(mark === undefined ? { revision: String(snap.revision ?? '') } : {}) });
    });
    if (gen !== this.gen) return;
    await this.forget(listed);
    this.listed = listed;
    const due = [...listed].filter(([id, now]) => this.changed(id, now)).sort((a, b) => b[1].at - a[1].at).map(([id]) => id);
    this.queue = due;
    if (due.length && !this.scan.running) { this.scan = { running: true, total: due.length, done: 0 }; this.working = this.work(gen); }
    else if (this.scan.running) this.scan.total = this.scan.done + due.length;
  }

  changed(id, { mark, revision }) {
    const seen = mark ?? revision;
    if (this.failed.has(id)) return this.failed.get(id).mark !== seen;
    const key = this.kept.get(id)?.key;
    if (!key) return true;
    if (key.file) return mark !== `${key.file}:${key.ino}:${key.size}`;
    // Without a size or a count, the host's change token tells, and only within this process.
    return mark !== undefined ? key.mark !== mark : key.revision !== revision || key.at !== process.pid;
  }

  /** Drop the summaries of sessions that are no longer stored. */
  async forget(listed) {
    for (const [id, { key }] of [...this.kept]) {
      if (listed.has(id)) continue;
      // Another profile may keep its sessions elsewhere: one whose log is still there stays kept, and is not shown.
      if (key.file) { try { await fs.stat(key.file); continue; } catch (error) { if (error?.code !== 'ENOENT') continue; } } else if (!listed.size) continue;
      this.kept.delete(id);
      await fs.rm(this.fileFor(id), { force: true }).catch(this.onError);
    }
    for (const id of this.failed.keys()) if (!listed.has(id)) this.failed.delete(id);
  }

  async work(gen) {
    while (gen === this.gen && this.queue.length) {
      if (!this.may(gen)) { await this.halt(); return; }
      const id = this.queue.shift();
      const now = this.listed.get(id);
      if (!now) { this.scan.done += 1; continue; }
      let more = false;
      try {
        const done = await (now.file ? this.reader.run(this.job(id, now.file)) : this.ask(id, now));
        if (gen !== this.gen) { await fs.rm(this.fileFor(id), { force: true }).catch(() => {}); return; }
        if (!this.may(gen)) { await this.halt(id); return; }
        this.kept.set(id, { key: done.key, sum: done.sum });
        this.failed.delete(id);
        more = done.more === true;
      } catch (error) {
        if (gen !== this.gen) return;
        this.failed.set(id, { mark: now.mark ?? now.revision, code: codeOf(error) });
        if (error?.code !== 'LARGE') this.onError(Object.assign(new Error(`a session log could not be read (${codeOf(error)})`), { code: codeOf(error) }));
      }
      if (more) this.queue.push(id); else this.scan.done += 1;
    }
    if (gen === this.gen) this.scan = { ...this.scan, running: false };
  }

  job(id, file, lists = false) { return { id, file, kept: this.fileFor(id), readings: this.readings(), own: this.own, budget: lists ? LISTS_MS : this.turnMs, lists }; }

  /** Read a session through the host's storage service, a slice of events at a time. */
  async ask(id, now, lists = false, { signal, ms = LISTS_MS } = {}) {
    const until = performance.now() + ms;
    if (now.size > this.hostMax) throw Object.assign(new Error('too large to decode in the host'), { code: 'LARGE' });
    const job = this.job(id, undefined, lists);
    const { state, make } = await startFold(job, (key) => !key.file);
    const handle = await this.persistence().open(id, 'read');
    try {
      const go = async (from) => {
        const fold = make(from);
        fold.header(handle.header ?? {});
        for (;;) {
          signal?.throwIfAborted();
          const { events } = await handle.read(fold.s.seq, 500);
          const before = fold.s.seq;
          for (const event of events) fold.take(event);
          // A slice that moves nothing on is the end, whatever is in it.
          if (events.length < 500 || fold.s.seq === before) return { fold };
          // What is counted is read to its end; what someone waits for, for so long.
          if (lists && performance.now() >= until) return { fold, more: true };
          await nextTurn();
        }
      };
      const { fold, more } = await go(state);
      const key = { mark: now.mark, revision: now.revision, at: process.pid, bad: 0 };
      return lists ? { sum: brief(fold), key, lists: fold.lists(), more } : { sum: await keep(job.kept, id, key, fold), key };
    } finally { await handle.close?.(); }
  }

  /**
   * One session's lists (lib/insight-fold.js `lists`), read again from its log
   * and never stored: `{ sum, lists, more }`, or undefined for a session the host does not have.
   * `ms`: read for at most this long; what was not read to the end (`more`) is not remembered.
   */
  async session(id, { signal, ms = LISTS_MS } = {}) {
    const now = this.listed.get(id);
    if (!now) return undefined;
    const mark = now.mark ?? now.revision;
    const had = this.lists.get(id);
    if (had?.mark === mark) return had.done;
    const { gen } = this;
    const done = await (now.file ? this.reader.run({ ...this.job(id, now.file, true), budget: ms }, { hold: true, signal }) : this.ask(id, now, true, { signal, ms }));
    // Turned off or cleared meanwhile: its lists hold text (commands, messages), so they are neither kept nor handed on.
    if (gen !== this.gen) return undefined;
    this.lists.delete(id);
    if (done.more) return done;
    this.lists.set(id, { mark, done });
    if (this.lists.size > LISTS_KEPT) this.lists.delete(this.lists.keys().next().value);
    return done;
  }

  /**
   * Some of a session's own text (lib/insight-text.js), read from its log for one answer: `{ texts, more, over }`
   * (`more`: the log was not read to its end; `over`: there was more text than one answer holds), or undefined for a
   * session the host does not have. Never written to disk. Only the last thing the user said in a session (`want.last`, for its card) stays in memory, until its log changes or Insight is cleared or turned off;
   * not when the log's end was not reached: something later may have been said. It never looks for new logs or begins to
   * read any: the page asks for it by itself, which is not the user opening Insight.
   */
  async texts(id, want, { signal, ms = LISTS_MS } = {}) {
    const now = this.listed.get(id);
    if (!now) return undefined;
    const mark = now.mark ?? now.revision;
    const had = want.last ? this.said.get(id) : undefined;
    if (had?.mark === mark) return had.done;
    const { gen } = this;
    const done = await (now.file ? this.reader.run({ id, file: now.file, texts: want, budget: ms }, { hold: true, signal }) : this.askTexts(id, now, want, { signal, ms }));
    // Turned off or cleared meanwhile: what was read is not handed on.
    if (gen !== this.gen) return undefined;
    if (want.last && !done.more) { this.said.delete(id); this.said.set(id, { mark, done }); if (this.said.size > SAID_KEPT) this.said.delete(this.said.keys().next().value); }
    return done;
  }

  async askTexts(id, now, want, { signal, ms }) {
    const until = performance.now() + ms;
    if (now.size > this.hostMax) throw Object.assign(new Error('too large to decode in the host'), { code: 'LARGE' });
    const reader = new TextReader(want);
    const handle = await this.persistence().open(id, 'read');
    try {
      for (let from = 0; ;) {
        signal?.throwIfAborted();
        const { events } = await handle.read(from, 500);
        for (const event of events) reader.take(event);
        const next = (events.at(-1)?.seq ?? -1) + 1;
        if (events.length < 500 || next <= from) return reader.answer(false);
        if (performance.now() >= until) return reader.answer(true);
        from = next;
        await nextTurn();
      }
    } finally { await handle.close?.(); }
  }

  /**
   * What the user said last in each of these sessions, for their cards: `{ said, more }`. A log that cannot be read is
   * `{ failed }`; `more`: the time ran out before all of them were looked at.
   */
  async lastSaid(ids, { signal, ms = LISTS_MS } = {}) {
    const until = performance.now() + ms;
    const said = {};
    for (const id of ids) {
      const rest = until - performance.now();
      if (rest <= 0) return { said, more: true };
      try {
        const read = await this.texts(id, { last: true }, { signal, ms: rest });
        if (read) said[id] = { ...read.texts, ...(read.more ? { more: true } : {}) };
      } catch (error) { if (signal?.aborted || error?.code === 'STOPPED') throw error; said[id] = { failed: true }; }
    }
    return { said };
  }

  /**
   * `work`, whose answer holds words from the logs, handed on whole or not at all: `{ cleared: true }` when Insight was
   * cleared or turned off, here or by another process, at any moment until it was done; `{ unopened: true }`
   * when this process has not looked at any log yet (DSH was restarted under an open page): the user is asked to, as a look is theirs to take.
   */
  async whole(work, { signal } = {}) {
    if (this.halted) return { cleared: true };
    if (this.epoch === undefined) return { unopened: true };
    const { gen } = this;
    let value, failed;
    if (this.may(gen)) try { value = await work(); } catch (error) { failed = error; }
    if (this.may(gen)) { signal?.throwIfAborted(); if (failed) throw failed; return value; }
    if (gen === this.gen && this.on()) await this.halt();
    return { cleared: true };
  }

  /**
   * Delete every kept summary, in memory and on disk. Rejects when a file could not be deleted.
   * `off`: Insight is being turned off; nothing then says that the page was ever opened.
   */
  clear({ off = false } = {}) {
    const { working, clearing } = this;
    // Until the user looks again: a page still open, or a request under way, does not start the reading anew.
    this.halted = true;
    this.drop();
    const wiped = this.wipe({ off, working, clearing });
    const mine = wiped.catch(() => {}).then(() => { if (this.clearing === mine) this.clearing = undefined; });
    this.clearing = mine;
    return wiped;
  }

  async wipe({ off, working, clearing }) {
    // First of all, so other processes stop: what they write from here on they take back.
    let failed;
    try { if (off) await fs.rm(this.stateFile, { force: true }); else if (this.opened()) this.epoch = this.writeEpoch(); } catch (error) { failed = error; }
    if (off) this.epoch = undefined;
    // Waited for: a summary still being written would otherwise land after the folder is gone.
    const stopped = Promise.all([this.reader.stop(), Promise.race([working, new Promise((done) => { setTimeout(done, WRITE_MS).unref?.(); })])]);
    await stopped;
    await clearing;
    await fs.rm(this.dir, { recursive: true, force: true, maxRetries: 3 });
    if (failed) throw failed;
  }

  close() { this.gen += 1; this.queue = []; this.reader.stop(); }

  /** Resolves once nothing is being read (tests). */
  async settled() { await this.asking; while (this.scan.running) await new Promise((done) => { setTimeout(done, 5); }); }
}
