/**
 * Lays out what browser.js mounted in a real Chrome and measures it: the one
 * thing the fake React cannot tell is whether two texts end up on top of each
 * other. No dependency: it runs the Chrome already on the machine, headless,
 * with a home and a profile of its own.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
  const media = swap(css, '@media (hover:hover)', touch ? '@media not all' : '@media all');
  // A background headless window can focus a button without matching :focus-visible.
  if (situation === 'keyboard') return swap(media, '.mgo-go:not(:focus-visible)', '.mgo-go:not(:focus-visible,[data-keyboard-focus])');
  return situation === 'hover' ? swap(media, '.mgo-item:not(:hover)', '.mgo-item:not(*)') : media;
};

/** Runs in Chrome: every model row at every width, what covers what and what is cut off. */
const measure = (widths, situation) => {
  const out = [];
  for (const root of document.querySelectorAll('[data-case]')) {
    for (const width of widths) {
      root.style.width = `${width}px`;
      for (const row of root.querySelectorAll('.mgo-item')) {
        if (situation === 'keyboard') {
          const button = row.querySelector('.mgo-go');
          button.focus({ preventScroll: true });
          button.toggleAttribute('data-keyboard-focus', !document.hasFocus() && document.activeElement === button);
        }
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
        const label = name.lastElementChild;
        const struck = Boolean(row.querySelector('.mgo-pcell .mgo-was'));
        const go = row.querySelector('.mgo-go');
        const goBox = go?.getBoundingClientRect();
        const reachable = Boolean(goBox?.width) && shows(go) && getComputedStyle(go).pointerEvents !== 'none' && goBox.right <= edge.right + 1;
        out.push({ case: root.dataset.case, width, id: name.title, reachable, covered: [...new Set(covered)], name: [label.clientWidth, label.scrollWidth], stacked: getComputedStyle(row.querySelector('.mgo-facts')).display === 'flex', struck });
      }
    }
  }
  document.body.textContent = '';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'measured', textContent: encodeURIComponent(JSON.stringify(out)) }));
};

/** The document the rows are measured in: `cases` maps a name to the HTML of a mounted page. */
export const documentOf = (css, cases, situation, dark) => `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans CJK SC",sans-serif;background:${dark ? '#151517' : '#fff'}}${inSituation(css, situation)}*{transition:none!important;animation:none!important}</style><body${dark ? ' data-ds-dark-theme' : ''}>${Object.entries(cases).map(([name, html]) => `<div data-case="${esc(name)}"><div class="mgo-page" data-mgo-panel>${html}</div></div>`).join('')}`;

/** Runs in Chrome: a whole page at every width, which texts lie on each other and what is wider than the page. */
const measureArea = (widths) => {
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
      const size = (selector) => { const el = root.querySelector(selector); return el ? parseFloat(getComputedStyle(el).fontSize) : undefined; };
      const rect = (selector) => root.querySelector(selector)?.getBoundingClientRect();
      const activity = rect('.mgo-box-activity'), trend = rect('.mgo-box-chart'), mix = rect('.mgo-mix');
      const aligned = (a, b) => Math.abs(a - b) < 0.5; // Fractional grid tracks can round to subpixels.
      const charts = activity && trend && mix ? {
        full: activity.bottom <= trend.top && aligned(activity.left, trend.left) && aligned(activity.right, mix.right),
        paired: aligned(trend.top, mix.top) && trend.right <= mix.left,
        stacked: trend.bottom <= mix.top && aligned(trend.width, mix.width),
      } : undefined;
      out.push({ case: root.dataset.case, width, charts, texts: boxes.map((box) => box.label), covered: [...covered],
        cut: [...root.querySelectorAll('.mgo-ellipsis')].filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.textContent} ${el.clientWidth}/${el.scrollWidth}`), lead: size('.mgo-promo li:first-child'), promo: size('.mgo-promo li:last-child'),
        figures: [...root.querySelectorAll('.mgo-usage-tiles .mgo-big')].map((el) => parseFloat(getComputedStyle(el).fontSize)),
        first: colours(root.querySelector('.mgo-usage-tiles .mgo-big .mgo-amt') ?? root.querySelector('.mgo-usage-tiles .mgo-big')) });
    }
  }
  document.body.textContent = '';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'measured', textContent: encodeURIComponent(JSON.stringify(out)) }));
};

/** Every model row of every case at every width: [{ case, width, id, covered, name: [shown, full], stacked, struck, reachable }]. */
export const measureRows = (chrome, options) => run(chrome, measure, options);
/** Every case, a whole page, at every width: [{ case, width, texts, covered, cut, lead, promo, figures, first }]. `first`: the first figure's colours. `dark` draws DSH's dark theme. */
export const measurePages = (chrome, options) => run(chrome, measureArea, options);

async function run(chrome, measure, { css, cases, widths, situation, dark }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-chrome-'));
  try {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `${documentOf(css, cases, situation, dark)}<script>(${measure})(${JSON.stringify(widths)}, ${JSON.stringify(situation)})</script>`);
    const args = ['--headless=new', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--window-size=1300,1000', '--dump-dom', `file://${page}`];
    const html = await new Promise((done, fail) => {
      execFile(chrome, args, { env: { ...process.env, HOME: dir }, timeout: 60_000, maxBuffer: 1 << 28 }, (error, stdout, stderr) => (/id="measured"/.test(stdout) ? done(stdout) : fail(new Error(`Chrome measured nothing: ${error?.message ?? ''}\n${stderr.slice(-2000)}`))));
    });
    return JSON.parse(decodeURIComponent(html.match(/<pre id="measured">([^<]*)<\/pre>/)[1]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
