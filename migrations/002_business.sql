-- schema 2：业务数据模型（P1）。001_preferences.sql 已交付，不可改写；本文件只允许新增，不允许修改已发布内容。
-- 字段与约束依据《开发执行方案 V1.0》§4；主键 UUID 由应用生成；时间一律 UTC ISO-8601 文本。
CREATE TABLE topics (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT,
  audience TEXT,
  pain_point TEXT,
  angle TEXT,
  source_type TEXT,
  source_note TEXT,
  score INTEGER,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE topic_sources (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  url TEXT,
  title TEXT,
  publisher TEXT,
  published_at TEXT,
  verified_at TEXT,
  notes TEXT
);
CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  topic_id TEXT REFERENCES topics(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT,
  content_json TEXT,
  content_plain TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft','outline','writing','review','ready','published','archived')),
  planned_at TEXT,
  published_at TEXT,
  published_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
  topic_id TEXT REFERENCES topics(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT,
  source_url TEXT,
  relative_file_path TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE article_versions (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  content_json TEXT,
  title TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY,
  article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
  topic_id TEXT REFERENCES topics(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  model TEXT,
  prompt_template_version TEXT,
  input_excerpt TEXT,
  output_text TEXT,
  estimated_usage TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE ai_suggestions (
  id TEXT PRIMARY KEY,
  ai_run_id TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  selection_anchor TEXT,
  original_text TEXT,
  suggested_text TEXT,
  reason TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('pending','accepted','rejected')),
  decided_at TEXT
);
CREATE TABLE review_checks (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  check_key TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT
);
CREATE TABLE metric_snapshots (
  id TEXT PRIMARY KEY,
  article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
  recorded_at TEXT NOT NULL,
  metric_scope TEXT NOT NULL CHECK (metric_scope IN ('article','account')),
  reads INTEGER,
  shares INTEGER,
  favorites INTEGER,
  likes INTEGER,
  followers_delta INTEGER,
  notes TEXT
);
CREATE INDEX idx_topic_sources_topic ON topic_sources(topic_id);
CREATE INDEX idx_articles_topic ON articles(topic_id);
CREATE INDEX idx_articles_status ON articles(status);
CREATE INDEX idx_materials_article ON materials(article_id);
CREATE INDEX idx_materials_topic ON materials(topic_id);
CREATE INDEX idx_article_versions_article ON article_versions(article_id, revision_number);
CREATE INDEX idx_ai_runs_article ON ai_runs(article_id);
CREATE INDEX idx_ai_runs_topic ON ai_runs(topic_id);
CREATE INDEX idx_ai_suggestions_run ON ai_suggestions(ai_run_id);
CREATE INDEX idx_ai_suggestions_article ON ai_suggestions(article_id);
CREATE INDEX idx_review_checks_article ON review_checks(article_id);
CREATE INDEX idx_metric_snapshots_article ON metric_snapshots(article_id);
