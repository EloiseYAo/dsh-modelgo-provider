/**
 * Image generation on one ModelGo site: which models can do it, the request,
 * and the files it leaves on disk.
 *
 * Two gateway protocols are spoken, as the site advertises them per model:
 *
 *   modelgo_images   POST /v1/modelgo/images       one closed parameter set for every model
 *   openai_images    POST /v1/images/generations   the OpenAI Images shape
 *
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

export const IMAGE_ROUTES = Object.freeze({
  modelgo_images: '/v1/modelgo/images',
  openai_images: '/v1/images/generations',
});

// Optional request fields each protocol documents. `n` is sent only above one:
// some models refuse the field outright.
const FIELDS = Object.freeze({
  modelgo_images: ['size', 'aspect_ratio', 'resolution', 'quality'],
  openai_images: ['size', 'quality'],
});

export const MAX_IMAGES = 4;
// The gateway answers once the image is ready. Node's fetch gives up at five minutes by itself.
const GENERATE_TIMEOUT_MS = 290_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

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

/**
 * The JSON body for one generation.
 * @throws when a parameter does not exist on the model's protocol; nothing is sent then.
 */
export function imageRequest(protocol, model, args) {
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

/** Media type from the file signature; the declared one is not trusted. */
export function sniffImage(data) {
  if (data.length < 12) return undefined;
  if (data.readUInt32BE(0) === 0x89504e47) return { mediaType: 'image/png', ext: 'png', width: data.length >= 24 ? data.readUInt32BE(16) : undefined, height: data.length >= 24 ? data.readUInt32BE(20) : undefined };
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { mediaType: 'image/jpeg', ext: 'jpg' };
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return { mediaType: 'image/webp', ext: 'webp' };
  if (data.toString('latin1', 0, 4) === 'GIF8') return { mediaType: 'image/gif', ext: 'gif' };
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
export async function generateImages({ site, apiKey, headers, protocol, body, signal, fetchImpl }) {
  let answer;
  try {
    answer = await fetchJson(`${site.baseURL}${IMAGE_ROUTES[protocol]}`, {
      apiKey, headers: { ...site.headers, ...headers }, signal, body, timeoutMs: GENERATE_TIMEOUT_MS, maxBytes: MAX_RESPONSE_BYTES, ...(fetchImpl ? { fetchImpl } : {}),
    });
  } catch (error) {
    // A cancelled call is the caller's doing, not a site failure.
    if (signal?.aborted) throw signal.reason;
    throw error;
  }
  const images = [];
  const problems = [];
  for (const item of Array.isArray(answer?.data) ? answer.data : []) {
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
  if (!images.length) throw new SiteError(`the site answered but no image could be kept (${problems[0] ?? 'empty result'})`, 'NO_IMAGE');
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
