/** Logos in the host's model picker: one stylesheet, handed to the page through DSH's own event. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startPlugin } from './support/host.js';
import { LOGOS, pickerLogoStyle } from '../lib/picker-logos.js';

const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const block = (start, end) => { const from = client.indexOf(start); assert.ok(from > 0, `client.js has ${start}`); return client.slice(from + start.length, client.indexOf(end, from) + end.length); };
const pageLogos = vm.runInNewContext(`(${block('const LOGOS = ', '\n    }')})`);
const families = vm.runInNewContext(`(${block('const FAMILIES = ', '\n    ]')})`);
const style = pickerLogoStyle('modelgo');

/** Which mark the stylesheet gives a model: the last matching rule, as CSS decides between equals. */
const markOf = (id) => {
  let found = 'modelgo';
  for (const [, selectors, encoded] of style.matchAll(/^\[data-provider-id="modelgo"\]:is\((.*?)\)::before\{background-image:url\("data:image\/svg\+xml,([^"]+)"\)[^"]*\}$/gm)) {
    const hit = [...selectors.matchAll(/\[data-model-id([\^*])="([^"]+)" i\](:not\(\[data-model-id\*="\/"\]\))?/g)].some(([, how, text, bare]) => (bare && id.includes('/') ? false : how === '^' ? id.toLowerCase().startsWith(text) : id.toLowerCase().includes(text)));
    if (hit) found = Object.keys(LOGOS).find((key) => LOGOS[key] === decodeURIComponent(encoded));
  }
  return found;
};

test('the vendor marks are the ones the plugin page draws', () => {
  assert.deepEqual({ ...LOGOS }, { ...pageLogos });
});

test('every model gets the same vendor in the picker as on the plugin page, and ModelGo\'s own mark where there is none', () => {
  const { catalog } = JSON.parse(fs.readFileSync(new URL('./fixtures/recommend-snapshot.json', import.meta.url), 'utf8'));
  const samples = ['chatgpt-4o', 'codex-mini', 'o3', 'o4-mini', 'gemma-3', 'qwq-32b', 'qvq-max', 'chatglm-4', 'moonshot-v1', 'seed-1.6', 'dola-pro', 'nova-pro', 'amazon.nova', 'openai/gpt-5', 'a/b/Claude-x', 'Qwen3-Max', 'jev-1', 'omni-1', 'someone-new', 'my-gpt', 'amazon/claude-3', 'qwen/deepseek-r1-distill', 'minimax/m2', 'nova/claude', 'openai/o3'];
  const ids = [...catalog.map((row) => row.model_id), ...samples];
  assert.ok(ids.length > 50);
  for (const id of ids) {
    const key = families.find(([, , match]) => match.test(id.replace(/^.*\//, '')))?.[0];
    assert.equal(markOf(id), Object.hasOwn(LOGOS, key ?? '') ? key : 'modelgo', id);
  }
});

test('only ModelGo\'s rows are styled, through the attributes DSH documents, and the text cannot leave its <style>', () => {
  const rules = style.split('\n');
  assert.ok(rules.length > 10);
  for (const rule of rules) assert.match(rule, /^\[data-provider-id="modelgo"\]/);
  assert.doesNotMatch(style, /</, 'a tag would close or break the element DSH writes it into');
  assert.doesNotMatch(style, /https?:\/\/(?!www\.w3\.org)/, 'nothing is loaded from elsewhere');
});

test('the page gets the stylesheet when DSH asks for its rows; an event of another shape is left alone', () => {
  const plugin = startPlugin();
  const table = [{ kind: 'global', name: 'x', value: 1 }];
  plugin.fire('webserver/index-inject', table, {});
  assert.deepEqual(table.slice(1), [{ kind: 'style', text: style }]);
  for (const other of [undefined, null, {}, 'rows']) assert.doesNotThrow(() => plugin.fire('webserver/index-inject', other));
  assert.deepEqual(plugin.warnings, []);
});

/** The declarations of the rule with this selector. */
const rule = (selector) => {
  const found = style.split('\n').find((line) => line.startsWith(`${selector}{`));
  assert.ok(found, selector);
  return new Map(found.slice(selector.length + 1, -1).replace(/url\("[^"]*"\)/g, 'url()').split(';').map((part) => [part.slice(0, part.indexOf(':')), part.slice(part.indexOf(':') + 1)]));
};

test('the name leaves room for its logo and is shortened inside its row, never pushed out of it', () => {
  const name = rule('[data-provider-id="modelgo"][data-model-id]');
  const logo = rule('[data-provider-id="modelgo"][data-model-id]::before');
  assert.equal(logo.get('position'), 'absolute');
  assert.equal(logo.get('left'), '0');
  assert.equal(name.get('position'), 'relative', 'the logo is placed against the name');
  assert.match(logo.get('width'), /^\d+px$/);
  assert.match(name.get('padding-left'), /^\d+px$/);
  assert.ok(parseInt(name.get('padding-left'), 10) > parseInt(logo.get('width'), 10), 'the text starts after the logo');
  assert.equal(name.get('box-sizing'), 'border-box', 'the room is part of the width');
  assert.equal(name.get('max-width'), '100%');
  assert.equal(name.get('overflow'), 'hidden');
  assert.equal(name.get('text-overflow'), 'ellipsis');
  assert.equal(name.get('display'), 'inline-block', 'as wide as the name: the first menu sets it to the right');
});

test('MiMo\'s small letters are drawn larger than the other marks, and still inside the square', () => {
  const size = (text) => Number(/(\d+)px \d+px/.exec(text)[1]);
  const mimo = size(/\/mimo"[^{]*\{.*?background-size:([^;}]+)/.exec(style.split('\n').find((line) => line.includes('"/mimo"')))[1]);
  const logo = rule('[data-provider-id="modelgo"][data-model-id]::before');
  assert.ok(mimo > size(logo.get('background')) && mimo < parseInt(logo.get('width'), 10));
});
