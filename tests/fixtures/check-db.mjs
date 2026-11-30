// 测试辅助：读取便携根目录下 SQLite 的 schema、时区偏好与业务表计数，输出 JSON。
// 用法：node tests/fixtures/check-db.mjs <便携根目录> [--set-timezone <时区>]
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
const root = process.argv[2];
if (!root) { console.error('用法：node tests/fixtures/check-db.mjs <根目录> [--set-timezone <时区>]'); process.exit(2); }
const file = path.join(root, 'data', 'db', 'studio.sqlite');
const setIdx = process.argv.indexOf('--set-timezone');
if (setIdx >= 0) {
  if (!fs.existsSync(file)) { console.error('数据库不存在：' + file); process.exit(1); }
  const tz = process.argv[setIdx + 1];
  const db = new Database(file);
  db.prepare('CREATE TABLE IF NOT EXISTS app_preferences (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)').run();
  db.prepare('INSERT INTO app_preferences VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at')
    .run('timezone', JSON.stringify(tz), new Date().toISOString());
  db.close();
}
if (!fs.existsSync(file)) { console.log(JSON.stringify({exists: false})); process.exit(0); }
const db = new Database(file, {readonly: true});
const tz = db.prepare("SELECT value_json FROM app_preferences WHERE key='timezone'").get();
const count = (t) => { try { return db.prepare(`SELECT count(*) n FROM ${t}`).get().n; } catch { return null; } };
console.log(JSON.stringify({
  exists: true,
  schema: db.pragma('user_version', {simple: true}),
  ledger: db.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map(r => r.id),
  timezone: tz ? JSON.parse(tz.value_json) : null,
  tables: db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n,
  articles: count('articles'),
  integrity: db.pragma('integrity_check', {simple: true}),
}));
db.close();
