/**
 * The Insight page's figures over a range, from the sessions' summaries
 * (lib/insight-store.js) and ModelGo's own usage record.
 *
 * Every total here is a sum of the parts shown beside it: tokens by class,
 * model, project and session all add up to the same figure, and shares are
 * given in tenths of a percent that add up to 100 ({@link shares}). Money is
 * added in whole units (lib/usage.js COMPARE_UNITS), one currency at a time;
 * two currencies are never added.
 *
 * Subagents are sessions of their own in DSH. Their calls count in every
 * total; in the list of sessions they are added to the session that started
 * them, which says how many there were.
 */
import { CONTEXT_PARTS, OUTPUT_PARTS, TIME_PARTS, WRITE_PARTS, spread } from './insight-fold.js';
import { NO_FIGURE } from './insight-price.js';
import { pairCosts } from './insight-cost.js';
import { providerKinds } from './insight-provider.js';
import { ACTIVITY_WEEKS, COMPARE_UNITS, RANGES, compareUnits, customRange, dayOf, rangeBounds } from './usage.js';

/** At most this many rows of each ranking go to the page; `more` says how many were left out. */
export const RANK_MAX = 60;
export const SESSIONS_MAX = 200;
/** The chart has at most this many points: over more days, each stands for a few. */
export const POINTS_MAX = 400;
export const FILTERS = ['tool', 'skill', 'program', 'project', 'model'];

/** Shares of a list of amounts, in percent with one decimal, adding up to exactly 100 (all 0 when there is nothing). */
export function shares(amounts) {
  const parts = spread(1000, Object.fromEntries(amounts.map((n, k) => [k, n])), 'none');
  return amounts.map((_, k) => (parts[k] ?? 0) / 10);
}

const HOUR_MS = 3_600_000;
const midnight = (time, ahead = 0) => { const d = new Date(time); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + ahead); return d.getTime(); };
const hourOf = (time) => { const d = new Date(time); d.setMinutes(0, 0, 0); return d.getTime(); };

const newSum = () => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, own: 0 });
const addBucket = (sum, b, own) => {
  sum.calls += b.n; sum.input += b.i; sum.output += b.o; sum.cacheRead += b.cr; sum.cacheWrite += b.cw;
  if (own) sum.own += b.i + b.o + b.cr + b.cw;
};
const tokensOf = (sum) => sum.input + sum.output + sum.cacheRead + sum.cacheWrite;
const finish = (sum) => {
  const prompt = sum.input + sum.cacheRead + sum.cacheWrite;
  return { ...sum, tokens: tokensOf(sum), hitRate: prompt ? sum.cacheRead / prompt : undefined };
};
/** Money by currency, in units until {@link moneyOut}. */
const addMoney = (map, currency, n, oc, mg) => { const m = map.get(currency) ?? map.set(currency, { calls: 0, oc: 0, mg: 0 }).get(currency); m.calls += n; m.oc += oc; m.mg += mg; };
const moneyOut = (map) => [...map].map(([currency, m]) => ({ currency, calls: m.calls, official: m.oc / COMPARE_UNITS, modelgo: m.mg / COMPARE_UNITS, saved: (m.oc - m.mg) / COMPARE_UNITS }))
  .sort((a, b) => b.official - a.official || a.currency.localeCompare(b.currency));
/** Estimated spending by currency, in units until {@link costOut}: how many calls have an amount beside how many there were. */
const newCost = () => ({ calls: 0, priced: 0, sums: new Map() });
const addCost = (cost, currency, n, units) => { cost.priced += n; cost.sums.set(currency, (cost.sums.get(currency) ?? 0) + units); };
const costOut = ({ calls, priced, sums }) => ({ calls, priced, money: [...sums].map(([currency, units]) => ({ currency, cost: units / COMPARE_UNITS })).sort((a, b) => b.cost - a.cost || a.currency.localeCompare(b.currency)) });
const withShares = (rows, by) => { const of = shares(rows.map(by)); return rows.map((row, k) => ({ ...row, share: of[k] })); };

/** `from` (included) to `end` (not), and whether the chart goes by the hour. */
function span(range, from, to, now, first) {
  const pick = RANGES.includes(range) ? range : '7d';
  if (pick === 'custom') { const c = customRange(from, to, now); return { pick, start: c.start, end: c.end, from: c.from, to: c.to, hourly: c.from === c.to }; }
  const back = { today: 0, '7d': 6, '30d': 29 }[pick];
  const start = back === undefined ? midnight(Math.min(first ?? now, midnight(now, -6))) : midnight(now, -back);
  return { pick, start, end: back === undefined ? Infinity : midnight(now, 1), hourly: pick === 'today' };
}

/**
 * @param sessions - `[{ id, sum }]` of the store.
 * @param options.range - one of lib/usage.js RANGES; `custom` reads `from` and `to`.
 * @param options.kindOf - lib/insight-provider.js `providerKinds(...)`: ModelGo's own, local, or another provider.
 * @param options.usage - the usage record's rows: what ModelGo's own calls were estimated at when made.
 * @param options.filter - `{ kind, name }`, one of {@link FILTERS}: only sessions that have it are listed (the totals stay).
 */
export function summarizeInsight(sessions, { now = Date.now(), range = '7d', from, to, kindOf = providerKinds(), usage = [], filter } = {}) {
  let first;
  for (const { sum } of sessions) for (const key in sum.hours) { const t = JSON.parse(key)[0]; if (first === undefined || t < first) first = t; }
  const window = span(range, from, to, now, first);
  const inRange = (t) => t >= window.start && t < window.end;
  const fromDay = dayOf(window.start);
  const toDay = window.end === Infinity ? '9999' : dayOf(window.end - 1);

  // The chart: hours of one day, or days; past POINTS_MAX days, a few days to a point.
  const series = new Map();
  let each = 1;
  const point = (start) => series.get(start) ?? series.set(start, { start, ...(window.hourly ? {} : { day: dayOf(start) }), ...newSum(), cost: newCost() }).get(start);
  if (window.hourly) for (let h = 0; h < 24; h += 1) point(hourOf(window.start + h * HOUR_MS));
  else {
    const last = window.end === Infinity ? midnight(now) : window.end - 1;
    const days = Math.round((midnight(last) - window.start) / 86_400_000) + 1;
    each = Math.max(1, Math.ceil(days / POINTS_MAX));
    for (let t = window.start; t <= last; t = midnight(t, each)) { const p = point(t); if (each > 1) p.to = dayOf(Math.min(midnight(t, each - 1), last)); }
  }
  /** The point a time belongs to; one past the last (a clock set back since) goes to the last. */
  const startOf = (hour) => {
    if (window.hourly) return hourOf(hour);
    const day = midnight(hour);
    if (each === 1) return day;
    const k = Math.floor(Math.round((day - window.start) / 86_400_000) / each);
    const start = midnight(window.start, k * each);
    return series.has(start) ? start : [...series.keys()].at(-1);
  };
  const weekday = (new Date(now).getDay() + 6) % 7;
  const activity = new Map();
  for (let k = 0; k < ACTIVITY_WEEKS * 7; k += 1) { const t = midnight(now, k - weekday - (ACTIVITY_WEEKS - 1) * 7); activity.set(dayOf(t), { day: dayOf(t), future: t > now, calls: 0, tokens: 0, in: new Set() }); }

  const total = newSum();
  const parts = Object.fromEntries([...CONTEXT_PARTS, ...OUTPUT_PARTS].map((key) => [key, 0]));
  const work = { turns: 0, steps: 0, asks: 0, stopped: 0, failed: 0, retries: 0, unmetered: 0, compactions: 0, prunes: 0, thinks: 0, texts: 0 };
  const spent = newCost();
  // Whatever the range: what the lists of projects, skills, tools and programs count.
  const ever = { projects: new Map(), tools: new Map(), skills: new Map(), programs: new Map() };
  const everAdd = (kind, name, root, n, last, extra) => { const row = ever[kind].get(name) ?? ever[kind].set(name, { name, calls: 0, last: 0, in: new Set() }).get(name); row.calls += n; row.last = Math.max(row.last, last); row.in.add(root); if (extra) row.tokens = (row.tokens ?? 0) + extra; };
  const time = Object.fromEntries(TIME_PARTS.map((key) => [key, 0]));
  let firsts = 0, firstMs = 0;
  const providers = new Map(), models = new Map(), projects = new Map();
  const ranks = { tools: new Map(), skills: new Map(), programs: new Map() };
  const elsewhere = { calls: 0, tokens: 0, money: new Map(), models: new Map(), none: Object.fromEntries(NO_FIGURE.map((why) => [why, 0])) };
  const byId = new Map(sessions.map((s) => [s.id, s]));
  /** The session a subagent works for, however deep; itself when that one is not here. */
  const rootOf = (id) => {
    let at = id;
    for (let k = 0; k < 64; k += 1) { const { head } = byId.get(at).sum; if (head.origin !== 'subagent' || !byId.has(head.parent) || head.parent === at) return at; at = head.parent; }
    return id;
  };
  const rows = new Map();
  const cost = new Map();

  for (const { id, sum } of sessions) {
    let active = false;
    const root = rootOf(id);
    const mine = { ...newSum(), money: new Map(), cost: newCost(), turns: 0, steps: 0, last: 0, models: new Set(), names: { tool: new Set(), skill: new Set(), program: new Set() } };
    for (const [key, b] of Object.entries(sum.hours)) {
      const [hour, provider, model] = JSON.parse(key);
      const cell = activity.get(dayOf(hour));
      if (cell) { cell.calls += b.n; cell.tokens += b.i + b.o + b.cr + b.cw; cell.in.add(root); }
      everAdd('projects', sum.head.cwd ?? '', root, b.n, hour, b.i + b.o + b.cr + b.cw);
      if (!inRange(hour)) continue;
      active = true;
      const kind = kindOf(provider);
      const ours = kind === 'own';
      for (const at of [total, mine, point(startOf(hour))]) addBucket(at, b, ours);
      for (const [map, name, extra] of [[providers, provider, { provider }], [models, JSON.stringify([provider, model]), { provider, model }], [projects, sum.head.cwd ?? '', { cwd: sum.head.cwd }]]) {
        addBucket(map.get(name) ?? map.set(name, { ...extra, ...newSum() }).get(name), b, ours);
      }
      // What was spent: ModelGo's own calls from the usage record below, the others at the vendor's checked official price.
      const costs = [spent, mine.cost, point(startOf(hour)).cost];
      for (const c of costs) c.calls += b.n;
      if (!kind) for (const [currency, m] of Object.entries(b.money)) for (const c of costs) addCost(c, currency, m.n, m.oc);
      mine.models.add(model);
      mine.last = Math.max(mine.last, hour);
      for (const part in b.parts) parts[part] += b.parts[part];
      if (ours) continue;
      elsewhere.calls += b.n;
      elsewhere.tokens += b.i + b.o + b.cr + b.cw;
      // Running it cost nothing that is known here: whatever its model's name matches, there is no amount.
      if (kind === 'local') { elsewhere.none.local += b.n; continue; }
      for (const [currency, m] of Object.entries(b.money)) {
        addMoney(elsewhere.money, currency, m.n, m.oc, m.mg);
        addMoney(mine.money, currency, m.n, m.oc, m.mg);
        const name = JSON.stringify([b.id, currency]);
        addMoney(elsewhere.models.get(name)?.sums ?? elsewhere.models.set(name, { id: b.id, sums: new Map() }).get(name).sums, currency, m.n, m.oc, m.mg);
      }
      for (const why in b.none) elsewhere.none[why] += b.none[why];
    }
    for (const [day, d] of Object.entries(sum.days)) {
      for (const kind of ['tools', 'skills', 'programs']) for (const [name, t] of Object.entries(d[kind])) everAdd(kind, name, root, t.n, t.last);
      if (day < fromDay || day > toDay) continue;
      active = true;
      for (const key in work) work[key] += d[key];
      for (const key of TIME_PARTS) time[key] += d.time[key];
      firsts += d.firsts; firstMs += d.firstMs;
      mine.turns += d.turns; mine.steps += d.steps;
      for (const [kind, one] of [['tools', 'tool'], ['skills', 'skill'], ['programs', 'program']]) {
        for (const [name, t] of Object.entries(d[kind])) {
          const row = ranks[kind].get(name) ?? ranks[kind].set(name, { name, calls: 0, failed: 0, ms: 0, last: 0, in: new Set() }).get(name);
          row.calls += t.n; row.failed += t.bad; row.ms += t.ms; row.last = Math.max(row.last, t.last); row.in.add(id);
          mine.names[one].add(name);
          mine.last = Math.max(mine.last, t.last);
        }
      }
    }
    if (!active) continue;
    const row = rows.get(root) ?? rows.set(root, { ...newSum(), money: new Map(), cost: newCost(), turns: 0, steps: 0, last: 0, agents: 0, cwds: new Set(), models: new Set(), names: { tool: new Set(), skill: new Set(), program: new Set() } }).get(root);
    for (const key in newSum()) row[key] += mine[key];
    row.last = Math.max(row.last, mine.last, id === root && sum.last && inRange(sum.last.t) ? sum.last.t : 0);
    row.cwds.add(sum.head.cwd ?? '');
    if (id === root) { row.turns += mine.turns; row.steps += mine.steps; } else row.agents += 1;
    row.cost.calls += mine.cost.calls; row.cost.priced += mine.cost.priced;
    for (const [currency, units] of mine.cost.sums) addCost(row.cost, currency, 0, units);
    for (const [currency, m] of mine.money) addMoney(row.money, currency, m.calls, m.oc, m.mg);
    for (const model of mine.models) row.models.add(model);
    for (const kind in mine.names) for (const name of mine.names[kind]) row.names[kind].add(name);
  }

  // ModelGo's own calls, at the estimate kept with each when it was made; the log has no money in it. Every call is paired with
  // its record first, whatever the range, and only then the range's are added up (lib/insight-cost.js).
  const ownCost = { calls: 0, unpriced: 0 };
  const paired = pairCosts(sessions, usage);
  for (const { id, at, row: record } of paired.calls) {
    if (!inRange(hourOf(at))) continue;
    ownCost.calls += 1;
    if (!Number.isFinite(record?.c)) { ownCost.unpriced += 1; continue; }
    const currency = record.cur ?? 'USD';
    const units = compareUnits(record.c);
    cost.set(currency, (cost.get(currency) ?? 0) + units);
    for (const to of [spent, point(startOf(hourOf(at))).cost, rows.get(rootOf(id)).cost]) addCost(to, currency, 1, units);
  }
  const unmatched = paired.left.filter((record) => inRange(record.t)).length;

  const rank = (map) => {
    const list = [...map.values()].map(({ in: seen, ...row }) => ({ ...row, sessions: seen.size })).sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
    return { rows: list.slice(0, RANK_MAX), more: Math.max(0, list.length - RANK_MAX), calls: list.reduce((n, row) => n + row.calls, 0), failed: list.reduce((n, row) => n + row.failed, 0), ms: list.reduce((n, row) => n + row.ms, 0) };
  };
  const life = (map, by) => { const list = [...map.values()].map(({ in: seen, ...row }) => ({ ...row, sessions: seen.size })).sort((a, b) => by(b) - by(a) || a.name.localeCompare(b.name)); return { rows: list.slice(0, RANK_MAX), count: list.length, calls: list.reduce((n, row) => n + row.calls, 0), tokens: list.reduce((n, row) => n + (row.tokens ?? 0), 0) }; };
  const byTokens = (map) => withShares([...map.values()].map(finish).sort((a, b) => b.tokens - a.tokens || b.calls - a.calls), (row) => row.tokens);
  /** A session has what itself or any of its subagents has: the figures of both are in its row. */
  const keepRow = ([id, row]) => {
    if (!filter?.name || !FILTERS.includes(filter.kind)) return true;
    if (filter.kind === 'project') return row.cwds.has(filter.name);
    return filter.kind === 'model' ? row.models.has(filter.name) : row.names[filter.kind].has(filter.name);
  };
  const chosen = [...rows].filter(keepRow).sort((a, b) => b[1].last - a[1].last);
  const entries = [...CONTEXT_PARTS, ...OUTPUT_PARTS].map((part) => ({ part, tokens: parts[part] })).filter((row) => row.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  const compared = [...elsewhere.models.values()].flatMap(({ id, sums }) => moneyOut(sums).map((m) => ({ id, ...m }))).sort((a, b) => b.saved - a.saved || a.id.localeCompare(b.id));
  const writeMs = WRITE_PARTS.reduce((n, part) => n + time[part], 0);
  return {
    range: window.pick,
    ...(window.pick === 'custom' ? { from: window.from, to: window.to } : {}),
    bounds: rangeBounds(now),
    since: first,
    total: {
      ...finish(total), ...work,
      sessions: rows.size, agents: [...rows.values()].reduce((n, row) => n + row.agents, 0),
      toolCalls: [...ranks.tools.values()].reduce((n, row) => n + row.calls, 0),
      ...(firsts ? { firstAvg: firstMs / firsts } : {}),
      ...(writeMs > 0 && total.output ? { speed: (total.output * 1000) / writeMs } : {}),
      cost: costOut(spent),
    },
    parts: withShares(entries, (row) => row.tokens),
    time: { total: TIME_PARTS.reduce((n, key) => n + time[key], 0), rows: withShares(TIME_PARTS.map((part) => ({ part, ms: time[part] })), (row) => row.ms) },
    series: { unit: window.hourly ? 'hour' : 'day', points: [...series.values()].sort((a, b) => a.start - b.start).map((p) => ({ ...finish(p), cost: costOut(p.cost) })) },
    activity: [...activity.values()].map(({ in: seen, ...cell }) => ({ ...cell, sessions: seen.size })),
    ever: { projects: life(ever.projects, (row) => row.tokens ?? 0), tools: life(ever.tools, (row) => row.calls), skills: life(ever.skills, (row) => row.calls), programs: life(ever.programs, (row) => row.calls) },
    providers: byTokens(providers).map((row) => ({ ...row, modelgo: kindOf(row.provider) === 'own' })),
    models: byTokens(models).map((row) => ({ ...row, modelgo: kindOf(row.provider) === 'own' })),
    projects: byTokens(projects),
    tools: rank(ranks.tools), skills: rank(ranks.skills), programs: rank(ranks.programs),
    elsewhere: {
      calls: elsewhere.calls, tokens: elsewhere.tokens,
      compared: [...elsewhere.money.values()].reduce((n, m) => n + m.calls, 0),
      money: moneyOut(elsewhere.money), models: compared, none: elsewhere.none,
    },
    modelgo: { ...ownCost, money: [...cost].map(([currency, units]) => ({ currency, cost: units / COMPARE_UNITS })).sort((a, b) => b.cost - a.cost) },
    // Records with a cost, of these sessions, that are no call of their logs: said, not added.
    ...(unmatched ? { unmatched } : {}),
    ...(filter?.name ? { filter } : {}),
    sessionCount: chosen.length,
    sessions: chosen.slice(0, SESSIONS_MAX).map(([id, { names: _names, cwds: _cwds, models: used, money, cost: paid, ...row }]) => {
      const { sum } = byId.get(id);
      return { id, cwd: sum.head.cwd, ...finish(row), money: moneyOut(money), cost: costOut(paid), start: sum.head.at, models: [...used], context: sum.context, contextWindow: sum.window, lastInput: sum.last?.input };
    }),
  };
}

/** One session for its own view: its whole life, the agents it started, and the lists read from its log. */
export function sessionInsight(id, sessions, { sum, lists, more } = {}, { kindOf = providerKinds(), now = Date.now(), usage = [] } = {}) {
  const head = sum.head;
  const kin = (from) => sessions.filter((s) => s.sum.head.origin === 'subagent' && s.sum.head.parent === from);
  const agents = [];
  const usageOf = (one) => usage.filter((row) => row.s === one);
  const seen = new Set([id]);
  const walk = (from, depth) => {
    for (const child of kin(from)) {
      if (seen.has(child.id) || agents.length >= SESSIONS_MAX) continue;
      seen.add(child.id);
      const all = summarizeInsight([child], { range: 'all', kindOf, now, usage: usageOf(child.id) });
      agents.push({ id: child.id, parent: from, depth, cost: all.total.cost, context: all.sessions[0]?.context, provider: child.sum.last?.p, cwd: child.sum.head.cwd, tokens: all.total.tokens, calls: all.total.calls, steps: all.total.steps, toolCalls: all.total.toolCalls, ms: all.time.total, model: child.sum.last?.m, start: child.sum.head.at, last: child.sum.lastAt, contextTokens: child.sum.last?.input, contextWindow: child.sum.window });
      walk(child.id, depth + 1);
    }
  };
  walk(id, 1);
  const { series: _s, activity: _a, sessions: _l, sessionCount: _n, projects: _p, bounds: _b, modelgo: _m, ever: _e, ...whole } = summarizeInsight([{ id, sum }], { range: 'all', kindOf, now, usage: usageOf(id) });
  const context = Object.entries(sum.context).map(([part, tokens]) => ({ part, tokens })).sort((a, b) => b.tokens - a.tokens);
  const tasks = Object.values(sum.tasks ?? {});
  return {
    id, cwd: head.cwd, start: head.at, last: sum.lastAt, parent: head.origin === 'subagent' ? head.parent : undefined,
    provider: sum.use?.p, model: sum.use?.m, contextWindow: sum.window, lastInput: sum.last?.input,
    ...whole,
    context: withShares(context, (row) => row.tokens),
    agents,
    tasks: { total: tasks.length, ...Object.fromEntries(['pending', 'in_progress', 'completed', 'deleted'].map((s) => [s, tasks.filter((t) => t === s).length])) },
    ...lists,
    partial: more === true,
  };
}


/** The session a subagent works for, however deep: the top of its team. */
export function topOf(id, sessions) {
  const byId = new Map(sessions.map((s) => [s.id, s.sum.head]));
  let at = id;
  for (let k = 0; k < 64; k += 1) { const head = byId.get(at); if (head?.origin !== 'subagent' || !byId.has(head.parent) || head.parent === at) return at; at = head.parent; }
  return id;
}

/** A turn is open and something happened just now; an open turn gone quiet was cut off (the log says nothing of a crash). */
const BUSY_MS = 10 * 60_000;
const isBusy = (sum, now) => sum.busy === true && now - (sum.lastAt ?? 0) < BUSY_MS;

/** At most this many agents of a team are read for the team's view; the rest are counted. */
export const TEAM_MAX = 40;
/** One answer about a team: read for at most this long, and at most this many characters. */
export const TEAM_MS = 40_000;
export const TEAM_CHARS = 4_000_000;
/**
 * One member of a team for the team's view, from its own log: how its context grew call by call, when its
 * turns ran, its files, and what it was told and told others.
 */
export function teamMember({ sum, lists, more } = {}, now = Date.now()) {
  let before = 0;
  const grown = lists.steps.map((step) => { const size = step.input + step.cacheRead + step.cacheWrite; const more = Math.max(0, size - before); before = size; return [step.t, more, step.t + step.ms]; });
  return {
    grown, talk: lists.talk, files: lists.files.slice(0, 100), provider: sum.use?.p, model: sum.use?.m, start: sum.head.at, last: sum.lastAt, busy: isBusy(sum, now), ...(more ? { partial: true } : {}),
    context: sum.context, contextWindow: sum.window, contextTokens: sum.last?.input,
  };
}
