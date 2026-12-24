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
  const media = swap(swap(css, '@media (hover:none)', touch ? '@media all' : '@media not all'), '@media (hover:hover)', touch ? '@media not all' : '@media all');
  return situation === 'hover' ? swap(media, '.mgo-item:hover', '.mgo-item') : media;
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
        for (const element of row.querySelectorAll('.mgo-tag,.mgo-peak-chip,.mgo-peak-now,.mgo-disc,.mgo-btn,.mgo-switch,.mgo-logo')) if (shows(element)) add(`[${element.className}]`, element, element.getBoundingClientRect());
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
        const [was, now] = ['.mgo-was', '.mgo-now'].map((part) => row.querySelector(part)?.getBoundingClientRect());
        // The struck-out price reads before the price in force: above it, or to its left on the same line.
        const struck = Boolean(was?.width) && (was.bottom <= now.top + 1 || was.right <= now.left);
        out.push({ case: root.dataset.case, width, id: name.title, covered: [...new Set(covered)], name: [label.clientWidth, label.scrollWidth], stacked: getComputedStyle(row.querySelector('.mgo-facts')).display === 'flex', struck });
      }
    }
  }
  document.body.textContent = '';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'measured', textContent: encodeURIComponent(JSON.stringify(out)) }));
};

/** The document the rows are measured in: `cases` maps a name to the HTML of a mounted page. */
export const documentOf = (css, cases, situation) => `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans CJK SC",sans-serif;background:#fff}${inSituation(css, situation)}*{transition:none!important;animation:none!important}</style><body>${Object.entries(cases).map(([name, html]) => `<div data-case="${esc(name)}"><div class="mgo-page">${html}</div></div>`).join('')}`;

/** Every model row of every case at every width: [{ case, width, id, covered, name: [shown, full], stacked, struck }]. */
export async function measureRows(chrome, { css, cases, widths, situation }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelgo-chrome-'));
  try {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `${documentOf(css, cases, situation)}<script>(${measure})(${JSON.stringify(widths)})</script>`);
    const args = ['--headless=new', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--window-size=1300,1000', '--dump-dom', `file://${page}`];
    const html = await new Promise((done, fail) => {
      execFile(chrome, args, { env: { ...process.env, HOME: dir }, timeout: 60_000, maxBuffer: 1 << 28 }, (error, stdout, stderr) => (/id="measured"/.test(stdout) ? done(stdout) : fail(new Error(`Chrome measured nothing: ${error?.message ?? ''}\n${stderr.slice(-2000)}`))));
    });
    return JSON.parse(decodeURIComponent(html.match(/<pre id="measured">([^<]*)<\/pre>/)[1]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
