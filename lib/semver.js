/**
 * The little of SemVer the update check needs where the host offers no
 * version list (DSH 0.2.1): compare two versions and test one against a range
 * such as `>=0.2.1-rc.1 <0.2.2-0 || >=0.3.0-0 <0.4.0-0`.
 *
 * Ranges are comparator sets joined by `||`; a comparator is `>=`, `>`, `<=`,
 * `<`, `=` or a bare version, and `*` or an empty set matches every release.
 * As in node-semver, a prerelease satisfies a set only when one of its
 * comparators carries a prerelease on the same major.minor.patch. Anything
 * else (`^`, `~`, `x`) is not understood: `satisfies` answers undefined, and
 * the caller treats the version as one it cannot vouch for.
 */
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** @returns `{ tuple: [major, minor, patch], pre: string[] }`, or undefined for anything else. */
export function parse(version) {
  const m = VERSION.exec(String(version ?? '').trim());
  if (!m) return undefined;
  return { tuple: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

export const isPrerelease = (version) => (parse(version)?.pre.length ?? 0) > 0;

const comparePre = (a, b) => {
  if (!a.length || !b.length) return (b.length ? 1 : 0) - (a.length ? 1 : 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const [x, y] = [a[i], b[i]];
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (nx && ny) { if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1; } else if (nx !== ny) return nx ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

/** Negative when `a` sorts before `b`, positive after, zero when equal; NaN when either is not a version. */
export function compare(a, b) {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return Number.NaN;
  for (let i = 0; i < 3; i += 1) if (x.tuple[i] !== y.tuple[i]) return x.tuple[i] < y.tuple[i] ? -1 : 1;
  return comparePre(x.pre, y.pre);
}

export const gt = (a, b) => compare(a, b) > 0;

const COMPARATOR = /^(>=|<=|>|<|=)?\s*(\S+)$/;

/** Whether `version` lies in `range`; undefined when the range uses a form this module does not read. */
export function satisfies(version, range) {
  const v = parse(version);
  if (!v) return false;
  for (const set of String(range ?? '').split('||')) {
    const parts = set.trim().split(/\s+/).filter(Boolean).filter((p) => p !== '*');
    // `>= 1.0.0` written with a space: join the operator back to its version.
    const comparators = [];
    for (let i = 0; i < parts.length; i += 1) {
      if (/^(>=|<=|>|<|=)$/.test(parts[i]) && parts[i + 1]) { comparators.push(parts[i] + parts[i + 1]); i += 1; } else comparators.push(parts[i]);
    }
    const parsed = comparators.map((c) => {
      const m = COMPARATOR.exec(c);
      const target = m && parse(m[2]);
      return target ? { op: m[1] ?? '=', version: m[2], target } : undefined;
    });
    if (parsed.includes(undefined)) return undefined;
    const inSet = parsed.every(({ op, version: bound }) => {
      const c = compare(version, bound);
      return { '>=': c >= 0, '>': c > 0, '<=': c <= 0, '<': c < 0, '=': c === 0 }[op];
    });
    if (!inSet) continue;
    if (!v.pre.length) return true;
    if (parsed.some(({ target }) => target.pre.length && target.tuple.every((n, i) => n === v.tuple[i]))) return true;
  }
  return false;
}
