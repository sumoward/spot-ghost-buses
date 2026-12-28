-- Failed admin sign-in attempts, used to slow token guessing. Rows are purged daily.
CREATE TABLE IF NOT EXISTS admin_auth_failures (
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_auth_failures_ip_created ON admin_auth_failures (ip_hash, created_at);
-- Supports the per-connection repeat check on new reports.
CREATE INDEX IF NOT EXISTS idx_reports_ip_occurred ON reports (ip_hash, occurred_at);
