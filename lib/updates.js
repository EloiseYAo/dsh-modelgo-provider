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
 * itself, but only while nothing could be cut off: the host stops the
 * installed version before it installs the new one, so with live reload (HMR)
 * an update waits until no ModelGo call has run for {@link QUIET_MS} and no
 * session of this DSH is running (`agents.list()`, every agent `idle`). A host
 * that cannot say whether its sessions run is never treated as idle. Without
 * live reload the host installs the new version beside the running one and it
 * takes effect at the next start, which stops nothing, so it goes ahead at once.
 *
 * The plugin never downloads or replaces files itself, runs no command and
 * evaluates no code: installation, its checks and the rollback of a failed
 * installation are the host's. A version that failed is not tried again for
 * {@link RETRY_AFTER_MS}.
 *
 * The host removes the running plugin during an update, so the outcome is
 * read by whichever version starts next: before the hand-over the plugin
 * writes what it is about to do (`pending`), and at start a version that finds
 * itself to be the target records the update as done, while one that finds
 * itself still the old version records the target as failed.
 *
 * Where the host has no version list (DSH 0.2.1) the plugin reads its npm
 * registry document instead, picks by the same rules, and only says that a new
 * version exists and how to install it.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { compare, gt, isPrerelease, satisfies } from './semver.js';

export const PACKAGE = '@model-go/dsh-modelgo-provider';
const HOUR_MS = 60 * 60 * 1000;
/** At most one look for a new version in this long. */
export const CHECK_EVERY_MS = 24 * HOUR_MS;
/** After a look that failed (offline, registry down), the next one. */
export const CHECK_RETRY_MS = HOUR_MS;
/** A version whose update failed is not tried again automatically for this long. */
export const RETRY_AFTER_MS = 24 * HOUR_MS;
/** How long without any ModelGo call before an automatic update may start. */
export const QUIET_MS = 2 * 60 * 1000;
/** How often the automatic update looks for a moment to run. */
export const TICK_MS = 5 * 60 * 1000;
/** The first look after start, so start-up itself is not slowed. */
export const FIRST_TICK_MS = 60 * 1000;
/** An update begun this long ago whose outcome nobody reported counts as failed. */
export const PENDING_STALE_MS = 30 * 60 * 1000;
/** "Updated to vX" stays on the page this long unless closed. */
export const DONE_SHOWN_MS = 7 * 24 * HOUR_MS;

/**
 * The version the host's list offers, by the host's own rule (dsh-client-ui-plugin-manager `updateCandidate`).
 * @param list - `pluginManager.listVersions()`'s answer.
 * @returns `{ version, registry }`, or undefined.
 */
export function pickHostUpdate(list) {
  if (list?.status !== 'listed' || !Array.isArray(list.versions)) return undefined;
  const newer = list.versions
    .filter((v) => typeof v?.version === 'string' && (list.installed === undefined || gt(v.version, list.installed)))
    .sort((a, b) => compare(b.version, a.version));
  const found = newer.find((v) => v.bundle === true && v.incompatible === undefined && v.deprecated === undefined && v.prerelease !== true && !isPrerelease(v.version));
  return found ? { version: found.version, ...(list.registry ? { registry: list.registry } : {}) } : undefined;
}

/**
 * The same choice from the npm registry document, for a host without a version list.
 * @param doc - the package document (`GET <registry>/<name>`).
 * @param installed - the running version.
 * @param dsh - the running DSH version; without it no version can be vouched for.
 */
export function pickRegistryUpdate(doc, installed, dsh) {
  const versions = Object.values(doc?.versions ?? {}).filter((v) => v && typeof v.version === 'string');
  const ok = (v) => gt(v.version, installed) && !isPrerelease(v.version) && !v.deprecated && v.dsh?.bundle !== undefined
    && (v.engines?.dsh === undefined || (dsh !== undefined && satisfies(dsh, v.engines.dsh) === true));
  const found = versions.filter(ok).sort((a, b) => compare(b.version, a.version))[0];
  return found ? { version: found.version } : undefined;
}

/** ModelGo calls in flight, and when the last one ended. */
export class Activity {
  constructor(now = () => Date.now()) { this.now = now; this.running = 0; this.lastEndedAt = 0; }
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
 * Whether an update could start now without cutting anything off.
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

/** The update record, one small JSON file in the plugin's data folder. */
export class UpdateStore {
  constructor(file) { this.file = file; }
  async read() {
    try {
      const value = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  async write(value) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(value)}\n`);
    await fs.rename(tmp, this.file);
  }
}

const failureOf = (result) => {
  const inner = result?.result;
  return inner?.error?.code ?? inner?.application ?? 'failed';
};

/**
 * @param host.store - an {@link UpdateStore}.
 * @param host.installed - the running version.
 * @param host.manager() - the host's `pluginManager`, or undefined.
 * @param host.hmr() - whether the host reloads plugins live.
 * @param host.detach(fn) - optional: run `fn` outside DSH's live-update transaction (see `schedule`).
 * @param host.agents() - the host's `agents` service, or undefined.
 * @param host.activity - an {@link Activity}.
 * @param host.auto() - whether "Update automatically" is on.
 * @param host.dsh() - the running DSH version, or undefined.
 * @param host.registry(signal) - the npm registry document, for a host without a version list.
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
  }

  now() { return this.host.now?.() ?? Date.now(); }

  /** What the host offers: `host` (list and update), `list` (list only), `registry` (neither), or `none`. */
  mode() {
    const manager = this.host.manager();
    if (typeof manager?.listVersions === 'function') return typeof manager.updateBundle === 'function' ? 'host' : 'list';
    return typeof this.host.registry === 'function' ? 'registry' : 'none';
  }

  async save() { if (!this.disposed) await this.host.store.write(this.state).catch((error) => this.host.log?.(`update record not saved: ${error.message}`)); }

  /** Read the record and settle what the previous version left: an update that took, or one that did not. */
  start() {
    return (this.ready ??= (async () => {
      const s = await this.host.store.read();
      const { installed } = this.host;
      const now = this.now();
      const pending = s.pending;
      if (pending?.to) {
        if (installed === pending.to) s.done = { from: pending.from, to: pending.to, at: now, auto: pending.auto === true };
        else if (installed === pending.from) s.failed = { version: pending.to, at: now, reason: 'not-installed' };
        delete s.pending;
        delete s.restart;
      } else if (typeof s.seen === 'string' && s.seen !== installed && gt(installed, s.seen)) {
        // Updated another way: the Plugins page, `dsh plugin`, a reinstall.
        s.done = { from: s.seen, to: installed, at: now, auto: false };
      }
      if (s.restart && s.restart.version === installed) delete s.restart;
      s.seen = installed;
      if (s.latest && !gt(s.latest.version, installed)) s.latest = null;
      this.state = s;
      await this.save();
    })());
  }

  /** Look for a newer version, at most once in {@link CHECK_EVERY_MS} unless `force`. */
  async check({ force = false, signal } = {}) {
    await this.start();
    const now = this.now();
    if (!force && typeof this.state.nextCheckAt === 'number' && now < this.state.nextCheckAt) return this.state.latest;
    const mode = this.mode();
    if (mode === 'none') return undefined;
    const { installed } = this.host;
    try {
      let latest;
      if (mode === 'registry') {
        const found = pickRegistryUpdate(await this.host.registry(signal), installed, this.host.dsh());
        latest = found ? { ...found, via: 'registry' } : null;
      } else {
        const list = await this.host.manager().listVersions(PACKAGE, {});
        if (list?.status === 'refused' && list.problem !== 'not-updatable') throw Object.assign(new Error(list.reason ?? list.problem), { code: list.problem });
        // Installed from a folder, a tarball or Git: the host offers no update for it, and neither does the page.
        const found = list?.status === 'listed' ? pickHostUpdate(list) : undefined;
        latest = found ? { ...found, via: 'host' } : null;
      }
      Object.assign(this.state, { latest, checkedAt: now, nextCheckAt: now + CHECK_EVERY_MS });
      delete this.state.checkError;
    } catch (error) {
      if (this.disposed) return undefined;
      Object.assign(this.state, { checkError: String(error?.code ?? error?.message ?? error), nextCheckAt: now + CHECK_RETRY_MS });
    }
    await this.save();
    return this.state.latest;
  }

  /** Why an automatic update would not start now, or undefined when it may. */
  blocked() {
    const s = this.state;
    const now = this.now();
    if (!this.host.auto()) return 'off';
    if (!s.latest) return 'none';
    if (s.latest.via !== 'host' || this.mode() !== 'host') return 'unsupported';
    // An update the page began and never reported (the page was closed mid-way) holds nothing up for long.
    if (s.pending && !this.running && !s.restart && now - s.pending.at > PENDING_STALE_MS) {
      s.failed = { version: s.pending.to, at: now, reason: 'unreported' };
      delete s.pending;
    }
    if (s.restart?.version === s.latest.version) return 'restart';
    if (this.running || s.pending) return 'running';
    if (s.failed?.version === s.latest.version && now - s.failed.at < RETRY_AFTER_MS) return 'failed';
    if (!this.host.hmr()) return undefined;
    const idle = idleNow({ activity: this.host.activity, agents: this.host.agents(), now });
    return idle.idle ? undefined : `busy:${idle.reason}`;
  }

  /** One round of the timer: look for a version, then update when nothing stands in the way. */
  async tick() {
    if (this.disposed) return undefined;
    await this.check();
    const why = this.blocked();
    if (why) return why;
    return (await this.update(this.state.latest, { auto: true })) ?? 'started';
  }

  /** Mark an update as under way, before the host is asked (the next version reads it). */
  async begin(to, { auto }) {
    await this.start();
    if (this.running || this.state.pending) throw Object.assign(new Error('an update is already running'), { code: 'BUSY' });
    this.state.pending = { from: this.host.installed, to, at: this.now(), auto };
    await this.save();
  }

  /**
   * What the host answered, while this version still runs: refused before
   * anything changed, installed for the next start, or failed and restored.
   */
  async finish(to, result) {
    await this.start();
    const application = result?.result?.application;
    if (application === 'restart-required') {
      this.state.restart = { version: to, at: this.now(), auto: this.state.pending?.auto === true };
    } else if (application === 'applied' || application === 'overridden') {
      this.state.done = { from: this.host.installed, to, at: this.now(), auto: this.state.pending?.auto === true };
      delete this.state.pending;
    } else {
      const reason = failureOf(result);
      // The host's own words, kept short, for the self-check and the log; never shown as an error dialog.
      const diagnostic = result?.result?.error?.diagnostic;
      const detail = typeof diagnostic === 'string' && diagnostic ? diagnostic.slice(0, 300) : undefined;
      this.state.failed = { version: to, at: this.now(), reason, ...(detail ? { detail } : {}) };
      this.host.log?.(`update to ${to} failed: ${reason}${detail ? ` (${detail})` : ''}`);
      delete this.state.pending;
    }
    await this.save();
  }

  /** Hand one version to the host's update. */
  async update(target, { auto }) {
    await this.begin(target.version, { auto });
    // Saving the record took a moment: a turn may have started since `blocked` said idle.
    if (auto && this.host.hmr()) {
      const idle = idleNow({ activity: this.host.activity, agents: this.host.agents(), now: this.now() });
      if (!idle.idle) {
        delete this.state.pending;
        await this.save();
        return `busy:${idle.reason}`;
      }
    }
    this.running = target.version;
    let result;
    try {
      this.host.log?.(`${auto ? 'updating automatically' : 'updating'} from ${this.host.installed} to ${target.version}`);
      result = await this.host.manager().updateBundle(PACKAGE, target.version, target.registry ? { registry: target.registry } : {});
    } catch (error) {
      result = { result: { application: 'failed', error: { code: String(error?.code ?? 'FAILED') } } };
    } finally {
      this.running = undefined;
    }
    // Removed by the update: the version that starts next reads `pending`.
    if (this.disposed) return;
    await this.finish(target.version, result);
  }

  /** The record as the plugin page reads it. */
  async view() {
    await this.start();
    const s = this.state;
    const now = this.now();
    return {
      installed: this.host.installed,
      mode: this.mode(),
      auto: this.host.auto(),
      hmr: this.host.hmr(),
      ...(s.latest ? { latest: s.latest.version, via: s.latest.via, ...(s.latest.registry ? { registry: s.latest.registry } : {}) } : {}),
      // Why an automatic update has not run yet (lib/updates.js `blocked`), for the diagnostics and the log.
      ...(s.latest ? { waiting: this.blocked() ?? 'ready' } : {}),
      ...(s.checkedAt ? { checkedAt: s.checkedAt } : {}),
      ...(s.checkError ? { checkError: s.checkError } : {}),
      ...(s.restart ? { restart: s.restart.version } : {}),
      ...(s.failed && now - s.failed.at < RETRY_AFTER_MS ? { failed: s.failed.version } : {}),
      ...(s.pending ? { pending: s.pending.to } : {}),
      ...(s.done && now - s.done.at < DONE_SHOWN_MS ? { done: { from: s.done.from, to: s.done.to, auto: s.done.auto === true } } : {}),
    };
  }

  async dismissDone() {
    await this.start();
    delete this.state.done;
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
    // timers would carry it: DSH then refuses the next update as nested. Start outside it.
    const detach = typeof this.host.detach === 'function' ? this.host.detach : (fn) => fn();
    detach(() => next(FIRST_TICK_MS));
    return () => { this.disposed = true; clearTimer(timer); };
  }
}
