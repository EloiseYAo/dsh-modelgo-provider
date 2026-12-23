/**
 * Keeping the plugin up to date, through DSH's own plugin manager.
 *
 * ONE UPDATE: ALL ITS STATES AND MOVES (this table is the whole of it)
 *
 *   What is kept                                      | Where                              | Means
 *   --------------------------------------------------|------------------------------------|---------------------------------------------
 *   nothing                                           |                                    | no update; an offer may be shown
 *   `pending` {id, from, to, at, auto}                | the record (disk)                  | released: DSH has been, or is about to be, asked
 *   `history[]` {...pending, outcome, inferred?}      | the record (disk), newest first    | ended; `inferred` = no answer came, this is a guess
 *   `open` id -> version                              | memory of the DSH process, shared  | an `updateBundle` call of the plugin itself has
 *                                                     | by every copy of the plugin        | not returned
 *
 *   From      | Event                                              | To                    | The page shows
 *   ----------|----------------------------------------------------|-----------------------|--------------------------------------------
 *   nothing   | `begin`: a look that just worked offers it, the    | pending               | "Updating" (to the page that asked, once it
 *             | record is on disk, the request is still there      |                       | has the answer; it then calls DSH itself)
 *   nothing   | `begin`: `pending` or `open` is there              | nothing (BUSY)        | "the last update has not been answered"
 *   nothing   | `begin`: record not written / request cancelled /  | nothing (UNSAVED /    | "could not be started" / "try again later" /
 *             | the offer changed meanwhile / id used before       | CANCELLED / STALE)    | "the offer has changed"; DSH is not asked
 *   pending   | automatic only: something changed while the record  | nothing               | the offer again; DSH is not asked
 *             | was written (`recheck`: busy, too new, withdrawn)  |                       |
 *   pending   | `cancel`: the page never called DSH (no answer in  | history: cancelled    | the offer again; not a failure, not counted
 *             | time)                                              |                       |
 *   pending   | `finish` or the answer's file: DSH's answer, by id | history: that outcome | the outcome, if it fits the version running
 *   pending   | DSH was started after it (`startedAt`), no answer  | history: applied or   | "Updated" when that version or a newer one
 *             |                                                    | interrupted, inferred | runs, else "DSH was closed half-way"
 *   pending   | {@link PENDING_STALE_MS} without an answer         | history: unknown,     | "could not confirm", and the version running;
 *             |                                                    | inferred              | the button only when `open` is empty
 *   inferred  | DSH's answer after all, by id                      | history: that outcome | the outcome, if no later update began and it
 *             |                                                    |                       | fits the version running; else no change
 *   `open`    | that call returns, and only then                   | gone                  | the button again
 *
 *   The version running always wins: "Updated to X" is shown only while X runs, and an answer that comes
 *   late does not turn a version that runs, or an older one, into a failure. `done`, `lastFailure` and
 *   `failed` are the news and the automatic update's waiting times drawn from these ends, not states of an
 *   update. `restart` (installed, takes effect at the next start) blocks every further update until then.
 *
 *   `open` knows the plugin's own calls only. A person's update is called by the page, so for that one the
 *   plugin has `pending` for {@link PENDING_STALE_MS} and nothing after. The page that made the call shows
 *   "running", then "not known yet" (10 minutes) or "connection dropped", until DSH answers it or `view`
 *   says how the same id ended (`last`), whichever is first; an answer after that is still shown and sent.
 *
 * Once a day at most the plugin asks the host which newer versions of itself
 * are published (`pluginManager.listVersions`) and picks one the same way the
 * host's Plugins page does: the newest that declares a bundle, accepts the
 * running DSH, and is neither deprecated nor a prerelease. The plugin page
 * shows it, with a button that hands the update to the host
 * (`pluginManager.updateBundle`).
 *
 * With "Update automatically" on (off unless switched on, see {@link DEFAULT_AUTO}) the plugin hands it over by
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
 * writes what it is about to do (`pending`; no update starts unless that
 * write succeeded), and the next version reads the host's answer beside it.
 * When DSH itself was closed in between no answer can come:
 * that is known from the record being older than the running DSH, and said as
 * such. Each DSH profile
 * keeps its own record (index.js names the file), and a record made under
 * another DSH version or another kind of host is looked at again.
 *
 * A version is offered once it has been out for {@link OFFER_AFTER_MS}, and
 * installed automatically only after {@link MATURE_MS}: registries that mirror
 * npm take a while to have it. A publication time that is no real date, or
 * that lies ahead of this computer's clock, counts as not known: offered, never
 * installed automatically.
 *
 * Where the host has no version list (DSH 0.2.1) the plugin reads its npm
 * registry document instead, picks by the same rules, and only says that a new
 * version exists and how to install it.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { compare, gt, isPrerelease, satisfies, valid } from './semver.js';

export const PACKAGE = '@model-go/dsh-modelgo-provider';
/**
 * Whether "Update automatically" is on when nobody set it: off. A new version is announced on the
 * plugin page with a two-click update, and each person may switch automatic updates on. Why: DSH
 * removes the running plugin before it installs the new one and does not undo a removal that fails,
 * and nothing holds new requests back in the seconds it takes. The one place this default lives: the
 * setting (index.js) and the READMEs follow it.
 */
export const DEFAULT_AUTO = false;
const HOUR_MS = 60 * 60 * 1000;
/** At most one look for a new version in this long (besides a retry after a failed look, "Check now", and the look just before an automatic update). */
export const CHECK_EVERY_MS = 24 * HOUR_MS;
/** After a look that failed (offline, registry down), the next one. */
export const CHECK_RETRY_MS = HOUR_MS;
/** A version whose update failed is not tried again automatically for this long. */
export const RETRY_AFTER_MS = 24 * HOUR_MS;
/** Each further failure of the same version doubles that wait, up to this many times; the count is kept until a version that new runs. */
const MAX_DOUBLINGS = 3;
/**
 * A version younger than this is not installed automatically. pnpm (11, `minimumReleaseAge`) lists a
 * younger one as an exception in the profile, which voids its saved check of the lockfile: the next
 * update then asks the registry about every package again before anything happens. A version whose
 * publication time is not known is not installed automatically either.
 */
export const MATURE_MS = 24 * HOUR_MS;
/**
 * A version younger than this is not offered yet: DSH may install from a mirror that does not have it
 * (seen on 2026-12-23: Tencent's settled 20 to 45 minutes after publication). One whose time is not known is offered.
 */
export const OFFER_AFTER_MS = HOUR_MS;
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
/** How many ended updates the record keeps: an answer that comes late is matched to one of them by its id. */
const HISTORY_KEPT = 20;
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
    && isDeclared(v.dsh?.bundle)
    && typeof v.engines?.dsh === 'string' && dsh !== undefined && satisfies(dsh, v.engines.dsh) === true;
  const found = versions.filter(ok).sort((a, b) => compare(b.version, a.version))[0];
  const publishedAt = found && doc.time?.[found.version];
  return found ? { version: found.version, ...(typeof publishedAt === 'string' ? { publishedAt } : {}) } : undefined;
}

/** A publication time as registries write it (ISO 8601 with a time and a zone) and a date that exists, as epoch ms; NaN for anything else. */
export const publishedTime = (text) => {
  const m = typeof text === 'string' && /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(text);
  if (!m) return NaN;
  const [year, month, day] = m.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // `Date.parse` turns 31 November into 1 December.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return NaN;
  return Date.parse(text);
};
/** How long ago an offer was published (below zero for a time ahead of this computer's clock), or NaN when that is not known. */
const ageOf = (latest, now) => now - publishedTime(latest?.publishedAt);
/** Old enough to install by itself; not when its age is unknown. */
const isMature = (latest, now) => ageOf(latest, now) >= MATURE_MS;
/** Too new to be offered. A time not known, or ahead of the clock, holds nothing back. */
const isTooNew = (latest, now) => ageOf(latest, now) >= 0 && ageOf(latest, now) < OFFER_AFTER_MS;

/** A bundle declaration: a non-empty plain object (`false`, `null`, a string, an array or `{}` declares nothing). */
const isDeclared = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;

/**
 * What the host's `updateBundle` answer left behind, by the stage it stopped at.
 * - `applied` / `overridden` / `restart`: installed.
 * - `kept`: refused or failed before anything changed; the running version is untouched.
 * - `stopped`: failed while removing the old version after it had been switched off; ModelGo may be off.
 * - `restored`: the new version failed and the old one was installed again and applied.
 * - `reinstalled`: the old one was installed again, but needs a restart or is overridden: not known to run.
 * - `broken`: the new version failed and putting the old one back failed too.
 * - `unknown`: anything the answer does not settle (a restore without a stated result included).
 */
export function outcomeOf(answer) {
  const result = answer?.result;
  const application = result?.application;
  if (application === 'applied') return 'applied';
  if (application === 'overridden') return 'overridden';
  if (application === 'restart-required') return 'restart';
  if (application !== 'failed' && application !== 'cancelled') return 'unknown';
  if (answer.restore !== undefined && answer.restore !== null) {
    const back = answer.restore?.application;
    if (back === 'applied') return 'restored';
    if (back === 'restart-required' || back === 'overridden') return 'reinstalled';
    return typeof back === 'string' ? 'broken' : 'unknown';
  }
  if (result.changed === false) return 'kept';
  if (answer.step === 'remove') return 'stopped';
  return 'unknown';
}

const decodeName = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
const isProfileName = (name) => typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name);

/**
 * The DSH profile this copy of the plugin runs in. DSH 0.2.2 and later name it in the User-Agent
 * (`dsh-profile/<name>`, percent-encoded by the launcher); DSH 0.2.1 does not, so it is read from
 * where the plugin is installed: `<DSH home>/profiles/<name>/node_modules/...`, the innermost such
 * part, and only when it sits right under this DSH home. A copy linked in from elsewhere names none.
 * @param options.userAgent - the host's User-Agent.
 * @param options.file - this module's real path on disk.
 * @param options.home - the DSH home (its real path); without it any `profiles/<name>` is accepted.
 * @returns the profile's name, decoded, or undefined.
 */
export function profileOf({ userAgent, file, home }) {
  const named = /(?:^|\s)dsh-profile\/(\S+)$/.exec(userAgent ?? '')?.[1];
  if (named !== undefined) return isProfileName(decodeName(named)) ? decodeName(named) : undefined;
  if (typeof file !== 'string') return undefined;
  const norm = file.replace(/\\/g, '/');
  const last = [...norm.matchAll(/\/profiles\/([^/]+)\/node_modules\//g)].at(-1);
  if (!last || !isProfileName(last[1])) return undefined;
  if (typeof home === 'string' && home) {
    const base = home.replace(/\\/g, '/').replace(/\/+$/, '');
    const before = norm.slice(0, last.index);
    const same = /^[a-z]:/i.test(base) ? before.toLowerCase() === base.toLowerCase() : before === base;
    if (!same) return undefined;
  }
  return last[1];
}

/**
 * The record's file key for a profile: its name when that is a plain file name, a hash otherwise.
 * An unknown profile gets `_unknown`, which no profile name maps to (names start with a letter or
 * digit, hashes are hex), so it never shares a record with a profile that is really called "default".
 */
export function profileKeyOf(name) {
  if (typeof name !== 'string' || !name) return '_unknown';
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) ? name : createHash('sha256').update(name).digest('hex').slice(0, 16);
}

/**
 * The command that installs a version into this profile from a new terminal, or undefined where that
 * cannot be told for sure: it names the profile only, so the DSH home must be the default one of the
 * account, and a registry address that carries a login or a query is never printed (nor silently left out).
 * @param options.inApp - the `dsh` inside the DSH Desktop app, where there is one.
 */
export function commandFor({ version, registry, profile, dshHome, userHome, platform, inApp }) {
  // Quoted for a POSIX shell.
  if (platform === 'win32' || typeof userHome !== 'string' || !userHome) return undefined;
  if (path.resolve(dshHome) !== path.join(userHome, '.dsh')) return undefined;
  if (typeof profile !== 'string' || !/^\w[\w.-]*$/.test(profile) || !valid(version)) return undefined;
  if (profile === 'desktop' && (platform !== 'darwin' || !inApp)) return undefined;
  if (registry !== undefined) {
    let url;
    try { url = new URL(registry); } catch { return undefined; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return undefined;
  }
  const quote = (word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
  return [
    profile === 'desktop' ? inApp : 'dsh', 'plugin', '--profile', profile, 'add', `${PACKAGE}@${version}`, '--save-exact',
    ...(registry !== undefined ? [`--registry=${registry}`] : []),
  ].map(quote).join(' ');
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

  /**
   * The host's answer to one update, beside the record: written by the copy the update stopped (which
   * may no longer write the record itself), read once by the copy that runs next.
   */
  receiptFile(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(id)) return undefined;
    return `${this.file.replace(/\.json$/, '')}.${id}.receipt.json`;
  }
  async writeReceipt(id, value) {
    const file = this.receiptFile(id);
    if (!file) throw new Error('bad update id');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(value)}\n`);
    await fs.rename(tmp, file);
  }
  async readReceipt(id) {
    const file = this.receiptFile(id);
    if (!file) return undefined;
    try {
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
    } catch { return undefined; }
  }
  async dropReceipt(id) {
    const file = this.receiptFile(id);
    if (file) await fs.rm(file, { force: true });
  }
}

/** Outcomes that installed the version for this run of DSH. */
const TOOK = new Set(['applied', 'overridden']);

const refuse = (code, message) => Object.assign(new Error(message), { code });

/** How long after its last failure a version is left alone by the automatic update. */
const retryAfter = (f) => RETRY_AFTER_MS * 2 ** Math.min(Math.max((f.count ?? 1) - 1, 0), MAX_DOUBLINGS);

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
 * @param host.startedAt - optional: when this DSH process started (epoch ms). An update handed over before that got no answer and never will.
 * @param host.open - optional: the `updateBundle` calls of this plugin that have not returned (a Map, id to version), shared by every copy this DSH process loads.
 * @param host.command(version, registry) - optional: the command line that installs a version into this profile, or undefined.
 * @param host.log(line) - a line for the host log.
 */
export class Updater {
  constructor(host) {
    this.host = host;
    this.state = {};
    this.disposed = false;
    /** The plugin's own calls DSH has not answered. While one is there nothing may begin, whatever the record says by then. */
    this.open = host.open ?? new Map();
    /** The update this copy began: shown as under way; one from an earlier copy only as awaiting its answer. */
    this.mine = undefined;
    this.ready = undefined;
    this.checking = undefined;
    /** The last look this copy made: `{ ok }`. Only a look that worked lets an update be handed over. */
    this.lastLook = undefined;
    /** Set when automatic updates cannot run safely here (see `schedule`); the hint and the button stay. */
    this.autoBroken = undefined;
    /** Answers read into the record; their files go once the record is on disk. */
    this.readReceipts = [];
  }

  now() { return this.host.now?.() ?? Date.now(); }

  /** What the host offers: `host` (list and update), `list` (list only), `registry` (neither), or `none`. */
  mode() {
    const manager = this.host.manager();
    if (typeof manager?.listVersions === 'function') return typeof manager.updateBundle === 'function' ? 'host' : 'list';
    return typeof this.host.registry === 'function' ? 'registry' : 'none';
  }

  /** Where the hint comes from only (DSH 0.2.1), whether this copy is from npm: the hint fits that alone. */
  fromNpm() { return this.host.npm?.() === true; }

  /** What a record's offer is about: an answer from another DSH version, kind of host or install source is not reused. */
  context() {
    const mode = this.mode();
    return { dsh: this.host.dsh?.() ?? null, mode, ...(mode === 'registry' ? { npm: this.fromNpm() } : {}) };
  }

  /** @returns whether the record reached the disk; an instance that was stopped writes nothing. */
  async save() {
    if (this.disposed) return false;
    // Only those the state being written already includes.
    const read = this.readReceipts.splice(0);
    try {
      await this.host.store.write(this.state);
      for (const id of read) await this.host.store.dropReceipt?.(id)?.catch?.(() => {});
      return true;
    } catch (error) {
      this.readReceipts.unshift(...read);
      this.host.log?.(`update record not saved: ${error?.message ?? error}`);
      return false;
    }
  }

  /**
   * Read the record and settle what the previous copy left. An update it began (`pending`) is not
   * judged from the version number while this DSH still runs: the host's answer, left beside the
   * record (see `update`) or sent by the page (`finish`), says how it went (the table above).
   */
  start() {
    return (this.ready ??= (async () => {
      const s = await this.host.store.read();
      const { installed } = this.host;
      const now = this.now();
      s.failed = failuresOf(s.failed);
      s.history = Array.isArray(s.history) ? s.history.filter((h) => h && typeof h === 'object') : [];
      // 0.10.1 moved an update of an earlier copy here.
      if (s.handed?.to) s.pending ??= s.handed;
      delete s.handed;
      // Read into the record already, but DSH ended before the file was removed.
      this.readReceipts.push(...s.history.filter((h) => h.id && !h.inferred).map((h) => h.id));
      this.state = s;
      await this.settle({ expire: false });
      if (s.restart) {
        // Installed for the next start, and this is it.
        if (installed === s.restart.version) {
          this.recordDone(s, { from: s.seen, to: installed, auto: s.restart.auto === true }, now);
          delete s.restart;
        } else if (!gt(s.restart.version, installed)) delete s.restart;
      }
      if (!s.pending && s.done?.to !== installed && typeof s.seen === 'string' && valid(s.seen) && valid(installed) && gt(installed, s.seen)) {
        // Updated another way: the Plugins page, `dsh plugin`, a reinstall.
        this.recordDone(s, { from: s.seen, to: installed, auto: false }, now);
      }
      const context = this.context();
      // An answer about another running version, DSH version, kind of host or install source is not reused.
      if (s.context?.dsh !== context.dsh || s.context?.mode !== context.mode || s.context?.npm !== context.npm || s.seen !== installed) {
        delete s.latest;
        delete s.nextCheckAt;
        delete s.checkError;
        s.context = context;
      }
      s.seen = installed;
      if (s.latest && !(valid(s.latest.version) && gt(s.latest.version, installed))) s.latest = null;
      await this.save();
    })());
  }

  /** The host's answer to update `id`, left beside the record by a copy that was stopped. */
  async receipt(id) {
    const { store } = this.host;
    const said = id && typeof store.readReceipt === 'function' ? await store.readReceipt(id) : undefined;
    return said && said.id === id && typeof said.outcome === 'string' ? said : undefined;
  }

  /**
   * End the update under way once there is something to end it with: the host's answer, a DSH started
   * since, or {@link PENDING_STALE_MS} without either (`expire`). With none under way, an answer that
   * came after all takes the place of a guess. True when it changed the record.
   */
  async settle({ expire = true } = {}) {
    const s = this.state;
    const { installed, startedAt } = this.host;
    if (this.disposed) return false;
    const op = s.pending;
    if (!op) {
      let changed = false;
      for (const entry of s.history.filter((h) => h.inferred)) {
        const said = await this.receipt(entry.id);
        if (!said || !entry.inferred) continue;
        this.correct(s, entry, said);
        this.readReceipts.push(entry.id);
        changed = true;
      }
      return changed;
    }
    // This copy's own answer is not read from a file.
    const said = op.id === this.mine ? undefined : await this.receipt(op.id);
    if (s.pending !== op) return false;
    const now = this.now();
    if (said) {
      this.conclude(s, op, said);
      this.readReceipts.push(op.id);
    } else if (typeof startedAt === 'number' && op.at < startedAt) {
      // Whoever waited for the answer ended with the old process: the version on disk says whether it took.
      if (valid(installed) && valid(op.to) && !gt(op.to, installed)) {
        this.conclude(s, op, { outcome: 'applied' }, { inferred: true });
        // "Automatic" only for the very version it was to install; a newer one came from elsewhere.
        this.recordDone(s, { from: op.from, to: installed, auto: op.auto === true && installed === op.to }, now);
      } else this.conclude(s, op, { outcome: 'interrupted', reason: 'dsh-closed' }, { inferred: true });
    } else if (now < op.at) {
      // The clock was set back: count the half hour from here.
      op.at = now;
    } else if (expire && now - op.at > PENDING_STALE_MS) {
      this.conclude(s, op, { outcome: 'unknown', reason: 'unreported' }, { inferred: true });
    } else return false;
    return true;
  }

  /** The update under way ended: into the history, and what the page says of it. */
  conclude(s, op, said, { inferred = false } = {}) {
    delete s.pending;
    const before = failuresOf(s.failed)[op.to];
    const { outcome, reason, kind } = said;
    s.history = [{
      ...op, outcome, ...(reason ? { reason } : {}), ...(kind ? { kind } : {}),
      // What a correction puts back, so that one update is not counted as two failures.
      ...(inferred ? { inferred: true, ...(before ? { before } : {}) } : {}),
    }, ...s.history].slice(0, HISTORY_KEPT);
    this.apply(s, op, said);
    // Installed: nothing to offer until the next look.
    if ((TOOK.has(outcome) || outcome === 'restart') && s.latest && !gt(s.latest.version, op.to)) s.latest = null;
  }

  /** The host's own answer to an update whose end was only a guess. The history takes it; the page only where it fits what runs now. */
  correct(s, entry, said) {
    if (said.outcome === 'unknown') return;
    const { before } = entry;
    delete entry.inferred;
    delete entry.before;
    const guess = entry.outcome;
    entry.outcome = said.outcome;
    for (const key of ['reason', 'kind']) if (said[key]) entry[key] = said[key]; else delete entry[key];
    // Another update began since: what the page says is about that one.
    if (s.pending || s.history.find((h) => h.outcome !== 'cancelled') !== entry) return;
    const { installed, startedAt } = this.host;
    const took = TOOK.has(said.outcome) || said.outcome === 'restart';
    if (took && TOOK.has(guess)) return;
    // The version running now is a fact: neither a failure of it nor the success of an older one is news.
    if (valid(installed) && !gt(entry.to, installed) && !(took && installed === entry.to)) return;
    // Installed for the next start, and DSH has started since without it.
    const restarted = said.outcome === 'restart' && typeof startedAt === 'number' && entry.at < startedAt;
    if (restarted && installed !== entry.to) return;
    s.failed = failuresOf(s.failed);
    if (!TOOK.has(guess)) {
      if (before) s.failed[entry.to] = before; else delete s.failed[entry.to];
      delete s.lastFailure;
    }
    this.apply(s, entry, said.outcome === 'restart' && installed === entry.to ? { ...said, outcome: 'applied' } : said);
  }

  /** The version `to` runs: said once, and failures of it and of older ones no longer stand. */
  recordDone(s, { from, to, auto }, now = this.now()) {
    s.done = { from, to, at: now, auto: auto === true };
    delete s.lastFailure;
    this.forgetFailures(s, to);
  }

  /** `version` was installed: failures of it and of older ones are over. */
  forgetFailures(s, version) {
    s.failed = Object.fromEntries(Object.entries(failuresOf(s.failed)).filter(([v]) => valid(v) && valid(version) && gt(v, version)));
  }

  recordFailure(s, version, { outcome, auto, reason, detail, kind, now = this.now() }) {
    const before = failuresOf(s.failed);
    const { installed } = this.host;
    // Counted until a version that new runs, however long the pauses; no more than a few versions.
    const kept = Object.entries(before).filter(([v]) => !valid(installed) || !valid(v) || gt(v, installed)).sort(([, a], [, b]) => b.at - a.at).slice(0, 20);
    const count = before[version] ? (before[version].count ?? 1) + 1 : 1;
    s.failed = { ...Object.fromEntries(kept), [version]: { at: now, reason, ...(count > 1 ? { count } : {}), ...(detail ? { detail } : {}) } };
    s.lastFailure = { version, outcome, auto: auto === true, at: now, ...(kind ? { kind } : {}) };
    // The earlier success is no longer how the last update went.
    delete s.done;
    this.host.log?.(`update to ${version} failed (${outcome}): ${reason}${detail ? ` (${detail})` : ''}`);
  }

  /** What one answer from the host amounts to, short enough to keep. */
  summarize(answer) {
    const outcome = outcomeOf(answer);
    const error = answer?.result?.error;
    // The host's own words, kept short, for the self-check and the log; never shown as an error dialog.
    const detail = typeof error?.diagnostic === 'string' && error.diagnostic ? error.diagnostic.slice(0, 300) : undefined;
    // Why pnpm failed, in DSH's words (`network`, `timeout`, `no-matching-version`, …).
    const kind = answer?.result?.packageResult?.kind;
    return {
      outcome, reason: String(error?.code || answer?.result?.application || 'failed'),
      ...(detail ? { detail } : {}), ...(typeof kind === 'string' ? { kind } : {}),
    };
  }

  /** What the page says of one update (`op`, as begun), and how long the automatic update leaves the version alone. */
  apply(s, op, { outcome, reason, detail, kind }, now = this.now()) {
    const auto = op.auto === true;
    if (outcome === 'restart') {
      s.restart = { version: op.to, at: now, auto };
      delete s.lastFailure;
    } else if (TOOK.has(outcome)) {
      // "Updated to X" is for the X that runs; otherwise the history alone keeps it.
      if (this.host.installed === op.to) this.recordDone(s, { from: op.from, to: op.to, auto }, now);
      else { delete s.lastFailure; this.forgetFailures(s, op.to); }
    } else {
      this.recordFailure(s, op.to, { outcome, auto, reason: reason ?? outcome, detail, kind, now });
    }
  }

  failedRecently(version) {
    const f = this.state.failed?.[version];
    return Boolean(f && this.now() - f.at < retryAfter(f));
  }

  /**
   * Look for a newer version, at most once in {@link CHECK_EVERY_MS} unless `force`; two looks at once ask once.
   * @returns `{ ok, latest, fresh }`: whether the look worked (for a day's answer read from the record:
   *   whether that look worked), the offer (null for none; after a failed look, the one from before, as a hint only),
   *   and whether this is a new look.
   */
  async check({ force = false, signal } = {}) {
    await this.start();
    if (this.disposed) return { ok: false, latest: null, fresh: false };
    if (this.checking) return this.checking;
    const s = this.state;
    // DSH 0.2.1: the hint fits a copy from npm only; a copy that is no longer one loses it before the cache is read.
    if (s.latest?.via === 'registry' && !this.fromNpm()) {
      s.latest = null;
      await this.save();
    }
    // A clock set back would keep an old answer for longer than a day.
    const now = this.now();
    const back = now < (s.checkedAt ?? 0) || s.nextCheckAt - now > CHECK_EVERY_MS;
    if (!force && !back && typeof s.nextCheckAt === 'number' && now < s.nextCheckAt) {
      return { ok: s.checkError === undefined, latest: s.latest ?? null, fresh: false };
    }
    this.checking = this.look(signal).finally(() => { this.checking = undefined; });
    return this.checking;
  }

  async look(signal) {
    const gone = { ok: false, latest: null, fresh: false };
    const mode = this.mode();
    if (mode === 'none') return gone;
    const now = this.now();
    const { installed } = this.host;
    let ok = false;
    let next = CHECK_EVERY_MS;
    try {
      let latest = null;
      if (mode === 'registry') {
        // The hint says "uninstall and install again", which fits a copy from npm only.
        if (this.fromNpm()) {
          const found = pickRegistryUpdate(await this.host.registry(signal), installed, this.host.dsh());
          latest = found ? { ...found, via: 'registry' } : null;
        }
      } else {
        const list = await this.host.manager().listVersions(PACKAGE, {});
        if (this.disposed) return gone;
        if (list?.status === 'refused' && list.problem !== 'not-updatable') throw Object.assign(new Error(list.reason ?? list.problem), { code: list.problem });
        // "Takes effect at restart" stands only while the host still has that version on disk.
        if (this.state.restart && valid(list?.installed) && list.installed !== this.state.restart.version) delete this.state.restart;
        // Installed from a folder, a tarball or Git: the host offers no update for it, and neither does the page.
        const found = list?.status === 'listed' ? pickHostUpdate(list, installed) : undefined;
        const publishedAt = found && list.versions.find((v) => v.version === found.version)?.publishedAt;
        latest = found ? { ...found, via: 'host', ...(typeof publishedAt === 'string' ? { publishedAt } : {}) } : null;
      }
      if (this.disposed) return gone;
      // Not offered yet (or, by a clock that is behind, not published yet): look again when it may be.
      if (ageOf(latest, now) < OFFER_AFTER_MS) next = Math.min(next, OFFER_AFTER_MS - ageOf(latest, now));
      // The version seen before is gone, with or without an older one in its place: maybe a mirror's older copy.
      const before = this.state.latest;
      if (before && (!latest || gt(before.version, latest.version))) next = Math.min(next, CHECK_RETRY_MS);
      Object.assign(this.state, { latest, checkedAt: now, nextCheckAt: now + next, context: this.context() });
      delete this.state.checkError;
      ok = true;
    } catch (error) {
      if (this.disposed) return gone;
      // The offer found before stays as a hint; nothing is handed over until a look works again.
      const said = String(error?.code || error?.message || '');
      Object.assign(this.state, { checkError: said || 'failed', nextCheckAt: now + CHECK_RETRY_MS });
    }
    this.lastLook = { ok };
    await this.save();
    return { ok, latest: this.state.latest ?? null, fresh: true };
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
    if (this.open.size || s.pending) return 'running';
    if (this.failedRecently(s.latest.version)) return 'failed';
    if (s.checkError !== undefined) return 'check-failed';
    // Does not hold back the page's own "Update": there a person decides.
    if (!isMature(s.latest, this.now())) return 'fresh';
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
    if (await this.settle()) await this.save();
    let why = this.blocked();
    if (why) return why;
    // The day's answer may be stale (withdrawn, no longer compatible): ask again, and judge idle after this answer.
    const look = await this.check({ force: true });
    if (this.disposed) return 'disposed';
    if (!look.ok) return 'check-failed';
    why = this.blocked();
    if (why) return why;
    return (await this.update(look.latest, { auto: true, look })) ?? 'started';
  }

  /**
   * Release an update: from here on it is under way, for this copy and the next one. Only after a look
   * that just worked (`look`, from `check({ force: true })`; `UNCHECKED` otherwise), only the version
   * that look offered (`STALE`), never beside another one (`BUSY`) or before a restart (`RESTART`), and
   * only with the record on disk (`UNSAVED`). A refusal leaves nothing under way.
   * @param options.id - the page's own id for it, so that it can take it back (`cancel`) even when this
   *   answer never reaches it. An id is good for one update.
   * @param options.signal - the page's request; once cancelled nothing is under way.
   * @returns the update's id, the version and the registry to hand to the host.
   */
  async begin(to, { id = randomBytes(8).toString('hex'), auto, look, signal } = {}) {
    await this.start();
    if (await this.settle()) await this.save();
    const s = this.state;
    if (this.disposed) throw refuse('DISPOSED', 'this copy of the plugin was stopped');
    if (signal?.aborted) throw refuse('CANCELLED', 'the page is gone');
    if (this.open.size || s.pending) throw refuse('BUSY', 'the last update has not been answered');
    if (s.restart) throw refuse('RESTART', `${s.restart.version} waits for a DSH restart`);
    if (look?.ok !== true || look.fresh !== true || this.lastLook?.ok !== true || s.checkError !== undefined) {
      throw refuse('UNCHECKED', 'the versions could not be looked up just now');
    }
    const offered = () => {
      const { latest } = s;
      return latest?.via === 'host' && compare(latest.version, to) === 0 && ['version', 'registry', 'publishedAt'].every((key) => latest[key] === look.latest?.[key])
        && (auto || !isTooNew(latest, this.now()));
    };
    if (!offered() || s.history.some((h) => h.id === id)) throw refuse('STALE', `${to} is not offered now`);
    const { version, registry } = s.latest;
    s.pending = { id, from: this.host.installed, to: version, at: this.now(), auto: auto === true };
    this.mine = id;
    const saved = await this.save();
    // Judged again after the write; an automatic update has its own last look (`recheck`).
    const why = this.disposed ? ['DISPOSED', 'this copy of the plugin was stopped']
      : !saved ? ['UNSAVED', 'the update record could not be written']
      : signal?.aborted || s.pending?.id !== id ? ['CANCELLED', 'the page is gone']
      : !auto && !offered() ? ['STALE', `${to} is not offered now`] : undefined;
    if (why) {
      if (s.pending?.id === id) delete s.pending;
      await this.save();
      throw refuse(...why);
    }
    // What a person can run instead, should this fail.
    const command = this.host.command?.(version, registry);
    return { id, to: version, ...(registry ? { registry } : {}), ...(command ? { command } : {}) };
  }

  /**
   * The page gave update `id` up before it called the host: nothing was installed, so nothing is under
   * way and nothing failed. Also for an update still about to begin here: its id is used up.
   * @returns whether that is on disk.
   */
  async cancel(id) {
    await this.start();
    const s = this.state;
    if (s.pending?.id === id || !s.history.some((h) => h.id === id)) {
      const op = s.pending?.id === id ? s.pending : { id, at: this.now() };
      if (s.pending === op) delete s.pending;
      s.history = [{ ...op, outcome: 'cancelled' }, ...s.history].slice(0, HISTORY_KEPT);
    }
    return this.save();
  }

  /** Right before the hand-over: still running, still on, the last look worked, still this version and old enough, still an update call, still idle. */
  recheck(target) {
    if (this.disposed) return 'disposed';
    if (!this.host.auto()) return 'off';
    if (this.lastLook?.ok !== true || this.state.checkError !== undefined) return 'check-failed';
    const latest = this.state.latest;
    if (!latest || latest.version !== target.version || latest.registry !== target.registry) return 'stale';
    if (!isMature(latest, this.now())) return 'fresh';
    if (this.mode() !== 'host' || this.autoBroken) return 'unsupported';
    return this.busy();
  }

  /**
   * The host's answer to one update, by the update's id: from this copy's own update, or from the page,
   * which may send it to the copy DSH loaded meanwhile. It replaces a guess; an answer for an update
   * the record does not know is dropped.
   * @returns false when the answer is not on disk: whoever sent it keeps it and sends it again.
   */
  async finish(to, answer, { id } = {}) {
    await this.start();
    if (this.disposed) return false;
    const s = this.state;
    const op = id && s.pending?.id === id ? s.pending : id ? s.history.find((h) => h.id === id) : undefined;
    if (!op || op.to !== to) {
      this.host.log?.(`an update answer for ${to} matched no update under way; ignored`);
      return true;
    }
    if (op === s.pending) this.conclude(s, op, this.summarize(answer));
    else if (op.inferred) this.correct(s, op, this.summarize(answer));
    // Sent again: taken before, but perhaps not written then.
    return this.save();
  }

  /** Hand one version to the host's update. */
  async update(target, { auto, look }) {
    let begun;
    try {
      begun = await this.begin(target.version, { auto, look });
    } catch (error) {
      if (!auto) throw error;
      return { BUSY: 'running', STALE: 'stale', UNSAVED: 'unsaved', DISPOSED: 'disposed', UNCHECKED: 'check-failed', RESTART: 'restart' }[error.code] ?? 'failed';
    }
    if (auto) {
      const why = this.recheck(target);
      if (why) {
        delete this.state.pending;
        await this.save();
        return why;
      }
    }
    this.open.set(begun.id, begun.to);
    this.onHandOver?.();
    let result;
    try {
      this.host.log?.(`${auto ? 'updating automatically' : 'updating'} from ${this.host.installed} to ${begun.to}`);
      result = await this.host.manager().updateBundle(PACKAGE, begun.to, begun.registry ? { registry: begun.registry } : {});
    } catch (error) {
      result = { result: { application: 'failed', error: { code: String(error?.code ?? 'FAILED') } } };
    } finally {
      this.open.delete(begun.id);
    }
    if (this.disposed) {
      // The host stopped this copy during the update: leave its answer beside the record for the next one.
      try {
        await this.host.store.writeReceipt?.(begun.id, { id: begun.id, to: begun.to, ...this.summarize(result), at: this.now() });
      } catch (error) {
        this.host.log?.(`update answer not saved: ${error?.message ?? error}`);
      }
      return undefined;
    }
    await this.finish(begun.to, result, { id: begun.id });
    return undefined;
  }

  /** The record as the plugin page reads it. */
  async view() {
    await this.start();
    if (await this.settle()) await this.save();
    const s = this.state;
    const now = this.now();
    const held = isTooNew(s.latest, now);
    const last = s.pending ? undefined : s.history.find((h) => h.id && h.outcome !== 'cancelled');
    const failure = s.lastFailure && now - s.lastFailure.at < RETRY_AFTER_MS ? s.lastFailure : undefined;
    return {
      installed: this.host.installed,
      mode: this.mode(),
      auto: this.host.auto(),
      hmr: this.host.hmr(),
      ...(held ? { soon: s.latest.version } : s.latest ? { latest: s.latest.version, via: s.latest.via, ...(s.latest.registry ? { registry: s.latest.registry } : {}) } : {}),
      // Why an automatic update has not run yet (`blocked`), for the diagnostics and the log.
      ...(s.latest ? { waiting: this.blocked() ?? 'ready' } : {}),
      ...(s.checkedAt ? { checkedAt: s.checkedAt } : {}),
      ...(s.checkError !== undefined ? { checkError: s.checkError } : {}),
      ...(s.restart ? { restart: s.restart.version } : {}),
      ...(s.latest && !held && this.failedRecently(s.latest.version) ? { failed: s.latest.version } : {}),
      ...(failure ? { lastFailure: { version: failure.version, outcome: failure.outcome, auto: failure.auto === true, ...(failure.kind ? { kind: failure.kind } : {}) } } : {}),
      // From an earlier copy: whether it is still under way is not known here, only that no answer came.
      ...(s.pending ? { [s.pending.id === this.mine ? 'pending' : 'awaiting']: { to: s.pending.to, auto: s.pending.auto === true } } : {}),
      // Given up on by the record, but DSH has not answered: no other update may begin beside it.
      ...(!s.pending && this.open.size ? { unanswered: { to: [...this.open.values()][0] } } : {}),
      // How the last update ended, by its id: the page that began it drops its own "not known yet" for this.
      ...(last ? { last: { id: last.id, outcome: last.outcome } } : {}),
      ...(s.done && s.done.to === this.host.installed && now - s.done.at < DONE_SHOWN_MS ? { done: { from: s.done.from, to: s.done.to, auto: s.done.auto === true } } : {}),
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
        let armed = false;
        const again = () => { if (!armed) { armed = true; next(TICK_MS); } };
        // From the hand-over on, not from the host's answer: it may never come, and the record still has to be settled.
        this.onHandOver = again;
        this.tick().catch((error) => this.host.log?.(`update check failed: ${error?.message ?? error}`)).finally(again);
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
