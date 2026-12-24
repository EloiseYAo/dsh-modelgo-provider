import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { IMAGE_ROUTES } from '../lib/images.js';
import { APIS } from '../lib/profiles.js';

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

// Every page there is in four languages: the README, the changelog and the pages the README links to.
const LANGS = ['zh', 'en', 'ja', 'ko'];
const DOCS = ['features', 'costs', 'updates', 'protocols', 'configuration', 'design', 'privacy', 'troubleshooting', 'development'];
const page = (files) => files.map((file, index) => ({ file, name: READMES[index].name, lang: LANGS[index], text: read(file) }));
const PAGES = {
  README: page(READMES.map(({ file }) => file)),
  CHANGELOG: page(LANGS.map((lang) => (lang === 'zh' ? 'CHANGELOG.md' : `docs/CHANGELOG.${lang}.md`))),
  ...Object.fromEntries(DOCS.map((name) => [name, page(LANGS.map((lang) => `docs/${name}.${lang}.md`))])),
};
const ALL = Object.values(PAGES).flat();

/** Lines outside code fences. */
const prose = (text) => text.replace(/^```[\s\S]*?^```$/gm, '').split('\n');
const headings = (text) => prose(text).filter((line) => /^#{1,6} /.test(line));
/** The anchor GitHub gives a heading: lower case, only letters, marks, digits, `_` and `-`, spaces to `-`. */
const slug = (heading) => heading.replace(/^#+ /, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replaceAll(' ', '-');
/** What a line is, whatever its language: heading, list item, table row, quote, tag, text or blank. */
const kind = (line) => /^\s*(#+ \p{Extended_Pictographic}?|- |\d+\. |\| ?\p{Extended_Pictographic}?|> ?(?:\[!\w+\]|\p{Extended_Pictographic})?|<\/?\w+|\p{Extended_Pictographic})?/u.exec(line)[0] || (line ? 'text' : '');
const links = (text) => [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:src|srcset|href)="([^"]+)"/g)].map((match) => match[1]);

test('the version being released is the one in the install command, the changelog and the header example', () => {
  for (const [pages, what, pattern] of [
    [PAGES.README, 'install command', /dsh-modelgo-provider@(\d+\.\d+\.\d+[\w.-]*)/g],
    [PAGES.privacy, 'X-ModelGo-Client example', /dsh-modelgo-provider\/(\d+\.\d+\.\d+[\w.-]*)/g],
  ]) {
    for (const { file, text } of pages) {
      const found = [...text.matchAll(pattern)].map((match) => match[1]);
      assert.ok(found.length > 0, `${file}: no ${what}`);
      for (const version of found) assert.equal(version, pkg.version, `${file}: ${what}`);
    }
  }
  for (const { file, text } of PAGES.CHANGELOG) assert.equal(/^## (.+)$/m.exec(text)?.[1], pkg.version, `${file}: the newest version`);
});

/** What a reader sees of a line: no tags, no link targets, no images. */
const visible = (line) => line.replace(/<[^>]*>/g, '').replace(/\[?!\[[^\]]*\]\([^)]*\)(\]\([^)]*\))?/g, '').replace(/\]\([^)]*\)/g, ']').replace(/[[\]*`]/g, '').trim();

test('the README stays short: no notes on past versions, a brief top, one sentence a feature', () => {
  for (const { file, lang, text } of PAGES.README) {
    const wide = lang === 'en' ? 2 : 1; // English takes about twice the characters
    const lines = text.trimEnd().split('\n');
    assert.ok(lines.length <= 180, `${file}: ${lines.length} lines`);
    // The line that used to give the current version and all that was new in it.
    for (const line of lines.slice(0, lines.findIndex((entry) => entry.startsWith('## ')))) assert.ok(visible(line).length <= 100 * wide, `${file}: a long line at the top: ${visible(line)}`);
    // Release notes belong in the changelog: no line opens with a version, and this plugin's version is named only to install it or in the upgrade tip.
    lines.forEach((line, index) => {
      assert.doesNotMatch(line, /^[^\p{L}\p{N}]*v?\d+\.\d+\.\d+/iu, `${file}:${index + 1}`);
      assert.doesNotMatch(line, /当前版本|Current version|現在のバージョン|현재 버전|的变化|What changed in|の変更点|변경 사항/, `${file}:${index + 1}`);
      if (line.startsWith('- ') || line.startsWith('|')) assert.ok(visible(line).length <= 150 * wide, `${file}:${index + 1}: ${visible(line).length} characters`);
    });
    const named = lines.filter((line) => line.replace(/DSH[^，。,(（]*\d+\.\d+\.\d+/g, '').includes(pkg.version));
    assert.ok(named.length <= 2, `${file}: this version is named on ${named.length} lines`);
    assert.ok(lines.filter((line) => line.startsWith('> - ')).length <= 2, `${file}: the upgrade tip has two points at most`);
    assert.ok(text.includes(`](${posix.relative(posix.dirname(file), PAGES.CHANGELOG[LANGS.indexOf(lang)].file)})`), `${file}: no link to the changelog`);
    for (const name of DOCS) assert.ok(text.includes(`${name}.${lang}.md`), `${file}: no link to ${name}`);
  }
});

test('the changelog is short entries, each marked as new, changed, fixed or something to do', () => {
  for (const { file, lang, text } of PAGES.CHANGELOG) {
    const entries = text.split('\n').filter((line) => line.startsWith('- '));
    assert.ok(entries.length > 0, file);
    for (const entry of entries) {
      assert.match(entry, /^- (?:🆕|⚡|🐞|👉) /u, file);
      assert.ok(visible(entry).length <= (lang === 'en' ? 260 : 170), `${file}: ${visible(entry).length} characters: ${entry}`);
    }
  }
});

test('every page is there in all four languages', () => {
  const found = readdirSync(url('docs')).map((name) => /^(.+)\.(zh|en|ja|ko)\.md$/.exec(name)).filter(Boolean);
  // quickstart is the note shown inside the app, which is in Chinese and English.
  const names = new Set(found.map(([, name]) => name).filter((name) => !['quickstart', 'README', 'CHANGELOG'].includes(name)));
  assert.deepEqual([...names].sort(), [...DOCS].sort());
});

test('third-party material is credited, and its licence and the images old READMEs show are still there', () => {
  const credits = read('docs/CREDITS.md');
  for (const name of ['lobe-icons', 'LICENSE-lobe-icons', 'd-dev0101/open-sea-skin', 'docs/images/sponsors/']) assert.ok(credits.includes(name), name);
  assert.ok(existsSync(url('LICENSE-lobe-icons')) && pkg.files.includes('LICENSE-lobe-icons'));
  assert.equal(readdirSync(url('docs/images/sponsors')).filter((name) => name.endsWith('.webp')).length, 4);
  for (const { file, text } of PAGES.README) assert.ok(text.includes('CREDITS.md)'), file);
});

test('the pages match line for line in every language: same headings, lists, tables and emoji in the same order', () => {
  const outline = (text) => headings(text).map((line) => kind(line));
  for (const [first, ...others] of Object.values(PAGES)) {
    const shape = first.text.split('\n').map(kind);
    for (const { file, text } of others) {
      assert.deepEqual(outline(text), outline(first.text), `${file}: headings`);
      const lines = text.split('\n').map(kind);
      assert.equal(lines.length, shape.length, `${file}: line count`);
      lines.forEach((line, index) => assert.equal(line, shape[index], `${file}:${index + 1}`));
    }
  }
  for (const line of headings(zh.text).filter((heading) => heading.startsWith('## '))) assert.match(line, /^## \p{Extended_Pictographic} /u);
});

test('the pages give the same commands and outside links', () => {
  const commands = (text) => [...text.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].map(([, language, body]) => [language, body.replace(/\s*#.*$/gm, '')]);
  const outside = (text) => links(text).filter((link) => /^https?:/.test(link) && !link.includes('/docs/images/')).sort();
  for (const [first, ...others] of Object.values(PAGES)) {
    for (const { file, text } of others) {
      assert.deepEqual(commands(text), commands(first.text), `${file}: commands`);
      assert.deepEqual(outside(text), outside(first.text), `${file}: links`);
    }
  }
});

test('every page opens with the same language switcher, its own language unlinked', () => {
  for (const pages of Object.values(PAGES)) for (const { file, name: own, text } of pages) {
    const bar = text.split('\n').slice(0, 5).find((line) => line.includes(`**${own}**`));
    assert.ok(bar, `${file}: the switcher is at the top`);
    const entries = bar.split(' · ').slice(-pages.length); // after the links to the changelog and the issues, or back to the README
    assert.equal(entries.length, pages.length, file);
    entries.forEach((entry, index) => {
      const target = pages[index];
      if (target.file === file) { assert.equal(entry, `**${target.name}**`, file); return; }
      const [, name, link] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(entry) ?? [];
      assert.equal(name, target.name, file);
      assert.equal(posix.join(posix.dirname(file), link), target.file, file);
    });
  }
});

test('links inside a page land: anchors on a heading, relative ones on a file', () => {
  const raw = 'https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/';
  for (const { file, text } of [...ALL, { file: 'docs/CREDITS.md', text: read('docs/CREDITS.md') }]) {
    const anchors = new Set(headings(text).map(slug));
    for (const link of links(text)) {
      if (link.startsWith('#')) assert.ok(anchors.has(link.slice(1)), `${file}: ${link}`);
      else if (link.startsWith(raw)) assert.ok(existsSync(url(link.slice(raw.length))), `${file}: ${link}`);
      else if (!/^[a-z]+:/.test(link)) {
        const [path, anchor] = link.split('#');
        const target = posix.join(posix.dirname(file), path);
        assert.ok(existsSync(url(target)), `${file}: ${link}`);
        if (anchor) assert.ok(headings(read(target)).map(slug).includes(anchor), `${file}: ${link}`);
      }
    }
  }
  // npm rewrites a relative src, but not a relative srcset.
  for (const [, source] of zh.text.matchAll(/srcset="([^"]+)"/g)) assert.ok(source.startsWith(raw), source);
});

/** Pairs up line n of a page in all four languages: they match line for line (tested above). */
const rows = Object.values(PAGES).flatMap((pages) => pages[0].text.split('\n').map((_, index) => ({ lines: pages.map(({ text }) => text.split('\n')[index] ?? ''), at: pages.map(({ file }) => `${file}:${index + 1}`) })));
const inlineCode = (line) => [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort();

test('the inline code on a line is the same in every language', () => {
  // The only lines where the Chinese one is meant to differ from the other three. `rest`: what those have in its place.
  const exceptions = [
    { line: '其他 profile 把', why: 'Chinese says which word of the command to replace, the others give the flag', zh: ['headless', 'tui', 'web'], rest: ['--profile headless', '--profile tui'] },
    { line: '`catalog_overstated`，目前只有', why: 'the wording of the interface, quoted as text in Chinese and as code in the others', zh: [], rest: ['Peak hours weekdays 09:00–12:00, 14:00–18:00: ×2'] },
    { line: '记录只保存在本机的', why: 'the placeholders in the archive name are translated in Chinese', zh: ['usage-modelgo.<时间>-<进程>-<随机>.jsonl'], rest: ['usage-modelgo.<time>-<process>-<random>.jsonl'] },
    { line: '**会打开哪些链接。**', why: 'the Chinese interface opens the Chinese rankings; the others add where zh/ goes', zh: ['https://modelgo.ai/zh/models/rankings/text/chat', 'https://modelgo.ai/zh/models/rankings/text/code-generation'], rest: ['https://modelgo.ai/models/rankings/text/chat', 'https://modelgo.ai/models/rankings/text/code-generation', 'models/'] },
  ];
  const minus = (list, other) => { const left = [...other]; return list.filter((item) => { const at = left.indexOf(item); if (at >= 0) left.splice(at, 1); return at < 0; }); };
  const used = new Set();
  rows.forEach(({ lines: [first, ...others], at: [, ...places] }) => {
    const exception = exceptions.find(({ line }) => first.includes(line));
    if (exception) used.add(exception);
    const expected = inlineCode(first);
    others.forEach((line, at) => {
      const actual = inlineCode(line);
      assert.deepEqual({ onlyChinese: minus(expected, actual), onlyHere: minus(actual, expected) }, { onlyChinese: exception?.zh ?? [], onlyHere: exception?.rest ?? [] }, places[at]);
    });
  });
  assert.equal(used.size, exceptions.length, 'an exception no line needs');
});

test('the numbers on a line are the same in every language', () => {
  // Small numbers may be a digit in one language and a word in another ("two" / 2): the word must then be there.
  const words = [
    { 1: /[一每单首]/, 2: /[两二]|倍/, 3: /[三3]/, 4: /四/, 5: /五/, 6: /六/, 30: /半小时/, 70: /七成/, 80: /八成/, 1000000: /百万/ },
    { 1: /\b(one|once|an?|each|every|per|first|single|whole|only|next|minute)\b/i, 2: /\b(two|twice|doubl\w+|both|second)\b/i, 3: /\b(three|third)\b/i, 4: /\bfour\b/i, 5: /\bfive\b/i, 6: /\bsix\b/i, 30: /half an hour/i, 1000000: /per million/i },
    { 1: /[一毎各]|ごと|片方/, 2: /[二両倍]/, 3: /三/ },
    { 1: /한|하나|하루|마다|첫|매번|일주일|건/, 2: /두|둘|양쪽/, 3: /세|셋/, 4: /네/, 5: /다섯/, 6: /여섯/ },
  ];
  // The rest: written differently on purpose. `values` are the ones not every language has.
  const exceptions = [
    { line: '并按折扣排序：kimi', why: 'the Chinese badge in the screenshot also says 3.8 折', values: ['3.8'] },
    { line: '- **折扣**：', why: 'the badge reads 2.7 折 in Chinese, 73% off (27% of the price) elsewhere', values: ['2.7', '27', '73'] },
    { line: '`catalog_overstated`，目前只有', why: 'the peak hours are quoted as text in Chinese and as code, not read here, in the others', values: ['09', '12', '14', '18', '00', '2'] },
    { line: '<img alt="输入都花在哪', why: 'only the Chinese description reads out how many calls the card rests on', values: ['74', '36'] },
    { line: '<img alt="会话顶部「对话」', why: 'only the Chinese description leaves out that the session has two turns', values: ['2'] },
  ];
  const numbers = (line) => {
    const text = line.replace(/`[^`]*`|\]\([^)]*\)|(?:src|srcset|href)="[^"]*"/g, ' ').replace(/(\d),(?=\d{3})/g, '$1');
    // 5 万, 1600 万, 100만 and 16 million are the same numbers as 50,000, 16,000,000 and 1,000,000.
    return new Set([...text.matchAll(/(\d+(?:\.\d+)*)(?:\s*(万|만|million\b))?/g)].map(([, digits, unit]) => (unit ? String(Number(digits) * (unit === 'million' ? 1e6 : 1e4)) : digits)));
  };
  const used = new Set();
  const problems = [];
  rows.forEach(({ lines, at: places }) => {
    const exception = exceptions.find(({ line }) => lines[0].includes(line));
    if (exception) used.add(exception);
    const found = lines.map(numbers);
    for (const value of new Set(found.flatMap((set) => [...set]))) {
      if (exception?.values.includes(value)) continue;
      found.forEach((set, at) => { if (!set.has(value) && !words[at][value]?.test(lines[at])) problems.push(`${places[at]} has no ${value}`); });
    }
  });
  assert.deepEqual(problems, []);
  assert.equal(used.size, exceptions.length, 'an exception no line needs');
});

test('every mention of the supported DSH versions and of the SLA is right', () => {
  const lowest = /^>=(\S+)/.exec(pkg.engines.dsh)[1];
  const bound = /<(\d+\.\d+\.\d+)-0$/.exec(pkg.engines.dsh)[1];
  const [major, minor] = bound.split('.').map(Number);
  const range = `${lowest.replace(/-.*/, '')} – ${major}.${minor - 1}.x`;
  for (const { file, text } of READMES) {
    const ranges = [...text.matchAll(/\d+\.\d+\.\d+ ?[–—~-] ?\d+\.\d+\.x/g)].map((match) => match[0]);
    assert.deepEqual(ranges, [range], `${file}: the range at the top`);
    const lines = text.split('\n');
    const required = lines.find((line, index) => index > lines.findIndex((entry) => entry.startsWith('> 📌')) && line.includes('Node.js'));
    assert.ok(required?.includes(lowest) && required.split(bound).length > 2, `${file}: the versions required`);
    const badge = /img\.shields\.io\/badge\/DSH-(.+?)-[\da-f]{6}\)/.exec(text)?.[1] ?? '';
    assert.equal(decodeURIComponent(badge), range, `${file}: the DSH badge`);
    const sla = [...text.matchAll(/(\d[\d.]*)% SLA|SLA (\d[\d.]*)%/g)].map((match) => match[1] ?? match[2]);
    assert.equal(sla.length, [...text.matchAll(/SLA/g)].length, `${file}: an SLA without its figure`);
    assert.ok(sla.length >= 2 && sla.every((figure) => figure === '99.5'), `${file}: SLA ${sla}`);
  }
});

test('each page keeps to its language: no other language, and the English screenshots outside Chinese', () => {
  const foreign = { zh: /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u, en: /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u, ja: /\p{sc=Hangul}/u, ko: /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u };
  for (const { file, lang, text } of ALL) {
    text.split('\n').forEach((line, index) => {
      if (!line.includes('**简体中文**') && !line.includes('[简体中文]')) assert.doesNotMatch(line, foreign[lang], `${file}:${index + 1}`);
    });
    // Japanese shares its kanji with Chinese: look for characters only simplified Chinese has, and for a sentence without any kana.
    if (lang === 'ja') {
      text.split('\n').forEach((line, index) => {
        if (line.includes('[简体中文]')) return;
        const plain = line.replace(/`[^`]*`|\]\([^)]*\)/g, ' ');
        assert.doesNotMatch(plain, /[这们为对时间请说读设开关个见单费张让从进该选还样钥额账价话调录删]/u, `${file}:${index + 1}`);
        for (const sentence of plain.split(/[。！？：|]/)) {
          if (/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(sentence)) continue;
          assert.ok((sentence.match(/\p{sc=Han}/gu) ?? []).length < 10, `${file}:${index + 1}: no kana in "${sentence}"`);
        }
      });
    }
    // English in the other three: names and quoted interface text only, never a run of prose.
    if (lang !== 'en') {
      prose(text).forEach((line) => {
        const plain = line.replace(/`[^`]*`|\]\([^)]*\)|(?:src|srcset|href)="[^"]*"|<!--.*?-->/g, ' ').replace(/[「“][^」”]*[」”]|"[^"]{1,90}"|\*\*[^*]{1,60}\*\*/g, ' ');
        assert.doesNotMatch(plain, /[A-Za-z][A-Za-z'’-]*(?:[ ,;]+[A-Za-z][A-Za-z'’-]*){6,}/, file);
      });
    }
    const wrong = lang === 'zh' ? /-en[-.]/ : /-zh[-.]/;
    for (const link of links(text).filter((entry) => entry.includes('images/'))) assert.doesNotMatch(link, wrong, file);
  }
});

test('the claims made in public are the same in every language', () => {
  for (const { file, text } of READMES) {
    for (const claim of ['99.5%', '100+', '70%', 'feedback@modelgo.com']) assert.ok(text.includes(claim), `${file}: ${claim}`);
    assert.doesNotMatch(text, /专属折扣|exclusive discount|専用割引|限定割引|전용 할인|독점 할인/i, file);
  }
});

test('setting the key names both ways to the page, and the upgrade tip comes after it', () => {
  // On a DSH without plugin entries in the sidebar, the Plugins page is the only way.
  const plugins = { zh: '**插件 → [ModelGo](', en: '**Plugins → [ModelGo](', ja: '**Plugins → [ModelGo](', ko: '**Plugins → [ModelGo](' };
  for (const { file, lang, text } of PAGES.README) {
    const step = text.split('\n').find((line) => line.startsWith('1. '));
    assert.ok(step?.includes('**ModelGo**') && step.includes(plugins[lang]), `${file}: ${step}`);
    assert.ok(text.indexOf('> - ') > text.indexOf('MODELGO_API_KEY'), `${file}: the upgrade tip`);
  }
});

test('the privacy page lists every gateway call the plugin makes', () => {
  const chat = { 'openai-completions': '/v1/chat/completions', 'anthropic-messages': '/v1/messages', 'openai-responses': '/v1/responses' };
  assert.deepEqual(Object.keys(chat).sort(), [...APIS].sort(), 'a chat protocol whose address is not known here');
  const calls = ['GET /v1/models', 'GET /v1/models/{model}/endpoints', 'GET /v1/key', ...[...Object.values(chat), ...Object.values(IMAGE_ROUTES)].map((path) => `POST ${typeof path === 'function' ? decodeURIComponent(path('{model}')) : path}`)];
  for (const { file, text } of PAGES.privacy) for (const call of calls) assert.ok(text.includes(`\`${call}\``), `${file}: ${call}`);
});

test('README.md is the only README in the package root', () => {
  // npm takes the first README.* it lists in the root for the registry's readme field, and packs them all.
  assert.deepEqual(readdirSync(url('.')).filter((name) => /^readme/i.test(name)), ['README.md']);
  assert.ok(pkg.files.includes('README.md'));
  assert.ok(!pkg.files.some((entry) => /README\.\w+\.md|^docs\/?\*{0,2}$/.test(entry)), 'the translations stay on GitHub');
});
