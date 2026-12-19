// 演示视频的旁白配音：豆包（火山引擎）语音合成；加 --preview 时改用 macOS 自带 say 只为核对画面。
//
//   import { createTTS, readEnv } from './tts.mjs';
//   const tts = createTTS({ preview, cacheDir, env: readEnv() });
//   await tts.prepare(lines);          // 逐句顺序合成（不并发），按内容哈希缓存，已存在的直接复用
//   const { file, dur, show, speak } = tts.get(line);
//
// 旁白标记：`{显示|读法}` —— 字幕显示前半，配音读后半，例如 `看 {task.offer|task offer} 消息`。
//
// 安全约定：密钥只从 <仓库>/.env 或环境变量读取；任何日志、报错都不打印密钥（报错文本还会再做一次脱敏）；
// 每句最多重试 1 次（仅网络错误 / HTTP 5xx / 429），之后直接报错，不无限重试。
//
// 豆包接口（DOUBAO_TTS_API 选择，默认 v1）：
//   v1  POST https://openspeech.bytedance.com/api/v1/tts                       一次性返回 base64 mp3
//   v3  POST https://openspeech.bytedance.com/api/v3/tts/unidirectional        HTTP 单向流式，多段 JSON 拼接
//   seed3 POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming
//         语音合成大模型 3.0（X-Api-Key 鉴权，JSONL 事件流：ready / audio / final / error），只支持 3.0 音色
//   只填了 DOUBAO_TTS_API_KEY（新版控制台 API Key）而没有 APPID/TOKEN、也没指定 DOUBAO_TTS_API 时，走 v3 + X-Api-Key。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_PREFIXES = ['DOUBAO_', 'SAIG_', 'AI_', 'PREVIEW_'];
const MARKUP = /\{([^{}|]*)\|([^{}]*)\}/g;

const DEFAULTS = {
  voice: 'zh_female_shuangkuaisisi_moon_bigtts',
  speed: 1.0,
  cluster: 'volcano_tts',
  resourceId: 'seed-tts-1.0',
  v1Url: 'https://openspeech.bytedance.com/api/v1/tts',
  v3Url: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
  seed3Base: 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech/',
  seed3Model: 'doubao-seed-tts-3.0',
  previewVoice: 'Tingting',
  previewRate: 220,
};
const TIMEOUT_MS = 30_000;
const RETRY_WAIT_MS = 1500;
const RETRY_WAIT_429_MS = 3000;

// ---------------- 文本标记 ----------------

export function showText(s) {
  return String(s ?? '').replace(MARKUP, '$1');
}

export function speakText(s) {
  return String(s ?? '').replace(MARKUP, '$2');
}

// ---------------- 环境变量 ----------------

function parseDotEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let val = m[2].trim();
    const q = val.charAt(0);
    if ((q === '"' || q === "'") && val.length >= 2 && val.endsWith(q)) val = val.slice(1, -1);
    else val = val.replace(/\s+#.*$/, '');
    out[m[1]] = val;
  }
  return out;
}

const wanted = (k) => ENV_PREFIXES.some((p) => k.startsWith(p));

/** 读取 <仓库>/.env 里 DOUBAO_* / SAIG_* / AI_* / PREVIEW_* 变量，非空的 process.env 同名变量优先。 */
export function readEnv() {
  const env = {};
  let text = '';
  try {
    text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  } catch {
    // 没有 .env 也没关系，只用环境变量
  }
  for (const [k, v] of Object.entries(parseDotEnv(text))) if (wanted(k)) env[k] = v;
  for (const [k, v] of Object.entries(process.env)) if (wanted(k) && v !== undefined && v !== '') env[k] = v;
  return env;
}

const val = (env, k) => String(env?.[k] ?? '').trim();

export function doubaoReady(env) {
  return Boolean((val(env, 'DOUBAO_TTS_APPID') && val(env, 'DOUBAO_TTS_TOKEN')) || val(env, 'DOUBAO_TTS_API_KEY'));
}

// ---------------- 工具 ----------------

class TTSError extends Error {
  constructor(message, { retryable = false, waitMs = RETRY_WAIT_MS } = {}) {
    super(message);
    this.retryable = retryable;
    this.waitMs = waitMs;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n = 16) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

/** 把报错文本里可能出现的密钥替换掉（兜底，正常路径本来就不会拼进去）。 */
function makeRedactor(env) {
  const secrets = ['DOUBAO_TTS_TOKEN', 'DOUBAO_TTS_API_KEY', 'SAIG_API_KEY']
    .map((k) => val(env, k))
    .filter((s) => s.length >= 6)
    .sort((a, b) => b.length - a.length);
  return (s) => {
    let out = String(s);
    for (const sec of secrets) out = out.split(sec).join('***');
    return out;
  };
}

function audioDuration(file) {
  let out;
  try {
    out = execFileSync('afinfo', [file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 });
  } catch (e) {
    throw new Error(`afinfo 无法读取音频文件 ${path.basename(file)}（${String(e.stderr || e.message).trim().slice(0, 160)}）`);
  }
  const m = /estimated duration:\s*([0-9.]+)\s*sec/.exec(out);
  if (!m) throw new Error(`afinfo 没有给出时长：${path.basename(file)}`);
  return Number(m[1]);
}

/** 从一段文本里依次切出顶层 JSON 对象（兼容换行分隔、首尾相接、被分块截断后拼回的整段文本）。 */
function splitJsonObjects(text) {
  const objs = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (c === '}' && depth > 0) {
      depth--;
      if (depth === 0) objs.push(text.slice(start, i + 1));
    }
  }
  return { objs, incomplete: depth !== 0 };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function retryAfterMs(res) {
  const s = Number(res.headers.get('retry-after'));
  return Number.isFinite(s) && s > 0 ? Math.min(s * 1000, 10_000) : RETRY_WAIT_429_MS;
}

function httpFailure(res, bodyText) {
  const j = safeJson(bodyText) || (() => {
    const first = splitJsonObjects(bodyText).objs[0];
    return first ? safeJson(first) : null;
  })();
  const logid = res.headers.get('x-tt-logid');
  const detail = j && (j.code !== undefined || j.message)
    ? `code=${j.code ?? '?'} ${String(j.message ?? '').slice(0, 200)}`
    : String(bodyText || '').replace(/\s+/g, ' ').slice(0, 200);
  const msg = `HTTP ${res.status}${detail ? ' ' + detail : ''}${logid ? `（logid ${logid}）` : ''}`;
  if (res.status === 429) return new TTSError(msg, { retryable: true, waitMs: retryAfterMs(res) });
  if (res.status >= 500) return new TTSError(msg, { retryable: true });
  return new TTSError(msg);
}

async function post(url, headers, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    return { res, text };
  } catch (e) {
    if (e instanceof TTSError) throw e;
    const why = e?.name === 'TimeoutError' ? `请求超时（${TIMEOUT_MS / 1000}s）` : `网络错误：${e?.cause?.code || e?.cause?.message || e?.message || e}`;
    throw new TTSError(why, { retryable: true });
  }
}

function checkEndpoint(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`DOUBAO_TTS_ENDPOINT 不是合法网址：${url}`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    throw new Error('DOUBAO_TTS_ENDPOINT 只允许 https 地址（或本机 http 模拟服务），避免密钥明文传输');
  }
  return u.toString();
}

// ---------------- 豆包 v1 / v3 ----------------

async function doubaoV1(cfg, text) {
  const { res, text: bodyText } = await post(
    cfg.url,
    { 'Content-Type': 'application/json', Authorization: `Bearer;${cfg.token}` },
    {
      app: { appid: cfg.appid, token: 'access_token', cluster: cfg.cluster },
      user: { uid: 'tuntun-video' },
      audio: { voice_type: cfg.voice, encoding: 'mp3', speed_ratio: cfg.speed, rate: 24000 },
      request: { reqid: crypto.randomUUID(), text, operation: 'query' },
    },
  );
  if (!res.ok) throw httpFailure(res, bodyText);
  const j = safeJson(bodyText);
  if (!j) throw new TTSError(`v1 返回的不是 JSON（HTTP ${res.status}）`);
  if (j.code !== 3000) {
    const logid = res.headers.get('x-tt-logid');
    throw new TTSError(`v1 code=${j.code} ${String(j.message ?? '').slice(0, 200)}${logid ? `（logid ${logid}）` : ''}`);
  }
  if (typeof j.data !== 'string' || !j.data) throw new TTSError('v1 返回成功但没有音频数据');
  return Buffer.from(j.data, 'base64');
}

async function doubaoV3(cfg, text) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': cfg.resourceId,
    'X-Api-Request-Id': crypto.randomUUID(),
  };
  if (cfg.apiKey) headers['X-Api-Key'] = cfg.apiKey;
  else {
    headers['X-Api-App-Id'] = cfg.appid;
    headers['X-Api-Access-Key'] = cfg.token;
  }
  const audioParams = { format: 'mp3', sample_rate: 24000 };
  // v3 的语速字段是 speech_rate（-50..100，0 为正常，100 = 2 倍速）；默认 1.0 倍时不发送
  if (cfg.speed !== 1) audioParams.speech_rate = Math.max(-50, Math.min(100, Math.round((cfg.speed - 1) * 100)));
  const { res, text: bodyText } = await post(cfg.url, headers, {
    user: { uid: 'tuntun-video' },
    req_params: { text, speaker: cfg.voice, audio_params: audioParams },
  });
  if (!res.ok) throw httpFailure(res, bodyText);
  const { objs, incomplete } = splitJsonObjects(bodyText);
  const chunks = [];
  let finished = false;
  for (const raw of objs) {
    const j = safeJson(raw);
    if (!j) throw new TTSError('v3 流里有无法解析的 JSON 片段', { retryable: true });
    if (j.code === 0) {
      if (typeof j.data === 'string' && j.data) chunks.push(Buffer.from(j.data, 'base64'));
    } else if (j.code === 20000000) {
      finished = true;
    } else {
      const logid = res.headers.get('x-tt-logid');
      throw new TTSError(`v3 code=${j.code} ${String(j.message ?? '').slice(0, 200)}${logid ? `（logid ${logid}）` : ''}`);
    }
  }
  if (!finished || incomplete) throw new TTSError('v3 流提前结束（没有收到结束标记 20000000）', { retryable: true });
  if (!chunks.length) throw new TTSError('v3 返回成功但没有音频数据');
  return Buffer.concat(chunks);
}

// 语音合成大模型 3.0：POST …/text-to-speech/{voice_id}/streaming，返回 JSONL 事件
async function doubaoSeed3(cfg, text) {
  const body = { text, model_id: cfg.model, output_format: { format: 'mp3', sample_rate: 24000 } };
  if (cfg.speed !== 1) body.voice_settings = { speed: cfg.speed };
  const { res, text: bodyText } = await post(
    cfg.url,
    { 'Content-Type': 'application/json', 'X-Api-Key': cfg.apiKey, 'X-Request-Id': crypto.randomUUID() },
    body,
  );
  const events = bodyText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(safeJson);
  const err = events.find((e) => e && e.event === 'error');
  if (!res.ok || err) {
    const e = err && err.error ? err.error : {};
    const detail = [e.code, e.message || e.msg].filter((x) => x !== undefined && x !== '').join(' ');
    if (detail) {
      const msg = `HTTP ${res.status} ${String(detail).slice(0, 200)}`;
      throw new TTSError(msg, { retryable: res.status === 429 || res.status >= 500, waitMs: res.status === 429 ? retryAfterMs(res) : RETRY_WAIT_MS });
    }
    throw httpFailure(res, bodyText);
  }
  if (events.some((e) => e === null)) throw new TTSError('3.0 流里有无法解析的 JSON 行', { retryable: true });
  const chunks = events.filter((e) => e.event === 'audio' && typeof e.audio === 'string' && e.audio).map((e) => Buffer.from(e.audio, 'base64'));
  const fin = events.find((e) => e.event === 'final');
  if (!fin || fin.reason !== 'TTS_STREAM_FINAL_REASON_CLOSED') throw new TTSError(`3.0 流没有正常结束（final：${fin ? fin.reason : '无'}）`, { retryable: true });
  if (!chunks.length) throw new TTSError('3.0 返回成功但没有音频数据');
  return Buffer.concat(chunks);
}

// ---------------- 对外：createTTS ----------------

const MISSING_CONFIG_MSG = [
  '没有配置豆包语音合成，无法生成正式配音。',
  '请在仓库根目录的 .env 里填写：',
  '  DOUBAO_TTS_APPID=…   DOUBAO_TTS_TOKEN=…',
  '（火山引擎控制台 → 豆包语音 → 语音合成大模型 → 应用的 App ID 与 Access Token；.env 已被 .gitignore 忽略，切勿提交）',
  '只想先核对画面时，可加 --preview 用系统语音（say）临时配音。',
].join('\n');

/**
 * @param {{ preview?: boolean, cacheDir: string, env?: Record<string,string>, log?: (s: string) => void }} opts
 * @returns {{ provider: 'doubao'|'say', voice: string, api?: string, prepare(lines: string[]): Promise<void>, get(line: string): { file: string, dur: number, show: string, speak: string } }}
 */
export function createTTS({ preview = false, cacheDir, env, log = (s) => console.log(s) } = {}) {
  if (!cacheDir) throw new Error('createTTS 需要 cacheDir（配音缓存目录）');
  env = env || readEnv();
  if (!preview && !doubaoReady(env)) throw new Error(MISSING_CONFIG_MSG);
  const redact = makeRedactor(env);

  let provider, voice, speed, ext, synth, api;
  if (preview) {
    provider = 'say';
    voice = val(env, 'PREVIEW_VOICE') || DEFAULTS.previewVoice;
    speed = Number(val(env, 'PREVIEW_RATE')) || DEFAULTS.previewRate;
    ext = 'aiff';
    synth = async (text, outFile) => {
      // 以 "-" 开头的文本会被 say 当成选项，前面补一个空格
      const arg = text.startsWith('-') ? ' ' + text : text;
      try {
        execFileSync('say', ['-v', voice, '-r', String(speed), '-o', outFile, arg], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 120_000 });
      } catch (e) {
        throw new Error(`系统语音 say 合成失败（音色 ${voice}；可用 PREVIEW_VOICE 换成 say -v '?' 里的中文音色）：${String(e.stderr || e.message).trim().slice(0, 160)}`);
      }
    };
  } else {
    provider = 'doubao';
    const appid = val(env, 'DOUBAO_TTS_APPID');
    const token = val(env, 'DOUBAO_TTS_TOKEN');
    const apiKey = val(env, 'DOUBAO_TTS_API_KEY');
    const useApiKey = Boolean(apiKey) && !(appid && token);
    api = (val(env, 'DOUBAO_TTS_API') || (useApiKey ? 'v3' : 'v1')).toLowerCase();
    if (!['v1', 'v3', 'seed3'].includes(api)) throw new Error(`DOUBAO_TTS_API 只能是 v1、v3 或 seed3，当前为：${api}`);
    if (api === 'seed3' && !apiKey) throw new Error('DOUBAO_TTS_API=seed3（语音合成大模型 3.0）需要 DOUBAO_TTS_API_KEY');
    if (api === 'v1' && useApiKey) api = 'v3';
    voice = val(env, 'DOUBAO_TTS_VOICE') || DEFAULTS.voice;
    speed = Number(val(env, 'DOUBAO_TTS_SPEED') || DEFAULTS.speed);
    if (!Number.isFinite(speed) || speed < 0.2 || speed > 3) throw new Error(`DOUBAO_TTS_SPEED 不合法：${val(env, 'DOUBAO_TTS_SPEED')}（建议 0.8–1.5）`);
    ext = 'mp3';
    const endpoint = val(env, 'DOUBAO_TTS_ENDPOINT');
    const cfg = {
      url: endpoint ? checkEndpoint(endpoint) : api === 'seed3' ? DEFAULTS.seed3Base + encodeURIComponent(voice) + '/streaming' : api === 'v3' ? DEFAULTS.v3Url : DEFAULTS.v1Url,
      appid: useApiKey || api === 'seed3' ? '' : appid,
      token: useApiKey || api === 'seed3' ? '' : token,
      apiKey: useApiKey || api === 'seed3' ? apiKey : '',
      model: val(env, 'DOUBAO_TTS_MODEL') || DEFAULTS.seed3Model,
      voice,
      speed,
      cluster: val(env, 'DOUBAO_TTS_CLUSTER') || DEFAULTS.cluster,
      resourceId: val(env, 'DOUBAO_TTS_RESOURCE_ID') || DEFAULTS.resourceId,
    };
    const call = api === 'seed3' ? doubaoSeed3 : api === 'v3' ? doubaoV3 : doubaoV1;
    synth = async (text, outFile) => {
      let buf;
      try {
        buf = await call(cfg, text);
      } catch (e) {
        if (!(e instanceof TTSError) || !e.retryable) throw e;
        log(`  豆包请求失败（${redact(e.message)}），${(e.waitMs / 1000).toFixed(1)}s 后重试 1 次…`);
        await sleep(e.waitMs);
        try {
          buf = await call(cfg, text);
        } catch (e2) {
          e2.message = `已重试 1 次仍失败：${e2.message}`;
          throw e2;
        }
      }
      fs.writeFileSync(outFile, buf);
    };
  }

  const clips = new Map();

  async function prepareOne(line) {
    const show = showText(line);
    const speak = speakText(line).trim();
    if (!speak) throw new Error(`配音文本为空：${JSON.stringify(String(line))}`);
    const hash = crypto.createHash('sha1').update(`${provider}|${api || ''}|${voice}|${speed}|${speak}`).digest('hex');
    const file = path.join(cacheDir, `${hash}.${ext}`);
    if (fs.existsSync(file) && fs.statSync(file).size > 0) {
      return { clip: { file, dur: audioDuration(file), show, speak }, cached: true };
    }
    // 先写临时文件，验证能读出时长后再改名，避免半截文件被当成缓存
    const tmp = path.join(cacheDir, `${hash}.tmp-${process.pid}.${ext}`);
    try {
      await synth(speak, tmp);
      const dur = audioDuration(tmp);
      if (!(dur > 0)) throw new Error('合成出的音频时长为 0');
      fs.renameSync(tmp, file);
      return { clip: { file, dur, show, speak }, cached: false };
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }

  async function prepare(lines) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const unique = [...new Set((lines || []).map((l) => String(l)))].filter((l) => !clips.has(l));
    for (let i = 0; i < unique.length; i++) {
      const line = unique[i];
      let r;
      try {
        r = await prepareOne(line);
      } catch (e) {
        const who = provider === 'doubao' ? `豆包语音合成（${api}）失败` : '预览配音失败';
        throw new Error(redact(`${who}，第 ${i + 1}/${unique.length} 句「${clip(speakText(line), 24)}」：${e.message}`));
      }
      clips.set(line, r.clip);
      log(`配音 ${i + 1}/${unique.length} (${r.clip.dur.toFixed(1)}s)${r.cached ? ' [缓存]' : ''} ${clip(r.clip.speak)}`);
    }
  }

  function get(line) {
    const c = clips.get(String(line));
    if (!c) throw new Error(`这句旁白还没有 prepare：「${clip(line, 24)}」`);
    return c;
  }

  return { provider, voice, api, prepare, get };
}
