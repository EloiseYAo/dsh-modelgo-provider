/**
 * Where an update is installed from.
 *
 * DSH installs from npm's own registry first and turns to its fallback (npmmirror by default) only
 * after npm fails. A registry that is merely slow never fails: pnpm asks it about every package of the
 * profile, one update takes minutes, and ModelGo is switched off meanwhile. So before an update the
 * plugin reads its own package document from each registry DSH already trusts, and names the one to ask
 * first (`updateBundle`'s `registry`).
 *
 * - Only the registries DSH names (`pluginManager.registries()`): npm's own and the configured
 *   fallbacks. Where pnpm is set to any other registry (a company's own, for one) nothing is chosen
 *   and DSH decides alone, as before.
 * - A mirror is chosen only for a version whose checksum carries npm's own signature, checked here
 *   against npm's public key: a mirror that offers a changed package does not have one. pnpm's lockfile
 *   and supply-chain checks run as always, whichever registry is asked.
 * - DSH still falls back by itself when the registry named first lacks the version (a mirror's
 *   copies can differ from one request to the next), so a choice that proves stale costs a retry.
 */
import { createPublicKey, verify } from 'node:crypto';
import { compare, isPrerelease, valid } from './semver.js';

export const NPM = 'https://registry.npmjs.org/';
/** npm's registry signing keys (`GET https://registry.npmjs.org/-/npm/v1/keys`). A version signed by a key not listed here is not taken from a mirror. */
const NPM_KEYS = {
  'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U': 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==',
};
/** A registry that has not answered by then is not waited for. */
export const SOURCE_TIMEOUT_MS = 8000;
/** npm's own registry is preferred while it answers within this. */
export const OFFICIAL_FAST_MS = 1000;
/** A registry this slow makes an update take minutes: an automatic one waits for a better moment. */
export const SLOW_MS = 4000;
/** What `pnpm add` asks for: mirrors cache each form of the document on its own, and the other form can be newer. */
const ACCEPT = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*';

const slashed = (url) => (url.endsWith('/') ? url : `${url}/`);

/**
 * Whether npm signed this version's checksum.
 * @param name - the package.
 * @param version - its version.
 * @param dist - the version's `dist` in a registry document.
 */
export function signedByNpm(name, version, dist, keys = NPM_KEYS) {
  if (typeof dist?.integrity !== 'string' || !Array.isArray(dist.signatures)) return false;
  return dist.signatures.some((s) => {
    if (typeof s?.sig !== 'string' || !Object.hasOwn(keys, s.keyid)) return false;
    try {
      const key = createPublicKey({ key: Buffer.from(keys[s.keyid], 'base64'), format: 'der', type: 'spki' });
      return verify('sha256', Buffer.from(`${name}@${version}:${dist.integrity}`), key, Buffer.from(s.sig, 'base64'));
    } catch { return false; }
  });
}

/**
 * The public registries DSH may ask, npm's own first; undefined where pnpm's own registry is not one of them.
 * @param registries - `pluginManager.registries()`'s answer.
 */
export function publicRegistries(registries) {
  if (typeof registries?.resolved !== 'string' || !Array.isArray(registries.fallbackRegistries)) return undefined;
  // DSH set to ask a registry of the user's own choice first: that stays the user's choice.
  if (typeof registries.registry === 'string') return undefined;
  const fallbacks = registries.fallbackRegistries.filter((r) => typeof r === 'string').map(slashed);
  const own = slashed(registries.resolved);
  if (own !== NPM && !fallbacks.includes(own)) return undefined;
  return [...new Set([own, ...fallbacks])];
}

/** One registry's newest signed stable version of the package, and how long it took to say so; undefined when it did not answer. */
async function readSource(registry, name, { fetch, now, signal }) {
  const from = now();
  try {
    const response = await fetch(`${registry}${name.replace('/', '%2F')}`, {
      headers: { accept: ACCEPT }, signal: AbortSignal.any([AbortSignal.timeout(SOURCE_TIMEOUT_MS), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) return undefined;
    const doc = await response.json();
    const ms = now() - from;
    const newest = Object.entries(doc?.versions ?? {})
      .filter(([version]) => valid(version) && !isPrerelease(version))
      .sort(([a], [b]) => compare(b, a))
      .find(([version, v]) => registry === NPM || signedByNpm(name, version, v?.dist))?.[0];
    return newest ? { registry, ms, newest } : undefined;
  } catch { return undefined; }
}

/**
 * The registry to ask first, from what each said: among those that have the newest version any of
 * them has, npm's own when it is quick, else the quickest.
 * @returns `{ registry, slow, all }`; `all` is whether every registry answered. Undefined when none did.
 */
export function chooseSource(reads, asked = reads.length) {
  const answered = reads.filter(Boolean);
  if (!answered.length) return undefined;
  const newest = answered.map((r) => r.newest).sort((a, b) => compare(b, a))[0];
  const able = answered.filter((r) => compare(r.newest, newest) === 0).sort((a, b) => a.ms - b.ms);
  const pick = able.find((r) => r.registry === NPM && r.ms <= OFFICIAL_FAST_MS) ?? able[0];
  return { registry: pick.registry, slow: pick.ms > SLOW_MS, all: answered.length === asked };
}

/**
 * Ask every registry DSH may use, at once.
 * @param manager - the host's `pluginManager`.
 * @param name - this package.
 * @returns see {@link chooseSource}; undefined leaves the choice to DSH.
 */
export async function findSource(manager, name, { fetch = globalThis.fetch, now = () => performance.now(), signal } = {}) {
  if (typeof manager?.registries !== 'function') return undefined;
  let list;
  try { list = publicRegistries(await manager.registries()); } catch { return undefined; }
  if (!list) return undefined;
  const reads = await Promise.all(list.map((registry) => readSource(registry, name, { fetch, now, signal })));
  return chooseSource(reads, list.length);
}
