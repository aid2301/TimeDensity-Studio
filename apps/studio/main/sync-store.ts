import Database from 'better-sqlite3';
import fs from 'node:fs';import path from 'node:path';import {randomUUID,createHash} from 'node:crypto';
import {getSchema} from '@tiptap/core';import StarterKit from '@tiptap/starter-kit';
import {ArticleRepository,ArticleVersionRepository,ReviewRepository,plainFromContentJson} from './repositories';
import {assertNoLinks} from './paths';
import {CHECKS,canonical,equal,mergePayload,validatePayload,MAX_BLOB_BYTES,type SyncKind,type SyncPayload,type SyncRecord,type SyncConflict,type SyncOperation} from '../../../packages/contracts/sync';
export const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
export class SyncDependency extends Error{}
export class SyncStore {
 editing:string|null=null;
 constructor(public db:Database.Database,public dataDir:string){}
 state<T>(key:string,fallback:T):T{const row=this.db.prepare('SELECT value_json FROM sync_state WHERE key=?').get(key) as any;return row?JSON.parse(row.value_json):fallback;}
 setState(key:string,value:unknown){this.db.prepare('INSERT INTO sync_state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').run(key,JSON.stringify(value));}
 base(kind:SyncKind,id:string):{revision:number;payload:SyncPayload}{const row=this.db.prepare('SELECT * FROM sync_base WHERE kind=? AND entity_id=?').get(kind,id) as any;return row?{revision:row.revision,payload:JSON.parse(row.payload_json)}:{revision:0,payload:null};}
 setBase(record:SyncRecord){this.db.prepare('INSERT INTO sync_base VALUES(?,?,?,?) ON CONFLICT(kind,entity_id) DO UPDATE SET revision=excluded.revision,payload_json=excluded.payload_json').run(record.kind,record.id,record.revision,canonical(record.payload));}
 mark(kind:SyncKind,id:string){this.db.prepare('INSERT INTO sync_dirty(kind,entity_id) VALUES(?,?) ON CONFLICT(kind,entity_id) DO UPDATE SET version=version+1').run(kind,id);}
 clear(kind:SyncKind,id:string){this.db.prepare('DELETE FROM sync_dirty WHERE kind=? AND entity_id=?').run(kind,id);}
 pref(key:string):any{const row=this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get(key) as any;return row?JSON.parse(row.value_json):null;}
 setPref(key:string,value:unknown){if(value===null)this.db.prepare('DELETE FROM app_preferences WHERE key=?').run(key);else this.db.prepare('INSERT INTO app_preferences VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(value),new Date().toISOString());}
 blobPath(hash:string){if(!/^[0-9a-f]{64}$/.test(hash))throw Error('素材摘要无效');const file=path.join(this.dataDir,'sync','blobs',hash);assertNoLinks(file);return file;}
 putBlob(hash:string,bytes:Buffer){if(bytes.length>MAX_BLOB_BYTES||digest(bytes)!==hash)throw Error('素材校验失败');const file=this.blobPath(hash);fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.partial';try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
 hasBlob(hash:string,size:number){const file=this.blobPath(hash);return fs.existsSync(file)&&fs.statSync(file).size===size&&digest(fs.readFileSync(file))===hash;}
 capture(kind:SyncKind,id:string):SyncPayload{
  if(kind==='positioning')return validatePayload(kind,id,this.pref('account.positioning'));
  if(kind==='topic'){
   const t=this.db.prepare('SELECT * FROM topics WHERE id=?').get(id) as any;if(!t)return null;
   const sources:Record<string,any>={};for(const row of this.db.prepare('SELECT * FROM topic_sources WHERE topic_id=?').all(id) as any[])sources[row.id]={url:row.url,title:row.title,publisher:row.publisher,publishedAt:row.published_at,verifiedAt:row.verified_at,notes:row.notes};
   return validatePayload(kind,id,{title:t.title,category:t.category,audience:t.audience,painPoint:t.pain_point,angle:t.angle,sourceType:t.source_type,sourceNote:t.source_note,score:t.score,status:t.status,createdAt:t.created_at,sources});
  }
  if(!this.db.prepare('SELECT id FROM articles WHERE id=?').get(id))return null;
  const article=new ArticleRepository(this.db).get(id);const {id:_,updatedAt,contentPlain,...fields}=article;
  const reviews=Object.fromEntries(CHECKS.map(key=>[key,false]));for(const r of new ReviewRepository(this.db).list(id))if(CHECKS.includes(r.checkKey as any))reviews[r.checkKey]=!!r.checked;
  const materials:Record<string,any>={};for(const m of this.db.prepare('SELECT * FROM materials WHERE article_id=?').all(id) as any[]){
   let file=null;if(m.relative_file_path){const absolute=path.resolve(this.dataDir,m.relative_file_path);const allowed=path.resolve(this.dataDir,'attachments')+path.sep;if(!absolute.startsWith(allowed))throw Error('素材路径越界');assertNoLinks(absolute);if(!fs.existsSync(absolute))throw Error('素材文件缺失，暂不能同步');if(fs.statSync(absolute).size>MAX_BLOB_BYTES)throw Error('单个同步素材不能超过32MB');const bytes=fs.readFileSync(absolute),hash=digest(bytes);file={hash,size:bytes.length,extension:path.extname(absolute).toLowerCase()};if(!this.hasBlob(hash,bytes.length))this.putBlob(hash,bytes);}
   materials[m.id]={type:m.type,title:m.title,sourceUrl:m.source_url,note:m.note,createdAt:m.created_at,file};
  }
  const published=this.db.prepare("SELECT * FROM article_versions WHERE article_id=? AND reason='发布定稿' ORDER BY created_at DESC,rowid DESC LIMIT 1").get(id) as any;
  return validatePayload(kind,id,{...fields,category:article.category??null,materials,reviews,archiveStatus:this.pref('article.archive-status:'+id),publishedSnapshot:published?{title:published.title,contentJson:published.content_json,createdAt:published.created_at}:null});
 }
 apply(kind:SyncKind,id:string,payload:SyncPayload){
  const value=validatePayload(kind,id,payload) as any;
  if(kind==='article'){for(const json of [value?.contentJson,value?.publishedSnapshot?.contentJson])if(json)getSchema([StarterKit]).nodeFromJSON(JSON.parse(json)).check();}
  if(kind==='article'&&value?.topicId&&!this.db.prepare('SELECT id FROM topics WHERE id=?').get(value.topicId))throw new SyncDependency('关联选题尚未同步');
  this.db.transaction(()=>{
   this.db.prepare('UPDATE sync_control SET applying=1 WHERE singleton=1').run();
   if(kind==='positioning'){this.setPref('account.positioning',value);}
   else if(kind==='topic'){
    if(value===null)this.db.prepare('DELETE FROM topics WHERE id=?').run(id);
    else{
     this.db.prepare('INSERT INTO topics VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,audience=excluded.audience,pain_point=excluded.pain_point,angle=excluded.angle,source_type=excluded.source_type,source_note=excluded.source_note,score=excluded.score,status=excluded.status,updated_at=excluded.updated_at').run(id,value.title,value.category,value.audience,value.painPoint,value.angle,value.sourceType,value.sourceNote,value.score,value.status,value.createdAt,new Date().toISOString());
     this.db.prepare('DELETE FROM topic_sources WHERE topic_id=?').run(id);
     for(const [sourceId,row] of Object.entries(value.sources) as [string,any][]){const old=this.db.prepare('SELECT topic_id FROM topic_sources WHERE id=?').get(sourceId) as any;if(old&&old.topic_id!==id)throw Error('选题来源ID冲突');this.db.prepare('INSERT INTO topic_sources VALUES(?,?,?,?,?,?,?,?)').run(sourceId,id,row.url,row.title,row.publisher,row.publishedAt,row.verifiedAt,row.notes);}
    }
   }else{
    const old=this.db.prepare('SELECT * FROM articles WHERE id=?').get(id) as any;
    if(value===null){this.db.prepare('DELETE FROM articles WHERE id=?').run(id);for(const prefix of ['article.category:','article.archive-status:','article.publication:','article.save-count:','article.layout.','article.calendar-alias:'])this.setPref(prefix+id,null);}
    else{
     const versions=new ArticleVersionRepository(this.db);
     const changed=!!old&&(old.content_json!==value.contentJson||old.title!==value.title||old.summary!==value.summary);
     if(changed)versions.create(id,old.content_json,old.title,'接收同步前快照');
     this.db.prepare('INSERT INTO articles VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET topic_id=excluded.topic_id,title=excluded.title,summary=excluded.summary,content_json=excluded.content_json,content_plain=excluded.content_plain,status=excluded.status,planned_at=excluded.planned_at,published_at=excluded.published_at,published_url=excluded.published_url,updated_at=excluded.updated_at').run(id,value.topicId,value.title,value.summary,value.contentJson,value.contentJson?plainFromContentJson(value.contentJson):null,value.status,value.plannedAt,value.publishedAt,value.publishedUrl,value.createdAt,new Date().toISOString());
     this.setPref('article.category:'+id,value.category);this.setPref('article.archive-status:'+id,value.archiveStatus);
     // A publication draft is derived from the body and must be regenerated after a remote body change.
     if(changed)this.setPref('article.publication:'+id,null);
     for(const row of this.db.prepare('SELECT id FROM materials WHERE article_id=?').all(id) as any[])if(!Object.hasOwn(value.materials,row.id))this.db.prepare('DELETE FROM materials WHERE id=?').run(row.id);
     for(const [materialId,m] of Object.entries(value.materials) as [string,any][]){
      const existing=this.db.prepare('SELECT article_id FROM materials WHERE id=?').get(materialId) as any;if(existing&&existing.article_id!==id)throw Error('素材ID冲突');
      let relative:string|null=null;if(m.file){if(!this.hasBlob(m.file.hash,m.file.size))throw new SyncDependency('素材文件尚未到达');relative=path.join('attachments','synced',m.file.hash+m.file.extension);const destination=path.resolve(this.dataDir,relative);assertNoLinks(destination);fs.mkdirSync(path.dirname(destination),{recursive:true});if(!fs.existsSync(destination)||digest(fs.readFileSync(destination))!==m.file.hash){const temp=destination+'.'+randomUUID()+'.partial';fs.copyFileSync(this.blobPath(m.file.hash),temp,fs.constants.COPYFILE_EXCL);fs.renameSync(temp,destination);}}
      this.db.prepare('INSERT INTO materials VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,title=excluded.title,source_url=excluded.source_url,relative_file_path=excluded.relative_file_path,note=excluded.note').run(materialId,id,null,m.type,m.title,m.sourceUrl,relative,m.note,m.createdAt);
     }
     for(const key of CHECKS)new ReviewRepository(this.db).set(id,key,value.reviews[key]);
     if(!old||changed)versions.create(id,value.contentJson,value.title,'同步导入');
     const p=value.publishedSnapshot;if(p&&!this.db.prepare("SELECT id FROM article_versions WHERE article_id=? AND reason='发布定稿' AND content_json IS ? AND title IS ? AND created_at=?").get(id,p.contentJson,p.title,p.createdAt))this.db.prepare('INSERT INTO article_versions VALUES(?,?,?,?,?,?,?)').run(randomUUID(),id,versions.countFor(id)+1,p.contentJson,p.title,'发布定稿',p.createdAt);
    }
   }
   this.db.prepare('UPDATE sync_control SET applying=0 WHERE singleton=1').run();
  })();
 }
 conflicts():SyncConflict[]{return (this.db.prepare('SELECT * FROM sync_conflicts WHERE resolved_at IS NULL ORDER BY created_at').all() as any[]).map(r=>({key:r.key,kind:r.kind,id:r.entity_id,local:(()=>{try{return this.capture(r.kind,r.entity_id);}catch{return JSON.parse(r.local_json);}})(),remote:JSON.parse(r.remote_json),deviceId:r.device_id,createdAt:r.created_at}));}
 stage(record:SyncRecord){const old=this.db.prepare('SELECT record_json FROM sync_incoming WHERE kind=? AND entity_id=?').get(record.kind,record.id) as any;if(!old||JSON.parse(old.record_json).revision<record.revision)this.db.prepare('INSERT INTO sync_incoming VALUES(?,?,?) ON CONFLICT(kind,entity_id) DO UPDATE SET record_json=excluded.record_json').run(record.kind,record.id,JSON.stringify(record));}
 receive(record:SyncRecord):boolean{
  const {kind,id}=record,base=this.base(kind,id);if(record.revision<=base.revision){this.db.prepare('DELETE FROM sync_incoming WHERE kind=? AND entity_id=?').run(kind,id);return true;}
  if(kind==='article'&&id===this.editing){this.stage(record);return false;}
  const local=this.capture(kind,id);
  const conflict=this.db.prepare('SELECT * FROM sync_conflicts WHERE kind=? AND entity_id=? AND resolved_at IS NULL').get(kind,id) as any;
  if(conflict&&record.revision<=conflict.remote_revision){this.db.prepare('DELETE FROM sync_incoming WHERE kind=? AND entity_id=?').run(kind,id);return true;}
  const merged=conflict?{ok:false,value:local}:mergePayload(kind,base.payload,local,record.payload);
  if(!merged.ok){
   this.db.prepare('INSERT INTO sync_conflicts VALUES(?,?,?,?,?,?,?,?,NULL) ON CONFLICT(kind,entity_id) DO UPDATE SET local_json=excluded.local_json,remote_json=excluded.remote_json,remote_revision=excluded.remote_revision,device_id=excluded.device_id,created_at=excluded.created_at,resolved_at=NULL').run(randomUUID(),kind,id,canonical(local),canonical(record.payload),record.revision,record.deviceId,new Date().toISOString());
   this.db.prepare('DELETE FROM sync_incoming WHERE kind=? AND entity_id=?').run(kind,id);return true;
  }
  try{
   this.db.transaction(()=>{
    if(!equal(local,merged.value))this.apply(kind,id,merged.value);
    this.setBase(record);this.db.prepare('DELETE FROM sync_incoming WHERE kind=? AND entity_id=?').run(kind,id);
    if(equal(merged.value,record.payload))this.clear(kind,id);else this.mark(kind,id);
   })();return true;
  }catch(error){if(error instanceof SyncDependency){this.stage(record);return false;}throw error;}
 }
 applyPending(){let progress=true;while(progress){progress=false;for(const row of this.db.prepare("SELECT record_json FROM sync_incoming ORDER BY CASE kind WHEN 'topic' THEN 0 WHEN 'article' THEN 1 ELSE 2 END").all() as any[]){if(this.receive(JSON.parse(row.record_json)))progress=true;}}}
 dirty(){return this.db.prepare("SELECT d.* FROM sync_dirty d WHERE NOT EXISTS(SELECT 1 FROM sync_conflicts c WHERE c.kind=d.kind AND c.entity_id=d.entity_id AND resolved_at IS NULL) AND NOT EXISTS(SELECT 1 FROM sync_incoming i WHERE i.kind=d.kind AND i.entity_id=d.entity_id) ORDER BY CASE d.kind WHEN 'topic' THEN 0 WHEN 'article' THEN 1 ELSE 2 END").all() as {kind:SyncKind;entity_id:string;version:number}[];}
 outbox(){return this.db.prepare("SELECT * FROM sync_outbox ORDER BY CASE kind WHEN 'topic' THEN 0 WHEN 'article' THEN 1 ELSE 2 END").all() as any[];}
 makeOperation(kind:SyncKind,id:string,version:number):SyncOperation|null{
  const payload=this.capture(kind,id),base=this.base(kind,id);if(equal(payload,base.payload)){this.clear(kind,id);return null;}
  const op={operationId:randomUUID(),kind,id,baseRevision:base.revision,payload};
  this.db.prepare('INSERT INTO sync_outbox VALUES(?,?,?,?,?,?)').run(kind,id,op.operationId,op.baseRevision,canonical(payload),version);return op;
 }
 operation(row:any):SyncOperation{return {operationId:row.operation_id,kind:row.kind,id:row.entity_id,baseRevision:row.base_revision,payload:JSON.parse(row.payload_json)};}
 acknowledge(op:SyncOperation,record:SyncRecord){this.db.transaction(()=>{
  const row=this.db.prepare('SELECT dirty_version FROM sync_outbox WHERE operation_id=?').get(op.operationId) as any;
  this.setBase(record);this.db.prepare('DELETE FROM sync_outbox WHERE operation_id=?').run(op.operationId);
  const dirty=this.db.prepare('SELECT version FROM sync_dirty WHERE kind=? AND entity_id=?').get(op.kind,op.id) as any;
  if(row&&dirty?.version===row.dirty_version&&equal(this.capture(op.kind,op.id),op.payload))this.clear(op.kind,op.id);else if(!dirty)this.mark(op.kind,op.id);
 })();}
 resolve(key:string,choice:'local'|'remote'|'both'){
  const row=this.db.prepare('SELECT * FROM sync_conflicts WHERE key=? AND resolved_at IS NULL').get(key) as any;if(!row)throw Error('冲突记录不存在或已处理');
  if(row.kind==='article'&&row.entity_id===this.editing)throw Error('请先离开这篇文章的编辑界面');
  const current=this.capture(row.kind,row.entity_id),remote=JSON.parse(row.remote_json) as SyncPayload;
  if(choice==='both'&&row.kind!=='article')throw Error('只有文章可以保留为两份');
  this.db.transaction(()=>{
   if(row.kind==='article'){
    const losing=(choice==='local'?remote:current) as any;
    if(losing&&!equal(current,remote)){
     const copy={...losing,title:String(losing.title).slice(0,460)+'（同步冲突副本）',status:'draft',archiveStatus:null,publishedAt:null,publishedUrl:null,publishedSnapshot:null,createdAt:new Date().toISOString(),reviews:Object.fromEntries(CHECKS.map(k=>[k,false])),materials:Object.fromEntries(Object.values(losing.materials).map(m=>[randomUUID(),m]))};
     const id=randomUUID();this.apply('article',id,copy);this.mark('article',id);
    }
   }
   const chosen=choice==='local'?current:remote;this.apply(row.kind,row.entity_id,chosen);
   this.setBase({kind:row.kind,id:row.entity_id,revision:row.remote_revision,payload:remote,deviceId:row.device_id,changedAt:row.created_at,seq:1});
   this.db.prepare('UPDATE sync_conflicts SET local_json=?,resolved_at=? WHERE key=?').run(canonical(current),new Date().toISOString(),key);
   this.db.prepare('DELETE FROM sync_incoming WHERE kind=? AND entity_id=?').run(row.kind,row.entity_id);
   if(equal(chosen,remote))this.clear(row.kind,row.entity_id);else this.mark(row.kind,row.entity_id);
  })();
 }
}
