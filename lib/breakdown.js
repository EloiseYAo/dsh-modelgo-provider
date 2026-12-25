/**
 * Where a ModelGo request's input goes, by class, as estimated token counts.
 *
 * Each request resends the whole conversation, so this is the make-up of the
 * input of one call. It is measured from the request the host hands the
 * adapter (`GenerateOptions`: `messages`, `system`, `tools`), after the host's
 * own projections (files become text, tool updates are folded for the route).
 * Only lengths are taken; no text leaves this function, and the result is a
 * handful of integers. The usage page spreads a call's real input tokens
 * (input + cache read + cache write) over these classes in proportion: the
 * estimate gives the shares, the bill gives the total.
 *
 * Classes (row key — what goes in it), checked against the DSH 0.2.1-rc.5 and
 * 0.3.0-rc.4 types (`dsh-llm` message.d.ts / types.d.ts and the producers'
 * `MessageSourceMap` augmentations):
 *
 *   sp  system prompt — `role: 'system'` (source `system-prompt`), and a
 *       one-shot call's `options.system`.
 *   td  tool definitions — `options.tools` (name, description, JSON schema), and
 *       the `tool-addition` / `tool-removal` blocks of developer messages (0.3:
 *       a route that declares `toolUpdate` gets added tools that way; ModelGo
 *       routes declare none, so the host sends the whole list in `tools`).
 *   um  the user's own messages — `role: 'user'` with no source (a one-shot
 *       input) or source kind `user` (also `user-rpc`, `sdk-user`), `retry`, or
 *       `user-question-reply` (answers to the model's questions).
 *   sk  skills taken up in this session — user messages of kind
 *       `skill-invocation` (a skill the user invoked), and the results of the
 *       `skill` tool (a skill body the model loaded), matched to the latest call
 *       with that id; a result marked `isError` (the skill did not load) and a
 *       second result for one call are ordinary tool results.
 *   ij  other injected content — every other producer's user or developer
 *       message: workspace instructions (`agent-instructions`, AGENTS.md and the
 *       like), the list of available skills (`skill-catalog`: the host adds it
 *       to every session, so it is not something a new session drops), the
 *       working directory, time, todo and plan reminders, a compaction
 *       checkpoint, team messages… Any kind this plugin does not know lands
 *       here too.
 *   tr  tool results — `role: 'tool'`, other than the `skill` tool's.
 *   th  the model's earlier thinking — `reasoning` blocks of assistant messages
 *       in the history.
 *   ar  the model's earlier replies and tool calls — `text` and `tool-call`
 *       (name and arguments) blocks of assistant messages in the history.
 *   un  unattributed — a message role or block type this plugin does not know
 *       (a block it does not know weighs its framing and its `text`, if any:
 *       its other fields are not walked).
 *
 * Token estimate: about four ASCII characters a token and one token per other
 * character (CJK text runs close to a token a character), plus a few tokens
 * per message for its framing; an image is about width × height / 750 tokens,
 * capped at 1,600 (the host shrinks larger ones), and an offloaded image is a
 * line of text. It is only good for proportions, which is all it is used for.
 *
 * All or nothing: a request it cannot read in full (a value of the wrong
 * shape, a known block without its fields, a tool that is not an object, a
 * getter that throws, a cycle, a BigInt, binary data) or one over the budget
 * ({@link BREAKDOWN_LIMITS}) gives no breakdown at all, never a part of one
 * that would make the rest look bigger.
 */

/** Row keys of the classes, in the order the page names them. */
export const INPUT_PARTS = ['sp', 'td', 'um', 'sk', 'ij', 'tr', 'th', 'ar', 'un'];

/**
 * The counting budget. The count runs after the call, as the stream ends, so it
 * must stay short whatever the request holds. Each limit is checked before the
 * work it limits — a list's length before it is walked, a string's length
 * before it is measured, the blocks of a message added to the running total
 * before any of them is read — and past any of them the call is recorded
 * without a breakdown, as if it had none. The values, with what a real request
 * reaches and what the limit costs at worst (measured on an M-series Mac):
 *   messages 50,000  — a long session with compaction is a few thousand
 *                      messages; 50,000 one-block messages count in about 1.6 ms.
 *   blocks  200,000  — over all messages, a few per message in practice;
 *                      200,000 short blocks count in about 2.5 ms.
 *   depth        64  — nesting in a tool schema; real schemas are under a dozen.
 *   nodes   200,000  — keys and items walked in tool schemas; 240 rich tools are
 *                      about 15,000; 200,000 nodes count in about 1.3 ms.
 *   chars 16,000,000 — characters measured in all: a 1M-token context is about
 *                      4M characters of English; 16M measure in under 1 ms.
 * Binary data (Buffer, typed arrays, ArrayBuffer, DataView) is never walked or
 * serialised: met in a tool schema it ends the count. File and image blocks
 * are read only for their known scalar fields, and a block type this plugin
 * does not know only for its `text`, so neither is ever walked.
 *
 * One object with very many keys in a tool schema is the one cost the budget
 * cannot cut short: JavaScript gives an object's keys all at once (V8 lists
 * them eagerly for `Object.keys` and `for…in` alike, about 75 ns a key), so
 * such an object is listed once and then refused when it is past `nodes`. The
 * request itself already serialised that schema, at a far higher cost.
 */
export const BREAKDOWN_LIMITS = Object.freeze({ messages: 50_000, blocks: 200_000, depth: 64, nodes: 200_000, chars: 16_000_000 });

const USER_KINDS = new Set(['user', 'retry', 'user-question-reply']);
const SKILL_KINDS = new Set(['skill-invocation']);
const TOOL_UPDATES = new Set(['tool-addition', 'tool-removal']);
const SKILL_TOOL = 'skill';
// Framing per message (role, separators), roughly as the wire formats spend it.
const PER_MESSAGE = 4;
const IMAGE_MAX = 1600;
const IMAGE_OFFLOADED = 20;
// A file reaches the model as a line naming it, its size and its saved path.
const FILE_HANDLE = 20;

/**
 * Estimated tokens of a string: ASCII at four characters a token, anything
 * else (CJK, emoji, accented letters) at about one token a character. The
 * characters past ASCII are told from the UTF-8 length (natively, without a
 * pass over the text): a CJK character is three bytes for one UTF-16 unit.
 */
export function textTokens(text) {
  if (typeof text !== 'string' || !text) return 0;
  const other = (Buffer.byteLength(text, 'utf8') - text.length) / 2;
  return Math.ceil((text.length - other) / 4) + Math.round(other);
}

/** Thrown to give up the whole count; never leaves this module. */
class Unreadable extends Error {}
const give = () => { throw new Unreadable(); };
const isObject = (value) => value !== null && typeof value === 'object';
const isBinary = (value) => ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer);

/** One count's budget and its measures. */
function counter() {
  const limits = BREAKDOWN_LIMITS;
  let chars = 0, blocks = 0, nodes = 0;
  /** Tokens of a string that must be there. */
  const text = (value) => {
    if (typeof value !== 'string') give();
    chars += value.length;
    if (chars > limits.chars) give();
    return textTokens(value);
  };
  /** Tokens of a string that may be left out. */
  const optional = (value) => (value === undefined ? 0 : text(value));
  /** `n` more blocks, before any of them is read. */
  const more = (n) => { blocks += n; if (blocks > limits.blocks) give(); };
  /**
   * Tokens of a JSON-like value (a tool schema) as its JSON would weigh, walked
   * within the budget: strings and keys measured as text, the rest as their
   * punctuation. Binary data, a BigInt or a cycle (by depth) ends the count.
   */
  const json = (value, depth = 0) => {
    if (depth > limits.depth || ++nodes > limits.nodes) give();
    switch (typeof value) {
      case 'string': return text(value) + 1;
      case 'number': case 'boolean': return 1;
      case 'undefined': case 'function': case 'symbol': return 0;
      case 'object': {
        if (value === null) return 1;
        if (isBinary(value)) give();
        let sum = 1;
        if (Array.isArray(value)) {
          if (nodes + value.length > limits.nodes) give();
          for (let i = 0; i < value.length; i += 1) sum += json(value[i], depth + 1);
          return sum;
        }
        const keys = Object.keys(value);
        if (nodes + keys.length > limits.nodes) give();
        for (const key of keys) sum += text(key) + 1 + json(value[key], depth + 1);
        return sum;
      }
      default: return give(); // bigint
    }
  };
  return { text, optional, more, json };
}

/** The blocks of a message (already counted against the budget): a list, or none at all; anything else ends the count. */
const blocksOf = (message) => {
  const { content } = message;
  if (content === undefined || content === null) return [];
  if (!Array.isArray(content)) give();
  return content;
};

const imageTokens = (block) => {
  const attachment = block.attachment;
  if (!isObject(attachment)) give();
  if (block.offloaded) return IMAGE_OFFLOADED;
  const { width, height } = attachment;
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? Math.min(IMAGE_MAX, Math.ceil((width * height) / 750)) : IMAGE_MAX;
};

/** A block of user, system, tool or developer content: text, image, file, or (unknown) its framing and text in `fallback`. */
const blockTokens = (block, add, part, count, fallback = 'un') => {
  if (!isObject(block)) give();
  switch (block.type) {
    case 'text': case 'reasoning': add(part, count.text(block.text)); break;
    case 'image': add(part, imageTokens(block)); break;
    // Files reach adapters as text (the host projects them); one that did not counts as its handle.
    case 'file': {
      if (!isObject(block.attachment)) give();
      add(part, count.text(block.attachment.name) + FILE_HANDLE);
      break;
    }
    default: add(fallback, PER_MESSAGE + (typeof block.text === 'string' ? count.text(block.text) : 0));
  }
};

const partOfUser = (message) => {
  const kind = message.source?.kind;
  if (kind === undefined || USER_KINDS.has(kind)) return 'um';
  return SKILL_KINDS.has(kind) ? 'sk' : 'ij';
};

/** An id that can match: a non-empty string (two missing ids are not the same call). */
const idOf = (value) => (typeof value === 'string' && value ? value : undefined);

/**
 * Add one message's estimated tokens to its classes.
 * @param calls - open tool calls by id (a Map of id → tool name): a call is put in, its result takes it out.
 */
function weigh(message, add, count, calls) {
  if (!isObject(message)) give();
  const content = blocksOf(message);
  switch (message.role) {
    case 'system':
      add('sp', PER_MESSAGE);
      for (const block of content) blockTokens(block, add, 'sp', count);
      break;
    case 'user': {
      const part = partOfUser(message);
      add(part, PER_MESSAGE);
      for (const block of content) blockTokens(block, add, part, count);
      break;
    }
    case 'developer':
      // A message of tool changes only is part of the declarations, framing and all.
      add(content.length && content.every((block) => TOOL_UPDATES.has(block?.type)) ? 'td' : 'ij', PER_MESSAGE);
      for (const block of content) {
        if (TOOL_UPDATES.has(block?.type)) add('td', count.text(block.toolName) + PER_MESSAGE);
        else blockTokens(block, add, 'ij', count);
      }
      break;
    case 'tool': {
      const id = idOf(message.toolCallId) ?? idOf(message.source?.callId);
      const name = id === undefined ? undefined : calls.get(id);
      if (id !== undefined) calls.delete(id);
      // A skill that failed to load left only its error: an ordinary tool result.
      const part = name === SKILL_TOOL && message.isError !== true ? 'sk' : 'tr';
      add(part, PER_MESSAGE);
      for (const block of content) blockTokens(block, add, part, count);
      break;
    }
    case 'assistant':
      add('ar', PER_MESSAGE);
      for (const block of content) {
        if (!isObject(block)) give();
        if (block.type === 'reasoning') add('th', count.text(block.text));
        else if (block.type === 'text') add('ar', count.text(block.text));
        else if (block.type === 'tool-call') {
          // A call with no arguments is still a call; arguments that are not text are not readable.
          add('ar', count.text(block.name) + count.optional(block.arguments));
          const id = idOf(block.id);
          if (id !== undefined) calls.set(id, block.name);
        } else blockTokens(block, add, 'un', count);
      }
      break;
    default:
      add('un', PER_MESSAGE);
      for (const block of content) blockTokens(block, add, 'un', count);
  }
}

/** The tool declarations of a request, as they weigh together. */
function weighTools(tools, count) {
  if (!tools.length) return 0;
  let sum = 1;
  for (let i = 0; i < tools.length; i += 1) {
    const tool = tools[i];
    if (!isObject(tool) || Array.isArray(tool) || isBinary(tool)) give();
    sum += count.json(tool);
  }
  return sum;
}

/** One message's estimated tokens by class, or undefined when it cannot be read or is past the budget; for a log read message by message (lib/insight-fold.js). */
export function messageParts(message, calls) {
  try {
    const count = counter();
    const sums = {};
    if (Array.isArray(message?.content)) count.more(message.content.length);
    weigh(message, (part, n) => { if (n > 0) sums[part] = (sums[part] ?? 0) + n; }, count, calls);
    return sums;
  } catch { return undefined; }
}

/** The estimated tokens of a request's tool declarations, 0 when they cannot be read. */
export function toolTokens(tools) {
  try { return Array.isArray(tools) ? weighTools(tools, counter()) : 0; } catch { return 0; }
}

/**
 * How a request's input splits by class, as whole estimated tokens per class
 * ({@link INPUT_PARTS}; classes with nothing are left out), or undefined when
 * there is nothing to count, the request cannot be read in full, or it is past
 * the budget ({@link BREAKDOWN_LIMITS}). Never throws. One pass over the
 * messages, in order: a tool result always follows the call it answers.
 * @param options - the request (`GenerateOptions`): `messages`, `system`, `tools`.
 */
export function inputBreakdown(options) {
  try {
    const count = counter();
    const sums = {};
    const add = (part, n) => { if (n > 0) sums[part] = (sums[part] ?? 0) + n; };
    if (!isObject(options)) return undefined;
    const { messages, system, tools } = options;
    if (messages !== undefined && !Array.isArray(messages)) give();
    if (tools !== undefined && !Array.isArray(tools)) give();
    const list = messages ?? [];
    // The length first: a sparse list of millions is given up before it is walked.
    if (list.length > BREAKDOWN_LIMITS.messages) give();
    add('sp', count.optional(system));
    if (tools) add('td', weighTools(tools, count));
    // Every message's block count against the budget before any block is read: a list too long, or
    // the same long list referenced over and over, is given up here.
    for (let m = 0; m < list.length; m += 1) {
      const message = list[m];
      if (!isObject(message)) give();
      const { content } = message;
      if (Array.isArray(content)) count.more(content.length);
      else if (content !== undefined && content !== null) give();
    }
    // Open tool calls by id, the latest call for an id winning: a result answers it once.
    const calls = new Map();
    for (let m = 0; m < list.length; m += 1) {
      weigh(list[m], add, count, calls);
    }
    return Object.keys(sums).length ? sums : undefined;
  } catch {
    // Unreadable, over budget, or anything thrown while reading: no breakdown at all.
    return undefined;
  }
}
