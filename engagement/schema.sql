-- Dedicated D1 database only. Do not run against PASSKOD or COSMOS Life D1.
CREATE TABLE IF NOT EXISTS article_likes (article TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(article,actor));
CREATE INDEX IF NOT EXISTS article_likes_actor ON article_likes(actor,created_at);
CREATE TABLE IF NOT EXISTS article_comments (id TEXT PRIMARY KEY, article TEXT NOT NULL, actor TEXT NOT NULL, username TEXT NOT NULL, body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 500), created_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')) DEFAULT 'pending');
CREATE INDEX IF NOT EXISTS article_comments_public ON article_comments(article,status,created_at DESC);
CREATE INDEX IF NOT EXISTS article_comments_actor ON article_comments(actor,created_at);
CREATE TABLE IF NOT EXISTS article_reports (comment_id TEXT NOT NULL REFERENCES article_comments(id) ON DELETE CASCADE, actor TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(comment_id,actor));
CREATE INDEX IF NOT EXISTS article_reports_actor ON article_reports(actor,created_at);
CREATE TABLE IF NOT EXISTS article_rate (actor TEXT NOT NULL, action TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(actor,action,hour));
CREATE INDEX IF NOT EXISTS article_rate_hour ON article_rate(hour);
-- Additive private history migration; no existing table is replaced.
CREATE TABLE IF NOT EXISTS history_settings (actor TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
CREATE TABLE IF NOT EXISTS history_entries (actor TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL,title TEXT NOT NULL,created_at TEXT NOT NULL,category TEXT NOT NULL DEFAULT '',countries TEXT NOT NULL DEFAULT '[]',PRIMARY KEY(actor,id));
CREATE INDEX IF NOT EXISTS history_order ON history_entries(actor,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS history_rate (actor TEXT NOT NULL,hour TEXT NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(actor,hour));
