'use strict';
/* 服务端共用的小工具：读 JSON 请求体、回 JSON、同源校验 */
const MAX_BODY = 64 * 1024;

function readJson(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const ctype = String(req.headers['content-type'] || '').toLowerCase();
    if (!ctype.startsWith('application/json')) return reject(Object.assign(new Error('需要 application/json'), { status: 415 }));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('x');
        resolve(v);
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('连接中断'), { status: 400 })));
  });
}

function sendJson(res, status, obj, headers = {}) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) }, headers));
  res.end(body);
}

/** 浏览器发来的写请求必须同源（带 Origin 时比对 Host；没有 Origin 的非浏览器客户端放行，由会话与权限把关） */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return String(req.headers['sec-fetch-site'] || 'same-origin') !== 'cross-site';
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

module.exports = { readJson, sendJson, sameOrigin, MAX_BODY };
