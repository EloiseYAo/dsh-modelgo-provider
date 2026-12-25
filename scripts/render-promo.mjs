#!/usr/bin/env node
/**
 * Render docs/images/promo-src/promo.html to docs/images/promo-zh.png and
 * promo-en.png (1600×1000) with headless Chrome. Set CHROME to the browser
 * binary when it is not in the default macOS location. Both are drawn to a
 * temporary directory first: a failed or interrupted run replaces nothing.
 *
 *   node scripts/render-promo.mjs
 */
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runChrome } from './chrome.mjs';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) { console.error(`no Chrome at ${chrome}; set CHROME`); process.exit(2); }
const page = pathToFileURL(fileURLToPath(new URL('../docs/images/promo-src/promo.html', import.meta.url))).href;
const work = mkdtempSync(join(tmpdir(), 'mg-promo-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
// Exit a moment later, once chrome.mjs has ended the browser on the same signal.
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129], ['SIGQUIT', 131]]) process.on(sig, () => setImmediate(() => { console.error(`${sig}: stopped; no image was replaced`); process.exit(code); }));

const names = ['zh', 'en'].map((lang) => [lang, `promo-${lang}.png`]);
for (const [lang, name] of names) {
  const file = join(work, name);
  const { error, stderr } = await runChrome(chrome, [
    '--hide-scrollbars', '--force-device-scale-factor=1',
    '--allow-file-access-from-files', '--window-size=1600,1000', '--virtual-time-budget=2000',
    `--screenshot=${file}`, `${page}?lang=${lang}`,
  ]);
  if (error || !statSync(file, { throwIfNoEntry: false })?.size) { console.error(`${name}: ${error?.message ?? 'Chrome wrote no image'}; no image was replaced\n${stderr}`); process.exit(1); }
}
for (const [, name] of names) {
  const out = fileURLToPath(new URL(`../docs/images/${name}`, import.meta.url));
  copyFileSync(join(work, name), out);
  console.log(`wrote ${out}`);
}
