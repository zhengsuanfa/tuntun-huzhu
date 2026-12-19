#!/usr/bin/env node
'use strict';
/*
 * SAIG 真实联调冒烟测试：走项目自己的调用链（浏览器同款 fetch -> 本地 /api/ai/* -> 统一模型服务 -> SAIG）。
 *   node scripts/saig-smoke.js         发送“只回复 SAIG OK”，返回内容含 SAIG OK 即通过
 *   node scripts/saig-smoke.js --all   额外测试：流式输出、图片理解、一句话发单、争议复核参谋
 * 退出码：0 通过；1 有失败；2 缺少 SAIG_API_KEY。不会打印密钥。
 */
const zlib = require('node:zlib');
const { loadDotEnv, getProviderConfig, publicInfo } = require('../server/saig/config');
const { createServer } = require('../server/index');

const ALL = process.argv.includes('--all');

/* ---------- 进程内生成 64x64 PNG：左半红、右半蓝 ---------- */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w = 64, h = 64) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1); // 每行首字节为过滤类型 0
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3;
      if (x < w / 2) raw[i] = 255; // 红
      else raw[i + 2] = 255; // 蓝
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 2; // RGB
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

/* ---------- HTTP ---------- */
async function post(base, path, body) {
  const t0 = Date.now();
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, ms: Date.now() - t0 };
}

async function postStream(base, path, body) {
  const t0 = Date.now();
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = { status: res.status, ctype: res.headers.get('content-type') || '', deltas: 0, content: '', done: null, error: null };
  if (!out.ctype.includes('text/event-stream')) {
    out.error = (await res.json().catch(() => ({}))).error || { message: `HTTP ${res.status}` };
    out.ms = Date.now() - t0;
    return out;
  }
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunkBytes of res.body) {
    buf += decoder.decode(chunkBytes, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const event = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of event.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const msg = JSON.parse(line.slice(5));
        if (msg.delta) {
          out.deltas++;
          out.content += msg.delta;
        } else if (msg.done) out.done = msg;
        else if (msg.error) out.error = msg.error;
      }
    }
  }
  out.ms = Date.now() - t0;
  return out;
}

function show(label, r) {
  const err = r.json && r.json.error;
  console.log(`\n== ${label} ==  HTTP ${r.status}  ${r.ms}ms`);
  if (err) console.log(`错误：${err.code} ${err.message}${err.requestId ? `（requestId ${err.requestId}）` : ''}${err.detail ? `\n上游：${err.detail}` : ''}`);
}

async function main() {
  loadDotEnv();
  const cfg = getProviderConfig();
  if (!cfg.apiKey) {
    console.error('缺少 SAIG_API_KEY：无法进行真实联调。');
    console.error('请先执行（不会显示密钥）：');
    console.error('  set +x; SAIG_API_KEY="$(security find-generic-password -s "$SAIG_KEYCHAIN_SERVICE" -w)" && export SAIG_API_KEY   # 钥匙串条目名放在 SAIG_KEYCHAIN_SERVICE');
    console.error('或在 .env 中填写 SAIG_API_KEY=...，然后重新运行 npm run smoke:saig');
    process.exit(2);
  }
  const info = publicInfo(cfg);
  console.log(`供应商：${info.provider}  模型：${info.model}  视觉模型：${info.visionModel}  接口：${info.baseUrl}`);

  const srv = createServer({ env: process.env, log: (line) => console.log('  ' + line) });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const results = [];
  const record = (name, pass) => results.push({ name, pass: Boolean(pass) });

  try {
    // 1) 验收：只回复 SAIG OK
    const r = await post(base, '/api/ai/chat', { messages: [{ role: 'user', content: '只回复 SAIG OK' }], system: '你是一个专业的AI助手。' });
    show('文本对话 /api/ai/chat', r);
    if (r.json && r.json.ok) console.log(`模型：${r.json.model}  requestId：${r.json.requestId || '-'}\n回复：${r.json.content}`);
    record('文本对话：只回复 SAIG OK', r.status === 200 && r.json && r.json.ok && /SAIG OK/i.test(r.json.content));

    if (ALL) {
      // 2) 流式
      const s = await postStream(base, '/api/ai/chat', { messages: [{ role: 'user', content: '只回复 SAIG OK' }], system: '你是一个专业的AI助手。', stream: true });
      console.log(`\n== 流式输出 stream:true ==  HTTP ${s.status}  ${s.ms}ms  ${s.ctype}`);
      console.log(`收到 ${s.deltas} 段 delta，拼接结果：${s.content}`);
      if (s.done) console.log(`结束帧：model=${s.done.model} requestId=${s.done.requestId || '-'}`);
      if (s.error) console.log(`错误：${s.error.code} ${s.error.message}${s.error.detail ? `\n上游：${s.error.detail}` : ''}`);
      record('流式输出（SSE）', s.status === 200 && s.done && /SAIG OK/i.test(s.content));

      // 3) 图片理解
      const png = makePng();
      const v = await post(base, '/api/ai/chat', {
        system: '你是一个专业的AI助手。',
        messages: [{ role: 'user', content: [{ type: 'text', text: '这张图片左半边和右半边分别是什么颜色？只按“左X右Y”格式回答，例如“左绿右黄”。' }, { type: 'image_url', image_url: { url: png } }] }]
      });
      show('图片理解 /api/ai/chat（左红右蓝 PNG）', v);
      if (v.json && v.json.ok) console.log(`回复：${v.json.content}`);
      record('图片理解（左红右蓝）', v.status === 200 && v.json && v.json.ok && /左.*红/.test(v.json.content) && /右.*蓝/.test(v.json.content));

      // 4) 一句话发单
      const d = await post(base, '/api/ai/order-draft', { text: '帮我从食堂带份牛肉面，跑腿费10块，半分钟内要有人接' });
      show('一句话发单 /api/ai/order-draft', d);
      if (d.json && d.json.ok) console.log(`草稿：${JSON.stringify(d.json.draft)}\n提示：${d.json.notes.join('；') || '无'}`);
      record('一句话发单（10.00 / 30 秒）', d.status === 200 && d.json && d.json.ok && d.json.draft.amount === '10.00' && d.json.draft.timeoutSec === 30);

      // 5) 争议复核参谋（附图）
      const now = Date.now();
      const b = await post(base, '/api/ai/review-brief', {
        order: { no: 'T-0001', title: '食堂带牛肉面', amount: '10.00', status: '待人工复核', client: '小禾', runner: '阿川', createdAt: now - 600000, acceptedAt: now - 590000, deliveredAt: now - 120000 },
        events: [
          { time: now - 600000, actor: '小禾', text: '发布任务并冻结 10.00 积分' },
          { time: now - 590000, actor: '阿川', text: '接单' },
          { time: now - 120000, actor: '阿川', text: '标记已送达，放在宿舍楼下外卖架' },
          { time: now - 60000, actor: '小禾', text: '发起争议' }
        ],
        dispute: { by: '小禾', reason: '外卖架上没找到我的牛肉面', at: now - 60000 },
        image: png
      });
      show('争议复核参谋 /api/ai/review-brief（附图）', b);
      if (b.json && b.json.ok) console.log(JSON.stringify(b.json.brief, null, 2));
      record('争议复核参谋（结构化 + 图片）', b.status === 200 && b.json && b.json.ok && ['refund', 'release', 'unclear'].includes(b.json.brief.suggestion));
    }
  } finally {
    srv.close();
    if (srv.closeAllConnections) srv.closeAllConnections();
  }

  console.log('\n== 结果 ==');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}`);
  const ok = results.every((r) => r.pass);
  console.log(ok ? '\n真实 API 测试通过。' : '\n真实 API 测试未全部通过，请查看上方错误信息。');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('冒烟测试异常：', err && err.message);
  process.exit(1);
});
