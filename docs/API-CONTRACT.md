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
  "lat_coarse": 53.278,            // rounded to 3 decimals (~100 m); null unless both coords given
  "lon_coarse": -6.256,            // must be within Greater Dublin bounds (lat 53.05–53.7, lon -6.75–-5.95)
  "source": "pwa" | "agent" | "paste"
}
```

`ip_hash`, `device_token_hash`, `dedupe_key`, and `status` are stored but **never returned by public endpoints** (they are excluded from every SELECT column list; admin lists also exclude them).

---

## 2. Endpoint summary

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/llms.txt` | none | AI-agent instructions (text/plain) |
| GET | `/api/health` | none | Liveness + config flags |
| GET | `/api/routes` | none | Route catalogue |
| GET | `/api/stops/nearby` | none | Nearest stops to a coordinate |
| GET | `/api/stops/search` | none | Stop search |
| POST | `/api/reports` | Turnstile (optional) | Create report (JSON) |
| GET | `/api/reports` | none | Query approved reports |
| DELETE | `/api/reports/{id}` | `X-Device-Token` | Undo/withdraw own report |
| POST | `/api/agent` | Turnstile (optional) | Create report from one-line `GHOST …` text |
| GET | `/api/stats` | none | Aggregates of approved reports |
| GET | `/api/export.json` | none | Bulk JSON export (CC BY 4.0) |
| GET | `/api/export.csv` | none | Bulk CSV export (CC BY 4.0) |
| GET | `/api/admin/reports` | `Authorization: Bearer <ADMIN_TOKEN>` | List reports by status |
| POST | `/api/admin/reports/{id}/moderate` | `Authorization: Bearer <ADMIN_TOKEN>` | Approve / reject / mark duplicate |

---

## 3. Public read endpoints

### 3.1 `GET /api/health`

No DB required for the route itself; probes `SELECT 1` if `env.DB` is bound.

```json
{
  "ok": true,
  "service": "spot-ghost-buses",
  "db_ok": true,
  "submissions_paused": false,
  "auto_approve": true,
  "turnstile_site_key": "",
  "feed_version": "seed-2026-12-21"
}
```

`submissions_paused` / `auto_approve` reflect env vars (`SUBMISSIONS_PAUSED`, `AUTO_APPROVE`, case-insensitive `"true"`). `feed_version` is the constant `FEED_VERSION` from `src/lib/dublin-data.js` (currently the seed value; a GTFS re-import would change it — **UNVERIFIED** what production serves).

### 3.2 `GET /api/routes`

```json
{ "ok": true, "feed_version": "…", "routes": [ { "route": "14", "name": "…", "directions": ["…", "…"] } ] }
```

Served from the built-in `DUBLIN_ROUTES` seed (27 routes). Not DB-backed (**UNVERIFIED** whether the GTFS-seeded `routes` table is ever consulted — code path uses the seed constant only).

### 3.3 `GET /api/stops/nearby?lat=&lon=`

- `lat`, `lon` must be finite numbers, else `400 { ok:false, error:"Provide valid lat and lon query parameters." }`.
- Catalog: D1 `stops` table (max 2000 rows, `routes_hint` split into `routes[]`); falls back to built-in `DUBLIN_STOPS` seed on empty/failed query.
- Returns the **5** nearest stops within **5000 m** (haversine), sorted by distance.

```json
{ "ok": true, "stops": [ { "stop_id": "2825", "stop_code": "2825", "stop_name": "…", "lat": 53.2782, "lon": -6.2564, "routes": ["14","16","74"], "distance_m": 123 } ] }
```

### 3.4 `GET /api/stops/search?q=`

- Matches case-insensitively against `stop_name`, `stop_code`/`stop_id`, and route text. Empty/missing `q` returns the first 10 catalog stops.
- Returns up to **10** stops, same shape as §3.3 minus `distance_m`.
- No error path for bad `q` (always `200`).

### 3.5 `GET /llms.txt`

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
| `lat` / `lat_coarse`, `lon` / `lon_coarse` | both or neither; 3-decimal rounding; Dublin bounds check |
| `occurred_at` / `time` | ISO time; must be ≤ now + 10 min and ≥ now − 30 days, else 400 |
| `report_mode` | `"later"` to force later-mode; otherwise derived from presence of a time |
| `source` | `pwa` (default) / `agent` / `paste`; anything else coerced to `pwa` |
| `client_id` | UUID → idempotent outbox retry (see §6.3) |
| `turnstile_token` | optional Cloudflare Turnstile token |
| `device_token` | or `X-Device-Token` header; used for undo ownership + dedupe actor |

Non-object / unparseable JSON body → `400 { ok:false, error:"Invalid JSON body." }`.

**Processing order (first failure wins):**

1. `SUBMISSIONS_PAUSED=true` → `503` ("Submissions are temporarily paused…").
2. No `DB` binding → `500`.
3. Payload validation → `400` with `errors[]` (human-readable messages).
4. Turnstile check (see §7) → `403` on failure.
5. Rate limit → `429` (see §6.2).
6. Idempotent replay check → `200` (see §6.3).
7. Dedupe check → may mark `duplicate` (see §6.1).
8. Moderation/auto-approve decision (see §7).
9. Insert row + `moderation_log` entry.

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

---

## 5. Public queries & exports

All three (`GET /api/reports`, `GET /api/export.json`, `GET /api/export.csv`) share one query implementation (`queryApprovedReports`):

- **Only `status = 'approved'` rows** are ever returned.
- **Filters:** `route` (trimmed, uppercased), `behaviour` (trimmed, lowercased; only applied if it is a canonical key — aliases/unknown values are silently ignored, not an error), `from` / `to` (raw string bounds on `occurred_at`, compared as ISO strings — semantics assume ISO-8601 lexicographic ordering, **UNVERIFIED** for non-ISO input).
- **Pagination:** `limit` (clamped ≥1) and `offset` (clamped ≥0). Defaults/caps: `/api/reports` 50/200; exports 500/5000.
- **Order:** `occurred_at DESC`.
- Missing `DB` binding → `500`.

Returned row fields: `id, occurred_at, created_at, report_mode, route, stop_id, stop_name, direction, behaviour, note, lat_coarse, lon_coarse, source` (no status, no hashes).

### 5.1 `GET /api/reports`

```json
{ "ok": true, "label": "Community ghost-bus reports (not official NTA cancellation figures)", "reports": [ … ], "total": 123, "limit": 50, "offset": 0 }
```

`total` = count of all approved rows matching the filters (ignores limit/offset).

### 5.2 `GET /api/stats`

Aggregates over the **latest 10 000 approved** rows (`LIMIT 10000`, `occurred_at DESC`). Hour/day bucketing uses the `Europe/Dublin` timezone.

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
- `by_day`: last 30 distinct days, ascending.
- Stop keying prefers `stop_id` (`id:…`) else lowercased `stop_name`; label formats as `Stop <id> · <name>`.
- `500` if no `DB`.

### 5.3 `GET /api/export.json`

Same filters/shape as §5.1 plus wrapper, delivered as an attachment:

```json
{ "exported_at": "ISO-8601", "licence": "CC BY 4.0", "label": "…", "reports": […], "total": …, "limit": …, "offset": … }
```

Header: `Content-Disposition: attachment; filename="spot-ghost-buses-reports.json"`.

### 5.4 `GET /api/export.csv`

Same filters as §5.1. CSV header row (13 columns):

```
id,occurred_at,created_at,report_mode,route,stop_id,stop_name,direction,behaviour,note,lat_coarse,lon_coarse,source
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
  - Existing row with a **different** device hash → the client_id is ignored and a fresh UUID is generated.
- `client_id` without a device token (or a non-UUID `client_id`) → always a fresh UUID (**UNVERIFIED** why idempotency is gated on device presence; appears intentional to prevent id-guessing replays).
- Note: the replay path runs **after** validation/Turnstile/rate-limit checks (§4.1 order), so a paused/malformed retry can still fail before replay.

---

## 7. Moderation & privacy

### 7.1 Automatic moderation (`handleCreateReport`)

Decision order per submission:

1. **Duplicate match** (§6.1) → `duplicate`.
2. **Heuristic flag** (`needsManualModeration` over `stop_name + direction + note`):
   - URL/link pattern (`http(s)://`, `www.`, or `.<tld>/`) → `pending`, reason `contains_link`.
   - Profanity pattern (fixed word list) → `pending`, reason `profanity_filter`.
3. **`AUTO_APPROVE=true`** (default) and not flagged → `approved`, reason `clean_report`.
4. Otherwise → `pending`, reason `manual_moderation_enabled`.

Every submission writes a `moderation_log` row (`actor='system'`, action ∈ `auto_approve | auto_flag | duplicate`).

### 7.2 Privacy properties (verified in code)

- **No accounts, no cookies** (README); no PII collected beyond what the client sends.
- IPs are never stored raw — only `SHA-256(salt:ip)`; device tokens only as `SHA-256(salt:device:token)`. Hashes never appear in any response.
- GPS is rounded to 3 decimals (~111 m lat / ~67 m lon at Dublin latitude) before storage; both-or-neither rule; Greater Dublin bounds enforced.
- Free text (`stop_name`, `direction`, `note`) sanitized: control chars → space, whitespace collapsed, length-capped (120/80/280).
- Public list/stats/export endpoints expose only coarse fields; `note` is user text and is included in public responses/exports by design.
- Turnstile is optional: if `TURNSTILE_SECRET_KEY` is unset, verification is skipped (`{ok:true, skipped:true}`); if set but no token supplied → `403 "Please complete the bot check and try again."`. Site key is publicly disclosed via `/api/health`.
- Admin token comparison is constant-time (`timingSafeEqualStr`).
- **Retention:** a scheduled worker (cron `0 3 * * *`, `wrangler.toml`) deletes rows with status `pending|rejected|duplicate|withdrawn` older than `PENDING_RETENTION_DAYS` (default 90, min 7). Approved rows are never purged by this job.

### 7.3 Admin endpoints

Auth: `Authorization: Bearer <ADMIN_TOKEN>` compared constant-time against `env.ADMIN_TOKEN`. Missing header/prefix, unset `ADMIN_TOKEN`, or mismatch → `401 { ok:false, error:"Unauthorized" }`. Actor recorded as `Cf-Access-Authenticated-User-Email` header if present, else `"admin-token"`. README recommends additionally fronting `/api/admin/*` with Cloudflare Access in production (**UNVERIFIED** deployment practice).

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

(Defaults confirmed in `src/worker.js` and `wrangler.toml` `[vars]`.)

---

## 10. UNVERIFIED / inferred items (consolidated)

1. README says "10-second Undo"; server enforces **5 minutes** (`handleWithdrawReport`). Client-side limit assumed but not inspected here.
2. Idempotent replay (§6.3) requires a device token; behavior for `client_id`-only retries (fresh UUID) is code-confirmed but the rationale is inferred.
3. `from`/`to` filters rely on ISO string comparison; behavior with malformed dates is untested.
4. `GET /api/reports?behaviour=` silently ignores non-canonical values (e.g. `ghost`) rather than erroring — confirmed in code, intent inferred.
5. `/api/routes` and stop catalog fall back to seed constants; production GTFS-seeded tables are assumed but the worker only reads `stops` (not `routes`) from D1.
6. Cloudflare Access in front of `/api/admin/*` is a README recommendation, not enforced by the Worker code.
7. Reports submitted without a device token store the IP hash as `device_token_hash`, making them effectively un-undoable — inferred from code, no test coverage inspected.
8. `FEED_VERSION` value is the current seed constant; production value after GTFS import unconfirmed.