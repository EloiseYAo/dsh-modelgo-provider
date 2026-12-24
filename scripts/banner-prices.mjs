#!/usr/bin/env node
/**
 * The price examples on the README banner against ModelGo's public catalog.
 *
 *   node scripts/banner-prices.mjs           every model that may be shown, then the check
 *   node scripts/banner-prices.mjs --check   only whether the banner's figures still hold
 *
 * To change the figures, run scripts/render-banner.mjs: it reads the catalog,
 * draws the images and records what they show in docs/images/banner-src/prices.json.
 * The models are PICKS in banner-prices-lib.mjs.
 *
 * Exit status: 0 the figures hold; 1 they do not; 2 the catalog could not be read.
 * No key is used and nothing is sent but GETs. Not in the package.
 */
import { readFileSync } from 'node:fs';
import { RECORD, compareRecord, eligible, officialList, readCatalog } from './banner-prices-lib.mjs';

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--check');
if (unknown.length) { console.error(`unknown option ${unknown.join(' ')}`); process.exit(2); }

let items;
try { items = await readCatalog(); } catch (error) { console.error(error.message); process.exit(2); }
const list = officialList();
if (list.broken) { console.error('data/official-prices.json cannot be read'); process.exit(2); }

if (!args.includes('--check')) {
  console.log(`output price per 1M tokens, USD; read ${new Date().toISOString()}`);
  for (const one of eligible(items, list)) console.log(`  ${one.id.padEnd(26)} $${one.official} -> $${one.modelgo}  ${one.off}% less`);
  console.log('');
}
const record = JSON.parse(readFileSync(RECORD, 'utf8'));
const { problems, notices } = compareRecord(record, items, list);
if (notices.length) console.log(`worth knowing:\n${notices.map((line) => `  ${line}`).join('\n')}\n`);
console.log(problems.length
  ? `the banner no longer matches the catalog:\n${problems.map((line) => `  ${line}`).join('\n')}\nredraw it: node scripts/render-banner.mjs`
  : `banner prices (checked ${record.checked}): match the catalog`);
process.exit(problems.length ? 1 : 0);
