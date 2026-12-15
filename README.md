# MeshDisplay

A single-container, self-hosted MeshCore network display for clubs and public screens. Independent of RF Party; powered by a configured Beacon instance. Bun, TypeScript, TanStack Start/Router/Query, MapLibre GL JS, MapLibre Landmarks, Three.js, SQLite and the public MeshCore Beacon HTTP/WebSocket API.

## Development preview

This is a development preview. MapLibre loads real elevation and vector tiles directly in the browser; MapLibre Landmarks renders the 3D environment. No simulated nodes or traffic are injected. Select a station for a focus card (`?selected=`), Escape clears. See `docs/DATA_SOURCES.md` for provider terms and attribution. The legacy `/api/terrain/*` endpoints and server tile cache have been removed; old terrain API requests return HTTP 410.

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

## Production UI screenshots

**UI screenshots** (desktop, kiosk, mobile), **Live Beacon screenshots** (geographic detail and station focus) and **Production appearance screenshots** (dawn, dusk, night, fog, cloud, rain and snow) run on PRs and dev/main pushes. They build and launch the actual production Docker image with a fresh database and the public read-only Beacon at `https://beacon.meshat.se`. All geographic sources and visual defaults are the same as production. Playwright opens the normal application, using only existing public navigation preferences for detail views. There is no screenshot-specific application mode, mocked data, synthetic tiles or injected styling. Appearance captures select the same illustrative weather and theme presets offered in the UI.

Download the `meshdisplay-ui` or `meshdisplay-live-ui` artifacts (PNGs, logs and manifest) from the respective workflow runs. The main overview artifact is linked in the PR comment. Artifacts expire after 14 days. A failed view may contain an actual production failure screenshot, marked as failed.

The separate **UI regression** workflow runs deterministic browser assertions against local fixtures, including terrain recovery, native layers and controls. It uploads logs and diagnostics only, never synthetic PNGs. The landmark pixel assertion uses an in-memory image solely for testing. It does not expose a test mode in the application.

For local screenshots, run the production container normally against Beacon, install browser tooling with `bun install --frozen-lockfile` and `bunx playwright install chromium`, then run `bun run ui:screenshots`. Output defaults to `live-ui-artifacts/`. `UI_BASE_URL` can target another running production deployment. `UI_VIEW_GROUP` selects overview, detail, appearance or all; it is a browser runner setting, not an application setting.
