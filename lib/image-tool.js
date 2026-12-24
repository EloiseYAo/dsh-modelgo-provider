/**
 * The `modelgo_generate_image` tool definition. Plain data and functions with
 * no host import: the registry takes the definition as it is, and the tests can
 * run it without a DSH install.
 *
 * The result is text only. An image block would be replayed to the conversation
 * model on every later request, and a model without image input refuses the
 * whole conversation then. The web page draws the picture on the tool card from
 * the saved file instead (client.js).
 */
import { MAX_IMAGES } from './images.js';

export const IMAGE_TOOL = 'modelgo_generate_image';

const text = (description) => ({ type: 'string', description });
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['prompt'],
  properties: {
    prompt: text('What the image should show, in full: subject, style, composition, and any text it must contain.'),
    n: { type: 'integer', description: `How many images, 1 to ${MAX_IMAGES}. Each one is charged. Default 1.` },
    size: text('Width x height such as 1024x1024 or 1536x1024, or a tier such as 1K or 2K on models that use tiers. Omit for the model default.'),
    aspect_ratio: text('Such as 16:9, on models that take a ratio instead of a size. Omit unless needed.'),
    resolution: text('Resolution tier, on models that use one. Omit unless needed.'),
    quality: text('Such as low, medium or high. Higher costs more. Omit for the model default.'),
  },
};

/** The call's arguments, trimmed, or an error naming what to fix. */
export function parseImageArgs(raw) {
  const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const unknown = Object.keys(args).filter((key) => !Object.hasOwn(PARAMETERS.properties, key));
  if (unknown.length) throw new Error(`unknown argument ${unknown.join(', ')}`);
  const out = {};
  for (const key of Object.keys(PARAMETERS.properties)) {
    const value = args[key];
    if (value === undefined || value === null || value === '') continue;
    if (key === 'n') {
      if (!Number.isInteger(value) || value < 1 || value > MAX_IMAGES) throw new Error(`n must be a whole number from 1 to ${MAX_IMAGES}`);
      out.n = value;
    } else {
      if (typeof value !== 'string') throw new Error(`${key} must be a string`);
      if (value.trim()) out[key] = value.trim();
    }
  }
  if (!out.prompt) throw new Error('prompt must not be empty');
  return out;
}

const size = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** What the conversation model reads back. The page finds the files by these lines. */
export function renderImageResult(value) {
  return [
    `Generated ${value.images.length} image(s) with ${value.model}:`,
    ...value.images.map((i) => `- ${i.path} (${i.width ? `${i.width}x${i.height}, ` : ''}${size(i.bytes)})`),
    ...(value.problems?.length ? [`${value.problems.length} more could not be kept: ${value.problems[0]}`] : []),
    'The files are saved at these paths. The web and desktop app shows them under your reply by itself, so do not embed them in Markdown or present them again; just say they are ready. You have not seen them: do not describe details you cannot know.',
  ].join('\n');
}

/**
 * What a refusal for want of money is about (lib/refusal.js). Only the balance can be topped up;
 * a 402 that does not say which it is, is told without a guess.
 */
const REFUSED = {
  billing_insufficient: 'The ModelGo account balance is too low for this image. Nothing was generated. The user can top up in the ModelGo console and then ask again.',
  api_key_limit_reached: 'The limit of this ModelGo key is used up. Nothing was generated. The user can raise the limit in the ModelGo console, or ask again after it resets.',
  key_budget_limit_reached: 'The budget of this ModelGo key is used up. Nothing was generated. The user can raise the budget, or ask again after it resets.',
  workspace_budget_limit_reached: 'The budget of the ModelGo workspace is used up. Nothing was generated. The user can ask the workspace admin.',
  member_budget_limit_reached: 'The user\'s member budget in the ModelGo workspace is used up. Nothing was generated. The user can ask the workspace admin.',
};

/**
 * A failed request in words the conversation model can act on. It says when
 * money may already have been spent, so that it does not simply try again.
 */
export function explainImageError(error, { model, protocol }) {
  if (error?.refusal) return REFUSED[error.refusal];
  if (error?.status === 402) return 'ModelGo refused to charge for this image (HTTP 402). Nothing was generated. The user can check the balance, limits and budgets in the ModelGo console.';
  const unified = protocol === 'modelgo_images';
  if (error?.details?.length) {
    const list = error.details.map((d) => `${d.param}: ${d.reason ?? d.code}${d.allowed ? ` (allowed: ${d.allowed.join(', ')})` : ''}`).join('; ');
    return `ModelGo refused the parameters${unified ? ' and charged nothing' : ''}. ${list}`;
  }
  switch (error?.code) {
    case 'AUTH':
      return error.status === 403
        ? `This ModelGo key may not use "${model}". The user can allow it in the ModelGo console, or pick another image model under Plugins → ModelGo.`
        : 'ModelGo did not accept the key. The user can replace it under Plugins → ModelGo.';
    case 'RATE_LIMIT': return 'ModelGo is limiting requests right now. Wait before trying again.';
    case 'TIMEOUT':
    case 'UNREACHABLE':
      return 'The connection to ModelGo ended before an answer arrived. The image may still have been generated and charged. Do not call again by yourself; ask the user first.';
    case 'NO_IMAGE': return `${error.message}. This request was probably charged. Do not call again by yourself; ask the user first.`;
    default:
      if (error?.status === 504) return 'ModelGo gave up waiting for the image model. The image may still have been charged. Do not call again by yourself; ask the user first.';
      return `ModelGo could not generate the image: ${error?.message ?? error}`;
  }
}

// Only for a Gemini model: the others take several images, a quality and sizes in pixels.
const GEMINI_HINT = ' Request one image, omit quality, use aspect_ratio for shape and a resolution tier such as 1K instead of pixel dimensions.';

/**
 * @param options.model - the image model the user chose on the settings page.
 * @param options.run - `(args, signal, callId) => Promise<{ model, images, problems }>`.
 */
export function imageTool({ model, run }) {
  return {
    name: IMAGE_TOOL,
    description: `Generate images from a text description with ${model} on the user's ModelGo account.${/gemini/i.test(model) ? GEMINI_HINT : ''} Every call costs the user money, so call it only when the user asks for an image, once per request, and never to retry a success. Returns the paths of the saved files.`,
    parameters: PARAMETERS,
    output: {
      schema: {
        type: 'object',
        required: ['model', 'images'],
        properties: {
          model: { type: 'string' },
          images: {
            type: 'array',
            items: {
              type: 'object',
              required: ['path', 'mediaType', 'bytes'],
              properties: { path: { type: 'string' }, mediaType: { type: 'string' }, bytes: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' } },
            },
          },
          problems: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderImageResult(value) }],
    },
    // The request and the files belong to the machine running DSH, whichever execution
    // host a conversation targets. Named `environment` on DSH 0.2.3, `host` on 0.3.
    host: 'independent',
    environment: 'independent',
    // Longer than the request itself may take, so that its own explanation is what the model reads.
    timeoutMs: 900_000,
    execute: (args, exec) => run(parseImageArgs(args), exec.signal, exec.callId),
  };
}
