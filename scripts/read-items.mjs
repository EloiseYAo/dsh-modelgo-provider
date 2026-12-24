import fs from 'node:fs';

/** Every item of a paged list of the public web API, by cursor (the catalog) or by page number (the rankings); or of a saved copy. */
export async function readItems(where) {
  if (!/^https?:\/\//.test(where)) {
    const body = JSON.parse(fs.readFileSync(where, 'utf8'));
    const items = Array.isArray(body) ? body : body?.data?.items;
    if (!Array.isArray(items)) throw new Error(`no items in ${where}`);
    return items;
  }
  const items = [];
  let cursor;
  for (let page = 1; page <= 20; page += 1) {
    const url = new URL(where);
    url.searchParams.set('page_size', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    else if (page > 1) url.searchParams.set('page', String(page));
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'dsh-modelgo-provider data check' }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    const { data } = await res.json();
    if (!Array.isArray(data?.items)) throw new Error(`no items from ${url}`);
    items.push(...data.items);
    cursor = data.has_more ? String(data.next_cursor) : undefined;
    if (!cursor && !(data.total > items.length && data.items.length)) return items;
  }
  throw new Error(`more pages than expected from ${where}`);
}
