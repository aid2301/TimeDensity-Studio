import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {TIMEZONES, type MigrationReport, type Timezone} from '../../../packages/contracts';
import {assertNoLinks} from './paths';

export interface Migration { version: number; file: string; sql: string; checksum: string }

/** 扫描 migrations 目录：文件名必须为 NNN_*.sql 且版本从 1 连续递增；顺序即升级顺序。 */
export function loadMigrations(migrations: string): Migration[] {
  const files = fs.readdirSync(migrations).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
  const list: Migration[] = [];
  let expected = 1;
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    if (version !== expected) throw new Error('迁移文件版本不连续：期望 ' + String(expected).padStart(3, '0') + '_，实际 ' + file);
    const sql = fs.readFileSync(path.join(migrations, file), 'utf8');
    list.push({version, file, sql, checksum: createHash('sha256').update(sql).digest('hex')});
    expected++;
  }
  if (!list.length) throw new Error('未找到任何迁移脚本');
  return list;
}

/** 打开数据库并按序应用未执行的迁移；每个迁移独立事务；user_version 与 schema_migrations 双重校验。 */
export function openDatabase(file: string, migrations: string) {
  assertNoLinks(file);
  const db = new Database(file);
  try {
    db.pragma('foreign_keys = ON');
    const all = loadMigrations(migrations);
    const target = all[all.length - 1].version;
    const version = db.pragma('user_version', {simple:true}) as number;
    if (version === 0) {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      if (tables.length) throw new Error('未标记版本的已有数据库，禁止重新初始化');
    } else if (version > target) throw new Error('不兼容的数据库 schema：' + version);
    // 先校验已应用迁移的流水与校验和，任何不一致都在写入前停止。
    if (version > 0) {
      const hasLedger = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get() as {name:string}|undefined) !== undefined;
      if (!hasLedger) throw new Error('迁移流水缺失，已停止启动');
      const rows = db.prepare('SELECT id, checksum FROM schema_migrations ORDER BY id').all() as {id:number;checksum:string}[];
      if (rows.length !== version) throw new Error('迁移流水数量不一致，已停止启动');
      for (let i = 0; i < version; i++) {
        if (rows[i].id !== i + 1 || rows[i].checksum !== all[i].checksum) throw new Error('迁移流水或校验和不一致，已停止启动');
      }
    }
    for (const m of all) {
      if (m.version <= version) continue;
      db.transaction(() => {
        db.exec(m.sql);
        db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(m.version, m.checksum, new Date().toISOString());
        db.pragma('user_version = ' + m.version);
      })();
    }
    return db;
  } catch(e) { db.close(); throw e; }
}

/** 供 --run-migrations 无窗口入口使用：迁移后关闭连接，返回机器可读报告。 */
export function migrateDatabase(file: string, migrations: string): MigrationReport {
  let from = 0;
  if (fs.existsSync(file)) {
    const probe = new Database(file, {readonly:true});
    try { from = probe.pragma('user_version', {simple:true}) as number; } finally { probe.close(); }
  }
  const db = openDatabase(file, migrations);
  try {
    const to = db.pragma('user_version', {simple:true}) as number;
    const applied: number[] = [];
    for (let v = from + 1; v <= to; v++) applied.push(v);
    return {ok:true, from, to, applied};
  } finally { db.close(); }
}

export class PreferencesRepository {
  constructor(private db: Database.Database) {}
  timezone(): Timezone {
    const row = this.db.prepare('SELECT value_json FROM app_preferences WHERE key = ?').get('timezone') as {value_json:string}|undefined;
    if (!row) return 'Asia/Shanghai';
    const value: unknown = JSON.parse(row.value_json);
    if (!TIMEZONES.includes(value as Timezone)) throw new Error('已保存时区配置无效');
    return value as Timezone;
  }
  setTimezone(value: unknown) {
    if (!TIMEZONES.includes(value as Timezone)) throw new Error('时区参数无效');
    this.db.prepare('INSERT INTO app_preferences VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run('timezone',JSON.stringify(value),new Date().toISOString());
  }
}
