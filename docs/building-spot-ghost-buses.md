# Why I Built Spot Ghost Buses — Turning a Year of Dublin Bus FOI Records into a €0/Month Commuter App

*21 December 2026 — Brian Ward*

If you take the bus in Dublin, you know the feeling. You are standing at the stop in driving rain, watching the TFI Live app or the amber real-time display count down: **5 min… 3 min… 1 min… Due…** and then it simply vanishes. No bus ever arrives.

Over the past year, I pursued these "ghost buses" — particularly on Dublin Bus Route 14 — through Freedom of Information requests to the National Transport Authority (NTA), representations to TDs, and correspondence alongside local school parents.

The released records (published openly under CC BY 4.0 at [sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses)) made the scale of the problem hard to ignore:
- **6,656 "Ghost Bus / No show bus" complaints** logged by the NTA contact centre in a single 12-month window (1 March 2025 – 23 February 2026; network-wide, FOI 2026-0076 Record 044).
- **Route 14 lost 75,985 km in 2025 (6.49% actual)** against a 2.0% contractual deductible cap, while published figures showed 4.32% after 25,436 km were classed as non-deductible (FOI 2026-0030 Record 1).
- **NTA-commissioned spot checks (11 quarterly audits, 2023–2025, Q2 2024 omitted; FOI 2026-0060):** of 14,462 sampled observations on 112 routes, 49 (0.34%) were buses shown on displays that never came ("No Show"). Another 305 (2.11%) did arrive but were never shown; the audits call those "Ghost", the opposite of what passengers mean. Sampled stops, not a census.

FOI records are essential, but they are always backwards-looking — and they arrive months after the fact. I wanted a dead-simple way for Dublin commuters to log disappearing buses **live at the stop**, in the rain, in a few seconds, and publish the results as open community data.

So I built **[Spot Ghost Buses](https://spotghostbuses.com)**.

---

## Designed for One Hand in the Rain

Most reporting forms fail because nobody standing at a wet bus stop with kids wants to create an account, verify an email, or fill out ten dropdowns.

![Spot Ghost Buses mobile home screen — Dublin RTPI amber theme over stormy grey-blue family artwork](images/mobile-home.png)

The home screen is intentionally minimal:
1. **Bus route** (e.g. `14`, `39A`, `C1`) — entering a route even triggers a brief stormy lightning flash across the sky.
2. **Stop number (optional)** — backed by all **5,952 Greater Dublin NTA/TFI GTFS stops** (and 778 routes) imported directly into Cloudflare D1.
3. **Optional GPS toggle** — tap the pin icon to suggest nearby stops on the device without sending GPS coordinates or overwriting your route or stop.
4. **One big amber button: `Ghost bus spotted`** — timestamp recorded automatically, with a compact 10-second **Undo** bar at the bottom that cancels both the local and server record if you tapped by mistake.

Everything else — **Earlier / Details**, **Public Tally** (with a 30-day breakdown by hour of day in Dublin time and paginated CSV/JSON exports), **My Reports** (offline queue), and **Evidence & Privacy** — stays neatly tucked inside the **Menu** drawer.

![Spot Ghost Buses desktop view](images/desktop-home.png)

---

## €0/Month Architecture & Privacy by Design

The whole app runs from **one codebase** serving web, iPhone, and Android (as an installable Progressive Web App via the bottom-left **Install** button):

- **Cloudflare Workers + Static Assets:** Serves the PWA frontend and REST API from the same Worker (~1 ms startup time, 100,000 requests/day free).
- **Cloudflare D1 (SQLite, Western Europe):** Stores community reports, moderation logs, and the full 5,952-stop Greater Dublin TFI GTFS catalog (1.22 MB used out of 5 GB free).
- **Offline-first:** Reports save locally on your phone if mobile signal drops at the stop and sync automatically when you reconnect, using idempotent client UUIDs so retries never create duplicates.
- **Privacy first:** No user accounts, no emails, no tracking cookies. GPS coordinates stay on the device; IP addresses are never stored in plain text (only a salted SHA-256 hash for rate-limiting and duplicate flagging); and a daily cron job purges unapproved/pending rows after 90 days.
- **Honest labelling:** Public tallies and exports are always explicitly labelled as **community-submitted ghost-bus reports**, never official NTA cancellation statistics.
- **AI & open-data friendly:** Includes `/api/export.csv`, `/api/export.json`, `/api/stats`, `/api/agent` (one-line `GHOST` format), and `/llms.txt`.

---

## What's Next

- **Public rollout across Dublin:** Starting with Route 14 parents and local commuter groups, then expanding city-wide alongside the 13 new NTA FOI requests due back around 20 January 2027.
- **Google Play Store app:** Wrapping the live PWA as a Trusted Web Activity (TWA) so Android users can install it straight from Google Play with automatic updates.

If you commute by bus in Dublin, try it next time a bus disappears off the board:
- **Live app:** [spotghostbuses.com](https://spotghostbuses.com)
- **App source code (MIT):** [github.com/sumoward/spot-ghost-buses](https://github.com/sumoward/spot-ghost-buses)
- **FOI evidence archive (CC BY 4.0):** [github.com/sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses)

---

## Technical Documentation & Open Specs

- [API Contract & Open Data Endpoints](API-CONTRACT.md)
- [NTA/TFI GTFS Stop & Route Import Guide](GTFS-IMPORT.md)
- [Privacy & GDPR Policy](PRIVACY.md)
- [Original Build Specification](BUILD-SPEC.md)
