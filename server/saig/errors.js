'use strict';
/*
 * 统一错误分类：code 供前端分支处理，status 为返回给本项目前端的 HTTP 状态，
 * message 为面向用户的中文可操作提示；detail 为已脱敏的上游原文摘要（便于排障）。
 */

const CATALOG = {
  NOT_CONFIGURED: [503, false, 'AI 功能未配置：服务端缺少 SAIG_API_KEY（本地在 .env 或环境变量里配置；线上在云函数的环境变量里配置）。没有模型时，要模型理解的功能会如实提示，豚豚之间的话用模板原话并标「模板」。'],
  AUTH: [401, false, '模型服务认证失败（401）：请确认使用的是选手 Key、没有多余空格，并检查服务端 SAIG_API_KEY。'],
  FORBIDDEN: [403, false, '模型服务拒绝访问（403）：请确认比赛已开始、Key 用途正确、模型 ID 大小写准确（SAIG_MODEL），且分组已获准使用该接口；联系赛务时请提供请求 ID。'],
  RATE_LIMIT: [429, true, '模型服务繁忙（429）：并发已满，请等上一条请求完成后再试，不要连续重复提交。'],
  QUOTA: [429, false, '模型服务额度已用尽（429）：可在 SAIG 接入指南页底部输入 Key 后 6 位查询剩余额度，或联系赛务；豚豚互助核心流程不受影响。'],
  BAD_REQUEST: [400, false, '模型服务拒绝了本次请求：请求格式或模型名可能有误，请检查 SAIG_MODEL 配置，或精简输入后重试。'],
  UPSTREAM: [502, true, '模型服务暂时异常，请稍后再试。'],
  TIMEOUT: [504, true, '模型响应超时，请稍后重试或精简输入。'],
  NETWORK: [502, true, '无法连接模型服务，请检查网络或 SAIG_BASE_URL 配置。'],
  LOCAL_BUSY: [429, true, 'AI 请求排队已满，请稍候几秒再试。'],
  BAD_OUTPUT: [502, true, '模型返回的内容无法使用，请重试或换个说法。'],
  ABORTED: [499, false, '请求已取消。'],
  INVALID_INPUT: [400, false, '请求参数不正确。'],
  BAD_JSON: [400, false, '请求体不是合法的 JSON。'],
  PAYLOAD_TOO_LARGE: [413, false, '请求体过大（上限 6MB），请压缩图片后重试。'],
  UNSUPPORTED_MEDIA_TYPE: [415, false, '请求需使用 Content-Type: application/json。'],
  FORBIDDEN_ORIGIN: [403, false, '跨站请求被拒绝：请通过 http://127.0.0.1 打开豚豚互助后再使用 AI 功能。'],
  NOT_FOUND: [404, false, '接口不存在。'],
  METHOD_NOT_ALLOWED: [405, false, '请求方法不被允许。'],
  INTERNAL: [500, false, '服务内部错误，请稍后再试。']
};

class AIError extends Error {
  constructor(code, message, extra = {}) {
    const [status, retryable, fallback] = CATALOG[code] || CATALOG.INTERNAL;
    super(message || fallback);
    this.name = 'AIError';
    this.code = CATALOG[code] ? code : 'INTERNAL';
    this.status = extra.status || status;
    this.upstreamStatus = extra.upstreamStatus || null;
    this.retryable = extra.retryable !== undefined ? extra.retryable : retryable;
    this.requestId = extra.requestId || null;
    this.detail = extra.detail || null;
  }

  toJSON() {
    const out = { code: this.code, message: this.message, retryable: this.retryable };
    if (this.requestId) out.requestId = this.requestId;
    if (this.upstreamStatus) out.upstreamStatus = this.upstreamStatus;
    if (this.detail) out.detail = this.detail;
    return out;
  }
}

// 去掉任何可能出现的密钥 / Bearer 令牌，并截断。
function redact(text, apiKey, max = 300) {
  let s = typeof text === 'string' ? text : text == null ? '' : String(text);
  if (apiKey && apiKey.length >= 6) s = s.split(apiKey).join('[REDACTED]');
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]').replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-[REDACTED]');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

// 从上游 HTTP 状态 + 响应文本得出分类错误。
function classifyHttp(status, bodyText, { apiKey, requestId } = {}) {
  const detail = redact(extractUpstreamMessage(bodyText), apiKey) || null;
  const extra = { upstreamStatus: status, requestId, detail };
  if (status === 401) return new AIError('AUTH', null, extra);
  if (status === 403) return new AIError('FORBIDDEN', null, extra);
  if (status === 429) {
    const quota = /quota|insufficient|balance|billing|余额|额度|配额|欠费|用尽|耗尽/i.test(bodyText || '');
    return new AIError(quota ? 'QUOTA' : 'RATE_LIMIT', null, extra);
  }
  if (status === 400 || status === 404 || status === 413 || status === 422) {
    const why = status === 404 ? '模型服务返回 404：请检查 SAIG_BASE_URL（需以 /v1 结尾）与 SAIG_MODEL 是否正确。' : null;
    return new AIError('BAD_REQUEST', why, extra);
  }
  if (status >= 500) return new AIError('UPSTREAM', `模型服务暂时异常（${status}），请稍后再试。`, extra);
  return new AIError('UPSTREAM', `模型服务返回了意外状态（${status}），请稍后再试。`, extra);
}

function extractUpstreamMessage(text) {
  if (!text) return '';
  try {
    const j = JSON.parse(text);
    const e = j && (j.error || j);
    if (!e) return text;
    if (typeof e === 'string') return e;
    return e.message || e.msg || e.detail || j.message || text;
  } catch {
    return text;
  }
}

module.exports = { AIError, CATALOG, redact, classifyHttp };
