# MeshDisplay — Product vision and implementation roadmap

> Status: historical development roadmap, not a claim of completed functionality.
> For current implementation priorities, product scope and acceptance criteria, [Living Mesh](LIVING_MESH_SPEC.md), [PRODUCT](PRODUCT.md) and [DESIGN](DESIGN.md) take precedence. The older analyser/dashboard and library proposals below are not requirements for this PR.
> Baseline: dev at d148f65, 2026-12-13.
> Goal: an RFParty-inspired, geographically accurate, cinematic, self-hosted MeshCore network display that looks finished enough to run unattended on a television in a radio club, association, makerspace or exhibition.

## 1. Product north star

MeshDisplay should make an invisible radio network feel like a living part of the landscape. A visitor who has never heard of MeshCore should understand that radios in different places are communicating, while an experienced operator should be able to distinguish real observations, inferred routes and unknown information.

The default experience is a full-screen geographic 3D world, not a dashboard with a small map. Real terrain, water, settlements, forests, roads and infrastructure form the backdrop. Radio nodes are recognisable objects in that world. Subtle animations make actual radio activity visible, and the camera autonomously travels between interesting views.

The reference is the visual quality and presentation of RFParty View, including its low-poly landscape, focused station views, distant labels, radio arcs, atmospheric perspective, off-screen indicators and globe/minimap. MeshDisplay must be independently implemented, not copy RFParty source code, branding, models or proprietary assets. The reference establishes a quality bar, not a requirement for pixel-identical reproduction.

### The intended experience

- Within seconds of opening the display, the viewer sees a meaningful landscape with a recognisable geographic location.
- A station in focus has a distinct marker, a readable name, role and last-heard information.
- When real packets arrive, appropriate radio activity becomes visible without overwhelming the scene.
- The camera moves smoothly between regional overviews, station-focused views and notable events. During quiet periods the world remains interesting without inventing traffic.
- A club administrator can install one container, choose a Beacon instance and region, and open a stable kiosk URL.
- The display stays useful when internet services or the Beacon source fail, recovers automatically and never misrepresents stale data as live.

### Non-goals

- Hosting an MQTT broker, accepting observer uploads, transmitting LoRa packets, polling remote repeaters or managing mesh infrastructure.
- Requiring a separate database, Redis, NATS, a cloud account or an external processing service.
- Decrypting or exposing private message contents, private keys or channel keys.
- Showing invented links, invented locations, artificial live traffic or coverage estimates presented as measurements.
- Building a full network analyser before the primary display is polished.
- Reproducing the exact RFParty implementation or assuming its undocumented algorithms.

## 2. Architectural constraints (decided)

| Area              | Decision                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Distribution      | One Docker container, one application port, one persistent volume                                                    |
| Runtime           | Bun-first, TypeScript end-to-end; one long-lived production server process                                           |
| Framework         | TanStack Start and Router, React, Vite                                                                               |
| Data architecture | TanStack Query, DB, Store, Pacer, Form, Table and Virtual where they provide measurable value                        |
| 3D                | Three.js, React Three Fiber, Drei where useful; imperative hot render loops                                          |
| Persistence       | Embedded SQLite via bun:sqlite, WAL; migrations and typed data access; Drizzle if useful                             |
| Network source    | One external read-only Beacon instance (REST + WebSocket)                                                            |
| Realtime          | Native Bun WebSocket and HTTP snapshot/recovery API                                                                  |
| Geography         | OSM/OpenFreeMap vector data, AWS Terrain Tiles or documented compatible sources, configurable providers              |
| Weather           | Optional Open-Meteo data with caching and attribution                                                                |
| Deployment        | No required additional containers, database servers or reverse proxies                                               |
| CI                | Bun tests, production build, typecheck, single-container smoke test, live Beacon and Playwright screenshot artifacts |

Keep the runtime on Bun. Node.js is acceptable for GitHub Actions and browser-testing tooling only. Prefer stable compatible dependencies; evaluate pre-release TanStack packages behind clear integration boundaries and pin tested versions. Avoid adding libraries merely to satisfy the list.

A single container is a deployment constraint, not a requirement to execute CPU-heavy work on the main event loop. Browser workers and Bun workers are acceptable where profiling justifies them. Never move Beacon credentials into the browser.

## 3. Current implementation and gaps

Baseline inspected from the repository, not inferred from the desired architecture.

| Area       | Existing prototype                                                                            | Missing for a polished release                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Beacon     | REST bootstrap, live WebSocket, SQLite, real Meshat CI                                        | Recovery, path semantics, compatibility, diagnostics                                                                |
| Protocol   | Frame parsing, signed Ed25519 ADVERT decoding, per-observer short-window deduplication        | Wider real-world fixtures, route semantics, collision-aware resolution, logical packet correlation                  |
| Database   | SQLite/WAL, node/observer/reception/neighbor storage, pruning                                 | Migrations, indexing/profile, aggregates, backup/restore, bounded growth                                            |
| API        | Snapshot and WebSocket invalidation messages                                                  | Versioned typed deltas, sequence/recovery, scoped subscriptions, stable health metrics                              |
| UI         | One route, basic header/activity/footer, toggles, projected HTML labels, orbit and kiosk mode | Visual system, station focus, site setup, responsive layouts, accessibility, diagnostics                            |
| 3D         | Flat geographic grid, simple towers, repeating arcs                                           | Actual terrain, land cover, buildings, roads, water, vegetation, atmosphere, cinematic camera                       |
| TanStack   | Start, Router, Query                                                                          | DB, Store, Pacer, Form, Table, Virtual integration                                                                  |
| Operations | Dockerfile, Compose, health endpoint                                                          | Release images, first-run flow, secure administration, cache budgets, upgrades, soak testing                        |
| QA         | Protocol tests, live Beacon integration, CI and browser screenshots                           | Deterministic full pipeline fixtures, geographic/visual regression, fault injection, long-running performance tests |

The existing snapshot is capped to 500 mapped nodes, 100 recent receptions and a limited set of rendered links; its counters are separated into site-local and upstream totals. Link rendering currently repeats a marker along each arc rather than representing one finite event. The current map is an approximation on a flat local grid, not a terrain renderer. These are prototype limitations, not product requirements.

Verified baseline: the earlier corrective commit 52a0dc1 passed CI and all five screenshot scenarios. At the inspected baseline d148f65, CI passed; the screenshot workflow was still running when inspected. Do not equate passing CI with production readiness.

## 4. Priorities and milestones

P0 = foundation or release blocker. P1 = essential visual/product polish. P2 = enhancement after the first polished release. A milestone is complete only when its acceptance criteria are demonstrated. Implement vertical slices and review screenshots frequently rather than building all backend features before any geographic experience.

| Milestone | Priority | Deliverable                                       | Depends on                  |
| --------- | -------- | ------------------------------------------------- | --------------------------- |
| M0        | P0       | Reproducible, reliable baseline                   | Existing prototype          |
| M1        | P0       | Truthful mesh data and resilient event pipeline   | M0                          |
| M2        | P0/P1    | Geographic terrain and vector world               | M0                          |
| M3        | P1       | Designed scene, vegetation, atmosphere and labels | M2                          |
| M4        | P1       | Real event animations and cinematic camera        | M1, M2                      |
| M5        | P0/P1    | Site setup, admin, kiosk and accessibility        | M1; iterate alongside M2–M4 |
| M6        | P0       | Production hardening, QA, packaging and release   | M1–M5                       |
| M7        | P2       | Optional advanced features                        | Polished release            |

## 5. M0 — Establish a reliable development baseline

- [x] Commit a Bun lockfile and use frozen installs in CI and Docker.
- [x] Pin a tested Bun version and compatible framework/tooling versions; document upgrade procedure.
- [x] Use current supported GitHub Actions runtimes and verify every workflow after changes.
- [x] Add formatting, linting and consistent TypeScript conventions; keep generated route files out of manual edits.
- [x] Split growing server and scene files into focused modules; separate shared wire/API schemas from browser and server-only modules.
- [x] Add architecture decision records for the single-container design, geography, persistence, event model and privacy policy.
- [x] Add a deterministic offline fixture set that represents multiple real protocol cases without using personal data.
- [x] Keep live Beacon and deterministic tests separate so an external outage is clearly distinguishable from a code regression.
- [x] Set up a lightweight issue/PR template requiring acceptance criteria, screenshots for visual changes and relevant test evidence.

Acceptance: a fresh checkout builds and tests with locked dependencies, the production container boots from a clean volume, and both CI workflows produce useful results without manual fixes.

## 6. M1 — MeshCore data correctness and realtime architecture

### 6.1 Beacon ingestion

MeshDisplay is a read-only client of one configured MeshCore Beacon
instance (see ADR 0006 and `docs/DATA_SOURCES.md`). The observer firmware
remains the ultimate reference for radio semantics, but MeshDisplay no
longer decodes raw frames: identity, correlation and route confidence
come from Beacon. Pin the observed server version from `/info` and
validate against real Beacon traffic, not only assumptions from the
OpenAPI document.

- [x] Connect to the configured Beacon instance; no broker connection, no subscriptions to manage client-side beyond the Beacon WS subscription.
- [x] Bootstrap from REST (`/nodes` with neighbor opt-in, observer directory, recent packets with per-packet detail) and stream live events over `/ws` (hello → configure → subscribe → ping).
- [x] Validate envelopes, lengths, keys, numeric strings, optional fields, version differences and timestamps with explicit rejection reasons; strip unknown fields.
- [x] Distinguish Beacon connection, SUBACK-equivalent subscription acknowledgement, recent valid traffic, last observation time and persistence health in `/healthz`.
- [x] Use HTTPS with verified TLS; support an optional API key for instances that require one; unique client sessions where applicable.
- [x] Reconnect the stream with exponential backoff and jitter; resubscribe automatically; recover through time-based polling so no gap protocol is needed.
- [x] Bound the ingestion queue, batch SQLite writes, track dropped observations and expose counters. Prefer lossless ingestion within the tested load envelope; never silently discard.
- [x] Treat historic observations separately from fresh activity via event timestamps; verify out-of-order delivery and duplicate redelivery collapse.
- [x] Reject malformed or oversized reports without crashing; rate-limit diagnostic logging and never log raw payloads, keys or identifying radio details.

### 6.2 Node identity and position

- [x] Key nodes by complete public key; keep observer identity distinct from radio role (UUID and key tracked separately, resolved through directory, association and detail lookups).
- [ ] Verify signed ADVERTs before updating identities, roles or advertised coordinates. (Beacon verifies upstream; the display trusts Beacon verification per ADR 0006. Direct verification applies only if raw ingestion ever returns.)
- [x] Decode repeater, room server, companion and sensor roles; unknown roles and zero-coordinate fixes never become mapped stations.
- [ ] Record location provenance, precision, timestamp and manual override separately. Never silently substitute a site centre for unknown coordinates.
- [ ] Support observer locations from matching signed adverts or explicit configuration; status messages alone do not provide GPS.
- [x] Define handling of missing GPS and zero coordinates (stored as unknown, never mapped); stale adverts, renamed and moved nodes follow Beacon's last-seen and advert timestamps.
- [ ] Provide optional manual node corrections with validation and clear provenance.
- [x] Define online, recently heard, stale, offline and unknown states independently; a node not heard recently is not assumed offline.
- [ ] Allow users to hide nodes, redact names and exclude sensitive locations from public views and APIs.

### 6.3 Packet identity and path reconstruction

Maintain separate concepts: reception (one observer hearing a radio transmission), logical packet (correlated payload), path observation (what was present in that received packet) and visual event (what is safe to show).

- [ ] Extend decoder fixtures for every supported payload/route type, transport headers, encoded path widths, truncated frames and version bits.
- [ ] Verify hash algorithm and trace-specific behavior against firmware; retain enough metadata for correlation without retaining message contents.
- [x] Deduplicate exact redeliveries and out-of-order duplicates by (packetHash, observer, event time) without erasing genuinely distinct observations such as verbatim repeats or other observers' hearings.
- [x] Correlate receptions across observers by shared packet hash within a bounded time window, using server-side resolved routes with confidence; do not assume a reported packet hash alone uniquely identifies an event forever.
- [x] Preserve individual RSSI/SNR measurements and timestamps; distinguish per-reception from logical-packet statistics.
- [ ] Interpret direct paths as remaining route instructions where appropriate, not as evidence that each hop was traversed.
- [x] Resolve sender attribution against known full keys: a single high-confidence resolved source identifies the sender; zero, ambiguous, multi-candidate or truncated-prefix matches yield no link, never an arbitrary choice.
- [x] Separate observed direct ADVERT reception, neighbor report, inferred high-confidence source and unknown path. Include evidence and age in the data model.
- [ ] Avoid converting neighbor snapshots into new packet transmissions; truncated neighbor lists are not complete topology.
- [ ] Support late resolution when a new advert identifies an unknown prefix without rewriting history as certainty.
- [ ] Add a path inspector for technical users showing what is known, inferred and unresolved.
- [ ] Define site-local counters and distance calculations, separate them visibly from global totals.

### 6.4 Storage, API and TanStack data flow

- [ ] Introduce schema migrations, transactional writes and appropriate time/identity/spatial indexes (SQLite R*Tree if justified).
- [ ] Define retention separately for receptions, logical packets, node history, neighbor evidence, aggregates and logs. Preserve useful summaries without unbounded growth.
- [ ] Store timestamp buckets for packet rates, unique observations, signal statistics and node activity; benchmark query latency.
- [ ] Add versioned snapshot and event schemas shared across server and client.
- [ ] Replace repeated full-snapshot invalidation with batched typed deltas where appropriate. Include sequence numbers, stream epoch and resume/reset behavior.
- [ ] Filter events per configured site; limit queue size and handle WebSocket slow consumers without blocking ingestion.
- [ ] On reconnect or sequence gaps, obtain an authoritative snapshot, reconcile collections and resume streaming.
- [ ] Use TanStack Query for snapshots, configuration, cached server reads and request lifecycle.
- [ ] Use TanStack DB collections and live queries for nodes, observers, recent traffic, links and site statistics. Test insert/update/delete, ordering, reconnect and bounded retention.
- [ ] Use TanStack Pacer for measured batching/coalescing of UI-facing updates; do not debounce away actual receptions before persistence.
- [ ] Use TanStack Store for local selections, layer state and camera intent when URL state is not appropriate.
- [ ] Keep animation time, transforms and GPU buffers outside React state. Render loop consumes a compact scene projection of the data.
- [ ] Expose authenticated diagnostics for accepted/rejected reports, queue depth, last packet, database write latency and event-stream state.

Target flow:

```mermaid
flowchart LR
  A[Beacon API] --> B[Validated REST and WebSocket ingestion]
  B --> C[Decode and correlate]
  C --> D[(SQLite)]
  C --> E[Bounded event stream]
  D --> F[Snapshot and recovery API]
  F --> G[TanStack Query and DB]
  E --> G
  G --> H[Scene projection]
  H --> I[Three.js render loop]
  G --> J[HUD and diagnostics]
```

Acceptance: replay deterministic multi-observer fixtures; compare exact expected reception counts, correlation, node updates, route confidence and events. Confirm ambiguity never produces a fabricated link. The live Meshat test passes, a disconnect/reconnect test restores consistent state, and high-rate input stays within defined memory/queue limits.

## 7. M2 — Real geographic world

The flat grid must become a real landscape. Build a minimal vertical slice first: a single regional site with recognisable hills, lake shoreline and a few buildings, with towers correctly anchored to terrain. Expand the world only after that slice looks right.

### 7.1 Coordinate system and terrain

- [ ] Create a shared geospatial module for WGS84 positions, Web Mercator tile addressing, local metre-scale east/north/up coordinates, bounds and distance calculations.
- [ ] Select and document projection/origin policy for regional scenes; account for Mercator scale distortion, axis conventions, latitude limits and antimeridian cases.
- [ ] Use a floating origin or equivalent if required for large geographic extents; avoid floating-point jitter.
- [ ] Fetch elevation tiles from a documented provider. For Terrarium-encoded PNGs use the verified encoding (R × 256 + G + B / 256 − 32768 metres); do not apply that formula to a different encoding.
- [ ] Decode tiles, resample height grids and construct indexed terrain meshes with computed normals. Test known elevation values and missing-data behavior.
- [ ] Implement a quadtree or equivalent tile manager, screen-space LOD, camera-priority requests, request cancellation, seam stitching/skirts and bounded concurrent loading.
- [ ] Prevent cracks, z-fighting and sudden height jumps across levels. Use graceful parent-tile fallback and optional transitions.
- [ ] Expose terrain height sampling for all nodes, roads, vegetation and buildings. Separate advertised location, ground height and optional actual antenna height.
- [ ] Document vertical exaggeration and make it configurable. Never treat exaggerated visual distances/heights as physical measurements.
- [ ] Test projection alignment, real geographic landmarks, lake elevation and tile seams at several zoom levels.

### 7.2 Vector data and land cover

- [ ] Integrate an OpenFreeMap/OpenMapTiles-compatible vector source. Inspect current source layers, fields, access policy and licensing before choosing implementation.
- [ ] Implement MVT decoding in a worker where appropriate; handle multipolygons, holes, clipping, tile-edge duplicates and invalid geometry.
- [ ] Render land cover by category (forest, farmland, urban, grassland, bare ground) with a coherent, restrained palette rather than a grid or a satellite texture.
- [ ] Build lakes, rivers and coastline surfaces at defensible levels; preserve shorelines and avoid water leaking across hills. Explicitly document water-level approximations.
- [ ] Render road classes, paths, bridges and railways with appropriate widths, colours and LOD; conform surfaces to terrain and avoid terrain intersection.
- [ ] Extrude building footprints using available height/levels data, explicit fallback heights and appropriate roof geometry.
- [ ] Correctly handle building parts, polygon holes, complex roofs and duplicated tile features. Do not claim estimated building heights are measured.
- [ ] Place town/city labels and significant landmarks at appropriate zoom levels, with data attribution.
- [ ] Load optional local data or overrides only through validated, documented formats.

### 7.3 Tile loading and caching

- [ ] Provide a bounded on-disk cache under /data/cache with cache keys that include provider, dataset version, tile and encoding.
- [ ] Implement request coalescing, timeouts, retry/backoff, negative caching, ETag/expiry handling where supported and LRU eviction.
- [ ] Respect provider terms, request limits, offline-use restrictions and attribution; avoid large indiscriminate downloads.
- [ ] Add a controlled site prewarm operation for permitted data, progress reporting and cancellation.
- [ ] Keep the last usable landscape visible when tiles fail; do not blank the entire world while loading.
- [ ] Dispose evicted GPU geometry, textures, materials and worker resources.
- [ ] Provide data source health, cache size, hit rate and a clear way to purge/regenerate tiles.

Acceptance: a configured Jönköping-area site shows recognisable Vättern shoreline, real elevation changes, settlements and roads, with independently checked alignment of nodes and geography. Camera movement across tile boundaries is seamless. A warmed site remains usable during a temporary tile-provider outage. No geographic provider is assumed to permit caching without verifying terms.

## 8. M3 — Visual art direction and scene quality

Aim for a coherent stylised miniature landscape rather than photorealism or a generic neon network graph. The RFParty reference uses readable geographic forms, trees, a natural horizon, restrained colours, distinct labels and radio activity layered above the world.

### 8.1 Landscape and vegetation

- [ ] Establish a visual style guide: terrain, forests, urban surfaces, water, sky, radio colours, typography, lighting and spacing.
- [ ] Produce a representative daylight reference scene and a night reference scene; review against the intended RFParty-level quality before scaling up.
- [ ] Create original low-poly tree assets: spruce, pine, birch and deciduous variants appropriate for Nordic landscapes.
- [ ] Scatter trees deterministically using land-cover polygons, available individual tree data and seeded variation in size, rotation and species.
- [ ] Exclude vegetation from buildings, roads and water; respect terrain slope and maintain stable positions across tile reloads and LOD changes.
- [ ] Use instanced meshes, density tiers, distance-based simplification/billboards where useful and bounded shadow casting.
- [ ] Add terrain-conforming rock/grass detail only where it improves the view; avoid noisy clutter.
- [ ] Make water visually distinct with restrained reflections or procedural movement, scaled to GPU capability.
- [x] Build original simple station models (tower, mast, rooftop antenna, observer and room server) with recognisable silhouettes and LOD. See `docs/MODELS.md`: approved retro sculptures in `assets/models/retro/`, runtime GLBs in `public/models/retro/`, rendered by Miniature with `GLTFLoader` + `InstancedMesh`.

### 8.2 Atmosphere and lighting

- [ ] Add a sky/horizon gradient and distance fog or atmospheric scattering approximation; tune far-landscape contrast.
- [ ] Add coherent ambient/hemisphere lighting, sun direction, soft shadows and colour management; prevent harsh blown-out highlights.
- [ ] Calculate sun position from site coordinates and time; support live, fixed daylight and fixed night modes.
- [ ] Smooth dawn/dusk transitions, night lighting and label contrast. Respect polar daylight cases.
- [ ] Add optional weather (clouds, rain/snow, fog, wind) from Open-Meteo; cache updates and mark stale weather.
- [ ] Avoid costly volumetric effects as a requirement for entry-level hardware. Bloom should highlight radio events, not blur the landscape.
- [ ] Ensure changing weather never alters observed radio data or implies measured propagation effects.

### 8.3 Labels and composition

- [ ] Upgrade projected labels to a collision-aware system with priority, screen-space bounds, stable positioning and density limits.
- [ ] Prioritise selected station, active nodes, nearby repeaters and city names; hide or cluster lower-priority labels.
- [ ] Add off-screen direction indicators with distance and grouped counts; never point behind the viewer incorrectly.
- [ ] Add station selection with clear highlight, role, last heard, distance and relevant signal information.
- [ ] Make label visibility, occlusion policy, ground anchoring, typography and contrast consistent across camera motion and night mode.
- [ ] Add a geographic minimap with orientation, view bounds and selected site; a small globe is a desirable later enhancement.
- [ ] Implement a useful loading transition and graceful fallback when WebGL is unavailable or context is lost.

Acceptance: screenshots of daytime, night and a selected station look like intentional compositions, not debug scenes. No persistent label overlap, flicker, obvious tile seams, floating buildings, or trees in lakes in the reference scenes. Labels remain legible on a 1080p TV and are not dependent on colour alone.

## 9. M4 — Traffic visualization and cinematic camera

### 9.1 Event-driven radio visualization

- [ ] Use a finite visual event lifecycle: arrival, scheduled animation, fade and disposal. Do not loop a packet forever.
- [ ] Separate persistent evidence/topology layers from recent traffic; make each independently toggleable.
- [ ] Draw curves with clear source/destination markers. An arc is an illustration of a relationship, not a measured physical RF trajectory.
- [ ] Distinguish verified direct receptions, neighbor evidence and inferred segments with line style, opacity, legend and accessible text.
- [ ] Use a restrained packet-type colour system for ADVERT, group traffic, direct traffic, ACK, trace/path and unknown. Never show private text.
- [ ] For paths with unresolved segments, show only known portions or an explicit unknown indicator. Do not complete the route visually by guessing.
- [ ] Animate activity pulses at nodes even when a path cannot be reconstructed, provided the node attribution itself is supported.
- [ ] Handle simultaneous events, direction, fade-out, event age, batching and burst prioritisation. Under load coalesce visual effects with honest counters.
- [ ] Pool curves, marker geometry and materials; use instancing or shared buffers when profiling justifies it.
- [ ] Keep animation speed illustrative and configurable; never label it as actual radio propagation time.
- [ ] Quiet periods show a static/slow-moving geographic world and last-heard information, not synthetic live traffic.
- [ ] Offer an explicit replay/demo mode only if clearly labelled and separate from live mode.

### 9.2 Camera director

- [ ] Replace automatic orbit as the only behavior with a state machine: overview, travel, station orbit/focus, event focus, pause/manual.
- [ ] Plan smooth position and target paths, easing, bounded speed/acceleration and predictable transition durations.
- [ ] Maintain terrain clearance, avoid flying through buildings and handle missing terrain tiles.
- [ ] Select points of interest based on known locations, recency, activity, spatial diversity and a cooldown; avoid repeatedly targeting one busy observer.
- [ ] Support saved camera presets, home view, constrained manual orbit/pan/zoom and return-to-auto after configurable inactivity.
- [ ] Frame selected stations with surrounding context, visible links and sensible horizon placement. Avoid high-frequency camera cuts or disorienting movement.
- [ ] Follow meaningful observed paths/events only where enough geographic evidence exists; otherwise focus on a known station.
- [ ] Adapt to widescreen, ultrawide and mobile aspect ratios.
- [ ] Respect reduced-motion settings and offer a fixed-camera kiosk mode.
- [ ] Persist camera preferences and recover from unavailable/removed nodes.

Acceptance: a 10-minute unattended recording demonstrates smooth overview-to-station transitions, real event-driven animations, quiet-period behavior, no clipping or repetitive camera jumps, and no fabricated hops. Test manual override and resuming automatic mode.

## 10. M5 — Product UI, setup and administration

### 10.1 Display experience

- [ ] Design a coherent MeshDisplay identity (wordmark, icon, favicon, typography, colour tokens) independent of RFParty.
- [ ] Make the 3D world the dominant visual surface. Use compact translucent controls, generous spacing and a restrained HUD.
- [ ] Design the top bar, connection state, station focus card, activity stream, legend, minimap and optional statistics panel as one system.
- [ ] Show site name, local node counts, active observers, reception rate and time since last packet; label global metrics separately.
- [ ] Show connection states independently: server, Beacon source, map data, and stale snapshots. Include actionable empty/loading/error states.
- [ ] Provide clear layer switches (traffic, links, labels, buildings, vegetation, weather), quality presets and camera controls.
- [ ] Ensure long names, international characters, missing metrics and high counts do not break layout.
- [ ] Provide metric units by default and optional imperial units; consistent relative timestamps and locale/time zone handling.
- [ ] Use accessible controls, semantic landmarks, focus styles, keyboard navigation, appropriate contrast and non-colour status cues.
- [ ] Provide compact/mobile layouts without forcing 3D to consume all CPU; consider an accessible 2D/list fallback.

### 10.2 Sites and URL state

- [ ] Create site model: name, centre, radius/bounds, view defaults, camera presets, theme, locale, privacy policy and optional branding.
- [ ] Support multiple saved geographic views on the same single Beacon feed, not multiple sources.
- [ ] Use TanStack Router validated search params for shareable layer choices, camera mode, quality and kiosk state; preserve explicit false values.
- [ ] Provide stable routes such as /view/$siteId, /kiosk/$siteId, /admin, /nodes, /observers and /packets (the latter diagnostics routes are secondary).
- [ ] Handle deleted/unknown site IDs, bad URL values, default site and migration from the current root route.
- [ ] Keep credentials and sensitive configuration out of URLs and public JSON.

### 10.3 First-run and admin

- [ ] Create a first-run wizard: Beacon instance, optional API key, IATA filter, region selection and preview.
- [ ] Provide a map-based site editor with centre/radius, camera presets, name, optional club logo and preview.
- [ ] Use TanStack Form and shared schemas for validation, dirty state, reset, save errors and safe configuration changes.
- [ ] Keep one Beacon connection; update configuration transactionally and reconnect safely after an explicit save.
- [ ] Provide read-only diagnostics pages using TanStack Table and Virtual for nodes, observers, packet metadata and connection health.
- [ ] Add node visibility and location override management, privacy policy, retention, cache management and data-source settings.
- [ ] Support import/export of non-secret site configuration and restore defaults; redact credentials in exports and logs.
- [ ] Secure admin routes and mutations with authentication, session handling, CSRF/origin checks and rate limits. Select a maintained solution compatible with Bun/SQLite, such as Better Auth if validated.
- [ ] Keep public kiosk access separate from admin access; default to safe local deployment. Document optional reverse-proxy TLS without requiring another container.
- [ ] Prevent arbitrary provider or Beacon URL settings from becoming an unauthenticated network-request proxy.

### 10.4 Kiosk operation

- [ ] Dedicated kiosk URL with no login prompt for intentionally public views and minimal controls.
- [ ] Auto-hide controls/cursor, configurable HUD visibility, fixed or automatic camera and easy exit shortcut.
- [ ] Fullscreen entry via user gesture or browser kiosk flags, not a promise of browser-controlled automatic fullscreen.
- [ ] Recover from Beacon/server disconnect, tab suspension, GPU context loss and browser resize without user intervention.
- [ ] Keep last valid world and clear stale/offline indicators; reload only if recovery fails and avoid reload loops.
- [ ] Include optional subtle layout movement or dark mode to mitigate static display burn-in; document operating-system screen sleep settings.
- [ ] Document example Chromium kiosk launch on a mini-PC, TV limitations and recommended hardware.

Acceptance: a new club administrator can configure a site and open the kiosk URL without editing code or using a shell beyond installation. A visitor can identify the selected site, node activity and data freshness from across a room. Admin functions remain inaccessible to public kiosk users.

## 11. M6 — Performance, reliability, security and distribution

### 11.1 Performance budgets

These are proposed initial acceptance targets, not measured current performance. Confirm on actual target hardware before making product claims. Use a representative regional fixture (500 known infrastructure nodes, 50 active visual events, cached regional terrain and city tiles); also benchmark denser city and large-area cases.

| Metric                              | Proposed target                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Display                             | 1920 × 1080 at 30 FPS sustained on an Intel N100-class mini-PC with low/medium quality; 60 FPS target on a capable desktop GPU |
| Frame time                          | p95 <= 33 ms at 30 FPS on agreed kiosk hardware                                                                                |
| Initial usable UI                   | <= 3 s warm start on local network                                                                                             |
| Warm world load                     | <= 5 s to useful regional scene; cold load measured separately and progressive                                                 |
| Fresh reception to visible activity | p95 <= 1 s under normal tested traffic, excluding intentionally scheduled camera transitions                                   |
| Snapshot/API latency                | p95 <= 200 ms under representative local load                                                                                  |
| Ingestion load                      | benchmark 100 reports/s sustained and 500/s bursts as initial synthetic targets, adjust against observed traffic               |
| Stability                           | 72-hour minimum kiosk soak without manual recovery or sustained unbounded memory growth                                        |
| Storage                             | configured retention and cache budgets enforced; predictable disk growth                                                       |

- [ ] Profile CPU, GPU, draw calls, triangles, texture memory, JavaScript heap, DOM labels, event-loop lag and database latency.
- [ ] Use device pixel ratio caps, shadow budgets, LOD, culling, mesh instancing, shared materials and geometry disposal.
- [ ] Add adaptive quality with hysteresis; avoid rapid quality oscillations. Provide fixed user quality presets.
- [ ] Move expensive tile decoding/geometry construction off the hot path; cap concurrent requests.
- [ ] Prevent every incoming packet from re-rendering the entire React tree or rebuilding terrain.
- [ ] Run a burst/stress test with explicit dropped-event metrics; preserve ingestion correctness even if visual effects are reduced.
- [ ] Measure resource use across repeated site changes, zoom transitions and context recovery. Headless software WebGL tests are not proof of GPU performance.

### 11.2 Recovery, maintenance and data integrity

- [ ] Enforce SQLite and cache retention; handle disk-full, corrupt cache, database migration failure and permission errors without silent data loss.
- [ ] Add consistent SQLite backup using the online backup API or equivalent safe method; test restore and document volume backup.
- [ ] Handle graceful termination, in-flight work, journal recovery and restart after unexpected shutdown.
- [ ] Provide liveness/readiness separately from upstream data availability. Beacon failure must not restart a healthy display unnecessarily.
- [ ] Expose structured, bounded, secret-free logs and a system diagnostics view; include build version, uptime, queue and storage metrics.
- [ ] Test Beacon loss, TLS failure, denied subscription, malformed packets, map outage, slow clients and network interruption.
- [ ] Pin production dependencies and scan dependencies/images for security issues; avoid running as root.
- [ ] Define public data minimization, location opt-out/redaction, deletion and retention policies; don't expose raw packets or message bodies.
- [ ] Validate all untrusted node names, URLs and input sizes; protect against XSS, resource exhaustion and malicious uploads.
- [ ] Verify API/WebSocket permissions, credentials isolation, secret handling and configurable trusted proxy/origin policy.

### 11.3 Data sources, licensing and attribution

RFParty's supplied credits indicate the use of OSM, OpenFreeMap, AWS Terrain Tiles, Open-Meteo, Natural Earth and original procedural assets. These are candidates, not an automatic licence to redistribute everything in the same manner.

- [ ] Keep a data-source registry with provider URL, dataset/version, licence, attribution wording, caching/redistribution terms and fallback.
- [ ] Include visible map attribution and a credits page: OSM contributors/ODbL, tile provider, elevation sources, weather source, Natural Earth if used, and third-party assets.
- [ ] Verify actual provider conditions and applicable database-sharing obligations; document derived-data handling and user-supplied datasets.
- [ ] Create original models or use assets with compatible documented licences; keep notices and attribution in the repository and distribution.
- [ ] Choose and publish a project licence deliberately; audit dependency notices and any upstream code reuse.
- [ ] Treat user locations and observer metadata as potentially identifying. Do not assume publicly received information is appropriate to display in every context.

### 11.4 Packaging and releases

- [ ] Produce multi-architecture OCI images (linux/amd64, linux/arm64) via CI; run relevant tests on both architectures.
- [ ] Publish versioned images to GHCR with immutable commit/version tags, release notes and optional stable/dev tags.
- [ ] Use one container and named persistent volume; no required extra services. Include healthcheck and restart policy.
- [ ] Document minimal Compose installation, environment variables, first-run wizard, updating, rollback, backup and troubleshooting.
- [ ] Test clean install, upgrade from previous version, retained configuration/data and rollback compatibility.
- [ ] Add an offline-friendly startup path and clear status if the first tile load cannot complete.
- [ ] Provide a version/build indicator in admin and diagnostics. Document minimum browser/WebGL requirements.

## 12. Quality gates and visual review

### 12.1 Automated tests

- [ ] Bun unit tests for decoding, signature validation, identity, path ambiguity, timestamps, geographic projection/elevation, caching, site filters and statistics.
- [ ] Database integration tests for migration, ingestion deduplication, transactions, pruning, aggregation and restart.
- [ ] Deterministic end-to-end replay through the actual backend ingestion interface to SQLite, HTTP and WebSocket. Do not rely only on mocked browser snapshots.
- [ ] WebSocket contract tests for ordering, reconnect, sequence gaps, slow consumer and snapshot reconciliation.
- [ ] Docker smoke test of production HTML, static assets, API and health. Verify authenticated admin and public kiosk permissions.
- [ ] Playwright tests for UI setup, site switching, URL state, controls, node focus, layers, kiosk, responsive layout and recovery.
- [ ] Fuzz/property tests for malformed Beacon JSON, WebSocket events, coordinates and vector tile geometry.
- [ ] Separate fault injection and load tests; run longer soak tests on scheduled or explicitly dispatched CI and actual kiosk hardware.

### 12.2 Real Beacon verification on every CI run

Use the public Meshat Beacon instance for live CI:

```dotenv
BEACON_URL=https://beacon.meshat.se
BEACON_IATAS=
```

- [ ] Preserve the existing live job on dev/main pushes and PRs; keep manual dispatch.
- [ ] Connect with verified TLS, verify WebSocket subscription, wait for a fresh valid observation (up to five minutes), verify SQLite, API and WebSocket.
- [ ] Never transmit radio messages or log actual payloads, private keys or identifying radio details in CI artifacts.
- [ ] Use fresh isolated databases and unique client sessions, close connections on completion/cancellation.
- [ ] Distinguish network/auth/subscription failures, no traffic, schema rejection and application failures in output. Never quietly pass a skipped live test.
- [ ] Keep deterministic tests independent so the failure cause is evident during a Beacon outage.
- [ ] Add real-world compatibility fixtures from sanitized data with permission; do not turn volatile live traffic into screenshot baselines.

### 12.3 Screenshot and visual regression workflow

Preserve the Playwright workflow that uploads artifacts and edits one marked PR comment rather than adding a new comment per run.

- [ ] Keep deterministic synthetic test data explicitly labelled and isolated from production, and retain actual empty-backend tests.
- [ ] Test the production container in the browser in addition to the current host-run production build.
- [ ] Capture stable 1920×1080 desktop/kiosk, 1280×720 and mobile views.
- [ ] Add named captures for regional overview, station focus, low/high quality, city, forest/lake, night, dawn, weather, layer controls, setup, admin, offline and loading.
- [ ] Freeze time, camera, fixture seed, viewport, fonts, device pixel ratio and animation phase for comparable reference screenshots.
- [ ] Use deterministic permitted map fixtures for CI, separately test real provider compatibility and review real-world scenes. Avoid testing visual quality solely with a flat mock.
- [ ] Add tolerant screenshot comparisons for stable UI and selected 3D scenes. Keep browser/GPU variation in mind and review intentional baseline changes.
- [ ] Upload PNGs, visual diffs, manifest, relevant logs and browser traces on failure; avoid collecting private live data.
- [ ] Ensure artifact names, rerun overwrite behavior, retention and links work on repeated runs. Update one bot comment per PR, guarding against stale runs and concurrent updates.
- [ ] Keep fork comments in a trusted workflow that never executes PR code with write credentials; verify behavior after deployment on the default branch.
- [ ] Require human visual review of major scene changes. Screenshots alone cannot prove smooth animation: add short reproducible capture clips where valuable.

### 12.4 Definition of done for any feature

A feature is done when its behavior and edge cases are specified, tests cover the important failure modes, CI passes, documentation is current, and it has been checked against the single-container/read-only/privacy constraints. Visual features additionally require screenshot evidence and a review at intended screen sizes. Performance-sensitive features require measurement, not just optimization claims.

## 13. Proposed implementation layout

Evolve the existing repository rather than rebuilding it from scratch. Names are suggestions; use smaller modules when boundaries become clear.

```text
backend/
  mqtt/          # connection, validation, diagnostics
  meshcore/      # frames, adverts, identities, paths, correlation
  database/      # migrations, repositories, aggregates, retention
  realtime/      # event stream, subscriptions, snapshots
  geo/           # providers, tile cache, weather
  settings/      # sites, config, authentication
src/
  routes/        # TanStack Start / Router
  collections/   # TanStack DB
  queries/       # TanStack Query
  stores/        # local UI and camera intent
  engine/
    geo/         # shared projection and tile coordinates
    terrain/     # height sampling, mesh and LOD
    vectors/     # tile decode, features and land cover
    buildings/
    roads/
    water/
    vegetation/
    atmosphere/
    nodes/
    traffic/
    labels/
    camera/
    performance/
  components/    # HUD, controls, forms and diagnostics
  shared/        # schemas, public types
tests/
scripts/
docs/
```

Server secrets and SQLite access remain strictly outside client bundles. Keep workers and client scene resources lifecycle-aware. No monorepo or new service is required.

## 14. Practical next implementation sequence

1. **Foundation PR:** lock dependencies, reproducible CI, typed protocol fixtures, data model changes and architecture boundaries. Keep existing green checks.
2. **Terrain PR:** real elevation tiles and projection, local tile cache, a region fixture, terrain-anchored towers, screenshot proof.
3. **Vector world PR:** real water/land cover and roads, then extruded buildings, geographic attribution and tile LOD.
4. **Scene art PR:** palette, original tree/antenna models, lighting, sky/fog, labels and station-focus composition. Review a daylight reference against the target.
5. **Realtime PR:** event correlation, link confidence, bounded deltas, TanStack DB/Pacer and finite traffic animations; verify real and replayed packets.
6. **Camera PR:** director state machine, terrain clearance, auto/manual transitions, focus cards, quiet-state behavior and recording.
7. **Product UI PRs:** TanStack Form setup/admin, site routes, branding, privacy, diagnostics, kiosk controls, accessible layouts.
8. **Release hardening PRs:** performance profiling, backups, security, fault tests, 72-hour soak, image publishing and installation documentation.

Parallelise geographic and data work where practical; merge small, working increments. Avoid coupling release to optional globe/weather/replay enhancements unless required for the chosen visual reference.

## 15. M7 — Further enhancements after the polished baseline

- [ ] Globe view with Natural Earth and regional transitions, geodetic scaling and accurate orientation.
- [ ] Regional/national multi-site tour from one Beacon connection.
- [ ] Explicit historical replay with timeline, playback speed, pause and clear historical watermark.
- [ ] Optional topography profiles, line-of-sight and terrain-aware coverage estimates clearly labelled as models, not measured reception.
- [ ] Advanced weather and seasonal visuals, user-supplied original landmarks and richer roof models.
- [ ] Configurable screen layouts, club-branded informational slides and multilingual interface.
- [ ] Optional read-only integrations without changing Beacon as the primary network source.
- [ ] Additional browser/GPU backends or WebGPU only after compatibility and performance measurements justify them.

## 16. Release acceptance checklist

Do not call the first release polished until the following are true.

- [ ] A real, recognisable geographic landscape with terrain, water, roads, settlements, buildings and region-appropriate vegetation.
- [ ] Cohesive visual art direction, atmosphere, original node models, legible labels and a visually strong station-focus view.
- [ ] Smooth automatic cinematic camera, usable manual controls, quiet-state behavior and finite truthful traffic animations.
- [ ] Real MeshCore packet ingestion and clearly differentiated observed, inferred and unresolved relationships.
- [ ] Site-local statistics, explicit data freshness, safe offline fallback and recovery without manual intervention.
- [ ] Easy first-run setup, secure administration, persistent saved sites, stable kiosk URLs and privacy controls.
- [ ] Install and upgrade with a single container and persistent volume, no mandatory external infrastructure other than Beacon and configured geographic data access.
- [ ] All deterministic CI checks, real Meshat Beacon checks and Playwright workflows pass; screenshot artifacts and sticky PR comments work.
- [ ] Hardware performance targets are measured and documented; 72-hour kiosk soak passes.
- [ ] Data-source licences and attribution, project licence, security checks, backups and recovery are documented.
- [ ] A visual review of at least one real club-region scene at 1080p confirms it meets the intended level of polish.

## 17. Open decisions to resolve through implementation

- Target minimum kiosk hardware and exact performance/load budgets (initial suggestions above).
- Terrain tiling/projection approach and provider contracts, including offline caching permissions.
- How to handle optional manual locations and publicly visible infrastructure identities in different deployments.
- Stable versions of TanStack DB/Pacer/Store and the transport adapter design.
- Authentication implementation, release licence, naming/branding and final default camera/lighting choices.
- Whether globe, live weather and historical replay must ship in the first public release or follow it.

Decisions should be recorded with rationale, tests and tradeoffs. The core constraints — Bun, TanStack-first, one container, one external read-only Beacon instance, and a cinematic geographic MeshCore display — are not open for casual expansion.

**The finish line is not a map with a working Beacon connection. It is an installation that a club can leave running unattended, with a world that looks deliberately designed and radio activity that can be trusted.**
