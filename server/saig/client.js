'use strict';
/*
 * 统一模型调用服务（OpenAI 兼容 Chat Completions，原生 fetch，零依赖）。
 *   chat({ messages, system, prompt, model, temperature, maxTokens, responseFormat, timeoutMs, signal })
 *     -> { content, model, usage, requestId, finishReason }
 *   chatStream({ ...同上, onDelta(text) }) -> 同上（流式逐段回调）
 *   chatJSON({ ...同上, validate(obj) }) -> 同上 + { data, jsonMode }
 * 特性：自定义系统提示词 / 多轮对话 / 图片（image_url，含图自动切换视觉模型与超时）、
 *       超时 + 调用方取消联动、并发限制、错误分类、最多 1 次重试（仅网络错误与 500/502/503/504，流式首字节后不重试）。
 * 密钥只出现在 Authorization 头里，任何错误/日志都经过脱敏。
 */
const { getProviderConfig, isConfigured, publicInfo } = require('./config');
const { AIError, classifyHttp, redact } = require('./errors');
const { createLimiter } = require('./limiter');

const RETRY_STATUS = new Set([500, 502, 503, 504]);
const REQUEST_ID_HEADERS = ['x-request-id', 'request-id', 'x-acs-request-id', 'x-trace-id'];

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join('');
  return '';
}

function hasImage(messages) {
  return (messages || []).some((m) => Array.isArray(m.content) && m.content.some((p) => p && (p.type === 'image_url' || p.type === 'input_image')));
}

function cleanId(v) {
  return typeof v === 'string' && v ? v.replace(/[^\w.:/-]/g, '').slice(0, 128) || null : null;
}

function requestIdOf(res, body) {
  for (const h of REQUEST_ID_HEADERS) {
    const v = res && res.headers && res.headers.get(h);
    if (v) return cleanId(v);
  }
  let j = body;
  if (typeof body === 'string') {
    try {
      j = JSON.parse(body);
    } catch {
      j = null;
    }
  }
  return j && typeof j === 'object' ? cleanId(j.id || j.request_id || (j.error && j.error.request_id)) : null;
}

// 从模型文本中取出 JSON：去掉 <think> 块与 ```json 围栏，失败时取最外层 {...}。
function extractJSON(text) {
  if (typeof text !== 'string') return undefined;
  let s = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(s.slice(a, b + 1));
      } catch {
        /* fallthrough */
      }
    }
  }
  return undefined;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function createClient({ config = getProviderConfig(), fetch: fetchImpl = globalThis.fetch, limiter, retryDelayMs = 800 } = {}) {
  const lim = limiter || createLimiter({ max: config.maxConcurrency, maxQueue: config.maxQueue, queueTimeoutMs: config.timeoutMs });
  const url = config.baseUrl + '/chat/completions';
  const TRUNCATED = '模型输出达到长度上限被截断（内部推理也占用 token），请重试；若频繁出现，可调大 SAIG_MIN_MAX_TOKENS。';
  const noJsonMode = new Set(); // 已确认不支持 response_format 的模型，后续直接跳过

  function buildBody(opts, stream) {
    if (!isConfigured(config)) throw new AIError('NOT_CONFIGURED');
    const messages = [];
    if (opts.system) messages.push({ role: 'system', content: String(opts.system) });
    for (const m of opts.messages || []) messages.push({ role: m.role, content: m.content });
    if (opts.prompt) messages.push({ role: 'user', content: String(opts.prompt) });
    if (!messages.some((m) => m.role !== 'system')) throw new AIError('INVALID_INPUT', '至少需要一条用户消息。');
    const vision = hasImage(messages);
    const body = { model: opts.model || (vision ? config.visionModel : config.model), messages };
    if (opts.temperature != null) body.temperature = opts.temperature;
    // 推理模型的内部思考也占 max_tokens：不低于配置的下限，避免“被截断且正文为空”
    if (opts.maxTokens) body.max_tokens = Math.max(opts.maxTokens, config.minMaxTokens || 0);
    if (opts.responseFormat) body.response_format = opts.responseFormat;
    if (stream) body.stream = true;
    return { body, timeoutMs: opts.timeoutMs || (vision ? config.visionTimeoutMs : config.timeoutMs) };
  }

  // 总时限 + 调用方取消（如浏览器断开）联动中止上游请求；中止原因映射为 TIMEOUT / ABORTED。
  async function withDeadline(timeoutMs, callerSignal, fn) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new AIError('TIMEOUT', `模型响应超时（超过 ${Math.ceil(timeoutMs / 1000)} 秒），请稍后重试或精简输入。`)), timeoutMs);
    const onAbort = () => ctrl.abort(new AIError('ABORTED'));
    if (callerSignal) {
      if (callerSignal.aborted) onAbort();
      else callerSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await fn(ctrl.signal);
    } catch (err) {
      if (ctrl.signal.aborted && ctrl.signal.reason instanceof AIError) throw ctrl.signal.reason;
      throw err;
    } finally {
      clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener('abort', onAbort);
    }
  }

  async function send(body, signal) {
    const init = {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', Accept: body.stream ? 'text/event-stream' : 'application/json' },
      body: JSON.stringify(body),
      signal
    };
    for (let attempt = 1; ; attempt++) {
      let res;
      let err;
      try {
        res = await fetchImpl(url, init);
      } catch (e) {
        if (signal.aborted) throw e;
        const why = (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || '';
        err = new AIError('NETWORK', null, { detail: redact(why, config.apiKey) || null });
      }
      if (res && res.ok) return res;
      if (res) {
        const text = await res.text().catch(() => '');
        err = classifyHttp(res.status, text, { apiKey: config.apiKey, requestId: requestIdOf(res, text) });
      }
      const retryable = err.code === 'NETWORK' || (res && RETRY_STATUS.has(res.status));
      if (retryable && attempt < 2) {
        await sleep(retryDelayMs, signal);
        continue;
      }
      if (retryable && attempt > 1) err.message += '（已自动重试 1 次）';
      throw err;
    }
  }

  function summarize(json, res, body) {
    const requestId = requestIdOf(res, json);
    if (!json || typeof json !== 'object') throw new AIError('BAD_OUTPUT', null, { requestId });
    if (json.error) {
      const e = json.error;
      throw new AIError('UPSTREAM', '模型服务返回错误，请稍后再试。', { requestId, detail: redact(typeof e === 'string' ? e : e.message, config.apiKey) || null });
    }
    const choice = Array.isArray(json.choices) ? json.choices[0] : null;
    const msg = choice && (choice.message || choice.delta);
    const content = textOf(msg && msg.content).replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '');
    if (!content.trim()) throw new AIError('BAD_OUTPUT', choice && choice.finish_reason === 'length' ? TRUNCATED : '模型没有返回文本内容，请重试。', { requestId });
    return { content, model: json.model || body.model, usage: json.usage || null, requestId, finishReason: (choice && choice.finish_reason) || null };
  }

  async function parseCompletion(res, body) {
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AIError('BAD_OUTPUT', '模型服务返回了非 JSON 内容，请稍后再试。', { requestId: requestIdOf(res), detail: redact(text, config.apiKey, 200) || null });
    }
    return summarize(json, res, body);
  }

  async function readSSE(res, body, onDelta, firstText) {
    const st = { content: '', model: null, usage: null, finishReason: null, id: null, done: false };
    const headerId = requestIdOf(res);
    const handle = (raw) => {
      const line = raw.replace(/\r$/, '');
      if (st.done || !line.startsWith('data:')) return; // 忽略注释、event:、id: 行
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') {
        st.done = true;
        return;
      }
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        return;
      }
      if (j.error) {
        const e = j.error;
        throw new AIError('UPSTREAM', '模型服务在生成过程中出错，请重试。', { requestId: headerId || cleanId(j.id), detail: redact(typeof e === 'string' ? e : e.message, config.apiKey) || null });
      }
      st.id = st.id || j.id || null;
      st.model = st.model || j.model || null;
      if (j.usage) st.usage = j.usage;
      const ch = Array.isArray(j.choices) ? j.choices[0] : null;
      if (!ch) return;
      const piece = textOf(ch.delta ? ch.delta.content : ch.message && ch.message.content);
      if (piece) {
        st.content += piece;
        onDelta(piece);
      }
      if (ch.finish_reason) st.finishReason = ch.finish_reason;
    };
    if (typeof firstText === 'string') {
      firstText.split('\n').forEach(handle);
    } else {
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0 && !st.done) {
          handle(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
        if (st.done) break;
      }
      if (!st.done) (buf + decoder.decode()).split('\n').forEach(handle);
    }
    const requestId = headerId || cleanId(st.id);
    if (!st.content.trim()) throw new AIError('BAD_OUTPUT', st.finishReason === 'length' ? TRUNCATED : '模型没有返回文本内容，请重试。', { requestId });
    return { content: st.content, model: st.model || body.model, usage: st.usage, requestId, finishReason: st.finishReason, streamed: true };
  }

  async function chat(opts = {}) {
    const { body, timeoutMs } = buildBody(opts, false);
    return lim.run(() => withDeadline(timeoutMs, opts.signal, async (signal) => parseCompletion(await send(body, signal), body)), opts.signal);
  }

  async function chatStream(opts = {}) {
    const onDelta = typeof opts.onDelta === 'function' ? opts.onDelta : () => {};
    const { body, timeoutMs } = buildBody(opts, true);
    return lim.run(
      () =>
        withDeadline(timeoutMs, opts.signal, async (signal) => {
          const res = await send(body, signal);
          const ctype = (res.headers.get('content-type') || '').toLowerCase();
          if (ctype.includes('text/event-stream') && res.body) return readSSE(res, body, onDelta);
          // 上游未按 SSE 返回：整体解析，按一个 delta 发出
          const text = await res.text();
          if (/^\s*data:/.test(text)) return readSSE(res, body, onDelta, text);
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            throw new AIError('BAD_OUTPUT', '模型服务返回了无法解析的内容，请稍后再试。', { requestId: requestIdOf(res), detail: redact(text, config.apiKey, 200) || null });
          }
          const out = summarize(json, res, body);
          onDelta(out.content);
          return { ...out, streamed: false };
        }),
      opts.signal
    );
  }

  // 结构化输出：优先 response_format=json_object；上游 400 指出不支持时去掉该参数重试一次，再从文本中提取 JSON。
  async function chatJSON(opts = {}) {
    const validate = typeof opts.validate === 'function' ? opts.validate : (x) => x;
    const model = opts.model || (hasImage(opts.messages) ? config.visionModel : config.model);
    let jsonMode = opts.responseFormat !== false && !noJsonMode.has(model);
    const req = { ...opts, responseFormat: jsonMode ? opts.responseFormat || { type: 'json_object' } : undefined };
    let out;
    try {
      out = await chat(req);
    } catch (err) {
      const unsupported = jsonMode && err.code === 'BAD_REQUEST' && /response.?format|json/i.test(err.detail || '');
      if (!unsupported) throw err;
      noJsonMode.add(model);
      jsonMode = false;
      out = await chat({ ...req, responseFormat: undefined });
    }
    const parsed = extractJSON(out.content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AIError('BAD_OUTPUT', out.finishReason === 'length' ? TRUNCATED : '模型未按要求返回 JSON，请重试。', { requestId: out.requestId });
    }
    let data;
    try {
      data = validate(parsed);
    } catch (e) {
      if (e instanceof AIError) throw e;
      throw new AIError('BAD_OUTPUT', '模型返回的结构不符合要求，请重试。', { requestId: out.requestId, detail: redact(e && e.message, config.apiKey) || null });
    }
    return { ...out, data, jsonMode };
  }

  return { chat, chatStream, chatJSON, config, limiter: lim, info: () => publicInfo(config) };
}

let defaultClient = null;
function getDefaultClient() {
  if (!defaultClient) defaultClient = createClient();
  return defaultClient;
}

module.exports = {
  createClient,
  getDefaultClient,
  chat: (opts) => getDefaultClient().chat(opts),
  chatStream: (opts) => getDefaultClient().chatStream(opts),
  chatJSON: (opts) => getDefaultClient().chatJSON(opts),
  extractJSON,
  hasImage,
  AIError
};
