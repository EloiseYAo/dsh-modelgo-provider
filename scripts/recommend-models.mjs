#!/usr/bin/env node
/**
 * Candidates for "Pick by use" on the Models tab, from ModelGo's public catalog
 * and rankings, and what is out of date in data/recommendations.json.
 *
 *   node scripts/recommend-models.mjs           print both
 *   node scripts/recommend-models.mjs --check   only what is out of date, the picks worked out
 *                                               again by the same rules; run weekly by
 *                                               .github/workflows/recommendations.yml
 *
 * Options: --catalog <file|url>, --code <file|url> and --chat <file|url> read
 * saved copies instead (the two rankings); --json <file> saves the candidates;
 * --snapshot <file> saves what the rules read of the catalog and the rankings, for
 * test/fixtures/recommend-snapshot.json (renew it with every change of the list);
 * --top <n> prints more of each ranking (5).
 *
 * It never writes the list: a person takes over the picks, writes the reasons
 * (what the rule says, or the catalog's descriptions), and sets `checked` and `prices`. Scores come from
 * the rankings and are for picking only; they stay out of the list and the plugin.
 *
 * Exit status: 0 nothing out of date; 1 something is; 2 a source could not be
 * read. No key is used and nothing is sent anywhere but GETs. Not in the package.
 */
import fs from 'node:fs';
import { candidates, staleness } from './recommend-models-lib.mjs';

const API = 'https://modelgo-web-api.modelgo.ai/api/v1';
const ranking = (type, metric) => `${API}/model-discovery/rankings?type=${type}&metric=${metric}&integrated=true`;
const opts = {
  catalog: `${API}/catalog/models`, code: ranking('CODE_GENERATION', 'CODING_INDEX'), chat: ranking('TEXT_CHAT', 'INTELLIGENCE_INDEX'), top: '5',
};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--check') opts.check = true;
  else if (['--catalog', '--code', '--chat', '--json', '--snapshot', '--top'].includes(argv[i]) && argv[i + 1]) opts[argv[i].slice(2)] = argv[i += 1];
  else { console.error(`unknown option ${argv[i]}`); process.exit(2); }
}

/** Every item of a paged list: by cursor (the catalog) or by page number (the rankings). */
async function read(where) {
  if (!/^https?:\/\//.test(where)) {
    const body = JSON.parse(fs.readFileSync(where, 'utf8'));
    return Array.isArray(body) ? body : body.data.items;
  }
  const items = [];
  let cursor;
  for (let page = 1; page <= 20; page += 1) {
    const url = new URL(where);
    url.searchParams.set('page_size', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    else if (page > 1) url.searchParams.set('page', String(page));
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'dsh-modelgo-provider recommendations check' }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    const { data } = await res.json();
    if (!Array.isArray(data?.items)) throw new Error(`no items from ${url}`);
    items.push(...data.items);
    cursor = data.has_more ? String(data.next_cursor) : undefined;
    if (!cursor && !(data.total > items.length && data.items.length)) return items;
  }
  throw new Error(`more pages than expected from ${where}`);
}

let catalog;
let rankings;
try {
  const [items, code, chat] = await Promise.all([read(opts.catalog), read(opts.code), read(opts.chat)]);
  for (const [what, list] of Object.entries({ catalog: items, 'code ranking': code, 'chat ranking': chat })) if (!list.length) throw new Error(`the ${what} is empty`);
  catalog = items;
  rankings = { code, chat };
} catch (error) { console.error(error.message); process.exit(2); }

if (!opts.check) {
  const found = candidates(catalog, rankings);
  for (const [scene, { cost, picks, models }] of Object.entries(found)) {
    const line = (m) => `${m.id.padEnd(24)} score ${m.score}${m.variant ? ` (${m.variant})` : ''}, ${m.cost !== undefined ? `$${+m.cost.toFixed(4)}` : 'no cost'} ${cost === 'price' ? 'blended per 1M' : 'per task'}`;
    console.log(scene);
    for (const [position, m] of Object.entries(picks)) console.log(`  ${position.padEnd(9)} ${line(m)}`);
    for (const [i, m] of models.slice(0, Number(opts.top)).entries()) console.log(`    ${String(i + 1).padStart(2)}. ${line(m)}`);
  }
  if (opts.snapshot) {
    const only = (item, keys) => Object.fromEntries(keys.filter((key) => item[key] !== undefined).map((key) => [key, item[key]]));
    const rows = (list) => list.map((row) => only(row, ['modelgo_id', 'model_variant', 'primary_score', 'cost_value', 'end_to_end_latency_ms']));
    const items = catalog.filter((item) => item.pricing?.mode === 'token').map((item) => only(item, ['model_id', 'vendor', 'input_modalities', 'output_modalities', 'protocols', 'context_length', 'coding_tools', 'input_price', 'output_price', 'pricing', 'pricing_rules', 'description', 'description_en']));
    fs.writeFileSync(opts.snapshot, `{"taken":"${new Date().toISOString().slice(0, 10)}",\n${Object.entries({ catalog: items, code: rows(rankings.code), chat: rows(rankings.chat) }).map(([key, list]) => `"${key}":[\n${list.map((one) => JSON.stringify(one)).join(',\n')}\n]`).join(',\n')}}\n`);
  }
  if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify(found, null, 2)}\n`);
  console.log('');
}
const list = JSON.parse(fs.readFileSync(new URL('../data/recommendations.json', import.meta.url), 'utf8'));
const { problems, notices } = staleness(list, catalog, Date.now(), rankings);
if (notices.length) console.log(`worth knowing:\n${notices.map((line) => `  ${line}`).join('\n')}\n`);
console.log(problems.length ? `out of date in data/recommendations.json:\n${problems.map((line) => `  ${line}`).join('\n')}` : `data/recommendations.json (checked ${list.checked}): nothing out of date`);
process.exit(problems.length ? 1 : 0);
