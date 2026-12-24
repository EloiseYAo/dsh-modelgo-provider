// Runs `npm test` with the clock set to moments that once tripped tests up: a
// weekend night, inside and outside peak hours, both edges of a peak window, either
// side of midnight and a one-digit date (Beijing time and UTC), so no test leans on today's time.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const files = process.argv.length > 2 ? process.argv.slice(2) : fs.readdirSync('test').filter((f) => f.endsWith('.test.js')).map((f) => `test/${f}`);
const preload = new URL('../test/support/fake-clock.mjs', import.meta.url).pathname;
const runner = fileURLToPath(new URL('./test.mjs', import.meta.url));
const moments = [
  '2026-12-26T03:00:00+08:00', // Saturday, small hours
  '2026-12-23T10:00:00+08:00', // weekday, in peak
  '2026-12-23T20:00:00+08:00', // weekday, after peak
  '2026-12-21T09:00:00+08:00', // a peak window opens
  '2026-12-21T12:00:00+08:00', // a peak window closes
  '2026-12-23T23:59:57+08:00', // just before midnight
  '2026-12-28T00:00:05+08:00', // just after midnight, a Monday
  '2027-01-01T00:00:10+08:00', // a new year
  '2027-01-05T15:00:00+08:00', // three days ago was a one-digit day of the month
];
let failed = 0;
for (const tz of ['Asia/Shanghai', 'UTC']) {
  for (const now of moments) {
    const run = spawnSync(process.execPath, [runner, '--test-reporter=dot', ...files], {
      env: { ...process.env, TZ: tz, FAKE_NOW: now, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${preload}`.trim() },
      encoding: 'utf8',
    });
    const ok = run.status === 0;
    if (!ok) failed += 1;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${tz.padEnd(13)} ${now}`);
    if (!ok) console.log(run.stdout.slice(-4000), run.stderr.slice(-2000));
  }
}
process.exit(failed ? 1 : 0);
