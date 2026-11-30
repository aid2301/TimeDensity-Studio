export * from './sync';
import type {SyncApi} from './sync';
export const TIMEZONES = ['Asia/Shanghai', 'UTC'] as const;
export type Timezone = typeof TIMEZONES[number];
export interface SystemInfo { version: string; stage: string; schema: number; root: string; dataPath: string; timezone: Timezone }
export interface StudioApi { info(): Promise<SystemInfo>; saveTimezone(value: Timezone): Promise<SystemInfo> }
export interface VersionInfo {
  productId: string;
  appVersion: string;
  stage: string;
  schemaTarget: number;
  schemaReadMin: number;
  schemaReadMax: number;
  schemaWriteMin: number;
  schemaWriteMax: number;
  platform: string;
  productionReady: boolean;
}
/** --run-migrations 无窗口迁移入口的机器可读输出契约（升级器据此判断成功与否） */
export interface MigrationReport { ok: boolean; from?: number; to?: number; applied?: number[]; error?: string }
export const ARTICLE_STATUSES = ['draft','outline','writing','review','ready','published','archived'] as const;
export type ArticleStatus = typeof ARTICLE_STATUSES[number];
export const TOPIC_STATUSES = ['active','converted','archived'] as const;
export type TopicStatus = typeof TOPIC_STATUSES[number];
export const REVIEW_CHECK_KEYS = ['fact-check','title-review','compliance','originality','final-read'] as const;
export type ReviewCheckKey = typeof REVIEW_CHECK_KEYS[number];

export interface Topic {
  id: string; title: string; category: string | null; audience: string | null; painPoint: string | null;
  angle: string | null; sourceType: string | null; sourceNote: string | null; score: number | null;
  status: TopicStatus; createdAt: string; updatedAt: string;
}
export interface TopicInput {
  title: string; category?: string | null; audience?: string | null; painPoint?: string | null;
  angle?: string | null; sourceType?: string | null; sourceNote?: string | null; score?: number | null;
}
export interface Article {
  category?: string | null;
  id: string; topicId: string | null; title: string; summary: string | null;
  contentJson: string | null; contentPlain: string | null; status: ArticleStatus;
  plannedAt: string | null; publishedAt: string | null; publishedUrl: string | null;
  createdAt: string; updatedAt: string;
}
export interface ArticleInput {
  topicId?: string | null; title: string; summary?: string | null; status?: ArticleStatus;
  plannedAt?: string | null;
}
export interface CalendarArticle extends Article {
  calendarAlias: string | null;
}
export interface Material {
  id: string; articleId: string | null; topicId: string | null; type: string; title: string | null;
  sourceUrl: string | null; relativeFilePath: string | null; note: string | null; createdAt: string;
}
export interface ArticleVersion {
  id: string; articleId: string; revisionNumber: number; contentJson: string | null;
  title: string | null; reason: string | null; createdAt: string;
}
export interface ReviewCheck { id: string; articleId: string; checkKey: string; checked: number; checkedAt: string | null }
export interface MetricSnapshot {
  id: string; articleId: string | null; recordedAt: string; metricScope: 'article' | 'account';
  reads: number | null; shares: number | null; favorites: number | null; likes: number | null;
  followersDelta: number | null; followersTotal: number | null; notes: string | null;
}
export interface SaveContentResult { article: Article; wordCount: number; savedAt: string; revisionNumber: number }
export interface ExportResult { path: string; format: 'markdown' | 'html'; fileName: string }
export interface DashboardInfo {
  followersTotal: number | null;
  weekPlanned: number; weekPublished: number; nextPlannedAt: string | null;
  pendingReview: number; readyCount: number;
  counts: Record<ArticleStatus, number>;
  recentArticles: Article[];
  upcoming: Article[];
}
export interface StudioApiFull extends StudioApi, SyncApi {
  referenceFetch(url: string): Promise<import('./reference').ReferenceArticle>;
  referenceSuggestAngle(sourceTitle: string, sourceText: string): Promise<string>;
  referenceGenerate(url: string, sourceTitle: string, sourceText: string, angle: string): Promise<import('./reference').ReferenceDraft>;
  referenceCreate(url: string, sourceTitle: string, angle: string, draft: import('./reference').ReferenceDraft): Promise<Article>;
  calendarArticles(): Promise<CalendarArticle[]>;
  calendarSaveAlias(articleId: string, alias: string): Promise<void>;
  wechatSettingsGet():Promise<import('./publication').WechatSettings>;
  wechatSettingsSet(value:import('./publication').WechatSettingsInput):Promise<import('./publication').WechatSettings>;
  wechatImportCredentials():Promise<import('./publication').WechatSettings|null>;
  publicationGet(articleId:string,fromCurrent?:boolean):Promise<import('./publication').PublicationSource>;
  publicationPrepare(articleId:string,json:string,theme?:import('./publication').PublicationTheme):Promise<import('./publication').PublicationPreview>;
  publicationExample(theme?:import('./publication').PublicationTheme):Promise<import('./publication').PublicationPreview>;
  publicationImport():Promise<string|null>;
  publicationImage():Promise<string|null>;
  publicationCopy(jobId:string):Promise<void>;
  publicationPush(jobId:string,retryUnknown?:boolean):Promise<import('./publication').PublicationResult>;
  layoutGet(articleId:string):Promise<import('./layouts').ArticleLayoutId>;
  layoutSet(articleId:string,value:import('./layouts').ArticleLayoutId):Promise<import('./layouts').ArticleLayoutId>;
  layoutPreview(articleId:string):Promise<string>;
  layoutCopy(articleId:string):Promise<void>;
  aiWriteArticle(articleId:string,mode:'draft'|'rewrite',brief:string):Promise<AiSuggestion>;
  aiUsage():Promise<{requests:number;reported:number;input:number;output:number;cached:number;cacheRate:number|null}>;
  positioningGet():Promise<import('./positioning').Positioning>;
  positioningSet(value:import('./positioning').Positioning):Promise<import('./positioning').Positioning>;
  quit():Promise<void>;
  /** 退出 flush 回执：渲染进程保存完成后调用。 */
  onFlush(handler: () => Promise<boolean>): () => void;
  // 选题
  topicsList(): Promise<Topic[]>;
  topicsCreate(input: TopicInput): Promise<Topic>;
  topicsUpdate(id: string, input: Partial<TopicInput> & {status?: TopicStatus}): Promise<Topic>;
  topicsArchive(id: string): Promise<Topic>;
  // 文章
  articlesList(): Promise<Article[]>;
  articlesGet(id: string): Promise<Article>;
  articlesCreate(input: ArticleInput): Promise<Article>;
  articlesUpdate(id: string, input: Partial<ArticleInput>): Promise<Article>;
  articlesSetCategory(id: string, category: string | null): Promise<Article>;
  articlesDelete(id: string): Promise<void>;
  articlesSaveContent(id: string, contentJson: string, title?: string, summary?: string | null): Promise<SaveContentResult>;
  articlesSnapshot(id: string, reason: string): Promise<ArticleVersion>;
  articlesVersions(id: string): Promise<ArticleVersion[]>;
  articlesRestoreVersion(id: string, versionId: string): Promise<SaveContentResult>;
  articlesPublish(id: string, publishedAt: string, publishedUrl?: string | null): Promise<Article>;
  // 素材
  materialsList(articleId: string): Promise<Material[]>;
  materialsAddFile(articleId: string): Promise<Material | null>;
  materialsAddLink(articleId: string, input: {url: string; title?: string; note?: string}): Promise<Material>;
  materialsOpen(id: string): Promise<boolean>;
  materialsDelete(id: string): Promise<void>;
  // 审稿
  reviewsList(articleId: string): Promise<ReviewCheck[]>;
  reviewsSet(articleId: string, checkKey: string, checked: boolean): Promise<ReviewCheck[]>;
  // 导出与仪表盘
  exportArticle(id: string, format: 'markdown' | 'html'): Promise<ExportResult>;
  dashboardInfo(): Promise<DashboardInfo>;
  // AI（P3）
  aiSettingsGet(): Promise<AiSettings>;
  aiSettingsSet(settings: AiSettingsInput): Promise<AiSettings>;
  aiTestConnection(): Promise<AiTestResult>;
  aiSuggestTopics(input: AiTopicSuggestionInput): Promise<AiTopicSuggestion[]>;
  aiSuggestOutline(articleId: string): Promise<AiSuggestion>;
  aiPolish(articleId: string, selection: {from: number; to: number; text: string}): Promise<AiSuggestion>;
  aiFactChecks(articleId: string): Promise<AiSuggestion>;
  aiDecide(suggestionId: string, decision: 'accepted' | 'rejected'): Promise<AiSuggestion>;
  aiAccept(suggestionId: string): Promise<SaveContentResult>;
  aiPending(articleId: string): Promise<AiSuggestion[]>;
  // 指标（P4）
  metricsList(articleId?: string): Promise<MetricSnapshot[]>;
  metricsAdd(input: Partial<Omit<MetricSnapshot, 'id' | 'recordedAt'>> & {metricScope: 'article' | 'account'; recordedAt?: string}): Promise<MetricSnapshot>;
  metricsDelete(id: string): Promise<void>;
}
export interface AiSettings {
  baseUrl: string; model: string; timeoutMs: number; temperature: number;
  hasApiKey: boolean; apiKeyHint: string | null; promptVersion: string;
}
export interface AiSettingsInput {
  baseUrl: string; model: string; timeoutMs: number; temperature: number;
  apiKey?: string | null;
}
export interface AiTestResult { ok: boolean; message: string; latencyMs?: number }
export interface AiSuggestion {
  id: string; articleId: string | null; action: string; model: string | null;
  selectionAnchor: string | null; originalText: string | null; suggestedText: string | null;
  reason: string | null; decision: 'pending' | 'accepted' | 'rejected'; createdAt: string;
}
export interface AiTopicSuggestionInput {
  audience: string;
  question: string;
  links?: string;
  audienceBrief?: string;
  topic?: Pick<Topic, 'title' | 'category' | 'painPoint' | 'angle' | 'sourceNote'>;
  reference?: import('./reference').ReferenceArticle;
}
export interface AiTopicSuggestion { title: string; audience: string; painPoint: string; angle: string; needsVerification: string; recommendationReason?: string; growthAction?: string; materialBasis?: string }
