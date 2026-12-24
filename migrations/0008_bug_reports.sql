-- Bug reports from the menu "Report a bug" tab. Private: never published,
-- shown only in the admin console. Contact is optional and user-supplied.
CREATE TABLE IF NOT EXISTS bug_reports (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  message TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  page TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'done'))
);
CREATE INDEX IF NOT EXISTS idx_bug_reports_status_created ON bug_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bug_reports_ip_created ON bug_reports (ip_hash, created_at DESC);
