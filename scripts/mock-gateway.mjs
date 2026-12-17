/**
 * A local stand-in for the ModelGo gateway, for tests that must not touch the
 * real site. It accepts one key and answers with the gateway's real response
 * shapes:
 *
 *   GET  /v1/models                    model list
 *   GET  /v1/models/{id}/endpoints     advertised protocols
 *   POST /v1/chat/completions          OpenAI SSE stream
 *   POST /v1/messages                  Anthropic SSE stream
 *   POST /v1/images/generations        OpenAI Images; a link, or base64 for gpt-image models
 *   POST /v1/modelgo/images            unified images; refuses undeclared parameters as the site does
 *
 * A chat request that offers the image tool and asks to "draw" gets a call to
 * that tool back, so one prompt runs the whole loop.
 *
 * Run it directly to try the plugin by hand:
 *
 *   node scripts/mock-gateway.mjs        # prints the base URL and the key
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

export const MOCK_KEY = 'mgk_smoke_test_key_0001';

const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const event of events) res.write(event);
  res.end();
};
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const item = (id) => ({ id, object: 'model', created: 1735689600, context_length: 200000, max_request_bytes: 33554432, input_modalities: ['text', 'image'], output_modalities: ['text'] });

const imageItem = (id) => ({ ...item(id), output_modalities: ['image'] });

/** A real PNG, drawn from scratch: a sun over hills. */
export function samplePng(width = 768, height = 512) {
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const [u, v] = [x / width, y / height];
      const far = 0.62 + 0.06 * Math.sin(u * 9);
      const near = 0.78 + 0.07 * Math.sin(u * 6 + 2);
      const sun = Math.hypot((u - 0.7) * width, (v - 0.34) * height) < height * 0.13;
      const rgb = v > near ? [38, 70, 83] : v > far ? [42, 124, 120] : sun ? [255, 236, 179] : [244 - 60 * v, 162 + 40 * v, 97 + 110 * v];
      row.set(rgb.map(Math.round), 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const UNIFIED_SIZES = ['1024x1024', '1536x1024', '1024x1536'];
const IMAGE_PROTOCOL = { 'gpt-image-2': ['openai_images', 'openai_images_edits'], 'doubao-seedream-5.0-pro': ['openai_images', 'ark_images_generations'], 'unified-image-demo': ['openai_images', 'modelgo_images'], 'gemini-3-pro-image': ['gemini_generate_content_managed'] };

/**
 * Start the mock on a free loopback port.
 * @param options.models - chat model ids to list; the array may be changed while running.
 * @param options.imageDelayMs - how long an image takes.
 * @returns the origin, every request seen so far, and a close function.
 */
export async function startMockGateway({ port = 0, models = ['gpt-5', 'claude-sonnet-5'], imageDelayMs = 0 } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const route = url.pathname;
    if (req.method === 'GET' && route === '/files/seedream.png') { seen.push({ method: 'GET', route, download: true, authorization: req.headers.authorization }); res.writeHead(200, { 'content-type': 'image/png' }); return res.end(samplePng()); }
    const key = (req.headers.authorization ?? '').replace(/^Bearer /, '') || req.headers['x-api-key'];
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = body ? JSON.parse(body) : undefined;
    const tools = (payload?.tools ?? []).map((tool) => tool.function?.name ?? tool.name);
    seen.push({ method: req.method, route, key, model: payload?.model, tools, body: payload });
    if (key !== MOCK_KEY) return json(res, 401, { error: { code: 401, message: 'unauthorized' } });

    if (req.method === 'GET' && route === '/v1/models') {
      return json(res, 200, { object: 'list', data: [...models.map(item), ...Object.keys(IMAGE_PROTOCOL).map(imageItem), { ...item('text-embedding-3-large'), output_modalities: ['embedding'] }] });
    }
    const endpoints = route.match(/^\/v1\/models\/([^/]+)\/endpoints$/);
    if (req.method === 'GET' && endpoints) {
      const codes = IMAGE_PROTOCOL[endpoints[1]] ?? [endpoints[1].startsWith('claude') ? 'anthropic_messages' : 'openai_chat_completions'];
      return json(res, 200, { object: 'list', model: endpoints[1], data: codes.map((code) => ({ code })) });
    }
    if (req.method === 'POST' && route === '/v1/images/generations') {
      await new Promise((done) => setTimeout(done, imageDelayMs));
      if (!IMAGE_PROTOCOL[payload.model]?.includes('openai_images')) return json(res, 400, { error: { code: 'model_protocol_not_offered', message: 'model protocol not offered' } });
      const count = payload.n ?? 1;
      const one = payload.model.startsWith('gpt-image') ? { b64_json: samplePng().toString('base64') } : { url: `http://${req.headers.host}/files/seedream.png` };
      return json(res, 200, { created: 1795395612, data: Array.from({ length: count }, () => one) });
    }
    if (req.method === 'POST' && route === '/v1/modelgo/images') {
      await new Promise((done) => setTimeout(done, imageDelayMs));
      if (!IMAGE_PROTOCOL[payload.model]?.includes('modelgo_images')) return json(res, 400, { error: { code: 'model_protocol_not_offered', message: 'model protocol not offered' } });
      const details = [];
      for (const param of Object.keys(payload)) if (!['model', 'prompt', 'n', 'size', 'quality', 'response_format'].includes(param)) details.push({ param, code: 'unsupported_parameter', reason: 'model does not support this parameter' });
      if (payload.size && !UNIFIED_SIZES.includes(payload.size)) details.push({ param: 'size', code: 'unsupported_value', reason: 'value is outside the guaranteed enum', allowed: UNIFIED_SIZES });
      if (details.length) return json(res, 400, { error: { details, message: `Parameter '${details[0].param}': ${details[0].reason}`, type: 'invalid_request_error', param: details[0].param, code: details[0].code } });
      const data = Array.from({ length: payload.n ?? 1 }, (_, index) => ({ index, b64_json: samplePng().toString('base64'), content_type: 'image/png', width: 768, height: 512 }));
      return json(res, 200, { id: 'gw_mock', object: 'image.generation', created: 1795395612, model: payload.model, parameters: { n: data.length }, data, usage: { image_count: data.length } });
    }
    if (req.method === 'POST' && route === '/v1/chat/completions') {
      // What came in since the model last spoke; DSH may add context messages of its own after the prompt.
      const since = payload.messages.slice(payload.messages.findLastIndex((m) => m.role === 'assistant') + 1);
      const asked = since.filter((m) => m.role === 'user');
      const answered = since.some((m) => m.role === 'tool');
      if (tools.includes('modelgo_generate_image') && !answered && /\bdraw\b|画/.test(JSON.stringify(asked))) {
        const tool = (delta, finish = null) => `data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', created: 1, model: payload.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
        return sse(res, [
          tool({ role: 'assistant', content: '' }),
          tool({ tool_calls: [{ index: 0, id: 'call_draw_1', type: 'function', function: { name: 'modelgo_generate_image', arguments: JSON.stringify({ prompt: 'A warm sunset over layered green hills, flat illustration' }) } }] }),
          tool({}, 'tool_calls'),
          'data: [DONE]\n\n',
        ]);
      }
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', created: 1, model: 'gpt-5', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      return sse(res, [
        chunk({ role: 'assistant', content: '' }),
        chunk({ content: answered ? 'image-done' : 'pong-chat' }),
        chunk({}, 'stop'),
        `data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', created: 1, model: 'gpt-5', choices: [], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\n`,
        'data: [DONE]\n\n',
      ]);
    }
    if (req.method === 'POST' && route === '/v1/messages') {
      const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      return sse(res, [
        event('message_start', { message: { id: 'msg_smoke', type: 'message', role: 'assistant', model: 'claude-sonnet-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } }),
        event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
        event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'pong-messages' } }),
        event('content_block_stop', { index: 0 }),
        event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }),
        event('message_stop', {}),
      ]);
    }
    return json(res, 404, { error: { code: 404, message: `no mock for ${req.method} ${route}` } });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mock = await startMockGateway({ port: Number(process.env.PORT ?? 0) });
  console.log(`mock ModelGo gateway: baseURL ${mock.origin}   key ${MOCK_KEY}`);
}
