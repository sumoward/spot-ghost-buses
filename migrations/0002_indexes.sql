-- Spot Ghost Buses D1 Schema Migration (v2)
-- Adds missing composite indexes for rolling dedupe and GTFS stop search / nearby lookup.

CREATE INDEX IF NOT EXISTS idx_reports_dedupe_occurred ON reports (dedupe_key, occurred_at);
CREATE INDEX IF NOT EXISTS idx_stops_code ON stops (stop_code);
CREATE INDEX IF NOT EXISTS idx_stops_lat_lon ON stops (lat, lon);
