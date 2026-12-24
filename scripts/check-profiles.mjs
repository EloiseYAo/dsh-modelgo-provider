#!/usr/bin/env node
/**
 * Chat models on sale that data/model-profiles.json has no entry for. Without
 * an entry a model still works, but DSH's menu offers no reasoning level for it.
 *
 *   node scripts/check-profiles.mjs        (npm run profiles:check)
 *
 * Options: --catalog <file|url> and --hidden <file|url> read saved copies
 * instead. Add what is missing under `manual` in data/model-profiles.json; a
 * model without levels to choose gets an entry too (`"reasoning": false`), which
 * records that somebody looked.
 *
 * Exit status: 0 every chat model on sale has an entry; 1 some have none, listed;
 * 2 the catalog could not be read. Models the catalog lists only to a coding tool
 * that asks for hidden ones are listed apart and never change the status, nor
 * does that second read failing. No key is used and nothing is sent anywhere but
 * GETs. Not in the package.
 */
import { isChatModel } from '../lib/catalog.js';
import { HIDDEN_QUERY } from '../lib/pricing.js';
import { shippedProfiles } from '../lib/profiles.js';
import { readItems } from './read-items.mjs';

const CATALOG = 'https://modelgo-web-api.modelgo.ai/api/v1/catalog/models';
const opts = { catalog: CATALOG, hidden: `${CATALOG}?${new URLSearchParams(HIDDEN_QUERY)}` };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  if (['--catalog', '--hidden'].includes(argv[i]) && argv[i + 1]) opts[argv[i].slice(2)] = argv[i += 1];
  else { console.error(`unknown option ${argv[i]}`); process.exit(2); }
}

/** The chat models on sale, told as the plugin tells them (lib/catalog.js). */
const onSale = (items) => items.filter((m) => m.status === 'available' && isChatModel({ id: m.model_id, output: m.output_modalities, protocols: m.protocols }));
const print = (title, models) => console.log(`${title}\n${models.map((m) => `  ${m.model_id.padEnd(28)} ${m.released_at || 'no date'}  ${m.vendor ?? ''}`.trimEnd()).join('\n')}`);

const [listed, hidden] = await Promise.allSettled([readItems(opts.catalog), readItems(opts.hidden)]);
if (listed.status === 'rejected') { console.error(listed.reason.message); process.exit(2); }
const chat = onSale(listed.value);
if (!chat.length) { console.error('the catalog lists no chat model on sale'); process.exit(2); }

const profiles = shippedProfiles();
const uncovered = (models) => models.filter((m) => !Object.hasOwn(profiles, m.model_id));
const missing = uncovered(chat);
if (hidden.status === 'fulfilled') {
  const known = new Set(listed.value.map((m) => m.model_id));
  const apart = uncovered(onSale(hidden.value.filter((m) => !known.has(m.model_id))));
  if (apart.length) print('hidden models without an entry (not counted):', apart);
} else console.log(`hidden models not checked: ${hidden.reason.message}`);
if (missing.length) print(`${missing.length} of ${chat.length} chat models on sale have no entry in data/model-profiles.json:`, missing);
else console.log(`all ${chat.length} chat models on sale have an entry in data/model-profiles.json`);
process.exitCode = missing.length ? 1 : 0;
