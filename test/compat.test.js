import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageBytesBudget, imageProfileFields, REQUEST_IMAGE_BUDGET_COUNT } from '../lib/image-limits.js';
import { normalizeApiKey } from '../lib/util.js';
import { acceptsSchemastery, globalRoot, npmSemver, outsideDsh, SCHEMASTERY, schemasteryOf } from '../scripts/check-dsh-range.mjs';

// These tests run the real npm, which writes a log to its cache (~/.npm) each time.
const npmCache = mkdtempSync(path.join(os.tmpdir(), 'modelgo-npm-cache-'));
process.env.npm_config_cache = npmCache;
test.after(() => rmSync(npmCache, { recursive: true, force: true }));

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const shipped = ['index.js', ...readdirSync(new URL('../lib/', import.meta.url)).map((f) => `lib/${f}`)];

// Issue #2: DSH 0.2.3+ no longer exports assertUsableApiKey, and a static named
// import of a missing export fails the whole plugin at link time.
test('no shipped module statically imports an export that newer DSH lines dropped', () => {
  for (const name of shipped) {
    for (const [, names] of read(name).matchAll(/import\s*\{([^}]*)\}\s*from\s*'@deepseek-ai\/dsh-llm'/g)) {
      assert.doesNotMatch(names, /\bassertUsableApiKey\b/, name);
    }
  }
});

test('the local key check follows the DSH rule', () => {
  assert.deepEqual(normalizeApiKey('  mgk_abcdef123  '), { ok: true, value: 'mgk_abcdef123' });
  assert.deepEqual(normalizeApiKey(' \n '), { ok: false, reason: 'empty' });
  assert.deepEqual(normalizeApiKey(undefined), { ok: false, reason: 'empty' });
  assert.deepEqual(normalizeApiKey('mgk_abc def'), { ok: false, reason: 'illegalCharacters' });
  assert.deepEqual(normalizeApiKey('mgk_密钥'), { ok: false, reason: 'illegalCharacters' });
});

test('image limits carry the fields both DSH lines read', () => {
  for (const cap of [undefined, 4 * 1024 * 1024, 33554432, 512 * 1024 * 1024]) {
    const fields = imageProfileFields(cap);
    assert.equal(fields.maxRequestImageBytes, imageBytesBudget(cap));
    // 0.2.1–0.2.2: the per-image cap is `requestImageMaxBytes`.
    assert.ok(Number.isSafeInteger(fields.requestImageMaxBytes) && fields.requestImageMaxBytes > 0);
    // 0.2.3+ (dsh-llm-pi-ai image-policy): floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3,
    // capped by maxImageBytes; it must be a positive finite byte count, not NaN.
    assert.equal(fields.requestImageBudgetCount, REQUEST_IMAGE_BUDGET_COUNT);
    assert.ok(fields.requestImageBudgetCount <= Math.floor(fields.maxRequestImageBytes / 4), 'DSH refuses a divisor above a quarter of the budget');
    const allocated = Math.floor(fields.maxRequestImageBytes / fields.requestImageBudgetCount / 4) * 3;
    const perImage = Math.min(allocated, fields.maxImageBytes);
    assert.ok(Number.isSafeInteger(perImage) && perImage > 0, `per-image budget ${perImage}`);
  }
});

test('engines.dsh and the DSH peers admit 0.2.x to 0.4.x, and nothing past 0.4', () => {
  const range = pkg.engines.dsh;
  for (const peer of ['@deepseek-ai/dsh-credentials', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-llm-pi-ai']) {
    assert.equal(pkg.peerDependencies[peer], range, peer);
  }
  assert.match(range, /^>=0\.2\.1-rc\.1 /);
  assert.match(range, />=0\.3\.0-0 <0\.4\.0-0 \|\| >=0\.4\.0-0 <0\.5\.0-0$/);
});

// What each supported DSH line resolves to; npm refuses a prerelease unless the range names its own major.minor.patch.
test('the Schemastery peer admits the version every supported DSH line uses', () => {
  assert.equal(pkg.peerDependencies[SCHEMASTERY], '^3.18.1 || ~3.20.2-alpha.3');
  const semver = npmSemver();
  for (const version of ['3.18.5', '3.19.0', '3.20.1', '3.20.2-alpha.3', '3.20.2']) assert.equal(acceptsSchemastery(version, pkg, semver), true, version);
  for (const version of ['3.18.0', '3.20.2-alpha.2', '3.21.0-alpha.1', '4.0.0']) assert.equal(acceptsSchemastery(version, pkg, semver), false, version);
  assert.equal(acceptsSchemastery('3.20.2-alpha.3', { peerDependencies: { [SCHEMASTERY]: '^3.18.1' } }, semver), false, 'the range before this one');
  assert.deepEqual(outsideDsh('0.4.0-alpha.1', pkg, semver), []);
  assert.equal(outsideDsh('0.5.0-alpha.1', pkg, semver).length, 4);
});

test('the range check finds the Schemastery a DSH version uses, or says it cannot', (t) => {
  const semver = npmSemver();
  const root = mkdtempSync(path.join(os.tmpdir(), 'modelgo-range-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (version, ...parts) => {
    mkdirSync(path.join(root, ...parts), { recursive: true });
    writeFileSync(path.join(root, ...parts, 'package.json'), JSON.stringify({ version }));
  };
  const registry = (dependencies) => (spec, field) => (field === 'versions' ? ['3.20.1', '3.20.2-alpha.2', '3.20.2-alpha.3'] : dependencies);
  const never = () => assert.fail('the registry is not needed');

  const view = registry({ [SCHEMASTERY]: '~3.20.2-alpha.3' });
  assert.equal(schemasteryOf('0.4.0-alpha.1', { semver, root, view }).version, '3.20.2-alpha.3', 'nothing installed: the registry');
  put('0.4.0-alpha.1', '@deepseek-ai', 'dsh');
  put('3.20.0', SCHEMASTERY);
  assert.equal(schemasteryOf('0.4.0-alpha.1', { semver, root, view: never }).version, '3.20.0', 'hoisted beside DSH');
  put('3.20.2-alpha.3', '@deepseek-ai', 'dsh', 'node_modules', SCHEMASTERY);
  assert.equal(schemasteryOf('0.4.0-alpha.1', { semver, root, view: never }).version, '3.20.2-alpha.3', 'nested under DSH');
  assert.equal(schemasteryOf('0.3.0', { semver, root, view: registry({ [SCHEMASTERY]: '~3.20.1' }) }).version, '3.20.1', 'another DSH is installed: the registry');

  assert.throws(() => schemasteryOf('0.3.0', { semver, root, view: registry({}) }), /names no/);
  assert.throws(() => schemasteryOf('0.3.0', { semver, root, view: registry(undefined) }), /names no/);
  assert.throws(() => schemasteryOf('0.3.0', { semver, root, view: registry({ [SCHEMASTERY]: '^9.0.0' }) }), /no published/);
});

const SCRIPT = fileURLToPath(new URL('../scripts/check-dsh-range.mjs', import.meta.url));
const SECRET = 'https://user:marker@registry.internal/';

/** Run the script with a stand-in for npm: `used` is the Schemastery the registry names, or none to fail the lookup. */
function runCheck(t, args, { used, script = SCRIPT, root = globalRoot() } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'modelgo-npm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'npm'), `#!${process.execPath}
const [command, , field] = process.argv.slice(2);
const used = ${JSON.stringify(used ?? null)};
if (command === 'root') console.log(${JSON.stringify(root)});
else if (!used) { console.error('npm error ${SECRET}'); process.exit(1); }
else console.log(JSON.stringify(field === 'versions' ? [used] : { ${JSON.stringify(SCHEMASTERY)}: used }));
`, { mode: 0o755 });
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` } });
}

// Versions that are never installed globally, so the stand-in is what answers.
const INSIDE = '0.4.998';
const OUTSIDE = '0.5.999';
const posix = { skip: process.platform === 'win32' && 'the stand-in for npm is a shebang script' };

test('the range check exits 0, 1 or 3, and --json prints only publishable fields', posix, (t) => {
  const cases = [
    [INSIDE, '3.20.1', 0],
    [INSIDE, '4.0.0', 1],
    [OUTSIDE, '3.20.1', 1],
    [INSIDE, undefined, 3],
    [OUTSIDE, undefined, 1], // known to be outside, whatever the lookup says
  ];
  for (const [dsh, used, exitCode] of cases) {
    const label = `DSH ${dsh}, Schemastery ${used}`;
    const plain = runCheck(t, [dsh], { used });
    assert.equal(plain.status, exitCode, `${label}: ${plain.stderr}`);
    assert.equal(plain.stdout.includes('NOT CHECKED'), !used, label);

    const run = runCheck(t, [dsh, '--json'], { used });
    assert.equal(run.status, exitCode, label);
    const { [SCHEMASTERY]: peer, ...peers } = pkg.peerDependencies;
    const declared = Object.fromEntries(Object.entries(peers).filter(([name]) => name.startsWith('@deepseek-ai/dsh-')));
    assert.deepEqual(JSON.parse(run.stdout), {
      dsh,
      declared: { ...declared, 'engines.dsh': pkg.engines.dsh, [SCHEMASTERY]: peer },
      dependency: { name: SCHEMASTERY, version: used ?? null, source: 'registry' },
      exitCode,
    }, label);
    assert.equal(run.stderr, plain.stdout, 'the readable lines move to stderr');
    if (!used) assert.ok(run.stderr.includes(SECRET) && !run.stdout.includes('marker'), 'the reason is only in the log');
  }
});

test('a check that breaks, or is called wrongly, does not pass for "outside"', posix, (t) => {
  const broken = runCheck(t, [INSIDE, '--json'], { used: '3.20.1', root: path.join(os.tmpdir(), 'modelgo-no-such-root') });
  assert.deepEqual([broken.status, broken.stdout], [2, '']);
  for (const args of [[], ['--json'], ['--jsno', INSIDE], [INSIDE, OUTSIDE]]) {
    const run = runCheck(t, args, { used: '3.20.1' });
    assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
  }
});

test('the range check also runs when it is started through a symlink', posix, (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'modelgo-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(SCRIPT, path.join(dir, 'check.mjs'));
  symlinkSync(path.dirname(SCRIPT), path.join(dir, 'scripts'));
  for (const script of [path.join(dir, 'check.mjs'), path.join(dir, 'scripts', 'check-dsh-range.mjs')]) {
    const run = runCheck(t, [OUTSIDE], { used: '3.20.1', script });
    assert.equal(run.status, 1, script);
    assert.match(run.stdout, /is outside engines\.dsh/);
  }
});
