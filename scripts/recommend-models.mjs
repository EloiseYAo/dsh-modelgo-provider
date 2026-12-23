#!/usr/bin/env node
/**
 * Candidates for "Pick by use" on the Models tab, from ModelGo's public catalog
 * and rankings, and what is out of date in data/recommendations.json.
 *
 *   node scripts/recommend-models.mjs           print both
 *   node scripts/recommend-models.mjs --check   only what is out of date; run weekly by
 *                                               .github/workflows/recommendations.yml
 *
 * Options: --catalog <file|url>, --code <file|url> and --chat <file|url> read
 * saved copies instead (the two rankings); --json <file> saves the candidates;
 * --top <n> prints more of each (5).
 *
 * It never writes the list: a person picks, writes the reasons from the
 * catalog's descriptions, and sets `checked` and `prices`. Scores come from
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
  else if (['--catalog', '--code', '--chat', '--json', '--top'].includes(argv[i]) && argv[i + 1]) opts[argv[i].slice(2)] = argv[i += 1];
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
  const [items, code, chat] = await Promise.all([read(opts.catalog), ...(opts.check ? [] : [read(opts.code), read(opts.chat)])]);
  if (!items.length) throw new Error('the catalog is empty');
  catalog = items;
  rankings = { code, chat };
} catch (error) { console.error(error.message); process.exit(2); }

if (!opts.check) {
  const found = candidates(catalog, rankings);
  for (const [scene, rows] of Object.entries(found)) {
    console.log(`${scene}${scene === 'chat' ? ' (by the chat ranking; the shipped picks follow the descriptions)' : ''}`);
    for (const row of rows.slice(0, Number(opts.top))) {
      console.log(`  ${row.id.padEnd(28)} ${row.blended === undefined ? `score ${row.score} (${row.variant || 'default'}), $${row.cost} per task` : `blended $${row.blended}, context ${row.context}`}`);
    }
  }
  if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify(found, null, 2)}\n`);
  console.log('');
}
const list = JSON.parse(fs.readFileSync(new URL('../data/recommendations.json', import.meta.url), 'utf8'));
const { problems, notices } = staleness(list, catalog, Date.now());
if (notices.length) console.log(`worth knowing:\n${notices.map((line) => `  ${line}`).join('\n')}\n`);
console.log(problems.length ? `out of date in data/recommendations.json:\n${problems.map((line) => `  ${line}`).join('\n')}` : `data/recommendations.json (checked ${list.checked}): nothing out of date`);
process.exit(problems.length ? 1 : 0);
