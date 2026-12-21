-- Spot Ghost Buses D1 Schema (v1)
-- Privacy-first: no user accounts, no emails, no precise GPS (~100m coarse rounding only), salted IP/device hashes.

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  report_mode TEXT NOT NULL CHECK (report_mode IN ('now', 'later')),
  route TEXT NOT NULL,
  stop_id TEXT,
  stop_name TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT '',
  behaviour TEXT NOT NULL CHECK (behaviour IN ('disappeared', 'shown_never_came', 'never_came', 'drove_past_full')),
  note TEXT NOT NULL DEFAULT '',
  lat_coarse REAL,
  lon_coarse REAL,
  source TEXT NOT NULL DEFAULT 'pwa' CHECK (source IN ('pwa', 'agent', 'paste')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'duplicate', 'withdrawn')),
  dedupe_key TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  device_token_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_status_occurred ON reports (status, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_route_status ON reports (route, status);
CREATE INDEX IF NOT EXISTS idx_reports_dedupe ON reports (dedupe_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_ip_created ON reports (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports (status, created_at);

CREATE TABLE IF NOT EXISTS stops (
  stop_id TEXT PRIMARY KEY,
  stop_code TEXT,
  stop_name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  routes_hint TEXT NOT NULL DEFAULT '',
  feed_version TEXT NOT NULL DEFAULT 'seed-2026-12'
);

CREATE INDEX IF NOT EXISTS idx_stops_name ON stops (stop_name);

CREATE TABLE IF NOT EXISTS routes (
  route_short_name TEXT PRIMARY KEY,
  route_long_name TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT 'Dublin Bus',
  feed_version TEXT NOT NULL DEFAULT 'seed-2026-12'
);

CREATE TABLE IF NOT EXISTS moderation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('approve', 'reject', 'duplicate', 'auto_approve', 'auto_flag', 'withdraw')),
  actor TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moderation_report ON moderation_log (report_id, created_at DESC);
