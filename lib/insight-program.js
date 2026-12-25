/**
 * Which program a command line runs, for the Insight page's ranking.
 *
 * The name is kept on disk, so a wrong guess is worse than none: a command can
 * hold a key anywhere. The line is read once from its start, following the
 * shell's quoting. Wherever it is not certain what comes next (a heredoc, a
 * command substitution, a line continued with `\`, an open quote, a redirection
 * where the program should be) the answer is
 * `other`. What is found must also look like a program's name
 * ({@link looksLikeProgram}).
 */

/** Only the start of a command is looked at for its program. */
const COMMAND_HEAD = 4000;
const NAME_MAX = 32;
const OTHER = 'other';

/** Programs that run the one named after them, with their options: `flags` take nothing, `takes` a value, `first` counts words before the program. */
const WRAPPERS = {
  sudo: { flags: 'AbBEeHiKklNnPsS', takes: 'CDghpRrTtUu', long: ['preserve-env', 'non-interactive', 'login', 'shell', 'background', 'set-home', 'stdin'], longTakes: ['user', 'group', 'host', 'chdir', 'chroot', 'prompt', 'role', 'type', 'other-user', 'close-from', 'command-timeout'] },
  env: { flags: 'i0v', takes: 'uC', long: ['ignore-environment', 'null', 'debug'], longTakes: ['unset', 'chdir'] },
  timeout: { flags: 'fpv', takes: 'ks', long: ['foreground', 'preserve-status', 'verbose'], longTakes: ['kill-after', 'signal'], first: /^\d+(\.\d+)?[smhd]?$/ },
  nice: { flags: '0123456789', takes: 'n', long: [], longTakes: ['adjustment'] },
  xargs: { flags: '0oprtx', takes: 'EIJLnPRSsda', long: ['null', 'no-run-if-empty', 'verbose', 'interactive', 'exit'], longTakes: ['max-args', 'max-procs', 'max-lines', 'max-chars', 'delimiter', 'arg-file'] },
  time: { flags: 'ahlpqv', takes: 'fo', long: ['portability', 'verbose', 'append', 'quiet'], longTakes: ['format', 'output'] },
  exec: { flags: 'cl', takes: 'a', long: [], longTakes: [] },
  command: { flags: 'p', takes: '', long: [], longTakes: [] },
  nohup: { flags: '', takes: '', long: [], longTakes: [] },
  builtin: { flags: '', takes: '', long: [], longTakes: [] },
};
/** Commands that say nothing of what the line is for: the next one is looked at. */
const SKIPPED = new Set(['cd', 'export', 'set', 'source', '.', 'pushd', 'popd', 'unset', 'true', ':', 'for', 'select', 'done', 'fi', '}']);
/** Shell words after which it is not clear where a command starts. */
const UNCLEAR = new Set(['case', 'function', 'esac']);
/** Shell words with a command right after them. */
const LEADS = new Set(['if', 'elif', 'then', 'else', 'while', 'until', 'do', '!', '{']);

const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
/** How the keys of well-known services begin. */
const KEY_START = /^(?:[spra]k[-_]|mgk_|gh[pousr]_|github_pat_|glpat-|hf_|npm_|xox[a-z]-|ya29|AKIA|ASIA|AIza|eyJ)/;

/** Whether a word could be a program's name rather than a key, an id or a stretch of text. */
export function looksLikeProgram(name) {
  if (typeof name !== 'string' || name.length > NAME_MAX || !PROGRAM.test(name) || KEY_START.test(name)) return false;
  if ((name.match(/\d/g)?.length ?? 0) > 7 || /^[A-Z0-9_]{8,}$/.test(name)) return false;
  return name.split(/[-_.+]/).every((part) => {
    // Letters and digits taking turns, or capitals strewn about: made by a machine.
    const turns = (part.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) ?? []).length;
    const humps = (part.match(/[a-z](?=[A-Z])/g) ?? []).length;
    return turns < 3 && humps < 4 && part.length <= 20 && !(part.length >= 8 && /[a-z]/.test(part) && /[A-Z]/.test(part) && /\d/.test(part));
  });
}

/**
 * The next piece of a command line from `at`: `{ word, plain, at }` (`plain`: nothing of it was quoted),
 * `{ end, at }` where one command ends, or undefined when what follows cannot be told for sure.
 */
function next(text, at) {
  while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r') at += 1;
  if (at >= text.length) return { end: true, at };
  if (text[at] === '#') { while (at < text.length && text[at] !== '\n') at += 1; return { end: true, at }; }
  if (/[;\n|&)]/.test(text[at])) return { end: true, at: at + 1 };
  let word = '';
  let plain = true;
  for (; at < text.length; at += 1) {
    const c = text[at];
    if (c === "'" || c === '"') {
      plain = false;
      for (at += 1; text[at] !== c; at += 1) {
        // A quote left open, one inside a text that is itself being quoted, or a command run inside it.
        if (at >= text.length || text[at] === '`' || (text[at] === '\\' && /["'`\\\n]/.test(text[at + 1] ?? '"')) || (text[at] === '$' && text[at + 1] === '(')) return undefined;
        word += text[at];
      }
    } else if (c === '\\') {
      if (!/[\w.]/.test(text[at + 1] ?? '')) return undefined;
      word += c;
    } else if (c === '`' || c === '(' || (c === '<' && (text[at + 1] === '<' || text[at + 1] === '('))) return undefined;
    else if (c === '$' && (text[at + 1] === "'" || text[at + 1] === '"' || (text[at + 1] === '{' && !/^\$\{\w+\}/.test(text.slice(at, at + 80))))) return undefined;
    // `2>&1` and `&>file` are redirections, not ends.
    else if (c === '&' && (text[at - 1] === '>' || text[at + 1] === '>')) word += c;
    else if (/[\s;|&)]/.test(c)) break;
    else word += c;
  }
  return { word, plain, at };
}

/** Past a wrapper's own options: where the program it runs starts, or undefined when an option is not known. */
function pastOptions(text, at, { flags, takes, long, longTakes, first }) {
  for (;;) {
    const piece = next(text, at);
    if (!piece || piece.end) return undefined;
    const { word } = piece;
    if (!word.startsWith('-') || word === '-') {
      if (!first) return at;
      return first.test(word) ? piece.at : undefined;
    }
    at = piece.at;
    if (word === '--') { if (!first) return at; continue; }
    let value = false;
    if (word.startsWith('--')) {
      const [name, given] = word.slice(2).split('=', 2);
      if (longTakes.includes(name)) value = given === undefined;
      else if (!long.includes(name)) return undefined;
    } else {
      for (let k = 1; k < word.length; k += 1) {
        // The rest of the word is the option's value; without a rest, the next word is.
        if (takes.includes(word[k])) { value = k === word.length - 1; break; }
        if (!flags.includes(word[k])) return undefined;
      }
    }
    if (value) { const given = next(text, at); if (!given || given.end) return undefined; at = given.at; }
  }
}

/**
 * The program a command line runs first, as a bare name (`git`, `npm`), or
 * `other`. Assignments, wrappers (`sudo`, `env`), shell words (`if`, `for`) and
 * `cd` are stepped over, a path is cut to its last part; nothing else of the
 * line is returned.
 */
export function programOf(command) {
  if (typeof command !== 'string') return OTHER;
  const text = command.slice(0, COMMAND_HEAD);
  let at = 0;
  while (at < text.length) {
    if (text[at] === '(' && text[at + 1] !== '(') { at += 1; continue; }
    const piece = next(text, at);
    if (!piece) return OTHER;
    at = piece.at;
    if (piece.end) continue;
    const { word, plain } = piece;
    // The line was cut inside this word.
    if (at >= text.length && command.length > text.length) return OTHER;
    if (/^[A-Za-z_]\w*\+?=/.test(word)) { if (!plain || /[$\\]/.test(word)) return OTHER; continue; }
    // `>/tmp/out npm t`, `2>/dev/null npm t`, `npm>/tmp/out`: the last part of the path is no program.
    if (/[<>]/.test(word)) return OTHER;
    if (plain && UNCLEAR.has(word)) return OTHER;
    if (plain && LEADS.has(word)) continue;
    if (plain && Object.hasOwn(WRAPPERS, word)) {
      if (word === 'command' && /^\s+-[vV]/.test(text.slice(at))) return word;
      const from = pastOptions(text, at, WRAPPERS[word]);
      if (from === undefined) return OTHER;
      at = from;
      continue;
    }
    const test = plain && { '[': ']', '[[': ']]' }[word];
    if (test || (plain && SKIPPED.has(word))) {
      let closed = !test;
      for (;;) {
        const rest = next(text, at);
        if (!rest) return OTHER;
        // `a && b` inside `[[ ]]`, or a test left open: what follows may be a value.
        if (rest.end && !closed) return OTHER;
        at = rest.at;
        if (rest.end) break;
        if (rest.word === test && rest.plain) closed = true;
      }
      continue;
    }
    const base = word.split(/[\\/]/).at(-1);
    return looksLikeProgram(base) ? base : OTHER;
  }
  return OTHER;
}
