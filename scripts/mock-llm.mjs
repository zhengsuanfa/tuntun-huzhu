// 本地模拟模型：OpenAI 兼容 /v1/chat/completions（含流式），按系统提示词第一行「【功能:xxx】」分发到 scripts/mock-llm/*.mjs。
// 只用于没有密钥时的开发、界面联调与 E2E；真实验收必须用 SAIG（npm run smoke:saig）。
//   命令行：node scripts/mock-llm.mjs [--port 8617]
//   代码里：const m = await startMockLLM({ port: 0 }); m.url → 'http://127.0.0.1:xxxx/v1'；await m.close()
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mock-llm');

async function loadFixtures() {
  const map = {};
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.mjs')).sort()) {
    const mod = await import(pathToFileURL(path.join(DIR, f)).href);
    const fx = mod.default || {};
    for (const k of Object.keys(fx)) map[k] = fx[k];
  }
  return map;
}

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : '');

export async function startMockLLM({ port = 0, delayMs = Number(process.env.MOCK_LLM_DELAY || 300), log = () => {} } = {}) {
  const fixtures = await loadFixtures();
  const calls = [];
  const srv = http.createServer((req, res) => {
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(req.url)) { res.writeHead(404); return res.end('{}'); }
    if (!/^Bearer\s+\S+/.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'missing key' } }));
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body;
      try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end('{}'); }
      const msgs = body.messages || [];
      const system = textOf((msgs.find((m) => m.role === 'system') || {}).content);
      const conv = msgs.filter((m) => m.role !== 'system');
      const lastUser = [...conv].reverse().find((m) => m.role === 'user');
      const feature = (/【功能:([a-z0-9-]+)】/.exec(system) || [])[1] || '';
      const ctx = {
        feature, system, body, messages: conv, last: textOf(lastUser && lastUser.content),
        images: conv.some((m) => Array.isArray(m.content) && m.content.some((p) => p && p.type === 'image_url')),
        json: !!(body.response_format && body.response_format.type === 'json_object')
      };
      calls.push({ feature, at: Date.now() });
      log(`[mock-llm] ${feature || '(未标注功能)'} ${ctx.last.slice(0, 40)}`);
      let content;
      try {
        const fn = fixtures[feature];
        const out = fn ? await fn(ctx) : '（本地模拟模型）收到。';
        content = typeof out === 'string' ? out : JSON.stringify(out);
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'mock fixture error: ' + e.message } }));
      }
      await new Promise((r) => setTimeout(r, delayMs));
      const model = /^mock/.test(body.model || '') ? body.model : 'mock-' + (body.model || 'qwen');
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const parts = content.match(/[\s\S]{1,6}/g) || [''];
        for (const p of parts) {
          res.write(`data: ${JSON.stringify({ id: 'mock', model, choices: [{ index: 0, delta: { content: p } }] })}\n\n`);
          await new Promise((r) => setTimeout(r, 20));
        }
        res.write(`data: ${JSON.stringify({ id: 'mock', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'mock-' + calls.length });
      res.end(JSON.stringify({ id: 'mock-' + calls.length, model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
    });
  });
  await new Promise((r) => srv.listen(port, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/v1`;
  return { url, calls, fixtures: Object.keys(fixtures), close: () => new Promise((r) => { srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : Number(process.env.MOCK_LLM_PORT || 8617);
  const m = await startMockLLM({ port, log: (l) => console.log(l) });
  console.log(`本地模拟模型已启动：${m.url}（功能：${m.fixtures.join('、')}）`);
}
