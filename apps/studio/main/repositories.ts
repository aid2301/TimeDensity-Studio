import Database from 'better-sqlite3';
import {getSchema} from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {Transform} from '@tiptap/pm/transform';
import {weekBounds,nextPublication} from '../../../packages/contracts/time';
import {PreferencesRepository} from './database';
import {documentStamp,draftDocument} from '../../../packages/contracts/writing';
import {latestFollowers} from '../../../packages/contracts/growth';
import {REVIEW_CHECK_KEYS} from '../../../packages/contracts';
import {randomUUID} from 'node:crypto';
import type {Article, ArticleInput, ArticleStatus, ArticleVersion, CalendarArticle, DashboardInfo, Material, MetricSnapshot, ReviewCheck, SaveContentResult, Topic, TopicInput, TopicStatus} from '../../../packages/contracts';

const now = () => new Date().toISOString();
const uuid = () => randomUUID();
/** 文章状态机：draft→outline→writing→review→ready→published；archived 可从任意状态进入。 */
const TRANSITIONS: Record<ArticleStatus, ArticleStatus[]> = {
  draft: ['outline', 'writing', 'archived'],
  outline: ['writing', 'draft', 'archived'],
  writing: ['review', 'outline', 'archived'],
  review: ['ready', 'writing', 'archived'],
  ready: ['published', 'review', 'archived'],
  published: ['archived'],
  archived: ['draft'],
};
export function canTransition(from: ArticleStatus, to: ArticleStatus): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export class TopicRepository {
  constructor(private db: Database.Database) {}
  private row(r: any): Topic {
    return {id: r.id, title: r.title, category: r.category, audience: r.audience, painPoint: r.pain_point,
      angle: r.angle, sourceType: r.source_type, sourceNote: r.source_note, score: r.score,
      status: r.status, createdAt: r.created_at, updatedAt: r.updated_at};
  }
  list(): Topic[] {
    return (this.db.prepare('SELECT * FROM topics ORDER BY updated_at DESC').all() as any[]).map(r => this.row(r));
  }
  get(id: string): Topic {
    const r = this.db.prepare('SELECT * FROM topics WHERE id = ?').get(id) as any;
    if (!r) throw new Error('选题不存在：' + id);
    return this.row(r);
  }
  create(input: TopicInput): Topic {
    if (!input.title || !input.title.trim()) throw new Error('选题标题不能为空');
    const t = now();
    const topic: Topic = {id: uuid(), title: input.title.trim(), category: input.category ?? null, audience: input.audience ?? null,
      painPoint: input.painPoint ?? null, angle: input.angle ?? null, sourceType: input.sourceType ?? null, sourceNote: input.sourceNote ?? null,
      score: input.score ?? null, status: 'active', createdAt: t, updatedAt: t};
    this.db.prepare('INSERT INTO topics VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(topic.id, topic.title, topic.category, topic.audience,
      topic.painPoint, topic.angle, topic.sourceType, topic.sourceNote, topic.score, topic.status, topic.createdAt, topic.updatedAt);
    return topic;
  }
  update(id: string, input: Partial<TopicInput> & {status?: TopicStatus}): Topic {
    const current = this.get(id);
    const next: Topic = {...current,
      title: input.title?.trim() || current.title,
      category: input.category === undefined ? current.category : input.category,
      audience: input.audience === undefined ? current.audience : input.audience,
      painPoint: input.painPoint === undefined ? current.painPoint : input.painPoint,
      angle: input.angle === undefined ? current.angle : input.angle,
      sourceType: input.sourceType === undefined ? current.sourceType : input.sourceType,
      sourceNote: input.sourceNote === undefined ? current.sourceNote : input.sourceNote,
      score: input.score === undefined ? current.score : input.score,
      status: input.status ?? current.status,
      updatedAt: now()};
    this.db.prepare('UPDATE topics SET title=?,category=?,audience=?,pain_point=?,angle=?,source_type=?,source_note=?,score=?,status=?,updated_at=? WHERE id=?')
      .run(next.title, next.category, next.audience, next.painPoint, next.angle, next.sourceType, next.sourceNote, next.score, next.status, next.updatedAt, id);
    return next;
  }
  archive(id: string): Topic { return this.update(id, {status: 'archived'}); }
}

function invalidateReview(db:Database.Database,id:string) {
  db.prepare('UPDATE review_checks SET checked=0,checked_at=NULL WHERE article_id=?').run(id);
  // A published article remains published; the immutable published snapshot is preserved.
  db.prepare("UPDATE articles SET status='review' WHERE id=? AND status='ready'").run(id);
}
function sameContent(a:string|null,b:string|null) {if(a===b)return true;try{return JSON.stringify(JSON.parse(a||'null'))===JSON.stringify(JSON.parse(b||'null'));}catch{return false;}}
export class ArticleRepository {
  constructor(private db: Database.Database) {}
  private row(r: any): Article {
    const category = this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get('article.category:'+r.id) as {value_json:string}|undefined;
    return {id: r.id, topicId: r.topic_id, title: r.title, summary: r.summary, contentJson: r.content_json,
      category: category ? JSON.parse(category.value_json) : null,
      contentPlain: r.content_plain, status: r.status, plannedAt: r.planned_at, publishedAt: r.published_at,
      publishedUrl: r.published_url, createdAt: r.created_at, updatedAt: r.updated_at};
  }
  list(): Article[] {
    return (this.db.prepare('SELECT * FROM articles ORDER BY updated_at DESC').all() as any[]).map(r => this.row(r));
  }
  calendarList(): CalendarArticle[] {
    const rows = this.db.prepare(`
      SELECT articles.*, alias.value_json AS alias_json
      FROM articles LEFT JOIN app_preferences AS alias ON alias.key = 'article.calendar-alias:' || articles.id
      ORDER BY articles.updated_at DESC
    `).all() as any[];
    return rows.map(row => ({...this.row(row), calendarAlias: row.alias_json ? JSON.parse(row.alias_json) : null}));
  }
  saveCalendarAlias(id: string, value: string): void {
    this.get(id);
    const alias = value.trim();
    const key = 'article.calendar-alias:' + id;
    if (alias) {
      this.db.prepare('INSERT INTO app_preferences VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
        .run(key, JSON.stringify(alias), now());
    } else {
      this.db.prepare('DELETE FROM app_preferences WHERE key=?').run(key);
    }
  }
  setCategory(id: string, value: string | null): Article {
    this.get(id);
    if(value !== null && (typeof value !== 'string' || value.trim().length > 40)) throw new Error('分类最多40个字');
    const category = value?.trim() || null;
    return this.db.transaction(()=>{
      if(category) this.db.prepare('INSERT INTO app_preferences VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
        .run('article.category:'+id,JSON.stringify(category),now());
      else this.db.prepare('DELETE FROM app_preferences WHERE key=?').run('article.category:'+id);
      this.db.prepare('UPDATE articles SET updated_at=? WHERE id=?').run(now(),id);
      return this.get(id);
    })();
  }
  delete(id: string): void {
    const article = this.get(id);
    this.db.transaction(()=>{
      this.db.prepare('DELETE FROM articles WHERE id=?').run(id);
      for(const key of ['article.publication:'+id,'article.category:'+id,'article.archive-status:'+id,'article.save-count:'+id,'article.layout.'+id,'article.calendar-alias:'+id])
        this.db.prepare('DELETE FROM app_preferences WHERE key=?').run(key);
      if(article.topicId) this.db.prepare("UPDATE topics SET status='active',updated_at=? WHERE id=? AND status='converted' AND NOT EXISTS (SELECT 1 FROM articles WHERE topic_id=?)")
        .run(now(),article.topicId,article.topicId);
    })();
  }
  get(id: string): Article {
    const r = this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as any;
    if (!r) throw new Error('文章不存在：' + id);
    return this.row(r);
  }
  create(input: ArticleInput): Article {
    if (!input.title || !input.title.trim()) throw new Error('文章标题不能为空');
    if (input.status && !['draft','outline'].includes(input.status)) throw new Error('新文章必须从草稿或提纲开始');
    const t = now();
    const article: Article = {id: uuid(), topicId: input.topicId ?? null, title: input.title.trim(), summary: input.summary ?? null,
      contentJson: null, contentPlain: null, status: input.status ?? 'draft', plannedAt: input.plannedAt === undefined ? nextPublication(new Date(),(this.db.prepare("SELECT planned_at FROM articles WHERE planned_at IS NOT NULL AND status!='archived'").all() as {planned_at:string}[]).map(a=>a.planned_at)) : input.plannedAt,
      publishedAt: null, publishedUrl: null, createdAt: t, updatedAt: t};
    this.db.prepare('INSERT INTO articles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(article.id, article.topicId, article.title, article.summary,
      article.contentJson, article.contentPlain, article.status, article.plannedAt, article.publishedAt, article.publishedUrl, article.createdAt, article.updatedAt);
    if (article.topicId) this.db.prepare("UPDATE topics SET status='converted', updated_at=? WHERE id=? AND status='active'").run(t, article.topicId);
    return article;
  }
  update(id: string, input: Partial<ArticleInput>): Article {
    const current = this.get(id);
    const archiveKey = 'article.archive-status:' + id;
    const restoring = current.status === 'archived' && input.status === 'draft';
    let restoredStatus: ArticleStatus = current.publishedAt ? 'published' : 'draft';
    if (restoring) {
      const saved = this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get(archiveKey) as {value_json:string}|undefined;
      if (saved) {
        const value = JSON.parse(saved.value_json) as ArticleStatus;
        if (value !== 'archived' && Object.hasOwn(TRANSITIONS, value)) restoredStatus = value;
      }
    }
    const next: Article = {...current,
      title: input.title?.trim() || current.title,
      summary: input.summary === undefined ? current.summary : input.summary,
      topicId: input.topicId === undefined ? current.topicId : input.topicId,
      plannedAt: input.plannedAt === undefined ? current.plannedAt : input.plannedAt,
      status: restoring ? restoredStatus : input.status ?? current.status,
      updatedAt: now()};
    const changed=next.title!==current.title || next.summary!==current.summary;
    if (!restoring && !canTransition(current.status, next.status)) throw new Error(`文章状态不能从 ${current.status} 改为 ${next.status}`);
    if (!restoring && next.status === 'published' && current.status !== 'published') throw new Error('请通过发布登记填写实际发布时刻');
    if (restoring && next.status === 'ready' && !new ReviewRepository(this.db).allChecked(id,REVIEW_CHECK_KEYS)) next.status = 'review';
    if (next.status === 'ready' && !changed && !new ReviewRepository(this.db).allChecked(id,REVIEW_CHECK_KEYS)) throw new Error('审稿清单尚未全部确认');
    if(changed && input.status==='ready')throw new Error('内容已修改，请保存后重新审稿');
    return this.db.transaction(()=>{
      if (next.status === 'archived' && current.status !== 'archived') {
        this.db.prepare('INSERT INTO app_preferences VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
          .run(archiveKey,JSON.stringify(current.status),now());
      }
      if (restoring) this.db.prepare('DELETE FROM app_preferences WHERE key=?').run(archiveKey);
      this.db.prepare('UPDATE articles SET title=?,summary=?,topic_id=?,status=?,planned_at=?,updated_at=? WHERE id=?')
        .run(next.title,next.summary,next.topicId,next.status,next.plannedAt,next.updatedAt,id);
      if(changed)invalidateReview(this.db,id);
      return this.get(id);
    })();
  }
  /** 自动保存：写入正文；达到版本里程碑时创建快照。返回真实保存结果（UI 不得显示虚假“已保存”）。 */
  saveContent(id: string, contentJson: string, title?: string, milestone = 10, summary?: string | null): SaveContentResult {
    const current = this.get(id);
    const parsed = JSON.parse(contentJson);
    if(parsed.type !== 'doc' || !Array.isArray(parsed.content)) throw new Error('正文必须是有效文档');
    getSchema([StarterKit]).nodeFromJSON(parsed).check();
    const plain = plainFromContentJson(contentJson);
    const t = now();
    return this.db.transaction(() => {
      this.db.prepare('UPDATE articles SET content_json=?,content_plain=?,title=COALESCE(?,title),summary=?,updated_at=? WHERE id=?')
        .run(contentJson,plain,title ?? null,summary === undefined ? current.summary : summary,t,id);
      if(!sameContent(current.contentJson,contentJson) || (title!==undefined && title!==current.title) || (summary!==undefined && summary!==current.summary))invalidateReview(this.db,id);
      const key='article.save-count:'+id;
      const row=this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get(key) as {value_json:string}|undefined;
      const saves=Number(row?.value_json ?? 0)+1;
      this.db.prepare('INSERT INTO app_preferences VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(saves),t);
      const article=this.get(id), versions=new ArticleVersionRepository(this.db);
      if(versions.countFor(id)===0 || saves % milestone===0) versions.create(id,contentJson,article.title,saves===1?'首次保存':`自动快照（第 ${saves} 次保存）`);
      return {article,wordCount:countWords(plain),savedAt:t,revisionNumber:versions.countFor(id)};
    })();
  }
  /** Apply a still-current selection and its pre-change snapshot in one database transaction. */
  acceptSuggestion(suggestionId: string): SaveContentResult {
    return this.db.transaction(()=>{
      const suggestion=this.db.prepare('SELECT * FROM ai_suggestions WHERE id=?').get(suggestionId) as any;
      if(!suggestion || suggestion.decision!=='pending' || !suggestion.article_id) throw new Error('建议不存在或已处理');
      const article=this.get(suggestion.article_id);
      if(String(suggestion.selection_anchor).startsWith('document:')) {
        if(suggestion.selection_anchor!=='document:'+documentStamp(article))throw new Error('文章已变化，请重新生成全文建议');
        if(typeof suggestion.suggested_text!=='string'||!suggestion.suggested_text.trim()||suggestion.suggested_text.length>50000)throw new Error('全文建议无效');
        new ArticleVersionRepository(this.db).create(article.id,article.contentJson,article.title,'采纳AI全文前快照');
        const result=this.saveContent(article.id,draftDocument(suggestion.suggested_text),article.title,10,article.summary);
        this.db.prepare("UPDATE ai_suggestions SET decision='accepted',decided_at=? WHERE id=?").run(now(),suggestionId);return result;
      }
      const [from,to]=String(suggestion.selection_anchor ?? '').split(':').map(Number);
      const schema=getSchema([StarterKit]);
      const doc=schema.nodeFromJSON(JSON.parse(article.contentJson || '{"type":"doc","content":[{"type":"paragraph"}]}'));
      if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<=from||to>doc.content.size||doc.textBetween(from,to,'\n')!==suggestion.original_text) throw new Error('原选区已变化，请重新生成建议');
      if(typeof suggestion.suggested_text!=='string'||!suggestion.suggested_text)throw new Error('建议正文为空');
      const replacement=new Transform(doc).replaceWith(from,to,schema.text(suggestion.suggested_text)).doc;
      new ArticleVersionRepository(this.db).create(article.id,article.contentJson,article.title,'采纳 AI 建议前快照');
      const result=this.saveContent(article.id,JSON.stringify(replacement.toJSON()),article.title);
      this.db.prepare("UPDATE ai_suggestions SET decision='accepted',decided_at=? WHERE id=?").run(now(),suggestionId);
      return result;
    })();
  }
  publish(id: string, publishedAt: string, publishedUrl?: string | null): Article {
    const current = this.get(id);
    if (current.status !== 'ready') throw new Error('只有完成审稿（ready）的文章可以标记发布');
    if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) throw new Error('必须填写有效实际发布时刻');
    if(!new ReviewRepository(this.db).allChecked(id,REVIEW_CHECK_KEYS)) throw new Error('审稿清单尚未全部确认');
    if(publishedUrl && !/^https?:\/\//i.test(publishedUrl)) throw new Error('发布链接必须使用 http(s)');
    const next = {...current, status: 'published' as ArticleStatus, publishedAt, publishedUrl: publishedUrl ?? null, updatedAt: now()};
    return this.db.transaction(()=>{
      new ArticleVersionRepository(this.db).create(id,current.contentJson,current.title,'发布定稿');
      this.db.prepare('UPDATE articles SET status=?,published_at=?,published_url=?,updated_at=? WHERE id=?').run(next.status,next.publishedAt,next.publishedUrl,next.updatedAt,id);
      return this.get(id);
    })();
  }
}

export class ArticleVersionRepository {
  constructor(private db: Database.Database) {}
  private row(r: any): ArticleVersion {
    return {id: r.id, articleId: r.article_id, revisionNumber: r.revision_number, contentJson: r.content_json,
      title: r.title, reason: r.reason, createdAt: r.created_at};
  }
  countFor(articleId: string): number {
    return (this.db.prepare('SELECT COUNT(*) n FROM article_versions WHERE article_id = ?').get(articleId) as {n: number}).n;
  }
  create(articleId: string, contentJson: string | null, title: string | null, reason: string): ArticleVersion {
    const t = now();
    const version: ArticleVersion = {id: uuid(), articleId, revisionNumber: this.countFor(articleId) + 1, contentJson, title, reason, createdAt: t};
    this.db.prepare('INSERT INTO article_versions VALUES (?,?,?,?,?,?,?)').run(version.id, version.articleId, version.revisionNumber, version.contentJson, version.title, version.reason, version.createdAt);
    return version;
  }
  list(articleId: string): ArticleVersion[] {
    return (this.db.prepare('SELECT * FROM article_versions WHERE article_id = ? ORDER BY revision_number DESC').all(articleId) as any[]).map(r => this.row(r));
  }
  get(articleId: string, versionId: string): ArticleVersion {
    const r = this.db.prepare('SELECT * FROM article_versions WHERE id = ? AND article_id = ?').get(versionId, articleId) as any;
    if (!r) throw new Error('版本不存在：' + versionId);
    return this.row(r);
  }
  /** 恢复历史版本：先为当前正文建快照，再写回历史内容。 */
  restore(articleId: string, versionId: string): SaveContentResult {
    const target = this.get(articleId, versionId);
    const current = new ArticleRepository(this.db).get(articleId);
    if (sameContent(current.contentJson,target.contentJson) && (target.title === null || target.title === current.title)) {
      return {article:current,wordCount:countWords(current.contentPlain??''),savedAt:current.updatedAt,revisionNumber:this.countFor(articleId)};
    }
    return this.db.transaction(()=>{
      if(current.contentJson)this.create(articleId,current.contentJson,current.title,'恢复前自动快照');
      const t=now();
      this.db.prepare('UPDATE articles SET content_json=?,content_plain=?,title=COALESCE(?,title),updated_at=? WHERE id=?')
        .run(target.contentJson,plainFromContentJson(target.contentJson??''),target.title,t,articleId);
      if(!sameContent(current.contentJson,target.contentJson) || (target.title!==null&&target.title!==current.title))invalidateReview(this.db,articleId);
      const article=new ArticleRepository(this.db).get(articleId);
      this.create(articleId,target.contentJson,target.title,`恢复自版本 ${target.revisionNumber}`);
      return {article,wordCount:countWords(article.contentPlain??''),savedAt:t,revisionNumber:this.countFor(articleId)};
    })();
  }
}

export class MaterialRepository {
  constructor(private db: Database.Database) {}
  private row(r: any): Material {
    return {id: r.id, articleId: r.article_id, topicId: r.topic_id, type: r.type, title: r.title,
      sourceUrl: r.source_url, relativeFilePath: r.relative_file_path, note: r.note, createdAt: r.created_at};
  }
  list(articleId: string): Material[] {
    return (this.db.prepare('SELECT * FROM materials WHERE article_id = ? ORDER BY created_at DESC').all(articleId) as any[]).map(r => this.row(r));
  }
  addFile(articleId: string, relativeFilePath: string, title: string | null, type = 'image'): Material {
    const material: Material = {id: uuid(), articleId, topicId: null, type, title: title ?? relativeFilePath.split(/[\\/]/).pop() ?? null,
      sourceUrl: null, relativeFilePath, note: null, createdAt: now()};
    this.db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(material.id, material.articleId, material.topicId, material.type,
      material.title, material.sourceUrl, material.relativeFilePath, material.note, material.createdAt);
    return material;
  }
  addLink(articleId: string, input: {url: string; title?: string; note?: string}): Material {
    if (!/^https?:\/\//i.test(input.url)) throw new Error('素材链接必须是 http(s) 地址');
    const material: Material = {id: uuid(), articleId, topicId: null, type: 'link', title: input.title?.trim() || input.url,
      sourceUrl: input.url, relativeFilePath: null, note: input.note?.trim() || null, createdAt: now()};
    this.db.prepare('INSERT INTO materials VALUES (?,?,?,?,?,?,?,?,?)').run(material.id, material.articleId, material.topicId, material.type,
      material.title, material.sourceUrl, material.relativeFilePath, material.note, material.createdAt);
    return material;
  }
  get(id: string): Material {
    const r = this.db.prepare('SELECT * FROM materials WHERE id = ?').get(id) as any;
    if (!r) throw new Error('素材不存在：' + id);
    return this.row(r);
  }
  delete(id: string): void { this.db.prepare('DELETE FROM materials WHERE id = ?').run(id); }
}

export class ReviewRepository {
  constructor(private db: Database.Database) {}
  list(articleId: string): ReviewCheck[] {
    return (this.db.prepare('SELECT * FROM review_checks WHERE article_id = ? ORDER BY check_key').all(articleId) as any[]).map(r =>
      ({id: r.id, articleId: r.article_id, checkKey: r.check_key, checked: r.checked, checkedAt: r.checked_at}));
  }
  set(articleId: string, checkKey: string, checked: boolean): ReviewCheck[] {
    const existing = this.db.prepare('SELECT * FROM review_checks WHERE article_id = ? AND check_key = ?').get(articleId, checkKey) as any;
    if (existing) {
      this.db.prepare('UPDATE review_checks SET checked = ?, checked_at = ? WHERE id = ?').run(checked ? 1 : 0, checked ? now() : null, existing.id);
    } else {
      this.db.prepare('INSERT INTO review_checks VALUES (?,?,?,?,?)').run(uuid(), articleId, checkKey, checked ? 1 : 0, checked ? now() : null);
    }
    return this.list(articleId);
  }
  allChecked(articleId: string, keys: readonly string[]): boolean {
    const rows = this.list(articleId);
    return keys.every(k => rows.some(r => r.checkKey === k && r.checked === 1));
  }
}

export class MetricRepository {
  constructor(private db: Database.Database) {}
  private row(r: any): MetricSnapshot {
    return {id: r.id, articleId: r.article_id, recordedAt: r.recorded_at, metricScope: r.metric_scope, reads: r.reads,
      shares: r.shares, favorites: r.favorites, likes: r.likes, followersDelta: r.followers_delta, followersTotal: r.followers_total, notes: r.notes};
  }
  list(articleId?: string): MetricSnapshot[] {
    const rows = articleId
      ? this.db.prepare('SELECT * FROM metric_snapshots WHERE article_id = ? ORDER BY recorded_at DESC, rowid DESC').all(articleId)
      : this.db.prepare('SELECT * FROM metric_snapshots ORDER BY recorded_at DESC, rowid DESC').all();
    return (rows as any[]).map(r => this.row(r));
  }
  add(input: Partial<Omit<MetricSnapshot, 'id' | 'recordedAt'>> & {metricScope: 'article' | 'account'; recordedAt?: string}): MetricSnapshot {
    if (!['account','article'].includes(input.metricScope)) throw new Error('指标范围无效');
    if (input.metricScope === 'account' && input.articleId != null) throw new Error('账号级指标不能关联文章');
    if (input.metricScope === 'article' && (input.followersTotal != null || input.followersDelta != null)) throw new Error('粉丝量和净增关注仅在账号级录入');
    for (const key of ['reads','shares','favorites','likes','followersTotal','followersDelta'] as const) {
      const value = input[key];
      if (value != null && (!Number.isSafeInteger(value) || (key !== 'followersDelta' && value < 0))) throw new Error('指标必须为有效整数，粉丝总量不能为负数');
    }
    if (input.recordedAt !== undefined && !Number.isFinite(Date.parse(input.recordedAt))) throw new Error('记录时间无效');
    if (input.metricScope === 'article' && !input.articleId) throw new Error('文章级指标必须关联文章');
    const snapshot: MetricSnapshot = {id: uuid(), articleId: input.articleId ?? null, recordedAt: input.recordedAt === undefined ? now() : new Date(input.recordedAt).toISOString(), metricScope: input.metricScope,
      reads: input.reads ?? null, shares: input.shares ?? null, favorites: input.favorites ?? null, likes: input.likes ?? null,
      followersDelta: input.followersDelta ?? null, followersTotal: input.followersTotal ?? null, notes: input.notes ?? null};
    this.db.prepare('INSERT INTO metric_snapshots (id,article_id,recorded_at,metric_scope,reads,shares,favorites,likes,followers_delta,notes,followers_total) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(snapshot.id, snapshot.articleId, snapshot.recordedAt,
      snapshot.metricScope, snapshot.reads, snapshot.shares, snapshot.favorites, snapshot.likes, snapshot.followersDelta, snapshot.notes, snapshot.followersTotal);
    return snapshot;
  }
  delete(id: string): void { this.db.prepare('DELETE FROM metric_snapshots WHERE id = ?').run(id); }
}

export class DashboardRepository {
  constructor(private db: Database.Database) {}
  info(nowDate = new Date()): DashboardInfo {
    const articles = this.db.prepare('SELECT * FROM articles').all() as any[];
    const counts = Object.fromEntries((['draft','outline','writing','review','ready','published','archived'] as ArticleStatus[]).map(s => [s, 0])) as Record<ArticleStatus, number>;
    for (const a of articles) counts[a.status as ArticleStatus] = (counts[a.status as ArticleStatus] ?? 0) + 1;
    const [weekStart,weekEnd]=weekBounds(nowDate,new PreferencesRepository(this.db).timezone());
    const inWeek = (iso: string | null) => iso !== null && new Date(iso) >= weekStart && new Date(iso) < weekEnd;
    const weekPlanned = articles.filter(a => inWeek(a.planned_at)).length;
    const weekPublished = articles.filter(a => a.status === 'published' && inWeek(a.published_at)).length;
    const upcoming = articles.filter(a => a.planned_at && a.status !== 'published' && a.status !== 'archived' && new Date(a.planned_at) >= nowDate && new Date(a.planned_at) < new Date(nowDate.getTime()+7*86400000))
      .sort((a, b) => (a.planned_at! < b.planned_at! ? -1 : 1));
    const pendingReview = articles.filter(a => a.status === 'review').length;
    const recent = [...articles].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)).slice(0, 5);
    const row = (r: any): Article => ({id: r.id, topicId: r.topic_id, title: r.title, summary: r.summary, contentJson: r.content_json,
      contentPlain: r.content_plain, status: r.status, plannedAt: r.planned_at, publishedAt: r.published_at, publishedUrl: r.published_url,
      createdAt: r.created_at, updatedAt: r.updated_at});
    return {followersTotal:latestFollowers(new MetricRepository(this.db).list()),weekPlanned, weekPublished, nextPlannedAt: upcoming[0]?.planned_at ?? null, pendingReview, readyCount: counts.ready,
      counts, recentArticles: recent.map(row), upcoming: upcoming.slice(0, 7).map(row)};
  }
}

/** 从 Tiptap/ProseMirror JSON 提取纯文本（用于字数统计与全文搜索）。 */
export function plainFromContentJson(contentJson: string): string {
  if (!contentJson) return '';
  let doc: any;
  try { doc = JSON.parse(contentJson); } catch { return ''; }
  const lines: string[] = [];
  const walk = (node: any) => {
    if (!node) return;
    if (node.type === 'text' && typeof node.text === 'string') lines.push(node.text);
    if (node.type === 'paragraph' || node.type === 'heading') lines.push('\n');
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return lines.join('').replace(/\n{3,}/g, '\n\n').trim();
}
export function countWords(plain: string): number {
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  return cjk + latin;
}
