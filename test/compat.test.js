import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { imageBytesBudget, imageProfileFields, REQUEST_IMAGE_BUDGET_COUNT } from '../lib/image-limits.js';
import { normalizeApiKey } from '../lib/util.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const shipped = ['index.js', ...readdirSync(new URL('../lib/', import.meta.url)).map((f) => `lib/${f}`)];

// Issue #2: DSH 0.2.3+ no longer exports assertUsableApiKey, and a static named
// import of a missing export fails the whole plugin at link time.
test('no shipped module statically imports an export that newer DSH lines dropped', () => {
  for (const name of shipped) {
    for (const [, names] of read(name).matchAll(/import\s*\{([^}]*)\}\s*from\s*'@deepseek-ai\/dsh-llm'/g)) {
      assert.doesNotMatch(names, /\bassertUsableApiKey\b/, name);
    }
  }
});

test('the local key check follows the DSH rule', () => {
  assert.deepEqual(normalizeApiKey('  mgk_abcdef123  '), { ok: true, value: 'mgk_abcdef123' });
  assert.deepEqual(normalizeApiKey(' \n '), { ok: false, reason: 'empty' });
  assert.deepEqual(normalizeApiKey(undefined), { ok: false, reason: 'empty' });
  assert.deepEqual(normalizeApiKey('mgk_abc def'), { ok: false, reason: 'illegalCharacters' });
  assert.deepEqual(normalizeApiKey('mgk_密钥'), { ok: false, reason: 'illegalCharacters' });
});

test('image limits carry the fields both DSH lines read', () => {
  for (const cap of [undefined, 4 * 1024 * 1024, 33554432, 512 * 1024 * 1024]) {
    const fields = imageProfileFields(cap);
    assert.equal(fields.maxRequestImageBytes, imageBytesBudget(cap));
    // 0.2.1–0.2.2: the per-image cap is `requestImageMaxBytes`.
    assert.ok(Number.isSafeInteger(fields.requestImageMaxBytes) && fields.requestImageMaxBytes > 0);
    // 0.2.3+ (dsh-llm-pi-ai image-policy): floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3,
    // capped by maxImageBytes; it must be a positive finite byte count, not NaN.
    assert.equal(fields.requestImageBudgetCount, REQUEST_IMAGE_BUDGET_COUNT);
    assert.ok(fields.requestImageBudgetCount <= Math.floor(fields.maxRequestImageBytes / 4), 'DSH refuses a divisor above a quarter of the budget');
    const allocated = Math.floor(fields.maxRequestImageBytes / fields.requestImageBudgetCount / 4) * 3;
    const perImage = Math.min(allocated, fields.maxImageBytes);
    assert.ok(Number.isSafeInteger(perImage) && perImage > 0, `per-image budget ${perImage}`);
  }
});

test('engines.dsh and the DSH peers admit 0.2.x to 0.4.x, and nothing past 0.4', () => {
  const range = pkg.engines.dsh;
  for (const peer of ['@deepseek-ai/dsh-credentials', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-llm-pi-ai']) {
    assert.equal(pkg.peerDependencies[peer], range, peer);
  }
  assert.match(range, /^>=0\.2\.1-rc\.1 /);
  assert.match(range, />=0\.3\.0-0 <0\.4\.0-0 \|\| >=0\.4\.0-0 <0\.5\.0-0$/);
});
