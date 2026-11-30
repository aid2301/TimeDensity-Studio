import fs from 'node:fs';import path from 'node:path';import Database from 'better-sqlite3';import {randomUUID} from 'node:crypto';
const root=path.resolve(process.argv[2]||'');if(!root.startsWith(path.resolve('.runtime/tests')+path.sep))throw Error('只允许隔离测试根目录');
const action=process.argv[3]||'state';const db=new Database(path.join(root,'data/db/studio.sqlite'));
if(action==='seed'||action==='add'){
 const id=randomUUID(),now=new Date().toISOString();
 db.prepare('INSERT INTO articles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,null,action==='seed'?'无窗口测试稿':'升级后新增测试稿',null,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'合成正文'}]}]}),'合成正文','draft',null,null,null,now,now);
 if(action==='seed'){fs.mkdirSync(path.join(root,'data/attachments'),{recursive:true});for(const name of ['a.txt','b.txt'])fs.writeFileSync(path.join(root,'data/attachments',name),'fixture:'+name);}
}
const articleCount=db.prepare('SELECT COUNT(*) n FROM articles').get().n;
console.log(JSON.stringify({schema:db.pragma('user_version',{simple:true}),articleCount,integrity:db.pragma('integrity_check',{simple:true}),foreignKeys:db.pragma('foreign_key_check').length,ledger:db.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map(r=>r.id)}));db.close();
