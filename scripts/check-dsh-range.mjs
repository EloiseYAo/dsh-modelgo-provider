#!/usr/bin/env node
/**
 * Is a DSH version inside the ranges this plugin declares?
 *
 * The DSH peers (`@deepseek-ai/dsh-*` in peerDependencies) and `engines.dsh`
 * are released in lockstep with `@deepseek-ai/dsh`, so the host version has to
 * satisfy every one of them. A new minor that passes the e2e run but sits
 * outside the range would still be refused or warned about on install, so the
 * compat workflow treats it as a failure of its own.
 *
 * Prereleases count: `0.3.1-rc.1` is inside `>=0.3.0-0 <0.4.0-0`.
 *
 * Schemastery has versions of its own, so the one that DSH version uses is
 * looked up: in the globally installed DSH when it is that version, else on the
 * npm registry. It is compared as npm compares peers, where a prerelease only
 * fits a range that names its own major.minor.patch: DSH 0.4.0-alpha.1 brings
 * 3.20.2-alpha.3, which `^3.18.1` refuses, and npm then stops with ERESOLVE.
 *
 * Uses the semver copy bundled with npm, so nothing is installed.
 *
 *   node scripts/check-dsh-range.mjs 0.5.0-alpha.1 [--json]
 *
 * With `--json`, stdout is one JSON object that is safe to publish (see
 * `check`), and the readable lines go to stderr.
 *
 * Exit code: 0 inside every range; 1 outside one, whether or not the
 * Schemastery version was found; 2 wrong usage, or the check itself broke;
 * 3 inside the DSH ranges, but the Schemastery version could not be found out.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMASTERY = '@deepseek-ai/schemastery';

const npm = (...args) => execFileSync('npm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const globalRoot = () => npm('root', '--global');
export const npmSemver = (root = globalRoot()) => createRequire(path.join(root, 'npm', 'package.json'))('semver');
const viewJson = (spec, field) => {
  const text = npm('view', spec, field, '--json');
  return text ? JSON.parse(text) : undefined;
};
const readManifest = (...parts) => {
  try { return JSON.parse(readFileSync(path.join(...parts, 'package.json'), 'utf8')); } catch { return undefined; }
};

/**
 * The Schemastery version a DSH version uses.
 * @param options.root - the global node_modules folder.
 * @param options.view - `npm view <spec> <field>`, parsed; for tests.
 * @returns `{ version, source, range }`, `range` only for the registry; throws when it cannot be found out.
 */
export function schemasteryOf(dsh, { semver, root, view = viewJson }) {
  const host = path.join(root, '@deepseek-ai', 'dsh');
  if (readManifest(host)?.version === dsh) {
    const found = readManifest(host, 'node_modules', SCHEMASTERY) ?? readManifest(root, SCHEMASTERY);
    if (found?.version) return { version: found.version, source: 'installed' };
  }
  const range = view(`@deepseek-ai/dsh@${dsh}`, 'dependencies')?.[SCHEMASTERY];
  if (!range) throw new Error(`the registry names no ${SCHEMASTERY} dependency for DSH ${dsh}`);
  const version = semver.maxSatisfying([view(SCHEMASTERY, 'versions') ?? []].flat(), range);
  if (!version) throw new Error(`no published ${SCHEMASTERY} satisfies ${range}`);
  return { version, source: 'registry', range };
}

/** Every range package.json declares for DSH itself, by name. */
const dshRanges = (pkg) => ({
  ...Object.fromEntries(Object.entries(pkg.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))),
  'engines.dsh': pkg.engines.dsh,
});

/** The declared DSH ranges a DSH version falls outside of, as `[name, range]`. */
export function outsideDsh(version, pkg, semver) {
  return Object.entries(dshRanges(pkg)).filter(([, range]) => !semver.satisfies(version, range, { includePrerelease: true }));
}

/** Whether npm accepts a Schemastery version for the declared peer. */
export const acceptsSchemastery = (version, pkg, semver) => semver.satisfies(version, pkg.peerDependencies[SCHEMASTERY]);

/**
 * Check one DSH version.
 * @param log - takes the readable lines, including why a lookup failed.
 * @returns what `--json` prints: versions, ranges, where the version came from and the exit code, never error text.
 */
function check(version, log) {
  const root = globalRoot();
  const semver = npmSemver(root);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const range = pkg.peerDependencies[SCHEMASTERY];

  const outside = outsideDsh(version, pkg, semver);
  for (const [name, declared] of outside) log(`DSH ${version} is outside ${name}: ${declared}`);
  if (!outside.length) log(`ok: DSH ${version} is inside the declared range (${pkg.engines.dsh})`);

  let used;
  let accepted;
  try {
    used = schemasteryOf(version, { semver, root });
    accepted = acceptsSchemastery(used.version, pkg, semver);
    const from = used.range ? `${used.source}, ${used.range}` : used.source;
    log(accepted
      ? `ok: its ${SCHEMASTERY} ${used.version} (${from}) is inside the declared peer range (${range})`
      : `DSH ${version} uses ${SCHEMASTERY} ${used.version} (${from}), outside the declared peer range: ${range}`);
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split('\n')[0];
    log(`NOT CHECKED: which ${SCHEMASTERY} DSH ${version} uses could not be found out: ${reason}`);
  }
  return {
    dsh: version,
    declared: { ...dshRanges(pkg), [SCHEMASTERY]: range },
    // The registry is the last place asked, so a version that was not found was not found there.
    dependency: { name: SCHEMASTERY, version: used?.version ?? null, source: used?.source ?? 'registry' },
    exitCode: outside.length || accepted === false ? 1 : used ? 0 : 3,
  };
}

function main(args) {
  const json = args.includes('--json');
  const [version, ...extra] = args.filter((arg) => arg !== '--json');
  if (!version || version.startsWith('-') || extra.length) {
    console.error('usage: check-dsh-range.mjs <dsh-version> [--json]');
    return 2;
  }
  try {
    const result = check(version, json ? console.error : console.log);
    if (json) console.log(JSON.stringify(result));
    return result.exitCode;
  } catch (error) {
    // Left uncaught, Node would exit 1, which here means "outside".
    console.error(error);
    return 2;
  }
}

/** Whether this file is what `node` was started with, also through a symlink or an alias such as /tmp on macOS. */
function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (startedDirectly()) process.exitCode = main(process.argv.slice(2));
