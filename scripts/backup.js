#!/usr/bin/env node
'use strict';
/*
 * 数据库一致性备份：VACUUM INTO 生成单文件快照（服务运行中也可以执行，WAL 模式下不阻塞写入）。
 *   npm run backup                      → data/backups/tuntun-<时间>.db
 *   TUNTUN_DB=/path/x.db npm run backup → 备份指定数据库
 *   KEEP=14 npm run backup              → 只保留最近 14 份（默认 30）
 * 恢复：停服务 → 把备份文件复制成 TUNTUN_DB 指向的文件 → 启动。
 */
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../server/db');

const ROOT = path.join(__dirname, '..');
const file = process.env.TUNTUN_DB || path.join(ROOT, 'data', 'tuntun.db');
if (!fs.existsSync(file)) {
  console.error(`没有找到数据库文件：${path.relative(process.cwd(), file)}（先 npm start 跑一次）`);
  process.exit(1);
}
const dir = process.env.TUNTUN_BACKUP_DIR || path.join(path.dirname(file), 'backups');
const keep = Math.max(1, Number(process.env.KEEP) || 30);
const db = openDb(file);
try {
  const out = db.backup(dir);
  console.log(`已备份：${path.relative(process.cwd(), out.file)}（${(out.sizeBytes / 1024).toFixed(1)} KB）`);
  const all = fs.readdirSync(dir).filter((f) => /^tuntun-.*\.db$/.test(f)).sort();
  all.slice(0, Math.max(0, all.length - keep)).forEach((f) => { fs.unlinkSync(path.join(dir, f)); console.log(`已清理旧备份：${f}`); });
} finally {
  db.close();
}
