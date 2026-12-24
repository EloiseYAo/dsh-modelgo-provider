import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

const url = (name) => new URL(`../${name}`, import.meta.url);
const read = (name) => readFileSync(url(name), 'utf8');
const pkg = JSON.parse(read('package.json'));

// README.md is the Chinese one: it is what GitHub and npm show first.
const READMES = [
  { file: 'README.md', name: '简体中文' },
  { file: 'docs/README.en.md', name: 'English' },
  { file: 'docs/README.ja.md', name: '日本語' },
  { file: 'docs/README.ko.md', name: '한국어' },
].map((entry) => ({ ...entry, text: read(entry.file) }));
const [zh, ...translations] = READMES;

/** Lines outside code fences. */
const prose = (text) => text.replace(/^```[\s\S]*?^```$/gm, '').split('\n');
const headings = (text) => prose(text).filter((line) => /^#{1,6} /.test(line));
/** The anchor GitHub gives a heading: lower case, only letters, marks, digits, `_` and `-`, spaces to `-`. */
const slug = (heading) => heading.replace(/^#+ /, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replaceAll(' ', '-');
/** What a line is, whatever its language: heading, list item, table row, quote, tag, text or blank. */
const kind = (line) => /^\s*(#+ \p{Extended_Pictographic}?|- |\d+\. |\| ?\p{Extended_Pictographic}?|> ?(?:\[!\w+\]|\p{Extended_Pictographic})?|<\/?\w+|\p{Extended_Pictographic})?/u.exec(line)[0] || (line ? 'text' : '');
const links = (text) => [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:src|srcset|href)="([^"]+)"/g)].map((match) => match[1]);

test('every README names the version being released, wherever it names one', () => {
  for (const { file, text } of READMES) {
    const current = /^[^\n*]+\*\*(\d+\.\d+\.\d+[\w.-]*)\*\* · /m.exec(text);
    assert.equal(current?.[1], pkg.version, `${file}: current version`);
    for (const [what, pattern] of [['install command', /dsh-modelgo-provider@(\d+\.\d+\.\d+[\w.-]*)/g], ['X-ModelGo-Client example', /dsh-modelgo-provider\/(\d+\.\d+\.\d+[\w.-]*)/g]]) {
      const found = [...text.matchAll(pattern)].map((match) => match[1]);
      assert.ok(found.length > 0, `${file}: no ${what}`);
      for (const version of found) assert.equal(version, pkg.version, `${file}: ${what}`);
    }
  }
});

test('the READMEs match line for line: same headings, lists, tables and emoji in the same order', () => {
  const outline = (text) => headings(text).map((line) => kind(line));
  const shape = zh.text.split('\n').map(kind);
  for (const { file, text } of translations) {
    assert.deepEqual(outline(text), outline(zh.text), `${file}: headings`);
    const lines = text.split('\n').map(kind);
    assert.equal(lines.length, shape.length, `${file}: line count`);
    lines.forEach((line, index) => assert.equal(line, shape[index], `${file}:${index + 1}`));
  }
  for (const line of headings(zh.text).filter((heading) => heading.startsWith('## '))) assert.match(line, /^## \p{Extended_Pictographic} /u);
});

test('the READMEs give the same commands and outside links', () => {
  const commands = (text) => [...text.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].map(([, language, body]) => [language, body.replace(/\s*#.*$/gm, '')]);
  const outside = (text) => links(text).filter((link) => /^https?:/.test(link) && !link.includes('/docs/images/')).sort();
  for (const { file, text } of translations) {
    assert.deepEqual(commands(text), commands(zh.text), `${file}: commands`);
    assert.deepEqual(outside(text), outside(zh.text), `${file}: links`);
  }
});

test('every README opens with the same language switcher, its own language unlinked', () => {
  for (const { file, text } of READMES) {
    const bar = text.split('\n').slice(0, 5).find((line) => line.includes(' | '));
    assert.ok(bar, `${file}: the switcher is at the top`);
    const entries = bar.split(' | ');
    assert.equal(entries.length, READMES.length, file);
    entries.forEach((entry, index) => {
      const target = READMES[index];
      if (target.file === file) { assert.equal(entry, `**${target.name}**`, file); return; }
      const [, name, link] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(entry) ?? [];
      assert.equal(name, target.name, file);
      assert.equal(posix.join(posix.dirname(file), link), target.file, file);
    });
  }
});

test('links inside a README land: anchors on a heading, relative ones on a file', () => {
  const raw = 'https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/';
  for (const { file, text } of READMES) {
    const anchors = new Set(headings(text).map(slug));
    for (const link of links(text)) {
      if (link.startsWith('#')) assert.ok(anchors.has(link.slice(1)), `${file}: ${link}`);
      else if (link.startsWith(raw)) assert.ok(existsSync(url(link.slice(raw.length))), `${file}: ${link}`);
      else if (!/^[a-z]+:/.test(link)) assert.ok(existsSync(url(posix.join(posix.dirname(file), link))), `${file}: ${link}`);
    }
  }
  // npm rewrites a relative src, but not a relative srcset.
  for (const [, source] of zh.text.matchAll(/srcset="([^"]+)"/g)) assert.ok(source.startsWith(raw), source);
});

test('each README keeps to its language: no other script, and the English screenshots outside Chinese', () => {
  const foreign = { 'README.md': /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u, 'docs/README.en.md': /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u, 'docs/README.ja.md': /\p{sc=Hangul}/u, 'docs/README.ko.md': /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u };
  for (const { file, text } of READMES) {
    text.split('\n').forEach((line, index) => {
      if (!line.includes('**简体中文**') && !line.includes('[简体中文]')) assert.doesNotMatch(line, foreign[file], `${file}:${index + 1}`);
    });
    const wrong = file === 'README.md' ? /-en[-.]/ : /-zh[-.]/;
    for (const link of links(text).filter((entry) => entry.includes('images/'))) assert.doesNotMatch(link, wrong, file);
  }
});

test('the claims made in public are the same in every language', () => {
  for (const { file, text } of READMES) {
    for (const claim of ['99.5%', '100+', '70%', 'feedback@modelgo.com']) assert.ok(text.includes(claim), `${file}: ${claim}`);
    assert.doesNotMatch(text, /专属折扣|exclusive discount|専用割引|限定割引|전용 할인|독점 할인/i, file);
  }
});

test('README.md is the only README in the package root', () => {
  // npm takes the first README.* it lists in the root for the registry's readme field, and packs them all.
  assert.deepEqual(readdirSync(url('.')).filter((name) => /^readme/i.test(name)), ['README.md']);
  assert.ok(pkg.files.includes('README.md'));
  assert.ok(!pkg.files.some((entry) => /README\.\w+\.md|^docs\/?\*{0,2}$/.test(entry)), 'the translations stay on GitHub');
});
