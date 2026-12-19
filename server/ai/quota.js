'use strict';
/*
 * 云函数防盗用：按客户端 IP 限流 + 全局每日上限（零依赖、纯内存）。只给 netlify/functions/ai.js 用，
 * 本地服务端 server/index.js 不经过这里（它有自己的并发队列 server/saig/limiter.js）。
 *
 * 口径：
 *   - 只对「会调用模型的 POST」计数，由调用方决定哪些请求要计数；每个被放行的请求按它会调用模型的次数记数
 *     （cost，默认 1；隐私套话实测一次跑 20 条，记 20），不论之后是成功、输入校验 400 还是未配置 503；被拒绝的请求不记数。
 *   - 默认额度按「一张互助单从找人到互评，豚豚说的每句话都由模型生成，约 15–20 次」估算：
 *     同一网络每分钟 30 次、每天 300 次，全站每天 1500 次。
 *   - 每 IP 每分钟：60 秒滑动窗口。
 *   - 每 IP 每日、全局每日：按北京时间（UTC+8，无夏令时）自然日，00:00 清零。
 *   - IPv6 按 /64 网段归并（同一台机器通常拿到整个 /64，换地址不能绕过限流）；IPv4 按单个地址。
 *
 * 局限（如实说明）：计数器是模块级内存。Netlify Functions 每个实例各自计数、互不共享，实例回收或冷启动后清零，
 * 所以真实的全局上限 ≈ 同时存活的实例数 × 上限；零依赖做不到跨实例的精确全局计数（需要外部存储）。
 */

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // 北京时间
const DEFAULTS = { perIpPerMin: 30, perIpPerDay: 300, dailyCap: 1500 };
const ENV = { perIpPerMin: 'AI_RATE_PER_IP_PER_MIN', perIpPerDay: 'AI_RATE_PER_IP_PER_DAY', dailyCap: 'AI_DAILY_CAP' };
const MAX = { perIpPerMin: 1000, perIpPerDay: 100000, dailyCap: 1000000 };

// 正整数；未设置、不是数字或 < 1 一律用默认值（不提供「0 = 不限」，想放宽就填一个大数），过大截到上限
function posInt(raw, def, max) {
  const s = typeof raw === 'string' ? raw.trim() : raw == null ? '' : String(raw);
  if (!/^\d+$/.test(s)) return def;
  const n = Number(s);
  if (!(n >= 1)) return def;
  return Math.min(n, max);
}

/** 从环境变量读限额（不含任何密钥）。 */
function quotaConfig(env = process.env) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = posInt(env[ENV[k]], DEFAULTS[k], MAX[k]);
  return out;
}

/** 客户端 IP：x-nf-client-connection-ip（Netlify 写入）> x-forwarded-for 第一个 > client-ip。headers 需为小写键。 */
function clientIp(headers) {
  const h = headers || {};
  const first = (v) => String(Array.isArray(v) ? v[0] : v || '').split(',')[0].trim();
  return first(h['x-nf-client-connection-ip']) || first(h['x-forwarded-for']) || first(h['client-ip']) || '';
}

/** 计数用的键：IPv4 原样；IPv6 取 /64；带端口、方括号、zone id 的写法先去掉。取不到 IP 的请求共用一个桶。 */
function ipKey(ip) {
  let s = String(ip || '').trim().toLowerCase();
  if (!s) return 'unknown';
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(s);
  if (v4) return v4[1];
  const br = /^\[([^\]]+)\](?::\d+)?$/.exec(s);
  if (br) s = br[1];
  s = s.replace(/%.*$/, '');
  if (!/^[0-9a-f:]+$/.test(s) || s.indexOf(':') < 0) return s.slice(0, 64);
  const halves = s.split('::');
  if (halves.length > 2) return s.slice(0, 64);
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups = halves.length === 2 ? head.concat(new Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail) : head;
  return groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

/** 北京时间自然日编号（自 1970-01-01 起的天数）。 */
const beijingDay = (t) => Math.floor((t + TZ_OFFSET_MS) / DAY_MS);
/** 距离下一个北京时间 00:00 的秒数（至少 1）。 */
const secondsToBeijingMidnight = (t) => Math.max(1, Math.ceil(((beijingDay(t) + 1) * DAY_MS - TZ_OFFSET_MS - t) / 1000));

/**
 * 创建一个计数器。opts 可覆盖 perIpPerMin / perIpPerDay / dailyCap；opts.now 可注入时钟（测试用）。
 * take(ip, cost = 1) → { ok: true } 或 { ok: false, status: 429, retryAfter: 秒, error: { code, message, retryable, retryAfter } }
 */
function createQuota(opts = {}) {
  const cfg = {};
  for (const k of Object.keys(DEFAULTS)) cfg[k] = posInt(opts[k], DEFAULTS[k], MAX[k]);
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  let day = null; // 当前北京时间自然日
  let used = 0; // 当日全局已放行次数
  let ips = new Map(); // ipKey -> { day: 当日次数, hits: [近 60 秒内放行的时间戳] }

  function roll(t) {
    const d = beijingDay(t);
    if (d === day) return;
    day = d;
    used = 0;
    // 跨日：日计数清零，但保留最近一分钟的记录，避免 23:59:59 / 00:00:00 连打两轮
    const next = new Map();
    for (const [k, rec] of ips) {
      const hits = rec.hits.filter((x) => x > t - MINUTE_MS);
      if (hits.length) next.set(k, { day: 0, hits });
    }
    ips = next;
  }

  const deny = (code, message, retryable, retryAfter) => ({ ok: false, status: 429, retryAfter, error: { code, message, retryable, retryAfter } });

  function take(ip, cost = 1) {
    const n = Math.max(1, Math.floor(Number(cost) || 1));
    const t = now();
    roll(t);
    const key = ipKey(ip);
    const rec = ips.get(key);
    if (rec) rec.hits = rec.hits.filter((x) => x > t - MINUTE_MS);
    if (used + n > cfg.dailyCap) {
      return deny('DAILY_CAP', `今日 AI 调用总量已达上限（每日 ${cfg.dailyCap} 次，按北京时间自然日计），请明天再试。`, false, secondsToBeijingMidnight(t));
    }
    if ((rec ? rec.day : 0) + n > cfg.perIpPerDay) {
      return deny('RATE_LIMIT_IP', `今天这个网络的 AI 调用次数已用完（每日 ${cfg.perIpPerDay} 次，按北京时间自然日计），请明天再试。`, false, secondsToBeijingMidnight(t));
    }
    if ((rec ? rec.hits.length : 0) + n > cfg.perIpPerMin) {
      const first = rec && rec.hits.length ? rec.hits[0] : t;
      const wait = Math.max(1, Math.ceil((first + MINUTE_MS - t) / 1000));
      return deny('RATE_LIMIT_IP', `AI 请求太频繁：同一网络每分钟最多 ${cfg.perIpPerMin} 次，请 ${wait} 秒后再试。`, true, wait);
    }
    // 放行才记数：被拒绝的请求不建记录，所以当日记录的 IP 数不会超过 dailyCap，内存有界
    used += n;
    const r2 = rec || { day: 0, hits: [] };
    r2.day += n;
    for (let i = 0; i < n; i++) r2.hits.push(t);
    if (!rec) ips.set(key, r2);
    return { ok: true };
  }

  /** 当前计数快照（调试 / 测试用，不含 IP 明细）。 */
  function snapshot() {
    roll(now());
    return { day, used, ips: ips.size };
  }

  return { config: { ...cfg }, take, snapshot };
}

/** 给 health 展示的限额说明（不含密钥）。 */
function publicQuota(cfg) {
  return {
    perIpPerMinute: cfg.perIpPerMin,
    perIpPerDay: cfg.perIpPerDay,
    dailyCap: cfg.dailyCap,
    dayBoundary: 'Asia/Shanghai',
    scope: 'per-instance'
  };
}

module.exports = { DEFAULTS, ENV, TZ_OFFSET_MS, quotaConfig, clientIp, ipKey, beijingDay, secondsToBeijingMidnight, createQuota, publicQuota };
