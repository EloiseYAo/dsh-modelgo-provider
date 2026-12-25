import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (script, ...args) => { const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { encoding: 'utf8' }); return { status, stdout, stderr }; };
const inDir = (body) => () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgo-profile-scripts-'));
  const save = (name, value) => { const file = path.join(dir, name); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); return file; };
  try { return body(save); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const pi = { providers: { modelgo: { api: 'openai-completions', models: [{ id: 'gpt-5', name: 'not kept', reasoning: true }, { id: 'qwen3.6-flash', reasoning: true }] } } };

test('importing again replaces the imported models and keeps everything maintained by hand', inDir((save) => {
  const shipped = read(path.join(root, 'data', 'model-profiles.json'));
  assert.ok(shipped.manual['deepseek-flash'], 'deepseek-flash is kept by hand');
  assert.deepEqual(Object.keys(shipped.manual).filter((id) => id in shipped.models), ['kimi-k3', 'qwen3.6-flash'], 'a model is in both only to correct single fields');
  const target = save('profiles.json', shipped);
  const { status, stdout, stderr } = run('import-pi-models.mjs', save('pi.json', pi), target);
  assert.equal(status, 0, stderr);
  const after = read(target);
  assert.deepEqual(after.models, { 'gpt-5': { api: 'openai-completions', reasoning: true }, 'qwen3.6-flash': { api: 'openai-completions', reasoning: true } });
  for (const part of ['manual', 'sites', 'verified']) assert.deepEqual(after[part], shipped[part], part);
  assert.match(stdout, /in both.*qwen3\.6-flash/);
}));

test('a source without models is refused and nothing is written', inDir((save) => {
  const text = '{ "models": { "gpt-5": {} } }';
  const target = save('profiles.json', text);
  for (const source of [{}, { providers: {} }, { providers: { modelgo: { api: 'openai-completions', models: [] } } }]) {
    const { status, stderr } = run('import-pi-models.mjs', save('pi.json', source), target);
    assert.equal(status, 1);
    assert.match(stderr, /no models in/);
    assert.equal(fs.readFileSync(target, 'utf8'), text);
  }
}));

test('far fewer models than before are written with a warning that names those gone; a few less without one', inDir((save) => {
  const source = (n) => save('pi.json', { providers: { modelgo: { api: 'openai-completions', models: Array.from({ length: n }, (_, i) => ({ id: `m${i}` })) } } });
  const target = path.join(path.dirname(source(10)), 'profiles.json');
  assert.equal(run('import-pi-models.mjs', source(10), target).status, 0);
  const few = run('import-pi-models.mjs', source(8), target);
  assert.deepEqual([few.status, few.stderr], [0, '']);
  const far = run('import-pi-models.mjs', source(6), target);
  assert.equal(far.status, 0);
  assert.match(far.stderr, /far fewer imported models than before \(8 to 6\).*Gone: m6, m7/);
  assert.equal(Object.keys(read(target).models).length, 6);
}));

test('a snapshot that cannot be read is not overwritten; one that is not there is created', inDir((save) => {
  const source = save('pi.json', pi);
  const broken = save('broken.json', '{ "manual": ');
  assert.notEqual(run('import-pi-models.mjs', source, broken).status, 0);
  assert.equal(fs.readFileSync(broken, 'utf8'), '{ "manual": ');
  const fresh = path.join(path.dirname(source), 'fresh.json');
  assert.equal(run('import-pi-models.mjs', source, fresh).status, 0);
  assert.deepEqual(Object.keys(read(fresh).models), ['gpt-5', 'qwen3.6-flash']);
}));

const item = (model_id, extra = {}) => ({ model_id, vendor: 'Mock', status: 'available', released_at: '2026-12-01', output_modalities: ['text'], protocols: ['openai_chat_completions'], ...extra });
const NOT_CHAT = [item('new-image', { output_modalities: ['image'], protocols: ['openai_images'] }), item('new-other-protocol', { protocols: ['typesafe_systemone'] }), item('new-gone', { status: 'offline' })];

test('the coverage check fails on a chat model on sale without an entry, and names it', inDir((save) => {
  const hidden = save('hidden.json', { data: { items: [] } });
  const covered = run('check-profiles.mjs', '--catalog', save('a.json', { data: { items: [item('gpt-5'), item('deepseek-flash'), ...NOT_CHAT] } }), '--hidden', hidden);
  assert.deepEqual([covered.status, covered.stdout], [0, 'all 2 chat models on sale have an entry in data/model-profiles.json\n']);
  const missing = run('check-profiles.mjs', '--catalog', save('b.json', { data: { items: [item('gpt-5'), item('brand-new'), ...NOT_CHAT] } }), '--hidden', hidden);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^1 of 2 chat models on sale have no entry in data\/model-profiles\.json:\n  brand-new +2026-12-01  Mock\n$/);
}));

test('the coverage check lists hidden models apart and does not fail on them, nor when they cannot be read', inDir((save) => {
  const catalog = save('a.json', { data: { items: [item('gpt-5')] } });
  // The read for hidden models lists the public ones too.
  const hidden = run('check-profiles.mjs', '--catalog', catalog, '--hidden', save('h.json', { data: { items: [item('gpt-5'), item('new-hidden'), item('deepseek-v4-flash')] } }));
  assert.equal(hidden.status, 0);
  assert.match(hidden.stdout, /^hidden models without an entry \(not counted\):\n  new-hidden .*\nall 1 chat models/);
  const unread = run('check-profiles.mjs', '--catalog', catalog, '--hidden', path.join(path.dirname(catalog), 'none.json'));
  assert.equal(unread.status, 0);
  assert.match(unread.stdout, /hidden models not checked/);
}));

test('the coverage check tells a catalog it could not read from one that is covered', inDir((save) => {
  const hidden = save('hidden.json', { data: { items: [] } });
  for (const catalog of [save('empty.json', { data: { items: [] } }), save('shape.json', { data: {} }), save('null.json', 'null'), path.join(path.dirname(hidden), 'none.json')]) {
    const { status, stderr } = run('check-profiles.mjs', '--catalog', catalog, '--hidden', hidden);
    assert.equal(status, 2);
    assert.match(stderr, /^[^\n]+\n$/, 'one line, not a stack trace');
  }
}));
