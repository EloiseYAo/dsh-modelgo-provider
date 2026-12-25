/** Reading session logs from disk: framing, growth, damage, size (lib/insight-log.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { constants, zstdCompressSync } from 'node:zlib';
import { frameEnd, logKind, readLog } from '../lib/insight-log.js';
import { Log, line, random } from './support/session-log.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-insight-log-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const read = async (file, options = {}) => { const rows = []; const done = await readLog(file, { onLine: (row) => rows.push(row), ...options }); return { rows, ...done }; };
const demo = (id, n = 12) => { const log = new Log(id); for (let k = 0; k < n; k += 1) log.begin(`message ${k} 你好`).reply().end(); return log; };

test('only the current format\'s two file names are read', () => {
  assert.equal(logKind('/a/session.v4.jsonl.zstd'), 'zstd');
  assert.equal(logKind('C:\\a\\session.v4.jsonl'), 'raw');
  for (const other of ['/a/session.jsonl', '/a/session.v3.jsonl.zstd', '/a/session.v5.jsonl', '/a/xsession.v4.jsonl', '', undefined]) assert.equal(logKind(other), undefined, String(other));
});

test('frame ends are found for every shape of frame, and a cut one is told from bytes that are none', () => {
  const rnd = random(7);
  for (let k = 0; k < 60; k += 1) {
    const size = rnd.pick([0, 1, 200, 300, 70_000, 400_000]);
    const body = Buffer.from(Array.from({ length: size }, () => (rnd.next() < 0.5 ? 97 : rnd.int(256))));
    const bytes = zstdCompressSync(k % 3 ? body : Buffer.alloc(size, 65), { params: { [constants.ZSTD_c_checksumFlag]: k % 2, [constants.ZSTD_c_contentSizeFlag]: rnd.int(2) } });
    assert.equal(frameEnd(Buffer.concat([bytes, Buffer.from('tail')])), bytes.length);
    assert.equal(frameEnd(bytes.subarray(0, rnd.int(bytes.length))), 0, 'a cut frame');
  }
  assert.equal(frameEnd(Buffer.from('not a frame')), -1);
});

for (const raw of [false, true]) {
  test(`${raw ? 'raw' : 'compressed'}: a log that grows is read on from where the last read stopped, once`, async () => {
    const log = demo(`grow-${raw}`);
    const first = log.events.slice(0, 20);
    const file = log.write(root, { raw, events: first });
    const one = await read(file);
    assert.deepEqual(one.rows, [log.head, ...first]);
    assert.equal(one.offset, fs.statSync(file).size);
    const added = log.bytes({ raw, head: false, events: log.events.slice(20) });
    // Cut in the middle of what is being written: the unfinished end waits.
    fs.appendFileSync(file, added.subarray(0, added.length - 9));
    const two = await read(file, { offset: one.offset });
    fs.appendFileSync(file, added.subarray(added.length - 9));
    const three = await read(file, { offset: two.offset });
    assert.deepEqual([...two.rows, ...three.rows], log.events.slice(20));
    assert.ok(two.rows.length && three.rows.length);
    assert.equal(one.bad + two.bad + three.bad, 0);
  });
}

test('damaged lines, frames and stretches of the file are skipped and counted; the rest is read', async () => {
  const log = demo('bad');
  const file = log.write(root, { raw: true });
  const text = fs.readFileSync(file, 'utf8').split('\n');
  text.splice(3, 1, '{"type":"user/mess', 'null', '[1]');
  fs.writeFileSync(file, text.join('\n'));
  const raw = await read(file);
  assert.equal(raw.bad, 3);
  assert.equal(raw.rows.length, log.events.length);

  const parts = Array.from({ length: 6 }, (_, k) => log.bytes({ head: k === 0, events: log.events.slice(k * 5, k * 5 + 5) }));
  const broken = Buffer.from(parts[2]); broken[broken.length >> 1] ^= 0xff; broken[broken.length - 1] ^= 0xff;
  const zstd = path.join(root, 'session.v4.jsonl.zstd');
  fs.writeFileSync(zstd, Buffer.concat([parts[0], parts[1], broken, parts[3], Buffer.from('garbage in between'), parts[4], parts[5]]));
  const got = await read(zstd);
  assert.ok(got.bad >= 2);
  const seqs = got.rows.slice(1).map((e) => e.seq);
  for (const k of [0, 5, 15, 20, 25]) assert.ok(seqs.includes(k), `event ${k} was lost`);
  assert.ok(!seqs.includes(12));
  assert.equal(got.offset, fs.statSync(zstd).size);
});

test('a frame or a line past the limits is left out, not held in memory', async () => {
  const log = new Log('limits');
  log.begin('x'.repeat(5000)).reply().end();
  const file = log.write(root, { batch: 1 });
  const limits = { chunk: 64, frame: 1 << 20, plain: 2000, line: 1 << 20 };
  const got = await read(file, { limits });
  assert.equal(got.bad, 1);
  assert.equal(got.rows.length, log.events.length);
  const raw = await read(log.write(root, { raw: true }), { limits: { ...limits, line: 3000 } });
  assert.equal(raw.bad, 1);
  assert.equal(raw.rows.length, log.events.length);
});

test('a budget ends a long read between steps, and the next one goes on to the same result', async () => {
  const log = demo('budget', 60);
  const file = log.write(root);
  const rows = [];
  let offset = 0, rounds = 0;
  for (let more = true; more; rounds += 1) ({ offset, more } = await readLog(file, { offset, budget: 0, limits: { chunk: 300, frame: 1 << 20, plain: 1 << 20, line: 1 << 20 }, onLine: (row) => rows.push(row) }));
  assert.ok(rounds > 5);
  assert.deepEqual(rows, [log.head, ...log.events]);
});

test('a very large log is read in steps, without holding it whole', async () => {
  const file = path.join(fs.mkdtempSync(path.join(root, 'big-')), 'session.v4.jsonl');
  const row = line({ type: 'user/message', seq: 0, time: 1, data: { role: 'user', content: [{ type: 'text', text: 'y'.repeat(200_000) }] } });
  const out = fs.openSync(file, 'w');
  for (let k = 0; k < 600; k += 1) fs.writeSync(out, row);
  fs.closeSync(out);
  let n = 0, steps = 0;
  const done = await readLog(file, { onLine: () => { n += 1; }, pause: () => { steps += 1; } });
  assert.equal(n, 600);
  assert.equal(done.offset, done.size);
  assert.ok(done.size > 119_000_000 && steps > 100);
});
