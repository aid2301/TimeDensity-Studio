import {runPublicationTests} from './publication';
import {runRemainingTests} from './remaining';
import {runGrowthTests} from './growth';
import {runReviewTests} from './review';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import zlib from 'node:zlib';import crypto from 'node:crypto';import Database from 'better-sqlite3';
import {resolveRoot,initializeDirectories} from '../apps/studio/main/paths';
import {openDatabase,loadMigrations,migrateDatabase,PreferencesRepository} from '../apps/studio/main/database';
import {ArticleRepository,ArticleVersionRepository,DashboardRepository,MaterialRepository,MetricRepository,ReviewRepository,TopicRepository,canTransition} from '../apps/studio/main/repositories';
import {toHtml,toMarkdown,writeExport} from '../apps/studio/main/export';
import {AiService} from '../apps/studio/main/ai';
const migrations=path.resolve('migrations');
const sha256=(s:string)=>crypto.createHash('sha256').update(s).digest('hex');
function crc32(buf:Buffer){let c=~0;for(let i=0;i<buf.length;i++){c^=buf[i];for(let k=0;k<8;k++)c=(c>>>1)^(0xEDB88320&-(c&1));}return ~c>>>0;}
function pngChunk(type:string,data:Buffer){const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type,'ascii'),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(td));return Buffer.concat([len,td,crc]);}
function writePng(file:string,w:number,h:number,rgb:[number,number,number]){const sig=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;const raw=Buffer.alloc(h*(1+w*3));for(let y=0;y<h;y++){raw[y*(1+w*3)]=0;for(let x=0;x<w;x++){const o=y*(1+w*3)+1+x*3;raw[o]=rgb[0];raw[o+1]=rgb[1];raw[o+2]=rgb[2];}}fs.writeFileSync(file,Buffer.concat([sig,pngChunk('IHDR',ihdr),pngChunk('IDAT',zlib.deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]));}
/** 模拟 0.1.0（P0）交付的数据库形态：只有 001、user_version=1、带一条用户偏好。 */
function createLegacyP0Db(file:string){const db=new Database(file);db.pragma('foreign_keys = ON');const sql=fs.readFileSync(path.join(migrations,'001_preferences.sql'),'utf8');db.exec(sql);db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(1,sha256(sql),new Date().toISOString());db.prepare('INSERT INTO app_preferences VALUES (?, ?, ?)').run('timezone',JSON.stringify('UTC'),new Date().toISOString());db.pragma('user_version = 1');db.close();}
const businessTables=['topics','topic_sources','articles','materials','article_versions','ai_runs','ai_suggestions','review_checks','metric_snapshots'];
function tableNames(db:Database.Database){return (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[]).map(r=>r.name);}
export async function run(){
 const root=path.resolve('.runtime/tests/core-'+Date.now()+' 中文 空格');initializeDirectories(root);
 const file=path.join(root,'data/db/studio.sqlite');
 // 首启：001+002 顺序应用到 schema 2
 let db=openDatabase(file,migrations);let repo=new PreferencesRepository(db);
 assert.equal(db.pragma('user_version',{simple:true}),4);assert.equal(db.pragma('foreign_keys',{simple:true}),1);
 const ledger=db.prepare('SELECT id, checksum FROM schema_migrations ORDER BY id').all() as {id:number;checksum:string}[];
 assert.deepEqual(ledger.map(r=>r.id),[1,2,3,4]);
 for(const m of loadMigrations(migrations))assert.equal(ledger[m.version-1].checksum,m.checksum);
 for(const t of businessTables)assert.ok(tableNames(db).includes(t),'缺少业务表 '+t);
 assert.equal(repo.timezone(),'Asia/Shanghai');repo.setTimezone('UTC');assert.throws(()=>repo.setTimezone('../invalid'));db.close();
 db=openDatabase(file,migrations);repo=new PreferencesRepository(db);assert.equal(repo.timezone(),'UTC');assert.equal(db.pragma('integrity_check',{simple:true}),'ok');db.close();
 console.log('PASS: 首启应用 001+002+003+004 到 schema 4，偏好持久化，外键与完整性');
 // P0 遗留库（schema 1）升级到 2：偏好保留、业务表补齐
 const legacy=path.join(root,'legacy-0.1.0.sqlite');createLegacyP0Db(legacy);
 const report=migrateDatabase(legacy,migrations);assert.deepEqual(report,{ok:true,from:1,to:4,applied:[2,3,4]});
 db=openDatabase(legacy,migrations);assert.equal(db.pragma('user_version',{simple:true}),4);assert.equal(new PreferencesRepository(db).timezone(),'UTC');
 for(const t of businessTables)assert.ok(tableNames(db).includes(t),'升级后缺少业务表 '+t);db.close();
 assert.deepEqual(migrateDatabase(legacy,migrations),{ok:true,from:4,to:4,applied:[]});
 console.log('PASS: schema 1 遗留库迁移到 4，偏好与数据保留；重复迁移为空操作');
 // 多级跳级：测试专用 003（不随产品发布）
 const multi=path.join(root,'multi');fs.mkdirSync(path.join(multi,'state'),{recursive:true});
 fs.copyFileSync(path.join(migrations,'001_preferences.sql'),path.join(multi,'001_preferences.sql'));
 fs.copyFileSync(path.join(migrations,'002_business.sql'),path.join(multi,'002_business.sql'));
 fs.writeFileSync(path.join(multi,'003_p1a_multilevel.sql'),"CREATE TABLE p1a_multilevel (note TEXT); INSERT INTO p1a_multilevel VALUES ('kept');");
 const multiDb=path.join(multi,'data.sqlite');createLegacyP0Db(multiDb);
 assert.deepEqual(migrateDatabase(multiDb,multi),{ok:true,from:1,to:3,applied:[2,3]});
 db=openDatabase(multiDb,multi);assert.equal(db.pragma('user_version',{simple:true}),3);assert.equal((db.prepare('SELECT note FROM p1a_multilevel').get() as {note:string}).note,'kept');assert.equal(new PreferencesRepository(db).timezone(),'UTC');db.close();
 console.log('PASS: schema 1→2→3 连续跳级，各步数据保留');
 // 拒绝路径（不回归 + 新增）
 const unknown=path.join(root,'unknown.sqlite');const legacyDb=new Database(unknown);legacyDb.exec("CREATE TABLE precious (value TEXT); INSERT INTO precious VALUES ('keep')");legacyDb.close();assert.throws(()=>openDatabase(unknown,migrations),/禁止重新初始化/);const verify=new Database(unknown);assert.equal((verify.prepare('SELECT value FROM precious').get() as {value:string}).value,'keep');verify.close();
 const future=path.join(root,'future.sqlite');fs.copyFileSync(file,future);db=new Database(future);db.pragma('user_version = 99');db.close();assert.throws(()=>openDatabase(future,migrations),/不兼容/);
 const tamper1=path.join(root,'tamper1.sqlite');createLegacyP0Db(tamper1);db=new Database(tamper1);db.prepare('UPDATE schema_migrations SET checksum=?').run('bad');db.close();assert.throws(()=>openDatabase(tamper1,migrations),/校验和/);
 const tampered=path.join(root,'tampered-002');fs.cpSync(migrations,tampered,{recursive:true});fs.writeFileSync(path.join(tampered,'002_business.sql'),fs.readFileSync(path.join(tampered,'002_business.sql'),'utf8')+'\n-- tampered');
 assert.throws(()=>openDatabase(legacy,tampered),/校验和/);
 const gap=path.join(root,'gap');fs.mkdirSync(gap);fs.copyFileSync(path.join(migrations,'001_preferences.sql'),path.join(gap,'001_preferences.sql'));fs.writeFileSync(path.join(gap,'003_x.sql'),'CREATE TABLE x (a);');assert.throws(()=>loadMigrations(gap),/版本不连续/);
 console.log('PASS: 未知数据库、未来版本、001/002 校验和篡改（写入前拦截）、迁移不连续均拒绝且不重建');
 // 业务数据冒烟：外键、CHECK 约束、附件相对路径
 db=openDatabase(path.join(root,'smoke.sqlite'),migrations);
 const now=new Date().toISOString();const topicId=crypto.randomUUID();const articleId=crypto.randomUUID();
 db.prepare('INSERT INTO topics VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(topicId,'P1a 冒烟选题','工具实测','职场人','迁移是否可靠','从测试矩阵出发','manual',null,80,'active',now,now);
 db.prepare('INSERT INTO articles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(articleId,topicId,'P1a 冒烟文章','摘要','{"type":"doc"}','P1a 冒烟文章 正文','writing',null,null,null,now,now);
 writePng(path.join(root,'data/attachments/a.png'),8,8,[184,121,76]);writePng(path.join(root,'data/attachments/b.png'),8,8,[36,36,36]);
 db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),articleId,topicId,'image','图 A',null,'attachments/a.png',null,now);
 db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),articleId,topicId,'image','图 B',null,'attachments/b.png',null,now);
 assert.throws(()=>db.prepare('INSERT INTO articles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),topicId,'非法状态',null,null,null,'bogus',null,null,null,now,now),/CHECK/);
 assert.throws(()=>db.prepare('INSERT INTO metric_snapshots (id,article_id,recorded_at,metric_scope,reads,shares,favorites,likes,followers_delta,notes) VALUES (?,?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),articleId,now,'bogus',1,1,1,1,1,null),/CHECK/);
 assert.throws(()=>db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),crypto.randomUUID(),null,'image','孤儿',null,null,null,now),/FOREIGN KEY/);
 assert.equal((db.prepare('SELECT COUNT(*) n FROM materials').get() as {n:number}).n,2);assert.equal(db.pragma('foreign_key_check',{simple:true}),undefined,'外键检查应无违规');db.close();
 console.log('PASS: 业务表外键/枚举 CHECK/附件相对路径冒烟通过');
 // 便携根目录解析与移动
 const moved=root+' relocated';fs.renameSync(root,moved);db=openDatabase(path.join(moved,'data/db/studio.sqlite'),migrations);assert.equal(new PreferencesRepository(db).timezone(),'UTC');db.close();
 assert.equal(resolveRoot(true,path.join(moved,'app/releases/0.1.0/TimeDensityApp.exe'),''),moved);assert.throws(()=>resolveRoot(true,path.join(moved,'other/App.exe'),''));assert.throws(()=>resolveRoot(true,path.join(moved,'app/releases/../App.exe'),''));
 console.log('PASS: 中文空格根目录整体移动后配置保留；非法发布布局拒绝');
 const blocked=path.join(moved,'blocked');fs.writeFileSync(blocked,'not directory');assert.throws(()=>initializeDirectories(blocked));
 console.log('PASS: 不可用数据路径拒绝，不回退 AppData');
 // ===== P2 Repository 层 =====
 const repoDb=openDatabase(path.join(moved,'repo.sqlite'),migrations);
 const topics=new TopicRepository(repoDb);const articles=new ArticleRepository(repoDb);const versions=new ArticleVersionRepository(repoDb);
 const materials=new MaterialRepository(repoDb);const reviews=new ReviewRepository(repoDb);const metrics=new MetricRepository(repoDb);const dashboard=new DashboardRepository(repoDb);
 const topic=topics.create({title:'P2 测试选题',audience:'职场人',painPoint:'迁移是否可靠',angle:'从测试矩阵出发',score:88});
 assert.equal(topics.list().length,1);assert.equal(topics.get(topic.id).status,'active');
 topics.update(topic.id,{score:92});assert.equal(topics.get(topic.id).score,92);
 assert.throws(()=>topics.create({title:'  '}));
 const article=articles.create({topicId:topic.id,title:'P2 测试文章'});
 assert.equal(topics.get(topic.id).status,'converted');
 const docJson=JSON.stringify({type:'doc',content:[{type:'heading',attrs:{level:1},content:[{type:'text',text:'标题一'}]},{type:'paragraph',content:[{type:'text',text:'你好世界 hello'}]}]});
 const saved=articles.saveContent(article.id,docJson);
 assert.equal(saved.wordCount,8);assert.equal(saved.revisionNumber,1);
 assert.equal(articles.get(article.id).contentPlain,'标题一\n你好世界 hello');
 assert.equal(versions.list(article.id).length,1);
 // 非法状态流转被拒绝
 assert.throws(()=>articles.update(article.id,{status:'published'}));
 articles.update(article.id,{status:'writing'});
 // 审稿门禁：未全勾选不能 ready
 assert.throws(()=>{const a=articles.get(article.id);if(!reviews.allChecked(a.id,['fact-check','title-review','compliance','originality','final-read']))throw new Error('gate');});
 for(const key of ['fact-check','title-review','compliance','originality','final-read'])reviews.set(article.id,key,true);
 assert.equal(reviews.allChecked(article.id,['fact-check','title-review','compliance','originality','final-read']),true);
 articles.update(article.id,{status:'review'});
 articles.update(article.id,{status:'ready'});
 const published=articles.publish(article.id,new Date().toISOString(),'https://example.invalid/p2');
 assert.equal(published.status,'published');assert.ok(published.publishedAt);
 assert.equal(versions.list(article.id).some(v=>v.reason==='发布定稿'),true);
 // 历史版本恢复
 const v1=versions.list(article.id).find(v=>v.reason==='首次保存')!;
 const versionCount=versions.countFor(article.id);
 const restored=versions.restore(article.id,v1.id);
 assert.ok(restored.article.contentJson);assert.equal(versions.countFor(article.id),versionCount);
 // 取消归档保留排期、发布信息及原状态；正文还原不能取消归档。
 articles.update(article.id,{status:'archived'});
 versions.restore(article.id,v1.id);
 assert.equal(articles.get(article.id).status,'archived');
 const unarchived=articles.update(article.id,{status:'draft'});
 assert.equal(unarchived.status,'published');
 assert.equal(unarchived.plannedAt,published.plannedAt);
 assert.equal(unarchived.publishedAt,published.publishedAt);
 assert.equal(unarchived.publishedUrl,published.publishedUrl);
 const archiveTest=articles.create({title:'归档回归',plannedAt:'2026-11-05T12:30:00.000Z'});
 articles.update(archiveTest.id,{status:'writing'});
 articles.update(archiveTest.id,{status:'archived'});
 articles.update(archiveTest.id,{status:'archived'});
 assert.equal(articles.update(archiveTest.id,{status:'draft'}).status,'writing');
 assert.equal(articles.get(archiveTest.id).plannedAt,archiveTest.plannedAt);
 // 旧归档没有原状态记录时也能恢复。
 articles.update(archiveTest.id,{status:'archived'});
 repoDb.prepare('DELETE FROM app_preferences WHERE key=?').run('article.archive-status:'+archiveTest.id);
 assert.equal(articles.update(archiveTest.id,{status:'draft'}).status,'draft');
 repoDb.prepare('DELETE FROM articles WHERE id=?').run(archiveTest.id);
 // 素材与导出
 materials.addLink(article.id,{url:'https://example.invalid/doc',title:'参考'});
 assert.throws(()=>materials.addLink(article.id,{url:'ftp://bad'}));
 const md=toMarkdown(articles.get(article.id));
 assert.ok(md.includes('# P2 测试文章')&&md.includes('你好世界 hello'));
 const html=toHtml(articles.get(article.id));
 assert.ok(html.includes('<h1>P2 测试文章</h1>')&&html.includes('<p>你好世界 hello</p>'));
 const exportFile=writeExport(root,article.id,article.title,'markdown',md);
 assert.ok(fs.existsSync(exportFile));
 // 指标与仪表盘
 metrics.add({articleId:article.id,metricScope:'article',reads:120,notes:'后台'});
 assert.throws(()=>metrics.add({articleId:null,metricScope:'article',reads:1}));
 metrics.add({articleId:null,metricScope:'account',followersDelta:12});
 const info=dashboard.info();
 assert.equal(info.weekPublished,1);assert.equal(info.counts.published,1);assert.equal(info.recentArticles.length,1);
 // 文章管理：分类持久化、不影响审稿；删除级联清理及失败原子回滚。
 const managedTopic=topics.create({title:'管理回归选题'});
 const managed=articles.create({title:'管理回归文章',topicId:managedTopic.id});
 articles.saveContent(managed.id,docJson);
 reviews.set(managed.id,'fact-check',true);
 materials.addLink(managed.id,{url:'https://example.invalid/managed'});
 metrics.add({articleId:managed.id,metricScope:'article',reads:9});
 assert.equal(articles.setCategory(managed.id,'  实用教程  ').category,'实用教程');
 assert.equal(new ArticleRepository(repoDb).get(managed.id).category,'实用教程');
 assert.equal(reviews.list(managed.id).find(r=>r.checkKey==='fact-check')?.checked,1);
 assert.throws(()=>articles.setCategory(managed.id,'长'.repeat(41)));
 articles.update(managed.id,{status:'archived'});
 assert.equal(articles.get(managed.id).category,'实用教程');
 articles.update(managed.id,{status:'draft'});
 assert.equal(articles.get(managed.id).plannedAt,managed.plannedAt);
 repoDb.exec("CREATE TRIGGER reject_management_delete BEFORE DELETE ON articles WHEN OLD.title='管理回归文章' BEGIN SELECT RAISE(ABORT,'test'); END");
 assert.throws(()=>articles.delete(managed.id));
 assert.equal(articles.get(managed.id).category,'实用教程');assert.equal(versions.countFor(managed.id),1);
 repoDb.exec('DROP TRIGGER reject_management_delete');
 articles.delete(managed.id);assert.throws(()=>articles.get(managed.id));
 for(const table of ['article_versions','materials','review_checks','metric_snapshots'])assert.equal((repoDb.prepare(`SELECT COUNT(*) n FROM ${table} WHERE article_id=?`).get(managed.id) as {n:number}).n,0);
 assert.equal(repoDb.prepare('SELECT value_json FROM app_preferences WHERE key=?').get('article.category:'+managed.id),undefined);
 assert.equal(topics.get(managedTopic.id).status,'active');
 // 状态机
 assert.equal(canTransition('draft','published'),false);assert.equal(canTransition('ready','published'),true);assert.equal(canTransition('published','archived'),true);
 console.log('PASS: P2 Repository：选题/文章/审稿门禁/发布/版本恢复/素材/导出/指标/仪表盘/状态机');
 // ===== P3 AI（本地 mock OpenAI 兼容服务端）=====
 const http = await import('node:http');
 const mock = http.createServer((req, res) => {
   if (req.url === '/v1/models') { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({data: [{id: 'mock-model'}]})); return; }
   if (req.url === '/v1/chat/completions') {
     let body = ''; req.on('data', c => body += c);
     req.on('end', () => {
       const parsed = JSON.parse(body);
       const user = parsed.messages.find((m: {role: string}) => m.role === 'user').content as string;
       const auth = req.headers['authorization'] ?? '';
       if (!String(auth).startsWith('Bearer ')) { res.writeHead(401); res.end('{"error":"no key"}'); return; }
       let content: string;
       if(user.includes('任务：起草全文')||user.includes('任务：优化全文'))content='## 具体问题\n\n这是可验证的全文草稿。\n\n- 步骤一\n- 步骤二';
       else if (user.includes('候选题')) content = JSON.stringify([{title: 'AI 候选选题', audience: '职场人', painPoint: '周报慢', angle: '结构化模板', needsVerification: '文中数据需核验'}]);
       else if (user.includes('润色')) content = JSON.stringify({suggested: '润色后的文本', reason: '更简洁'});
       else content = '- 需要核验：第一段的数据来源';
       res.writeHead(200, {'Content-Type': 'application/json'});
       res.end(JSON.stringify({choices: [{message: {role: 'assistant', content}}],usage:{prompt_tokens:300,completion_tokens:60,prompt_cache_hit_tokens:200,prompt_cache_miss_tokens:100}}));
     });
     return;
   }
   res.writeHead(404); res.end('{}');
 });
 await new Promise<void>(r => mock.listen(0, '127.0.0.1', () => r()));
 const mockPort = (mock.address() as import('node:net').AddressInfo).port;
 const aiDataDir = path.join(moved, 'ai-data');
 const ai = new AiService(repoDb, aiDataDir);
 const aiTopic = topics.create({title: 'AI 测试选题'});
 const aiArticle = articles.create({topicId: aiTopic.id, title: 'AI 测试文章'});
 const aiSaved = articles.saveContent(aiArticle.id, JSON.stringify({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: '待润色的原文片段'}]}]}));
 const mockApiKey = ['fixture', 'only', 'for', 'tests'].join('-');
 // 设置与 Key 加密
 const aiSettings = ai.saveSettings({baseUrl: `http://127.0.0.1:${mockPort}/v1`, model: 'mock-model', timeoutMs: 10000, temperature: 0.5, apiKey: mockApiKey});
 assert.equal(aiSettings.hasApiKey, true); assert.ok(aiSettings.apiKeyHint); assert.ok(!JSON.stringify(aiSettings).includes(mockApiKey));
 assert.ok(fs.existsSync(path.join(aiDataDir, 'settings', 'secrets.bin')));
 assert.throws(() => ai.saveSettings({baseUrl: 'ftp://bad', model: 'm', timeoutMs: 1000, temperature: 0.5}));
 // 连接测试
 const testOk = await ai.testConnection();
 assert.equal(testOk.ok, true);
 // 选题建议
 const suggestions = await ai.suggestTopics({audience: '职场人', question: '读者总问周报写得慢，请给候选题'});
 assert.equal(suggestions.length, 1); assert.equal(suggestions[0].title, 'AI 候选选题'); assert.ok(suggestions[0].needsVerification.includes('核验'));
 // 润色与事实核验
 const polish = await ai.polish(aiArticle.id, {from: 0, to: 7, text: '待润色的原文片段'});
 assert.equal(polish.decision, 'pending'); assert.equal(polish.suggestedText, '润色后的文本'); assert.equal(polish.originalText, '待润色的原文片段');
 const facts = await ai.factChecks(aiArticle.id, {title: 'AI 测试文章', contentPlain: '文中提到某数据'});
 assert.ok(facts.suggestedText?.includes('需要核验'));
 const outline = await ai.suggestOutline(aiArticle.id, {title: 'AI 测试文章', summary: null, contentPlain: '正文'});
 assert.ok(outline.suggestedText);
 // 待处理与决定
 const pendingBefore = ai.pending(aiArticle.id);
 assert.ok(pendingBefore.length >= 3);
 ai.decide(polish.id, 'accepted');
 ai.decide(outline.id, 'rejected');
 const pendingAfter = ai.pending(aiArticle.id);
 assert.equal(pendingAfter.length, pendingBefore.length - 2);
 assert.throws(() => ai.decide(polish.id, 'rejected'), /已处理/);
 const initialFull=articles.get(aiArticle.id);const full=await ai.writeArticle(aiArticle.id,initialFull,'draft','约1000字，步骤可复现');assert.equal(articles.get(aiArticle.id).contentJson,initialFull.contentJson);assert(full.selectionAnchor?.startsWith('document:'));
 articles.saveContent(aiArticle.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'生成后人工修改'}]}]}));assert.throws(()=>articles.acceptSuggestion(full.id),/已变化/);
 const beforeFull=articles.get(aiArticle.id);const fresh=await ai.writeArticle(aiArticle.id,beforeFull,'draft','明确步骤');const acceptedFull=articles.acceptSuggestion(fresh.id);assert(acceptedFull.article.contentPlain?.includes('全文草稿'));assert(versions.list(aiArticle.id).some(v=>v.reason==='采纳AI全文前快照'&&v.contentJson===beforeFull.contentJson));assert.throws(()=>articles.acceptSuggestion(fresh.id),/已处理/);
 const rewrite=await ai.writeArticle(aiArticle.id,articles.get(aiArticle.id),'rewrite','保留事实、去掉套话');assert(rewrite.suggestedText);assert.equal(ai.usageSummary().cacheRate,2/3);assert(ai.usageSummary().cached>0);
 console.log('PASS: 全文只预览、过期建议拒绝、采纳前快照、重复采纳拒绝、全文优化与API缓存用量记录');
 // AI 不可用时报错明确，不影响既有数据
 const bad = new AiService(repoDb, path.join(moved, 'ai-data-2'));
 bad.saveSettings({baseUrl: `http://127.0.0.1:${mockPort + 1}/v1`, model: 'm', timeoutMs: 2000, temperature: 0.5, apiKey: 'k'});
 const failTest = await bad.testConnection();
 assert.equal(failTest.ok, false);
 await assert.rejects(bad.suggestTopics({audience: 'a', question: 'q'}), /失败/);
 assert.equal(articles.get(aiArticle.id).title, 'AI 测试文章');
 mock.close();
 console.log('PASS: P3 AI：设置/Key 加密/连接测试/选题/润色/事实核验/采纳拒绝/失败不影响编辑');
 await runGrowthTests();
 await runReviewTests();
 runRemainingTests();
 await runPublicationTests();
 console.log('CORE TESTS PASSED');
}
