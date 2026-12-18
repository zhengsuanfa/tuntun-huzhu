'use strict';
/*
 * 并发信号量：最多 max 个请求同时打到模型，其余进入有界队列（maxQueue）。
 * 队列满立即拒绝 LOCAL_BUSY（429）；排队超过 queueTimeoutMs 也拒绝；调用方取消时出队。
 * 名额在 finally 中归还，异常不会泄漏名额。
 */
const { AIError } = require('./errors');

function createLimiter({ max = 2, maxQueue = 8, queueTimeoutMs = 30000 } = {}) {
  let active = 0;
  const queue = [];

  function acquire(signal) {
    if (signal && signal.aborted) return Promise.reject(new AIError('ABORTED'));
    if (active < max) {
      active++;
      return Promise.resolve();
    }
    if (queue.length >= maxQueue) {
      return Promise.reject(new AIError('LOCAL_BUSY', `AI 请求排队已满（同时最多 ${max} 个、排队 ${maxQueue} 个），请稍候几秒再试。`));
    }
    return new Promise((resolve, reject) => {
      const entry = {};
      const leave = (err) => {
        const i = queue.indexOf(entry);
        if (i < 0) return;
        queue.splice(i, 1);
        entry.cleanup();
        reject(err);
      };
      const onAbort = () => leave(new AIError('ABORTED'));
      const timer = setTimeout(() => leave(new AIError('LOCAL_BUSY', 'AI 请求排队等待超时，请稍后再试。')), queueTimeoutMs);
      entry.cleanup = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      entry.grant = () => {
        entry.cleanup();
        resolve();
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      queue.push(entry);
    });
  }

  function release() {
    const next = queue.shift();
    if (next) next.grant(); // 名额直接交接给队首，active 不变
    else active--;
  }

  async function run(fn, signal) {
    await acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return { run, stats: () => ({ active, queued: queue.length, max, maxQueue }) };
}

module.exports = { createLimiter };
