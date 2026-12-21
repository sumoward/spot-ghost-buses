CREATE TABLE IF NOT EXISTS report_cancellations (
  report_id TEXT NOT NULL,
  device_token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (report_id, device_token_hash)
);
