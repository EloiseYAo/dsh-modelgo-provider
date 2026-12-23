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
 *   node scripts/render-banner.mjs zh         one language (zh or en)
 *   KEEP_FRAMES=/some/dir node scripts/render-banner.mjs   also keep the PNG frames
 *
 * Every image is written to a temporary directory first and moved into place
 * only when all the asked-for languages rendered, so a failed or interrupted
 * run leaves the committed images as they were. Chrome and the temporary
 * directory are cleaned up on success, on error and on SIGINT / SIGTERM.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FPS = 20;
const LOOP = 6; // seconds; must match LOOP in banner.html
const QUALITY = 78;
const W = 1600, H = 560;
const LANGS = ['zh', 'en'];

const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };

const args = process.argv.slice(2);
const bad = args.filter((a) => !LANGS.includes(a));
if (bad.length) fail(`unknown language ${bad.map((a) => `"${a}"`).join(', ')}; use ${LANGS.join(' or ')}`, 2);
const langs = args.length ? [...new Set(args)] : LANGS;

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) fail(`no Chrome at ${chrome}; set CHROME`, 2);
for (const tool of ['img2webp', 'cwebp']) {
  if (spawnSync(tool, ['-version']).error) fail(`${tool} not found (libwebp: brew install webp)`, 2);
}
const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.error?.message ?? r.stderr}`); };

// Vendor marks: the same lobe-icons SVGs the plugin page draws (client.js, LOGOS).
const client = readFileSync(root('client.js'), 'utf8');
const from = client.indexOf('const LOGOS = {');
const logos = {};
for (const m of client.slice(from, client.indexOf('};', from)).matchAll(/^\s*(\w+): '(<svg.*<\/svg>)',?$/gm)) logos[m[1]] = m[2];
if (Object.keys(logos).length < 5) fail('could not read LOGOS from client.js');

// From here on there is a temporary directory and, soon, a browser: both go away however the run ends.
const work = mkdtempSync(join(tmpdir(), 'mg-banner-'));
let browser, ws, cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { ws?.close(); } catch {}
  if (browser?.pid && browser.exitCode == null && browser.signalCode == null) {
    // Chrome runs in its own process group (detached), so this also ends its helper processes.
    try { process.kill(-browser.pid, 'SIGKILL'); } catch { try { browser.kill('SIGKILL'); } catch {} }
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sig, () => { console.error(`\n${sig}: stopped, nothing written`); cleanup(); process.exit(code); });
}
process.on('exit', cleanup);

try {
  const page = join(work, 'banner.html');
  writeFileSync(page, readFileSync(root('docs/images/banner-src/banner.html'), 'utf8')
    .replace('/*LOGOS_JSON*/{}', JSON.stringify(logos))
    .replace('../../../icon.png', pathToFileURL(root('icon.png')).href));

  // One headless Chrome, one tab, driven over CDP.
  const profile = join(work, 'profile');
  browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore', detached: true });
  const died = new Promise((_, reject) => {
    browser.on('error', (e) => reject(new Error(`could not start Chrome (${chrome}): ${e.message}`)));
    browser.on('exit', (code, sig) => reject(new Error(`Chrome exited (${sig ?? code})`)));
  });
  died.catch(() => {}); // raced below; never an unhandled rejection
  const alive = (p) => Promise.race([p, died]);

  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) => alive(new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  }));

  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await alive(sleep(100));
    const f = join(profile, 'DevToolsActivePort');
    if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0];
  }
  if (!port) throw new Error('Chrome did not open a DevTools port');
  const targets = await alive(fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()));
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await alive(new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools connection failed')); }));
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
  };
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const out = join(work, 'out');
  mkdirSync(out);
  const made = [];
  const frames = FPS * LOOP;
  for (const lang of langs) {
    await send('Page.navigate', { url: `${pathToFileURL(page).href}?lang=${lang}&t=0` });
    await alive(sleep(1500));
    // Every picture on the page (the logo, the vendor marks) must have loaded and decoded: a broken one
    // would be drawn as a broken-image box.
    const { result } = await send('Runtime.evaluate', {
      expression: `(async () => {
        await document.fonts.ready;
        if (typeof render !== 'function') return { error: 'render() is missing' };
        const broken = [];
        for (const img of document.images) {
          try { await img.decode(); } catch {}
          if (!img.complete || !img.naturalWidth) broken.push(img.src.startsWith('data:') ? (img.closest('.logo') ? 'a vendor mark' : 'a data: image') : img.src);
        }
        return { images: document.images.length, broken };
      })()`,
      awaitPromise: true, returnByValue: true,
    });
    const v = result.value ?? {};
    if (v.error) throw new Error(`banner page (${lang}): ${v.error}`);
    if (v.broken.length) throw new Error(`banner page (${lang}): ${v.broken.length} of ${v.images} images did not load: ${v.broken.join(', ')}`);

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
    const still = `modelgo-${lang}.webp`;
    const motion = `modelgo-${lang}-motion.webp`;
    run('cwebp', ['-quiet', '-q', '90', '-m', '6', files[0], '-o', join(out, still)]);
    run('img2webp', ['-loop', '0', '-min_size', '-lossy', '-q', String(QUALITY), '-m', '6', '-d', String(1000 / FPS), ...files, '-o', join(out, motion)]);
    made.push(still, motion);
    if (process.env.KEEP_FRAMES) run('cp', ['-R', dir, process.env.KEEP_FRAMES]);
  }

  // All rendered: now, and only now, replace the committed images.
  const outDir = root('docs/images/banner');
  mkdirSync(outDir, { recursive: true });
  for (const name of made) {
    const to = join(outDir, name);
    try { renameSync(join(out, name), to); } catch { copyFileSync(join(out, name), to); }
    console.log(`${to} (${(statSync(to).size / 1024).toFixed(0)} KB${name.includes('motion') ? `; ${frames} frames at ${FPS} fps, ${LOOP}s loop` : ''})`);
  }
} catch (e) {
  console.error(`render-banner: ${e.message}; nothing written`);
  process.exitCode = 1;
} finally {
  cleanup();
}
