/**
 * Image generation on one ModelGo site: which models can do it, the request,
 * and the files it leaves on disk.
 *
 * Three gateway protocols are spoken, as the site advertises them per model:
 *
 *   modelgo_images   POST /v1/modelgo/images       one closed parameter set for every model
 *   openai_images    POST /v1/images/generations   the OpenAI Images shape
 *
 *   gemini_generate_content_managed   POST /v1beta/models/{model}:generateContent
 *
 * https://modelgo.ai/docs/models/images/gemini-image
 * https://modelgo.ai/docs/models/images/unified
 * https://modelgo.ai/docs/models/images/generations
 *
 * The unified protocol is preferred: it names every refused parameter and the
 * values it would accept, before anything is charged.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchJson, redact, SiteError } from './util.js';

export const GEMINI_IMAGE = 'gemini_generate_content_managed';
export const IMAGE_ROUTES = Object.freeze({
  modelgo_images: '/v1/modelgo/images',
  openai_images: '/v1/images/generations',
  [GEMINI_IMAGE]: (model) => `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
});

// Optional request fields each protocol documents. `n` is sent only above one:
// some models refuse the field outright.
const FIELDS = Object.freeze({
  modelgo_images: ['size', 'aspect_ratio', 'resolution', 'quality'],
  openai_images: ['size', 'quality'],
});

export const MAX_IMAGES = 4;
// The gateway answers once the image is ready, which can take minutes even at the lowest quality.
const GENERATE_TIMEOUT_MS = 600_000;
// Where Node's fetch by itself stops waiting for an answer is five minutes; stay inside it without `patientFetch`.
const PLAIN_TIMEOUT_MS = 290_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

/**
 * The process-wide undici dispatcher, which is also where DSH puts the user's
 * proxy. Newer Node versions keep theirs in the second slot.
 */
const globalDispatcher = () => globalThis[Symbol.for('undici.globalDispatcher.2')] ?? globalThis[Symbol.for('undici.globalDispatcher.1')];

/**
 * `fetch` that keeps waiting for the answer's headers as long as its signal
 * allows. Giving up early would lose an image that is charged all the same.
 * The request still goes through the process-wide dispatcher, proxy included.
 * @returns `undefined` where this Node has no such dispatcher.
 */
export function patientFetch(limitMs) {
  // Reading it first makes Node set the slot up.
  void globalThis.Request;
  if (typeof globalDispatcher()?.dispatch !== 'function') return undefined;
  const dispatcher = { dispatch: (options, handler) => globalDispatcher().dispatch({ ...options, headersTimeout: limitMs, bodyTimeout: limitMs }, handler) };
  return (url, init) => fetch(url, { ...init, dispatcher });
}

const IMAGE_ID = /(image|imagen|seedream)/i;

/** Judged from the listing alone; only these are worth an endpoints read. */
export function mayBeImageModel(entry) {
  if (entry.output?.length) return entry.output.includes('image');
  return IMAGE_ID.test(entry.id);
}

/** The protocol to use for a model advertising `codes`, or `undefined` when none is supported here. */
export function imageProtocol(codes) {
  return Object.keys(IMAGE_ROUTES).find((code) => codes?.includes(code));
}

// A single non-streaming request, never fan out one tool call into multiple billed requests.
function geminiRequest(model, args) {
  if (args.n > 1 || args.quality) throw new Error('Gemini takes one image per request and no quality parameter. Nothing was sent.');
  if (args.resolution && args.size) throw new Error('Use either resolution or size for Gemini. Nothing was sent.');
  const imageConfig = {};
  if (args.aspect_ratio) imageConfig.aspectRatio = args.aspect_ratio;
  const tier = args.resolution || args.size;
  if (tier) {
    const size = tier.toLowerCase() === '512px' ? '512px' : tier.toUpperCase();
    const sizes = {
      'gemini-3.1-flash-lite-image': ['1K'],
      'gemini-3-pro-image': ['1K', '2K', '4K'],
      'gemini-3.1-flash-image': ['512px', '1K', '2K', '4K'],
    };
    const allowed = Object.hasOwn(sizes, model) ? sizes[model] : undefined;
    if (allowed ? !allowed.includes(size) : !/^(?:512px|[1-9]\d*K)$/.test(size)) {
      throw new Error(`Use a Gemini image size tier (${allowed?.join(', ') ?? 'for example 1K'}), or omit it. Nothing was sent.`);
    }
    imageConfig.imageSize = size;
  }
  return {
    contents: [{ role: 'user', parts: [{ text: args.prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'], ...(Object.keys(imageConfig).length ? { imageConfig } : {}) },
  };
}

// Skip text, internal thought images and remote file references. Decode using the same size and format checks as Images.
function geminiItems(answer) {
  const items = [];
  for (const candidate of Array.isArray(answer?.candidates) ? answer.candidates : []) {
    const parts = candidate?.content?.parts;
    for (const part of Array.isArray(parts) ? parts : []) {
      const inline = part?.inlineData ?? part?.inline_data;
      if (!part?.thought && inline?.data) items.push({ b64_json: inline.data });
    }
  }
  return items;
}

// The finish reasons that say nothing went wrong: no explanation in themselves.
const PLAIN_FINISH = new Set(['STOP', 'FINISH_REASON_UNSPECIFIED']);
const MAX_REASON = 300;

/**
 * Why Gemini sent no picture, in its own words: what blocked the prompt or the picture, and any text it answered with
 * instead (not its thinking). A safety refusal arrives as an ordinary 200, so nothing else reports it.
 * @returns one short line, or `undefined` when the answer gives no reason.
 */
function geminiReason(answer, apiKey) {
  const said = new Set();
  const add = (value, label = '') => {
    if (typeof value !== 'string') return;
    // Cleaned before it is shortened, so a key cut in half cannot slip past.
    const line = redact(value, apiKey).replace(/[\s\p{Cc}]+/gu, ' ').trim();
    if (line) said.add(`${label}${line.length > MAX_REASON ? `${line.slice(0, MAX_REASON)}…` : line}`);
  };
  add(answer?.promptFeedback?.blockReason, 'prompt blocked: ');
  add(answer?.promptFeedback?.blockReasonMessage);
  for (const candidate of Array.isArray(answer?.candidates) ? answer.candidates : []) {
    if (!PLAIN_FINISH.has(candidate?.finishReason)) add(candidate?.finishReason, 'stopped: ');
    add(candidate?.finishMessage);
    const parts = candidate?.content?.parts;
    add((Array.isArray(parts) ? parts : []).filter((part) => !part?.thought && typeof part?.text === 'string').map((part) => part.text).join(' '), 'the model said: ');
  }
  return said.size ? [...said].join('; ') : undefined;
}

/**
 * The JSON body for one generation.
 * @throws when a parameter does not exist on the model's protocol; nothing is sent then.
 */
export function imageRequest(protocol, model, args) {
  if (protocol === GEMINI_IMAGE) return geminiRequest(model, args);
  const body = { model, prompt: args.prompt };
  if (args.n > 1) body.n = args.n;
  for (const field of ['size', 'aspect_ratio', 'resolution', 'quality']) {
    if (args[field] === undefined) continue;
    if (!FIELDS[protocol].includes(field)) {
      throw new Error(`"${model}" does not take ${field} on this site; use ${FIELDS[protocol].join(' or ')} instead, or leave it out. Nothing was sent.`);
    }
    body[field] = args[field];
  }
  // Delivered in the answer itself, so there is no link to keep secret or to expire.
  if (protocol === 'modelgo_images') body.response_format = 'b64_json';
  return body;
}

/** Pixel size from a JPEG's frame header, or `{}`. */
function jpegSize(data) {
  for (let at = 2; at + 9 < data.length && data[at] === 0xff;) {
    const marker = data[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    // Start-of-frame markers; C4, C8 and CC in the same range are something else.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
    at += 2 + data.readUInt16BE(at + 2);
  }
  return {};
}

/** Pixel size from a WebP's first chunk, or `{}`. */
function webpSize(data) {
  if (data.length < 30) return {};
  switch (data.toString('latin1', 12, 16)) {
    case 'VP8X': return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
    case 'VP8L': { const bits = data.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }; }
    case 'VP8 ': return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
    default: return {};
  }
}

/** Media type and size from the file itself; the declared ones are not trusted. */
export function sniffImage(data) {
  if (data.length < 12) return undefined;
  if (data.readUInt32BE(0) === 0x89504e47) return { mediaType: 'image/png', ext: 'png', width: data.length >= 24 ? data.readUInt32BE(16) : undefined, height: data.length >= 24 ? data.readUInt32BE(20) : undefined };
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { mediaType: 'image/jpeg', ext: 'jpg', ...jpegSize(data) };
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return { mediaType: 'image/webp', ext: 'webp', ...webpSize(data) };
  if (data.toString('latin1', 0, 4) === 'GIF8') return { mediaType: 'image/gif', ext: 'gif', width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  return undefined;
}

/**
 * Fetch one result link. The key is not sent: the link is its own credential,
 * which is also why no error here repeats it.
 */
async function download(url, site, { signal, fetchImpl = fetch }) {
  let target;
  try { target = new URL(url); } catch { throw new Error('the result link is not a URL'); }
  if (target.protocol !== 'https:' && target.origin !== new URL(site.baseURL).origin) throw new Error('the result link is not https');
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetchImpl(target, { signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)].filter(Boolean)) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES) throw new Error('the image is too large');
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (attempt === 3) throw new Error(/^(HTTP \d+|the image)/.test(error?.message) ? error.message : 'network error');
    }
  }
}

/**
 * Generate images.
 * @returns the decoded images, and how many results the site could not deliver.
 * @throws SiteError from the request, or Error when nothing usable came back.
 */
export async function generateImages({ site, apiKey, headers, protocol, model, body, signal, fetchImpl }) {
  const route = IMAGE_ROUTES[protocol];
  const endpoint = typeof route === 'function' ? route(model) : route;
  let answer;
  const patient = fetchImpl ?? patientFetch(GENERATE_TIMEOUT_MS);
  try {
    answer = await fetchJson(`${site.baseURL}${endpoint}`, {
      apiKey, headers: { ...site.headers, ...headers }, signal, body, timeoutMs: patient ? GENERATE_TIMEOUT_MS : PLAIN_TIMEOUT_MS, maxBytes: MAX_RESPONSE_BYTES, ...(patient ? { fetchImpl: patient } : {}),
    });
  } catch (error) {
    // A cancelled call is the caller's doing, not a site failure.
    if (signal?.aborted) throw signal.reason;
    throw error;
  }
  const images = [];
  const problems = [];
  const items = protocol === GEMINI_IMAGE ? geminiItems(answer) : answer?.data;
  for (const item of Array.isArray(items) ? items : []) {
    try {
      if (item?.error) throw new Error(redact(item.error.message ?? 'not generated', apiKey));
      const data = typeof item?.b64_json === 'string' && item.b64_json
        ? Buffer.from(item.b64_json, 'base64')
        : typeof item?.url === 'string' ? await download(item.url, site, { signal, fetchImpl }) : undefined;
      if (!data) throw new Error('the result carried no image');
      if (data.length > MAX_IMAGE_BYTES) throw new Error('the image is too large');
      const kind = sniffImage(data);
      if (!kind) throw new Error('the result is not a PNG, JPEG, WebP or GIF image');
      images.push({ data, ...kind, width: kind.width ?? item.width, height: kind.height ?? item.height });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      problems.push(error.message);
    }
  }
  if (!images.length) {
    const reason = problems[0] ?? (protocol === GEMINI_IMAGE ? geminiReason(answer, apiKey) : undefined) ?? 'empty result';
    throw new SiteError(`the site answered but no image could be kept (${reason})`, 'NO_IMAGE');
  }
  return { images, problems };
}

/** Names this plugin gives its files; the only ones it will serve back to the page. */
export const IMAGE_FILE = /^modelgo-\d{8}-\d{6}-[0-9a-f]{6}-\d\.(png|jpg|webp|gif)$/;

const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
export const mediaTypeOf = (file) => MEDIA_TYPES[file.split('.').at(-1)];

/** Write each image to its own file, readable by this user only. */
export async function saveImages(dir, images, now = new Date()) {
  await mkdir(dir, { recursive: true });
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const batch = randomBytes(3).toString('hex');
  const saved = [];
  for (const [i, image] of images.entries()) {
    const file = path.join(dir, `modelgo-${stamp}-${batch}-${i + 1}.${image.ext}`);
    await writeFile(file, image.data, { flag: 'wx', mode: 0o600 });
    saved.push({ path: file, mediaType: image.mediaType, bytes: image.data.length, ...(image.width && image.height ? { width: image.width, height: image.height } : {}) });
  }
  return saved;
}
