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
 *   sk  skills — user messages of kind `skill-invocation` (a skill the user
 *       invoked) or `skill-catalog` (the list of available skills), and the
 *       results of the `skill` tool (a skill the model loaded).
 *   ij  other injected content — every other producer's user or developer
 *       message: workspace instructions (`agent-instructions`, AGENTS.md and the
 *       like), the working directory, time, todo and plan reminders, a
 *       compaction checkpoint, team messages… Any kind this plugin does not
 *       know lands here too.
 *   tr  tool results — `role: 'tool'`, other than the `skill` tool's.
 *   th  the model's earlier thinking — `reasoning` blocks of assistant messages
 *       in the history.
 *   ar  the model's earlier replies and tool calls — `text` and `tool-call`
 *       (name and arguments) blocks of assistant messages in the history.
 *   un  unattributed — a message role or block type this plugin does not know.
 *
 * Token estimate: about four ASCII characters a token and one token per other
 * character (CJK text runs close to a token a character), plus a few tokens
 * per message for its framing; an image is about width × height / 750 tokens,
 * capped at 1,600 (the host shrinks larger ones), and an offloaded image is a
 * line of text. It is only good for proportions, which is all it is used for.
 */

/** Row keys of the classes, in the order the page names them. */
export const INPUT_PARTS = ['sp', 'td', 'um', 'sk', 'ij', 'tr', 'th', 'ar', 'un'];

const USER_KINDS = new Set(['user', 'retry', 'user-question-reply']);
const SKILL_KINDS = new Set(['skill-invocation', 'skill-catalog']);
const SKILL_TOOL = 'skill';
// Framing per message (role, separators), roughly as the wire formats spend it.
const PER_MESSAGE = 4;
const IMAGE_MAX = 1600;
const IMAGE_OFFLOADED = 20;

/**
 * Estimated tokens of a string: ASCII at four characters a token, anything
 * else (CJK, emoji, accented letters) at about one token a character.
 */
export function textTokens(text) {
  if (typeof text !== 'string' || !text) return 0;
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) ascii += 1;
    // The low half of a surrogate pair is part of the character before it.
    else if (code < 0xdc00 || code > 0xdfff) other += 1;
  }
  return Math.ceil(ascii / 4) + other;
}

/** Tokens of anything that is not plain text: its JSON, measured the same way. */
const jsonTokens = (value) => {
  try { return textTokens(JSON.stringify(value)); } catch { return 0; }
};

const imageTokens = (block) => {
  if (block.offloaded) return IMAGE_OFFLOADED;
  const { width, height } = block.attachment ?? {};
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? Math.min(IMAGE_MAX, Math.ceil((width * height) / 750)) : IMAGE_MAX;
};

/** A user, system or tool message's block: text, image, or (unknown) its JSON in `fallback`. */
const blockTokens = (block, add, part, fallback = 'un') => {
  if (!block || typeof block !== 'object') return;
  switch (block.type) {
    case 'text': case 'reasoning': add(part, textTokens(block.text)); break;
    case 'image': add(part, imageTokens(block)); break;
    // Files reach adapters as text (the host projects them); one that did not counts as its reference.
    case 'file': add(part, jsonTokens(block.attachment)); break;
    default: add(fallback, jsonTokens(block));
  }
};

const partOfUser = (message) => {
  const kind = message.source?.kind;
  if (kind === undefined || USER_KINDS.has(kind)) return 'um';
  return SKILL_KINDS.has(kind) ? 'sk' : 'ij';
};

/**
 * How a request's input splits by class, as whole estimated tokens per class
 * ({@link INPUT_PARTS}; classes with nothing are left out), or undefined when
 * there is nothing to count or the request cannot be read. Never throws.
 * @param options - the request (`GenerateOptions`): `messages`, `system`, `tools`.
 */
export function inputBreakdown(options) {
  try {
    const sums = {};
    const add = (part, n) => { if (n > 0) sums[part] = (sums[part] ?? 0) + n; };
    const { messages, system, tools } = options ?? {};
    if (typeof system === 'string') add('sp', textTokens(system));
    if (Array.isArray(tools) && tools.length) add('td', jsonTokens(tools));
    const list = Array.isArray(messages) ? messages : [];
    // Calls to the skill tool, by id: their results are skills the model loaded.
    const skillCalls = new Set();
    for (const message of list) {
      if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
      for (const block of message.content) if (block?.type === 'tool-call' && block.name === SKILL_TOOL) skillCalls.add(block.id);
    }
    for (const message of list) {
      if (!message || typeof message !== 'object') continue;
      const content = Array.isArray(message.content) ? message.content : [];
      switch (message.role) {
        case 'system':
          add('sp', PER_MESSAGE);
          for (const block of content) blockTokens(block, add, 'sp');
          break;
        case 'user': {
          const part = partOfUser(message);
          add(part, PER_MESSAGE);
          for (const block of content) blockTokens(block, add, part);
          break;
        }
        case 'developer':
          // A message of tool changes only is part of the declarations, framing and all.
          add(content.length && content.every((block) => block?.type === 'tool-addition' || block?.type === 'tool-removal') ? 'td' : 'ij', PER_MESSAGE);
          for (const block of content) {
            if (block?.type === 'tool-addition' || block?.type === 'tool-removal') add('td', textTokens(block.toolName) + PER_MESSAGE);
            else blockTokens(block, add, 'ij');
          }
          break;
        case 'tool': {
          const part = skillCalls.has(message.toolCallId ?? message.source?.callId) ? 'sk' : 'tr';
          add(part, PER_MESSAGE);
          for (const block of content) blockTokens(block, add, part);
          break;
        }
        case 'assistant':
          add('ar', PER_MESSAGE);
          for (const block of content) {
            if (block?.type === 'reasoning') add('th', textTokens(block.text));
            else if (block?.type === 'text') add('ar', textTokens(block.text));
            else if (block?.type === 'tool-call') add('ar', textTokens(block.name) + textTokens(block.arguments));
            else blockTokens(block, add, 'un');
          }
          break;
        default:
          add('un', PER_MESSAGE);
          for (const block of content) blockTokens(block, add, 'un');
      }
    }
    return Object.keys(sums).length ? sums : undefined;
  } catch {
    return undefined;
  }
}
