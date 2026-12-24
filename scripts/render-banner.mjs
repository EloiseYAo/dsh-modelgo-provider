#!/usr/bin/env node
/**
 * Render docs/images/banner-src/banner.html to the README banner:
 *   docs/images/banner/modelgo-{zh,en}.webp         still (the frame at t=0)
 *   docs/images/banner/modelgo-{zh,en}-motion.webp  animated, looping
 * and docs/images/banner-src/prices.json, the price examples drawn on them
 * and a digest of each image, so that figures changed without redrawing are noticed.
 * With both languages the prices are read afresh from ModelGo's public catalog
 * (scripts/banner-prices-lib.mjs; no key). With one language the recorded prices
 * are drawn again, so that the two never show different figures. Do not run two
 * at once: both write prices.json.
 * Needs Chrome (set CHROME when it is not in the default macOS location) and
 * img2webp / cwebp from libwebp (brew install webp). Nothing here is a
 * dependency of the package. Chrome is driven over the DevTools protocol so the
 * viewport is exactly 1600×560 (--window-size in headless mode is not).
 *
 *   node scripts/render-banner.mjs            both languages
 *   node scripts/render-banner.mjs zh         one language (zh or en)
 *   KEEP_FRAMES=/some/dir node scripts/render-banner.mjs   also keep the PNG frames
 *
 * Every image is written to a temporary directory first. Only when all the
 * asked-for languages rendered and encoded are the committed images replaced,
 * all or none: the files about to be overwritten are backed up first and put
 * back if any replacement fails. A failed or interrupted run (SIGINT, SIGTERM,
 * Chrome or its tab going away, a DevTools command timing out) replaces
 * nothing. Chrome, the encoders and the temporary directory are cleaned up
 * however the run ends, and the last line says what was written.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { IMAGES, PICKS, RECORD, bannerPrices, digestOf, officialList, readCatalog } from './banner-prices-lib.mjs';

const FPS = 20;
const LOOP = 6; // seconds; must match LOOP in banner.html
const QUALITY = 78;
const W = 1600, H = 560;
const LANGS = ['zh', 'en'];
const COMMAND_TIMEOUT_MS = 30_000; // any one DevTools command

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
const template = readFileSync(root('docs/images/banner-src/banner.html'), 'utf8');

// Vendor marks: the same lobe-icons SVGs the plugin page draws (client.js, LOGOS). Every mark the
// template's ORDER lists must be found, or the banner would quietly miss one.
const client = readFileSync(root('client.js'), 'utf8');
const from = client.indexOf('const LOGOS = {');
if (from < 0) fail('could not find LOGOS in client.js');
const logos = {};
for (const m of client.slice(from, client.indexOf('};', from)).matchAll(/^\s*(\w+): '(<svg.*<\/svg>)',?$/gm)) logos[m[1]] = m[2];
const order = template.match(/const ORDER = \[([^\]]*)\]/)?.[1].match(/'(\w+)'/g)?.map((k) => k.slice(1, -1));
if (!order?.length) fail('could not read ORDER from banner.html');
const missing = order.filter((k) => !logos[k]);
if (missing.length) fail(`vendor marks missing from LOGOS in client.js (or not in the form \`key: '<svg…>',\`): ${missing.join(', ')}; nothing written`);

let prices;
try {
  prices = langs.length === LANGS.length ? bannerPrices(await readCatalog(), officialList()) : JSON.parse(readFileSync(RECORD, 'utf8'));
  if (prices.rows.map((row) => row.id).join() !== PICKS.join()) throw new Error('the models to show have changed; draw both languages');
} catch (e) { fail(`render-banner: prices: ${e.message}; no image was replaced`); }

// From here on there is a temporary directory and, soon, a browser and encoders: all go away however
// the run ends.
const work = mkdtempSync(join(tmpdir(), 'mg-banner-'));
const children = new Set(); // running encoders
let browser, ws, cancelled = null, finished = false, cleaned = false;
let browserExited = Promise.resolve();

async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { ws?.close(); } catch {}
  for (const c of children) { try { c.kill('SIGKILL'); } catch {} }
  if (browser?.pid && browser.exitCode == null && browser.signalCode == null) {
    // Chrome runs in its own process group (detached), so this also ends its helper processes.
    try { process.kill(-browser.pid, 'SIGKILL'); } catch { try { browser.kill('SIGKILL'); } catch {} }
    await Promise.race([browserExited, sleep(3000)]);
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.on('exit', () => {
  // Last resort when something exits early: no awaiting here.
  for (const c of children) { try { c.kill('SIGKILL'); } catch {} }
  if (browser?.pid && browser.exitCode == null) { try { process.kill(-browser.pid, 'SIGKILL'); } catch {} }
  rmSync(work, { recursive: true, force: true });
});
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sig, () => {
    if (finished) return; // the images were already in place; nothing to undo
    if (cancelled) { console.error(`${sig} again: quitting now; no image was replaced`); process.exit(code); }
    cancelled = { sig, code };
    // Stop what is running; the main flow sees its step fail, replaces nothing, cleans up and exits.
    for (const c of children) { try { c.kill('SIGTERM'); } catch {} }
    if (browser?.pid && browser.exitCode == null) { try { process.kill(-browser.pid, 'SIGTERM'); } catch {} }
    // Should the main flow not get there, do it here.
    setTimeout(async () => { console.error(`${sig}: stopped; no image was replaced`); await cleanup(); process.exit(code); }, 15_000).unref();
  });
}
const checkCancelled = () => { if (cancelled) throw new Error(`${cancelled.sig} received`); };

// An encoder, run asynchronously so a signal can stop it.
function encode(cmd, args) {
  checkCancelled();
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    children.add(c);
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('error', (e) => { children.delete(c); reject(new Error(`${cmd}: ${e.message}`)); });
    c.on('close', (code, sig) => {
      children.delete(c);
      if (code === 0) resolve(); else reject(new Error(`${cmd} ${sig ? `stopped by ${sig}` : `exited ${code}`}${err ? `: ${err.trim()}` : ''}`));
    });
  });
}

// Put every new image in place, or none: back up what is there, and on any failure put it back.
function replaceAll(made, outDir) {
  const backup = join(work, 'backup');
  mkdirSync(backup);
  const plan = made.map(({ name, file, to = join(outDir, name) }) => {
    const had = existsSync(to);
    if (had) copyFileSync(to, join(backup, name)); // a failure here changes nothing yet
    return { name, file, to, had };
  });
  const done = [];
  try {
    for (const p of plan) {
      try { renameSync(p.file, p.to); } catch { copyFileSync(p.file, p.to); }
      done.push(p);
    }
    return { replaced: done.map((p) => p.to) };
  } catch (e) {
    const changed = [];
    for (const p of done.reverse()) {
      try {
        if (p.had) copyFileSync(join(backup, p.name), p.to); else unlinkSync(p.to);
      } catch { changed.push(p.to); }
    }
    return { error: e, restored: done.length - changed.length, changed };
  }
}

async function main() {
  const page = join(work, 'banner.html');
  writeFileSync(page, template
    .replace('/*LOGOS_JSON*/{}', JSON.stringify(logos))
    .replace('/*PRICES_JSON*/null', JSON.stringify(prices))
    .replace('../../../icon.png', pathToFileURL(root('icon.png')).href));

  // One headless Chrome, one tab, driven over CDP.
  const profile = join(work, 'profile');
  browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore', detached: true });
  browserExited = new Promise((r) => browser.once('exit', r));
  const died = new Promise((_, reject) => {
    browser.on('error', (e) => reject(new Error(`could not start Chrome (${chrome}): ${e.message}`)));
    browser.on('exit', (code, sig) => reject(new Error(`Chrome exited (${sig ?? code})`)));
  });
  died.catch(() => {}); // raced below; never an unhandled rejection
  const alive = (p) => Promise.race([p, died]);

  // DevTools: every command has a timeout, and a closed or failed connection fails every pending one.
  let seq = 0, gone = null;
  const pending = new Map();
  const dropAll = (why) => {
    gone ??= new Error(why);
    for (const p of pending.values()) p.reject(gone);
    pending.clear();
  };
  const send = (method, params = {}) => alive(new Promise((resolve, reject) => {
    if (gone) return reject(gone);
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`DevTools ${method} timed out after ${COMMAND_TIMEOUT_MS / 1000}s`)); }, COMMAND_TIMEOUT_MS);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  }));

  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await alive(sleep(100));
    checkCancelled();
    const f = join(profile, 'DevToolsActivePort');
    if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0];
  }
  if (!port) throw new Error('Chrome did not open a DevTools port');
  const targets = await alive(fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS) }).then((r) => r.json()));
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('Chrome has no tab to draw in');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await alive(new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('DevTools connection failed'));
    setTimeout(() => reject(new Error('DevTools connection timed out')), COMMAND_TIMEOUT_MS).unref();
  }));
  ws.onerror = () => dropAll('DevTools connection failed');
  ws.onclose = () => dropAll('DevTools connection closed (the tab or Chrome went away)');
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
    checkCancelled();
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
        const card = document.querySelector('.card');
        const overflow = [...document.querySelectorAll('.card, .deal > *, .basis')].filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || el.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom).map((el) => el.textContent.trim().slice(0, 40));
        return { overflow, images: document.images.length, broken };
      })()`,
      awaitPromise: true, returnByValue: true,
    });
    const v = result.value ?? {};
    if (v.overflow?.length) throw new Error(`banner page (${lang}): text does not fit: ${v.overflow.join(', ')}`);
    if (v.error) throw new Error(`banner page (${lang}): ${v.error}`);
    if (v.broken.length) throw new Error(`banner page (${lang}): ${v.broken.length} of ${v.images} images did not load: ${v.broken.join(', ')}`);

    const dir = join(work, lang);
    mkdirSync(dir);
    const files = [];
    for (let i = 0; i < frames; i++) {
      checkCancelled();
      await send('Runtime.evaluate', { expression: `render(${i / FPS}); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`, awaitPromise: true });
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
      const f = join(dir, `f${String(i).padStart(4, '0')}.png`);
      writeFileSync(f, Buffer.from(data, 'base64'));
      files.push(f);
    }
    const still = { name: `modelgo-${lang}.webp`, file: join(out, `modelgo-${lang}.webp`) };
    const motion = { name: `modelgo-${lang}-motion.webp`, file: join(out, `modelgo-${lang}-motion.webp`) };
    await encode('cwebp', ['-quiet', '-q', '90', '-m', '6', files[0], '-o', still.file]);
    await encode('img2webp', ['-loop', '0', '-min_size', '-lossy', '-q', String(QUALITY), '-m', '6', '-d', String(1000 / FPS), ...files, '-o', motion.file]);
    made.push(still, motion);
    if (process.env.KEEP_FRAMES) spawnSync('cp', ['-R', dir, process.env.KEEP_FRAMES]);
  }

  const record = join(out, 'prices.json');
  // The images not drawn this time keep the digest they had: one that was already stale stays noticed.
  prices.images = Object.fromEntries(IMAGES.map((name) => {
    const drawn = made.find((one) => one.name === name);
    return [name, drawn ? digestOf(prices, readFileSync(drawn.file)) : prices.images?.[name]];
  }));
  writeFileSync(record, `${JSON.stringify(prices, null, 2)}\n`);
  made.push({ name: 'prices.json', file: record, to: RECORD });

  // Last chance to stop: after this the committed images are replaced, all or none, synchronously.
  checkCancelled();
  const outDir = root('docs/images/banner');
  mkdirSync(outDir, { recursive: true });
  const r = replaceAll(made, outDir);
  finished = !r.error;
  if (r.error) {
    if (r.changed.length) {
      throw Object.assign(new Error(`replacing the images failed (${r.error.message}) and putting the old ones back failed too; these files are now changed: ${r.changed.join(', ')}`), { changed: r.changed, final: true });
    }
    throw Object.assign(new Error(`replacing the images failed (${r.error.message}); ${r.restored ? `the ${r.restored} already replaced were put back, so ` : ''}every image is as it was`), { final: true });
  }
  for (const to of r.replaced) {
    console.log(`${to} (${(statSync(to).size / 1024).toFixed(0)} KB${to.includes('motion') ? `; ${frames} frames at ${FPS} fps, ${LOOP}s loop` : ''})`);
  }
  console.log(`replaced ${r.replaced.length} file(s); prices checked ${prices.checked}`);
}

let code = 0;
try {
  await main();
} catch (e) {
  if (cancelled) console.error(`${cancelled.sig}: stopped (${e.message}); no image was replaced`);
  else if (e.final) console.error(`render-banner: ${e.message}`);
  else console.error(`render-banner: ${e.message}; no image was replaced`);
  code = cancelled?.code ?? 1;
} finally {
  await cleanup();
}
process.exit(code);
