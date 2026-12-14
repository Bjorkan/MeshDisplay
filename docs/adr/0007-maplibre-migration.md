# ADR 0007 — MapLibre geographic world

Date: 2026-12-14. Status: accepted architecture; implementation pending (#12).

Supersedes ADR 0004's custom vector decoding and terrain rendering decisions and the corresponding implementation prescriptions in ROADMAP M2. Preserve the outcome-based acceptance criteria, privacy, attribution, single-container deployment and human visual gate.

## Decision

MapLibre GL JS owns the geographic camera, projection, vector styling, buildings, terrain LOD and tile lifecycle. Three.js renders station models and radio activity through a shared custom layer; verify a compatible open-source integration before pinning it. Remove three-map-terrain and the legacy terrain renderer when the replacement is wired; no parallel production engine.

Sweden only. Use a blocky miniature landscape with matte colors, simple building extrusions, water and forest fills, and physically accurate station anchors. No satellite imagery. Candidate public providers: OpenFreeMap and Mapterhorn Terrarium. Verify terms, source licenses, effective resolution, attribution, privacy and outage behavior before enabling defaults. Provider URLs must be configurable; self-hosting is optional, not mandatory. No proprietary accounts or keys.

## Delivery

- Replace the geographic foundation on a fresh branch from dev, including locked dependencies and deterministic fixtures.
- Reuse applicable tests and feature logic from closed PRs without merging obsolete stacked branches.
- Keep true elevation, rendered ground and AGL distinct. Unknown locations/heights remain unknown.
- Demonstrate <=1 m station/landmark and <=0.5 m ground fixture alignment, bounded LOD and recovery, camera clearance, site lifecycle and regional/close-up evidence.
- Require exact-head verify, live Beacon, screenshot capture, independent review and human visual approval. No direct dev/main pushes.

Track foundation in #12 and feature porting in #13. Old PR branches remain available for reference.
