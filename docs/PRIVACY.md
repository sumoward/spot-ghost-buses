# Privacy — in plain English (Spot Ghost Buses)

> Source of truth for the public page at `public/privacy.html`. Keep both in sync.
> Last updated: 2026-12-28

Spot Ghost Buses is a free, community-run tool for reporting "ghost buses" in Dublin — buses that
show on TFI Live or stop displays but vanish or never arrive. Reports become open public evidence
for commuters, journalists, TDs, and the NTA/TFI. This document explains what we collect, why, how
long we keep it, and your rights, in plain English.

## What we never collect

- **Accounts.** No sign-up, no login, no username, no password.
- **Emails or names on ghost bus reports.** We never ask for them. The separate bug form has an optional
  contact box.
- **Tracking cookies.** No ad trackers, no analytics cookies, no cross-site tracking. The app keeps a
  small amount of data *on your own device* (saved "usual journey", offline outbox, random device
  token) purely so the app works; it never leaves your device except as part of a report.
- **GPS coordinates.** GPS suggestions run on your device. New reports do not send or store your coordinates.

## What we collect (per report)

- **The report itself:** route, stop, direction, behaviour (e.g. "disappeared"), optional short note,
  and when it happened.
- **Selected stop — optional.** Tap GPS to find suggested stops using your device's local catalogue.
  A stop you choose may be published with the report. You can enter it manually or leave it blank.
- **A salted, one-way IP hash.** Your IP address is never stored in plain text (see below).
- **A salted device-token hash.** A random per-device token is hashed the same way so only the
  submitting device can undo/withdraw its report.

## Salted IP hashes (how we stop abuse without identifying you)

- Rate limiting and duplicate detection need to tell "same connection" without knowing *which*
  connection.
- Your IP is passed through SHA-256 together with a secret **salt** (`IP_HASH_SALT`, server secret,
  never committed). The result is a one-way scrambled code that cannot practically be reversed
  without the salt. We still treat it as personal data and delete it (see Retention).
- Only the hash is stored; hashes are used only for rate limiting and duplicate detection and are
  **never included in public exports**.

## Rate limiting & abuse controls

- **Rate limiting:** default max **20 reports per rolling hour** per hashed IP (`RATE_LIMIT_PER_HOUR`);
  bursts get a friendly 429 message, not a silent drop.
- **Duplicate detection:** same route/stop/behaviour in a short window from the same device/connection
  is flagged as a possible duplicate and not double-counted in tallies.
- **Bot check:** when switched on, Cloudflare Turnstile. The browser then loads a Cloudflare script, which
  receives the IP address and technical browser details.
- **Text limits:** notes capped (280 chars) and sanitised.
- **Kill switch:** `SUBMISSIONS_PAUSED` env flag pauses all submissions instantly.

## Moderation

- Reports with only a valid route, stop and standard options are published automatically (`AUTO_APPROVE`).
- Notes, typed-in directions, and many matching reports from one connection are held **pending** for review.
- Profanity or links → flagged for **human review** in a manual moderation queue.
- Moderation is by the project maintainer only, in a token-protected admin area
  (`/api/admin/*`). All actions are recorded in `moderation_log`.
- Only **approved** reports appear on the public dashboard and in exports.

## Retention

- **Approved reports:** kept as open public evidence (no personal identifiers — see exports below).
- **Pending / rejected / duplicate / withdrawn rows:** automatically purged after **90 days**
  (`PENDING_RETENTION_DAYS`, scheduled Worker cron).
- **Hashes on approved reports:** removed after **30 days** (`HASH_RETENTION_DAYS`).
- **Bug reports** (message, optional contact, page, browser type, IP hash): deleted after **90 days**
  (`BUG_RETENTION_DAYS`).
- **Failed admin sign-ins** (IP hash and time): deleted after about a day.

## Google Maps

Google Maps loads only when you choose **Load interactive map**. Google may then receive your IP address,
device details and map usage data. We do not send reports or GPS location to Google.

## Public exports

- Approved reports are downloadable by anyone as **CSV / JSON** (`/api/export.csv`,
  `/api/export.json`), licensed **CC BY 4.0**.
- Exported fields: report ID, `occurred_at`, `created_at`, report mode, route, stop id/name,
  direction, behaviour, note, and source. No reporter GPS coordinates are included, even for older reports.
- Exports contain **no** IP hashes, device tokens, emails, names, or accounts — those fields do not
  exist in the export.
- Exports are labelled: **"Community ghost-bus reports (not official NTA cancellation figures)"**.
  Public tallies and exports are community evidence, never official NTA/TFI statistics.

## Deleting or undoing your report

- **10-second Undo** in the app cancels the report locally and on the server.
- **Withdraw within 5 minutes:** `DELETE /api/reports/<id>`, only from the device that submitted it
  (verified via the hashed device token). The report is marked `withdrawn` and removed from public
  view immediately; the row is deleted by the 90-day purge.
- **Your device data** (usual journey, outbox, device token) lives only in your browser/app; clearing
  site data removes it instantly.
- There are no accounts and no contact details attached to reports, so there is nothing personal to
  look up. If a specific report identifies you or is wrong, contact us and we will withdraw it.

## Your rights under GDPR

- **Informed:** this page.
- **Access & portability:** all approved data is already public as CSV/JSON.
- **Rectification & erasure:** Undo/withdraw, or contact us to fix/remove a specific report.
- **Objection:** contact us; processing here is minimal and abuse-prevention based, but we will respond.
- **Complaint:** Irish Data Protection Commission (dpc.ie).

Legal bases, in plain terms: GPS access runs on your device only with your **consent** (you tap GPS);
report content and salted hashes are processed for our **legitimate interest** in
publishing community evidence and preventing abuse.

## Contact

- Email: **privacy@spotghostbuses.com**
- GitHub issues (takedown or correction requests): https://github.com/sumoward/spot-ghost-buses/issues

## Changes

If we change how data is handled, we update this page and the "Last updated" date. Significant
changes are also announced in the app.