# Spot Ghost Buses

**Live App:** [spotghostbuses.com](https://spotghostbuses.com) · **Read the story:** [Why I Built Spot Ghost Buses](docs/building-spot-ghost-buses.md) · **FOI Evidence Archive:** [sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses) · **Wiki:** [Project Wiki & AI Lessons](https://github.com/sumoward/spot-ghost-buses/wiki) · **Follow on X:** [@SpotGhostBuses](https://x.com/SpotGhostBuses)

![Spot Ghost Buses mobile home screen — Dublin RTPI amber theme over stormy grey-blue family artwork](docs/images/mobile-home.png)

## What is a "ghost bus" — and why I built this

If you take the bus in Dublin, you know the feeling: standing at the stop in driving rain with your kids, watching the TFI Live app or the amber stop display count down — **5 min… 3 min… 1 min… Due…** — and then simply vanish. No bus ever comes.

For the past year, I have been chasing these "ghost buses" (starting with Dublin Bus Route 14 on the school run) through Freedom of Information requests to the National Transport Authority (NTA), local school parents, and TDs. All of the released FOI decisions, lost-kilometre workbooks, and 11 quarterly street-audit workbooks are published openly in the companion historical archive at **[sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses)** (CC BY 4.0):

- **6,656 "Ghost Bus / No show bus" complaints** logged by the NTA contact centre in a single 12-month period (1 Mar 2025 – 23 Feb 2026; FOI 2026-0076 Record 044, network-wide).
- **Route 14 cancelled 75,985 km in 2025 (6.49% actual)** against a 2.0% contractual cap; 25,436 km were classed non-deductible so public reports showed 4.32% (FOI 2026-0030 Record 1).
- **NTA-commissioned spot checks (11 quarterly audits, 2023–2025, Q2 2024 omitted; FOI 2026-0060):** of 14,462 sampled observations on 112 routes, 49 (0.34%) were buses shown on displays that never came ("No Show"). Another 305 (2.11%) did arrive but were never shown; the audits call those "Ghost", the opposite of what passengers mean. Sampled stops, not a census.

FOI records are vital, but they arrive months after the fact. I built **Spot Ghost Buses** so anyone waiting at a Dublin bus stop can log a vanishing bus in three seconds — one-handed, with no account or login, even when mobile signal drops — and build an open, real-time community record alongside the official FOI data.

*(Public tallies and exports here are always explicitly labelled as **community-submitted ghost-bus reports**, never official NTA cancellation statistics.)*

---

## Features

- **Minimal two-field mobile home screen:** Enter a bus route or stop and tap **Ghost bus spotted**. The timestamp is recorded automatically. Optional GPS suggests stops on-device without sending your coordinates. A 10-second **Undo** cancels both local and server records.
- **One codebase for web, iPhone, and Android:** Installable Progressive Web App (tap **Install** in the bottom-left corner), styled in a uniform **Dublin RTPI Amber LED** theme over stormy grey-blue artwork.
- **GTFS-backed stop search:** Supports the 5,952-stop Greater Dublin NTA/TFI feed for stop search and enrichment in Cloudflare D1.
- **Menu drawer for secondary tools:**
  - **Earlier / Details:** quick time presets (`30 mins ago`, `This morning`, `Yesterday evening`, or custom date/time), direction, behaviour, note, and **1-tap Usual Journey** shortcut.
  - **Public Tally & Dashboard:** all-time tallies by stop, route, and behaviour, a 30-day breakdown by hour of day (Dublin time), and paginated CC BY 4.0 CSV/JSON downloads.
  - **My Reports & Offline Outbox:** saves locally if signal drops at the stop and syncs automatically when you reconnect.
  - **Evidence & Privacy:** plain-English GDPR policy ([/privacy.html](public/privacy.html)) and FOI archive summary.
- **Privacy & moderation controls:** No accounts, no tracking cookies, on-device GPS stop suggestions, salted IP hashes, per-IP rate limiting, duplicate-window flagging, profanity/link moderation queue (`/admin`, with optional verified Cloudflare Access), optional Cloudflare Turnstile, emergency kill-switch, and a 90-day retention purge.
- **AI / open-data friendly:** Supports one-line `GHOST route=14 stop="…" behaviour=disappeared` via `/api/agent` and `/llms.txt` (when Turnstile is enabled, unverified external agent posts queue as `pending` under a stricter rate limit unless authorized via optional `AGENT_API_KEY`).

---

## Technical Setup (For Developers)

### Running locally

```bash
npm ci
npm run db:migrate:local
npm run dev
```

Run syntax checks and tests:

```bash
npm run check
npm test
```

### Deploying to Cloudflare (€0/month expected)

1. Authenticate Wrangler: `npx wrangler login`
2. Create the D1 database: `npx wrangler d1 create spot-ghost-buses-db --location weur`
3. Paste the returned `database_id` into `wrangler.toml`.
4. Apply remote D1 migrations: `npm run db:migrate:remote`
5. Set production secrets (never commit these):
   ```bash
   npx wrangler secret put IP_HASH_SALT
   npx wrangler secret put ADMIN_TOKEN
   # Optional Turnstile bot check: also set TURNSTILE_SITE_KEY and TURNSTILE_HOSTNAME in the production variables.
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```
6. Deploy the Worker + static PWA assets: `npm run deploy`
7. Bind custom domains in Cloudflare Workers & Pages → Custom Domains (e.g. `spotghostbuses.com` primary, with `spotghostbuses.ie` redirecting to it). Protect `/admin`, `/admin.html`, and `/api/admin/*` on every hostname with Cloudflare Zero Trust Access, disable bypass hostnames/previews, and set `REQUIRE_ACCESS_IDENTITY=true`. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` first: in this mode a valid signed Access token (one-time PIN for the allowed email) authorizes the admin API on its own — PIN-only sign-in, no bearer token needed — and a bearer token on its own is rejected. Keep `ADMIN_TOKEN` configured as a break-glass fallback for when `REQUIRE_ACCESS_IDENTITY` is rolled back to `false`.
8. Set `REQUIRE_IP_HASH_SALT=true` and `REQUIRE_TURNSTILE_CONFIG=true` in production. When separating existing device and IP salts, first put the current `IP_HASH_SALT` value into `DEVICE_HASH_SALT` before rotating the IP salt, so existing device identities remain valid.

### Enabling the optional dashboard map

In the Cloudflare Workers dashboard, set the `GOOGLE_MAPS_CLIENT_KEY` environment
variable and, optionally, `GOOGLE_MAPS_MAP_ID` (defaults to `DEMO_MAP_ID`). Do not
commit either value. The key is public by design: use a dedicated browser key
restricted to your site's HTTP referrers and to the **Maps JavaScript API**.

The dashboard works without a key. When configured, clicking **Load interactive
map** sends third-party requests to Google Maps for the map and its tiles and may
incur Google Maps charges.

### Refreshing Dublin stops from NTA/TFI GTFS

Download the official TFI `GTFS_All.zip`, unzip it, and generate a D1 seed SQL file (streams `routes.txt`, `stops.txt`, `trips.txt`, and `stop_times.txt`):

```bash
node scripts/import-gtfs.mjs /path/to/gtfs-folder > gtfs_dublin_seed.sql
# npm alias equivalent ( --silent is required, else npm's banner corrupts the SQL):
# npm run --silent gtfs:import -- /path/to/gtfs-folder > gtfs_dublin_seed.sql
npx wrangler d1 execute spot-ghost-buses-db --remote --file=gtfs_dublin_seed.sql --yes
```

See [docs/GTFS-IMPORT.md](docs/GTFS-IMPORT.md) and [docs/API-CONTRACT.md](docs/API-CONTRACT.md) for full details.

## Licence

MIT. See [LICENSE](LICENSE). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).
Production deploys via Cloudflare Workers Builds on push to `main`.
