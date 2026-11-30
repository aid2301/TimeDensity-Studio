import {LayoutRepository} from '../apps/studio/main/layout';
import {ARTICLE_LAYOUTS} from '../packages/contracts/layouts';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {openDatabase} from '../apps/studio/main/database';
import {PublicationService,articleToEditorial} from '../apps/studio/main/publication';
import {ArticleRepository} from '../apps/studio/main/repositories';
import {initializeDirectories} from '../apps/studio/main/paths';
export async function runPublicationTests(){
 const root=path.resolve('.runtime/tests/publication-'+Date.now());const data=initializeDirectories(root);const db=openDatabase(path.join(data,'db/studio.sqlite'),path.resolve('migrations'));
 try{
 const calls:string[]=[];let simulateTimeout=false;const transport=(async(url:any,options:any)=>{assert.equal(new URL(url).hostname,'api.weixin.qq.com');const endpoint=new URL(url).pathname;calls.push(endpoint);if(endpoint.endsWith('/stable_token'))return Response.json({access_token:'mock-token',expires_in:7200});if(endpoint.endsWith('/material/add_material'))return Response.json({media_id:'mock-cover'});if(endpoint.endsWith('/media/uploadimg'))return Response.json({url:'https://mmbiz.qpic.cn/mock.png'});if(endpoint.endsWith('/draft/add')){const body=JSON.parse(options.body);assert.equal(body.articles[0].thumb_media_id,'mock-cover');assert(body.articles[0].content.includes('font-family:'));assert(!body.articles[0].content.includes('<script'));if(simulateTimeout)throw new Error('sensitive upstream diagnostics');return Response.json({media_id:'mock-draft'});}throw Error('Unexpected endpoint');}) as typeof fetch;
 const service=new PublicationService(db,data,path.resolve('.runtime/publish-worker/EditorialBuilder.exe'),transport);const articles=new ArticleRepository(db);
 const sample=await service.build(null,true);assert.equal(sample.html,fs.readFileSync('assets/publish-suite/article.html','utf8').replace(/\r\n/g,'\n'));assert.equal(sample.cover,fs.readFileSync('assets/publish-suite/cover.png').toString('base64'));assert.equal(calls.length,0);
 const a=articles.create({title:'草稿推送回归',summary:'摘要'});articles.saveContent(a.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'正文 <script>不执行</script>',marks:[{type:'bold'}]}]}]}));
 assert.equal(ARTICLE_LAYOUTS.length,7);assert.equal(new LayoutRepository(db).get(a.id),'minimal-editorial-v1');for(const theme of ['minimal','collage','natural','case-study','festival']){db.prepare('INSERT OR REPLACE INTO app_preferences VALUES (?,?,?)').run('article.layout.'+a.id,JSON.stringify(theme),new Date().toISOString());assert.equal(new LayoutRepository(db).get(a.id),'minimal-editorial-v1');assert.throws(()=>new LayoutRepository(db).set(a.id,theme));}
 const adapted=articleToEditorial(articles.get(a.id));assert(adapted.intro[0].includes('**'));const source=JSON.stringify(adapted);
 const prepared=await service.prepare(articles.get(a.id),source);assert.equal(calls.length,0);assert(prepared.built.html.includes('&lt;script&gt;'));
 service.saveSettings({appId:'wx' + 'test'.repeat(4),author:'测试作者',secret:'a'.repeat(32)});assert(service.settings().hasSecret);assert(!fs.readFileSync(path.join(data,'settings/wechat.bin')).includes(Buffer.from('a'.repeat(32))));
 const result=await service.push(prepared.jobId);assert.equal(result.mediaId,'mock-draft');assert.equal((await service.push(prepared.jobId)).alreadyCreated,true);assert.equal(calls.filter(c=>c.endsWith('/draft/add')).length,1);assert(calls.every(c=>!c.includes('freepublish')));
 const duplicate=await service.prepare(articles.get(a.id),source);assert.equal((await service.push(duplicate.jobId)).alreadyCreated,true);
 articles.saveContent(a.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'正文已经修改'}]}]}));await assert.rejects(service.push(prepared.jobId),/正文已修改/);assert(service.source(articles.get(a.id)).stale);
 const changed=await service.prepare(articles.get(a.id),JSON.stringify(articleToEditorial(articles.get(a.id))));simulateTimeout=true;await assert.rejects(service.push(changed.jobId),/微信请求超时/);await assert.rejects(service.push(changed.jobId),/上次草稿提交结果尚未确认/);simulateTimeout=false;assert.equal((await service.push(changed.jobId,true)).mediaId,'mock-draft');
 const imageData=articleToEditorial(articles.get(a.id));imageData.sections=[{title:'图片',blocks:[{type:'image',src:'data:image/png;base64,'+sample.cover,caption:'配图'}]}];const imageJob=await service.prepare(articles.get(a.id),JSON.stringify(imageData));await service.push(imageJob.jobId);assert(calls.some(c=>c.endsWith('/media/uploadimg')));imageData.sections=[{title:'图片',blocks:[{type:'image',src:'file:///C:/private.png'}]}];await assert.rejects(service.build(imageData),/正文图片/);
 const themeData=articleToEditorial(articles.get(a.id));
 themeData.sections=[{title:'主题章节',blocks:[{type:'paragraph',text:'正文 **重点** <script>测试</script>'}]}];
 const themeSource=JSON.stringify(themeData);
 const outputs=new Set<string>();
 for(const {id} of ARTICLE_LAYOUTS.slice(1)){
   const themed=await service.prepare(articles.get(a.id),themeSource,id);
   assert.equal(service.source(articles.get(a.id)).theme,id);
   assert.equal((await service.layout(articles.get(a.id))).html,themed.built.html);
   assert.equal(service.readJob(themed.jobId).html,themed.built.html);
   assert.match(themed.built.html,/主题章节/);
   assert.match(themed.built.html,/leaf=""/);
   assert.match(themed.built.html,/重点/);
   assert.doesNotMatch(themed.built.html,/<script/);
   outputs.add(themed.built.html);
 }
 assert.equal(outputs.size,6);
 console.log('PASS: 六套公众号主题均可渲染、记忆、预览及导出，正文转义保留');
 console.log('PASS: 套件示例HTML规范换行后一致、封面逐字节一致、预览零网络、转义与图片校验、凭据加密、模拟推草稿、跨任务防重复、过期稿拒绝及提交结果不明处理');
 }finally{db.close();}
}
