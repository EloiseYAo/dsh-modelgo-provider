/**
 * The settings page's self-check.
 *
 * Every step is a free read: `GET /v1/models` and
 * `GET /v1/models/{model}/endpoints`. No model is called. The result carries
 * codes and numbers; the page turns them into sentences in the user's language.
 * `text` is the copyable report. It is written for a support ticket, so it names
 * versions, counts and error codes, and never the key, any part of it, a custom
 * header value or a path on the user's machine.
 */
import { endpointsUrl, isChatModel, mayBeChatModel, parseEndpoints } from './catalog.js';
import { isShown } from './picker.js';
import { fetchJson, redact } from './util.js';

const parse = (version) => {
  const [core, ...pre] = String(version).replace(/\+.*$/, '').split('-');
  return { core: core.split('.').map(Number), pre: pre.length ? pre.join('-').split('.') : undefined };
};

/** Semver order, prereleases included. */
export function compareVersions(a, b) {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) - (y.core[i] ?? 0);
  if (!x.pre || !y.pre) return (x.pre ? -1 : 0) + (y.pre ? 1 : 0);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

const OPERATORS = { '>=': (c) => c >= 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '<': (c) => c < 0 };

/** Whether a version is in a `>=a <b || >=c <d` range, which is the form package.json uses. */
export function inRange(version, range) {
  return range.split('||').some((part) => part.trim().split(/\s+/).every((rule) => {
    const [, op, bound] = rule.match(/^(>=|<=|>|<)(.+)$/) ?? [];
    return op ? OPERATORS[op](compareVersions(version, bound)) : false;
  }));
}

/** The outer bounds of such a range, for display. An upper bound of `<0.5.0-0` gives `0.5.0`, which the page words as "not 0.5.0 or its prereleases". */
export function rangeBounds(range) {
  const parts = range.split('||');
  return { from: parts[0].match(/>=(\S+)/)?.[1] ?? '?', below: (parts.at(-1).match(/<(\S+)/)?.[1] ?? '?').replace(/-0$/, '') };
}

const originOf = (url) => { try { return new URL(url).origin; } catch { return 'invalid address'; } };

/**
 * @param options.site - the resolved site.
 * @param options.key - `{ value, source }`, or `{ code }` when no usable key was found.
 * @param options.catalog - the live catalog; a successful check also refreshes it.
 * @param options.picker - the normalized picker choice.
 * @param options.standing - which models are off by default (lib/picker.js); optional.
 * @param options.imageTool - `{ available, enabled, model }`.
 * @param options.versions - `{ plugin, dsh, node, platform }`; `dsh` may be unknown.
 * @param options.range - the DSH versions package.json declares.
 */
export async function diagnose({ site, key, catalog, picker, standing, imageTool, versions, range, signal, now = Date.now }) {
  const checks = [];
  const add = (id, status, code, data = {}) => checks.push({ id, status, code, data });
  const request = () => catalog.request(site, key.value, signal);
  const clean = (value) => {
    let out = redact(value, key.value);
    for (const secret of Object.values(site.headers)) if (String(secret).length >= 4) out = out.split(String(secret)).join('<redacted>');
    return out.split(site.baseURL).join(originOf(site.baseURL));
  };
  const started = now();

  const bounds = rangeBounds(range);
  add('dsh', !versions.dsh ? 'warn' : inRange(versions.dsh, range) ? 'ok' : 'fail', !versions.dsh ? 'UNKNOWN' : inRange(versions.dsh, range) ? 'OK' : 'UNSUPPORTED', { version: versions.dsh, ...bounds });

  // One read tells two things apart: whether the site answers, and whether it takes the key.
  let failure;
  const asked = now();
  try { await fetchJson(`${site.baseURL}/v1/models`, request()); } catch (error) { failure = error; }
  const origin = originOf(site.baseURL);
  const answered = !failure || failure.code === 'AUTH' || failure.code === 'RATE_LIMIT';
  add('site', answered ? 'ok' : 'fail', answered ? 'OK' : failure.code ?? 'HTTP', {
    origin, ms: now() - asked, ...(answered ? {} : { status: failure.status, message: clean(failure.message) }),
  });

  const mgk = key.value?.startsWith('mgk_');
  if (!key.value) add('key', 'fail', key.code ?? 'MISSING_CREDENTIAL');
  else if (failure?.code === 'AUTH') add('key', 'fail', mgk ? 'REJECTED' : 'NOT_MODELGO', { status: failure.status, source: key.source });
  else if (failure) add('key', 'skip', 'UNVERIFIED', { source: key.source });
  else add('key', 'ok', 'OK', { source: key.source });

  const usable = key.value && !failure;
  let entries;
  if (usable) {
    try { ({ entries } = await catalog.get(site, key.value, { signal, force: true })); } catch (error) {
      add('models', 'fail', 'UNREADABLE', { message: clean(error.message) });
    }
  } else add('models', 'skip', 'NEEDS_KEY');

  const chat = (entries ?? []).filter(isChatModel);
  if (entries) {
    const listed = new Set(entries.map((e) => e.id));
    const offered = site.models.length ? site.models.map((m) => m.id) : chat.map((e) => e.id);
    const shown = offered.filter((id) => isShown(picker, id, standing));
    const missing = site.models.filter((m) => !listed.has(m.id)).map((m) => m.id);
    const data = { listed: entries.length, chat: chat.length, shown: shown.length, pinned: site.models.length, missing };
    if (!offered.length) add('models', 'fail', 'NONE', data);
    else if (!shown.length) add('models', 'warn', 'ALL_HIDDEN', data);
    else if (missing.length) add('models', 'warn', 'PINNED_MISSING', data);
    else add('models', 'ok', 'OK', data);
  }

  if (!chat.length) add('protocols', 'skip', 'NEEDS_MODELS');
  else {
    const candidates = entries.filter(mayBeChatModel);
    const unread = candidates.filter((e) => !e.protocols).map((e) => e.id);
    const count = (code) => chat.filter((e) => e.protocols?.includes(code)).length;
    const data = {
      chatCompletions: count('openai_chat_completions'), messages: count('anthropic_messages'), responses: count('openai_responses'),
      unsupported: candidates.length - chat.length, unread,
    };
    // Answers are remembered for a day, so one is asked again now.
    const probe = (chat.find((e) => isShown(picker, e.id, standing)) ?? chat[0]).id;
    try {
      const codes = parseEndpoints(await fetchJson(endpointsUrl(site.baseURL, probe), request()));
      add('protocols', unread.length ? 'warn' : 'ok', unread.length ? 'SOME_UNREAD' : 'OK', { ...data, probe, codes });
    } catch (error) {
      add('protocols', 'fail', 'UNREADABLE', { ...data, probe, message: clean(error.message) });
    }
  }

  if (imageTool.available) {
    if (!imageTool.enabled) add('image', 'off', 'OFF');
    else if (!imageTool.model) add('image', 'warn', 'NO_MODEL');
    else if (!usable) add('image', 'skip', 'NEEDS_KEY', { model: imageTool.model });
    else {
      try {
        const { models, unread } = await catalog.imageModels(site, key.value, { signal });
        const found = models.find((m) => m.id === imageTool.model);
        add('image', found ? 'ok' : 'fail', found ? 'OK' : unread ? 'UNREADABLE' : 'MODEL_GONE', { model: imageTool.model, protocol: found?.protocol });
      } catch (error) {
        add('image', 'fail', 'UNREADABLE', { model: imageTool.model, message: clean(error.message) });
      }
    }
  }
  return { checks, text: clean(report({ checks, versions, site, at: new Date(started).toISOString() })) };
}

function report({ checks, versions, site, at }) {
  const lines = [
    'ModelGo plugin self-check',
    `time: ${at}`,
    `plugin: ${versions.plugin}`,
    `dsh: ${versions.dsh ?? 'unknown'}`,
    `node: ${versions.node}`,
    `platform: ${versions.platform}`,
    `custom headers: ${Object.keys(site.headers).length}`,
  ];
  for (const { id, status, code, data } of checks) {
    const facts = Object.entries(data)
      .filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length))
      .map(([name, value]) => `${name}=${Array.isArray(value) ? `${value.slice(0, 10).join(',')}${value.length > 10 ? `,+${value.length - 10}` : ''}` : value}`);
    lines.push(`[${status}] ${id} ${code}${facts.length ? ` ${facts.join(' ')}` : ''}`);
  }
  return lines.join('\n');
}
