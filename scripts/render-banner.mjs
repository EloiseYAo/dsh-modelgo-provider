#!/usr/bin/env node
/**
 * Render docs/images/banner-src/banner.html to the README banner:
 *   docs/images/banner/modelgo-{zh,en}.webp         still (the frame at t=0)
 *   docs/images/banner/modelgo-{zh,en}-motion.webp  animated, looping
 * Needs Chrome (set CHROME when it is not in the default macOS location) and
 * img2webp / cwebp from libwebp (brew install webp). Nothing here is a
 * dependency of the package. Chrome is driven over the DevTools protocol so the
 * viewport is exactly 1600×560 (--window-size in headless mode is not).
 *
 *   node scripts/render-banner.mjs            both languages
 *   node scripts/render-banner.mjs zh         one language
 *   KEEP_FRAMES=/some/dir node scripts/render-banner.mjs   also keep the PNG frames
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FPS = 20;
const LOOP = 6; // seconds; must match LOOP in banner.html
const QUALITY = 78;
const W = 1600, H = 560;

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) { console.error(`no Chrome at ${chrome}; set CHROME`); process.exit(2); }
for (const tool of ['img2webp', 'cwebp']) {
  if (spawnSync(tool, ['-version']).error) { console.error(`${tool} not found (libwebp: brew install webp)`); process.exit(2); }
}
const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr}`); };

// Vendor marks: the same lobe-icons SVGs the plugin page draws (client.js, LOGOS).
const client = readFileSync(root('client.js'), 'utf8');
const from = client.indexOf('const LOGOS = {');
const logos = {};
for (const m of client.slice(from, client.indexOf('};', from)).matchAll(/^\s*(\w+): '(<svg.*<\/svg>)',?$/gm)) logos[m[1]] = m[2];
if (Object.keys(logos).length < 5) { console.error('could not read LOGOS from client.js'); process.exit(1); }

const work = mkdtempSync(join(tmpdir(), 'mg-banner-'));
const page = join(work, 'banner.html');
writeFileSync(page, readFileSync(root('docs/images/banner-src/banner.html'), 'utf8')
  .replace('/*LOGOS_JSON*/{}', JSON.stringify(logos))
  .replace('../../../icon.png', pathToFileURL(root('icon.png')).href));

// One headless Chrome, one tab, driven over CDP.
const profile = join(work, 'profile');
const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
let ws, seq = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    const f = join(profile, 'DevToolsActivePort');
    if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0];
  }
  if (!port) throw new Error('Chrome did not open a DevTools port');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
  };
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const outDir = root('docs/images/banner');
  mkdirSync(outDir, { recursive: true });
  const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['zh', 'en'];
  const frames = FPS * LOOP;
  for (const lang of langs) {
    await send('Page.navigate', { url: `${pathToFileURL(page).href}?lang=${lang}&t=0` });
    await sleep(1500);
    const ready = await send('Runtime.evaluate', {
      expression: 'document.fonts.ready.then(() => [...document.images].every((i) => i.complete) && typeof render)',
      awaitPromise: true, returnByValue: true,
    });
    if (ready.result.value !== 'function') throw new Error(`banner page not ready (${lang})`);
    const dir = join(work, lang);
    mkdirSync(dir);
    const files = [];
    for (let i = 0; i < frames; i++) {
      await send('Runtime.evaluate', { expression: `render(${i / FPS}); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`, awaitPromise: true });
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
      const f = join(dir, `f${String(i).padStart(4, '0')}.png`);
      writeFileSync(f, Buffer.from(data, 'base64'));
      files.push(f);
    }
    const still = join(outDir, `modelgo-${lang}.webp`);
    const motion = join(outDir, `modelgo-${lang}-motion.webp`);
    run('cwebp', ['-quiet', '-q', '90', '-m', '6', files[0], '-o', still]);
    run('img2webp', ['-loop', '0', '-min_size', '-lossy', '-q', String(QUALITY), '-m', '6', '-d', String(1000 / FPS), ...files, '-o', motion]);
    const kb = (f) => `${(statSync(f).size / 1024).toFixed(0)} KB`;
    console.log(`${lang}: ${still} (${kb(still)}), ${motion} (${kb(motion)}; ${frames} frames at ${FPS} fps, ${LOOP}s loop)`);
    if (process.env.KEEP_FRAMES) run('cp', ['-R', dir, process.env.KEEP_FRAMES]);
  }
} finally {
  ws?.close();
  browser.kill();
  await sleep(300);
  rmSync(work, { recursive: true, force: true });
}
