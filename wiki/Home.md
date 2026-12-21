# Spot Ghost Buses

One-tap mobile-first PWA and Cloudflare Workers + D1 backend for reporting Dublin "ghost buses" — buses shown as due on TFI Live or stop displays that vanish or never arrive.

## Live Links
- **Live App:** [spotghostbuses.com](https://spotghostbuses.com) (`spotghostbuses.ie` redirects to `.com`; preview URL: `https://spot-ghost-buses.spot-ghost-buses.workers.dev`)
- **Launch Blog Post:** [Why I Built Spot Ghost Buses](../docs/building-spot-ghost-buses.md)
- **FOI Evidence Archive (CC BY 4.0):** [sumoward/dublin-ghost-buses](https://github.com/sumoward/dublin-ghost-buses)

## Architecture & Docs
- **Runtime:** Single Cloudflare Worker serving static PWA assets + REST API + D1 (SQLite, WEUR) with all 5,952 Greater Dublin NTA/TFI GTFS stops and 778 routes.
- **Privacy & Moderation:** No accounts, no tracking cookies, optional on-device GPS stop suggestions, salted IP hashes, 90-day retention purge cron, and the `/admin` moderation console behind Cloudflare Access.
- **Docs:** [README](../README.md) · [API Contract](../docs/API-CONTRACT.md) · [GTFS Import Guide](../docs/GTFS-IMPORT.md) · [Privacy & GDPR](../docs/PRIVACY.md) · [Build Spec](../docs/BUILD-SPEC.md)
