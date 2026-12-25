/**
 * Reading a DSH session log from disk, a piece at a time.
 *
 * DSH keeps one append-only file per session, `session.v4.jsonl.zstd` (a chain
 * of independent Zstandard frames, one per write) or `session.v4.jsonl` when
 * compression is off: a header line, then one JSON event per line. Every DSH
 * this plugin supports (0.2.1 to 0.4) writes format 4. Older generations and
 * other storage are not read here (lib/insight-store.js asks the host for them).
 *
 * Only what was added since the last read is read: the caller keeps the offset
 * this returns, which always sits at the end of a whole frame (or line). What
 * is damaged is skipped and counted, never guessed: a line that is not JSON, a
 * frame that does not decompress, bytes that are no frame (the next frame's
 * magic number is looked for). A last frame or line cut short is left for the
 * next read. Nothing here writes.
 */
import { open } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';

/**
 * How much is taken at once. `chunk`: bytes read per step. `frame`: the most a
 * frame may weigh compressed, and `plain` decompressed (a frame past either is
 * skipped as damaged): DSH writes a frame per batch of events, a few KB as a
 * rule. `line`: the longest line parsed.
 */
export const LOG_LIMITS = Object.freeze({ chunk: 1 << 20, frame: 64 << 20, plain: 256 << 20, line: 64 << 20 });

const MAGIC = 0xfd2fb528;
const MAGIC_BYTES = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Files this module reads, by name: whether they are compressed, or undefined for any other. */
export const logKind = (file) => /(?:^|[\\/])session\.v4\.jsonl(\.zstd)?$/.exec(String(file ?? ''))?.[0]?.endsWith('.zstd') ? 'zstd'
  : /(?:^|[\\/])session\.v4\.jsonl$/.test(String(file ?? '')) ? 'raw' : undefined;

/**
 * Where the frame starting at `at` ends (RFC 8878 framing; blocks are stepped
 * over, not decoded): its end offset, `0` when the buffer stops inside it, or
 * `-1` when these bytes are no frame.
 */
export function frameEnd(buffer, at = 0) {
  const left = buffer.length - at;
  if (left < 5) return left >= 4 && buffer.readUInt32LE(at) !== MAGIC ? -1 : 0;
  if (buffer.readUInt32LE(at) !== MAGIC) return -1;
  const descriptor = buffer[at + 4];
  if (descriptor & 0x08) return -1;
  const single = (descriptor & 0x20) !== 0;
  const sizeFlag = descriptor >>> 6;
  let p = at + 5 + (single ? 0 : 1) + [0, 1, 2, 4][descriptor & 3] + (sizeFlag ? 1 << sizeFlag : single ? 1 : 0);
  for (;;) {
    if (p + 3 > buffer.length) return 0;
    const block = buffer.readUIntLE(p, 3);
    const type = (block >>> 1) & 3;
    if (type === 3) return -1;
    p += 3 + (type === 1 ? 1 : block >>> 3);
    if (p > buffer.length) return 0;
    if (block & 1) break;
  }
  if (descriptor & 0x04) p += 4;
  return p > buffer.length ? 0 : p;
}

/** Hands whole lines of a growing text to `take`; an unfinished last line waits in `rest`. */
class Lines {
  constructor(take, limit) { this.take = take; this.limit = limit; this.rest = []; this.held = 0; this.bad = 0; this.tooLong = false; }

  push(buffer) {
    let from = 0;
    for (let nl = buffer.indexOf(10); nl !== -1; nl = buffer.indexOf(10, from)) {
      this.end(buffer.subarray(from, nl));
      from = nl + 1;
    }
    if (from < buffer.length) this.hold(buffer.subarray(from));
  }

  hold(piece) {
    this.held += piece.length;
    if (this.held > this.limit) { this.tooLong = true; this.rest = []; return; }
    this.rest.push(Buffer.from(piece));
  }

  end(piece) {
    const long = this.tooLong || this.held + piece.length > this.limit;
    const line = this.rest.length ? Buffer.concat([...this.rest, piece]) : piece;
    this.drop();
    if (long) { this.bad += 1; return; }
    const text = line.toString('utf8');
    if (!text.trim()) return;
    let value;
    try { value = JSON.parse(text); } catch { this.bad += 1; return; }
    if (value && typeof value === 'object' && !Array.isArray(value)) this.take(value); else this.bad += 1;
  }

  /** Forget the unfinished line. */
  drop() { this.rest = []; this.held = 0; this.tooLong = false; }
}

/**
 * Read a log from `offset` to its present end.
 * @param file - an absolute path {@link logKind} knows.
 * @param options.offset - where the last read stopped (0: from the start).
 * @param options.onLine - called with each parsed line, the header included.
 * @param options.pause - awaited after each step, so a caller on a shared thread can let others run.
 * @param options.budget - stop after about this many ms, `more` then being true: the caller goes on from `offset`.
 * @param options.unzip - decompresses a frame; one that throws the code `STOPPED` ends the read (rejects).
 * @param options.signal - stops the read between steps (rejects).
 * @returns `{ offset, size, bad, more }`: where to go on next time, the file's size when opened,
 *   how many lines or frames could not be read, and whether the budget ended the read.
 */
export async function readLog(file, { offset = 0, onLine, pause, signal, unzip = zstdDecompressSync, budget = Infinity, limits = LOG_LIMITS } = {}) {
  const until = performance.now() + budget;
  const kind = logKind(file);
  if (!kind) throw Object.assign(new Error('not a session log this version reads'), { code: 'FORMAT' });
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    let bad = 0;
    let done = offset;
    let at = offset;
    let held = Buffer.alloc(0);
    // Bytes of a frame past the limit: skipped until the next frame's start.
    let lost = false;
    const lines = new Lines(onLine, limits.line);
    const step = Buffer.allocUnsafe(limits.chunk);
    while (at < size) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(step, 0, Math.min(step.length, size - at), at);
      if (!bytesRead) break;
      const start = at;
      at += bytesRead;
      const piece = step.subarray(0, bytesRead);
      if (kind === 'raw') {
        const last = piece.lastIndexOf(10);
        lines.push(piece);
        // A line not ended yet is read again next time.
        if (last !== -1) done = start + last + 1;
      } else {
        held = held.length ? Buffer.concat([held, piece]) : Buffer.from(piece);
        let from = 0;
        while (from < held.length) {
          if (lost) {
            const next = held.indexOf(MAGIC_BYTES, from);
            // The last three bytes may begin a magic number.
            if (next === -1) { const keep = Math.max(from, held.length - 3); done += keep - from; from = keep; break; }
            done += next - from; from = next; lost = false;
          }
          const end = frameEnd(held, from);
          if (end === 0 && held.length - from <= limits.frame) break;
          if (end <= 0) { bad += 1; lost = true; from += 1; done += 1; continue; }
          try {
            lines.push(unzip(held.subarray(from, end), { maxOutputLength: limits.plain }));
          } catch (error) {
            if (error?.code === 'STOPPED') throw error;
            bad += 1;
          }
          // DSH ends every frame with a whole line: one left open belongs to nothing that follows.
          if (lines.held) { lines.drop(); bad += 1; }
          done += end - from;
          from = end;
        }
        held = held.subarray(from);
      }
      await pause?.();
      // Only between steps that got somewhere: a frame larger than a step is always read to its end.
      if (done > offset && at < size && performance.now() >= until) return { offset: done, size, bad: bad + lines.bad, more: true };
    }
    return { offset: done, size, bad: bad + lines.bad, more: false };
  } finally {
    await handle.close();
  }
}
