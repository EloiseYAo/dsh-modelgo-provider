import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPlugin } from './support/host.js';

const RUNNER = fileURLToPath(new URL('../scripts/test.mjs', import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-guard-'));
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** Run `npm test`'s script on one test file with this body, from a stand-in for the developer's home. */
function runTests(name, body) {
  const home = path.join(scratch, `${name}-home`);
  fs.mkdirSync(home);
  const file = path.join(scratch, `${name}.test.mjs`);
  fs.writeFileSync(file, `import test from 'node:test';\nimport fs from 'node:fs';\nimport os from 'node:os';\nimport path from 'node:path';\ntest('sample', () => {${body}});\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, DSH_HOME: path.join(home, '.dsh'), npm_config_cache: path.join(home, '.npm') };
  const run = spawnSync(process.execPath, [RUNNER, file], { encoding: 'utf8', env });
  return { status: run.status, output: run.stdout + run.stderr, touched: fs.readdirSync(home) };
}

test('npm test fails when a test writes to the home directory, and the real one stays untouched', () => {
  const plugin = runTests('plugin', `
    const dir = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'plugin-data', 'dsh-modelgo-provider');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'models-modelgo.json'), '{}');`);
  assert.equal(plugin.status, 1, plugin.output);
  assert.ok(plugin.output.includes(path.join('~', '.dsh', 'plugin-data', 'dsh-modelgo-provider', 'models-modelgo.json')), plugin.output);
  assert.deepEqual(plugin.touched, []);

  const cache = runTests('cache', "fs.mkdirSync(process.env.npm_config_cache ?? path.join(os.homedir(), '.npm'));");
  assert.equal(cache.status, 1, cache.output);
  assert.ok(cache.output.includes(path.join('~', '.npm')), cache.output);
  assert.deepEqual(cache.touched, []);
});

test('npm test passes on tests that leave the home alone, and fails on a failing one', () => {
  const clean = runTests('clean', "fs.rmdirSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-guard-clean-')));");
  assert.equal(clean.status, 0, clean.output);
  const failing = runTests('failing', "throw new Error('broken');");
  assert.equal(failing.status, 1, failing.output);
  assert.doesNotMatch(failing.output, /wrote to the home directory/);
});

test('startPlugin never runs the plugin on a DSH folder outside the temporary directory', (t) => {
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, DSH_HOME: process.env.DSH_HOME };
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  const home = path.join(scratch, 'home');
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  const started = (value) => {
    if (value === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = value;
    startPlugin().dispose();
    return process.env.DSH_HOME;
  };
  const isolated = started(undefined);
  assert.equal(path.dirname(isolated), os.tmpdir());
  const root = path.parse(home).root;
  for (const value of ['', 'relative', path.join(home, '.dsh'), path.join(home, '.dsh', 'sub'), path.join(root, 'mgo-no-such-dsh')]) assert.equal(started(value), isolated, value);
  const own = path.join(scratch, 'own');
  assert.equal(started(own), own, 'a folder the test chose stays');
});
