# Spot Ghost Buses

One-tap mobile-first PWA and Cloudflare Workers + D1 backend for reporting Dublin "ghost buses" — buses shown on TFI Live or stop displays that vanish or never arrive.

![Green stencil: man with two children in rain, umbrella inside out](public/assets/stencil.svg)

## Features (Launchable Beta)

- **One codebase for web, Android, and iPhone** — installable Progressive Web App (`manifest.webmanifest` + Service Worker + home screen icons), zero app-store fees.
- **Two-choice home screen:**
  - **Report a ghost bus NOW:** uses optional coarse GPS (~100m rounding) to suggest the nearest Dublin bus stop, confirms route/direction/behaviour, and submits in minimal taps.
  - **Report one from earlier:** quick time presets (`30 mins ago`, `This morning`, `Yesterday evening`, or custom date/time) for incidents reported after leaving the stop.
  - **1-tap Usual Journey shortcut:** save your regular route/stop once to unlock a yellow 1-tap button on the home screen.
- **Offline-first outbox & 10-second Undo:** works with weak/no signal at the bus stop, queues reports locally, retries automatically when online, and supports 10-second Undo (cancels both local and server records).
- **Public community tally & open data:** live tallies by route and behaviour, recent approved reports, and CC BY 4.0 CSV/JSON exports — explicitly labelled as community reports, not official NTA statistics.
- **Abuse & privacy controls:** no accounts, no tracking cookies, salted IP hashes, per-IP rate limiting, duplicate-window flagging, profanity/link manual moderation queue, optional Cloudflare Turnstile, kill-switch env flag, and 90-day retention purge for unapproved rows.
- **AI / paste-friendly:** supports one-line `GHOST route=14 stop="…" behaviour=disappeared` via `/api/agent` and `/llms.txt`.

## Running locally

```bash
npm install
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
   # Optional Turnstile bot check:
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```
6. Deploy the Worker + static PWA assets in one command:
   ```bash
   npm run deploy
   ```
7. Optionally bind a custom domain (e.g. `spotghostbuses.ie`) in Cloudflare Workers & Pages -> Custom Domains, and put `/api/admin/*` behind Cloudflare Access.

## Refreshing Dublin stops from NTA/TFI GTFS

Download the official TFI GTFS zip, unzip it, and generate a D1 seed migration:

```bash
node scripts/import-gtfs.mjs /path/to/gtfs-folder > migrations/0002_gtfs_seed.sql
npm run db:migrate:local
```

## Evidence Archive

FOI records, performance workbooks, and 11 quarterly RTPI audits are published at [sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses):
- 6,656 "Ghost Bus / No show bus" complaints logged by the NTA (1 Mar 2025 – 23 Feb 2026; FOI 2026-0076 Record 044, network-wide).
- Route 14 cancelled 75,985 km in 2025 (6.49% actual vs 2.0% contractual cap; FOI 2026-0030 Record 1).
- Network sampled Ghost + No Show: 2.45% across 112 routes in 11 quarterly RTPI audits (2023–2025, sampled stops, not a census; FOI 2026-0060).

## Licence

MIT. See [LICENSE](LICENSE). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).
