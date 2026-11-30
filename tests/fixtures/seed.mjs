// P1 测试数据生成器：在指定根目录下生成 schema 2 的模拟业务数据（5 篇文章 + 2 张图片附件）。
// 用法：node tests/fixtures/seed.mjs --root <目录>
// 说明：仅生成脱敏模拟数据，禁止放入正式稿件；迁移应用逻辑与 apps/studio/main/database.ts 对应，
// 但本脚本独立实现以便在无 Electron 的环境（PowerShell 测试矩阵）中运行；引擎本身由 tests/core.ts 覆盖。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';

const args = process.argv.slice(2);
const rootArg = args.indexOf('--root');
if (rootArg < 0 || !args[rootArg + 1]) { console.error('用法：node tests/fixtures/seed.mjs --root <目录>'); process.exit(2); }
const root = path.resolve(args[rootArg + 1]);
const migrations = path.resolve('migrations');
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

function crc32(buf) { let c = ~0; for (let i = 0; i < buf.length; i++) { c ^= buf[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; }
function pngChunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function writePng(file, w, h, rgb) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) { raw[y * (1 + w * 3)] = 0; for (let x = 0; x < w; x++) { const o = y * (1 + w * 3) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; } }
  fs.writeFileSync(file, Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]));
}

fs.mkdirSync(path.join(root, 'data/db'), {recursive: true});
fs.mkdirSync(path.join(root, 'data/attachments'), {recursive: true});
writePng(path.join(root, 'data/attachments/fixture-a.png'), 32, 32, [184, 121, 76]);
writePng(path.join(root, 'data/attachments/fixture-b.png'), 32, 32, [36, 36, 36]);

const db = new Database(path.join(root, 'data/db/studio.sqlite'));
db.pragma('foreign_keys = ON');
const files = fs.readdirSync(migrations).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
let expected = 1;
for (const f of files) {
  const v = Number(f.slice(0, 3));
  if (v !== expected) throw new Error('迁移不连续：' + f);
  const sql = fs.readFileSync(path.join(migrations, f), 'utf8');
  db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(v, crypto.createHash('sha256').update(sql).digest('hex'), now());
    db.pragma('user_version = ' + v);
  })();
  expected++;
}
db.prepare('INSERT INTO app_preferences VALUES (?, ?, ?)').run('timezone', JSON.stringify('Asia/Shanghai'), now());

const topics = [
  ['职场人如何用 AI 写周报', '工具实测', '普通职场人', '周报耗时长且质量不稳定', '用结构化提示词把 2 小时压缩到 20 分钟'],
  ['本地优先软件值不值得迁移', '案例', '入门用户', '担心云端数据归属', '一次真实迁移的全过程记录'],
  ['公众号排版的最小可用方案', '观察', '新手运营者', '排版工具学不会', '只保留三个必要动作'],
  ['把收藏夹变成知识库', '教程', '入门用户', '收藏从未回看', '每周 30 分钟的整理流程'],
  ['数据录入的防错习惯', '观察', '单人创作者', '手动录入容易错', '来源、时间、口径三件事'],
];
const statuses = ['writing', 'review', 'ready', 'published', 'draft'];
const topicIds = [];
for (const [title, category, audience, pain, angle] of topics) {
  const id = uuid(); topicIds.push(id);
  db.prepare('INSERT INTO topics VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, title, category, audience, pain, angle, 'manual', null, 70, 'active', now(), now());
}
const articleIds = [];
for (let i = 0; i < 5; i++) {
  const id = uuid(); articleIds.push(id);
  db.prepare('INSERT INTO articles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, topicIds[i], topics[i][0] + '（测试稿 ' + (i + 1) + '）', '模拟摘要 ' + (i + 1), JSON.stringify({type: 'doc', content: [{type: 'paragraph', text: '模拟正文 ' + (i + 1)}]}), '模拟正文 ' + (i + 1), statuses[i], statuses[i] === 'published' ? now() : null, statuses[i] === 'published' ? now() : null, statuses[i] === 'published' ? 'https://example.invalid/test-' + (i + 1) : null, now(), now());
  db.prepare('INSERT INTO article_versions VALUES (?,?,?,?,?,?,?)').run(uuid(), id, 1, JSON.stringify({type: 'doc'}), topics[i][0], '初始版本', now());
  for (const key of ['fact-check', 'title-review', 'compliance']) db.prepare('INSERT INTO review_checks VALUES (?,?,?,?,?)').run(uuid(), id, key, statuses[i] === 'published' ? 1 : 0, statuses[i] === 'published' ? now() : null);
}
db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(uuid(), articleIds[0], topicIds[0], 'image', '测试图 A', null, 'attachments/fixture-a.png', 'fixture', now());
db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(uuid(), articleIds[1], topicIds[1], 'image', '测试图 B', null, 'attachments/fixture-b.png', 'fixture', now());
db.prepare('INSERT INTO metric_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), articleIds[3], now(), 'article', 120, 8, 15, 6, null, '后台手动录入');
db.prepare('INSERT INTO metric_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), null, now(), 'account', 800, null, null, null, 12, '每周账号级');
const runId = uuid();
db.prepare('INSERT INTO ai_runs VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(runId, articleIds[0], topicIds[0], 'polish', 'test-model', 'v1', '原始片段', '建议片段', '{}', 'ok', now());
db.prepare('INSERT INTO ai_suggestions VALUES (?,?,?,?,?,?,?,?,?)').run(uuid(), runId, articleIds[0], null, '原始片段', '建议片段', '更简洁', 'pending', null);
db.close();
console.log(JSON.stringify({ok: true, root, schema: 2, articles: 5, attachments: ['attachments/fixture-a.png', 'attachments/fixture-b.png']}));
