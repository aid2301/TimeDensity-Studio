import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export function assertNoLinks(target: string) {
  let cursor = path.resolve(target);
  while (true) {
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error('不允许数据路径经过符号链接或目录联接：' + cursor);
    const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
}
export function resolveRoot(packaged: boolean, exe: string, developmentRoot: string) {
  if (!packaged) return path.resolve(developmentRoot);
  const release = path.dirname(exe);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(path.basename(release)) || path.basename(path.dirname(release)) !== 'releases' || path.basename(path.dirname(path.dirname(release))) !== 'app') throw new Error('程序不在有效便携版本目录中');
  const root = path.resolve(release, '../../..'); assertNoLinks(root); assertNoLinks(exe); return root;
}
export function initializeDirectories(root: string) {
  assertNoLinks(root);
  const directories = ['data/db','data/attachments','data/drafts','data/exports','data/revisions','data/settings','data/logs','data/chromium','data/cache','data/crashes','data/electron','state/transactions','updates','backups','updater-logs'];
  for (const relative of directories) {
    const full = path.join(root, relative); assertNoLinks(full); fs.mkdirSync(full,{recursive:true});
    const probe = path.join(full, '.write-probe-' + randomUUID());
    try { fs.writeFileSync(probe, '', {flag:'wx'}); } catch { throw new Error('目录不可写，请移动整个便携文件夹到可写位置：' + full); }
    finally { if (fs.existsSync(probe)) fs.unlinkSync(probe); }
  }
  return path.join(root, 'data');
}
