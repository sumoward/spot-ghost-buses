ALTER TABLE report_cancellations ADD COLUMN ip_hash TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_report_cancellations_ip_created ON report_cancellations (ip_hash, created_at);
