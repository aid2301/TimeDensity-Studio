import {listPackage} from '@electron/asar';
import fs from 'node:fs';import path from 'node:path';
const root=process.argv[2]; if(!root)throw Error('需要构建目录');
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('包内不允许链接：'+f);if(e.isDirectory()){if(/^(data|backups|logs|updater-logs|\.runtime)$/i.test(e.name))throw Error('包内存在数据目录：'+f);walk(f);}else if(!['snapshot_blob.bin','v8_context_snapshot.bin'].includes(e.name) && (/\.(sqlite(?:-wal|-shm)?|db|key|pem|pfx|bin|log)$/i.test(e.name)||/\.env$/i.test(e.name)||/^\.env/.test(e.name)||/secrets/i.test(e.name)))throw Error('包内存在敏感文件：'+f);}}
walk(root); console.log('PASS: 构建包不含业务数据/凭据/备份目录');

const asarBase = path.join(root, 'app', 'releases');
const releases = fs.existsSync(asarBase) ? fs.readdirSync(asarBase) : [];
if (releases.length !== 1) throw Error('app/releases 下必须且只能有一个版本目录，实际：' + JSON.stringify(releases));
const asar = path.join(asarBase, releases[0], 'resources', 'app.asar');
for (const item of listPackage(asar)) {
 if (/(^|[\\/])(data|backups|logs|updater-logs|\.runtime)([\\/]|$)/i.test(item) || /\.(sqlite(?:-wal|-shm)?|db|key|pem|pfx)$/i.test(item) || /\.env$/i.test(item) || /secrets\.bin/i.test(item) || /[\\/]tests\.cjs$/.test(item)) throw Error('asar 包包含禁止内容：'+item);
}
console.log('PASS: app.asar 内部无数据库、凭据、测试入口或用户数据目录');
