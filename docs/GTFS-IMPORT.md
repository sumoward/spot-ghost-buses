# GTFS Import Guide — Refreshing Dublin Stops from NTA/TFI GTFS

This guide covers how to refresh the `stops` table in D1 from official Transport for Ireland (TFI / NTA) GTFS data, using `scripts/import-gtfs.mjs`. It complements the ["Refreshing Dublin stops from NTA/TFI GTFS"](../README.md#refreshing-dublin-stops-from-ntatfi-gtfs) section in the README and the GTFS requirements in `docs/BUILD-SPEC.md`.

## 1. Obtaining the official TFI GTFS feed

Download the **static GTFS** dataset for Dublin from the official source — the National Transport Authority / Transport for Ireland open-data channel (e.g. `data.transportforireland.ie` / the NTA open-data page). Unzip it so you have a folder containing at least `stops.txt`.

- The importer currently only needs `stops.txt` (route data lives in the built-in seed; see Failure modes).
- Prefer the newest published feed; record the feed release date/version (see Refresh cadence).
- **VERIFY (licence/attribution):** before publishing anything derived from this feed, confirm the current NTA/TFI open-data licence terms and any attribution requirements on the official download page. Do not assume the repo's MIT licence covers the GTFS data itself. See §7.

## 2. Running the import

The script generates a D1 SQL seed file; it does **not** touch the database itself.

```bash
# From the unzipped GTFS folder; second arg is optional (default: gtfs-YYYY-MM-DD)
node scripts/import-gtfs.mjs /path/to/gtfs-folder > migrations/0002_gtfs_seed.sql

# Equivalent npm alias. `--silent` is REQUIRED: without it npm prints its
# banner to stdout and corrupts the redirected SQL file. The `--` forwards
# the argument to the script (which also tolerates a forwarded `--silent`):
npm run --silent gtfs:import -- /path/to/gtfs-folder > migrations/0003_gtfs_seed.sql
```

What the script does:

- Parses `stops.txt` (handles quoted CSV fields; embedded quotes are unescaped).
- Skips rows with non-finite `stop_lat`/`stop_lon`.
- Filters to the Greater Dublin Area bounding box: lat 53.05–53.70, lon −6.75 to −5.95. Stops outside this box are dropped.
- Uses `stop_code` when present, otherwise falls back to `stop_id`.
- Emits one `INSERT OR REPLACE INTO stops (...)` per stop. When route, trip and stop-time datasets are present, it fills `routes_hint`. Rows include the requested feed version (default `gtfs-YYYY-MM-DD`).
- When `routes.txt`, `trips.txt` and `stop_times.txt` are present, it writes routes that serve at least one in-area stop. If operators share a number, Dublin Bus wins, then Go-Ahead Ireland, then the busiest; collisions are listed on stderr. `agency.txt` supplies operator names.
- Finally, it deletes rows from any other feed version, so **always pass a new version name** ending in the feed date (`tfi-gtfs-2027-01-15`). `/api/health` reports the age and flags feeds older than 45 days.
- Writes a leading comment: `-- Imported from NTA/TFI GTFS (<feed-version>)`.

## 3. The generated migration

Output is a plain SQL file in the `migrations/` directory, e.g. `migrations/0003_gtfs_seed.sql`, targeting the `stops` and `routes` tables defined in `migrations/0001_init.sql`:

```sql
stops(stop_id TEXT PRIMARY KEY, stop_code TEXT, stop_name TEXT NOT NULL,
      lat REAL NOT NULL, lon REAL NOT NULL,
      routes_hint TEXT NOT NULL DEFAULT '',
      feed_version TEXT NOT NULL DEFAULT 'seed-2026-12')
```

(Note: the schema default `'seed-2026-12'` is for pre-GTFS seed rows; the built-in JS seed in `src/lib/dublin-data.js` uses `FEED_VERSION = 'seed-2026-12-21'`, and every row this script writes carries the explicit feed version you pass.)

Naming rules:

- Use a number after the current migrations (`0001_init.sql`, `0002_indexes.sql`).
- Use a new number for each refresh. The import replaces the catalogue, removing retired routes and stops.

## 4. Applying to D1 — local and remote

```bash
# Local dev database (.wrangler state):
npm run db:migrate:local
# = wrangler d1 migrations apply spot-ghost-buses-db --local

# Production database:
npm run db:migrate:remote
# = wrangler d1 migrations apply spot-ghost-buses-db --remote
```

Remote apply prerequisites (see README "Deploying to Cloudflare"):

1. `npx wrangler login` authenticated.
2. The real `database_id` pasted into `wrangler.toml` (the placeholder `00000000-...` will fail).

## 5. Validation checks

After applying, verify before trusting the data:

```bash
npm run check        # syntax checks on worker/PWA
npm test             # vitest suite
npm run dev          # local worker

# Row count + feed version in the DB (local):
npx wrangler d1 execute spot-ghost-buses-db --local \
  --command "SELECT COUNT(*) AS n, MAX(feed_version) AS feed FROM stops"

# Spot-check API endpoints (local dev origin):
#   GET /api/stops/search?q=<stop name substring>
#   GET /api/stops/nearby?lat=53.3498&lon=-6.2653   (e.g. O'Connell St area)
```

Checks to perform:

- Seed SQL contains stop upserts, optional route upserts, and a header comment.
- Row count is plausible (hundreds to a few thousand Dublin stops after the bbox filter) and `feed_version` matches the value you passed.
- A known stop (e.g. a stop on your usual route) appears in `/api/stops/search` with sane lat/lon.
- `/api/stops/nearby` returns stops within the 5 km matching window.

The GTFS import is an **enrichment, not a gate**: per `docs/BUILD-SPEC.md`, reports are validated against the feed but free-text route/stop values are still accepted (new routes not yet in the feed must remain reportable), so a stop missing from `stops` is not an error.

Stop search queries D1 directly and returns up to 10 matches. The nearby API ranks the bounding-box candidates before limiting them. The PWA uses its seed and already-loaded stop-search results to suggest stops on-device without sending GPS. `/api/routes` uses imported routes when present and supplies the catalogue version; otherwise it uses the built-in seed.

## 6. Refresh cadence

Per `docs/BUILD-SPEC.md`, record the feed version/date in the repo. Recommended practice:

- Refresh when TFI publishes a new static GTFS release (typically a few times a year, after timetable changes — check the official download page for the latest release date).
- Also refresh after any incident where stop names/locations are reported wrong by users.
- Each refresh: new feed → regenerate seed with an explicit `feed-version` argument (e.g. `node scripts/import-gtfs.mjs gtfs-folder gtfs-2027-01`) → new numbered migration file → apply local → validate → apply remote.
- Keep the generated seed file committed so the feed version/date is recorded in repo history.
- A scheduled automatic refresh (Worker cron) is contemplated in the build spec but **not implemented**; refresh is manual for now.

## 7. Licence / attribution — VERIFY

**⚠ VERIFY before redistributing:** this section is a caution, not legal advice, and the terms below must be confirmed against the official source at download time.

- The GTFS data is published by the NTA/TFI as open data, but its licence and attribution requirements are set by the NTA, **not** by this repo's MIT licence. Confirm the current terms (e.g. any requirement to attribute "© National Transport Authority / Transport for Ireland", share-alike, or redistribution restrictions) on the official download page before republishing stop data or derived exports.
- The public CSV/JSON exports in this project are labelled CC BY 4.0 for **community reports**; that label does not automatically extend to GTFS-derived stop data. If GTFS terms require attribution, surface it on the dashboard/export pages.
- Do not commit the raw GTFS zip to this repo; commit only the generated SQL seed.

## 8. Failure modes

| Symptom | Cause / fix |
| --- | --- |
| `Missing /path/to/stops.txt` (exit 1) | Point the argument at the folder that directly contains `stops.txt`, not the zip or a parent dir. |
| Seed file generated but empty (comment only) | All rows filtered out — check the GTFS folder is the Dublin/GDA feed and that coordinates parse; the bbox filter (lat 53.05–53.70, lon −6.75…−5.95) drops everything outside Greater Dublin. |
| Re-running the same migration number does nothing | `wrangler d1 migrations apply` tracks applied migrations in D1; re-applying `0002_gtfs_seed.sql` is skipped. Use a new migration number, or apply the SQL directly with `npx wrangler d1 execute ... --file`. |
| Remote apply fails | `database_id` still the placeholder, or not logged in (`npx wrangler login`). |
| Worker ignores new stops | Verify the migration applied to the correct database and query for a known stop ID; on an empty result or D1 error the Worker falls back to seeds. |
| `routes` table stays empty | Check that `routes.txt` was supplied and contains `route_id` and `route_short_name`. |
| Stops missing near borders (e.g. airport, outer County Dublin edges) | Intentional bbox filter; adjust the constants in `scripts/import-gtfs.mjs` if coverage must widen. |
| Huge feed / slow generation | The script streams GTFS records but keeps the route/trip/stop lookup maps in memory. |
| Quoted/odd characters in stop names | Handled: quoted CSV fields and `''` escaping in `sqlStr`; if you see malformed SQL, inspect the raw `stops.txt` line for embedded newlines (the parser is line-based and will mis-split on literal newlines inside quotes). |
