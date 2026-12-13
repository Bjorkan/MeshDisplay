# MeshDisplay

A single-container, self-hosted MeshCore network display for clubs and public screens. Independent of RF Party; powered by a configured Beacon instance. Bun, TypeScript, TanStack Start/Router/Query, React Three Fiber, SQLite and the public MeshCore Beacon HTTP/WebSocket API.

## Development preview

This is an initial implementation, not a production release. With `TERRAIN_ENABLED=true` (the default) the scene renders real Terrarium elevation with terrain-anchored stations, falling back to the flat local grid when tiles are unavailable; roads, buildings and vegetation are not yet rendered. No simulated nodes or traffic are injected. Click a station or its label for a focus card (`?selected=`), Escape clears. See `docs/DATA_SOURCES.md` for terrain terms and attribution.

```sh
cp .env.example .env
# Edit .env to choose a Beacon instance and site.
docker compose up --build -d
```

Open http://localhost:3000/?kiosk=true. One container and one named volume. No broker or separate database is deployed. Leave BEACON_URL empty to inspect the empty UI without an upstream. Do not expose this unauthenticated display/API directly to the internet.

For development: `bun install`, then `bun run backend` and `bun run dev` in two terminals. Production uses a single Bun process and port.

## Beacon API contract

MeshDisplay ingests from a MeshCore Beacon instance (default `https://beacon.meshat.se`) over public HTTPS REST and WebSocket. It never publishes, never transmits, and needs no API key for public endpoints.

- **REST bootstrap and polling:** `/nodes` (with `?neighbors=true` for neighbor pairs), `/observers/directory`, `/packets?since=` and per-packet details. Polls are paginated, bounded, coalesced and rate-limit aware (`429` honors `Retry-After`).
- **Live stream:** `/ws` with `configure` (resolved paths + observer keys) and `subscribe` (site IATAs, packet/observer/node events), ping every 30 s, exponential-backoff reconnect with automatic resubscribe. Reconnects recover through serialized, paginated REST polling with a persistent time watermark. Recovery is bounded by upstream retention; delayed data outside the overlap window is not guaranteed.
- **Identity:** nodes and observers are keyed by full Ed25519 public key; Beacon UUIDs are resolved through the observer directory, per-node associations and on-demand detail fetches. Observers without known positions are anchored to their associated node radio when Beacon reports the association.
- **Links:** a drawn link always has an identified sender — the packet origin key or a single high-confidence resolved source. Ambiguous, multi-candidate or missing attribution yields a node pulse, never a link. One-byte path hashes (`hashSize ≤ 1` with a remaining path) are dropped at ingest as too easy to misinterpret; zero-hop receptions carry no path and are unaffected.
- **Dedup:** observations are unique by `(packetHash, observer, heardAt)`. Exact redeliveries and out-of-order duplicates collapse; later detail responses enrich existing observations; verbatim repeats at a new timestamp and different observers' hearings are stored as distinct observations.
- **Health:** `/healthz` exposes connection state, subscription state, reconnect attempts, queue depth, dropped counters, DB write latency and per-reason rejection counts. Nothing logs payloads, keys or identifying radio details.

## Product roadmap

See [the full product vision and implementation roadmap](docs/ROADMAP.md) for milestones, acceptance criteria, visual quality targets and release gates.

## Next milestones

- OSM vector layers (water, land cover, roads, buildings) with geographic attribution and caching; terrain LOD.
- TanStack DB live collections and TanStack Pacer for UI updates; typed realtime deltas with sequence/recovery.
- Path inspector, late resolution of unknown hops, historical replay.
- TanStack Form-based configuration, Table/Virtual diagnostics.
- Camera tours and event focus; configurable quality presets.
- Verified Beacon compatibility and live integration, release images, long-running soak tests.

CI exercises Beacon contract fixtures, build, type check and container startup. A separate required-to-pass live Beacon job runs on pushes to dev/main, pull requests and manual dispatch, independently of the frontend build. It starts the real Bun backend with a fresh SQLite database, connects to Meshat's public Beacon instance (https://beacon.meshat.se, no key needed for public endpoints), subscribes the live WebSocket, waits up to five minutes for a fresh packet observation, verifies its SQLite persistence and API representation, and checks WebSocket notifications. It never publishes anything or logs packet contents, keys or identifying radio details. A Beacon outage or absence of valid live traffic fails this integration job; it does not silently skip. The production Beacon instance remains configurable and is not changed by CI.

## UI screenshots

The **UI screenshots** GitHub Actions workflow runs on dev/main pushes, PR updates and manual dispatch. It builds the production app, starts the actual Bun server with an isolated database and uses headless Chromium (Playwright, software WebGL) to capture desktop, kiosk, mobile, header, radio activity, controls, hidden layers, empty and offline states. Screenshots use labelled synthetic API fixtures in the browser, except the empty-state scenario which uses the real local API. The live Beacon CI job is independent and uses real traffic. No Beacon connection is needed for screenshot capture.

Download the `meshdisplay-ui` artifact (PNGs, logs and manifest) from the workflow run or follow the link in the PR comment. Artifacts are retained for 14 days. The bot edits a single marked comment per PR, guarding against stale runs. Fork/Dependabot PRs use a separate trusted workflow_run comment job, which only reads GitHub metadata and never checks out PR code or executes artifacts; it becomes active when that workflow is on the default branch. GitHub artifact links require sign-in and are not inline image hosting.

For local screenshots, run `bun install`, `bunx playwright install chromium`, `bun run build`, start the production server with an empty BEACON_URL and temporary DATA_DIR, then run `bun run ui:screenshots`. Output is in `ui-artifacts/`. Requires Node.js for the Playwright tooling; the application itself runs on Bun.
