#!/usr/bin/env node
/**
 * End-to-end smoke test on the real engine, against a local mock of the
 * ModelGo gateway.
 *
 * Packs this repo, installs it into an isolated headless profile, points the
 * site at the mock, and runs one real `dsh` task per wire protocol:
 *
 *   gpt-5            → POST /v1/chat/completions
 *   claude-sonnet-5  → POST /v1/messages
 *
 * then the optional parts, each from a fresh config:
 *
 *   defaults            → no image tool in any request
 *   a hidden model      → still answers a conversation that uses it
 *   image tool on       → the tool is offered, runs, and saves the picture
 *   list prices         → read from the mock catalog without the key, kept on disk
 *   session logs        → the Insight reader, inside the host and from the files, agrees with the usage records
 *
 * This proves what unit tests cannot: the plugin loads inside the host, the
 * route registers, each request leaves on the protocol the site advertises for
 * that model, and the key is sent and never printed.
 * No real key is used and nothing reaches the network.
 *
 *   node scripts/smoke-e2e.mjs
 *   DSH_BIN="npx -y @deepseek-ai/dsh@0.2.2-rc.1" node scripts/smoke-e2e.mjs
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { summarizeInsight } from '../lib/insight-summary.js';
import { MOCK_KEY, startMockGateway } from './mock-gateway.mjs';
import { pack } from './pack.mjs';

const exec = promisify(execFile);
const [dshBin, ...dshArgs] = (process.env.DSH_BIN ?? 'dsh').split(' ');
const mock = await startMockGateway({ thinkMs: 60 });
const { origin, seen } = mock;

const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-modelgo-e2e-'));
const work = path.join(root, 'work');
await mkdir(work);
const env = { ...process.env, DSH_HOME: path.join(root, 'dsh-home'), NO_COLOR: '1', MODELGO_API_KEY: MOCK_KEY };
const dsh = (args) => exec(dshBin, [...dshArgs, ...args], { env, cwd: work, maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
const patchFile = path.join(env.DSH_HOME, 'profiles', 'headless', 'cordis.patch.yml');
const IMAGE_TOOL = 'modelgo_generate_image';
const configure = (model, { picker, imageTool } = {}) => writeFile(patchFile, [
  '- id: modelgo',
  '  config:',
  '    sites:',
  `      modelgo: ${JSON.stringify({ baseURL: origin, ...(picker ? { picker } : {}) })}`,
  ...(imageTool ? [`    imageTool: ${JSON.stringify(imageTool)}`] : []),
  '- id: agent-default-model',
  `  config: { provider: modelgo, model: ${model} }`,
  '',
].join('\n'));

/** One real task; checks what must hold for every one of them. */
const task = async (label, prompt) => {
  seen.length = 0;
  const run = await dsh(['--profile', 'headless', prompt]).catch((error) => error);
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  // A plugin that fails to link (e.g. a named import the host dropped) shows up here first.
  assert.doesNotMatch(output, /did not activate|failed to import/, `${label}: the plugin did not load.\n${output.slice(-2000)}`);
  assert.doesNotMatch(output, /mgk_smoke/, `${label}: the key value leaked into the output`);
  assert.ok(seen.every((s) => (s.download || s.catalog ? !s.authorization : s.key === MOCK_KEY)), `${label}: a request went out without the key, or a download or the price catalog got it`);
  return { stdout: run.stdout ?? '', output, calls: seen.filter((s) => s.method === 'POST') };
};

try {
  const { tarball } = await pack(root);
  await dsh(['plugin', '--profile', 'headless', 'add', '--workspace-root', tarball]);

  const cases = [
    { model: 'gpt-5', route: '/v1/chat/completions', reply: 'pong-chat' },
    { model: 'claude-sonnet-5', route: '/v1/messages', reply: 'pong-messages' },
  ];
  for (const c of cases) {
    await configure(c.model);
    const { stdout, output, calls } = await task(c.model, 'Reply with the single word ping.');
    assert.match(stdout, new RegExp(c.reply), `${c.model}: expected the mock reply.\n${output.slice(-2000)}`);
    assert.ok(calls.length > 0 && calls.every((s) => s.route === c.route && s.model === c.model),
      `${c.model}: unexpected model requests ${JSON.stringify(calls.map(({ route, model }) => ({ route, model })))}`);
    assert.ok(calls.every((s) => !s.tools.includes(IMAGE_TOOL)), `${c.model}: the image tool was offered without being switched on`);
    console.log(`ok: modelgo/${c.model} → ${c.route} (${seen.length} requests, no image tool)`);
  }

  // The price list is read inside the real host, without the key, and kept for the next start.
  const prices = JSON.parse(await readFile(path.join(env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'prices-modelgo.json'), 'utf8'));
  assert.equal(prices.prices['gpt-5']?.output, 10, 'the catalog prices were not read');
  console.log(`ok: list prices read from the catalog (${Object.keys(prices.prices).length} priced models), without the key`);

  // Each finished call is recorded for the usage page: counts and estimate, no conversation.
  const usageText = await readFile(path.join(env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'usage-modelgo.jsonl'), 'utf8');
  const usage = usageText.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  for (const c of cases) assert.ok(usage.some((row) => row.m === c.model && row.i > 0 && row.o > 0), `${c.model}: no usage record`);
  assert.ok(usage.every((row) => typeof row.s === 'string' && row.s), 'a usage record has no session id');
  assert.doesNotMatch(usageText, /pong|ping|mgk_/, 'a usage record holds conversation text or the key');
  // Timing (0.7.0): measured around the real host's stream; a normal end records no failure kind.
  assert.ok(usage.every((row) => Number.isInteger(row.d) && row.d >= 0 && (row.ft === undefined || row.ft <= row.d)), `a usage record has no timing: ${usageText}`);
  assert.ok(usage.some((row) => Number.isInteger(row.ft)), 'no record has a first-output time');
  assert.ok(usage.every((row) => row.x === undefined), 'a call that ended normally is recorded as failed');
  // Input breakdown and response phases: counts only, from the request the real host built.
  assert.ok(usage.every((row) => row.b && Object.values(row.b).every((n) => Number.isInteger(n) && n > 0)), `a usage record has no input breakdown: ${usageText}`);
  // A helper call (a session title) carries the conversation as its producer's injected context, not as the user's message.
  assert.ok(usage.every((row) => row.b.sp > 0 && (row.p || row.b.um > 0)), `the system prompt or the user's message is missing from a breakdown: ${usageText}`);
  assert.ok(usage.some((row) => row.b.td > 0), `no breakdown has tool definitions: ${usageText}`);
  assert.ok(usage.every((row) => Array.isArray(row.sg) && row.sg.length === 3 && row.sg.every(Number.isInteger)), `a usage record has no response phases: ${usageText}`);
  assert.doesNotMatch(usageText, /user wants/, 'a usage record holds the model\'s thinking');
  // The Messages reply thinks, pauses, then writes, pauses: both phases are measured inside the real host.
  assert.ok(usage.some((row) => row.m === 'claude-sonnet-5' && !row.p && row.sg[0] >= 40 && row.sg[1] >= 40), `thinking and text were not told apart: ${usageText}`);
  console.log(`ok: ${usage.length} calls recorded for the usage page (models, tokens, session ids, timing, input breakdown ${JSON.stringify(usage[0].b)}, phases ${JSON.stringify(usage.map((row) => row.sg))}; no text)`);

  await configure('gpt-5', { picker: { showNew: true, hidden: ['gpt-5'] } });
  const hidden = await task('hidden model', 'Reply with the single word ping.');
  assert.match(hidden.stdout, /pong-chat/, `a hidden model must keep answering.\n${hidden.output.slice(-2000)}`);
  console.log('ok: a model hidden from the picker still answers');

  const imagesDir = path.join(env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'images');
  for (const { model, route, files } of [
    { model: 'gpt-image-2', route: '/v1/images/generations', files: 1 },
    { model: 'doubao-seedream-5.0-pro', route: '/v1/images/generations', files: 2 },
    { model: 'unified-image-demo', route: '/v1/modelgo/images', files: 3 },
  ]) {
    await configure('gpt-5', { imageTool: { enabled: true, model } });
    const { stdout, output, calls } = await task(model, 'draw a sunset');
    assert.ok(calls.some((s) => s.tools.includes(IMAGE_TOOL)), `${model}: the image tool was not offered`);
    const images = calls.filter((s) => s.route === route);
    assert.deepEqual(images.map((s) => s.model), [model], `${model}: expected exactly one image request.\n${output.slice(-2000)}`);
    assert.match(stdout, /image-done/, `${model}: the turn did not finish.\n${output.slice(-2000)}`);
    const told = calls.at(-1).body.messages.at(-1);
    assert.match(JSON.stringify(told), /modelgo-\d{8}-\d{6}-[0-9a-f]{6}-1\.png/, `${model}: the model was not told where the picture is`);
    const saved = await readdir(imagesDir);
    assert.equal(saved.length, files, `${model}: expected ${files} saved pictures, found ${saved}`);
    assert.ok((await stat(path.join(imagesDir, saved[0]))).size > 1000);
    console.log(`ok: image tool with ${model} → ${route}, picture saved`);
  }

  await configure('gpt-5', { imageTool: { enabled: false, model: 'gpt-image-2' } });
  const off = await task('image tool off', 'draw a sunset');
  assert.ok(off.calls.every((s) => !s.tools.includes(IMAGE_TOOL) && s.route === '/v1/chat/completions'), 'switched off again, the tool must be gone');
  console.log('ok: switched off again, the tool is gone');

  // The Insight tab's reader inside the real host, over the logs this DSH wrote: through the host's storage service as this version offers it.
  const found = path.join(root, 'insight.json');
  const probe = path.join(root, 'probe.mjs');
  await writeFile(probe, `
import { writeFile } from 'node:fs/promises';
import { InsightStore } from ${JSON.stringify(new URL('../lib/insight-store.js', import.meta.url).href)};
export const name = 'insight-probe';
export const inject = ['sessionPersistence'];
export async function apply(ctx) {
  const errors = [];
  const read = async (persistence, dir) => {
    const store = new InsightStore({ dir, persistence: () => persistence, onError: (error) => errors.push(String(error?.stack ?? error)) });
    await store.refresh(); await store.settled(); store.close();
    return { sessions: store.sessions(), progress: store.progress(), files: [...store.listed.values()].filter((s) => s.file).length };
  };
  const service = ctx.sessionPersistence;
  // The same storage with its files unnamed, as DSH 0.2.1 lists it: read through the host.
  const unnamed = { list: async () => (await service.list()).map(({ location, ...snap }) => snap), open: (...args) => service.open(...args) };
  const out = { given: await read(service, ${JSON.stringify(path.join(root, 'insight-a'))}), host: await read(unnamed, ${JSON.stringify(path.join(root, 'insight-b'))}), errors };
  await writeFile(${JSON.stringify(found)}, JSON.stringify(out));
}
`);
  await writeFile(patchFile, `${await readFile(patchFile, 'utf8')}- insert:\n    - id: insight-probe\n      name: ${JSON.stringify(probe)}\n`);
  const rows = (await readFile(path.join(env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'usage-modelgo.jsonl'), 'utf8')).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  await task('insight', 'Reply with the single word ping.');
  const insight = JSON.parse(await readFile(found, 'utf8'));
  assert.deepEqual(insight.errors, []);
  // Of the calls a session made itself: a helper's (its title) is not in its log.
  const own = rows.filter((row) => !row.p);
  const tokens = (list) => list.reduce((sum, row) => sum + row.i + row.o + row.cr + row.cw, 0);
  for (const [way, { sessions, progress }] of Object.entries({ given: insight.given, host: insight.host })) {
    const ids = new Set(own.map((row) => row.s));
    const read = summarizeInsight(sessions.filter(({ id }) => ids.has(id)), { range: 'all', usage: rows.map((row) => ({ ...row, c: 1, cur: 'USD' })) });
    assert.equal(progress.failed + progress.large + progress.bad, 0, `${way}: ${JSON.stringify(progress)}`);
    assert.equal(read.total.calls, own.length, `${way}: calls`);
    assert.equal(read.total.tokens, tokens(own), `${way}: tokens`);
    assert.equal(read.parts.reduce((sum, part) => sum + part.tokens, 0), read.total.tokens, `${way}: parts`);
    // Every call finds its own record (lib/insight-cost.js): this DSH writes down the tokens and times that takes.
    assert.deepEqual([read.modelgo.unpriced, read.unmatched ?? 0], [0, rows.filter((row) => row.p && ids.has(row.s)).length], `${way}: a call without its record`);
  }
  assert.doesNotMatch(JSON.stringify(insight), /pong|sunset|single word|mgk_/, 'the Insight summary holds conversation text or the key');
  console.log(`ok: ${insight.given.sessions.length} session logs read inside the host (${insight.given.files} from their files, the rest through the host), same calls and tokens as the usage record, each call with its own record`);
} finally {
  mock.close();
  if (!process.env.KEEP_SMOKE_DIR) await rm(root, { recursive: true, force: true });
  else console.log(`kept ${root}`);
}
