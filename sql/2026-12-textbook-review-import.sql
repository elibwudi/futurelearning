-- 2026-12-08/09 新增表：教材审核记录、教材导入任务（Prisma schema 之外，用原生 SQL 访问）
CREATE TABLE IF NOT EXISTS content_review (
  id serial PRIMARY KEY, course_id text NOT NULL, node_id text NOT NULL,
  decision text NOT NULL, comment text, flagged text,
  reviewer_id text, reviewer_name text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS content_review_course_node ON content_review(course_id, node_id, created_at DESC);

CREATE TABLE IF NOT EXISTS import_job (
  id text PRIMARY KEY, user_id text NOT NULL, user_name text, kind text NOT NULL, source text, title text,
  status text NOT NULL, stage text, progress int DEFAULT 0, message text, course_id text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS import_job_user ON import_job(user_id, created_at DESC);
