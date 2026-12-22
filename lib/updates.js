/**
 * Keeping the plugin up to date, through DSH's own plugin manager.
 *
 * Once a day at most the plugin asks the host which newer versions of itself
 * are published (`pluginManager.listVersions`) and picks one the same way the
 * host's Plugins page does: the newest that declares a bundle, accepts the
 * running DSH, and is neither deprecated nor a prerelease. The plugin page
 * shows it, with a button that hands the update to the host
 * (`pluginManager.updateBundle`).
 *
 * With "Update automatically" on (the default) the plugin hands it over by
 * itself, only while idle: the host stops the installed version before it
 * installs the new one, so with live reload (HMR) an update waits until no
 * ModelGo call has run for {@link QUIET_MS} (a call counts from its first step,
 * reading the key and the models) and no session of this DSH is running
 * (`agents.list()`, every agent `idle`). A host that cannot say whether its
 * sessions run is never treated as idle. Just before the hand-over the host is
 * asked once more for the version (it may have been withdrawn), and idle is
 * judged again after that answer. The host still looks the version up once
 * more before it removes anything, and it offers no way to hold new calls
 * back meanwhile, so a conversation started in those few seconds can be cut
 * off and need sending again. Without live reload the host installs the new
 * version beside the running one and it takes effect at the next start, which
 * stops nothing, so it goes ahead at once.
 *
 * The plugin never downloads or replaces files itself, runs no command and
 * evaluates no code: installation, its checks and the rollback of a failed
 * installation are the host's. A version that failed is not tried again for
 * {@link RETRY_AFTER_MS}.
 *
 * The host removes the running plugin during an update, so the outcome is
 * read by whichever version starts next: before the hand-over the plugin
 * writes what it is about to do (`pending`, and an automatic update does not
 * start unless that write succeeded), and at start a version that finds
 * itself to be the target records the update as done, while one that finds
 * itself still the old version records the target as failed. Each DSH profile
 * keeps its own record (index.js names the file), and a record made under
 * another DSH version or another kind of host is looked at again.
 *
 * Where the host has no version list (DSH 0.2.1) the plugin reads its npm
 * registry document instead, picks by the same rules, and only says that a new
 * version exists and how to install it.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { compare, gt, isPrerelease, satisfies, valid } from './semver.js';

export const PACKAGE = '@model-go/dsh-modelgo-provider';
const HOUR_MS = 60 * 60 * 1000;
/** At most one look for a new version in this long (besides a retry after a failed look, "Check now", and the look just before an automatic update). */
export const CHECK_EVERY_MS = 24 * HOUR_MS;
/** After a look that failed (offline, registry down), the next one. */
export const CHECK_RETRY_MS = HOUR_MS;
/** A version whose update failed is not tried again automatically for this long. */
export const RETRY_AFTER_MS = 24 * HOUR_MS;
/**
 * How long without any ModelGo call before an automatic update may start. A
 * turn is several calls with tool runs (commands, edits, tests) between them,
 * which often take minutes, and DSH's own housekeeping (naming a session,
 * compaction) can call a model while the session reads idle; ten minutes
 * covers those pauses and the time someone takes to read an answer and type
 * the next message, and still lets an idle DSH update within the hour.
 */
export const QUIET_MS = 10 * 60 * 1000;
/** How often the automatic update looks for a moment to run. */
export const TICK_MS = 5 * 60 * 1000;
/** The first look after start, so start-up itself is not slowed. */
export const FIRST_TICK_MS = 60 * 1000;
/** An update begun this long ago whose outcome nobody reported counts as failed. */
export const PENDING_STALE_MS = 30 * 60 * 1000;
/** "Updated to vX" stays on the page this long unless closed. */
export const DONE_SHOWN_MS = 7 * 24 * HOUR_MS;

/**
 * The version the host's list offers, by the host's own rule (dsh-client-ui-plugin-manager `updateCandidate`),
 * newer than both the version on disk the host reports and the one running here.
 * @param list - `pluginManager.listVersions()`'s answer.
 * @param running - this plugin's own version.
 * @returns `{ version, registry }`, or undefined.
 */
export function pickHostUpdate(list, running) {
  if (list?.status !== 'listed' || !Array.isArray(list.versions)) return undefined;
  const floors = [list.installed, running].filter(valid);
  if (!floors.length) return undefined;
  const newer = list.versions
    .filter((v) => typeof v?.version === 'string' && valid(v.version) && floors.every((floor) => gt(v.version, floor)))
    .sort((a, b) => compare(b.version, a.version));
  const found = newer.find((v) => v.bundle === true && v.incompatible === undefined && v.deprecated === undefined && v.prerelease !== true && !isPrerelease(v.version));
  return found ? { version: found.version, ...(list.registry ? { registry: list.registry } : {}) } : undefined;
}

/**
 * The same choice from the npm registry document, for a host without a version list. Stricter than the
 * host's rule, because nothing re-checks it: a version must declare a DSH bundle and a DSH range
 * (`engines.dsh`) the running DSH fits; one that says nothing about DSH is not vouched for.
 * @param doc - the package document (`GET <registry>/<name>`).
 * @param installed - the running version.
 * @param dsh - the running DSH version; without it no version can be vouched for.
 */
export function pickRegistryUpdate(doc, installed, dsh) {
  const versions = Object.values(doc?.versions ?? {}).filter((v) => v && typeof v.version === 'string' && valid(v.version));
  const ok = (v) => gt(v.version, installed) && !isPrerelease(v.version) && !v.deprecated
    && v.dsh?.bundle !== undefined && v.dsh?.bundle !== null
    && typeof v.engines?.dsh === 'string' && dsh !== undefined && satisfies(dsh, v.engines.dsh) === true;
  const found = versions.filter(ok).sort((a, b) => compare(b.version, a.version))[0];
  return found ? { version: found.version } : undefined;
}

/**
 * What the host's `updateBundle` answer left behind, by the stage it stopped at.
 * - `applied` / `overridden` / `restart`: installed.
 * - `kept`: refused or failed before anything changed; the running version is untouched.
 * - `stopped`: failed while removing the old version after it had been switched off; ModelGo may be off.
 * - `restored`: the new version failed and the old one was installed again.
 * - `broken`: the new version failed and putting the old one back failed too.
 * - `unknown`: anything the answer does not settle.
 */
export function outcomeOf(answer) {
  const result = answer?.result;
  const application = result?.application;
  if (application === 'applied') return 'applied';
  if (application === 'overridden') return 'overridden';
  if (application === 'restart-required') return 'restart';
  if (application !== 'failed' && application !== 'cancelled') return 'unknown';
  if (answer.restore) {
    const back = answer.restore.application;
    return back === 'applied' || back === 'overridden' || back === 'restart-required' ? 'restored' : 'broken';
  }
  if (result.changed === false) return 'kept';
  if (answer.step === 'remove') return 'stopped';
  return 'unknown';
}

/**
 * The DSH profile this copy of the plugin runs in. DSH 0.2.2 and later name it in the User-Agent
 * (`dsh-profile/<name>`); DSH 0.2.1 does not, so it is read from where the plugin is installed:
 * `<DSH home>/profiles/<name>/node_modules/...`. A copy linked in from a folder elsewhere names none.
 * @param options.userAgent - the host's User-Agent.
 * @param options.file - this module's real path on disk.
 * @returns the profile's name, or undefined.
 */
export function profileOf({ userAgent, file }) {
  const named = /(?:^|\s)dsh-profile\/(\S+)$/.exec(userAgent ?? '')?.[1];
  if (named) return named;
  return /[\\/]profiles[\\/]([^\\/]+)[\\/]node_modules[\\/]/.exec(file ?? '')?.[1];
}

/** ModelGo calls in flight, and when the last one ended. */
export class Activity {
  /**
   * @param now - the clock.
   * @param options.since - when to count the quiet time from before any call ends. The
   *   plugin passes its load time: a reload (a setting changed, the plugin was switched
   *   on, an update) forgets the calls before it, which may have ended a moment ago.
   */
  constructor(now = () => Date.now(), { since = 0 } = {}) { this.now = now; this.running = 0; this.lastEndedAt = since; }
  /** @returns the call's end; calling it again does nothing. */
  begin() {
    this.running += 1;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      this.running -= 1;
      this.lastEndedAt = this.now();
    };
  }
}

/**
 * Whether an update could start now without cutting anything off that is known to run.
 * @param options.activity - the plugin's {@link Activity}.
 * @param options.agents - the host's `agents` service, or undefined.
 * @returns `{ idle: true }`, or `{ idle: false, reason }`: `call` (a ModelGo
 *   call runs), `recent` (one ended less than {@link QUIET_MS} ago), `session`
 *   (a session of this DSH runs), `unknown` (the host cannot say).
 */
export function idleNow({ activity, agents, now }) {
  if (activity.running > 0) return { idle: false, reason: 'call' };
  if (activity.lastEndedAt && now - activity.lastEndedAt < QUIET_MS) return { idle: false, reason: 'recent' };
  if (typeof agents?.list !== 'function') return { idle: false, reason: 'unknown' };
  let list;
  try { list = agents.list(); } catch { return { idle: false, reason: 'unknown' }; }
  if (!Array.isArray(list)) return { idle: false, reason: 'unknown' };
  // Anything but a stated `idle` counts as running.
  if (list.some((agent) => agent?.status !== 'idle')) return { idle: false, reason: 'session' };
  return { idle: true };
}

/** The update record, one small JSON file in the plugin's data folder; writes run one at a time. */
export class UpdateStore {
  constructor(file) { this.file = file; this.queue = Promise.resolve(); }
  async read() {
    try {
      const value = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  write(value) {
    const text = `${JSON.stringify(value)}\n`;
    const run = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, text);
      await fs.rename(tmp, this.file);
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const refuse = (code, message) => Object.assign(new Error(message), { code });

/** A record written by an earlier build kept one failure; now each version keeps its own. */
const failuresOf = (failed) => {
  if (!failed || typeof failed !== 'object') return {};
  if (typeof failed.version === 'string') return { [failed.version]: { at: failed.at, reason: failed.reason } };
  return Object.fromEntries(Object.entries(failed).filter(([, f]) => f && typeof f.at === 'number'));
};

/**
 * @param host.store - an {@link UpdateStore}, this profile's own.
 * @param host.installed - the running version.
 * @param host.manager() - the host's `pluginManager`, or undefined.
 * @param host.hmr() - whether the host reloads plugins live.
 * @param host.detach(fn) - optional: run `fn` outside DSH's live-update transaction (see `schedule`); false when it could not.
 * @param host.agents() - the host's `agents` service, or undefined.
 * @param host.activity - an {@link Activity}.
 * @param host.auto() - whether "Update automatically" is on.
 * @param host.dsh() - the running DSH version, or undefined.
 * @param host.registry(signal) - the npm registry document, for a host without a version list.
 * @param host.npm() - whether this copy was installed from the npm registry (for the hint without a version list).
 * @param host.now() - epoch ms.
 * @param host.log(line) - a line for the host log.
 */
export class Updater {
  constructor(host) {
    this.host = host;
    this.state = {};
    this.disposed = false;
    this.running = undefined;
    this.ready = undefined;
    this.checking = undefined;
    /** Set when automatic updates cannot run safely here (see `schedule`); the hint and the button stay. */
    this.autoBroken = undefined;
  }

  now() { return this.host.now?.() ?? Date.now(); }

  /** What the host offers: `host` (list and update), `list` (list only), `registry` (neither), or `none`. */
  mode() {
    const manager = this.host.manager();
    if (typeof manager?.listVersions === 'function') return typeof manager.updateBundle === 'function' ? 'host' : 'list';
    return typeof this.host.registry === 'function' ? 'registry' : 'none';
  }

  /** What a record's offer is about: an answer from another DSH version or another kind of host is not reused. */
  context() { return { dsh: this.host.dsh?.() ?? null, mode: this.mode() }; }

  /** @returns whether the record reached the disk; an instance that was stopped writes nothing. */
  async save() {
    if (this.disposed) return false;
    try {
      await this.host.store.write(this.state);
      return true;
    } catch (error) {
      this.host.log?.(`update record not saved: ${error?.message ?? error}`);
      return false;
    }
  }

  /** Read the record and settle what the previous version left: an update that took, or one that did not. */
  start() {
    return (this.ready ??= (async () => {
      const s = await this.host.store.read();
      const { installed } = this.host;
      const now = this.now();
      s.failed = failuresOf(s.failed);
      const pending = s.pending;
      if (pending?.to) {
        if (installed === pending.to) s.done = { from: pending.from, to: pending.to, at: now, auto: pending.auto === true };
        else if (installed === pending.from) this.recordFailure(s, pending.to, { outcome: 'kept', auto: pending.auto === true, reason: 'not-installed', now });
        delete s.pending;
      } else if (typeof s.seen === 'string' && s.seen !== installed && gt(installed, s.seen)) {
        // Updated another way: the Plugins page, `dsh plugin`, a reinstall.
        s.done = { from: s.seen, to: installed, at: now, auto: false };
      }
      if (s.restart && !gt(s.restart.version, installed)) delete s.restart;
      const context = this.context();
      // An answer about another running version, DSH version or kind of host is not reused.
      if (s.context?.dsh !== context.dsh || s.context?.mode !== context.mode || s.seen !== installed) {
        delete s.latest;
        delete s.nextCheckAt;
        delete s.checkError;
        s.context = context;
      }
      s.seen = installed;
      if (s.latest && !(valid(s.latest.version) && gt(s.latest.version, installed))) s.latest = null;
      this.state = s;
      await this.save();
    })());
  }

  recordFailure(s, version, { outcome, auto, reason, detail, now = this.now() }) {
    const kept = Object.entries(failuresOf(s.failed)).filter(([, f]) => now - f.at < RETRY_AFTER_MS);
    s.failed = { ...Object.fromEntries(kept), [version]: { at: now, reason, ...(detail ? { detail } : {}) } };
    s.lastFailure = { version, outcome, auto: auto === true, at: now };
    this.host.log?.(`update to ${version} failed (${outcome}): ${reason}${detail ? ` (${detail})` : ''}`);
  }

  failedRecently(version) {
    const f = this.state.failed?.[version];
    return Boolean(f && this.now() - f.at < RETRY_AFTER_MS);
  }

  /** An update begun and never reported (the page was closed mid-way) counts as failed after a while; true when it changed the record. */
  settle() {
    const s = this.state;
    if (!s.pending || this.running || this.now() - s.pending.at <= PENDING_STALE_MS) return false;
    this.recordFailure(s, s.pending.to, { outcome: 'unknown', auto: s.pending.auto, reason: 'unreported' });
    delete s.pending;
    return true;
  }

  /** Look for a newer version, at most once in {@link CHECK_EVERY_MS} unless `force`; two looks at once ask once. */
  async check({ force = false, signal } = {}) {
    await this.start();
    if (this.disposed) return undefined;
    if (this.checking) return this.checking;
    if (!force && typeof this.state.nextCheckAt === 'number' && this.now() < this.state.nextCheckAt) return this.state.latest;
    this.checking = this.look(signal).finally(() => { this.checking = undefined; });
    return this.checking;
  }

  async look(signal) {
    const mode = this.mode();
    if (mode === 'none') return undefined;
    const now = this.now();
    const { installed } = this.host;
    try {
      let latest = null;
      if (mode === 'registry') {
        // The hint says "uninstall and install again", which fits a copy from npm only.
        if (this.host.npm?.() === true) {
          const found = pickRegistryUpdate(await this.host.registry(signal), installed, this.host.dsh());
          latest = found ? { ...found, via: 'registry' } : null;
        }
      } else {
        const list = await this.host.manager().listVersions(PACKAGE, {});
        if (this.disposed) return undefined;
        if (list?.status === 'refused' && list.problem !== 'not-updatable') throw Object.assign(new Error(list.reason ?? list.problem), { code: list.problem });
        // Installed from a folder, a tarball or Git: the host offers no update for it, and neither does the page.
        const found = list?.status === 'listed' ? pickHostUpdate(list, installed) : undefined;
        latest = found ? { ...found, via: 'host' } : null;
      }
      if (this.disposed) return undefined;
      Object.assign(this.state, { latest, checkedAt: now, nextCheckAt: now + CHECK_EVERY_MS, context: this.context() });
      delete this.state.checkError;
    } catch (error) {
      if (this.disposed) return undefined;
      // The offer found before stays as a hint; an automatic update waits for a look that worked.
      Object.assign(this.state, { checkError: String(error?.code ?? error?.message ?? error), nextCheckAt: now + CHECK_RETRY_MS });
    }
    await this.save();
    return this.state.latest;
  }

  /** Why an automatic update would not start now, or undefined when it may. */
  blocked() {
    const s = this.state;
    if (this.disposed) return 'disposed';
    if (!this.host.auto()) return 'off';
    // Installed for the next start: nothing more until DSH restarts.
    if (s.restart) return 'restart';
    if (!s.latest) return 'none';
    if (s.latest.via !== 'host' || this.mode() !== 'host' || this.autoBroken) return 'unsupported';
    if (this.running || s.pending) return 'running';
    if (this.failedRecently(s.latest.version)) return 'failed';
    if (s.checkError) return 'check-failed';
    return this.busy();
  }

  busy() {
    if (!this.host.hmr()) return undefined;
    const idle = idleNow({ activity: this.host.activity, agents: this.host.agents(), now: this.now() });
    return idle.idle ? undefined : `busy:${idle.reason}`;
  }

  /** One round of the timer: look for a version, confirm it with the host, then update when nothing stands in the way. */
  async tick() {
    if (this.disposed) return 'disposed';
    await this.check();
    if (this.disposed) return 'disposed';
    if (this.settle()) await this.save();
    let why = this.blocked();
    if (why) return why;
    // The day's answer may be stale (withdrawn, no longer compatible): ask again, and judge idle after this answer.
    await this.check({ force: true });
    why = this.blocked();
    if (why) return why;
    return (await this.update(this.state.latest, { auto: true })) ?? 'started';
  }

  /**
   * Mark an update as under way, before the host is asked (the next version reads it). Only the
   * version the host listed last may be begun; anything else is refused as `STALE`.
   * @returns the version and the registry to hand to the host.
   */
  async begin(to, { auto }) {
    await this.start();
    if (this.disposed) throw refuse('DISPOSED', 'this copy of the plugin was stopped');
    this.settle();
    if (this.running || this.state.pending) throw refuse('BUSY', 'an update is already running');
    const latest = this.state.latest;
    if (!latest || latest.via !== 'host' || compare(latest.version, to) !== 0) throw refuse('STALE', `${to} is not offered now`);
    this.state.pending = { from: this.host.installed, to: latest.version, at: this.now(), auto: auto === true };
    if (!(await this.save()) && auto) {
      delete this.state.pending;
      throw refuse('UNSAVED', 'the update record could not be written');
    }
    return { to: latest.version, ...(latest.registry ? { registry: latest.registry } : {}) };
  }

  /** Right before the hand-over: still running, still on, still this version, still an update call, still idle. */
  recheck(target) {
    if (this.disposed) return 'disposed';
    if (!this.host.auto()) return 'off';
    const latest = this.state.latest;
    if (!latest || latest.version !== target.version || latest.registry !== target.registry) return 'stale';
    if (this.mode() !== 'host' || this.autoBroken) return 'unsupported';
    return this.busy();
  }

  /** What the host answered, while this version still runs. */
  async finish(to, answer) {
    await this.start();
    if (this.disposed) return;
    const s = this.state;
    const now = this.now();
    const outcome = outcomeOf(answer);
    const auto = s.pending?.auto === true;
    delete s.pending;
    const dropOffer = () => { if (s.latest && !gt(s.latest.version, to)) s.latest = null; };
    if (outcome === 'restart') {
      s.restart = { version: to, at: now, auto };
      dropOffer();
    } else if (outcome === 'applied' || outcome === 'overridden') {
      s.done = { from: this.host.installed, to, at: now, auto };
      dropOffer();
    } else {
      const error = answer?.result?.error;
      // The host's own words, kept short, for the self-check and the log; never shown as an error dialog.
      const detail = typeof error?.diagnostic === 'string' && error.diagnostic ? error.diagnostic.slice(0, 300) : undefined;
      this.recordFailure(s, to, { outcome, auto, reason: String(error?.code ?? answer?.result?.application ?? 'failed'), detail, now });
    }
    await this.save();
  }

  /** Hand one version to the host's update. */
  async update(target, { auto }) {
    let begun;
    try {
      begun = await this.begin(target.version, { auto });
    } catch (error) {
      if (!auto) throw error;
      return { BUSY: 'running', STALE: 'stale', UNSAVED: 'unsaved', DISPOSED: 'disposed' }[error.code] ?? 'failed';
    }
    if (auto) {
      const why = this.recheck(target);
      if (why) {
        delete this.state.pending;
        await this.save();
        return why;
      }
    }
    this.running = begun.to;
    let result;
    try {
      this.host.log?.(`${auto ? 'updating automatically' : 'updating'} from ${this.host.installed} to ${begun.to}`);
      result = await this.host.manager().updateBundle(PACKAGE, begun.to, begun.registry ? { registry: begun.registry } : {});
    } catch (error) {
      result = { result: { application: 'failed', error: { code: String(error?.code ?? 'FAILED') } } };
    } finally {
      this.running = undefined;
    }
    // Removed by the update: the version that starts next reads `pending`.
    if (this.disposed) return undefined;
    await this.finish(begun.to, result);
    return undefined;
  }

  /** The record as the plugin page reads it. */
  async view() {
    await this.start();
    if (this.settle()) await this.save();
    const s = this.state;
    const now = this.now();
    const failure = s.lastFailure && now - s.lastFailure.at < RETRY_AFTER_MS ? s.lastFailure : undefined;
    return {
      installed: this.host.installed,
      mode: this.mode(),
      auto: this.host.auto(),
      hmr: this.host.hmr(),
      ...(s.latest ? { latest: s.latest.version, via: s.latest.via, ...(s.latest.registry ? { registry: s.latest.registry } : {}) } : {}),
      // Why an automatic update has not run yet (`blocked`), for the diagnostics and the log.
      ...(s.latest ? { waiting: this.blocked() ?? 'ready' } : {}),
      ...(s.checkedAt ? { checkedAt: s.checkedAt } : {}),
      ...(s.checkError ? { checkError: s.checkError } : {}),
      ...(s.restart ? { restart: s.restart.version } : {}),
      ...(s.latest && this.failedRecently(s.latest.version) ? { failed: s.latest.version } : {}),
      ...(failure ? { lastFailure: { version: failure.version, outcome: failure.outcome, auto: failure.auto === true } } : {}),
      ...(s.pending ? { pending: { to: s.pending.to, auto: s.pending.auto === true } } : {}),
      ...(s.done && now - s.done.at < DONE_SHOWN_MS ? { done: { from: s.done.from, to: s.done.to, auto: s.done.auto === true } } : {}),
      ...(this.autoBroken ? { autoBroken: true } : {}),
    };
  }

  /** "Updated to vX", or a failure line, was closed. */
  async dismissDone() {
    await this.start();
    delete this.state.done;
    delete this.state.lastFailure;
    await this.save();
  }

  /** Run {@link tick} now and then until disposed; returns the disposer. */
  schedule({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    let timer;
    const next = (ms) => {
      if (this.disposed) return;
      timer = setTimer(() => {
        this.tick().catch((error) => this.host.log?.(`update check failed: ${error?.message ?? error}`)).finally(() => next(TICK_MS));
      }, ms);
      timer?.unref?.();
    };
    // A version DSH loaded during a live update starts inside that update's transaction, and its
    // timers would carry it: DSH then refuses the next update as nested. Start outside it; where
    // that cannot be done, the timer still looks for versions, but nothing is installed by itself.
    let left;
    let problem;
    try {
      left = typeof this.host.detach === 'function' ? this.host.detach(() => next(FIRST_TICK_MS)) : (next(FIRST_TICK_MS), true);
    } catch (error) { left = false; problem = error; }
    if (left === false) {
      if (timer === undefined) next(FIRST_TICK_MS);
      this.autoBroken = 'detach';
      this.host.log?.(`automatic update is off: could not leave DSH's live-update transaction${problem ? ` (${problem?.message ?? problem})` : ''}`);
    }
    return () => { this.disposed = true; clearTimer(timer); };
  }
}
