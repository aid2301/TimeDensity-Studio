import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {openDatabase,PreferencesRepository} from '../apps/studio/main/database';
import {ArticleRepository,ArticleVersionRepository,ReviewRepository,DashboardRepository} from '../apps/studio/main/repositories';
import {REVIEW_CHECK_KEYS} from '../packages/contracts';
import {localInput,localToUtc,dayKey,weekKeys,weekBounds,nextPublication} from '../packages/contracts/time';
export function runRemainingTests() {
  assert.equal(localInput('2026-11-01T16:30:00Z','Asia/Shanghai'),'2026-11-02T00:30');
  assert.equal(localInput('2026-11-01T16:30:00Z','UTC'),'2026-11-01T16:30');
  assert.equal(localToUtc('2026-11-02T00:30','Asia/Shanghai'),'2026-11-01T16:30:00.000Z');
  assert.equal(localToUtc('2026-11-02T00:30','UTC'),'2026-11-02T00:30:00.000Z');
  for(const value of ['2026-02-30T20:30','2026-11-04T24:30','invalid'])assert.throws(()=>localToUtc(value,'Asia/Shanghai'));
  const boundary=new Date('2026-11-01T17:00:00Z');
  assert.equal(weekKeys(boundary,'Asia/Shanghai')[0],'2026-11-02');assert.equal(weekKeys(boundary,'UTC')[0],'2026-10-26');
  assert.equal(weekBounds(boundary,'Asia/Shanghai')[0].toISOString(),'2026-11-01T16:00:00.000Z');
  assert.equal(dayKey('2026-12-31T20:30:00Z','Asia/Shanghai'),'2027-01-01');
  const next=nextPublication(new Date('2026-11-03T12:30:00Z'));assert.equal(next,'2026-11-05T12:30:00.000Z');
  assert.equal(nextPublication(new Date('2026-11-03T12:30:00Z'),[next]),'2026-11-08T12:30:00.000Z');
  console.log('PASS: 时区：跨日/周/年、输入转 UTC、非法日期、北京时间默认节奏与占用跳过');
  const root=path.resolve('.runtime/tests/remaining-'+Date.now());fs.mkdirSync(root,{recursive:true});const db=openDatabase(path.join(root,'test.sqlite'),path.resolve('migrations'));
  const articles=new ArticleRepository(db),reviews=new ReviewRepository(db),versions=new ArticleVersionRepository(db),prefs=new PreferencesRepository(db),dashboard=new DashboardRepository(db);
  const doc=(text:string)=>JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]});
  const a=articles.create({title:'审稿稿件',plannedAt:null});articles.saveContent(a.id,doc('原文'));
  articles.update(a.id,{status:'writing'});articles.update(a.id,{status:'review'});
  const ready=()=>{for(const key of REVIEW_CHECK_KEYS)reviews.set(a.id,key,true);articles.update(a.id,{status:'ready'});};
  ready();articles.saveContent(a.id,doc('原文'));assert.equal(articles.get(a.id).status,'ready');assert(reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  const original=versions.list(a.id)[0];articles.saveContent(a.id,doc('新文'));assert.equal(articles.get(a.id).status,'review');assert(!reviews.allChecked(a.id,REVIEW_CHECK_KEYS));assert.throws(()=>articles.publish(a.id,new Date().toISOString()));
  ready();articles.update(a.id,{plannedAt:'2026-11-05T12:30:00.000Z'});assert(reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  articles.update(a.id,{title:'新标题'});assert.equal(articles.get(a.id).status,'review');assert(!reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  ready();versions.restore(a.id,original.id);assert.equal(articles.get(a.id).status,'review');assert(!reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  ready();articles.publish(a.id,new Date().toISOString());const published=versions.list(a.id).find(v=>v.reason==='发布定稿')!;
  articles.saveContent(a.id,doc('发布后的修订'));assert.equal(articles.get(a.id).status,'published');assert.equal(versions.get(a.id,published.id).contentJson,doc('原文'));
  assert(!reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  // AI acceptance runs through the same invalidation transaction.
  const run=crypto.randomUUID(),suggestion=crypto.randomUUID();db.prepare('INSERT INTO ai_runs VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(run,a.id,null,'polish','mock','v1','发布','新文','{}','ok',new Date().toISOString());
  db.prepare('INSERT INTO ai_suggestions VALUES (?,?,?,?,?,?,?,?,?)').run(suggestion,run,a.id,'1:3','发布','改写','test','pending',null);
  for(const key of REVIEW_CHECK_KEYS)reviews.set(a.id,key,true);articles.acceptSuggestion(suggestion);assert(!reviews.allChecked(a.id,REVIEW_CHECK_KEYS));
  // Inject a failed confirmation invalidation: body and review must roll back together.
  for(const key of REVIEW_CHECK_KEYS)reviews.set(a.id,key,true);const before=articles.get(a.id).contentJson;
  db.exec("CREATE TRIGGER reject_review BEFORE UPDATE ON review_checks BEGIN SELECT RAISE(ABORT,'review disk failure'); END;");assert.throws(()=>articles.saveContent(a.id,doc('不应写入')),/review disk/);assert.equal(articles.get(a.id).contentJson,before);assert(reviews.allChecked(a.id,REVIEW_CHECK_KEYS));db.exec('DROP TRIGGER reject_review');
  console.log('PASS: 审稿失效：正文/标题/AI/历史恢复、无变化不清空、计划调整不失效、发布快照保留与事务回滚');
  // Shanghai Monday and UTC Sunday must belong to different weeks in the dashboard.
  articles.update(a.id,{plannedAt:null});
  const planned=articles.create({title:'跨周',plannedAt:'2026-11-02T01:00:00Z'});
  prefs.setTimezone('Asia/Shanghai');const sh=dashboard.info(boundary).weekPlanned;prefs.setTimezone('UTC');const utc=dashboard.info(boundary).weekPlanned;assert.equal(sh-utc,1);
  const d1=articles.create({title:'默认1'}),d2=articles.create({title:'默认2'});assert(d1.plannedAt&&d2.plannedAt&&d1.plannedAt!==d2.plannedAt);
  assert.equal(localInput(d1.plannedAt!,'Asia/Shanghai').slice(-5),'20:30');db.close();
  console.log('PASS: 数据库时区偏好驱动周统计，新文章默认排期使用独立可用时段');
}
