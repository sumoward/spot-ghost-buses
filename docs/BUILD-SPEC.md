# Spot Ghost Buses — Build Spec / Task for Antigravity
Brian Ward, 21 December 2026

## Assignment
Build the public, fully-fledged Spot Ghost Buses app: the cheapest credible way for anyone in Dublin to report a "ghost bus" (shown on TFI Live / stop display, never arrives) in as close to one tap as possible, with a backend Brian owns that collects, moderates and publishes the evidence. One codebase serving web, Android and iPhone. Free/local-first ethos: running cost should be €0/month at expected scale.

**Read first (same Drive folder, 01 - Handoffs):**
- "Ghost Bus Project - Handover to Antigravity - 2026-12-21" (campaign, evidence, FOIs, rules)
- "Ghost Bus Project - Handover Assets - 2026-12-21.zip" (graphics, CSVs, FOI copies, WhatsApp text, stencil images)
- Existing Muse prototype: space slug `spot-ghost-buses` (behaviour reference; code not exported — rebuild from this spec)

**Hard rules:** No buying domains/hosting, no posting, no submitting, no merging/publishing without Brian's explicit approval. No secrets in Drive/chat/repo (Cloudflare tokens etc. go in Brian's own account/secrets store only). Report-only until Brian says go on each external step. Believe Brian's screen. Label Legion vs Dell machines.

## Product requirements

### Core flow (simplicity paramount)
1. First visit: user saves "my usual journey" — route, stop, direction. Stored on device (localStorage/IndexedDB), no account.
2. Home screen: one huge **"Ghost bus!"** button over the green stencil artwork (below). One press logs a report with current time, saved route/stop/direction, without sending GPS coordinates; works offline (queued, syncs later). Immediate confirmation + **Undo** (10s).
3. Detailed report form for non-usual journeys: route, stop (autocomplete), direction, behaviour (vanished from app / shown but never came / never came / drove past full), date-time (default now), optional note, optional screenshot upload (phase 2), on-device GPS stop suggestions.
4. My reports list on device with delete; CSV export of own reports.
5. Public dashboard: tally by route, behaviour, hour of day, day; recent verified sightings; map (phase 2); open CSV/JSON download of moderated data.
6. Agent-friendly: one-line text format `GHOST route=14 stop="…" behaviour=disappeared time=…`, paste-and-submit box, `llms.txt` with instructions, documented API (below) so other AIs can submit/query on a user's behalf.

### Artwork / identity
- Green background, black stencil: a man with two children caught in driving rain at a bus stop, umbrella blown inside out. Brian approved this exact image 21 Dec 2026 ("exactly what I had in mind", parent made a man). File in handover zip; also `imagine_media/media-generation-edit-the-first-image-exactly-k-0-b12f15d1-249a-4f41-b551-137708235307.webp` in Brian's workspace.
- Use as hero/background behind the big button; derive app icon, favicon, social/OG image, QR poster from it. Keep text readable over it (cream sheet for form/tally below hero, as prototype).
- Name: **Spot Ghost Buses**. Domain candidate `spotghostbuses.ie` — RDAP-checked 21 Dec 2026, appeared unregistered, **NOT bought**. Do not buy; Brian decides. (.ie needs Irish connection/ID; SmartHost quoted €2.75 first year ex VAT, renew €19.99 ex VAT. Fallbacks also appeared free: spotghostbuses.com, ghostbus.ie, ghostbuses.ie, whereismybus.ie, busghost.ie, spotghostbus.ie, ghostbusdublin.ie, dublinghostbus.ie. ghostbus.app registered.)

## Architecture (recommended, researched 21 Dec 2026)
- **PWA first**: installable to Android/iPhone home screen, offline queue (service worker + IndexedDB outbox), one codebase, no app-store fees. Native wrap later only if demand proves (Capacitor; Apple $99/yr, Google $25 once — Brian approves spend).
- **Cloudflare Pages** (static PWA hosting, unlimited bandwidth free) + **Workers** (API; 100k requests/day free) + **D1** (SQLite; 5GB, 100k writes/day free) + **Turnstile** (bot check, free). Expected **€0/month**; Workers Paid $5/month only if viral. No Cloudflare account confirmed yet — Brian creates/owns it; Antigravity prepares repo + deploy instructions, Brian runs account steps.
- Alternatives considered/rejected: Firebase Spark €0 (functions need Blaze), Supabase free pauses when idle / Pro $25, Hetzner €4–5/mo self-patched, Fly ~$2+egress, Vercel Hobby personal-only / Pro $20. Cloudflare wins on cost + simplicity.
- Repo: new GitHub repo under sumoward (Brian approves creation; note GitHub App create_repository returned 403 previously — may need Brian/browser). Brian's GitHub standard: README, wiki, screenshots, Pages site linking repo+wiki, community standards files.

### API (Workers)
- `POST /api/reports` — create report (Turnstile token required when configured; rate-limited; dedupe window: same route/stop/behaviour within N minutes from same hashed IP/device token flagged as possible duplicate, not silently dropped).
- `GET /api/reports?route=&from=&to=` — moderated public reports, paginated.
- `GET /api/stats` — tallies by route/behaviour/hour/day.
- `GET /api/export.csv` / `.json` — open data of moderated reports.
- `POST /api/agent` — accept one-line GHOST format; same validation/moderation.
- `GET /llms.txt`, `GET /api/health`.
- Moderation: reports land `pending`; auto-approve rules (valid route/stop, no profanity/links in note, not duplicate-burst) vs manual queue; admin view behind Cloudflare Access (Brian only). States: pending / approved / rejected / duplicate. Public dashboard shows approved only; counts must say "reports", never claim official cancellations.

### Data model (D1)
`reports(id, created_at, occurred_at, route, stop_id, stop_name, direction, behaviour, note, lat_coarse, lon_coarse, source[pwa|agent|paste], status, dedupe_key, ip_hash, device_token_hash)`; `stops`/`routes` from GTFS; `moderation_log`. No names/emails/accounts. GPS suggestions run on-device; legacy coordinate columns are not written by new reports or published.

### GTFS
Import NTA/TFI GTFS stops/routes for stop autocomplete + nearest-stop by GPS; scheduled refresh job (Worker cron) or manual import script; record feed version/date in repo. Validate route/stop against feed but allow free-text fallback (new routes).

### GDPR / trust / safety
- No accounts, no tracking cookies, privacy page in plain English: what's collected, why (evidence for NTA/TFI/TDs), retention (e.g. raw pending purged 90 days; approved reports kept as public evidence), coarse location consent, IP hashed with rotating salt, no sale/sharing beyond published open data.
- Abuse controls: Turnstile, per-IP/device rate limits, note length cap, link/profanity filter, duplicate detection, moderation queue, kill-switch env flag to pause submissions.
- Accessibility: big touch targets, works one-handed in rain, high contrast over artwork, screen-reader labels, no colour-only meaning.

## Costs summary
- Year one: domain ~€3.38 incl VAT (if Brian buys spotghostbuses.ie) + hosting €0 = **~€3.38**.
- Scale/viral: Workers Paid $5/month. Native stores later: +$124 (Apple $99/yr + Google $25 once). All spend needs Brian's approval first.

## Build order
1. Repo scaffold: PWA shell + artwork + usual-journey + one-tap + offline outbox (local only), tests.
2. Workers API + D1 schema/migrations + Turnstile + rate-limit/dedupe, tests.
3. Dashboard + stats + CSV/JSON export + llms.txt + agent endpoint.
4. GTFS import + autocomplete/nearest stop.
5. Moderation admin (Cloudflare Access) + auto-approve rules.
6. Privacy page, QR poster (stencil art), README/wiki/Pages, screenshots.
7. Deploy to Cloudflare Pages/Workers on Brian's account (Brian present for account/domain steps); smoke-test live; hand Brian the URL + moderation login route.

## Acceptance tests
- One-tap: saved journey → press → report in D1 (pending/approved per rules) with correct route/stop/time; Undo removes/voids it; offline press queues and syncs on reconnect, no duplicates on retry.
- Detailed form validates route/stop/behaviour; GPS denied still submits without coordinates.
- Turnstile failure / rate-limit burst rejected with friendly message; duplicate within window flagged, not double-counted in stats.
- Dashboard tallies match D1 approved rows; CSV export matches dashboard; agent one-line submit round-trips.
- PWA installs on Android + iPhone home screen; icon = stencil art; works offline after first load.
- Privacy: no account, no precise location stored, IP only as salted hash (verify in D1), retention purge job runs.
- Lighthouse/accessibility pass; hero artwork readable, button usable one-handed, mobile + desktop no overflow.

## Open decisions for Brian (do not assume)
1. Buy spotghostbuses.ie? Registrar choice.
2. Cloudflare account creation (Brian) + who deploys.
3. Auto-approve vs all-manual moderation at launch.
4. Screenshot uploads in v1 or phase 2 (storage cost/abuse).
5. Public launch channel: parents WhatsApp first, then wider?

## Context numbers (for dashboard/about page, with caveats)
NTA-commissioned spot checks 2023–2025 (sampled stops, not a census): 49 of 14,462 observations (0.34%) were shown but never came ("No Show"); 305 (2.11%) arrived but were never shown ("Ghost" in the audits, the opposite of the passenger meaning). Do not quote the combined 2.45% as a ghost-bus rate. Route 14 failed the lost-km standard in 23/26 periods and EWT in 24/26; 6,656 ghost/no-show complaints Mar 2025–Feb 2026 are not route-split. 13 FOIs pending (decisions ~20 Jan 2027) may supersede — cite dates/sources on any published figure.
