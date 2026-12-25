/**
 * Lays out what browser.js mounted in a real Chrome and measures it: the one
 * thing the fake React cannot tell is whether two texts end up on top of each
 * other. No dependency: it runs the Chrome already on the machine, headless,
 * with a home and a profile of its own.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runChrome, startChrome } from '../../scripts/chrome.mjs';

const PLACES = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
};
/** The Chrome to use: CHROME_PATH, or where it is normally installed. */
export const chromePath = () => [process.env.CHROME_PATH, ...(PLACES[process.platform] ?? [])].find((file) => file && fs.existsSync(file));

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const attribute = (name, value) => {
  if (name === 'style') return ` style="${esc(Object.entries(value).map(([key, v]) => `${key.startsWith('--') ? key : kebab(key)}:${typeof v === 'number' && /width|height|size|gap|margin|padding|top|left|right|bottom/i.test(key) ? `${v}px` : v}`).join(';'))}"`;
  const html = { className: 'class', htmlFor: 'for' }[name] ?? (/^(stroke|fill|clip|stop)[A-Z]/.test(name) ? kebab(name) : name);
  return ` ${html}="${value === true ? '' : esc(value)}"`;
};
/** The mounted tree as HTML. */
export const toHtml = (node) => {
  if (Array.isArray(node)) return node.map(toHtml).join('');
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return esc(node);
  if (typeof node.type !== 'string') return toHtml(node.children);
  const { dangerouslySetInnerHTML: raw, children, key, ref, ...props } = node.props;
  const attributes = Object.entries(props).filter(([, value]) => value != null && value !== false && typeof value !== 'function').map(([name, value]) => attribute(name, value)).join('');
  return ['input', 'img', 'br'].includes(node.type) ? `<${node.type}${attributes}>` : `<${node.type}${attributes}>${raw?.__html ?? toHtml(node.children)}</${node.type}>`;
};

/**
 * The page's styles as they apply in one situation. Headless Chrome has no
 * pointer to hover with, and whether it claims to have one differs by machine,
 * so the hover rules are switched on or off in the text.
 */
const inSituation = (css, situation) => {
  const swap = (text, from, to) => { if (!text.includes(from)) throw new Error(`client.js has no "${from}" any more; test/support/render.js relies on it`); return text.replaceAll(from, to); };
  const touch = situation === 'touch';
  const media = swap(swap(css, '@media (hover:none)', touch ? '@media all' : '@media not all'), '@media (hover:hover)', touch ? '@media not all' : '@media all');
  return situation === 'hover' ? swap(media, '.mgo-item:not(:hover)', '.mgo-item:not(*)') : media;
};

/** Runs in Chrome: every model row at every width, what covers what and what is cut off. */
const measure = (widths) => {
  const out = [];
  for (const root of document.querySelectorAll('[data-case]')) {
    for (const width of widths) {
      root.style.width = `${width}px`;
      for (const row of root.querySelectorAll('.mgo-item')) {
        const name = row.querySelector('.mgo-name');
        const edge = row.getBoundingClientRect();
        const boxes = [];
        const add = (label, element, rect) => {
          const box = { label, element, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
          // Only the part that shows: a cut-off name covers nothing.
          for (let up = element; up && up !== row; up = up.parentElement) {
            if (getComputedStyle(up).overflowX === 'visible') continue;
            const clip = up.getBoundingClientRect();
            Object.assign(box, { left: Math.max(box.left, clip.left), top: Math.max(box.top, clip.top), right: Math.min(box.right, clip.right), bottom: Math.min(box.bottom, clip.bottom) });
          }
          if (box.right - box.left > 0 && box.bottom - box.top > 0) boxes.push(box);
        };
        const shows = (element) => { for (let up = element; up && up !== row; up = up.parentElement) if (getComputedStyle(up).opacity === '0') return false; return true; };
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          if (!text.data.trim() || text.parentElement.closest('svg') || !shows(text.parentElement)) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          for (const rect of range.getClientRects()) add(text.data.trim(), text.parentElement, rect);
        }
        for (const element of row.querySelectorAll('.mgo-tag,.mgo-peak-chip,.mgo-peak-now,.mgo-disc,.mgo-btn,.mgo-rename,.mgo-switch,.mgo-logo')) if (shows(element)) add(`[${element.className}]`, element, element.getBoundingClientRect());
        const covered = [];
        boxes.forEach((a, i) => {
          if (a.right > edge.right + 1 || a.left < edge.left - 1 || a.bottom > edge.bottom + 1) covered.push(`${a.label} sticks out of the row`);
          for (const b of boxes.slice(i + 1)) {
            if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
            const [x, y] = [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)];
            if (x > 1 && y > 1.5) covered.push(`${a.label} × ${b.label}`);
          }
        });
        // The tallest strip of the row with nothing to see in it, from edge to edge.
        let [blank, seen] = [0, edge.top];
        for (const box of boxes.toSorted((a, b) => a.top - b.top)) { blank = Math.max(blank, box.top - seen); seen = Math.max(seen, box.bottom); }
        blank = Math.max(blank, edge.bottom - seen);
        const label = name.lastElementChild;
        const struck = Boolean(row.querySelector('.mgo-pcell .mgo-was'));
        const go = row.querySelector('.mgo-go');
        const goBox = go?.getBoundingClientRect();
        const context = Boolean(row.querySelector('.mgo-context').getBoundingClientRect().width);
        // A button on a line of its own, against the start of the price line under it.
        const facts = row.querySelector('.mgo-facts').getBoundingClientRect();
        const wrapped = goBox.top >= name.getBoundingClientRect().bottom - 1 ? Math.min(goBox.left, row.querySelector('.mgo-rename').getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1 ? row.querySelector('.mgo-rename').getBoundingClientRect().left : Infinity) - facts.left : 0;
        const pencil = row.querySelector('.mgo-rename').getBoundingClientRect();
        // Side by side or on two lines, the room between Rename and New chat.
        const apart = Math.max(goBox.left - pencil.right, goBox.top - pencil.bottom);
        const reachable = Boolean(goBox?.width) && shows(go) && getComputedStyle(go).pointerEvents !== 'none' && goBox.right <= edge.right + 1;
        out.push({ case: root.dataset.case, width, id: name.title, height: edge.height, blank, context, wrapped, reachable, pencil: [pencil.width, pencil.height, apart], covered: [...new Set(covered)], name: [label.clientWidth, label.scrollWidth], stacked: getComputedStyle(row.querySelector('.mgo-facts')).display === 'flex', struck });
      }
    }
  }
  document.body.textContent = '';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'measured', textContent: encodeURIComponent(JSON.stringify(out)) }));
};

/** The document the rows are measured in: `cases` maps a name to the HTML of a mounted page. */
export const documentOf = (css, cases, situation, dark) => `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans CJK SC",sans-serif;background:${dark ? '#151517' : '#fff'}}${inSituation(css, situation)}*{transition:none!important;animation:none!important}</style><body${dark ? ' data-ds-dark-theme' : ''}>${Object.entries(cases).map(([name, html]) => `<div data-case="${esc(name)}"><div class="mgo-page" data-mgo-panel>${html}</div></div>`).join('')}`;

/** Runs in Chrome: a whole page at every width, which texts lie on each other and what is wider than the page. */
const measureArea = (widths, dark) => {
  const out = [];
  /** A text's colour and what is painted behind it, as [r, g, b], whatever notation the styles use. */
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const colours = (el) => {
    if (!el) return undefined;
    const grounds = [];
    for (let up = el; up; up = up.parentElement) grounds.unshift(getComputedStyle(up).backgroundColor);
    const paint = (list) => { pen.fillStyle = '#fff'; pen.fillRect(0, 0, 1, 1); for (const colour of list) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    return { ink: paint([...grounds, getComputedStyle(el).color]), ground: paint(grounds) };
  };
  const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (el) => { const { ink, ground } = colours(el); const [a, b] = [light(ink), light(ground)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  for (const root of document.querySelectorAll('[data-case]')) {
    for (const width of widths) {
      root.style.width = `${width}px`;
      const edge = root.getBoundingClientRect();
      const boxes = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const element = text.parentElement;
        if (!text.data.trim() || element.closest('svg,.mgo-vh,.mgo-hover-tip,style') || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        for (const rect of range.getClientRects()) {
          const box = { label: text.data.trim(), element, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
          // Only the part that shows: scrolled or cut-off text covers nothing.
          for (let up = element; up && up !== root; up = up.parentElement) {
            if (getComputedStyle(up).overflowX === 'visible') continue;
            const clip = up.getBoundingClientRect();
            Object.assign(box, { left: Math.max(box.left, clip.left), top: Math.max(box.top, clip.top), right: Math.min(box.right, clip.right), bottom: Math.min(box.bottom, clip.bottom) });
          }
          if (box.right - box.left > 0 && box.bottom - box.top > 0) boxes.push(box);
        }
      }
      const covered = new Set();
      boxes.forEach((a, i) => {
        if (a.right > edge.right + 1 || a.left < edge.left - 1) covered.add(`${a.label} sticks out of the page`);
        for (const b of boxes.slice(i + 1)) {
          if (a.element === b.element) continue;
          const [x, y] = [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)];
          if (x > 1 && y > 3) covered.add(`${a.label} × ${b.label}`);
        }
      });
      const promo = [...root.querySelectorAll('.mgo-promo li')].map((item) => {
        const { fontSize, fontWeight, color } = getComputedStyle(item);
        return { fontSize, fontWeight, color };
      });
      const rect = (selector) => root.querySelector(selector)?.getBoundingClientRect();
      const activity = rect('.mgo-box-activity'), trend = rect('.mgo-box-chart'), mix = rect('.mgo-mix');
      const aligned = (a, b) => Math.abs(a - b) < 0.5; // Fractional grid tracks can round to subpixels.
      const day = rect('.mgo-heat .mgo-heat-day[tabindex]');
      const charts = activity && trend && mix ? {
        square: day && day.width > 0 && Math.abs(day.width - day.height) < 1,
        full: activity.bottom <= trend.top && aligned(activity.left, trend.left) && aligned(activity.right, mix.right),
        paired: aligned(trend.top, mix.top) && trend.right <= mix.left,
        stacked: trend.bottom <= mix.top && aligned(trend.width, mix.width),
      } : undefined;
      const recommendations = [...root.querySelectorAll('.mgo-use-footer')].map((footer) => {
        const price = footer.querySelector('.mgo-now')?.getBoundingClientRect();
        const badge = footer.querySelector('.mgo-rate')?.getBoundingClientRect();
        const button = footer.querySelector('button')?.getBoundingClientRect();
        return { top: button?.top, inline: price && button && price.right <= button.left &&
          (!badge || (price.right <= badge.left && badge.right <= button.left && aligned(price.top + price.bottom, badge.top + badge.bottom))) &&
          price.top >= button.top && price.bottom <= button.bottom && button.right <= footer.getBoundingClientRect().right + 1 };
      });
      out.push({ case: root.dataset.case, width, charts, recommendations, ...(dark ? { faint: [...new Set(boxes.map((box) => box.element))].filter((el) => !el.closest(':disabled') && contrast(el) < 3).map((el) => `${el.textContent.trim().slice(0, 40)} ${contrast(el).toFixed(2)}`) } : {}), texts: boxes.map((box) => box.label), covered: [...covered],
        cut: [...root.querySelectorAll('.mgo-ellipsis')].filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.textContent} ${el.clientWidth}/${el.scrollWidth}`), promo,
        figures: [...root.querySelectorAll('.mgo-usage-tiles .mgo-big')].map((el) => parseFloat(getComputedStyle(el.querySelector('.mgo-amt') ?? el).fontSize)),
        first: colours(root.querySelector('.mgo-usage-tiles .mgo-big .mgo-amt') ?? root.querySelector('.mgo-usage-tiles .mgo-big')) });
    }
  }
  document.body.textContent = '';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'measured', textContent: encodeURIComponent(JSON.stringify(out)) }));
};

/** Every model row of every case at every width: [{ case, width, id, height, blank, context, wrapped, covered, name: [shown, full], stacked, struck, reachable, pencil: [width, height, room to New chat] }]. */
export const measureRows = (chrome, options) => run(chrome, measure, options);
/** Every case, a whole page, at every width: [{ case, width, texts, covered, cut, lead, promo, figures, first }]. `first`: the first figure's colours. `dark` draws DSH's dark theme, and adds `faint`: the texts too close in colour to what is behind them. */
export const measurePages = (chrome, options) => run(chrome, measureArea, options);

/**
 * A page in a Chrome that is really pointed at, typed in and touched: `use({ evaluate, move, click, tap, tab, rested })`.
 * It has the styles and the markup, not the page's scripts. Focus is as in a window in front, so `:focus-visible` is Chrome's own.
 */
async function withPage(chrome, { css, html, width }, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-page-'));
  const file = path.join(dir, 'page.html');
  // As the styles are written: this Chrome has a mouse, so nothing is swapped but what a machine may say about it.
  fs.writeFileSync(file, `${documentOf(css, { page: html }, 'rest')}<style>[data-case]{width:${width}px;padding-top:200px}</style>`);
  const { child, close } = startChrome(chrome, ['--remote-debugging-pipe', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map();
  const gone = new Promise((done) => { child.once('close', done); child.once('error', done); });
  const fail = (error) => { for (const { reject } of waiting.values()) reject(error); waiting.clear(); };
  void gone.then(() => fail(new Error('Chrome is gone')));
  const timer = setTimeout(() => { fail(new Error('Chrome did not answer')); void close(); }, 60_000);
  child.stdio[3].on('error', () => {});
  let rest = '';
  child.stdio[4].setEncoding('utf8').on('data', (data) => {
    const messages = (rest + data).split('\0');
    rest = messages.pop();
    for (const message of messages.map((text) => JSON.parse(text))) {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message)); else call?.resolve(message.result);
    }
  });
  let id = 0;
  let sessionId;
  const send = (method, params = {}) => new Promise((resolve, reject) => { id += 1; waiting.set(id, { resolve, reject }); child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`); });
  const evaluate = async (expression) => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true }); if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text); return result.value; };
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Emulation.setDeviceMetricsOverride', { width: width + 32, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.navigate', { url: `file://${file}` });
    for (const until = Date.now() + 20_000; !(await evaluate(`location.protocol === 'file:' && document.readyState === 'complete'`));) {
      if (Date.now() > until) throw new Error('the page did not load');
      await new Promise((done) => setTimeout(done, 20));
    }
    const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    return await use({
      evaluate, move,
      async click(x, y) {
        await move(x, y);
        for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      },
      // A finger down and up, not Input.synthesizeTapGesture: on Linux that one clicks nothing, not even a plain button.
      async tap(x, y) {
        await send('Emulation.setTouchEmulationEnabled', { enabled: true });
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await send('Emulation.setTouchEmulationEnabled', { enabled: false });
      },
      async tab() { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); },
      /** Nothing pointed at, nothing focused. */
      async rested() { await evaluate('document.activeElement.blur()'); await move(1, 1); },
    });
  } finally {
    clearTimeout(timer);
    try { await close(); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  }
}

/** What follows a click or a tap may still be on its way: `ask` until it says yes, for a while. */
const soon = async (ask) => { for (const until = Date.now() + 3000; Date.now() < until;) { if (await ask()) return true; await new Promise((done) => setTimeout(done, 25)); } return ask(); };
/** In the page: the note of an element (`.mgo-hover-tip`) is there to read. */
const noteShows = (el) => `(() => { const tip = ${el}.querySelector('.mgo-hover-tip'); const box = tip?.getBoundingClientRect(); return Boolean(box?.width && box.height && tip.checkVisibility({ opacityProperty: true, visibilityProperty: true })); })()`;
/** In the page: the middle of an element, scrolled into view. */
const middle = (el) => `(() => { const el = ${el}; el.scrollIntoView({ block: 'center' }); const box = el.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; })()`;

/** Which notes a reader gets to see, pointing at each element of `selector`, reaching it with Tab and tapping it: [{ text, before, hover, key, tap }]. */
export const measureTips = (chrome, { selector, ...page }) => withPage(chrome, page, async ({ evaluate, move, tap, tab, rested }) => {
  const out = [];
  for (let i = 0, count = await evaluate(`document.querySelectorAll('${selector}').length`); i < count; i += 1) {
    const el = `document.querySelectorAll('${selector}')[${i}]`;
    const sees = () => evaluate(noteShows(el));
    const [x, y] = await evaluate(middle(el));
    await rested();
    const seen = { text: await evaluate(`${el}.querySelector('.mgo-hover-tip')?.textContent ?? ''`), before: await sees() };
    await move(x, y);
    seen.hover = await sees();
    await rested();
    // From just before it, one Tab.
    await evaluate(`(() => { const from = document.createElement('span'); from.tabIndex = -1; ${el}.before(from); from.focus(); })()`);
    await tab();
    seen.key = (await evaluate(`document.activeElement === ${el}`)) && await sees();
    await rested();
    await tap(x, y);
    seen.tap = await soon(sees);
    out.push(seen);
  }
  return out;
});

/** Tab through every model row, nothing pointed at: what it stops at, whether that shows then, and whether the row keeps its height: [{ id, stop, shows, ring, still }]. */
export const measureKeys = (chrome, page) => withPage(chrome, page, async ({ evaluate, tab, rested }) => {
  await rested();
  await evaluate(`(() => { window.heights = new Map([...document.querySelectorAll('.mgo-item')].map((row) => [row, row.getBoundingClientRect().height])); const from = document.createElement('span'); from.tabIndex = -1; document.querySelector('.mgo-item').before(from); from.focus(); })()`);
  const out = [];
  for (let n = 0; n < 200; n += 1) {
    await tab();
    const at = await evaluate(`(() => { const el = document.activeElement; const row = el.closest('.mgo-item'); if (!row) return null; const box = el.getBoundingClientRect();
      return { id: row.querySelector('.mgo-name').title, stop: ['mgo-rename', 'mgo-go', 'mgo-tag-btn', 'mgo-vis', 'mgo-rate', 'mgo-switch'].find((name) => el.classList.contains(name)), shows: box.width > 0 && getComputedStyle(el).opacity === '1', ring: el.matches(':focus-visible'), still: row.getBoundingClientRect().height === window.heights.get(row) }; })()`);
    if (!at) break;
    out.push(at);
  }
  return out;
});

/**
 * Pressing parts of the image models' rows, with the mouse and with a finger. `badges`: after pressing each discount
 * badge, [{ how, note, chosen, asked }]: its note shows, the model chosen, how many times a choice was made (each is
 * saved). `rows`: the same after pressing a row at its name, its price, its padding and, where it has a badge, beside that.
 */
export const measurePicks = (chrome, page) => withPage(chrome, page, async ({ evaluate, click, tap, rested }) => {
  await evaluate(`window.asked = 0; document.addEventListener('change', () => { window.asked += 1; }, true)`);
  const state = () => evaluate(`({ chosen: document.querySelector('.mgo-art-list input:checked')?.value ?? '', asked: window.asked })`);
  const fresh = async () => { await rested(); await evaluate(`window.asked = 0; for (const input of document.querySelectorAll('.mgo-art-list input')) input.checked = false`); };
  const [badges, rows] = [[], []];
  for (const [how, press] of [['mouse', click], ['finger', tap]]) {
    for (let i = 0, count = await evaluate(`document.querySelectorAll('.mgo-art-list .mgo-rate').length`); i < count; i += 1) {
      const el = `document.querySelectorAll('.mgo-art-list .mgo-rate')[${i}]`;
      await fresh();
      await press(...await evaluate(middle(el)));
      const note = await soon(() => evaluate(noteShows(el)));
      // A choice would come with the same click; give a late one time to be seen.
      await new Promise((done) => setTimeout(done, 100));
      badges.push({ how, note, ...await state() });
    }
    for (let i = 0, count = await evaluate(`document.querySelectorAll('.mgo-art-list .mgo-pick').length`); i < count; i += 1) {
      const row = `document.querySelectorAll('.mgo-art-list .mgo-pick')[${i}]`;
      const places = {
        name: middle(`${row}.querySelector('.mgo-art-id>span')`), price: middle(`${row}.querySelector('.mgo-pick-price')`),
        // The left edge, inside the row's padding.
        edge: `(() => { ${row}.scrollIntoView({ block: 'center' }); const box = ${row}.getBoundingClientRect(); return [box.left + 5, box.top + box.height / 2]; })()`,
      };
      // Chrome takes a finger a few pixels off a badge as meant for it, so a finger goes a little further.
      if (await evaluate(`Boolean(${row}.querySelector('.mgo-rate'))`)) for (const off of [how === 'mouse' ? 6 : 12, 60]) places[`${off}px right of the badge`] = `(() => { ${row}.scrollIntoView({ block: 'center' }); const box = ${row}.querySelector('.mgo-rate').getBoundingClientRect(); return [Math.min(box.right + ${off}, ${row}.getBoundingClientRect().right - 5), box.top + box.height / 2]; })()`;
      for (const [place, where] of Object.entries(places)) {
        await fresh();
        await press(...await evaluate(where));
        const id = await evaluate(`${row}.querySelector('input').value`);
        await soon(async () => (await state()).asked > 0);
        rows.push({ how, place, id, ...await state() });
      }
    }
  }
  return { badges, rows };
});

async function run(chrome, measure, { css, cases, widths, situation, dark }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-page-'));
  try {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `${documentOf(css, cases, situation, dark)}<script>(${measure})(${JSON.stringify(widths)}, ${dark === true})</script>`);
    const { stdout, stderr, error } = await runChrome(chrome, ['--window-size=1300,1000', '--dump-dom', `file://${page}`]);
    const measured = stdout.match(/<pre id="measured">([^<]*)<\/pre>/);
    if (!measured) throw new Error(`Chrome measured nothing: ${error?.message ?? ''}\n${stderr.slice(-2000)}`);
    return JSON.parse(decodeURIComponent(measured[1]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
