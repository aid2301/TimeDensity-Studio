import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {openDatabase} from '../apps/studio/main/database';
import {ArticleRepository,ArticleVersionRepository,ReviewRepository} from '../apps/studio/main/repositories';
import {DraftSession} from '../apps/studio/renderer/draft-session';
export async function runReviewTests() {
  const root=path.resolve('.runtime/tests/review-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const db=openDatabase(path.join(root,'review.sqlite'),path.resolve('migrations'));
  const articles=new ArticleRepository(db),versions=new ArticleVersionRepository(db),reviews=new ReviewRepository(db);
  const article=articles.create({title:'审查测试'});
  const doc=JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'前缀 原始片段 后缀'}]}]});
  articles.saveContent(article.id,doc);
  // Metadata-only edits must never clear or copy another article's content.
  const draft=new DraftSession(articles.get(article.id),async a=>articles.saveContent(a.id,a.contentJson!,a.title,10,a.summary),()=>{});
  draft.edit({title:'新标题',summary:'新摘要'});assert(await draft.flush());
  assert.equal(articles.get(article.id).contentJson,doc);assert.equal(articles.get(article.id).summary,'新摘要');
  let release!:()=>void;const gate=new Promise<void>(r=>release=r);let calls=0;
  const queue=new DraftSession(articles.get(article.id),async a=>{calls++;if(calls===1)await gate;return articles.saveContent(a.id,a.contentJson!,a.title);},()=>{});
  queue.edit({title:'旧写入'});const saving=queue.flush();queue.edit({title:'写入中的新编辑'});release();assert(await saving);assert.equal(calls,2);assert.equal(articles.get(article.id).title,'写入中的新编辑');
  let fail=true;const failed=new DraftSession(articles.get(article.id),async a=>{if(fail)throw Error('disk full');return articles.saveContent(a.id,a.contentJson!,a.title);},()=>{});
  failed.edit({title:'失败后保留'});assert.equal(await failed.flush(),false);assert(failed.dirty);fail=false;assert(await failed.flush());assert.equal(articles.get(article.id).title,'失败后保留');
  console.log('PASS: 审查回归：元数据编辑保留正文、并发写入不覆盖新编辑、失败草稿可重试');
  articles.update(article.id,{status:'writing'});articles.update(article.id,{status:'review'});
  assert.throws(()=>articles.update(article.id,{status:'ready'}),/审稿/);
  for(const key of ['fact-check','title-review','compliance','originality','final-read'])reviews.set(article.id,key,true);
  articles.update(article.id,{status:'ready'});assert.throws(()=>articles.update(article.id,{status:'published'}),/发布登记/);
  assert.throws(()=>articles.publish(article.id,'invalid'),/有效/);articles.publish(article.id,new Date().toISOString());
  assert.throws(()=>articles.create({title:'绕过',status:'published'}));
  console.log('PASS: 审查回归：主进程审稿与发布时刻门禁');
  const addSuggestion=(anchor:string,original:string)=>{
    const runId=crypto.randomUUID(),id=crypto.randomUUID();
    db.prepare('INSERT INTO ai_runs VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(runId,article.id,null,'polish','mock','v1',original,'建议','{}','ok',new Date().toISOString());
    db.prepare('INSERT INTO ai_suggestions VALUES (?,?,?,?,?,?,?,?,?)').run(id,runId,article.id,anchor,original,'改进片段','简化','pending',null);return id;
  };
  const id=addSuggestion('4:8','原始片段');const before=articles.get(article.id).contentJson;
  const result=articles.acceptSuggestion(id);assert.equal(result.article.contentPlain,'前缀 改进片段 后缀');
  assert.equal(versions.list(article.id).find(v=>v.reason==='采纳 AI 建议前快照')?.contentJson,before);
  assert.throws(()=>articles.acceptSuggestion(id),/已处理/);
  const stale=addSuggestion('4:8','原始片段');assert.throws(()=>articles.acceptSuggestion(stale),/变化/);assert.equal(articles.get(article.id).contentPlain,'前缀 改进片段 后缀');
  const atomic=addSuggestion('4:8','改进片段');
  db.exec("CREATE TRIGGER fail_accept BEFORE UPDATE OF decision ON ai_suggestions WHEN NEW.decision='accepted' BEGIN SELECT RAISE(ABORT,'injected failure'); END;");
  const count=versions.countFor(article.id);assert.throws(()=>articles.acceptSuggestion(atomic),/injected/);assert.equal(versions.countFor(article.id),count);assert.equal(articles.get(article.id).contentPlain,'前缀 改进片段 后缀');
  db.exec('DROP TRIGGER fail_accept');db.close();
  console.log('PASS: 审查回归：真实选区替换、修改前快照、过期建议拒绝与事务失败回滚');
}
