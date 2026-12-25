import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { setTimeout as sleep } from 'node:timers/promises';
import { askStop, gated, guardExit, newGate } from '../lib/insight-gate.js';
import { Reader } from '../lib/insight-store.js';
import { random, randomLog, storage } from './support/session-log.js';

// Node 22 and 24 abort the process when a thread is ended while it sets up a Zstandard object.
const [STOP, BUSY] = [0, 1];

test('a thread at a frame is let finish it, and starts no other once asked to stop', async () => {
  const gate = newGate();
  const work = gated(gate, (n) => { assert.equal(Atomics.load(gate, BUSY), 1); if (n < 0) throw new Error('damaged'); return n * 2; });
  assert.equal(work(4), 8);
  assert.throws(() => work(-1), /damaged/);
  assert.equal(Atomics.load(gate, BUSY), 0, 'also after a frame that fails');

  Atomics.store(gate, BUSY, 1);
  let may = false;
  const asked = askStop(gate).then(() => { may = true; });
  await sleep(20);
  assert.equal(may, false);
  Atomics.store(gate, BUSY, 0);
  await asked;
  assert.throws(() => work(4), { code: 'STOPPED' });
  assert.equal(Atomics.load(gate, BUSY), 0);
});

test('when DSH ends, the frame being read is waited for; nothing is left listening once the thread is gone', async () => {
  const before = process.listenerCount('exit');
  const [gate, idle] = [newGate(), newGate()];
  const free = [guardExit(gate), guardExit(idle)];
  assert.equal(process.listenerCount('exit'), before + 1);
  Atomics.store(gate, BUSY, 1);
  const other = new Worker("const { workerData: g } = require('node:worker_threads'); setTimeout(() => { Atomics.store(g, 1, 0); Atomics.notify(g, 1); }, 30);", { eval: true, workerData: gate });
  process.listeners('exit').at(-1)();
  assert.deepEqual([gate[STOP], gate[BUSY], idle[STOP]], [1, 0, 1]);
  await new Promise((done) => { other.on('exit', done); });
  for (const each of free) each();
  assert.equal(process.listenerCount('exit'), before);
});

test('a thread that died at a frame holds up neither a stop nor the end of DSH for long', async () => {
  const timed = async (work) => { const from = performance.now(); await work(); return performance.now() - from; };
  const stuck = [newGate(), newGate(), newGate()];
  for (const gate of stuck) Atomics.store(gate, BUSY, 1);
  const waited = await timed(() => askStop(stuck[0], 40));
  assert.ok(waited >= 35 && waited < 900, `${waited} ms`);

  // Two of them: one time limit, not one each.
  const free = stuck.map(guardExit);
  const held = await timed(() => process.listeners('exit').at(-1)());
  assert.ok(held >= 900 && held < 1900, `${held} ms`);
  for (const each of free) each();
  assert.deepEqual(stuck.map((gate) => gate[BUSY]), [0, 0, 0], 'gone: at no frame');

  let gate;
  class Dies extends Worker { constructor(_url, { workerData }) { super("Atomics.store(require('node:worker_threads').workerData.gate, 1, 1); process.exit(1);", { eval: true, workerData }); gate = workerData.gate; } }
  const reader = new Reader({ Worker: Dies });
  await assert.rejects(reader.run({}, { hold: true }), { code: 'STOPPED' });
  assert.equal(gate[BUSY], 0);
  assert.ok(await timed(() => reader.stop()) < 500);
});

test('the reader ends its thread only between frames, and the thread heeds the stop', async (t) => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-gate-'));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const file = storage(path.join(top, 'sessions')).put(randomLog(random(3), 's').log);
  const job = { id: 's', file, kept: path.join(top, 'kept.json'), readings: [], own: [], lists: true };

  let ended;
  class Busy { constructor(_url, { workerData }) { this.gate = workerData.gate; Atomics.store(this.gate, BUSY, 1); } on() {} postMessage() {} terminate() { ended = Atomics.load(this.gate, BUSY); } }
  const reader = new Reader({ Worker: Busy });
  const said = assert.rejects(reader.run(job), { code: 'STOPPED' });
  await sleep(5);
  const { gate } = reader;
  const stopped = reader.stop();
  await said;
  await sleep(20);
  assert.equal(ended, undefined, 'not while it is at a frame');
  Atomics.store(gate, BUSY, 0);
  await stopped;
  assert.equal(ended, 0);

  class Asked extends Worker { constructor(url, options) { super(url, options); Atomics.store(options.workerData.gate, STOP, 1); } }
  const real = new Reader({ Worker: Asked });
  await assert.rejects(real.run(job, { hold: true }), { code: 'STOPPED' });
  await real.stop();
});
