// 生成“程序-only”变体发布目录：复制 win-unpacked，把 app.asar 内 app-version.json 的 appVersion 改为目标版本。
// 采用等长字节替换：不改动 asar 头部与偏移，app.asar.unpacked 原样保留（原生模块可加载）。
// 目标版本必须与源版本字符串等长（如 0.2.0 -> 0.2.1）。用法：
//   node tests/fixtures/make-release-variant.mjs --source <win-unpacked> --out <目录> --version 0.2.1
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const source = arg('--source');
const out = arg('--out');
const version = arg('--version');
if (!source || !out || !version) { console.error('用法：node tests/fixtures/make-release-variant.mjs --source <dir> --out <dir> --version <ver>'); process.exit(2); }

function copyRecursive(from, to) {
  fs.mkdirSync(to, {recursive: true});
  for (const entry of fs.readdirSync(from, {withFileTypes: true})) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyRecursive(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

fs.rmSync(out, {recursive: true, force: true});
copyRecursive(source, out);
const asarPath = path.join(out, 'resources', 'app.asar');
const buffer = fs.readFileSync(asarPath);
const headerBufLength = buffer.readUInt32LE(4);
const jsonLength = buffer.readUInt32LE(12);
const header = JSON.parse(buffer.subarray(16, 16 + jsonLength).toString('utf8'));
const node = header.files['app-version.json'];
if (!node) { console.error('asar 内缺少 app-version.json'); process.exit(1); }
const start = 8 + headerBufLength + parseInt(node.offset, 10);
const end = start + node.size;
const content = buffer.subarray(start, end).toString('utf8');
const match = content.match(/"appVersion"\s*:\s*"([^"]+)"/);
if (!match) { console.error('未找到 appVersion 字段'); process.exit(1); }
if (match[1].length !== version.length) {
  console.error(`等长替换要求源版本与目标版本字符串等长：${match[1]} -> ${version}`);
  process.exit(1);
}
const patched = content.replace(match[0], match[0].replace(`"${match[1]}"`, `"${version}"`));
if (Buffer.byteLength(patched, 'utf8') !== node.size) { console.error('替换后长度发生变化，已中止'); process.exit(1); }
fs.writeFileSync(asarPath, Buffer.concat([buffer.subarray(0, start), Buffer.from(patched, 'utf8'), buffer.subarray(end)]));
console.log(JSON.stringify({ok: true, out, version, fromVersion: match[1], patchedBytes: Buffer.byteLength(patched, 'utf8')}));
