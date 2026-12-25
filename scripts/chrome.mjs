/**
 * The one place in this repo that starts Chrome (test/chrome-launch.test.js
 * holds every other file to that). Each Chrome is headless, on a home and a
 * profile of its own in a temporary folder, and never asks the system keychain
 * for anything: on macOS a Chrome on a home without a keychain otherwise puts a
 * dialog on the screen of whoever sits there.
 *
 * It is gone, helper processes and folder included, once `close()` or
 * `runChrome()` is done, and also when this process exits, throws, or gets
 * SIGINT, SIGTERM, SIGHUP or SIGQUIT before that. Any other end leaves it
 * running: SIGKILL, SIGABRT (node out of memory too), SIGUSR2, a crash of node.
 * On Windows only Chrome's main process is ended.
 *
 * All of that takes a few milliseconds, and never more than about 3 seconds: a
 * Chrome that is still there by then is reported (`close()` and `runChrome()`
 * throw, an ending process writes a line to stderr), not waited for.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What every Chrome started here gets, besides its own `--user-data-dir`. Not exported: flags alone do not end a Chrome. */
const CHROME_FLAGS = Object.freeze([
  '--headless=new', '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--disable-component-update',
  // On macOS a Chrome that is killed otherwise leaves a copy of its code signature's files in the system's temporary area.
  '--disable-features=MacAppCodeSignClone',
]);

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
/** How long ending one or several Chromes and removing their folders may take, in ms. */
const LIMIT = 3000;
/** Every Chrome not closed yet: `{ kill, remove, reported }`. */
const open = new Set();
const stopAll = () => {
  const until = performance.now() + LIMIT; // one for all of them
  for (const { kill } of open) kill();
  for (const entry of open) {
    if (entry.reported) continue; // a signal, then the exit it led to
    try { entry.remove(until); } catch (error) {
      entry.reported = true;
      // At once: an exiting process writes nothing later.
      try { fs.writeSync(2, `${error.message}\n`); } catch { /* nobody to tell */ }
    }
  }
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Whether a process of this group may still do anything. One that ended, but that its parent has not asked about yet, may not. */
const groupRuns = (group) => {
  // Everywhere but on Linux a group of ended processes only cannot be signalled.
  try { process.kill(-group, 0); } catch { return false; }
  if (process.platform !== 'linux') return true;
  let pids;
  try { pids = fs.readdirSync('/proc'); } catch { return true; } // cannot tell
  return pids.some((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    let stat;
    try { stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { return false; } // gone meanwhile
    // After the name, in brackets: state, parent, group, ... and as the 18th the number of threads. The first thread may end (Z) before the others.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return Number(fields[2]) === group && (!/[ZX]/.test(fields[0]) || Number(fields[17]) > 1);
  });
};
/**
 * Wait until a killed group has really ended: a kill returns before that, and on a busy machine long before.
 * Without the event loop, which an exiting process no longer has.
 */
const groupEnded = (group, until) => {
  for (; groupRuns(group); pause(5)) if (performance.now() > until) return false;
  return true;
};
/**
 * Remove a folder, again as long as that fails (whatever the error: on Windows a file still in use has several) or the
 * folder is back a moment later. At least one try, also past the time. Not left to `maxRetries` of `rmSync`: it knows a few errors
 * only, and from Node 24 on it hardly waits.
 */
const removeFolder = (dir, until) => {
  for (; ;) {
    let failed;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (error) { failed = error; }
    pause(50);
    if (!failed && !fs.existsSync(dir)) return;
    if (performance.now() > until) throw new Error(`Chrome's folder ${dir} is still there: ${failed?.message ?? 'something keeps writing to it'}`, { cause: failed });
  }
};
const onSignal = (signal) => {
  stopAll();
  // Someone else listening (the test runner, a script's own clean-up) decides how this process ends; alone, it ends as it would have.
  // A listener added with `once` is already off the list here, so its asynchronous work would be cut short: use `on`.
  if (process.listenerCount(signal) > 1) return;
  process.off(signal, onSignal);
  process.kill(process.pid, signal);
};
const watch = (on) => {
  process[on ? 'on' : 'off']('exit', stopAll);
  for (const signal of SIGNALS) process[on ? 'on' : 'off'](signal, onSignal);
};

/**
 * Start a Chrome with these arguments besides {@link CHROME_FLAGS}: `{ child, profile, close }`.
 * Always `await close()` in a `finally`; it may be called twice.
 */
export function startChrome(chrome, args, { stdio = 'ignore' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-chrome-'));
  const profile = path.join(dir, 'profile');
  // A process group of its own (not on Windows), so that its helper processes can be ended with it.
  const grouped = process.platform !== 'win32';
  let child;
  /**
   * Once Chrome's group has ended, as anything in it may write the folder back. What Chrome starts outside its group cannot be
   * waited for (on Linux its crash reporter, which keeps its reports in this home and ends by itself after Chrome): hence the second look in removeFolder.
   */
  const remove = (until, mainEnded = true) => {
    const ended = !child?.pid || (grouped ? groupEnded(child.pid, until) : mainEnded);
    let failed;
    try { removeFolder(dir, until); } catch (error) { failed = error; }
    if (!ended) throw new Error(`Chrome (process ${grouped ? 'group ' : ''}${child.pid}) is still running after it was killed; its folder ${dir} may stay or come back`, { cause: failed });
    if (failed) throw failed;
  };
  try {
    child = spawn(chrome, [...CHROME_FLAGS, `--user-data-dir=${profile}`, ...args], { env: { ...process.env, HOME: dir }, stdio, detached: grouped });
  } catch (error) { remove(performance.now() + LIMIT); throw error; }
  const gone = new Promise((done) => { child.once('exit', done); child.once('error', done); });
  const kill = () => {
    if (!child.pid) return; // it never started
    try { if (grouped) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already gone */ }
  };
  const entry = { kill, remove };
  if (!open.size) watch(true);
  open.add(entry);
  let closing;
  const close = () => (closing ??= (async () => {
    const until = performance.now() + LIMIT;
    kill();
    let timer;
    const mainEnded = await Promise.race([gone.then(() => true), new Promise((done) => { timer = setTimeout(done, LIMIT, false); })]);
    clearTimeout(timer);
    // One that will not end must not keep this process from ending either.
    if (!mainEnded) { child.unref(); for (const stream of child.stdio) stream?.destroy(); }
    try { remove(until, mainEnded); } finally { open.delete(entry); if (!open.size) watch(false); }
  })());
  return { child, profile, close };
}

/** Run a Chrome that ends by itself (`--dump-dom`, `--screenshot`), or is ended after `timeout` ms: `{ code, stdout, stderr, error }`. */
export async function runChrome(chrome, args, { timeout = 60_000 } = {}) {
  const { child, close } = startChrome(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let timer;
  try {
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (text) => { out[name] += text; });
    const end = await new Promise((done) => {
      child.once('error', (error) => done({ code: null, error }));
      child.once('close', (code, signal) => done({ code, error: code === 0 ? undefined : new Error(`Chrome ended with ${signal ?? code}`) }));
      timer = setTimeout(() => done({ code: null, error: new Error(`Chrome did not finish in ${timeout} ms`) }), timeout);
    });
    return { ...end, ...out };
  } finally {
    clearTimeout(timer);
    await close();
  }
}
