/**
 * Chrome is started in one place, scripts/chrome.mjs, which keeps it away from
 * the system keychain and ends it however the caller ends. A stand-in for
 * Chrome is enough here: it notes how it was started, starts a helper process
 * as Chrome does, and stays.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChrome, startChrome } from '../scripts/chrome.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const KEYCHAIN_OFF = ['--use-mock-keychain', '--password-store=basic'];

const SCRIPT = /\.[cm]?[jt]sx?$/;
const SHELL = /\.(?:sh|ya?ml)$|(?:^|\/)package\.json$/;

/** What in this file starts a Chrome without scripts/chrome.mjs. */
const bypasses = (text, name = 'some.mjs') => [
  // Every use of a headless Chrome needs one of these two; startChrome gives both.
  /--headless\b(?!-)/, /--user-data-dir\b/,
  // A regular expression's `.exec(` is not a command.
  /(?:\b(?:spawn(?:Sync)?|execSync|execFile(?:Sync)?)|(?<!\.)\bexec|\b(?:cp|child_?process)\.exec)\(\s*[^,)]*chrom(?:e|ium)/i,
  /\b(?:puppeteer|playwright|chrome-launcher)\b/i,
  // Whatever the variables are called: a file that knows where Chrome is and can start programs.
  /child_process[^]*\b(?:chromePath|CHROME_FLAGS)\b|\b(?:chromePath|CHROME_FLAGS)\b[^]*child_process/,
  ...(SHELL.test(name) ? [/\bgoogle[- ]chrome\b|\bchromium\b/i] : []),
].flatMap((pattern) => text.match(pattern)?.[0].slice(0, 80) ?? []);

/** The files in the folder, for a copy of the repo without git; other checkouts inside it are not ours. */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  if (entry.isDirectory()) return ['node_modules', '.git'].includes(entry.name) || fs.existsSync(path.join(file, '.git')) ? [] : walk(file);
  return entry.isFile() ? [path.relative(ROOT, file).split(path.sep).join('/')] : [];
});
/** The repo's scripts, also those not added yet. */
const files = () => {
  const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  const listed = git.status === 0 ? git.stdout.split('\0').filter((file) => file && fs.statSync(path.join(ROOT, file), { throwIfNoEntry: false })?.isFile()) : [];
  return (listed.length ? listed : walk(ROOT)).filter((file) => SCRIPT.test(file) || SHELL.test(file));
};

test('Chrome is started by scripts/chrome.mjs only', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const others = files().filter((file) => !['scripts/chrome.mjs', 'test/chrome-launch.test.js'].includes(file));
  const found = others.flatMap((file) => bypasses(read(file), file).map((what) => `${file}: ${what}`));
  assert.deepEqual(found, [], 'start Chrome with startChrome or runChrome of scripts/chrome.mjs instead');
  // The scan does read the files that draw with Chrome.
  const users = others.filter((file) => /\b(?:startChrome|runChrome)\(/.test(read(file)));
  for (const file of ['scripts/render-banner.mjs', 'scripts/render-promo.mjs', 'test/support/render.js']) assert.ok(users.includes(file), file);
});

test('the scan notices the ways around scripts/chrome.mjs, and nothing else', () => {
  for (const text of [
    "spawn(chrome, ['about:blank'])", "spawnSync(\n  chromePath(), args)", "execFile('/usr/bin/chromium', args)", 'execSync(`"${CHROME}" --version`)', "exec('google-chrome x')", "cp.exec('google-chrome x')",
    "const args = ['--headless=new'];", "'--headless'", '`--user-data-dir=${dir}`', "import puppeteer from 'puppeteer-core';",
    "import { spawn } from 'node:child_process';\nconst bin = chromePath();\nspawn(bin, ['--dump-dom', url]);",
    "import { CHROME_FLAGS } from './chrome.mjs';\nimport { spawn } from 'node:child_process';\nspawn(browser, [...CHROME_FLAGS, url]);",
  ]) assert.notDeepEqual(bypasses(text), [], text);
  for (const [name, text] of [['draw.sh', 'google-chrome --screenshot=a.png x'], ['.github/workflows/ci.yml', '- run: chromium --dump-dom x'], ['package.json', '"draw": "google-chrome-stable x"'], ['draw.sh', "open -na 'Google Chrome'"]]) assert.notDeepEqual(bypasses(text, name), [], text);
  for (const text of [
    "dsh(['--profile', 'headless', 'hi'])", "startChrome(chrome, ['about:blank'])", 'await runChrome(chrome, [])', "spawn('cwebp', args)", '// real Chrome', "'/usr/bin/chromium'",
    '/Chrome\\/(\\d+)/.exec(navigator.chrome)', "import { spawn } from 'node:child_process';", 'measureRows(chromePath(), {})',
  ]) assert.deepEqual(bypasses(text), [], text);
});

const posix = { skip: process.platform === 'win32' ? 'the stand-in is a script with a #! line' : false };
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-launch-'));
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const fake = path.join(scratch, 'chrome');
// SIGTERM is ignored, as by a Chrome that hangs. `--fake-end` ends it by itself.
// `--fake-busy` adds a helper that writes to the profile every 0.1 seconds until it is killed, making the folder again if need be.
// `--fake-outside` adds one outside Chrome's process group, as its crash reporter on Linux: the kill does not reach it, and it
// makes the folder again each time it is gone, twice, before it ends by itself.
fs.writeFileSync(fake, `#!${process.execPath}
const args = process.argv.slice(2);
process.on('SIGTERM', () => {});
const helper = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const profile = args.find((arg) => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
const fs = require('node:fs');
fs.mkdirSync(profile, { recursive: true });
const pids = [process.pid, helper.pid];
if (args.includes('--fake-busy')) pids.push(require('node:child_process').spawn(process.execPath, ['-e', \`
  const fs = require('node:fs');
  let i = 0;
  const write = () => { fs.mkdirSync(process.argv[1], { recursive: true }); fs.writeFileSync(process.argv[1] + '/' + i++, 'x'); };
  write();
  setInterval(write, 100);\`, profile], { stdio: 'ignore' }).pid);
if (args.includes('--fake-outside')) pids.push(require('node:child_process').spawn(process.execPath, ['-e', \`
  const fs = require('node:fs');
  const [home, profile] = process.argv.slice(1);
  fs.writeFileSync(profile + '/0', 'x');
  for (let back = 0; back < 2 && performance.now() < 20_000;) if (!fs.existsSync(home)) { fs.mkdirSync(profile, { recursive: true }); back += 1; }\`, process.env.HOME, profile], { stdio: 'ignore', detached: true }).pid);
// Its caller may act on this line at once, so the writing has begun by then.
if (args.includes('--fake-busy') || args.includes('--fake-outside')) while (!fs.existsSync(profile + '/0'));
fs.writeSync(1, JSON.stringify({ args, home: process.env.HOME, profile, pids }) + '\\n');
if (args.includes('--fake-end')) process.exit(0);
setInterval(() => {}, 1000);
`, { mode: 0o755 });

const runs = (pid) => {
  try { process.kill(pid, 0); } catch (error) { return error.code === 'EPERM'; }
  // Ended, but listed until its parent asks: for good in a container whose first process never does. The state follows the name, in brackets.
  try { return !/^\d+ \([^]*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return process.platform !== 'linux'; }
};
/** The stand-in, its helper and its folder are gone (a killed process stays listed for a moment). */
const assertGone = async ({ pids, home }, how = 'it was closed') => {
  for (let i = 0; i < 500 && (pids.some(runs) || fs.existsSync(home)); i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(pids.filter(runs), [], `processes left after ${how}`);
  assert.equal(fs.existsSync(home), false, `folder left after ${how}`);
};
const firstLine = async (stream) => { let text = ''; for await (const chunk of stream) { text += chunk; if (text.includes('\n')) break; } return JSON.parse(text); };

test('Chrome gets the flags, a home and a profile of its own, and is gone with its helpers when it ends or runs out of time', posix, async () => {
  const ended = await runChrome(fake, ['--fake-end', 'about:blank']);
  assert.equal(ended.error, undefined);
  const seen = JSON.parse(ended.stdout);
  for (const flag of [...KEYCHAIN_OFF, 'about:blank']) assert.ok(seen.args.includes(flag), flag);
  assert.notEqual(seen.home, process.env.HOME);
  assert.equal(path.dirname(seen.profile), seen.home);
  await assertGone(seen);

  // Long enough for the stand-in to have said who it is.
  const late = await runChrome(fake, [], { timeout: 3000 });
  assert.match(late.error.message, /did not finish in 3000 ms/);
  await assertGone(JSON.parse(late.stdout));

  const missing = await runChrome(path.join(scratch, 'no-such-chrome'), []);
  assert.equal(missing.error.code, 'ENOENT');
});

test('close() ends Chrome when the caller throws, and leaves no listener behind', posix, async () => {
  const listeners = () => ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'].map((name) => process.listenerCount(name));
  const before = listeners();
  let seen;
  await assert.rejects(async () => {
    const browser = startChrome(fake, [], { stdio: ['ignore', 'pipe', 'ignore'] });
    try { seen = await firstLine(browser.child.stdout); assert.fail('a failed assertion'); } finally { await browser.close(); await browser.close(); }
  }, /a failed assertion/);
  await assertGone(seen);
  assert.deepEqual(listeners(), before);
});

const CHROME_MJS = JSON.stringify(new URL('../scripts/chrome.mjs', import.meta.url).href);
/** Run a script that starts Chromes, with a temporary folder of its own: `{ child, ended }`, the latter `{ code, signal, stderr, left }`. */
const callers = (name, source) => {
  const script = path.join(scratch, `${name}.mjs`);
  fs.writeFileSync(script, source);
  return (...args) => {
    const temp = fs.mkdtempSync(path.join(scratch, `${name}-`));
    const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: temp }, timeout: 30_000, killSignal: 'SIGKILL' });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    return { child, ended: once(child, 'close').then(([code, signal]) => ({ code, signal, stderr, left: fs.readdirSync(temp) })) };
  };
};

test('Chrome does not outlive a process that exits, throws or is stopped before closing it, nor does its folder, written to until the end, however long the kill takes', posix, async () => {
  // On a busy machine a killed process goes on for a while. With `--fake-busy` every kill of Chrome's group takes 0.3 seconds, and
  // the folder is written to in between, so one that is removed before the group has ended comes back each time.
  // With `--fake-outside` the first two removals return only once the folder is back, as if this process had been the slower one.
  const call = callers('caller', `import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { startChrome } from ${CHROME_MJS};
const [how, fake] = process.argv.slice(2);
if (fake === '--fake-busy') {
  const kill = process.kill.bind(process);
  process.kill = (pid, signal) => {
    if (pid > 0 || signal !== 'SIGKILL') return kill(pid, signal);
    spawn('/bin/sh', ['-c', \`sleep 0.3; kill -s KILL -- \${pid}\`], { stdio: 'ignore', detached: true });
    return true;
  };
} else {
  const { rmSync } = fs;
  let removed = 0;
  fs.rmSync = (dir, options) => {
    rmSync(dir, options);
    if (++removed <= 2) for (const until = performance.now() + 10_000; !fs.existsSync(dir) && performance.now() < until;);
  };
}
const { child, close } = startChrome(${JSON.stringify(fake)}, [fake], { stdio: ['ignore', 'pipe', 'ignore'] });
child.stdout.once('data', (line) => process.stdout.write(line, async () => {
  if (how === 'exit') process.exit(3);
  if (how === 'throw') throw new Error('not caught');
  if (how === 'close') { await close(); process.exit(4); }
}));
`);
  for (const [how, code, signal] of [['exit', 3, null], ['throw', 1, null], ['close', 4, null], ['SIGINT', null, 'SIGINT'], ['SIGTERM', null, 'SIGTERM'], ['SIGHUP', null, 'SIGHUP'], ['SIGQUIT', null, 'SIGQUIT']]) {
    for (const kind of ['--fake-busy', '--fake-outside']) {
      const { child, ended } = call(how, kind);
      const seen = await firstLine(child.stdout);
      if (how.startsWith('SIG')) child.kill(how);
      const end = await ended;
      assert.deepEqual([end.code, end.signal], [code, signal], `${how} ${kind}: ${end.stderr}`);
      // Waiting in vain, for processes that have ended, runs into the time limit, which is reported.
      assert.doesNotMatch(end.stderr, /still (?:running|there)/, `${how} ${kind}`);
      await assertGone(seen, `${how} ${kind}`);
    }
  }
});

// Leaves its folder alone, so that what is left of it is up to chrome.mjs.
const still = path.join(scratch, 'still');
fs.writeFileSync(still, '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });

test('a Chrome that will not end is given up after 3 seconds: runChrome says so, its folder is removed, and the caller can end', posix, async () => {
  const { child, ended } = callers('stuck', `import { runChrome } from ${CHROME_MJS};
const kill = process.kill.bind(process);
let group;
process.kill = (pid, signal) => { if (pid > 0 || signal !== 'SIGKILL') return kill(pid, signal); group = -pid; return true; };
const error = await runChrome(${JSON.stringify(still)}, [], { timeout: 100 }).catch((caught) => caught);
console.log(JSON.stringify({ group, message: error.message }));
`)();
  const { group, message } = await firstLine(child.stdout);
  try {
    assert.ok(runs(group), 'it does run on');
    assert.match(message, new RegExp(`process group ${group}\\) is still running .*mgo-chrome-`));
    const { code, signal, left } = await ended;
    assert.deepEqual([code, signal, left], [0, null, []]);
  } finally { process.kill(-group, 'SIGKILL'); }
});

test('an exiting process waits 3 seconds for all its Chromes together, not each, and names those it gave up; also where /proc cannot be read', posix, async () => {
  const { child, ended } = callers('several', `import fs from 'node:fs';
import { startChrome } from ${CHROME_MJS};
const kill = process.kill.bind(process);
process.kill = (pid, signal) => (signal === 0 ? true : kill(pid, signal));
const { readdirSync } = fs;
fs.readdirSync = (dir, options) => { if (dir === '/proc') throw new Error('no /proc'); return readdirSync(dir, options); };
const groups = [1, 2, 3].map(() => startChrome(${JSON.stringify(still)}, []).child.pid);
const from = performance.now();
process.on('exit', () => fs.writeSync(1, JSON.stringify({ groups, ms: performance.now() - from }) + '\\n'));
process.exit(7);
`)();
  const { groups, ms } = await firstLine(child.stdout);
  const { code, stderr, left } = await ended;
  assert.equal(code, 7);
  assert.deepEqual(left, [], 'folders left');
  assert.ok(ms >= 3000 && ms < 6000, `${ms} ms`);
  assert.deepEqual([...stderr.matchAll(/process group (\d+)\) is still running .*mgo-chrome-/g)].map((match) => Number(match[1])), groups, stderr);
});

test('a folder that cannot be removed yet is tried again, whatever the error', posix, async (t) => {
  const { rmSync } = fs;
  let tries = 0;
  t.mock.method(fs, 'rmSync', (dir, options) => { if (++tries < 4) throw Object.assign(new Error('in use'), { code: 'EACCES' }); return rmSync(dir, options); });
  const { profile, close } = startChrome(still, []);
  await close();
  assert.equal(tries, 4);
  assert.equal(fs.existsSync(path.dirname(profile)), false);
});
