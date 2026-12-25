/** The thread session logs are read in: one job at a time (lib/insight-job.js), asked for by lib/insight-store.js. */
import { parentPort, workerData } from 'node:worker_threads';
import { zstdDecompressSync } from 'node:zlib';
import { gated } from './insight-gate.js';
import { foldFile } from './insight-job.js';

const unzip = gated(workerData.gate, zstdDecompressSync);

parentPort?.on('message', async ({ n, job }) => {
  try { parentPort.postMessage({ n, done: await foldFile(job, { unzip }) }); } catch (error) {
    // The code alone: a message can name what was being read.
    parentPort.postMessage({ n, failed: String(error?.code ?? error?.name ?? 'FAILED') });
  }
});
