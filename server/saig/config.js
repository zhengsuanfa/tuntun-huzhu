'use strict';
/*
 * 模型配置集中管理（零依赖）。
 * - AI_PROVIDER 选择供应商（默认 saig），每个供应商读取 <前缀>_BASE_URL / _MODEL / _VISION_MODEL / _API_KEY 等。
 * - 新增任意 OpenAI 兼容供应商无需改代码：例如 AI_PROVIDER=openai 即读取 OPENAI_BASE_URL、OPENAI_MODEL、OPENAI_API_KEY。
 * - 密钥只存在于服务端内存，且为不可枚举属性，console.log / JSON.stringify 都不会带出；publicInfo() 永不返回密钥。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

// 已知供应商的默认值；未列出的供应商同样可用，只是必须通过环境变量给出 BASE_URL 与 MODEL。
const providers = {
  // 官方说明：429 时「先等上一条请求完成、不要循环重试」。2026-12-18 实测这把 Key 同时 3 个请求均 200，
  // 默认本机并发 2（留余量；长日记占一个名额时其他功能不被卡住），超出排队，可用 SAIG_MAX_CONCURRENCY 调整
  // qwen4-max 会先做不返回的内部推理，推理 token 也计入 max_tokens：上限太小会出现 finish_reason=length 且正文为空。
  // 因此给 max_tokens 设下限（按实际用量计费，调高上限不多花钱）；正文长度由提示词与代码校验控制。
  saig: { label: 'SAIG', prefix: 'SAIG', baseUrl: 'https://llm.markyin.com/v1', model: 'qwen4-max', maxConcurrency: 2, minMaxTokens: 2048 },
  openai: { label: 'OpenAI', prefix: 'OPENAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
};

const DEFAULTS = { timeoutMs: 45000, visionTimeoutMs: 90000, maxConcurrency: 2, maxQueue: 8, port: 8616, host: '127.0.0.1' };

function str(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function pick(env, names) {
  for (const n of names) {
    const v = str(env[n]);
    if (v) return v;
  }
  return '';
}

function int(raw, def, min, max) {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// 读取项目根目录 .env（KEY=VALUE），只填充尚未设置（或为空）的变量，不覆盖真实环境变量。
function loadDotEnv(file = path.join(ROOT, '.env'), env = process.env) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let val = m[2].trim();
    const q = val.charAt(0);
    if ((q === '"' || q === "'") && val.length >= 2 && val.endsWith(q)) val = val.slice(1, -1);
    else val = val.replace(/\s+#.*$/, '');
    if (env[m[1]] === undefined || env[m[1]] === '') env[m[1]] = val;
  }
  return true;
}

function getProviderConfig(env = process.env) {
  const provider = (str(env.AI_PROVIDER) || 'saig').toLowerCase();
  const known = providers[provider] || {};
  const P = known.prefix || provider.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const model = pick(env, [P + '_MODEL']) || known.model || '';
  const cfg = {
    provider,
    label: known.label || provider,
    baseUrl: (pick(env, [P + '_BASE_URL']) || known.baseUrl || '').replace(/\/+$/, ''),
    model,
    visionModel: pick(env, [P + '_VISION_MODEL']) || model,
    timeoutMs: int(pick(env, [P + '_TIMEOUT_MS', 'AI_TIMEOUT_MS']), DEFAULTS.timeoutMs, 1000, 600000),
    visionTimeoutMs: int(pick(env, [P + '_VISION_TIMEOUT_MS', 'AI_VISION_TIMEOUT_MS']), DEFAULTS.visionTimeoutMs, 1000, 600000),
    maxConcurrency: int(pick(env, [P + '_MAX_CONCURRENCY', 'AI_MAX_CONCURRENCY']), known.maxConcurrency || DEFAULTS.maxConcurrency, 1, 64),
    maxQueue: int(pick(env, [P + '_MAX_QUEUE', 'AI_MAX_QUEUE']), DEFAULTS.maxQueue, 0, 1000),
    minMaxTokens: int(pick(env, [P + '_MIN_MAX_TOKENS', 'AI_MIN_MAX_TOKENS']), known.minMaxTokens || 0, 0, 32768)
  };
  Object.defineProperty(cfg, 'apiKey', { value: pick(env, [P + '_API_KEY']), enumerable: false });
  return cfg;
}

function getServerConfig(env = process.env) {
  return { port: int(str(env.PORT), DEFAULTS.port, 0, 65535), host: str(env.HOST) || DEFAULTS.host };
}

function isConfigured(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.baseUrl && cfg.model);
}

// 可安全返回给前端 / 打印到日志的信息，永不包含密钥。
function publicInfo(cfg = getProviderConfig()) {
  return { provider: cfg.provider, model: cfg.model, visionModel: cfg.visionModel, baseUrl: cfg.baseUrl, configured: isConfigured(cfg) };
}

module.exports = { ROOT, providers, DEFAULTS, loadDotEnv, getProviderConfig, getServerConfig, isConfigured, publicInfo };
