'use strict';
/*
 * Netlify 线上版的模型接口：把 /api/ai/* 交给和本地服务端同一套 server/ai/routes.js 处理。
 * 密钥只从 Netlify 站点环境变量读（SAIG_API_KEY 等），不进前端、不进仓库。
 * 线上版没有常驻服务端（无 SQLite、无 SSE 总线），页面走单机模式，只有模型调用经过这里。
 * 流式回复（/api/ai/chat stream）会整段缓冲后一次返回，前端照常按 SSE 文本解析。
 */
const { Readable } = require('node:stream');
const { getProviderConfig } = require('../../server/saig/config');
const { createClient } = require('../../server/saig/client');
const { createApiHandler } = require('../../server/ai/routes');

let handleApi = null;
function init() {
  if (handleApi) return handleApi;
  const config = getProviderConfig(process.env);
  const client = createClient({ config, fetch: globalThis.fetch });
  handleApi = createApiHandler({ client, config, allowedOrigins: [], log: (line) => console.log(line) });
  return handleApi;
}

function lower(h) {
  const o = {};
  for (const k of Object.keys(h || {})) o[k.toLowerCase()] = h[k];
  return o;
}

exports.handler = async (event) => {
  const h = init();
  let p = String(event.path || '');
  p = p.replace(/^\/\.netlify\/functions\/ai/, '/api/ai');
  if (!p.startsWith('/api/ai')) p = '/api/ai' + (p.startsWith('/') ? p : '/' + p);
  const buf = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : Buffer.alloc(0);
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = event.httpMethod || 'GET';
  req.url = p + (event.rawQuery ? '?' + event.rawQuery : '');
  req.headers = lower(event.headers);
  if (buf.length) req.headers['content-length'] = String(buf.length);

  return new Promise((resolve) => {
    const chunks = [];
    const headers = {};
    let ended = false;
    const res = {
      statusCode: 200, headersSent: false, writableEnded: false, writableFinished: false, destroyed: false,
      setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
      getHeader(k) { return headers[String(k).toLowerCase()]; },
      removeHeader(k) { delete headers[String(k).toLowerCase()]; },
      writeHead(s, hd) { this.statusCode = s; if (hd) for (const k of Object.keys(hd)) headers[k.toLowerCase()] = hd[k]; this.headersSent = true; return this; },
      write(c) { if (c != null) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); this.headersSent = true; return true; },
      end(c) {
        if (ended) return this;
        if (c != null) this.write(c);
        ended = true; this.writableEnded = true; this.writableFinished = true;
        delete headers['content-length']; delete headers.connection; delete headers['x-accel-buffering'];
        resolve({ statusCode: this.statusCode || 200, headers, body: Buffer.concat(chunks).toString('utf8') });
        return this;
      },
      flushHeaders() {}, on() { return this; }, once() { return this; }, off() { return this; }, removeListener() { return this; }, emit() { return false; }
    };
    Promise.resolve(h(req, res, p.split('?')[0]))
      .then(() => { if (!ended) res.end(); })
      .catch((err) => {
        console.log('[ai] ' + (err && err.message));
        if (!ended) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: '模型接口出错' } })); }
      });
  });
};
