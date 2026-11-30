import type {ArticleStatus} from './index';
export type Json = null | boolean | number | string | Json[] | {[key:string]:Json};
export type SyncPayload = {[key:string]:Json} | null;
export type SyncKind = 'topic' | 'article' | 'positioning';
export interface SyncRecord {kind:SyncKind;id:string;revision:number;payload:SyncPayload;deviceId:string;changedAt:string;seq:number}
export interface SyncOperation {operationId:string;kind:SyncKind;id:string;baseRevision:number;payload:SyncPayload}
export interface SyncConfig {url:string;loggedIn:boolean;username:string;rememberAccount:boolean;activeAccount:string;enabled:boolean;allowHttpLan:boolean;deviceName:string}
export interface SyncStatus {config:SyncConfig;busy:boolean;lastSuccess:string|null;error:string;pendingUploads:number;pendingDownloads:number;conflicts:number}
export interface SyncConflict {key:string;kind:SyncKind;id:string;local:SyncPayload;remote:SyncPayload;deviceId:string;createdAt:string}
export interface SyncApi {
 syncStatus():Promise<SyncStatus>;
 syncLogin(input:{url:string;username:string;password:string;rememberAccount:boolean;allowHttpLan:boolean}):Promise<SyncStatus>;
 syncLogout():Promise<SyncStatus>;
 syncTest():Promise<{ok:boolean;message:string}>;
 syncEnable(enabled:boolean):Promise<SyncStatus>;
 syncNow():Promise<SyncStatus>;
 syncConflicts():Promise<SyncConflict[]>;
 syncResolve(key:string,choice:'local'|'remote'|'both'):Promise<SyncStatus>;
 syncEditing(id:string|null):Promise<void>;
 onSyncChanged(handler:()=>void):()=>void;
}
export const SYNC_PROTOCOL=1;
export const MAX_SYNC_BYTES=16*1024*1024;
export const MAX_BLOB_BYTES=32*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HASH=/^[0-9a-f]{64}$/;
export const CHECKS=['fact-check','title-review','compliance','originality','final-read'] as const;
const statuses:ArticleStatus[]=['draft','outline','writing','review','ready','published','archived'];
export function canonical(value:unknown):string {
 if(value===undefined)return 'null';
 if(value===null||typeof value!=='object')return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical((value as Record<string,unknown>)[key])).join(',')+'}';
}
export const equal=(a:unknown,b:unknown)=>canonical(a)===canonical(b);
export function object(value:unknown):Record<string,any>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>['__proto__','constructor','prototype'].includes(k)))throw Error('同步数据格式无效');
 return value as Record<string,any>;
}
export function text(value:unknown,max=500):string{if(typeof value!=='string'||value.length>max)throw Error('同步文本字段无效');return value;}
export function uuid(value:unknown):string{const v=text(value,36);if(!UUID.test(v))throw Error('同步ID无效');return v;}
export function integer(value:unknown,min=0,max=Number.MAX_SAFE_INTEGER):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw Error('同步数字字段无效');return value;}
const nullable=(v:unknown,max=10000):string|null=>v===null?null:text(v,max);
const date=(v:unknown):string|null=>{if(v===null)return null;const s=text(v,40);if(!Number.isFinite(Date.parse(s)))throw Error('同步日期无效');return s;};
const url=(v:unknown):string|null=>{if(v===null)return null;const s=text(v,10000);const u=new URL(s);if(!['http:','https:'].includes(u.protocol))throw Error('同步链接无效');return s;};
function requiredDate(value:unknown):string{const result=date(value);if(!result)throw Error('缺少创建时刻');return result;}
function document(value:unknown):string|null {if(value===null)return null;const s=text(value,4*1024*1024);const d=object(JSON.parse(s));if(d.type!=='doc'||!Array.isArray(d.content))throw Error('同步正文无效');return s;}
export function entity(kind:unknown,id:unknown):{kind:SyncKind;id:string}{if(!['topic','article','positioning'].includes(String(kind)))throw Error('同步类型无效');return {kind:kind as SyncKind,id:kind==='positioning'?(id==='account'?'account':(()=>{throw Error('同步ID无效');})()):uuid(id)};}
export function validatePayload(kind:SyncKind,id:string,value:unknown):SyncPayload{
 if(value===null)return null;
 const v=object(value);
 if(kind==='positioning') {if(typeof v.relatedTrends!=='boolean'||!text(v.audience,500).trim())throw Error('账号定位无效');return {audience:v.audience,relatedTrends:v.relatedTrends};}
 if(kind==='topic'){
  if(!text(v.title).trim()||!['active','converted','archived'].includes(v.status))throw Error('同步选题无效');
  const sources=object(v.sources);if(Object.keys(sources).length>1000)throw Error('选题来源过多');
  const clean:Record<string,Json>={};for(const [key,item] of Object.entries(sources)){uuid(key);const row=object(item);clean[key]={url:url(row.url),title:nullable(row.title),publisher:nullable(row.publisher),publishedAt:date(row.publishedAt),verifiedAt:date(row.verifiedAt),notes:nullable(row.notes,50000)};}
  return {title:v.title,category:nullable(v.category),audience:nullable(v.audience),painPoint:nullable(v.painPoint),angle:nullable(v.angle),sourceType:nullable(v.sourceType),sourceNote:nullable(v.sourceNote,50000),score:v.score===null?null:integer(v.score,0,100),status:v.status,createdAt:requiredDate(v.createdAt),sources:clean};
 }
 if(!text(v.title).trim()||!statuses.includes(v.status))throw Error('同步文章无效');
 if(v.topicId!==null)uuid(v.topicId);
 if(v.archiveStatus!==null&&(!statuses.includes(v.archiveStatus)||v.archiveStatus==='archived'))throw Error('归档状态无效');
 const reviews=object(v.reviews),checks:Record<string,Json>={};for(const key of CHECKS){if(typeof reviews[key]!=='boolean')throw Error('审稿数据无效');checks[key]=reviews[key];}
 if(v.status==='ready'&&!CHECKS.every(k=>checks[k]))throw Error('待发布文章必须完成审稿');
 const materials=object(v.materials),clean:Record<string,Json>={};if(Object.keys(materials).length>5000)throw Error('素材数量过多');
 for(const [key,item] of Object.entries(materials)){
  uuid(key);const m=object(item);if(!['image','document','link'].includes(m.type))throw Error('素材类型无效');
  let file:Json=null;if(m.file!==null){const f=object(m.file);if(!HASH.test(f.hash)||!/^\.(png|jpg|jpeg|gif|webp|txt|md|pdf|docx)$/.test(f.extension))throw Error('素材摘要或扩展名无效');file={hash:f.hash,size:integer(f.size,0,MAX_BLOB_BYTES),extension:f.extension};}
  if((m.type==='link'&&(file!==null||m.sourceUrl===null))||(m.type!=='link'&&file===null))throw Error('素材文件信息不完整');
  clean[key]={type:m.type,title:nullable(m.title),sourceUrl:url(m.sourceUrl),note:nullable(m.note,50000),createdAt:requiredDate(m.createdAt),file};
 }
 let publishedSnapshot:Json=null;if(v.publishedSnapshot!==null){const p=object(v.publishedSnapshot);publishedSnapshot={title:nullable(p.title),contentJson:document(p.contentJson),createdAt:requiredDate(p.createdAt)};}
 const publishedAt=date(v.publishedAt);if(v.status==='published'&&!publishedAt)throw Error('缺少实际发布时刻');
 return {title:v.title,summary:nullable(v.summary,50000),contentJson:document(v.contentJson),topicId:v.topicId,category:nullable(v.category,40),status:v.status,plannedAt:date(v.plannedAt),publishedAt,publishedUrl:url(v.publishedUrl),createdAt:requiredDate(v.createdAt),archiveStatus:v.archiveStatus,reviews:checks,materials:clean,publishedSnapshot};
}
export function record(value:unknown):SyncRecord{const v=object(value),e=entity(v.kind,v.id);return {...e,revision:integer(v.revision,1),payload:validatePayload(e.kind,e.id,v.payload),deviceId:uuid(v.deviceId),changedAt:requiredDate(v.changedAt),seq:integer(v.seq,1)};}
export function operation(value:unknown):SyncOperation{const v=object(value),e=entity(v.kind,v.id);return {...e,operationId:uuid(v.operationId),baseRevision:integer(v.baseRevision),payload:validatePayload(e.kind,e.id,v.payload)};}
// Merge independent fields against their common base. Arrays and body strings are atomic.
export function merge(base:any,local:any,remote:any):{ok:boolean;value:any}{
 if(equal(local,remote))return {ok:true,value:local};if(equal(base,local))return {ok:true,value:remote};if(equal(base,remote))return {ok:true,value:local};
 if(!base||!local||!remote||[base,local,remote].some(x=>typeof x!=='object'||Array.isArray(x)))return {ok:false,value:local};
 const result:Record<string,any>=Object.create(null);
 for(const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){
  const merged=merge(base[key],local[key],remote[key]);if(!merged.ok)return {ok:false,value:local};if(merged.value!==undefined)result[key]=merged.value;
 }
 return {ok:true,value:result};
}
export function mergePayload(kind:SyncKind,base:SyncPayload,local:SyncPayload,remote:SyncPayload):{ok:boolean;value:SyncPayload}{
 const result=merge(base,local,remote);if(!result.ok)return result;
 if(kind==='article'&&base&&local&&remote&&result.value){
  const body=(v:any)=>[v.title,v.summary,v.contentJson];
  const localContent=!equal(body(base),body(local)),remoteContent=!equal(body(base),body(remote));
  if(base.status!=='published'&&((local.status==='published'&&remoteContent)||(remote.status==='published'&&localContent)))return {ok:false,value:local};
  if(!equal(local,base)&&!equal(remote,base)&&(localContent||remoteContent)){
   result.value.reviews=Object.fromEntries(CHECKS.map(key=>[key,false]));if(result.value.status==='ready')result.value.status='review';if(result.value.archiveStatus==='ready')result.value.archiveStatus='review';
  }
 }
 return result;
}
