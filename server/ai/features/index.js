'use strict';
/*
 * 各题 AI 功能路由注册表。每个功能模块：
 *   module.exports = function (ctx) { return { '/api/ai/xxx': { POST: async ({ req, res, body, signal }) => {...} } }; };
 * ctx = { client, config, kit, sendJSON, log }
 *
 * 每个模块都写成字面量 require（不拼路径、不先用 fs 判断文件在不在）：Netlify 用 esbuild 把云函数打成一个文件，
 * 线上磁盘上没有 server/ai/features/*.js，「文件不存在就跳过」会把这些接口全部跳过成 404。
 * tests/netlify-ai.test.js 会从 netlify/functions/ai.js 出发静态检查整张 require 图。
 * 新增功能模块：在下面按顺序加一行 require('./<name>')。
 * 担保台（#13）的 chat / order-draft / review-brief 直接写在 routes.js 里，没有单独的 escrow 模块。
 */

module.exports = function loadFeatures(ctx) {
  // 与原 MODULES 顺序一致（a2a、privacy、credit、match、persona），路由表的键顺序不变；
  // 放在函数里按需加载，加载时机也和原来一样（createApiHandler 第一次调用时）。
  const modules = [require('./a2a'), require('./privacy'), require('./credit'), require('./match'), require('./persona')];
  const routes = {};
  for (const mod of modules) {
    const r = mod(ctx) || {};
    for (const p of Object.keys(r)) {
      if (routes[p]) throw new Error('AI 路由重复：' + p);
      routes[p] = r[p];
    }
  }
  return routes;
};
