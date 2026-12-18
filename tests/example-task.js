'use strict';
// 测试夹具：把示例需求整理成任务卡，且不随运行时刻变化。
// 示例 0 写的是「六点半前」这种绝对时刻：按当天 16:00 解析成「多少分钟内」，再从现在起算，
// 否则傍晚以后跑测试，截止时间就近得没人赶得上（引擎和匹配只看 deadlineMin 这个相对值）。
const P = require('../src/core/parse.js');

const pad = (n) => (n < 10 ? '0' : '') + n;

function exampleTask(i = 0, now = Date.now()) {
  const at = new Date(now);
  at.setHours(16, 0, 0, 0);
  const t = P.parse(P.EXAMPLES[i], at.getTime()).task;
  const dl = new Date(now + t.deadlineMin * 60000);
  t.deadlineText = '今天 ' + pad(dl.getHours()) + ':' + pad(dl.getMinutes()) + ' 前';
  return t;
}

module.exports = { exampleTask };
