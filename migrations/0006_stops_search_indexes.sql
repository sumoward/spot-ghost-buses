-- Speed up case-insensitive canonical stop lookups and per-device burst rate checks
CREATE INDEX IF NOT EXISTS idx_stops_code_lower ON stops(lower(stop_code));
CREATE INDEX IF NOT EXISTS idx_stops_name_lower ON stops(lower(stop_name));
CREATE INDEX IF NOT EXISTS idx_reports_device_created ON reports(device_token_hash, created_at);
