-- Speed up case-insensitive canonical route lookups
CREATE INDEX IF NOT EXISTS idx_routes_short_upper ON routes(upper(route_short_name));
