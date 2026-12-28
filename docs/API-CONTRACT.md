# API Contract — Spot Ghost Buses

Source of truth: `src/worker.js` (routing + handlers), `src/lib/validation.js`, `src/lib/dublin-data.js`, `migrations/0001_init.sql`, `wrangler.toml`, `README.md`.

All facts below were read directly from those files. Anything not directly confirmed by code is explicitly marked **UNVERIFIED**.

Verified 21 December 2026: `GET /api/stats` and `GET /api/reports` are implemented in `src/worker.js`, consumed by `public/dashboard.html` (served at `/dashboard` and `/dashboard.html`), and send `Access-Control-Allow-Origin: *` with `OPTIONS` preflight support so the public read API can be used cross-origin. Only approved reports are exposed.

## 1. Conventions

- **Base path:** all API routes live under `/api/`. Any unmatched `/api/*` path returns `404` JSON `{ "ok": false, "error": "Not found." }`. Non-API paths fall through to static PWA assets (`env.ASSETS`), or plain `404 Not found` if no assets binding.
- **Response envelope:** JSON responses use `{ ok: boolean, ... }`. Errors use `{ ok: false, error: string }`; validation errors may add `errors: string[]` (all messages, first one also in `error`).
- **Content type:** JSON responses are `application/json; charset=utf-8`. CSV export is `text/csv; charset=utf-8`.
- **Security headers on every JSON/CSV response:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`.
- **Timestamps:** ISO-8601 strings (`created_at`, `occurred_at`, UTC).
- **Report statuses:** `pending | approved | rejected | duplicate | withdrawn` (DB CHECK constraint, `migrations/0001_init.sql`).
- **Report sources:** `pwa | agent | paste` (DB CHECK constraint).
- **Behaviour values (canonical):** `disappeared`, `shown_never_came`, `never_came`, `drove_past_full`. Aliases accepted on input (see §4.2).
- **Public labelling:** list/stats/export responses carry `label: "Community ghost-bus reports (not official NTA cancellation figures)"`.

### 1.1 Report object shape (normalized/stored)

```jsonc
{
  "id": "uuid",                    // client-supplied UUID (idempotency) or server-generated
  "created_at": "ISO-8601",        // submission time (UTC)
  "occurred_at": "ISO-8601",       // incident time (UTC)
  "report_mode": "now" | "later",  // "later" iff an explicit time was supplied
  "route": "14",                   // normalized: uppercase, whitespace stripped, max 12 chars; must match ^[A-Z0-9]{1,8}$ or 400
  "stop_id": "2825" | null,        // ≤24 chars, sanitized
  "stop_name": "Ballinteer (Broadford Rd)", // ≤120 chars; pure-numeric names normalize to "Stop <n>"
  "direction": "",                 // ≤80 chars, sanitized
  "behaviour": "disappeared",      // canonical key (aliases resolved server-side)
  "note": "",                      // ≤280 chars, sanitized
  "source": "pwa" | "agent" | "paste"
}
```

`ip_hash`, `device_token_hash`, `dedupe_key`, and `status` are stored but **never returned by public endpoints** (they are excluded from every SELECT column list; admin lists also exclude them).

---

## 2. Endpoint summary

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/llms.txt` | none | AI-agent instructions (text/plain) |
| GET | `/privacy` | none | Plain-English GDPR privacy notice (`privacy.html`) |
| GET | `/api/health` | none | Liveness + config flags + active DB `feed_version` |
| GET | `/api/routes` | none | Route catalogue (with CORS + inferred directions) |
| GET | `/api/stops/catalogue` | none | Full canonical stop catalogue (1-day cache + CORS) |
| GET | `/api/stops/nearby` | none | Nearest stops to a coordinate |
| GET | `/api/stops/search` | none | Stop search (optional `q`, `route`, `limit`) |
| POST | `/api/reports` | Turnstile (optional) | Create report (JSON) |
| GET | `/api/reports` | none | Query approved reports |
| DELETE | `/api/reports/{id}` | `X-Device-Token` | Undo/withdraw own report |
| POST | `/api/agent` | Turnstile (optional) | Create report from one-line `GHOST …` text |
| GET | `/api/stats` | none | Aggregates of approved reports (optional `?route=`) |
| GET | `/api/export.json` | none | Bulk JSON export (CC BY 4.0) |
| GET | `/api/export.csv` | none | Bulk CSV export (CC BY 4.0) |
| GET | `/api/admin/reports` | `Authorization: Bearer <ADMIN_TOKEN>` | List reports by status |
| POST | `/api/admin/reports/{id}/moderate` | `Authorization: Bearer <ADMIN_TOKEN>` | Approve / reject / mark duplicate |

---

## 3. Public read endpoints

### 3.1 `GET /api/health`

No DB required for the route itself; probes `SELECT 1` and active `feed_version` if `env.DB` is bound.

```json
{
  "ok": true,
  "service": "spot-ghost-buses",
  "db_ok": true,
  "submissions_paused": false,
  "auto_approve": true,
  "turnstile_site_key": "",
  "feed_version": "seed-2026-12-21",
  "feed_age_days": 7,
  "feed_stale": false
}
```

`submissions_paused` / `auto_approve` reflect env vars (`SUBMISSIONS_PAUSED`, `AUTO_APPROVE`, case-insensitive `"true"`). `feed_version` reflects the latest `feed_version` imported into D1 (`stops`/`routes`), falling back to `FEED_VERSION` from `src/lib/dublin-data.js`.

### 3.2 `GET /api/routes`

```json
{ "ok": true, "feed_version": "…", "routes": [ { "route": "14", "name": "…", "directions": ["…", "…"] } ] }
```

Served from imported D1 routes when present (in-isolate cached, CORS-enabled), with seed directions for known routes and directions inferred from `route_long_name` for other GTFS routes; otherwise returns the built-in seed.

### 3.3 `GET /api/stops/catalogue`

```json
{ "ok": true, "feed_version": "…", "stops": [ { "stop_id": "2825", "stop_code": "2825", "stop_name": "…", "lat": 53.2782, "lon": -6.2564, "routes": ["14","16","74"] } ] }
```

Returns the full canonical stop catalogue from D1 (in-isolate cached, `Cache-Control: public, max-age=86400`, CORS-enabled) for offline search, stop modals, and city-wide GPS nearby matching; falls back to `DUBLIN_STOPS` seed when D1 has no imported stops.

### 3.4 `GET /api/stops/nearby?lat=&lon=`

- `lat`, `lon` must be finite numbers, else `400 { ok:false, error:"Provide valid lat and lon query parameters." }`.
- Catalog: D1 `stops` table (`routes_hint` split into `routes[]`); falls back to built-in `DUBLIN_STOPS` seed on empty/failed query.
- Returns the **5** nearest stops within **5000 m** (haversine), sorted by distance.

```json
{ "ok": true, "stops": [ { "stop_id": "2825", "stop_code": "2825", "stop_name": "…", "lat": 53.2782, "lon": -6.2564, "routes": ["14","16","74"], "distance_m": 123 } ] }
```

### 3.5 `GET /api/stops/search?q=&route=&limit=`

- Matches case-insensitively against `stop_name`, `stop_code`/`stop_id`, and optional canonical `route` filter.
- Returns up to `limit` (default 10, max 50) stops, same shape as §3.4 minus `distance_m`.
- No error path for bad `q` (always `200`).

### 3.6 `GET /llms.txt`

`text/plain` agent instructions (endpoint list, one-line format, allowed behaviours). Generated from the request origin.

---

## 4. Report submission

### 4.1 `POST /api/reports`

JSON body. Fields (all optional unless noted):

| Field | Notes |
|---|---|
| `route` | normalized as above; invalid format → 400 |
| `stop_id` | ≤24 chars; optional |
| `stop_name` (or `stop`) | required unless `stop_id` given; ≥2 chars unless numeric |
| `direction` | ≤80 chars |
| `behaviour` | defaults to `disappeared`; alias map: `vanished`/`ghost`/`ghosted`→`disappeared`; `shown`/`no_show`/`noshow`→`shown_never_came`; `never_arrived`/`cancelled`→`never_came`; `full`/`drove_past`→`drove_past_full`; unknown → 400 |
| `note` | ≤280 chars |
| `lat` / `lat_coarse`, `lon` / `lon_coarse` | legacy inputs ignored; new reports do not store GPS |
| `occurred_at` / `time` | ISO time; must be ≤ now + 10 min and ≥ now − 30 days, else 400 |
| `report_mode` | `"later"` to force later-mode; otherwise derived from presence of a time |
| `source` | `pwa` (default) / `agent` / `paste`; anything else coerced to `pwa` |
| `client_id` | UUID → idempotent outbox retry (see §6.3) |
| `turnstile_token` | optional Cloudflare Turnstile token |
| `device_token` | or `X-Device-Token` header; used for undo ownership + dedupe actor |

Non-object / unparseable JSON body → `400 { ok:false, error:"Invalid JSON body." }`.

**Processing order (first failure wins):**

1. Missing DB binding or required production secrets → `500` / `503`.
2. Same-device replay of an existing report → `200` (see §6.3).
3. `SUBMISSIONS_PAUSED=true` → `503`.
4. Payload validation → `400` with human-readable `errors[]`.
5. Turnstile verification → `403` on challenge failure, `503` on provider failure.
6. Rate limit → `429` with `Retry-After`.
7. Evaluate duplicate and moderation status, then insert the report and audit entry together.

**Success response — `201`:**

```json
{
  "ok": true,
  "id": "uuid",
  "status": "approved" | "pending" | "duplicate",
  "duplicate": false,
  "created_at": "ISO-8601",
  "report": { /* stored report fields incl. id, created_at, status */ }
}
```

A deduped submission still returns `201` with `status: "duplicate"`, `duplicate: true` — it is **not** an error.

### 4.2 `POST /api/agent`

One-line format for AI agents / paste (documented in `/llms.txt`):

```
GHOST route=14 stop="Ballinteer (Broadford Rd)" behaviour=disappeared direction="Northbound" time=2026-12-21T08:15:00Z note="Counted down to 1 min then vanished"
```

- Must start with `GHOST` (case-insensitive), else `400`.
- Tokens parsed as `key=value`, values may be `"double-quoted"` or `'single-quoted'` or bare.
- Accepted keys: `route`, `stop`/`stop_name`, `stop_id`, `behaviour`/`behavior` (default `disappeared`), `direction`, `time`/`occurred_at` (sets `report_mode: "later"`), `note`, `lat`, `lon`.
- **Content types:**
  - `text/plain` (or anything non-JSON): raw body is the line.
  - `application/json`: `{ "text" | "line": "...", "turnstile_token"?: "...", "device_token"?: "...", "source"?: "paste" }` (`source` defaults to `agent`; `"paste"` is the only other accepted value).
- Parse success then flows through the **identical** `handleCreateReport` pipeline as §4.1 (same validation, Turnstile, rate limit, dedupe, moderation). Parse failure → `400 { ok:false, error }`.

### 4.3 `DELETE /api/reports/{id}` — undo/withdraw

- `{id}` must match `^[a-f0-9-]{8,64}$` (case-insensitive), else it does not match the route at all (falls to the generic `/api/` 404).
- Requires `X-Device-Token` header; missing → `403 "Missing device token."`.
- Ownership: report's stored `device_token_hash` must equal hash of the supplied token, else `403 "Only the device that submitted this report can undo it."`. Reports submitted **without** a device token have `device_token_hash` set to the IP hash, so they cannot be undone via this endpoint (**UNVERIFIED** whether clients always send a device token).
- Window: only within **5 minutes** of `created_at`; older → `409 "Undo window has expired."`. Note: README advertises a "10-second Undo"; the server-side window here is 5 minutes — the 10 s is presumably a client-side UX limit (**UNVERIFIED**).
- Effect: `status → 'withdrawn'` + `moderation_log(action='withdraw', actor='submitter', reason='undo')`.
- `404` if no such report. Success:

```json
{ "ok": true, "id": "uuid", "status": "withdrawn" }
```

When the client has not received a submission response, it sends `?pending=1` with its UUID and device token. This records a cancellation even if the report has not arrived yet, so a delayed submission with that ID and device cannot publish. New cancellations for unknown reports are limited per salted IP hash to `RATE_LIMIT_PER_HOUR` over a rolling hour, separately from report submissions. The cancellation uses the same retention period as withdrawn reports. Apply the D1 migrations before deploying the Worker.

---

## 5. Public queries & exports

All three (`GET /api/reports`, `GET /api/export.json`, `GET /api/export.csv`) share one query implementation (`queryApprovedReports`):

- **Only `status = 'approved'` rows** are ever returned.
- **Filters:** `route` and canonical `behaviour` are validated. `from` / `to` accept ISO dates or timestamps with an explicit zone; date-only bounds include the calendar day (UTC). Invalid or inverted filters return `400`.
- **Pagination:** `limit` must be a positive integer and `offset` a non-negative integer. Defaults/caps: `/api/reports` 50/200; exports 500/5000. Invalid values return `400`. CSV exposes `X-Total-Count` and `Link: …; rel="next"` when more rows exist.
- **Order:** `occurred_at DESC, id DESC`.
- Missing `DB` binding → `500`.

Returned row fields: `id, occurred_at, created_at, report_mode, route, stop_id, stop_name, direction, behaviour, note, source` (no status, hashes, or reporter coordinates).

### 5.1 `GET /api/reports`

```json
{ "ok": true, "label": "Community ghost-bus reports (not official NTA cancellation figures)", "reports": [ … ], "total": 123, "limit": 50, "offset": 0 }
```

`total` = count of all approved rows matching the filters (ignores limit/offset).

### 5.2 `GET /api/stats`

Totals, routes, stops, modes and behaviours cover all approved reports. Hour/day bucketing covers the last 30 days (`time_window_start`) in `Europe/Dublin` time.

```json
{
  "ok": true,
  "label": "Community ghost-bus reports (not official NTA cancellation figures)",
  "total_approved_reports": 42,
  "by_mode": { "now": 30, "later": 12 },
  "by_route": [ { "route": "14", "count": 10 } ],
  "by_stop": [ { "stop": "Stop 2825 · Ballinteer (Broadford Rd)", "count": 7 } ],
  "by_behaviour": [ { "key": "disappeared", "label": "Vanished from live display", "count": 20 } ],
  "by_hour_dublin": [ { "hour": 0, "count": 1 }, … ],
  "by_day": [ { "day": "2026-12-21", "count": 5 } ]
}
```

- `by_route` / `by_stop`: top 20 each, count-desc.
- `by_behaviour`: all four canonical keys, zero-filled.
- `by_hour_dublin`: 24 entries, hour 0–23.
- `by_day`: non-empty days in the last-30-day window, ascending.
- Stop keying prefers `stop_id` (`id:…`) else lowercased `stop_name`; label formats as `Stop <id> · <name>`.
- `500` if no `DB`.

### 5.3 `GET /api/export.json`

Same filters/shape as §5.1 plus wrapper, delivered as an attachment:

```json
{ "exported_at": "ISO-8601", "licence": "CC BY 4.0", "label": "…", "reports": […], "total": …, "limit": …, "offset": … }
```

Header: `Content-Disposition: attachment; filename="spot-ghost-buses-reports.json"`.

### 5.4 `GET /api/export.csv`

Same filters as §5.1. CSV header row (11 columns):

```
id,occurred_at,created_at,report_mode,route,stop_id,stop_name,direction,behaviour,note,source
```

- Values escaped: quotes doubled, fields containing `"` `,` newline wrapped in quotes.
- **CSV/formula-injection guard:** values starting with `=`, `+`, `-`, `@`, tab, or CR get a leading `'` — except plain numeric strings like `-6.256`, which pass through.
- Header: `Content-Disposition: attachment; filename="spot-ghost-buses-reports.csv"`.
- Empty result set still yields the header row + trailing newline.

---

## 6. Abuse controls: dedupe, rate limit, idempotency

### 6.1 Dedupe

- **Key:** `` `${route}|${stop_name.toLowerCase()}|${behaviour}|${actor}` `` where `actor = device_token_hash || ip_hash || 'anon'` (i.e. dedupe is per-device/IP, not global).
- **Window:** rolling ±`DEDUPE_WINDOW_MINUTES` (default 15, min 1) around the **`occurred_at`** of the new report (not submission time) — catches boundary-straddling live duplicates while allowing distinct earlier incidents.
- **Match scope:** existing rows with the same key whose `occurred_at` falls in the window **and** `status IN ('approved','pending')`. Rejections/withdrawals/duplicates do not block.
- **Effect:** new row inserted with `status='duplicate'`, `moderation_log(action='duplicate', reason='duplicate_of:<existing_id>')`. HTTP `201`, `duplicate: true`. The original report is untouched.

### 6.2 Rate limiting

- Counted per `ip_hash` over a **rolling 1 hour** from submission time (`created_at >= now − 1h`), across **all statuses**.
- Threshold: `RATE_LIMIT_PER_HOUR` (default 20, min 1). At/over threshold → `429 { ok:false, error:"Too many reports from this connection recently. Please wait a bit before submitting again." }`.
- `ip_hash = SHA-256("<IP_HASH_SALT>:<ip>")`; IP from `CF-Connecting-IP`, else first `X-Forwarded-For` entry, else `127.0.0.1`. Default salt `spot-ghost-buses-dev-salt` if secret unset (**UNVERIFIED** whether production always sets `IP_HASH_SALT`; README instructs `wrangler secret put IP_HASH_SALT`).

### 6.3 Idempotent outbox retry (`client_id`)

- If `client_id` is a valid UUID **and** a `device_token` was supplied (body or `X-Device-Token` header):
  - Existing row with that id **and** matching `device_token_hash` → replay: `200` with `{ ok:true, id, status, duplicate, created_at, report }` and `idempotent: true`. No new row, no rate-limit/dedupe side effects.
  - Existing row with a **different** device hash → returns `409` if a write with that identifier conflicts.
- `client_id` without a device token (or a non-UUID `client_id`) → always a fresh UUID (**UNVERIFIED** why idempotency is gated on device presence; appears intentional to prevent id-guessing replays).
- Note: same-device replays of existing rows are checked before new-write pause, validation, Turnstile and rate-limit checks.

---

## 7. Moderation & privacy

### 7.1 Automatic moderation (`handleCreateReport`)

Decision order per submission:

1. **Duplicate match** (§6.1) → `duplicate`.
2. **Heuristic flag** (`needsManualModeration` over `stop_name + direction + note`):
   - URL/link pattern (`http(s)://`, `www.`, or `.<tld>/`) → `pending`, reason `contains_link`.
   - Profanity pattern (fixed word list) → `pending`, reason `profanity_filter`.
   - Any `note` → `pending`, reason `has_note`.
3. **Repeat check:** three or more matching route/stop/behaviour reports from one connection within the dedupe window (`ADDRESS_REPEAT_LIMIT`) → `pending`, reason `address_repeat`.
4. **Direction** not in the route's listed directions → `pending`, reason `free_text_direction`.
5. **`AUTO_APPROVE=true`** (default) and not flagged → `approved`, reason `clean_report`.
6. Otherwise → `pending`, reason `manual_moderation_enabled`.

Every submission writes a `moderation_log` row (`actor='system'`, action ∈ `auto_approve | auto_flag | duplicate`).

### 7.2 Privacy properties (verified in code)

- **No accounts, no cookies** (README); no PII collected beyond what the client sends.
- IPs are never stored raw — only `SHA-256(salt:ip)`, with IPv6 reduced to its /64 prefix first; device tokens only as `SHA-256(salt:device:token)`. Hashes never appear in any response.
- The app uses GPS only for on-device stop suggestions. Report endpoints ignore legacy coordinate inputs; public reports and exports exclude GPS including on older rows.
- Free text (`stop_name`, `direction`, `note`) sanitized: control chars → space, whitespace collapsed, length-capped (120/80/280).
- Public list/stats/export endpoints omit reporter coordinates; `note` is user text and is included in public responses/exports by design.
- Turnstile is optional: if `TURNSTILE_SECRET_KEY` is unset, verification is skipped (`{ok:true, skipped:true}`); if set but no token supplied → `403 "Please complete the bot check and try again."`. The site key appears in `/api/health` only when the secret is set, so browsers load the check only when it is enforced. `TURNSTILE_HOSTNAME` accepts a comma-separated list.
- Admin token comparison is constant-time (`timingSafeEqualStr`).
- **Retention:** a scheduled worker (cron `0 3 * * *`, `wrangler.toml`) deletes rows with status `pending|rejected|duplicate|withdrawn` older than `PENDING_RETENTION_DAYS` (default 90, min 7). Approved rows are kept, but `ip_hash`, `device_token_hash` and `dedupe_key` are blanked after `HASH_RETENTION_DAYS` (30). Bug reports are deleted after `BUG_RETENTION_DAYS` (90).

### 7.3 Admin endpoints

Auth: when `REQUIRE_ACCESS_IDENTITY=true` (production), a valid signed `Cf-Access-Jwt-Assertion` for `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` authorizes on its own — PIN-only sign-in through Cloudflare Access, no bearer token needed — and its email is recorded as actor. A correct `Authorization: Bearer <ADMIN_TOKEN>` may accompany it, a wrong one is rejected, and a bearer token on its own is rejected in this mode. State-changing requests authorized by the Access assertion alone must also send `X-Admin-Request: 1` (CSRF guard for cookie authentication; the admin UI sends it). Missing Access configuration fails closed and the plain email header is ignored. When `REQUIRE_ACCESS_IDENTITY` is not `true`, auth is the bearer token alone, compared constant-time against `env.ADMIN_TOKEN`; missing header/prefix, unset `ADMIN_TOKEN`, or mismatch → `401 { ok:false, error:"Unauthorized" }`. Ten failed tokens from one connection in 15 minutes (`ADMIN_MAX_FAILURES`) → `429`; this needs migration 0009.

#### `GET /api/admin/reports?status=`

- `status` defaults to `pending`; allowed: `pending | approved | rejected | duplicate | withdrawn`; anything else → `400 "Invalid status filter."`.
- Returns up to **100** rows, `created_at DESC`, including `status` (but not hashes):

```json
{ "ok": true, "status": "pending", "reports": [ { "id": "…", "created_at": "…", "…report fields…", "status": "pending" } ] }
```

#### `POST /api/admin/reports/{id}/moderate`

- `{id}` matches `^[a-f0-9-]{8,64}$` (case-insensitive).
- JSON body: `{ "action": "approve" | "reject" | "duplicate", "reason"?: string (≤200 chars) }`.
- Missing/unknown `action` → `400 "action must be approve, reject, or duplicate."` (body parse failures coerce to `{}`).
- Action map: `approve→approved`, `reject→rejected`, `duplicate→duplicate`. No row updated → `404 "Report not found."`.
- Logs `moderation_log(action=<action>, actor=<admin actor>, reason=<reason>)`.
- Success: `{ "ok": true, "id": "…", "status": "approved" | "rejected" | "duplicate" }`.
- Note: moderation does **not** re-run dedupe or check report age; an admin can flip any status on any existing row (**UNVERIFIED** whether that is intended).

---

## 8. Error reference

| Status | When | Body |
|---|---|---|
| 400 | Invalid JSON body; payload validation; bad agent line; invalid admin `status`/`action`; bad `lat`/`lon` on nearby | `{ ok:false, error, errors? }` |
| 401 | Admin auth missing/invalid | `{ ok:false, error:"Unauthorized" }` |
| 403 | Turnstile failed; missing device token (undo); device mismatch (undo) | `{ ok:false, error }` |
| 404 | Unknown report id (undo, moderate); unknown `/api/*` path | `{ ok:false, error:"Not found." / "Report not found." }` |
| 409 | Undo window expired (>5 min) | `{ ok:false, error:"Undo window has expired." }` |
| 429 | Per-IP hourly submission limit exceeded | `{ ok:false, error:"Too many reports…" }` |
| 500 | `DB` binding missing (reports GET/DELETE implied via handlers, stats, exports, create) | `{ ok:false, error:"Database binding DB is not configured." }` |
| 503 | `SUBMISSIONS_PAUSED=true` | `{ ok:false, error:"Submissions are temporarily paused while maintenance is underway." }` |

Validation error messages (400, `errors[]`): route format, stop required, behaviour unknown, invalid date/time, future-time (>10 min skew), too-old (>30 days), coords both-or-neither, outside Greater Dublin.

---

## 9. Environment configuration

| Var | Default (code) | Effect |
|---|---|---|
| `DB` (D1 binding) | — | Required for everything except health probe, routes, llms.txt, static assets |
| `ASSETS` binding | `./public` | Static PWA fallback |
| `IP_HASH_SALT` (secret) | `spot-ghost-buses-dev-salt` | Salt for IP/device hashes |
| `ADMIN_TOKEN` (secret) | unset → admin endpoints 401 | Bearer token for `/api/admin/*` |
| `TURNSTILE_SECRET_KEY` (secret) | unset → check skipped | Bot verification on create/agent |
| `TURNSTILE_SITE_KEY` | `""` | Published via `/api/health` |
| `SUBMISSIONS_PAUSED` | `"false"` | Kill-switch → 503 on create/agent |
| `AUTO_APPROVE` | `"true"` | Clean reports auto-approved vs queued |
| `RATE_LIMIT_PER_HOUR` | `20` (min 1) | §6.2 |
| `DEDUPE_WINDOW_MINUTES` | `15` (min 1) | §6.1 |
| `PENDING_RETENTION_DAYS` | `90` (min 7) | Scheduled purge of unapproved rows |
| `HASH_RETENTION_DAYS` | `30` (min 1) | Blank hashes on older reports |
| `BUG_RETENTION_DAYS` | `90` (min 7) | Delete bug reports |
| `ADDRESS_REPEAT_LIMIT` | `3` (min 1) | Matching reports per connection before review |
| `ADMIN_MAX_FAILURES` | `10` (min 1) | Failed admin tokens per 15 minutes |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | unset | Required when `REQUIRE_ACCESS_IDENTITY=true` |

(Defaults confirmed in `src/worker.js` and `wrangler.toml` `[vars]`.)

---

## 10. Operational notes

- The Undo toast lasts 10 seconds; the API withdrawal window is five minutes from server creation.
- Reports submitted without a device token do not support same-device replay or withdrawal.
- Check the import version with `/api/routes`; health reports the bundled seed version.

## Bug reports

`POST /api/bug-report` `{message (3-2000 chars), contact? (<=200), page?, website (honeypot), turnstile_token?}`
stores a private bug report (menu "Report a bug" tab). Rate limited per salted
IP hash (`BUG_RATE_LIMIT_PER_HOUR`, default 5). Never published or exported.

Admin (Bearer `ADMIN_TOKEN`): `GET /api/admin/bug-reports?status=all|new|read|done`,
`POST /api/admin/bug-reports/:id/status` `{status}`. Admin summary includes
`new_bug_reports`. Optional email notification when an `EMAIL` send binding and
`BUG_NOTIFY_TO` are configured; otherwise reports wait in `/admin`.
