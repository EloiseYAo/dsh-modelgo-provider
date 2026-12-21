#!/usr/bin/env node
/**
 * Render docs/images/promo-src/promo.html to docs/images/promo-zh.png and
 * promo-en.png (1600×1000) with headless Chrome. Set CHROME to the browser
 * binary when it is not in the default macOS location.
 *
 *   node scripts/render-promo.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) { console.error(`no Chrome at ${chrome}; set CHROME`); process.exit(2); }
const page = pathToFileURL(fileURLToPath(new URL('../docs/images/promo-src/promo.html', import.meta.url))).href;
for (const lang of ['zh', 'en']) {
  const out = fileURLToPath(new URL(`../docs/images/promo-${lang}.png`, import.meta.url));
  const r = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--allow-file-access-from-files', '--window-size=1600,1000', '--virtual-time-budget=2000',
    `--screenshot=${out}`, `${page}?lang=${lang}`,
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(out)) { console.error(r.stderr); process.exit(1); }
  console.log(`wrote ${out}`);
}
