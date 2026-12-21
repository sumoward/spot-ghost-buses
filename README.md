# Spot Ghost Buses

One-tap mobile-first PWA and Cloudflare Workers + D1 backend for reporting Dublin "ghost buses" — buses shown on TFI Live or stop displays that vanish or never arrive.

📖 **Read the launch post:** [Why I Built Spot Ghost Buses](docs/building-spot-ghost-buses.md) (also on GitHub Pages at [sumoward.github.io/spot-ghost-buses/docs/building-spot-ghost-buses](https://sumoward.github.io/spot-ghost-buses/docs/building-spot-ghost-buses))

![Stormy grey-blue stencil: man with two children in rain, umbrella inside out](public/assets/stencil-storm.jpg)

## Features (Launchable Beta)

- **One codebase for web, Android, and iPhone** — installable Progressive Web App (`manifest.webmanifest` + Service Worker + home screen icons), zero app-store fees.
- **Minimal two-field mobile home screen:** enter a bus route or stop and tap **Ghost bus spotted**. The timestamp is recorded automatically. Optional GPS suggests stops on your device without sending your coordinates.
- **Menu drawer for secondary tools:**
  - **Earlier / Details:** quick time presets (`30 mins ago`, `This morning`, `Yesterday evening`, or custom date/time), direction, behaviour, note, and **1-tap Usual Journey** shortcut.
  - **Public Tally:** all-time tallies by stop, route, and behaviour, a 30-day breakdown by hour of day (Dublin time), and paginated CC BY 4.0 CSV/JSON exports. These are community reports, not official NTA statistics.
  - **My Reports & Offline Outbox:** works with weak/no signal at the bus stop, queues reports locally, retries automatically when online, and supports 10-second Undo (cancels both local and server records).
- **Moderation & privacy controls:** no accounts, no tracking cookies, salted IP hashes, per-IP rate limiting, duplicate-window flagging, profanity/link manual moderation queue (`/admin.html` + `/api/admin/*` behind Cloudflare Access), optional Cloudflare Turnstile, kill-switch env flag, and 90-day retention purge for unapproved rows.
- **AI / paste-friendly:** supports one-line `GHOST route=14 stop="…" behaviour=disappeared` via `/api/agent` and `/llms.txt` (when Turnstile is enabled, unverified external agent posts queue as `pending` under a stricter rate limit unless authorized via optional `AGENT_API_KEY`).

## Running locally

```bash
npm ci
npm run db:migrate:local
npm run dev
```

Run checks and tests:

```bash
npm run check
npm test
```

## Deploying to Cloudflare (€0/month expected)

1. Create a free Cloudflare account and authenticate Wrangler (`npx wrangler login`).
2. Create the D1 database:
   ```bash
   npx wrangler d1 create spot-ghost-buses-db
   ```
3. Paste the returned `database_id` into `wrangler.toml`.
4. Apply the D1 migration to production:
   ```bash
   npm run db:migrate:remote
   ```
5. Set production secrets (never commit these):
   ```bash
   npx wrangler secret put IP_HASH_SALT
   npx wrangler secret put ADMIN_TOKEN
   # Optional Turnstile bot check: also set TURNSTILE_SITE_KEY and TURNSTILE_HOSTNAME in the production variables.
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```
6. Deploy the Worker + static PWA assets in one command:
   ```bash
   npm run deploy
   ```
7. Bind your custom domains in Cloudflare Workers & Pages → Custom Domains. Protect `/admin`, `/admin.html`, and `/api/admin/*` on every hostname with Cloudflare Access, disable bypass hostnames/previews, and set `REQUIRE_ACCESS_IDENTITY=true`. Keep `ADMIN_TOKEN` configured: the Worker requires both the gateway-provided identity header and the bearer in this mode.
8. Set `REQUIRE_IP_HASH_SALT=true` and `REQUIRE_TURNSTILE_CONFIG=true` in production. When separating existing device and IP salts, first put the current `IP_HASH_SALT` value into `DEVICE_HASH_SALT` before rotating the IP salt, so existing device identities remain valid.

## Refreshing Dublin stops from NTA/TFI GTFS

Download the official TFI GTFS zip, unzip it, and generate a D1 seed migration (imports `routes.txt`, `stops.txt`, and `routes_hint` via `trips.txt`/`stop_times.txt`):

```bash
node scripts/import-gtfs.mjs /path/to/gtfs-folder > migrations/0003_gtfs_seed.sql
npm run db:migrate:local
```

## Evidence Archive

FOI records, performance workbooks, and 11 quarterly RTPI audits are published at [sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses):
- 6,656 "Ghost Bus / No show bus" complaints logged by the NTA (1 Mar 2025 – 23 Feb 2026; FOI 2026-0076 Record 044, network-wide).
- Route 14 cancelled 75,985 km in 2025 (6.49% actual vs 2.0% contractual cap; FOI 2026-0030 Record 1).
- Network sampled Ghost + No Show: 2.45% across 112 routes in 11 quarterly RTPI audits (2023–2025, sampled stops, not a census; FOI 2026-0060).

## Licence

MIT. See [LICENSE](LICENSE). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).
