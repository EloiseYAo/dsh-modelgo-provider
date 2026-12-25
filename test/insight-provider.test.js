/** Whose calls a provider's are (lib/insight-provider.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalAddress, providerAddresses, providerKinds } from '../lib/insight-provider.js';

test('this computer\'s and private addresses are local; public ones are not', () => {
  for (const at of ['http://localhost:11434', 'http://LOCALHOST./v1', 'http://127.0.0.1:1234/v1', 'http://127.1', 'http://0x7f.0.0.1', 'http://0.0.0.0:8000', 'http://10.1.2.3', 'http://192.168.0.5/v1', 'http://172.16.0.1', 'http://172.31.255.1', 'http://100.64.1.1', 'http://169.254.1.1',
    'http://[::1]:8080', 'http://[fd12:3456::1]', 'http://[fe80::1]', 'http://[::ffff:192.168.1.2]', 'http://gpu-box:8000', 'http://nas.local', 'http://llm.corp.internal', 'http://x.home.arpa']) assert.equal(isLocalAddress(at), true, at);
  for (const at of ['https://api.openai.com/v1', 'http://172.32.0.1', 'http://11.0.0.1', 'http://192.169.0.1', 'http://100.128.0.1', 'https://localhost.example.com', 'https://10.0.0.1.nip.io', 'http://[2001:db8::1]', 'http://[::ffff:8.8.8.8]', 'not an address', '', undefined, 5]) assert.equal(isLocalAddress(at), false, String(at));
});

test('ModelGo\'s own, local and other providers are told by name and by the address configured now', () => {
  const kindOf = providerKinds({ own: ['modelgo'], gateways: ['https://relay.example.com/v1'], addresses: {
    'my-modelgo': 'https://api.modelgo.ai/v1', com: 'https://API.modelgo.com', bare: 'https://modelgo.ai', relay: 'https://relay.example.com/other', fake: 'https://modelgo.ai.example.com', fake2: 'https://notmodelgo.ai', vllm: 'http://10.0.0.8:8000/v1', openai: 'https://proxy.example.com:8443', modelgo: 'http://127.0.0.1:9', 'constructor': 'x' } });
  for (const p of ['modelgo', 'my-modelgo', 'com', 'bare', 'relay']) assert.equal(kindOf(p), 'own', p);
  for (const p of ['vllm', 'ollama', 'Ollama', 'lmstudio', 'lm-studio', 'LM Studio', 'llama.cpp', 'llama-cpp']) assert.equal(kindOf(p), 'local', p);
  for (const p of ['fake', 'fake2', 'openai', 'anthropic', 'gone', 'llama-api', 'constructor', '__proto__', 'toString']) assert.equal(kindOf(p), undefined, p);
});

test('addresses come from where DSH says each provider is configured; anything missing is no address', () => {
  const llm = { listConfigurableProviders: () => [
    { provider: 'acme', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'acme'] }, { provider: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
    { provider: 'team', settingsNs: 'llm-pi-ai-team', settingsPath: [] }, { provider: 'lost', settingsNs: 'gone', settingsPath: ['a', 'b'] }, { provider: 'proto', settingsNs: 'llm-pi-ai', settingsPath: ['constructor'] }] };
  let asked;
  const settings = { describe: (options) => { asked = options; return [{ ns: 'llm-pi-ai', value: { providers: { acme: { baseURL: 'https://api.modelgo.ai/v1', apiKeyEnv: 'K' }, openai: {} } } }, { ns: 'llm-pi-ai-team', value: { provider: 'team', baseURL: 'http://127.0.0.1:1' } }]; } };
  assert.deepEqual(providerAddresses(llm, settings), { acme: 'https://api.modelgo.ai/v1', team: 'http://127.0.0.1:1' });
  assert.deepEqual(asked, { redactSecrets: true });
  for (const [l, s] of [[undefined, undefined], [{}, settings], [llm, undefined], [llm, { describe: () => { throw new Error('x'); } }], [llm, { describe: () => undefined }]]) assert.deepEqual(providerAddresses(l, s), {});
});
