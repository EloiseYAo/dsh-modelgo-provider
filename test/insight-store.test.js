/** Reading every session's log behind the page (lib/insight-store.js, lib/insight-job.js), and the page's own calls for it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG, startMockGateway } from '../scripts/mock-gateway.mjs';
import { Log, random, randomLog, storage } from './support/session-log.js';
import { InsightStore, Reader } from '../lib/insight-store.js';
import { TEAM_CHARS, summarizeInsight } from '../lib/insight-summary.js';
import { UsageLog } from '../lib/usage.js';

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-insight-store-'));
process.env.DSH_HOME = path.join(top, 'home');
delete process.env.MODELGO_API_KEY;
const { startPlugin } = await import('./support/host.js');
test.after(() => fs.rmSync(top, { recursive: true, force: true }));

const NOW = Date.now();
let n = 0;
const inline = () => Object.assign(new Reader(), { here: true });
function setUp({ version, reader = inline(), ...options } = {}) {
  const root = path.join(top, `t${(n += 1)}`);
  const host = storage(path.join(root, 'sessions'), { version });
  const errors = [];
  const store = new InsightStore({ dir: path.join(root, 'insight'), persistence: () => host, listMs: 0, onError: (e) => errors.push(e), reader, ...options });
  return { root, host, store, errors, dir: path.join(root, 'insight') };
}
const poll = async (done, what) => { for (let k = 0; k < 1000; k += 1) { const value = await done(); if (value) return value; await new Promise((r) => setTimeout(r, 5)); } throw new Error(`waited too long: ${what}`); };
// Asked once: the folder may be going away at this moment.
const filesIn = (dir) => { try { return fs.readdirSync(dir); } catch (error) { if (error.code === 'ENOENT') return []; throw error; } };
const read = async (store) => { await store.refresh({ force: true }); await store.settled(); return summarizeInsight(store.sessions(), { range: 'all', now: NOW }); };
// By today's clock: a time still to come is not believed (`npm run test:clock` sets the clock back).
const recent = (rnd) => NOW - 5 * 86_400_000 + rnd.int(3 * 86_400_000);
const logs = (count, seed = 7) => { const rnd = random(seed); return Array.from({ length: count }, (_, k) => randomLog(rnd, `s-${k}`, { at: recent(rnd) })); };
const spyRuns = (store) => { const ran = []; const run = store.reader.run.bind(store.reader); store.reader.run = (job, how) => { ran.push(job.id); return run(job, how); }; return ran; };

test('the same figures from the worker thread, from this thread, and through the host\'s own storage (DSH 0.2.1)', async () => {
  const made = logs(12);
  const seen = [];
  for (const options of [{ reader: new Reader() }, {}, { version: '0.2.1' }]) {
    const { host, store, errors } = setUp(options);
    made.forEach(({ log }, k) => host.put(log, { raw: k % 3 === 0 }));
    seen.push(await read(store));
    assert.deepEqual(errors, []);
    assert.equal(host.asked.open, options.version ? 12 : 0);
    assert.deepEqual(store.progress(), { running: false, total: 12, done: 12, sessions: 12, read: 12, failed: 0, large: 0, bad: 0 });
    store.close();
  }
  assert.equal(seen[0].total.tokens, made.reduce((sum, { truth }) => sum + truth.tokens, 0));
  assert.deepEqual(seen[1], seen[0]);
  assert.deepEqual(seen[2], seen[0]);
});

test('refresh answers before the reading is done, and what is read shows as it comes', async () => {
  const { host, store } = setUp();
  for (const { log } of logs(5)) host.put(log);
  await store.refresh();
  assert.equal(store.progress().running, true);
  assert.ok(store.sessions().length < 5);
  await store.settled();
  assert.equal(store.sessions().length, 5);
});

test('only changed logs are read again, from where reading stopped; a restart reads none', async () => {
  const { host, store, dir } = setUp();
  const made = logs(6);
  for (const { log } of made) host.put(log);
  await read(store);
  const ran = spyRuns(store);
  await read(store);
  assert.deepEqual(ran, []);
  const { log } = made[2];
  const before = store.kept.get(log.id).key.offset;
  log.begin().reply({ usage: { inputTokens: 7, outputTokens: 5 } }).end();
  // DSH appends: the file stays the same one.
  const file = store.listed.get(log.id).file;
  const kept = fs.readFileSync(file);
  const tail = log.bytes({ head: false, events: log.events.slice(log.events.findLastIndex((e) => e.type === 'turn/start')) });
  fs.writeFileSync(file, Buffer.concat([kept, tail]));
  const s = await read(store);
  assert.deepEqual(ran, [log.id]);
  assert.ok(store.kept.get(log.id).key.offset > before);
  assert.equal(s.total.tokens, made.reduce((sum, { truth }) => sum + truth.tokens, 12));
  const again = new InsightStore({ dir, persistence: () => host, reader: inline() });
  const ran2 = spyRuns(again);
  assert.equal((await read(again)).total.tokens, s.total.tokens);
  assert.deepEqual(ran2, []);
});

test('the kept files hold no message text, no command, no key, and only this user can read them', async () => {
  const { host, store, dir } = setUp();
  const log = new Log('secret', { cwd: '/work/shop' });
  log.begin('please use sk-SECRETKEY for /private/note.txt').reply({ text: 'ANSWER text', thinking: 'THOUGHT text', tools: [['bash', { command: 'curl -H "Authorization: SECRETKEY" http://x' }, 5, 'OUTPUT text'], ['read', { file_path: '/private/note.txt' }]] }).end();
  host.put(log);
  await read(store);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  const text = fs.readFileSync(path.join(dir, files[0]), 'utf8');
  for (const word of ['SECRETKEY', 'ANSWER', 'THOUGHT', 'OUTPUT', 'please', 'note.txt', 'Authorization']) assert.ok(!text.includes(word), word);
  assert.ok(text.includes('"curl"'));
  assert.equal(fs.statSync(path.join(dir, files[0])).mode & 0o777, 0o600);
  // The session's own lists are read for the page and stay in memory.
  const one = await store.session('secret');
  assert.ok(one.lists.files.some((f) => JSON.stringify(f).includes('/private/note.txt')));
  // A command is shown as it was run; what was said and what came back only when they are opened.
  assert.match(one.lists.commands[0].cmd, /SECRETKEY/);
  assert.doesNotMatch(JSON.stringify(one.lists.nodes), /SECRETKEY|please/);
  assert.doesNotMatch(JSON.stringify(one.lists), /THOUGHT|OUTPUT/);
  const [said, answer, output] = ['user/message', 'assistant/message', 'tool/result'].map((type) => log.events.find((e) => e.type === type).seq);
  const { texts } = await store.texts('secret', { seqs: [said, answer, output, 9999] });
  assert.deepEqual(Object.keys(texts).map(Number), [said, answer, output]);
  assert.match(texts[said].blocks[0].text, /^please use sk-SECRETKEY/);
  assert.deepEqual(texts[answer].blocks.map((block) => block.type), ['reasoning', 'text', 'call', 'call']);
  assert.equal(texts[output].blocks[0].text, 'OUTPUT text');
  assert.equal((await store.texts('secret', { last: true })).texts.last, 'please use sk-SECRETKEY for /private/note.txt');
  assert.deepEqual(fs.readdirSync(dir), files);
  assert.equal(fs.readFileSync(path.join(dir, files[0]), 'utf8'), text);
  assert.equal(await store.session('nobody'), undefined);
});

test('text read while Insight is turned off or cleared is handed to nobody and not remembered', async () => {
  for (const version of ['0.3.0', '0.2.1']) for (const ask of [(store) => store.texts('t', { last: true }), (store) => store.texts('t', { seqs: [1] }), (store) => store.session('t')]) {
    const { host, store } = setUp({ version });
    const log = new Log('t');
    log.begin('WORDS').reply({ tools: [['bash', { command: 'WORDS' }]] }).end();
    host.put(log);
    await read(store);
    assert.match(JSON.stringify(await ask(store)), /WORDS/, version);
    store.lists.clear(); store.said.clear();
    const asked = ask(store).catch((error) => (error.code === 'STOPPED' ? undefined : Promise.reject(error)));
    await store.clear();
    assert.equal(await asked, undefined, version);
    assert.deepEqual([store.said.size, store.lists.size], [0, 0]);
    assert.equal(await store.texts('t', { last: true }), undefined);
  }
});

test('what cannot be read is counted and left alone until it changes', async () => {
  const { host, store, errors } = setUp({ version: '0.2.1', hostMax: 5000 });
  const [small, big, broken] = [new Log('small'), new Log('big'), new Log('broken')];
  small.begin().reply().end();
  for (let k = 0; k < 400; k += 1) big.begin(`${k} ${Math.random()}`).reply().end();
  broken.begin().reply().end();
  for (const log of [small, big, broken]) host.put(log);
  const open = host.open.bind(host);
  host.open = (id, how) => { if (id === 'broken') throw Object.assign(new Error('/secret/path is damaged'), { code: 'DAMAGED' }); return open(id, how); };
  await read(store);
  const p = store.progress();
  assert.deepEqual([p.read, p.large, p.failed], [1, 1, 1]);
  assert.equal(errors.length, 1);
  assert.ok(!errors[0].message.includes('/secret'));
  const asked = host.asked.open;
  await read(store);
  assert.equal(host.asked.open, asked);
  // Replaced by one that can be read.
  host.open = open;
  broken.begin().reply().end(); host.put(broken);
  await read(store);
  assert.deepEqual([store.progress().read, store.progress().failed], [2, 0]);
});

test('a deleted session goes from the figures and from the disk; one in another profile\'s folder only from the figures', async () => {
  const { host, store, dir } = setUp();
  const made = logs(3);
  const files = made.map(({ log }) => host.put(log));
  await read(store);
  fs.rmSync(files[0]);
  const list = host.list.bind(host);
  host.list = async () => (await list()).filter((s) => s.header.id !== 's-1');
  await read(store);
  assert.deepEqual(store.sessions().map((s) => s.id), ['s-2']);
  assert.equal(fs.readdirSync(dir).length, 2);
});

test('clear deletes every kept file, also while logs are being read; the next look reads again', async () => {
  const { host, store, dir } = setUp({ reader: new Reader() });
  for (const { log } of logs(30)) host.put(log);
  await store.refresh();
  await store.clear();
  assert.equal(fs.existsSync(dir), false);
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(store.sessions(), []);
  await read(store);
  assert.equal(store.sessions().length, 30);
  store.close();
});

test('cleared from another process while logs are read: the reading stops and leaves nothing; it starts again when the user looks, not by itself', async () => {
  const root = path.join(top, 'two');
  const host = storage(path.join(root, 'sessions'));
  for (const { log } of logs(60)) host.put(log);
  const make = () => new InsightStore({ dir: path.join(root, 'insight'), persistence: () => host, listMs: 0 });
  for (const off of [false, true]) {
    const [a, b] = [make(), make()];
    try {
      await b.refresh();
      await poll(() => b.sessions().length > 2, 'a few logs');
      await a.refresh();
      await a.clear({ off });
      await b.settled();
      assert.ok(b.scan.done < 60);
      assert.deepEqual(filesIn(b.dir), [], `off: ${off}`);
      assert.deepEqual(b.sessions(), []);
      assert.equal(b.halted, true);
      assert.equal(b.opened(), !off);
      await b.refresh({ poll: true });
      await b.settled();
      assert.deepEqual([b.sessions().length, filesIn(b.dir)], [0, []]);
      await read(b);
      assert.deepEqual([b.sessions().length, filesIn(b.dir).length, b.halted], [60, 60, false]);
      // Cleared once more while nobody reads: what b holds in memory is not shown when it is opened next.
      await a.clear({ off });
      host.asked.list = 0;
      await b.refresh({ force: true });
      assert.ok(b.sessions().length < 60);
      await b.settled();
      assert.equal(b.sessions().length, 60);
      await b.clear({ off: true });
    } finally { a.close(); b.close(); }
  }
});

test('cleared from another process at the very end of a log: its summary is taken back', async () => {
  const { host, store, dir } = setUp();
  host.put(logs(1)[0].log);
  const other = new InsightStore({ dir, persistence: () => host, reader: inline() });
  const run = store.reader.run.bind(store.reader);
  let written;
  store.reader.run = async (job) => { await other.clear({ off: true }); const done = await run(job); written = filesIn(dir).length; return done; };
  await read(store);
  assert.deepEqual([written, filesIn(dir), store.sessions(), store.halted, store.opened()], [1, [], [], true, false]);
});

test('files left by a process that was stopped while Insight was turned off are not taken up', async () => {
  const { host, store, dir } = setUp();
  host.put(logs(1)[0].log);
  await read(store);
  const [name] = filesIn(dir);
  const text = fs.readFileSync(path.join(dir, name));
  await store.clear({ off: true });
  assert.equal(store.opened(), false);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, `${'0'.repeat(32)}.json`), text);
  await read(store);
  assert.deepEqual(filesIn(dir), [name]);
});

test('a log replaced by another file at the same place is read from its start', async () => {
  const { host, store } = setUp();
  const [first, second] = [new Log('same'), new Log('same')];
  first.begin().reply({ usage: { inputTokens: 11, outputTokens: 0 } }).end();
  for (let k = 0; k < 40; k += 1) second.begin(`${k}`).reply({ usage: { inputTokens: 100, outputTokens: 0 } }).end();
  const file = host.put(first, { raw: true });
  assert.equal((await read(store)).total.tokens, 11);
  // Longer than the first, and a different file under the same name.
  const bytes = second.bytes({ raw: true });
  fs.writeFileSync(`${file}.new`, bytes);
  fs.renameSync(`${file}.new`, file);
  assert.equal((await read(store)).total.tokens, 4000);
});

test('a kept file that is whole but holds nonsense is read again from the log, and never fails the page', async () => {
  const { host, store, dir, errors } = setUp();
  const [{ log, truth }] = logs(1);
  host.put(log);
  await read(store);
  store.close();
  const file = path.join(dir, filesIn(dir)[0]);
  const [head, rest] = fs.readFileSync(file, 'utf8').split('\n');
  const hour = (sum) => Object.keys(sum.hours)[0];
  const day = (sum) => Object.values(sum.days)[0];
  const spoil = {
    'a key that is no JSON': (sum) => { sum.hours.x = sum.hours[hour(sum)]; }, 'a key of another shape': (sum) => { sum.hours['[1]'] = sum.hours[hour(sum)]; }, 'an hour from long ago': (sum) => { sum.hours['[-1e14,"p","m"]'] = sum.hours[hour(sum)]; }, 'an hour that is null': (sum) => { sum.hours[hour(sum)] = null; },
    'tokens as text': (sum) => { sum.hours[hour(sum)].i = 'many'; }, 'an unknown class': (sum) => { sum.hours[hour(sum)].parts.zz = 5; }, 'an unknown reason': (sum) => { sum.hours[hour(sum)].none = { zz: 1 }; }, 'money without numbers': (sum) => { sum.hours[hour(sum)].money = { USD: {} }; },
    'a day of nothing': (sum) => { sum.days['2026-12-01'] = {}; }, 'a day without its time': (sum) => { delete day(sum).time; }, 'a tool without counts': (sum) => { day(sum).tools.x = null; }, 'no context': (sum) => { delete sum.context; }, 'a list for a head': (sum) => { sum.head = []; },
  };
  for (const [what, change] of Object.entries(spoil)) {
    const kept = JSON.parse(head);
    change(kept.sum);
    fs.writeFileSync(file, `${JSON.stringify(kept)}\n${rest}\n`);
    const again = new InsightStore({ dir, persistence: () => host, reader: inline(), onError: (e) => errors.push(e) });
    assert.equal((await read(again)).total.tokens, truth.tokens, what);
    assert.equal(fs.readFileSync(file, 'utf8').split('\n')[0].includes('"zz"'), false);
  }
  // The second line, only needed to go on reading: spoilt, a log that grew is read from its start.
  fs.writeFileSync(file, `${head}\n${JSON.stringify({ ...JSON.parse(rest), nodes: 5, open: 'x' })}\n`);
  log.begin().reply({ usage: { inputTokens: 5, outputTokens: 0 } }).end();
  host.put(log, { raw: false });
  const again = new InsightStore({ dir, persistence: () => host, reader: inline(), onError: (e) => errors.push(e) });
  assert.equal((await read(again)).total.tokens, truth.tokens + 5);
  assert.deepEqual(errors, []);
});

test('a key in a command is neither in the kept file nor in any figure of it', async () => {
  const { host, store, dir } = setUp();
  const log = new Log('keys');
  const commands = ['export KEY=$(cat <<EOF\nHEREDOCSECRET\nEOF\n)', 'export TOKEN=abc \\\n sk-live-51Habcdef', "export KEY=\"it's; hunterkey ; that's\"", 'KEY=$(cat <<EOF\nhunterkey\nEOF\n) curl x', 'sudo -p hunterkey', 'sk-live-51Habcdef'];
  log.use('openai', 'gpt-5').begin().reply({ tools: commands.map((command) => ['bash', { command }]) }).end();
  host.put(log);
  await read(store);
  const all = [fs.readFileSync(path.join(dir, filesIn(dir)[0]), 'utf8'), JSON.stringify((await store.session('keys')).sum), JSON.stringify(summarizeInsight(store.sessions(), { range: 'all', now: NOW }))];
  for (const text of all) for (const word of ['HEREDOCSECRET', 'sk-live', '51Habcdef', 'hunterkey']) assert.ok(!text.includes(word), word);
});

test('a worker that hangs is stopped and the log left out; no worker at all reads here', async () => {
  let stopped = 0;
  class Hung { on() {} unref() {} postMessage() {} terminate() { stopped += 1; } }
  const { host, store, errors } = setUp({ reader: new Reader({ Worker: Hung, stuckMs: 20 }) });
  host.put(logs(1)[0].log);
  await read(store);
  assert.deepEqual([stopped, store.progress().failed, errors[0].code], [1, 1, 'SLOW']);
  class None { constructor() { throw new Error('no threads'); } }
  const other = setUp({ reader: new Reader({ Worker: None }) });
  other.host.put(logs(1)[0].log);
  await read(other.store);
  assert.equal(other.store.sessions().length, 1);
});

test('a log longer than its turn goes on after the others, and ends complete', async () => {
  const { host, store } = setUp({ turnMs: 1 });
  const rnd = random(5);
  const made = Array.from({ length: 3 }, (_, k) => randomLog(rnd, `long-${k}`, { at: recent(rnd) }));
  for (const { log } of made) { while (log.events.length < 12_000) log.begin('x'.repeat(200)).reply({ usage: null }).end(); host.put(log, { raw: true }); }
  const ran = spyRuns(store);
  const s = await read(store);
  assert.ok(ran.length > 3, `${ran.length} turns`);
  assert.equal(s.total.tokens, made.reduce((sum, { truth }) => sum + truth.tokens, 0));
  assert.deepEqual([store.progress().done, store.progress().total], [3, 3]);
});

test('a host without session storage, or one that fails to list, says so', async () => {
  const { store } = setUp();
  store.persistence = () => undefined;
  await store.refresh();
  assert.equal(store.progress().problem, 'UNSUPPORTED');
  store.persistence = () => ({ list: async () => { throw new Error('locked'); }, open() {} });
  await store.refresh({ force: true });
  assert.equal(store.progress().problem, 'LIST');
});

test('the page: nothing is read before the tab asks; then sessions, one session, clearing, and the switch', async () => {
  const host = storage(path.join(top, 'page'));
  const made = logs(4, 11);
  for (const { log } of made) host.put(log);
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  const dir = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider', 'insight');
  try {
    await plugin.call('usage').catch(() => {});
    assert.equal(host.asked.list, 0);
    let answer;
    for (let k = 0; k < 400; k += 1) { answer = (await plugin.call('insight', { range: 'all' })).data ?? (await plugin.call('insight', { range: 'all' })).value; if (answer?.progress && !answer.progress.running) break; await new Promise((done) => setTimeout(done, 10)); }
    assert.equal(answer.total.tokens, made.reduce((sum, { truth }) => sum + truth.tokens, 0));
    assert.equal(answer.sessions.length, 4);
    const pick = (r) => r.data ?? r.value;
    const one = pick(await plugin.call('insightSession', { sessionId: 's-1' }));
    assert.equal(one.found, true);
    assert.equal(one.total.tokens, made[1].truth.tokens);
    assert.equal(pick(await plugin.call('insightSession', { sessionId: 'x' })).found, false);
    const user = made[1].log.events.find((e) => e.type === 'user/message');
    const words = pick(await plugin.call('insightText', { sessionId: 's-1', seqs: [user.seq] }));
    assert.deepEqual([words.found, words.texts[user.seq].blocks[0].text], [true, user.data.content[0].text]);
    assert.equal(pick(await plugin.call('insightText', { sessionId: 'x', seqs: [1] })).found, false);
    assert.deepEqual(Object.keys(pick(await plugin.call('insightText', { last: true, sessionIds: ['s-1', 'x', 7] })).said), ['s-1']);
    for (const bad of [{}, { sessionId: 's-1' }, { seqs: [1] }]) assert.equal((await plugin.call('insightText', bad)).ok, false);
    const team = pick(await plugin.call('insightTeam', { sessionId: 's-1' }));
    assert.deepEqual([team.found, team.top, team.members.length, team.members[0].tokens], [true, 's-1', 1, made[1].truth.tokens]);
    assert.equal(pick(await plugin.call('insightTeam', { sessionId: 'x' })).found, false);
    assert.equal(fs.readdirSync(dir).length, 4);
    assert.deepEqual(pick(await plugin.call('insightClear')), { cleared: true });
    assert.equal(fs.existsSync(dir), false);
    assert.deepEqual(pick(await plugin.call('setInsight', { enabled: false })), { cleared: true });
    assert.deepEqual(plugin.writes.at(-1).ops, [{ op: 'set', path: ['insight', 'enabled'], value: false }]);
    plugin.configure({ insight: { enabled: false }, pricing: { enabled: false } });
    const lists = host.asked.list;
    // Kept by another profile since: looking at a tab that is off takes nothing from it.
    await poll(() => !fs.existsSync(dir), 'the folder to go');
    await new Promise((done) => setTimeout(done, 50));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'theirs.json'), 'x');
    assert.deepEqual(pick(await plugin.call('insight')), { available: true, enabled: false, writable: true });
    for (const [name, payload] of [['insightSession', { sessionId: 's-1' }], ['insightTeam', { sessionId: 's-1' }], ['insightText', { sessionId: 's-1', seqs: [1] }], ['insightText', { last: true, sessionIds: ['s-1'] }]]) assert.deepEqual(pick(await plugin.call(name, payload)), { found: false, enabled: false }, name);
    assert.equal(host.asked.list, lists);
    assert.deepEqual(filesIn(dir), ['theirs.json']);
  } finally { await plugin.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a profile that starts with Insight off deletes nothing of another that has it on; turned off while it runs, it does', async () => {
  const data = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');
  const kept = () => filesIn(data).filter((name) => name.startsWith('insight')).sort();
  const all = ['insight', 'insight-prices.json', 'insight-state.json'];
  const host = storage(path.join(top, 'profiles'));
  for (const { log } of logs(3)) host.put(log);
  const start = (enabled) => startPlugin({ config: { pricing: { enabled: false }, insight: { enabled } }, extra: { sessionPersistence: host } });
  const ask = async (plugin) => (await plugin.call('insight', { range: 'all' })).value;
  const wait = () => new Promise((done) => setTimeout(done, 100));
  const a = start(true);
  let b;
  try {
    await poll(async () => { const { progress } = await ask(a); return !progress.running && progress.read === 3; }, 'the sessions');
    fs.writeFileSync(path.join(data, 'insight-prices.json'), '{"format":1,"readings":[]}');
    b = start(false);
    await wait();
    assert.deepEqual([kept(), filesIn(path.join(data, 'insight')).length], [all, 3], 'started');
    assert.equal((await ask(b)).enabled, false);
    b.configure({ insight: { enabled: false }, pricing: { enabled: false }, catalogTtlMs: 60_000 });
    await wait();
    assert.deepEqual([kept(), filesIn(path.join(data, 'insight')).length], [all, 3], 'its tab opened, and something else configured');
    const still = await ask(a);
    assert.deepEqual([still.sessions.length, still.cleared], [3, undefined]);

    b.configure({ insight: { enabled: true }, pricing: { enabled: false } });
    b.configure({ insight: { enabled: false }, pricing: { enabled: false } });
    await poll(() => !kept().length, 'the files to go');
  } finally { await b?.dispose(); await a.dispose(); }
});

test('what a process that is gone left half written is deleted at the next look; a living one\'s stays', async () => {
  const { host, store, dir } = setUp();
  host.put(logs(1)[0].log);
  await read(store);
  const name = filesIn(dir)[0];
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const mine = [`${name}.${process.pid}.tmp`, `${name}.${process.ppid}.tmp`, `notes.${gone}.tmp`];
  for (const each of [`${name}.${gone}.tmp`, ...mine]) fs.writeFileSync(path.join(dir, each), 'half');
  const again = new InsightStore({ dir, persistence: () => host, reader: inline() });
  await read(again);
  assert.deepEqual(filesIn(dir).sort(), [name, ...mine].sort());
  assert.equal(again.sessions().length, 1);
});

test('turned off by the page, or in the configuration while logs are read: the reading stops, and files, marker and prices go', async () => {
  const data = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');
  const dir = path.join(data, 'insight');
  const [state, prices] = ['insight-state.json', 'insight-prices.json'].map((name) => path.join(data, name));
  for (const how of ['page', 'configuration']) {
    const host = storage(path.join(top, `off-${how}`));
    for (const { log } of logs(80)) host.put(log);
    const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
    try {
      await plugin.call('insight', { range: 'all' });
      await poll(() => filesIn(dir).length > 2, 'a few files');
      assert.ok(filesIn(dir).length < 80);
      fs.writeFileSync(prices, '{}');
      assert.ok(fs.existsSync(state));
      if (how === 'page') assert.deepEqual((await plugin.call('setInsight', { enabled: false })).value, { cleared: true });
      else { plugin.configure({ insight: { enabled: false }, pricing: { enabled: false } }); await poll(() => !fs.existsSync(dir) && !fs.existsSync(state), 'the files to go'); }
      assert.deepEqual([filesIn(dir).length, fs.existsSync(state), fs.existsSync(prices)], [0, false, false], how);
      await new Promise((done) => setTimeout(done, 150));
      assert.deepEqual([filesIn(dir).length, fs.existsSync(state), fs.existsSync(prices)], [0, false, false], how);
      assert.deepEqual(plugin.warnings, []);
    } finally { await plugin.dispose(); }
  }
});

test('a call through ModelGo\'s gateway under a name of the user\'s own, and one to a local server, are told by the address DSH has for them', async () => {
  const host = storage(path.join(top, 'routes'));
  const log = new Log('routes');
  for (const provider of ['my-gateway', 'my-server', 'someone']) log.use(provider, 'gpt-5').begin().reply().end();
  host.put(log);
  const settings = { writable: true, mutate: async () => {}, describe: () => [{ ns: 'pi', value: { providers: { 'my-gateway': { baseURL: 'https://api.modelgo.ai/v1' }, 'my-server': { baseURL: 'http://localhost:8080/v1' } } } }] };
  const listConfigurableProviders = () => ['my-gateway', 'my-server', 'someone'].map((provider) => ({ provider, settingsNs: 'pi', settingsPath: ['providers', provider] }));
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host, settings }, llm: { listConfigurableProviders } });
  try {
    const answer = await poll(async () => { const { value } = await plugin.call('insight', { range: 'all', force: true }); return !value.progress.running && value.sessions.length ? value : undefined; }, 'the sessions');
    assert.deepEqual([answer.total.calls, answer.elsewhere.calls, answer.elsewhere.none.local], [3, 2, 1]);
    assert.deepEqual(answer.providers.filter((p) => p.modelgo).map((p) => p.provider), ['my-gateway']);
    const one = (await plugin.call('insightSession', { sessionId: 'routes' })).value;
    assert.deepEqual([one.elsewhere.calls, one.elsewhere.none.local], [2, 1]);
  } finally { await plugin.dispose(); }
});

test('an answer that says the reading is done has every session, also when the last one is read while the answer is put together', async (t) => {
  const host = storage(path.join(top, 'meanwhile'));
  const made = logs(4, 12);
  for (const { log } of made) host.put(log);
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  let store;
  const { refresh } = InsightStore.prototype;
  t.mock.method(InsightStore.prototype, 'refresh', function look(...args) { store = this; return refresh.apply(this, args); });
  const { rows } = UsageLog.prototype;
  // The usage record takes as long as all the logs do.
  t.mock.method(UsageLog.prototype, 'rows', async function slow() { const list = await rows.call(this); await store?.settled(); return list; });
  try {
    const answer = (await plugin.call('insight', { range: 'all' })).value;
    assert.equal(answer.progress.running, false);
    assert.equal(answer.progress.read, 4);
    assert.equal(answer.sessions.length, 4);
    assert.equal(answer.total.tokens, made.reduce((sum, { truth }) => sum + truth.tokens, 0));
  } finally { await plugin.dispose(); }
});

test('from the price catalog to the page: what a call elsewhere would have cost here, with nothing but the catalog asked', async () => {
  const item = { ...structuredClone(CATALOG[0]), id: 'cat-opus', model_id: 'claude-opus-5.5', name: 'claude-opus-5.5', pricing: { ...CATALOG[0].pricing, input_per_1m: '2', output_per_1m: '10', cache_read_per_1m: '0.2' }, promotion: { original_input_per_1m: '4', original_output_per_1m: '20', original_cache_read_per_1m: '0.4' } };
  const mock = await startMockGateway({ catalog: [...CATALOG, item] });
  const host = storage(path.join(top, 'priced'));
  const data = path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');
  fs.rmSync(data, { recursive: true, force: true });
  const plugin = startPlugin({ config: { sites: { modelgo: { baseURL: mock.origin } } }, extra: { sessionPersistence: host } });
  const ask = async () => (await plugin.call('insight', { range: 'all', force: true })).value;
  const until = async (done) => { for (let k = 0; k < 500; k += 1) { const value = await done(); if (value) return value; await new Promise((r) => setTimeout(r, 10)); } throw new Error('waited too long'); };
  try {
    await until(async () => { await plugin.call('pricing'); return fs.existsSync(path.join(data, 'insight-prices.json')); });
    const log = new Log('else', { at: Date.now() + 5 });
    log.use('anthropic', 'claude-opus-5-5').begin().reply({ usage: { inputTokens: 1e6, outputTokens: 1e5 } }).end().use('someone', 'unknown-model').begin().reply().end();
    host.put(log);
    const answer = await until(async () => { const value = await ask(); return !value.progress.running && value.sessions.length ? value : undefined; });
    assert.deepEqual(answer.elsewhere.money, [{ currency: 'USD', calls: 1, official: 6, modelgo: 3, saved: 3 }]);
    assert.deepEqual(answer.elsewhere.none, { model: 1, time: 0, rule: 0, empty: 0, local: 0 });
    assert.ok(answer.pricesSince <= Date.now());
    // No key is set here, and nothing of the sessions goes out: the only requests are the public catalog's.
    assert.ok(mock.seen.every((s) => s.catalog && !s.authorization), JSON.stringify(mock.seen.map((s) => s.route)));
    assert.doesNotMatch(JSON.stringify(mock.seen), /unknown-model|anthropic/);
  } finally { await plugin.dispose(); mock.close(); }
});

test('an answer someone waits for comes even when nothing else keeps the process up; reading ahead does not keep it up', () => {
  const root = path.join(top, 'alone');
  const host = storage(root);
  const file = host.put(logs(1)[0].log);
  // In a process of its own: here the test runner's handles would hide it.
  const script = path.join(top, 'alone.mjs');
  fs.writeFileSync(script, `
import { Reader } from ${JSON.stringify(new URL('../lib/insight-store.js', import.meta.url).href)};
const reader = new Reader();
const job = { id: 's-0', file: ${JSON.stringify(file)}, kept: ${JSON.stringify(path.join(top, 'alone-kept.json'))}, readings: [], own: [], lists: process.argv[2] === 'hold' };
let said = 'ended first';
process.on('exit', () => { process.exitCode = 0; console.log(said); });
await reader.run(job, { hold: job.lists });
said = 'answered';
`);
  const run = (how) => execFileSync(process.execPath, [script, how], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  assert.equal(run('hold'), 'answered');
  assert.equal(run('ahead'), 'ended first');
});

/** A session and the agents it started, each with words of its own in its first message, a command and a message to it. */
const family = (root, kids, { version, words = (k) => `SECRET-${k}`, extra } = {}) => {
  const host = storage(root, { version });
  const ids = ['lead', ...Array.from({ length: kids }, (_, k) => `kid-${k}`)];
  for (const [k, id] of ids.entries()) {
    const log = new Log(id, { at: NOW - 3_600_000, ...(k ? { origin: 'subagent', parentSession: 'lead', delegationDepth: 1 } : {}) });
    log.begin(words(k)).reply({ tools: [['bash', { command: `echo ${words(k)}` }]] });
    extra?.(log, k);
    host.put(log.end());
  }
  return { host, ids };
};
const ready = (plugin, count) => poll(async () => { const { value } = await plugin.call('insight', { range: 'all', force: true }); return !value.progress.running && value.progress.read === count; }, 'the sessions');
const dataDir = () => path.join(process.env.DSH_HOME, 'plugin-data', 'dsh-modelgo-provider');

test('the page: cleared or turned off while words are read, none of them is handed on, and nothing is written again', async (t) => {
  const dir = path.join(dataDir(), 'insight');
  const { session, texts } = InsightStore.prototype;
  const { rows } = UsageLog.prototype;
  // What happens at the nth reading of a log: in the middle of it, or after the one before.
  let at;
  const wrap = (own) => async function read(...args) {
    if (!at || (at.left -= 1) !== 0) return own.apply(this, args);
    if (at.when === 'between') { await at.act(); return own.apply(this, args); }
    const going = own.apply(this, args);
    going.catch(() => {});
    await at.act();
    return going;
  };
  t.mock.method(InsightStore.prototype, 'session', wrap(session));
  t.mock.method(InsightStore.prototype, 'texts', wrap(texts));
  t.mock.method(UsageLog.prototype, 'rows', async function slow() { const list = await rows.call(this); if (at?.when === 'after' && at.left <= 0 && !at.done) { at.done = true; await at.act(); } return list; });
  const asks = {
    cards: ['insightText', (ids) => ({ last: true, sessionIds: ids })], text: ['insightText', () => ({ sessionId: 'lead', seqs: [1, 2, 3] })],
    team: ['insightTeam', () => ({ sessionId: 'kid-1' })], session: ['insightSession', () => ({ sessionId: 'lead' })],
  };
  const cases = [['cards', 'during', 3], ['cards', 'between', 3], ['team', 'during', 3], ['team', 'between', 3], ['text', 'during', 1], ['session', 'during', 1], ['session', 'after', 0], ['team', 'after', 0]];
  for (const version of ['0.3.0', '0.2.1']) for (const how of ['clear', 'off']) for (const [what, when, nth] of cases) {
    const name = `${version} ${how} ${what} ${when}`;
    const { host, ids } = family(path.join(top, name.replaceAll(' ', '-')), 5, { version });
    const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
    try {
      at = undefined;
      await ready(plugin, 6);
      const [method, payload] = asks[what];
      const act = async () => {
        assert.deepEqual((await plugin.call(how === 'clear' ? 'insightClear' : 'setInsight', { enabled: false })).value, { cleared: true }, name);
        if (how === 'off') plugin.configure({ insight: { enabled: false }, pricing: { enabled: false } });
      };
      at = { when, left: nth, act };
      const answer = await plugin.call(method, payload(ids));
      assert.ok(when === 'after' ? at.done : at.left <= 0, `${name}: it happened`);
      at = undefined;
      assert.doesNotMatch(answer.raw, /SECRET/, name);
      assert.deepEqual(answer.value, how === 'clear' ? { found: false, cleared: true } : { found: false, enabled: false }, name);
      // What an open page asks by itself does not start the reading again either.
      if (how === 'clear') {
        for (const [m, p] of [asks.cards, asks.text, asks.team]) assert.deepEqual((await plugin.call(m, p(ids))).value, { found: false, cleared: true }, name);
        assert.equal((await plugin.call('insight', { range: 'all', poll: true })).value.cleared, true, name);
      }
      await new Promise((done) => setTimeout(done, 30));
      assert.deepEqual(filesIn(dir), [], name);
      assert.deepEqual(plugin.warnings, [], name);
    } finally { at = undefined; await plugin.dispose(); }
  }
  // The same without a clear hands the words on, and a look by the user after one reads again.
  const { host, ids } = family(path.join(top, 'kept-words'), 5);
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  try {
    await ready(plugin, 6);
    for (const [method, payload] of Object.values(asks)) assert.match((await plugin.call(method, payload(ids))).raw, /SECRET/);
    await plugin.call('insightClear');
    await ready(plugin, 6);
    assert.equal(filesIn(dir).length, 6);
    assert.match((await plugin.call('insightTeam', { sessionId: 'lead' })).raw, /SECRET-0.*SECRET-5/);
    await plugin.call('insightClear');
  } finally { await plugin.dispose(); }
});

test('cleared in another window: the cards, texts and team this one still asks for by itself read nothing and hand nothing on', async () => {
  const dir = path.join(dataDir(), 'insight');
  for (const version of ['0.3.0', '0.2.1']) {
    const { host, ids } = family(path.join(top, `windows-${version}`), 3, { version });
    const [a, b] = [0, 1].map(() => startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } }));
    try {
      await ready(a, 4); await ready(b, 4);
      assert.match((await b.call('insightText', { last: true, sessionIds: ids })).raw, /SECRET/);
      for (const ask of [['insightText', { last: true, sessionIds: ids }], ['insightText', { sessionId: 'lead', seqs: [1] }], ['insightTeam', { sessionId: 'lead' }], ['insight', { range: 'all', poll: true }]]) {
        await ready(b, 4);
        await a.call('insightClear');
        assert.deepEqual(filesIn(dir), []);
        const { value, raw } = await b.call(...ask);
        assert.equal(value.cleared, true, ask[0]);
        assert.doesNotMatch(raw, /SECRET/);
        const { open } = host.asked;
        for (const again of [ask, ['insightText', { last: true, sessionIds: ids }]]) assert.equal((await b.call(...again)).value.cleared, true);
        await new Promise((done) => setTimeout(done, 30));
        assert.deepEqual([filesIn(dir), host.asked.open], [[], open], ask[0]);
      }
      // The user looks again: then it reads.
      await ready(b, 4);
      assert.equal(filesIn(dir).length, 4);
    } finally { await a.call('insightClear'); await a.dispose(); await b.dispose(); }
  }
});

test('a log not read to its end: no last words are made up, nothing of it is remembered, and that is said', async () => {
  for (const version of ['0.3.0', '0.2.1']) {
    const { host, store } = setUp({ version });
    const log = new Log('long');
    for (let k = 0; k < 9000; k += 1) log.begin(`${k} ${'x'.repeat(300)}`).end();
    log.begin('THE END').end();
    host.put(log, { raw: true });
    await read(store);
    const end = log.events.findLast((e) => e.type === 'user/message').seq;
    const cut = await store.texts('long', { last: true }, { ms: 0 });
    assert.deepEqual([cut.more, cut.texts.last, store.said.size], [true, undefined, 0], version);
    assert.deepEqual(await store.texts('long', { seqs: [end] }, { ms: 0 }), { texts: {}, more: true }, version);
    assert.equal((await store.texts('long', { seqs: [1] }, { ms: 0 })).more, false, 'found before the time was up');
    assert.deepEqual([(await store.session('long', { ms: 0 })).more, store.lists.size], [true, 0], version);
    assert.deepEqual(await store.lastSaid(['long'], { ms: 0 }), { said: {}, more: true });
    assert.deepEqual((await store.lastSaid(['long'], { ms: 1 })).said.long?.last, undefined);
    assert.equal((await store.lastSaid(['long'])).said.long.last, 'THE END');
    assert.equal((await store.session('long')).more ?? false, false);
  }
});

test('DSH restarted under an open page: text and team are not said to be gone, nothing is read; opened again, they are there', async () => {
  const { host, ids } = family(path.join(top, 'restarted'), 2);
  const before = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  await ready(before, 3);
  await before.dispose();
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  try {
    const { open } = host.asked;
    const asks = [['insightText', { sessionId: 'lead', seqs: [1] }], ['insightText', { last: true, sessionIds: ids }], ['insightTeam', { sessionId: 'lead' }]];
    for (const ask of asks) assert.deepEqual((await plugin.call(...ask)).value, { found: false, unopened: true }, ask[0]);
    assert.equal(host.asked.open, open);
    // The page's own Refresh, of one session.
    assert.equal((await plugin.call('insightSession', { sessionId: 'lead', force: true })).value.found, true);
    for (const ask of asks) assert.equal((await plugin.call(...ask)).value.found, true, ask[0]);
  } finally { await plugin.call('insightClear'); await plugin.dispose(); }
});

test('last words of a log that cannot be read: said of that one, the others have theirs', async () => {
  const { host, store } = setUp();
  for (const id of ['bad', 'good']) host.put(new Log(id, { at: NOW - 60_000 }).begin(`words of ${id}`).reply().end());
  await read(store);
  const { texts } = store;
  store.texts = function read(id, ...rest) { if (id === 'bad') throw new Error('EIO'); return texts.call(this, id, ...rest); };
  const { said } = await store.lastSaid(['bad', 'good']);
  assert.deepEqual([said.bad, said.good.last], [{ failed: true }, 'words of good']);
});

test('a team is read until there is enough of it: the rest have their totals, and that is said', async () => {
  const say = (log, k) => { for (let m = 0; m < 200; m += 1) log.say(`${m}${'x'.repeat(7000)}`, { kind: 'agent-message', senderSessionId: k ? 'lead' : 'kid-0' }); };
  const { host } = family(path.join(top, 'large-team'), 6, { extra: say });
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  try {
    await ready(plugin, 7);
    const { value, raw } = await plugin.call('insightTeam', { sessionId: 'lead' });
    assert.ok(raw.length < TEAM_CHARS * 1.1, String(raw.length));
    const skipped = value.members.filter((one) => one.skipped);
    assert.deepEqual([value.members.length, value.more, skipped.length > 0 && skipped.length < 6], [7, true, true]);
    assert.ok(skipped.every((one) => one.tokens > 0 && !one.talk && !one.files));
    await plugin.call('insightClear');
  } finally { await plugin.dispose(); }
});

test('a team is read for so long in all: the agents not reached by then have their totals', async (t) => {
  const { host } = family(path.join(top, 'slow-team'), 5);
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  try {
    await ready(plugin, 6);
    // Every log takes 15 s by the clock the limit is kept with.
    let ahead = 0;
    const given = [];
    const now = performance.now.bind(performance);
    t.mock.method(performance, 'now', () => now() + ahead);
    const { session } = InsightStore.prototype;
    t.mock.method(InsightStore.prototype, 'session', async function slow(id, how) { given.push(how.ms); const done = await session.call(this, id, how); ahead += 15_000; return done; });
    const { value } = await plugin.call('insightTeam', { sessionId: 'lead' });
    assert.deepEqual([value.more, value.members.map((one) => one.skipped === true)], [true, [false, false, false, true, true, true]]);
    assert.ok(given[1] === 20_000 && given[2] <= 10_000, String(given));
    await plugin.call('insightClear');
  } finally { await plugin.dispose(); }
});

test('the page went away: the host stops reading for it', async () => {
  const { host } = family(path.join(top, 'left'), 5, { version: '0.2.1' });
  const plugin = startPlugin({ config: { pricing: { enabled: false } }, extra: { sessionPersistence: host } });
  try {
    await ready(plugin, 6);
    const open = host.open.bind(host);
    for (const [name, payload] of [['insightText', { last: true, sessionIds: ['lead', 'kid-0', 'kid-1', 'kid-2'] }], ['insightTeam', { sessionId: 'lead' }]]) {
      const left = new AbortController();
      let opened = 0;
      host.open = async (...args) => { opened += 1; if (opened === 2) left.abort(); return open(...args); };
      const request = new Request('http://dsh/api', { method: 'POST', signal: left.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: `modelgo.${name}`, payload }) });
      const { result } = await (await plugin.routes.get(`/api/modelgo.${name}`).fetch(request)).json();
      assert.deepEqual([result.ok, opened], [false, 2], name);
      host.open = open;
    }
    await plugin.call('insightClear');
  } finally { await plugin.dispose(); }
  // In the thread: the log is put down in the middle, the caller has its refusal at once, and the thread takes the next.
  const log = new Log('big');
  for (let k = 0; k < 30_000; k += 1) log.begin('x'.repeat(300)).end();
  const root = path.join(top, 'left-big');
  const file = log.write(root, { raw: true });
  const reader = new Reader();
  // Nobody waits for the thread once the job is called off, so it does not keep this process up: the test does.
  const up = setInterval(() => {}, 1000);
  try {
    const job = { id: 'big', file, texts: { last: true }, budget: 60_000 };
    await reader.start();
    const heard = new Promise((done) => { reader.worker.on('message', done); });
    const left = new AbortController();
    const asked = reader.run(job, { hold: true, signal: left.signal });
    left.abort();
    await assert.rejects(asked, { name: 'AbortError' });
    assert.equal(reader.waiting.size, 0);
    assert.ok((await heard).failed);
    assert.equal((await reader.run(job, { hold: true })).texts.last, 'x'.repeat(200));
    await assert.rejects(reader.run(job, { signal: left.signal }), { name: 'AbortError' });
  } finally { clearInterval(up); await reader.stop(); }
});
