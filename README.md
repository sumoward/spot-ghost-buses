# Spot Ghost Buses

One-tap reporting of Dublin "ghost buses" — buses shown on TFI Live / stop displays that never arrive.

![Green stencil: man with two children in rain, umbrella inside out](assets/stencil.svg)

## Status
Prototype exported 21 Dec 2026. Public backend (Cloudflare Pages + Workers + D1 + Turnstile, €0/month expected) is specified in [docs/BUILD-SPEC.md](docs/BUILD-SPEC.md) and handed to Antigravity. Domain spotghostbuses.ie not yet bought.

## Prototype
Open `index.html` — save your usual route/stop/direction, then one huge "Ghost bus!" button logs time + journey (GPS if granted), with Undo, detailed form, tally, CSV export and agent one-line format. Reports stay on-device in this prototype.

## Evidence
Network sampled Ghost+No Show 2.45% (112 routes, NTA RTPI audits 2023–2025, sampled stops, not a census). Route 14: 1.55% sampled, failed lost-km standard 23/26 periods. See https://github.com/sumoward/dublin-ghost-buses

## Licence
MIT. See [LICENSE](LICENSE). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).
