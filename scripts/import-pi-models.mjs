#!/usr/bin/env node
/**
 * Regenerate the imported part of data/model-profiles.json (`models`) from a pi `models.json`.
 *
 * The snapshot holds the wire quirks no model listing discloses (thinking
 * format, level map, compat switches). `models` comes from the pi config
 * ModelGo maintains in github.com/modelgo/clients and is replaced as a whole:
 * do not edit it by hand. Everything else in the file is kept as it is:
 *
 *   manual   models that config does not have, and single fields that correct
 *            an imported one; these win over `models` (lib/profiles.js)
 *   sites    limits one site sets lower than the vendor
 *
 * A source without models is refused and nothing is written; one with far fewer
 * than the snapshot has is written, with a warning.
 *
 *   node scripts/import-pi-models.mjs ~/.pi/agent/models.json [snapshot to update]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) { console.error('usage: node scripts/import-pi-models.mjs <pi models.json> [snapshot to update]'); process.exit(2); }

const KEPT = ['contextWindow', 'maxTokens', 'input', 'reasoning', 'thinkingLevelMap', 'compat'];
const models = {};
for (const provider of Object.values(JSON.parse(readFileSync(source, 'utf8')).providers ?? {})) {
  for (const model of provider.models ?? []) {
    models[model.id] = { api: provider.api, ...Object.fromEntries(KEPT.filter((k) => k in model).map((k) => [k, model[k]])) };
  }
}
const count = Object.keys(models).length;
if (!count) { console.error(`no models in ${source}; nothing written`); process.exit(1); }
const sorted = Object.fromEntries(Object.entries(models).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const target = process.argv[3] ?? fileURLToPath(new URL('../data/model-profiles.json', import.meta.url));
// Only a file that is not there yet is a first generation: one that cannot be read must not be overwritten.
const kept = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {};
const { source: _source, models: before = {}, manual = {}, sites = {}, ...rest } = kept;
writeFileSync(target, `${JSON.stringify({ source: 'github.com/modelgo/clients pi/install.sh', models: sorted, manual, sites, ...rest }, null, 2)}\n`);
console.log(`wrote ${count} imported models, kept ${Object.keys(manual).length} manual entries`);
const had = Object.keys(before).length;
const gone = Object.keys(before).filter((id) => !(id in sorted));
if (count < had * 0.8) console.warn(`far fewer imported models than before (${had} to ${count}); check the source before committing. Gone: ${gone.join(', ')}`);
const both = Object.keys(manual).filter((id) => id in sorted);
if (both.length) console.log(`in both, the manual fields win; remove those the import now has right: ${both.join(', ')}`);
