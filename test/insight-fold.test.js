/** What a session's log is counted as (lib/insight-fold.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeProgram, programOf } from '../lib/insight-program.js';
import { DETAIL_MAX, Fold, TIME_PARTS, brief, spread } from '../lib/insight-fold.js';
import { TEXT_MAX, TextReader } from '../lib/insight-text.js';
import { dayOf } from '../lib/usage.js';
import { Log, random, randomLog } from './support/session-log.js';

const T0 = new Date(2026, 11, 20, 10, 15).getTime();
const fold = (log, options) => { const f = new Fold({ now: T0 + 30 * 86_400_000, ...options }); f.take(log.head); for (const event of log.events) f.take(event); return f; };
const dayIn = (f) => f.s.days[dayOf(T0)];
const total = (parts) => Object.values(parts).reduce((a, b) => a + b, 0);
const hours = (f) => Object.values(f.s.hours);

test('spread: whole numbers that add up to the total, whatever the weights', () => {
  const rnd = random(1);
  for (let k = 0; k < 2000; k += 1) {
    const weights = Object.fromEntries(Array.from({ length: rnd.int(9) }, (_, i) => [`k${i}`, rnd.pick([0, 0.1, rnd.next(), rnd.int(1e6), 1e9])]));
    const sum = rnd.pick([0, 1, 2, rnd.int(100), rnd.int(1e7)]);
    const out = spread(sum, weights, 'x');
    assert.equal(total(out), sum);
    for (const [key, n] of Object.entries(out)) assert.ok(Number.isInteger(n) && n > 0 && (key === 'x' || weights[key] > 0));
  }
  assert.deepEqual(spread(3, { a: 1, b: 1 }, 'x'), { a: 2, b: 1 });
});

test('programs: the name alone, past assignments, wrappers, shell words and cd; nothing of a value or a path', () => {
  const cases = {
    'git status': 'git', 'cd /a/b && npm test': 'npm', 'FOO=1 BAR=two node x.js': 'node', '/usr/local/bin/python3 -c "x"': 'python3', 'sudo -E apt-get install x': 'apt-get',
    'timeout 30 curl https://x': 'curl', 'export A=1; make': 'make', '# note\nls -la': 'ls', '(cd x && cargo build)': 'cargo', "'rg' foo | head": 'rg',
    'TOKEN="s3cret value" curl x': 'other', 'KEY=$(cat ~/key) run': 'other', '$CMD x': 'other', '': 'other', 'cd /x': 'other', '"my secret tool" x': 'other', './脚本.sh': 'other', 'cd "/my; secret place" && ls': 'ls', '# it; secret\nls': 'ls',
    'sudo -u postgres psql': 'psql', 'sudo -nu postgres psql': 'psql', 'sudo --user=me -- psql': 'psql', 'sudo --user me psql': 'psql', 'sudo -l': 'other', 'sudo --new-option x psql': 'other', 'env -u FOO node': 'node', 'env -i A=b npx x': 'npx', 'timeout -s KILL 5s node x': 'node', 'timeout node x': 'other',
    '>/tmp/o npm t': 'other', '2>/dev/null npm t': 'other', '> /tmp/o npm t': 'other', '&>/tmp/o npm t': 'other', '</tmp/i sort': 'other', '>"/tmp/o" npm t': 'other', 'npm>/tmp/o t': 'other', 'cd x && 2>/tmp/o npm t': 'other', 'sudo 2>/tmp/o npm t': 'other', 'if >/tmp/o npm t; then ls; fi': 'other', 'npm t >/tmp/o 2>&1': 'npm', 'A=1 npm t 2>/dev/null': 'npm',
    'nice -n 5 make': 'make', 'xargs -I {} git add {}': 'git', 'command -v git': 'command', 'time -p make': 'make',
    'for f in a b; do git add $f; done': 'git', 'if [ -f x ]; then make; fi': 'make', 'if git diff --quiet; then echo x; fi': 'git', 'while true; do curl x; done': 'curl', 'if [ -f x ]\nthen\n  pnpm i\nfi': 'pnpm', '[[ -n $a ]] && ls': 'ls', 'case $x in a) ls;; esac': 'other', 'f() { ls; }': 'other',
    'cd x 2>&1 && npm i': 'npm', 'cd ${DIR} && make': 'make', 'C:\\tools\\git.exe x': 'git.exe', 'cd C:\\dev && npm test': 'npm', 'cat <<EOF\nsecret\nEOF': 'cat', 'set -euo pipefail\npnpm t': 'pnpm',
  };
  for (const [command, name] of Object.entries(cases)) assert.equal(programOf(command), name, command);
  for (const value of [undefined, null, 5, {}]) assert.equal(programOf(value), 'other');
  assert.equal(programOf(`export A=${'x'.repeat(3985)}; gitsecret`), 'other', 'a word cut where reading stops');
});

test('programs: a key in a command is never taken for one, wherever the shell lets it stand', () => {
  // One that looks like a program's name, so that only its place gives it away; and ones whose looks do.
  const plain = 'hunter';
  const shaped = ['sk-live-51Habcdef', 'ghp_abcdefghijkl', 'AKIAIOSFODNN7EXAMPLE', 'a8f5f167f44f4964e6c998dee827110c', 'eyJhbGciOiJIUzI1', 'xoxb-12345-abc', 'HEREDOCSECRET', 's3cr3tPassw0rd', 'aBcDeFgHiJkL', 'glpat-abcdef', 'mgk_abcdef'];
  const places = [
    (k) => `export KEY=$(cat <<EOF\n${k}\nEOF\n)`, (k) => `export TOKEN=abc \\\n ${k}`, (k) => `export TOKEN=abc \\\r\n ${k}`, (k) => `KEY=$(cat <<'EOF'\n${k}\nEOF\n) curl x`, (k) => `export KEY=\`cat <<EOF\n${k}\nEOF\n\``, (k) => `cd /x <<EOF\n${k}\nEOF`, (k) => `cd /x <<<"a\n${k}"`,
    (k) => `export KEY="a\n${k}\nb"; `, (k) => `export KEY="a;${k};b"`, (k) => `export KEY='a\n${k}`, (k) => `export KEY="it's; ${k} ; that's"`, (k) => `export KEY="a\\"; ${k} ;"`, (k) => `export KEY=$'a\\'; ${k} ;'`, (k) => `export KEYS=(a\n${k})`, (k) => `export KEY=\${X:-a; ${k} }`,
    (k) => `export A=1 # old; ${k}\n`, (k) => `cd /x # ${k}`, (k) => `[[ $A == x && ${k} == $B ]]`, (k) => `[ "$A" = x ] || [[ $B == y || ${k} == $C ]]`, (k) => `case $A in\n${k}) ls;; esac`, (k) => `for k in ${k}; do\n:\ndone`, (k) => `for k in a \\\n ${k}; do :; done`, (k) => `source <(echo; echo a; ${k})`,
    (k) => `sudo -p ${k}`, (k) => `sudo -p a \\\n${k}`, (k) => `env -S "A=${k}" `, (k) => `env KEY=${k}`, (k) => `KEY=${k}`, (k) => `KEY=a\\ ${k} `, (k) => `$env:KEY = "${k}"`, (k) => `$k = @"\n${k}\n"@`, (k) => `export KEY=a \`\n${k}`, (k) => `export K=((1+\n${k}))`,
  ];
  for (const key of [plain, ...shaped]) for (const place of places) assert.notEqual(programOf(place(key)), key, place(key));
  // Where a program does stand: a pasted key is told by its looks.
  for (const key of shaped) for (const command of [key, `cd x && ${key}`, `/tmp/${key} run`, `sudo ${key}`]) assert.equal(programOf(command), 'other', command);
  for (const name of ['python3.11', 'x86_64-linux-gnu-gcc-12', 'docker-credential-osxkeychain', 'Get-ChildItem', 'sha256sum', 'google-chrome-stable', '7z', 'MSBuild.exe', 'clang++', 'g++-13', 'npm-run-all', 'pre_commit', 'k3s', 'e2fsck']) assert.equal(programOf(`${name} x`), name);
  assert.equal(looksLikeProgram('a'.repeat(33)), false);
});

test('a time that cannot be is not used: the tokens stay, at the time of the event before', () => {
  for (const odd of [0, -1e14, T0 + 400 * 86_400_000, Number.NaN, 1e300, '2026']) {
    const log = new Log('odd-time', { at: T0 });
    log.begin('x').reply({ usage: { inputTokens: 70, outputTokens: 5 } });
    const at = log.time;
    log.add('step/start', { turn: 1, step: 2 }).time = odd;
    log.add('assistant/message', { turn: 1, step: 2, message: { role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [] }, stream: [{ type: 'text-chunks', time0: odd, index: 0, dt: [], texts: [''] }], usage: { inputTokens: 30, outputTokens: 0 } }, { surfaceOp: 'append' }).time = odd;
    log.end();
    const f = fold(log, { detail: true });
    assert.deepEqual(Object.keys(f.s.days), [dayOf(T0)], String(odd));
    assert.equal(hours(f).reduce((n, b) => n + b.i, 0), 100);
    assert.equal(f.lists().steps[1].t, at);
    assert.ok(Math.abs(f.lists().steps[1].firstMs ?? 0) < 1000);
    assert.equal(brief(f).undated, undefined);
  }
  // None before it to go by: left out, and counted.
  const log = new Log('no-time', { at: 0 });
  log.begin('x').reply().end();
  const f = fold(log);
  assert.equal(Object.keys(f.s.hours).length + Object.keys(f.s.days).length, 0);
  assert.equal(brief(f).undated, log.events.length);
  assert.equal(f.s.head.at, undefined);
});

test('a turn: tokens by class, tools, skills, programs, failures and time', () => {
  const log = new Log('s1', { at: T0 });
  log.use('deepseek', 'deepseek-v4.1-pro', [{ name: 'bash', description: 'run a command', parameters: { type: 'object' } }]);
  log.begin('please fix the build');
  log.reply({ wait: 400, write: 600, thinking: 'let me think about it', usage: { inputTokens: 900, cacheReadTokens: 100, outputTokens: 70, reasoningTokens: 40 }, tools: [
    ['bash', { command: 'cd x && npm test' }, 1000, 'boom\n[exit code: 1]'], ['read', { file_path: '/a/b.js' }, 300], ['skill', { name: 'tdd' }, 100, 'the skill body']] });
  log.reply({ wait: 100, write: 100, usage: { inputTokens: 50, cacheReadTokens: 1000, outputTokens: 10 } });
  log.end();
  const f = fold(log);
  const day = dayIn(f);
  assert.equal(day.turns, 1); assert.equal(day.steps, 2); assert.equal(day.asks, 1);
  assert.deepEqual({ ...day.time }, { wait: 500, think: 0, text: 700, args: 0, tools: 1000, user: 0, rest: 0 });
  assert.deepEqual(day.tools.bash, { n: 1, bad: 1, ms: 1000, last: T0 + 1000 });
  assert.equal(day.tools.read.bad, 0);
  assert.deepEqual(Object.keys(day.programs), ['npm']);
  assert.equal(day.programs.npm.bad, 1);
  assert.equal(day.skills.tdd.n, 1);
  const [bucket] = hours(f);
  assert.equal(bucket.n, 2);
  assert.equal(total(bucket.parts), 900 + 100 + 70 + 50 + 1000 + 10);
  assert.ok(bucket.parts.ot >= 40 && bucket.parts.sk > 0 && bucket.parts.tr > 0 && bucket.parts.td > 0 && bucket.parts.um > 0);
  assert.deepEqual(JSON.parse(Object.keys(f.s.hours)[0]).slice(1), ['deepseek', 'deepseek-v4.1-pro']);
});

test('time between two steps is nobody\'s; writing is told apart by what was written', () => {
  const log = new Log('gap', { at: T0 });
  log.begin('go');
  for (let k = 0; k < 2; k += 1) {
    const at = { turn: 1, step: k + 1 };
    log.add('step/start', at, { after: k * 60_000 });
    const from = log.time + 100;
    const run = (type, index, time0) => ({ type, time0, index, dt: [], texts: [''] });
    log.add('assistant/message', { ...at, message: { role: 'assistant', id: 'a', source: { kind: 'model', provider: 'x', model: 'y' }, content: [] }, stream: [run('reasoning-chunks', 0, from), run('text-chunks', 1, from + 1000), run('tool-call-chunks', 2, from + 3000)], usage: { inputTokens: 1, outputTokens: 1 } }, { after: 3600, surfaceOp: 'append' });
    log.add('step/end', at);
  }
  log.end();
  const f = fold(log, { detail: true });
  assert.deepEqual({ ...dayIn(f).time }, { wait: 200, think: 2000, text: 4000, args: 1000, tools: 0, user: 0, rest: 0 });
  assert.deepEqual(f.lists().steps.map((step) => ({ ...step.write })), [{ think: 1000, text: 2000, args: 500 }, { think: 1000, text: 2000, args: 500 }]);
  assert.deepEqual([dayIn(f).thinks, dayIn(f).texts], [2, 2]);
});

test('time: tools side by side count once; an approval and a question are the user\'s; a crash closes the turn where it stopped', () => {
  const log = new Log('t', { at: T0 });
  log.begin('go');
  log.reply({ wait: 100, write: 0, tools: [['read', {}, 400], ['grep', {}, 600], ['ask_user_question', {}, 2000]] });
  log.end();
  const f = fold(log);
  // 600 ms of the two tools fall inside the 2 s the question was open: they are the user's time, and counted once.
  assert.deepEqual({ ...dayIn(f).time }, { wait: 100, think: 0, text: 0, args: 0, tools: 0, user: 2000, rest: 0 });

  const asked = new Log('a', { at: T0 });
  asked.begin('go');
  asked.add('step/start', { turn: 1, step: 1 });
  asked.add('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', source: { kind: 'model', provider: 'x', model: 'y' }, content: [{ type: 'tool-call', id: 'c', name: 'bash', arguments: '{"command":"ls"}' }] }, stream: [] }, { after: 500, surfaceOp: 'append' });
  asked.add('tool/call', { turn: 1, step: 1, callId: 'c', name: 'bash', arguments: '{"command":"ls"}' });
  asked.add('approval/asked', { id: 'q', toolName: 'bash', callId: 'c' }, { after: 10 });
  asked.add('approval/decided', { id: 'q', outcome: 'allow' }, { after: 5000 });
  asked.add('tool/result', { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'c', content: [{ type: 'text', text: 'ok' }] } }, { after: 90, surfaceOp: 'append' });
  asked.add('step/end', { turn: 1, step: 1 });
  asked.add('turn/end', { turn: 1, reason: { kind: 'interrupted' } }, { after: 86_400_000 });
  const g = fold(asked);
  assert.deepEqual({ ...dayIn(g).time }, { wait: 500, think: 0, text: 0, args: 0, tools: 100, user: 5000, rest: 0 });
});

test('a fork counts only what is its own; the parent\'s part fills the context', () => {
  const log = new Log('child', { at: T0, isSeeded: true, parentSession: 'p', origin: 'side' });
  log.begin('parent words '.repeat(50)).reply({ tools: [['bash', { command: 'ls' }]] }).end();
  log.add('session/end-seed', { inherited: true });
  const inherited = fold(log);
  assert.equal(Object.keys(inherited.s.days).length + Object.keys(inherited.s.hours).length, 0);
  assert.ok(inherited.context().um > 100);
  log.begin('mine').reply({ usage: { inputTokens: 1000, outputTokens: 5 } }).end();
  const f = fold(log);
  assert.equal(dayIn(f).turns, 1);
  assert.equal(dayIn(f).tools.bash, undefined);
  assert.equal(hours(f)[0].n, 1);
  assert.equal(f.s.head.parent, 'p');
});

test('compaction and pruning take the replaced messages out of the context; writing the summary is a call', () => {
  const log = new Log('c', { at: T0 });
  log.begin('long text '.repeat(400)).reply().end();
  const before = fold(log).context().um;
  log.add('compaction/start', { compactionId: 'k', turn: null });
  log.add('compaction/summary', { compactionId: 'k', summary: [], shadowedTokenCount: 1000, provider: 'deepseek', model: 'm', usage: { inputTokens: 700, outputTokens: 30 } });
  const [first, last] = [log.events.find((e) => e.surfaceOp), log.events.findLast((e) => e.surfaceOp)];
  log.say('short', { kind: 'compact-checkpoint' }, { op: 'replace', startSeq: first.seq, endSeq: last.seq });
  log.add('compaction/end', { compactionId: 'k', turn: null });
  const f = fold(log, { detail: true });
  assert.ok(before > 900);
  assert.deepEqual(Object.keys(f.context()), ['ij']);
  assert.equal(dayIn(f).compactions, 1);
  assert.equal(hours(f).reduce((n, b) => n + b.n, 0), 2);
  assert.equal(f.lists().events.find((e) => e.kind === 'compaction').tokens, 1000);
});

test('ModelGo\'s own calls are noted one by one, from when each began to its answer; no other\'s, and none of a parent\'s', () => {
  const log = new Log('child', { at: T0, isSeeded: true, parentSession: 'p' });
  log.use('modelgo', 'gpt-5').begin().reply().end();
  log.add('session/end-seed', { inherited: true });
  assert.deepEqual(brief(fold(log)).calls, []);
  const at = log.time;
  log.begin().reply({ usage: { inputTokens: 7, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 } }).reply({ usage: null });
  log.use('deepseek', 'deepseek-v4.1-pro').reply().use('modelgo', 'gpt-5').end();
  const from = log.time;
  log.add('compaction/start', { compactionId: 'k', turn: null });
  log.add('compaction/summary', { compactionId: 'k', summary: [], shadowedTokenCount: 1, provider: 'modelgo', model: 'gpt-5', usage: { inputTokens: 9, outputTokens: 1 } }, { after: 4000 });
  assert.deepEqual(brief(fold(log)).calls, [['gpt-5', at, at + 500, 7, 5, 3, 2], ['gpt-5', from, from + 4000, 9, 1, 0, 0, 1]]);
});

test('nothing of the conversation is in what is kept, whether or not the lists for the page are made', () => {
  const secret = 'S3CRET-数据';
  const log = new Log('p', { at: T0 });
  log.begin(`${secret} question`);
  log.reply({ text: `${secret} answer`, thinking: secret, tools: [
    ['bash', { command: `PASS=${secret} deploy ${secret}`, description: secret }, 50, `${secret}\n[exit code: 2]`], ['write', { file_path: `/x/${secret}.txt`, content: secret }, 50, secret, { meta: { diffs: [{ path: `/x/${secret}.txt`, oldText: null, newText: secret }] } }],
    ['web_search', { query: secret }, 20, secret, { isError: true, error: { name: 'E', code: 'X', reason: secret } }]] });
  log.add('session/title', { title: secret, messageSeqs: [], source: { kind: 'fallback' } });
  log.add('todo/write', { todos: [{ content: secret, status: 'completed' }] });
  log.add('team/task', { task: { id: 't1', subject: secret, description: secret, status: 'pending' } });
  log.add('subagent/catalog', { version: 3, childId: 'c', childCreatedAt: 1, name: 'worker', mode: 'continuable', label: secret });
  log.say(secret, { kind: 'agent-instructions', changes: [{ path: secret }] });
  log.end();
  const f = fold(log, { detail: true });
  assert.doesNotMatch(JSON.stringify([f.state(), brief(f)]), /S3CRET/);
  assert.deepEqual(JSON.parse(JSON.stringify([f.state(), brief(f)])), JSON.parse(JSON.stringify([fold(log).state(), brief(fold(log))])), 'the lists leave no trace in what is kept');
  // For the page: files by path, commands as they were run, tasks and what agents were told. No result, thinking or prompt section text.
  const { files, commands, talk, events, ...lists } = f.lists();
  assert.doesNotMatch(JSON.stringify(lists), /S3CRET/);
  assert.equal(commands[0].cmd, `PASS=${secret} deploy ${secret}`);
  assert.equal(talk.tasks[0].subject, secret);
  assert.deepEqual(events.filter((e) => JSON.stringify(e).includes('S3CRET')).map((e) => e.kind), ['task', 'agent']);
  assert.deepEqual(files.map(({ path: file, w, added, removed }) => [file, w, added, removed]), [[`/x/${secret}.txt`, 1, 1, 0]]);
});

test('events that are unknown, misshapen or named like object internals do no harm', () => {
  const log = new Log('odd', { at: T0 });
  log.begin('x').reply({ tools: [['__proto__', {}], ['constructor', {}]] }).end();
  for (const [type, data] of [['future/event', { a: 1 }], ['assistant/message', null], ['assistant/message', { message: 5, usage: { inputTokens: 'many' } }], ['tool/result', {}], ['user/message', undefined], ['request/header', { header: { tools: [null, 7] } }],
    ['step/end', {}], ['turn/end', {}], ['approval/decided', {}], ['tool/call', {}], ['compaction/summary', { usage: { inputTokens: -5 } }], ['team/task', {}]]) log.add(type, data, { surfaceOp: 'append' });
  const f = fold(JSON.parse(JSON.stringify(log)));
  const again = new Fold({ state: JSON.parse(JSON.stringify(f.state())), now: T0 + 30 * 86_400_000 });
  assert.equal(again.s.days[dayOf(T0)].tools.__proto__.n, 1);
  assert.equal(again.s.days[dayOf(T0)].tools.constructor.n, 1);
});

test('random logs: the classes add up to the tokens, the phases to the steps, and reading in pieces gives the same', () => {
  for (let seed = 1; seed <= 150; seed += 1) {
    const rnd = random(seed);
    const { log, truth } = randomLog(rnd, `r${seed}`);
    const f = fold(log);
    const buckets = hours(f);
    assert.equal(buckets.reduce((n, b) => n + b.n, 0), truth.calls, `seed ${seed}`);
    for (const b of buckets) assert.equal(total(b.parts), b.i + b.o + b.cr + b.cw, `seed ${seed}`);
    assert.equal(buckets.reduce((n, b) => n + total(b.parts), 0), truth.tokens);
    const days = Object.values(f.s.days);
    assert.equal(days.reduce((n, d) => n + Object.values(d.tools).reduce((m, t) => m + t.n, 0), 0), truth.tools);
    assert.equal(days.reduce((n, d) => n + d.turns, 0), truth.turns);
    for (const d of days) for (const key of TIME_PARTS) assert.ok(d.time[key] >= 0);
    assert.equal(days.reduce((n, d) => n + TIME_PARTS.reduce((m, key) => m + d.time[key], 0), 0), truth.wall, `seed ${seed}`);
    // Stopped after any event, stored as JSON, and gone on.
    const now = T0 + 30 * 86_400_000;
    let g = new Fold({ now });
    g.take(log.head);
    for (const event of log.events) { if (rnd.next() < 0.2) g = new Fold({ state: JSON.parse(JSON.stringify(g.state())), now }); g.take(event); }
    assert.deepEqual(JSON.parse(JSON.stringify([g.state(), brief(g)])), JSON.parse(JSON.stringify([f.state(), brief(f)])), `seed ${seed}`);
  }
});

test('a log cut back and written on differently is noticed', () => {
  const log = new Log('w', { at: T0 });
  log.begin('x').reply().end();
  const f = fold(log);
  assert.throws(() => f.take(log.events[3]), { code: 'REWOUND' });
});

test('the lists of one session: steps, files, commands, context, each capped with what was dropped', () => {
  const log = new Log('d', { at: T0 });
  log.use('a', 'm1', [{ name: 'bash', description: 'x'.repeat(400) }, { name: 'read' }]);
  log.begin('go');
  const diff = { path: '/a.js', oldText: 'one\ntwo\nthree', newText: 'one\n2\n2b\nthree' };
  log.reply({ tools: [['edit', { file_path: '/a.js', old_string: 'two', new_string: '2' }, 5, 'ok', { meta: { diffs: [diff] } }], ['read', { file_path: '/a.js' }], ['grep', { pattern: 'x', path: '/src' }], ['apply_patch', { input: '*** Begin Patch\n*** Add File: /n.js\n+a\n*** End Patch' }]] });
  log.use('a', 'm2');
  for (let k = 0; k < 520; k += 1) log.reply({ tools: [['bash', { command: 'ls' }, 1]] });
  log.end();
  const lists = fold(log, { detail: true }).lists();
  assert.equal(lists.steps.length, 521);
  assert.deepEqual([lists.commands.length, lists.dropped.commands], [500, 20]);
  const file = lists.files.find((f) => f.path === '/a.js');
  assert.deepEqual([file.r, file.w, file.added, file.removed], [1, 1, 2, 1]);
  assert.deepEqual(lists.files.map((f) => f.path).sort(), ['/a.js', '/n.js', '/src']);
  assert.deepEqual([lists.nodes.length, lists.nodes.some((node) => node.gone !== undefined)], [1 + 521 + 524, false]);
  assert.deepEqual(lists.headers.map((one) => [one.count, one.tools.map((tool) => [tool.at, tool.name])]), [[2, [[0, 'bash'], [1, 'read']]], [0, []]]);
  assert.deepEqual(file.ops.map((op) => [op.k, op.tool, op.added, op.removed]), [['w', 'edit', 2, 1], ['r', 'read', undefined, undefined]]);
  assert.ok(lists.events.some((e) => e.kind === 'model' && e.from === 'm1' && e.name === 'm2'));
  for (const step of lists.steps) assert.equal(total(step.parts), step.input + step.output + step.cacheRead + step.cacheWrite);
});

test('the system prompt is listed with its sections, and what left the context with when it did', () => {
  const log = new Log('sys', { at: T0 });
  const source = { kind: 'system-prompt', sections: [{ name: 'deployment:persona-prefix', state: 'active', contentIndex: 0 }, { name: 'harness:rules', state: 'active', contentIndex: 1 }, { name: 'deployment:persona-suffix', state: 'active', contentIndex: 2 }] };
  log.add('system/message', { message: { role: 'system', id: 's', source, content: [400, 1200, 40].map((n) => ({ type: 'text', text: 'w'.repeat(n) })) } }, { surfaceOp: 'append' });
  log.begin('one').reply().end();
  const said = log.events.find((e) => e.type === 'user/message');
  log.say('short', { kind: 'compact-checkpoint' }, { op: 'replace', startSeq: said.seq, endSeq: said.seq });
  const { nodes } = fold(log, { detail: true }).lists();
  assert.deepEqual(nodes[0].sections.map((one) => [one.name, one.block]), [['deployment:persona-prefix', 0], ['harness:rules', 1], ['deployment:persona-suffix', 2]]);
  const [prefix, rules, suffix] = nodes[0].sections.map((one) => one.tokens);
  assert.ok(prefix > suffix && rules > prefix * 2);
  assert.equal(nodes.find((node) => node.seq === said.seq).gone, log.events.at(-1).seq);
});

test('a session is at work while a turn is open', () => {
  const log = new Log('busy', { at: T0 });
  log.begin('x').reply();
  assert.equal(brief(fold(log)).busy, true);
  log.end();
  assert.equal(brief(fold(log)).busy, false);
});

test('a clock set back in the middle of a reply: no time is below nothing', () => {
  const log = new Log('back', { at: T0 });
  log.begin('go').add('step/start', { turn: 1, step: 1 });
  log.add('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', id: 'a', source: { kind: 'model', provider: 'x', model: 'y' }, content: [] }, stream: [], usage: { inputTokens: 1, outputTokens: 1 } }, { after: -60_000, surfaceOp: 'append' });
  log.add('step/end', { turn: 1, step: 1 });
  log.end();
  const f = fold(log, { detail: true });
  assert.deepEqual(f.lists().steps.map((step) => step.ms), [0]);
  assert.ok(Object.values(f.s.days).every((day) => Object.values(day.time).every((ms) => ms >= 0)), JSON.stringify(f.s.days));
});

test('a command cut short says how much of it is left out', () => {
  const log = new Log('long', { at: T0 });
  log.begin().reply({ tools: [['bash', { command: `${'x'.repeat(DETAIL_MAX.text)}; rm -rf TAIL` }], ['bash', { command: 'ls' }], ['bash', { command: ['ls'] }]] }).end();
  const [long, short, odd] = fold(log, { detail: true }).lists().commands.sort((a, b) => (b.cmd?.length ?? 0) - (a.cmd?.length ?? 0));
  assert.deepEqual([long.cmd.length, long.cmdMore, short.cmd, short.cmdMore, odd.cmdMore], [DETAIL_MAX.text, '; rm -rf TAIL'.length, 'ls', undefined, undefined]);
});

test('text: a message of any made-up kind opens; one answer holds so much, and says what it left out', () => {
  for (const kind of ['constructor', '__proto__', 'toString', 5, null, {}]) {
    const log = new Log('odd', { at: T0 });
    log.begin('WORDS', { kind }).reply().end();
    assert.doesNotThrow(() => structuredClone(fold(log, { detail: true }).lists()), String(kind));
  }
  const want = Array.from({ length: 20 }, (_, seq) => seq);
  const reader = new TextReader({ seqs: want });
  for (const seq of want) reader.take({ type: 'user/message', seq, data: { content: Array.from({ length: 60 }, () => ({ type: 'text', text: 'x'.repeat(150_000) })) } });
  const { texts, over, more } = reader.answer(false);
  const blocks = Object.values(texts).flatMap((one) => one.blocks);
  assert.deepEqual([blocks.reduce((n, b) => n + b.text.length, 0), over, more], [TEXT_MAX.answer, true, false]);
  assert.ok(blocks.every((b) => b.text.length + b.more === 150_000));
  const one = new TextReader({ seqs: [1, 2] });
  one.take({ type: 'user/message', seq: 1, data: { content: 'x'.repeat(150_000) } });
  assert.deepEqual([one.answer(true).more, one.answer(true).over], [true, undefined]);
  one.take({ type: 'user/message', seq: 2, data: { content: 'y' } });
  assert.equal(one.answer(true).more, false);
});
