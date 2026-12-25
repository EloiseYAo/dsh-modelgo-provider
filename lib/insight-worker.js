/** The thread session logs are read in: one job at a time (lib/insight-job.js), asked for by lib/insight-store.js. */
import { parentPort, workerData } from 'node:worker_threads';
import { zstdDecompressSync } from 'node:zlib';
import { gated } from './insight-gate.js';
import { foldFile } from './insight-job.js';

const unzip = gated(workerData.gate, zstdDecompressSync);

/** What is being read, by its number: `stop` ends one nobody waits for any more. */
const going = new Map();
parentPort?.on('message', async ({ n, job, stop }) => {
  if (stop) { going.get(n)?.abort(); return; }
  const own = new AbortController();
  going.set(n, own);
  try { parentPort.postMessage({ n, done: await foldFile(job, { unzip, signal: own.signal }) }); } catch (error) {
    // The code alone: a message can name what was being read.
    parentPort.postMessage({ n, failed: String(error?.code ?? error?.name ?? 'FAILED') });
  } finally { going.delete(n); }
});
