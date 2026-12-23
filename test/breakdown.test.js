import test from 'node:test';
import assert from 'node:assert/strict';
import { INPUT_PARTS, inputBreakdown, textTokens } from '../lib/breakdown.js';

const text = (value) => ({ type: 'text', text: value });
const msg = (role, kind, content, extra = {}) => ({ id: `m${Math.random()}`, role, ...(kind ? { source: { kind } } : {}), content, ...extra });
const words = (n) => 'abcd'.repeat(n);

test('every part of a request lands in its own class, as whole token counts', () => {
  const parts = inputBreakdown({
    tools: [{ name: 'read', description: words(100), parameters: { type: 'object' } }],
    messages: [
      msg('system', 'system-prompt', [text(words(200))]),
      msg('user', 'agent-instructions', [text(words(30))]),
      msg('user', 'skill-catalog', [text(words(40))]),
      msg('user', 'user', [text(words(10))]),
      // A one-shot input has no source: it is the user's.
      { role: 'user', content: [text(words(5))] },
      msg('user', 'skill-invocation', [text(words(50))]),
      msg('assistant', 'model', [{ type: 'reasoning', text: words(60) }, text(words(20)), { type: 'tool-call', id: 'c1', name: 'read', arguments: words(15) }, { type: 'tool-call', id: 'c2', name: 'skill', arguments: '{}' }]),
      msg('tool', 'tool', [text(words(300))], { toolCallId: 'c1' }),
      msg('tool', 'tool', [text(words(80))], { toolCallId: 'c2' }),
      msg('developer', 'tool-registry', [{ type: 'tool-addition', toolName: 'write' }, text(words(7))]),
    ],
  });
  assert.deepEqual(Object.keys(parts).sort(), ['ar', 'ij', 'sk', 'sp', 'td', 'th', 'tr', 'um'].sort());
  for (const value of Object.values(parts)) assert.ok(Number.isInteger(value) && value > 0);
  // Roughly a token per four ASCII characters, plus a few per message.
  assert.ok(parts.sp >= 200 && parts.sp < 210, `system ${parts.sp}`);
  assert.ok(parts.tr >= 300 && parts.tr < 310, 'a tool result');
  assert.ok(parts.sk >= 50 + 80 && parts.sk < 50 + 80 + 40, 'an invoked skill and the skill tool result, not the skill list');
  assert.ok(parts.ij >= 30 + 40 + 7, 'workspace instructions, the skill list and a developer note');
  assert.ok(parts.td > 100, 'the tool list and the tool-addition block');
  assert.ok(parts.um >= 15 && parts.um < 30);
  assert.ok(parts.th >= 60 && parts.th < 66);
  assert.ok(parts.ar >= 20 + 15);
  assert.deepEqual(INPUT_PARTS, ['sp', 'td', 'um', 'sk', 'ij', 'tr', 'th', 'ar', 'un']);
});

test('what the plugin does not recognise is still counted: an unknown kind is injected content, an unknown role or block is unattributed', () => {
  const parts = inputBreakdown({
    messages: [
      msg('user', 'someone-new', [text(words(40))]),
      msg('user', 'user', [{ type: 'hologram', data: words(20) }]),
      msg('narrator', 'x', [text(words(10))]),
      msg('developer', 'tool-registry', [{ type: 'tool-removal', toolName: 'gone' }]),
    ],
  });
  assert.ok(parts.ij >= 40);
  // An unknown block weighs its framing (its fields are not walked); an unknown role its text.
  assert.ok(parts.un >= 4 + 10, 'an unknown block and an unknown role');
  assert.ok(parts.td > 0, 'a tool-removal belongs to the tool declarations');
  assert.ok(parts.um <= 4, 'no text of the user\'s own, only the message framing');
});

test('a one-shot call\'s system text, the user\'s own retry and question answers, images and offloaded images', () => {
  const parts = inputBreakdown({
    system: words(100),
    messages: [
      msg('user', 'retry', []),
      msg('user', 'user-question-reply', [text(words(10))]),
      msg('user', 'user', [{ type: 'image', attachment: { width: 750, height: 1000 } }]),
      msg('user', 'user', [{ type: 'image', offloaded: true, attachment: { width: 4000, height: 4000 } }]),
    ],
  });
  assert.ok(parts.sp >= 100);
  // 750×1000 px ≈ 1000 tokens; an offloaded image is a short line of text.
  assert.ok(parts.um >= 1000 + 10 && parts.um < 1100, `user ${parts.um}`);
});

test('CJK text weighs about a token a character, code and English about a quarter', () => {
  assert.equal(textTokens(''), 0);
  assert.equal(textTokens('abcdabcd'), 2);
  assert.equal(textTokens('省钱省钱'), 4);
  assert.equal(textTokens('ab省钱'), 3);
  // An emoji is a token or two, as tokenizers split them.
  assert.ok(textTokens('😀') >= 1 && textTokens('😀') <= 2);
  assert.equal(textTokens('省钱'.repeat(1000) + 'abcd'.repeat(1000)), 3000);
});

test('nothing to count, or a request it cannot read: no breakdown, never a throw', () => {
  assert.equal(inputBreakdown({}), undefined);
  assert.equal(inputBreakdown({ messages: [] }), undefined);
  assert.equal(inputBreakdown(undefined), undefined);
  assert.equal(inputBreakdown({ messages: 'nope', tools: 7 }), undefined);
  const loop = {}; loop.self = loop;
  const parts = inputBreakdown({ messages: [null, 5, msg('user', 'user', [null, { type: 'mystery', loop }])], tools: [loop] });
  assert.ok(parts === undefined || Object.values(parts).every((v) => Number.isInteger(v)));
  const hostile = { get messages() { throw new Error('boom'); } };
  assert.equal(inputBreakdown(hostile), undefined);
});

test('the result carries numbers only, never text of the request', () => {
  const secret = 'TOP-SECRET-PROMPT-TEXT';
  const parts = inputBreakdown({ tools: [{ name: secret, description: secret, parameters: {} }], messages: [msg('user', secret, [text(secret)]), msg('tool', 'tool', [text(secret)], { toolCallId: secret })] });
  assert.doesNotMatch(JSON.stringify(parts), /SECRET/);
  assert.ok(Object.values(parts).every((v) => typeof v === 'number'));
});
