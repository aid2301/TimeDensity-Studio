import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';import {safeStorage} from 'electron';
import {SyncStore} from './sync-store';import {assertNoLinks} from './paths';
import {SYNC_PROTOCOL,MAX_SYNC_BYTES,MAX_BLOB_BYTES,record,integer,object,text,uuid,equal,type SyncConfig,type SyncStatus,type SyncOperation,type SyncRecord,type SyncPayload} from '../../../packages/contracts/sync';
export function syncUrl(value:unknown,allowHttpLan:boolean):string{
 const raw=text(value,2048).trim();const url=new URL(raw);
 if(url.username||url.password||url.search||url.hash||!['https:','http:'].includes(url.protocol))throw Error('请填写不含账号、参数的同步服务地址');
 if(url.protocol==='http:'&&!allowHttpLan&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('公网同步请使用HTTPS；可信局域网HTTP需要单独勾选');
 return url.href.replace(/\/+$/,'');
}
export class SyncEngine {
 private running:Promise<SyncStatus>|null=null;private stopped=false;private controller=new AbortController();
 private debounce:ReturnType<typeof setTimeout>|null=null;private interval:ReturnType<typeof setInterval>|null=null;
 constructor(public store:SyncStore,private changed:()=>void=()=>{},private autoSchedule=true){}
 private tokenFile(){const file=path.join(this.store.dataDir,'settings','sync-session.bin');assertNoLinks(file);return file;}
 private readToken(){if(!fs.existsSync(this.tokenFile()))throw Error('请先登录同步账号');try{return safeStorage.decryptString(fs.readFileSync(this.tokenFile()));}catch{throw Error('登录凭据无法解密，请重新登录');}}
 config():SyncConfig{const c=this.store.state<any>('config',{});return {url:c.url||'',loggedIn:fs.existsSync(this.tokenFile()),username:c.rememberAccount?c.username||'':'',rememberAccount:c.rememberAccount!==false,activeAccount:c.activeAccount||'',enabled:!!c.enabled,allowHttpLan:!!c.allowHttpLan,deviceName:os.hostname()};}
 status():SyncStatus{return {config:this.config(),busy:!!this.running,lastSuccess:this.store.state('lastSuccess',null),error:this.store.state('error',''),pendingUploads:Number((this.store.db.prepare('SELECT COUNT(*) n FROM sync_dirty').get() as any).n),pendingDownloads:Number((this.store.db.prepare('SELECT COUNT(*) n FROM sync_incoming').get() as any).n),conflicts:Number((this.store.db.prepare('SELECT COUNT(*) n FROM sync_conflicts WHERE resolved_at IS NULL').get() as any).n)};}
 private checkIdentity(hello:any){if(hello.protocol!==SYNC_PROTOCOL)throw Error('同步服务协议版本不兼容');uuid(hello.spaceId);uuid(hello.deviceId);const pinned=this.store.state<string|null>('spaceId',null);if(pinned&&pinned!==hello.spaceId)throw Error('此数据目录已绑定另一个同步账号，请使用独立数据目录');const device=this.store.state<string|null>('deviceId',null);if(device&&device!==hello.deviceId)throw Error('当前登录设备与本机绑定记录不一致');}
 private async request(endpoint:string,init:RequestInit={},options?:{url:string;token?:string;limit?:number}){
  if(this.stopped)throw Error('同步服务正在退出');const config=this.config();const base=options?.url??config.url;if(!base)throw Error('请先登录同步账号');
  const token=options?options.token:this.readToken();
  const response=await fetch(base+endpoint,{...init,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(init.headers||{})},redirect:'error',signal:AbortSignal.any([this.controller.signal,AbortSignal.timeout(15000)])});
  if(!response.ok){if(response.status===401)throw Error(endpoint==='/v1/auth/login'?'账号或密码不正确，请核对同步服务的登录信息后重试。':'登录已失效或设备已被撤销，请重新登录');if(response.status===429)throw Error('请求过于频繁，请稍后重试');throw Error('同步服务返回HTTP '+response.status);}
  const max=options?.limit??MAX_SYNC_BYTES*2;const reader=response.body?.getReader();const parts:Buffer[]=[];let total=0;
  if(reader){try{while(true){const value=await reader.read();if(value.done)break;total+=value.value.length;if(total>max)throw Error('同步服务响应过大');parts.push(Buffer.from(value.value));}}finally{await reader.cancel().catch(()=>{});}}
  const bytes=Buffer.concat(parts);return endpoint.startsWith('/v1/blobs/')&&(!init.method||init.method==='GET')?bytes:JSON.parse(bytes.toString());
 }
 async login(input:unknown):Promise<SyncStatus>{
  if(this.running)throw Error('请等待当前同步结束');const data=object(input);if(typeof data.rememberAccount!=='boolean'||typeof data.allowHttpLan!=='boolean')throw Error('登录选项无效');
  const url=syncUrl(data.url,data.allowHttpLan),name=text(data.username,64).trim(),password=text(data.password,256);if(!name||!password)throw Error('请填写账号名和密码');
  const installation=this.store.state<string>('installationId',randomUUID());this.store.setState('installationId',installation);
  const hello=await this.request('/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:name,password,deviceId:installation,label:os.hostname()})},{url});
  try{this.checkIdentity(hello);}catch(error){await this.request('/v1/auth/logout',{method:'POST'},{url,token:hello.token}).catch(()=>{});throw error;}
  if(typeof hello.token!=='string'||!/^[A-Za-z0-9_-]{32,512}$/.test(hello.token))throw Error('服务端返回的登录凭据无效');
  if(!safeStorage.isEncryptionAvailable())throw Error('系统凭据加密不可用，无法保存登录状态');
  const file=this.tokenFile();fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.partial';fs.writeFileSync(temp,safeStorage.encryptString(hello.token));fs.renameSync(temp,file);
  this.store.setState('spaceId',hello.spaceId);this.store.setState('deviceId',hello.deviceId);
  this.store.setState('config',{url,username:data.rememberAccount?hello.username:'',activeAccount:hello.username,rememberAccount:data.rememberAccount,allowHttpLan:data.allowHttpLan,enabled:false});this.store.setState('error','');this.changed();return this.status();
 }
 async logout(){this.controller.abort();await this.running?.catch(()=>{});this.controller=new AbortController();await this.request('/v1/auth/logout',{method:'POST'}).catch(()=>{});const c=this.store.state<any>('config',{});this.store.setState('config',{...c,enabled:false,activeAccount:''});if(fs.existsSync(this.tokenFile()))fs.unlinkSync(this.tokenFile());this.store.setState('error','');this.changed();return this.status();}
 async test(){try{const hello=await this.request('/v1/hello');this.checkIdentity(hello);return {ok:true,message:'连接正常，已验证账号与设备'};}catch(error){return {ok:false,message:this.errorMessage(error)};}}
 async enable(value:unknown){if(typeof value!=='boolean')throw Error('同步开关无效');if(value){const hello=await this.request('/v1/hello');this.checkIdentity(hello);}const c=this.store.state<any>('config',{});this.store.setState('config',{...c,enabled:value});if(value)this.schedule();else{this.controller.abort();await this.running?.catch(()=>{});this.controller=new AbortController();this.store.setState('error','');}this.changed();return this.status();}
 start(){this.interval=setInterval(()=>this.schedule(),30000);this.interval.unref();if(this.config().enabled)this.schedule();}
 schedule(){if(!this.autoSchedule||this.stopped||!this.config().enabled||this.debounce)return;this.debounce=setTimeout(()=>{this.debounce=null;void this.run();},2000);this.debounce.unref();}
 async stop(){this.stopped=true;if(this.debounce)clearTimeout(this.debounce);if(this.interval)clearInterval(this.interval);this.controller.abort();await this.running?.catch(()=>{});}
 private errorMessage(error:unknown){if(error instanceof TypeError||error instanceof Error&&['AbortError','TimeoutError'].includes(error.name))return '无法连接同步服务，请检查网络、地址和HTTPS配置';return error instanceof Error?error.message.slice(0,200):'同步失败，请重试';}
 async run():Promise<SyncStatus>{
  if(this.debounce){clearTimeout(this.debounce);this.debounce=null;}
  if(this.running)return this.running;if(this.stopped||!this.config().enabled)return this.status();
  this.running=this.exchange().then(()=>{if(!this.stopped){this.store.setState('error','');this.store.setState('lastSuccess',new Date().toISOString());}}).catch(error=>{if(!this.stopped)this.store.setState('error',this.errorMessage(error));}).then(()=>{this.running=null;if(!this.stopped){this.changed();if(!this.store.state('error','')&&this.store.dirty().length)this.schedule();}return this.status();});this.changed();return this.running;
 }
 private files(payload:SyncPayload):{hash:string;size:number;extension:string}[]{return payload?.materials?Object.values(payload.materials as object).map((m:any)=>m.file).filter(Boolean):[];}
 private async upload(op:SyncOperation){
  for(const file of this.files(op.payload)){if(!this.store.hasBlob(file.hash,file.size))throw Error('待上传素材缓存缺失，请重新选择素材');await this.request('/v1/blobs/'+file.hash,{method:'PUT',body:new Uint8Array(fs.readFileSync(this.store.blobPath(file.hash)))});}
  const response=object(await this.request('/v1/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(op)}));const incoming=record(response.record);
  if(incoming.kind!==op.kind||incoming.id!==op.id)throw Error('同步服务返回了不匹配的记录');
  if(response.accepted===true){if(incoming.revision!==op.baseRevision+1||!equal(incoming.payload,op.payload))throw Error('同步确认内容不匹配');this.store.acknowledge(op,incoming);}
  else if(response.accepted===false){if(incoming.revision<op.baseRevision)throw Error('服务器数据版本落后，请先检查服务端备份恢复情况');await this.download(incoming);this.store.db.prepare('DELETE FROM sync_outbox WHERE operation_id=?').run(op.operationId);this.store.receive(incoming);}else throw Error('同步服务确认格式无效');
 }
 private async download(incoming:SyncRecord){for(const file of this.files(incoming.payload))if(!this.store.hasBlob(file.hash,file.size)){const bytes=await this.request('/v1/blobs/'+file.hash,{}, {url:this.config().url,token:this.readToken(),limit:MAX_BLOB_BYTES});if(!Buffer.isBuffer(bytes)||bytes.length!==file.size)throw Error('下载素材大小不匹配');this.store.putBlob(file.hash,bytes);}}
 private async pull(){let pages=0;while(true){if(++pages>10000)throw Error('同步记录过多，请稍后继续');const cursor=this.store.state<number>('cursor',0);const response=object(await this.request('/v1/changes?after='+cursor));if(!Array.isArray(response.changes)||typeof response.more!=='boolean')throw Error('同步列表格式无效');let next=cursor;
   for(const item of response.changes){const incoming=record(item);if(incoming.seq<=next)throw Error('同步记录顺序无效');await this.download(incoming);this.store.db.transaction(()=>{this.store.receive(incoming);this.store.setState('cursor',incoming.seq);})();next=incoming.seq;}
   if(integer(response.cursor)!==next)throw Error('同步游标不匹配');if(!response.more)break;if(next===cursor)throw Error('同步列表没有前进');
  }}
 private async exchange(){
  const hello=await this.request('/v1/hello');this.checkIdentity(hello);
  for(const row of this.store.outbox())await this.upload(this.store.operation(row));
  await this.pull();this.store.applyPending();
  for(const dirty of this.store.dirty()){if(this.stopped)return;const op=this.store.makeOperation(dirty.kind,dirty.entity_id,dirty.version);if(op)await this.upload(op);}
  await this.pull();this.store.applyPending();
 }
 editing(id:string|null){this.store.editing=null;this.store.applyPending();this.store.editing=id;this.changed();this.schedule();}
 async resolve(key:string,choice:'local'|'remote'|'both'){if(this.running)throw Error('请等待同步结束后处理冲突');this.store.resolve(key,choice);this.changed();this.schedule();return this.status();}
}
