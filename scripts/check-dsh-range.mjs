#!/usr/bin/env node
/**
 * Is a DSH version inside the range this plugin declares?
 *
 * The DSH peers (`@deepseek-ai/dsh-*` in peerDependencies) and `engines.dsh`
 * are released in lockstep with `@deepseek-ai/dsh`, so the host version has to
 * satisfy every one of them. A new minor that passes the e2e run but sits
 * outside the range would still be refused or warned about on install, so the
 * compat workflow treats it as a failure of its own.
 *
 * Prereleases count: `0.3.1-rc.1` is inside `>=0.3.0-0 <0.4.0-0`.
 * Uses the semver copy bundled with npm, so nothing is installed.
 *
 *   node scripts/check-dsh-range.mjs 0.4.0-alpha.1   # exit 1, prints the range
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const version = process.argv[2];
if (!version) {
  console.error('usage: check-dsh-range.mjs <dsh-version>');
  process.exit(2);
}

const npmRoot = execFileSync('npm', ['root', '--global'], { encoding: 'utf8' }).trim();
const semver = createRequire(path.join(npmRoot, 'npm', 'package.json'))('semver');

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ranges = {
  ...Object.fromEntries(Object.entries(pkg.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))),
  'engines.dsh': pkg.engines.dsh,
};

const outside = Object.entries(ranges).filter(([, range]) => !semver.satisfies(version, range, { includePrerelease: true }));
for (const [name, range] of outside) console.log(`DSH ${version} is outside ${name}: ${range}`);
if (outside.length) process.exit(1);
console.log(`ok: DSH ${version} is inside the declared range (${pkg.engines.dsh})`);
