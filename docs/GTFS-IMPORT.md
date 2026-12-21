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
npm run --silent gtfs:import -- /path/to/gtfs-folder > migrations/0002_gtfs_seed.sql
```

What the script does:

- Parses `stops.txt` (handles quoted CSV fields; embedded quotes are unescaped).
- Skips rows with non-finite `stop_lat`/`stop_lon`.
- Filters to the Greater Dublin Area bounding box: lat 53.05–53.70, lon −6.75 to −5.95. Stops outside this box are dropped.
- Uses `stop_code` when present, otherwise falls back to `stop_id`.
- Emits one `INSERT OR REPLACE INTO stops (...)` per row, with `routes_hint = ''` and a `feed_version` column set to your second argument (or today's date, `gtfs-YYYY-MM-DD`).
- Writes a leading comment: `-- Imported from NTA/TFI GTFS (<feed-version>)`.

## 3. The generated migration

Output is a plain SQL file in the `migrations/` directory, e.g. `migrations/0002_gtfs_seed.sql`, targeting the `stops` table defined in `migrations/0001_init.sql`:

```sql
stops(stop_id TEXT PRIMARY KEY, stop_code TEXT, stop_name TEXT NOT NULL,
      lat REAL NOT NULL, lon REAL NOT NULL,
      routes_hint TEXT NOT NULL DEFAULT '',
      feed_version TEXT NOT NULL DEFAULT 'seed-2026-12')
```

(Note: the schema default `'seed-2026-12'` is for pre-GTFS seed rows; the built-in JS seed in `src/lib/dublin-data.js` uses `FEED_VERSION = 'seed-2026-12-21'`, and every row this script writes carries the explicit feed version you pass.)

Naming rules:

- Keep files numbered (`0001_init.sql`, then seed files like `0002_gtfs_seed.sql`); Wrangler applies them in name order.
- For each refresh, use a **new** migration number (e.g. `0003_gtfs_seed_2027-01.sql`) — see Failure modes for why reusing `0002_gtfs_seed.sql` does not re-apply.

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

- Seed SQL file is non-empty and contains only `INSERT OR REPLACE INTO stops ...` statements plus the header comment.
- Row count is plausible (hundreds to a few thousand Dublin stops after the bbox filter) and `feed_version` matches the value you passed.
- A known stop (e.g. a stop on your usual route) appears in `/api/stops/search` with sane lat/lon.
- `/api/stops/nearby` returns stops within the 5 km matching window.

The GTFS import is an **enrichment, not a gate**: per `docs/BUILD-SPEC.md`, reports are validated against the feed but free-text route/stop values are still accepted (new routes not yet in the feed must remain reportable), so a stop missing from `stops` is not an error.

Note: the worker loads at most **2000** rows from `stops` for its catalog (`SELECT ... FROM stops LIMIT 2000`, no `ORDER BY`); if the import exceeds that, only part of the catalog is used and fallback to the built-in seed (`src/lib/dublin-data.js`) happens when the table is empty or the query fails.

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
| Worker ignores new stops | Catalog is capped at `LIMIT 2000` without `ORDER BY`; or the DB query errored and the worker fell back to the built-in seed catalog. Check row count (≤ 2000) and D1 binding. |
| `routes` table stays empty | The script only imports `stops.txt`; it does not populate `routes` (despite the header comment mentioning `routes.txt`). Route data comes from the built-in seed in `src/lib/dublin-data.js`. |
| Stops missing near borders (e.g. airport, outer County Dublin edges) | Intentional bbox filter; adjust the constants in `scripts/import-gtfs.mjs` if coverage must widen. |
| Huge feed / slow generation | Script reads `stops.txt` fully into memory and prints line-by-line; fine for Dublin-sized feeds, but avoid piping through tools that buffer poorly. |
| Quoted/odd characters in stop names | Handled: quoted CSV fields and `''` escaping in `sqlStr`; if you see malformed SQL, inspect the raw `stops.txt` line for embedded newlines (the parser is line-based and will mis-split on literal newlines inside quotes). |
