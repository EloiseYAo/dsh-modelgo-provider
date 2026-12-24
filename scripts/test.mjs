/**
 * `npm test`: the test files on an empty, temporary home, which must still be
 * empty when they are done. A test that forgets where the plugin or a tool it
 * starts writes to (DSH's folder, npm's cache) then fails here, on every machine
 * and in CI, and the developer's own files are never touched.
 *
 *   node scripts/test.mjs [--flag=value ...] [file ...]     no file: test/*.test.js
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('-'));
const named = args.filter((arg) => !arg.startsWith('-'));
// `--test-name-pattern xxx` would leave "xxx" here as a file, in place of the whole suite.
const stray = named.filter((arg) => !/\.test\.[cm]?js$/.test(arg) || !fs.statSync(arg, { throwIfNoEntry: false })?.isFile());
if (stray.length) {
  console.error(`Not a test file: ${stray.join(', ')}\nWrite an option's value with "=": --test-name-pattern="some words". Files are named like test/<name>.test.js.`);
  process.exit(2);
}
const testDir = fileURLToPath(new URL('../test/', import.meta.url));
const files = named.length ? named : fs.readdirSync(testDir).filter((name) => name.endsWith('.test.js')).map((name) => path.join(testDir, name));

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-test-home-'));
// Variables that name a place in the real home whatever HOME says: `npm test` itself passes on npm_config_cache.
// NODE_TEST_CONTEXT is set when a test runs this script; node would then not run the files.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_.*|XDG_.*|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|DSH_HOME|NODE_TEST_CONTEXT)$/i.test(name)));
// On Windows npm keeps its settings and cache under the two AppData folders.
Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
// This node and its npm, not a version manager's launcher, which keeps files of its own in the home.
const pathName = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
env[pathName] = [path.dirname(process.execPath), env[pathName]].filter(Boolean).join(path.delimiter);

let failed;
let left;
try {
  const run = spawnSync(process.execPath, ['--test', ...flags, ...files], { env, stdio: 'inherit' });
  if (run.error) console.error(run.error);
  failed = run.status !== 0;
  left = fs.readdirSync(home, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory() || fs.readdirSync(path.join(entry.parentPath, entry.name)).length === 0)
    .map((entry) => path.join('~', path.relative(home, path.join(entry.parentPath, entry.name))));
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
if (left.length) {
  console.error(`\nFAIL: the tests wrote to the home directory (a temporary one here; without \`npm test\` it is yours):\n${left.map((file) => `  ${file}`).join('\n')}
Give the test a folder of its own under os.tmpdir(). To find it, run one file at a time: npm test -- test/<name>.test.js`);
}
process.exitCode = failed || left.length ? 1 : 0;
