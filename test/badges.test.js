import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG } from '../scripts/mock-gateway.mjs';
import { badgesFor, badgesSupported, modelBadge } from '../lib/badges.js';
import { discountFor, officialFor, parseOfficial } from '../lib/official.js';
import { parseCatalog } from '../lib/pricing.js';

const NOW = Date.parse('2026-12-22T05:00:00Z');
const table = (() => {
  const t = parseCatalog(CATALOG);
  t.fresh = { ...t.fresh, 'gpt-5': { isNew: false }, 'claude-sonnet-5': { isNew: true }, 'peak-demo': { releasedAt: '2026-12-20' } };
  return t;
})();
const list = parseOfficial({ models: { 'peak-demo': { input: 3, output: 12 } }, catalog_verified: ['gpt-5'] });

test('a badge says new, the discount, or both; in English and Chinese, with the tone DSH defines', () => {
  assert.deepEqual(modelBadge({ isNew: true }), { text: { en: 'New', zh: '新' }, tone: 'info' });
  assert.deepEqual(modelBadge({ discount: { tenths: 5, off: 50 } }), { text: { en: '50% off', zh: '5 折' }, tone: 'success' });
  assert.deepEqual(modelBadge({ isNew: true, discount: { tenths: 3.8, off: 62 } }), { text: { en: 'New · 62% off', zh: '新 · 3.8 折' }, tone: 'info' });
  assert.equal(modelBadge({}), undefined);
});

test('badges only where the host shows them: DSH 0.2.2 and later; 0.2.1 gets none', () => {
  for (const v of ['0.2.2-rc.1', '0.2.2', '0.2.3-alpha.4', '0.3.0-rc.4']) assert.equal(badgesSupported(v), true, v);
  for (const v of ['0.2.1', '0.2.1-rc.2', '0.2.1-rc.5']) assert.equal(badgesSupported(v), false, v);
  for (const v of [undefined, '', 'not-a-version']) assert.equal(badgesSupported(v), false, `${v}: a version that cannot be read gets none`);
});

test('the discount is the Models tab\'s: against the struck-out price unless it is overstated, at the usual price; new is the Models tab\'s rule', () => {
  const ids = ['gpt-5', 'claude-sonnet-5', 'long-context-demo', 'peak-demo', 'not-in-catalog'];
  const badges = badgesFor({ ids, table, list, seen: new Set(['gpt-5', 'claude-sonnet-5', 'long-context-demo', 'peak-demo']), now: NOW });
  const gpt = discountFor(table.prices['gpt-5'], officialFor('gpt-5', table.prices['gpt-5'], list), { currency: 'USD' });
  assert.deepEqual(badges.get('gpt-5'), modelBadge({ discount: gpt }), 'confirmed catalog price');
  assert.deepEqual(badges.get('peak-demo').text.zh, '新 · 1.7 折', 'list price, at the usual (not peak) price; released two days ago');
  assert.deepEqual(badges.get('claude-sonnet-5'), modelBadge({ isNew: true }), 'the catalog calls it new');
  assert.equal(badges.has('long-context-demo'), false);
  assert.equal(badges.has('not-in-catalog'), false, 'a model the public catalog does not list (hidden) is never new');
  // gpt-5's struck-out price without the confirmation: the same discount, against the list price.
  const unchecked = badgesFor({ ids: ['gpt-5'], table, list: parseOfficial({}), seen: new Set(['gpt-5']), now: NOW });
  assert.deepEqual(unchecked.get('gpt-5'), modelBadge({ discount: gpt }));
  // Named as above every vendor listing: no discount.
  const over = badgesFor({ ids: ['gpt-5'], table, list: parseOfficial({ catalog_overstated: ['gpt-5'] }), seen: new Set(['gpt-5']), now: NOW });
  assert.equal(over.has('gpt-5'), false);
  // Not yet seen on the Models tab: new until it is opened.
  assert.deepEqual(badgesFor({ ids: ['long-context-demo'], table, list, seen: new Set(), now: NOW }).get('long-context-demo'), modelBadge({ isNew: true }));
  assert.equal(badgesFor({ ids, table: undefined, list, seen: undefined, now: NOW }).size, 0, 'no price table yet: no badges');
});
