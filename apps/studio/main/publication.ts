import {safeStorage} from 'electron';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {documentStamp} from '../../../packages/contracts/writing';
import type {Article} from '../../../packages/contracts';
import type {WechatSettings,WechatSettingsInput,PublicationResult} from '../../../packages/contracts/publication';
import {ArticleRepository} from './repositories';
import {assertNoLinks} from './paths';
import {type PublicationTheme} from '../../../packages/contracts/publication';
import {applyPublicationTheme} from './publication-theme';
import {LayoutRepository} from './layout';

interface Built {ok:boolean;html:string;cover:string;warnings:string[];data:Record<string,any>;error?:string}
interface Job {theme?:PublicationTheme;articleId:string;stamp:string;data:Record<string,any>;html:string;cover:string;createdAt:string}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const escaped=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export const fragment=(html:string)=>html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1]??html;
function inline(node:any):string {
  if(node.type==='hardBreak')return '\n';
  if(node.type==='text'){const text=node.text??'';if(node.marks?.some((m:any)=>m.type==='code'))return '`'+text+'`';return node.marks?.some((m:any)=>m.type==='bold')?'**'+text+'**':text;}
  return (node.content??[]).map(inline).join('');
}
export function articleToEditorial(article:Article):Record<string,any> {
  const nodes=JSON.parse(article.contentJson??'{"content":[]}').content??[];
  const data:Record<string,any>={title:article.title,title_lines:[article.title],kicker:'WECHAT · LONGFORM',deck:'',lead:article.summary??'',digest:article.summary??'',intro:[],sections:[],cover:{title_lines:[]}};

  let section:any=null;
  const add=(block:any)=>{if(!section){if(block.type==='paragraph')data.intro.push(block.text);else{section={title:'正文',blocks:[]};data.sections.push(section);section.blocks.push(block);}}else section.blocks.push(block);};
  for(const node of nodes){
    const text=inline(node);
    if((node.type==='heading'&&Number(node.attrs?.level??2)<=2)||(/^#{1,2}\s+/.test(text))||(/^[一二三四五六七八九十]+、/.test(text)&&text.length<60)){section={title:text.replace(/^#{1,2}\s+/,''),blocks:[]};data.sections.push(section);}
    else if(node.type==='heading'||/^###\s+/.test(text))add({type:'subhead',title:text.replace(/^###\s+/,'')});
    else if(node.type==='bulletList'||node.type==='orderedList')add({type:node.type==='bulletList'?'list':'numbered',items:(node.content??[]).map(inline)});
    else if(node.type==='blockquote')add({type:'quote',text});
    else if(text.trim())add({type:'paragraph',text});
  }
  data.sections=data.sections.filter((s:any)=>s.blocks.length>0);
  const last=data.sections.at(-1);
  if(last&&/写在最后|结尾|结语|总结/.test(last.title)&&last.blocks.every((b:any)=>['paragraph','quote'].includes(b.type))){data.closing={title:last.title.replace(/^[一二三四五六七八九十]+、/,''),eyebrow:'写在最后 / EPILOGUE',paragraphs:last.blocks.filter((b:any)=>b.type==='paragraph').map((b:any)=>b.text),quote:last.blocks.filter((b:any)=>b.type==='quote').map((b:any)=>b.text).join('\n')};data.sections.pop();}
  else if(last&&last.blocks.length>1&&last.blocks.at(-1).type==='paragraph'&&last.blocks.at(-1).text.length<=180){const ending=last.blocks.pop();data.closing={title:'写在最后',eyebrow:'写在最后 / EPILOGUE',paragraphs:[ending.text]};}

  return data;
}
export class PublicationService {
  private cache=new Map<string,Built>();
  private busy=new Set<string>();
  private token:{value:string;expires:number}|null=null;
  constructor(private db:Database.Database,private dataDir:string,private worker:string,private transport:typeof fetch=fetch){}
  private pref(key:string):any {const row=this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get(key) as {value_json:string}|undefined;return row?JSON.parse(row.value_json):null;}
  private setPref(key:string,value:unknown){this.db.prepare('INSERT INTO app_preferences VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(value),new Date().toISOString());}
  settings():WechatSettings {return {...(this.pref('wechat.settings')??{appId:'',author:''}),hasSecret:fs.existsSync(path.join(this.dataDir,'settings/wechat.bin'))};}
  saveSettings(value:WechatSettingsInput):WechatSettings {
    if(!value||!/^wx[a-zA-Z0-9]{16}$/.test(value.appId)||typeof value.author!=='string'||value.author.length>32)throw new Error('请填写有效AppID和不超过32字的作者');
    const old=this.settings();
    if(old.appId&&old.appId!==value.appId&&!value.secret)throw new Error('更换AppID时请同时填写AppSecret');
    if(value.secret){if(!/^[a-zA-Z0-9]{32}$/.test(value.secret))throw new Error('AppSecret格式无效');if(!safeStorage.isEncryptionAvailable())throw new Error('Windows凭据加密不可用');const file=path.join(this.dataDir,'settings/wechat.bin');assertNoLinks(file);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,safeStorage.encryptString(value.secret));}
    this.setPref('wechat.settings',{appId:value.appId,author:value.author.trim()});this.token=null;return this.settings();
  }
  importEnv(file:string):WechatSettings {
    assertNoLinks(file);if(fs.statSync(file).size>32768)throw new Error('凭据文件过大');
    const values:Record<string,string>={};for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){const match=line.trim().match(/^([A-Za-z_]+)\s*=\s*(.*?)\s*$/);if(match)values[match[1].toUpperCase()]=match[2].replace(/^['"]|['"]$/g,'');}
    return this.saveSettings({appId:values.WECHAT_APPID??values.APPID??values.APP_ID??'',secret:values.WECHAT_APPSECRET??values.APPSECRET??values.APP_SECRET??'',author:values.WECHAT_AUTHOR??''});
  }
  source(article:Article){const saved=this.pref('article.publication:'+article.id);return {json:JSON.stringify(saved?.data??articleToEditorial(article),null,2),stale:!!saved&&saved.stamp!==documentStamp(article),theme:new LayoutRepository(this.db).get(article.id)};}
  async build(data:unknown,sample=false):Promise<Built>{
    const key=hash(JSON.stringify({data,sample}));const cached=this.cache.get(key);if(cached)return cached;
    const result=await new Promise<Built>((resolve,reject)=>{
      const child=spawn(this.worker,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});let output=Buffer.alloc(0);const timer=setTimeout(()=>{child.kill();reject(new Error('本地模板生成超时'));},60000);
      child.on('error',()=>{clearTimeout(timer);reject(new Error('本地模板组件无法启动，请重新安装软件'));});
      child.stdout.on('data',(bytes:Buffer)=>{output=Buffer.concat([output,bytes]);if(output.length>24*1024*1024){child.kill();clearTimeout(timer);reject(new Error('模板输出过大'));}});
      child.on('close',()=>{clearTimeout(timer);try{const result=JSON.parse(output.toString('utf8')) as Built;if(!result.ok)reject(new Error(result.error??'模板生成失败'));else resolve(result);}catch{reject(new Error('本地模板组件返回无效结果'));}});
      child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({data,sample}));
    });
    this.cache.set(key,result);while(this.cache.size>12)this.cache.delete(this.cache.keys().next().value!);return result;
  }
  async themedBuild(data:unknown,sample:boolean,theme:PublicationTheme):Promise<Built>{
    const built=await this.build(data,sample);
    if(theme==='minimal-editorial-v1')return built;
    return {...built,html:applyPublicationTheme(built.html,theme)};
  }
  async layout(article:Article){const source=this.source(article);if(source.stale)throw new Error('正文已修改，请打开发布套件，从当前正文重新生成发布稿');return this.themedBuild(JSON.parse(source.json),false,source.theme);}
  private dir(jobId:string){if(!/^[0-9a-f-]{36}$/.test(jobId))throw new Error('发布任务不存在');const dir=path.join(this.dataDir,'drafts/publications',jobId);assertNoLinks(dir);return dir;}
  async prepare(article:Article,json:string,theme:PublicationTheme='minimal-editorial-v1'){
    if(typeof json!=='string'||json.length>2000000)throw new Error('发布稿过大');const data=JSON.parse(json);const built=await this.themedBuild(data,false,theme);const jobId=randomUUID(),dir=this.dir(jobId);fs.mkdirSync(dir,{recursive:true});
    const job:Job={theme,articleId:article.id,stamp:documentStamp(article),data:built.data,html:built.html,cover:built.cover,createdAt:new Date().toISOString()};
    fs.writeFileSync(path.join(dir,'article.json'),JSON.stringify(built.data,null,2));fs.writeFileSync(path.join(dir,'article.html'),built.html);fs.writeFileSync(path.join(dir,'cover.png'),Buffer.from(built.cover,'base64'));fs.writeFileSync(path.join(dir,'job.json'),JSON.stringify(job));
    this.db.transaction(()=>{this.setPref('article.publication:'+article.id,{stamp:job.stamp,data:built.data});new LayoutRepository(this.db).set(article.id,theme);})();return {jobId,built};
  }
  readJob(jobId:string):Job {try{return JSON.parse(fs.readFileSync(path.join(this.dir(jobId),'job.json'),'utf8'));}catch{throw new Error('发布任务不存在，请重新生成预览');}}
  private async request(endpoint:string,body:any,token?:string):Promise<any>{
    let response:Response;try{response=await this.transport('https://api.weixin.qq.com/cgi-bin/'+endpoint+(token?'?access_token='+encodeURIComponent(token)+(endpoint==='material/add_material'?'&type=image':''):''),{method:'POST',body:body instanceof FormData?body:JSON.stringify(body),headers:body instanceof FormData?undefined:{'Content-Type':'application/json'},signal:AbortSignal.timeout(60000),redirect:'error'});}catch{throw new Error('微信请求超时或网络异常，请核对后台结果');}
    if(!response.ok)throw new Error('微信接口暂不可用（HTTP '+response.status+'）');let result:any;try{result=await response.json();}catch{throw new Error('微信接口返回无效结果');}
    if(result.errcode){const code=Number(result.errcode);const messages:Record<number,string>={40164:'当前出口IP未加入公众号白名单',40001:'公众号凭据或令牌无效',40125:'公众号AppSecret无效',40013:'公众号AppID无效',48001:'当前公众号没有该接口权限，可复制排版内容到后台',45009:'微信接口调用次数已达上限',40007:'封面素材无效'};throw new Error((messages[code]??'微信接口未完成请求')+'（'+code+'）');}return result;
  }
  private async accessToken(){if(this.token&&this.token.expires>Date.now())return this.token.value;const settings=this.settings();if(!settings.hasSecret)throw new Error('请先在系统设置中配置公众号');let secret:string;try{secret=safeStorage.decryptString(fs.readFileSync(path.join(this.dataDir,'settings/wechat.bin')));}catch{throw new Error('公众号凭据无法解密，请重新导入');}const result=await this.request('stable_token',{grant_type:'client_credential',appid:settings.appId,secret,force_refresh:false});if(typeof result.access_token!=='string')throw new Error('微信未返回有效令牌');this.token={value:result.access_token,expires:Date.now()+Math.max(0,Number(result.expires_in??7200)-300)*1000};return result.access_token;}
  async push(jobId:string,retryUnknown=false):Promise<PublicationResult>{
    const job=this.readJob(jobId),article=new ArticleRepository(this.db).get(job.articleId);if(documentStamp(article)!==job.stamp)throw new Error('正文已修改，请重新生成预览后推送');
    const settings=this.settings(),key='wechat.push:'+hash(JSON.stringify({appId:settings.appId,author:settings.author,data:job.data,cover:hash(job.cover),theme:job.theme==='minimal-editorial-v1'?undefined:job.theme}));const previous=this.pref(key);
    if(previous?.status==='success')return {...previous.result,alreadyCreated:true};if(this.busy.has(key))throw new Error('此发布稿正在推送，请勿重复点击');if(['pending','unknown'].includes(previous?.status)&&!retryUnknown)throw new Error('上次草稿提交结果尚未确认，请先核对公众号后台，再选择核对后重试');
    if(Array.from(String(job.data.title??'')).length>64||Array.from(String(job.data.digest??'')).length>120)throw new Error('标题最多64字，摘要最多120字，请修改后重新预览');
    this.busy.add(key);let submitted=false;
    try{
      const token=await this.accessToken();let content=fragment(job.html);
      const images=Array.from(content.matchAll(/src="(data:image\/(?:png|jpeg|gif);base64,[^"]+)"/g));
      for(const match of images){const raw=match[1],mime=raw.slice(5,raw.indexOf(';'));const form=new FormData();form.append('media',new Blob([Buffer.from(raw.slice(raw.indexOf(',')+1),'base64')],{type:mime}),'image.'+(mime==='image/jpeg'?'jpg':mime.slice(6)));const uploaded=await this.request('media/uploadimg',form,token);if(typeof uploaded.url!=='string'||!/^https?:\/\/(?:mmbiz\.)?qpic\.cn\//.test(uploaded.url))throw new Error('正文图片未上传成功');content=content.split(raw).join(escaped(uploaded.url));}
      const cover=new FormData();cover.append('media',new Blob([Buffer.from(job.cover,'base64')],{type:'image/png'}),'cover.png');const uploaded=await this.request('material/add_material',cover,token);if(typeof uploaded.media_id!=='string')throw new Error('微信未返回封面素材ID');
      this.setPref(key,{status:'pending',jobId});submitted=true;
      const result=await this.request('draft/add',{articles:[{article_type:'news',title:job.data.title,author:settings.author,digest:job.data.digest??'',content,thumb_media_id:uploaded.media_id,need_open_comment:1,only_fans_can_comment:0}]},token);
      if(typeof result.media_id!=='string')throw new Error('微信未返回草稿ID，请核对后台');const output={mediaId:result.media_id,draftUrl:'https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&mediaid='+encodeURIComponent(result.media_id)};
      this.setPref(key,{status:'success',result:output,jobId});fs.writeFileSync(path.join(this.dir(jobId),'result.json'),JSON.stringify(output,null,2));return output;
    }catch(error){if(submitted)this.setPref(key,{status:'unknown',jobId});throw error;}finally{this.busy.delete(key);}
  }
}
