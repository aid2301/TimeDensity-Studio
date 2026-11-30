ALTER TABLE metric_snapshots ADD COLUMN followers_total INTEGER
  CHECK (followers_total IS NULL OR
    (typeof(followers_total) = 'integer' AND followers_total >= 0 AND metric_scope = 'account' AND article_id IS NULL));
