'use strict';
/*
 * 各题 AI 功能路由注册表。每个功能模块：
 *   module.exports = function (ctx) { return { '/api/ai/xxx': { POST: async ({ req, res, body, signal }) => {...} } }; };
 * ctx = { client, config, kit, sendJSON, log }
 * 新模块放进 MODULES 即可；文件不存在时跳过（便于并行开发）。
 */
const fs = require('node:fs');
const path = require('node:path');
const MODULES = ['a2a', 'privacy', 'escrow', 'credit', 'match', 'persona'];

module.exports = function loadFeatures(ctx) {
  const routes = {};
  for (const name of MODULES) {
    if (!fs.existsSync(path.join(__dirname, name + '.js'))) continue;
    const r = require('./' + name)(ctx) || {};
    for (const p of Object.keys(r)) {
      if (routes[p]) throw new Error('AI 路由重复：' + p);
      routes[p] = r[p];
    }
  }
  return routes;
};
