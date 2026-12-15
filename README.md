# MeshDisplay

A single-container, self-hosted MeshCore network display for clubs and public screens. Independent of RF Party; powered by a configured Beacon instance. Bun, TypeScript, TanStack Start/Router/Query, Three.js, SQLite and the public MeshCore Beacon HTTP/WebSocket API.

## Development preview

This is a development preview. The Miniature renderer loads real elevation and vector tiles directly in the browser and renders a simplified retro world in Three.js. No simulated nodes or traffic are injected. Select a station for a world-anchored bubble (`?selected=`); Escape closes the current interaction or resumes presentation. See `docs/DATA_SOURCES.md` for provider terms and attribution. The legacy `/api/terrain/*` endpoints and server tile cache have been removed; old terrain API requests return HTTP 410.

```sh
cp .env.example .env
# Edit .env to choose a Beacon instance and site.
docker compose up --build -d
```

Open http://localhost:3000/ for the always-on presentation without permanent controls or statistics. Autopilot and live traffic are built in. A pointer press reveals temporary Explore; hover, wheel and keyboard alone do not interrupt Presentation. Resume presentation explicitly or after two minutes without interaction, even when settings or a station selection is open. Escape closes an open panel or selection, then resumes presentation. One container and one named volume. No broker or separate database is deployed. Leave BEACON_URL empty to inspect the empty UI without an upstream. Do not expose this unauthenticated display/API directly to the internet.

For development: `bun install`, then `bun run backend` and `bun run dev` in two terminals. Production uses a single Bun process and port.

## Beacon API contract

MeshDisplay ingests from a MeshCore Beacon instance (default `https://beacon.meshat.se`) over public HTTPS REST and WebSocket. It never publishes, never transmits, and needs no API key for public endpoints.

- **REST bootstrap and polling:** `/nodes` (with `?neighbors=true` for neighbor pairs), `/observers/directory`, `/packets?since=` and per-packet details. Polls are paginated, bounded, coalesced and rate-limit aware (`429` honors `Retry-After`).
- **Live stream:** `/ws` with `configure` (resolved paths + observer keys) and `subscribe` (site IATAs, packet/observer/node events), ping every 30 s, exponential-backoff reconnect with automatic resubscribe. Reconnects recover through serialized, paginated REST polling with a persistent time watermark. Recovery is bounded by upstream retention; delayed data outside the overlap window is not guaranteed.
- **Identity:** nodes and observers are keyed by full Ed25519 public key; Beacon UUIDs are resolved through the observer directory, per-node associations and on-demand detail fetches. Observers without known positions are anchored to their associated node radio when Beacon reports the association.
- **Links:** a drawn link always has an identified sender — the packet origin key or a single high-confidence resolved source. Ambiguous, multi-candidate or missing attribution yields a node pulse, never a link. One-byte path hashes (`hashSize ≤ 1` with a remaining path) are dropped at ingest as too easy to misinterpret; zero-hop receptions carry no path and are unaffected.
- **Dedup:** observations are unique by `(packetHash, observer, heardAt)`. Exact redeliveries and out-of-order duplicates collapse; later detail responses enrich existing observations; verbatim repeats at a new timestamp and different observers' hearings are stored as distinct observations.
- **Health:** `/healthz` exposes connection state, subscription state, reconnect attempts, queue depth, dropped counters, DB write latency and per-reason rejection counts. Nothing logs payloads, keys or identifying radio details.

## Public channel previews

Packet names come from confidently resolved Beacon identities, not the intermediate radio hop. Uncertain identities are omitted. Optional Public group-text previews require both `PUBLIC_CHAT_CHANNEL_ID` in the server environment (default `0`, disabled) and `publicChat=true` in the display URL or the Explore setting. Verify the canonical Public channel's numeric ID on your Beacon instance (Meshat: `16` at verification). The backend checks the ID, name, known-key flag and canonical `11` hash, then reads `/channels/{id}/messages`, not `/messages?hash=…`. Beacon v2.3.4's channel-ID query uses `channel_messages.channel_id` rather than its collision-prone short hash. Only a uniquely correlated, recent group-text occurrence can receive a bounded preview. Reported chat sender names are not cryptographically verified. No private message content or keys are imported; previews remain short-lived in memory and are never written to SQLite. Server opt-in authorizes delivery to connected browsers; the browser toggle is a display preference, not access control.

## Automatic lighting

Both Presentation and Explore default to `theme=auto`. Explicit `theme=day` and `theme=night` lock the lighting. Set `SITE_TIME_ZONE` to an IANA zone such as `Europe/Stockholm` for the displayed site; an empty value uses the browser's local clock. Auto uses an illustrative local-time dawn (06–08) and dusk (18–20), not measured weather or astronomical sunrise. Lighting blends without rebuilding terrain or resetting traffic.

## Historical highlights

The director can replay a historic packet from the last 24 hours, ranked by longest resolved contiguous route segment (estimated sum of hop distances) or most distinct mapped receiving observers among packets with a replayable route. Beacon is the primary provider: scoped top-node and top-observer statistics guide station selection, four bounded six-hour packet searches nominate up to twelve candidates by reported hop count and reception count, and packet details establish actual routes and unique mapped receivers. One upstream request per scheduler step, shared client timeout and rate-limit handling, refresh no more often than ten minutes after completion; cache expires after thirty minutes. These are candidate highlights, not global record claims: Beacon does not expose a ranked geographic distance or unique-observer packet endpoint. Local SQLite provides a per-category fallback (at most 20,000 retained rows per five minutes). The replay caption distinguishes Beacon sample from local retained history. At most one historical highlight is considered per tour cycle, alternating categories when possible, with a 20-minute occurrence cooldown. Replays use a separate blue dashed route, voxel pulse and temporary dated Replay caption. Real traffic remains live; replay does not update live counters, reactions or links, and never includes chat text. Missing route coordinates or terrain skip the shot.

## Neighborhood shots

Once per tour cycle, after two station visits, the director can frame a compact group of three to eight real nearby station positions. Associated observers and co-located models do not count as separate positions. The shot uses the existing terrain-gated flight and viewport-aware framing; if there is no suitable group it continues to individual stations. No synthetic links or stations are added.

## Packet-follow shots and TV text

Automatic tours may follow a visible live packet with a known consecutive hop, at most once per regional tour cycle and for at most 6.6 seconds. No new terrain requests are made for these short shots; the camera stays at its current range and returns to a normal tour if the route ends or the view becomes unsafe. Live-packet following and historical highlights are always part of Autopilot. World text follows the CSS viewport short edge: 100% below 1000 px, 150% from 1000 px and 200% from 1800 px. Larger labels share the same bounded overlay layout and do not reload the scene.

## Continuous-operation measurement

Run `bun run ui:soak` against a running production server (default `http://127.0.0.1:3000`, or `UI_BASE_URL`). It opens the ordinary UI-free Presentation for eight hours, samples actual render frames, heap, DOM, GPU resource counts and bounded terrain/traffic budgets, and exercises client-only WebSocket reconnections. Set `UI_SOAK_DURATION_MS=60000` for a short smoke run; `UI_SOAK_SOFTWARE=true` selects SwiftShader for CI rather than a representative GPU. Output is `ui-soak-artifacts/samples.ndjson` and `summary.json` (or `UI_ARTIFACT_DIR`). Public text is off and the script never transmits radio data. Inspect the time series and repeat on target hardware; a passing short run is not an eight-hour stability result.

## Product roadmap

See [the Living Mesh specification](docs/LIVING_MESH_SPEC.md) for the current product and acceptance criteria, [product boundaries](docs/PRODUCT.md), [design rules](docs/DESIGN.md) and [the longer-term roadmap](docs/ROADMAP.md).

## Next milestones

- Validate camera flights, node showcases, interaction handoff and presentation during long-running sessions.
- Enrich real packets with confidently identified endpoints, channel and optional public text.
- Add bounded world-anchored packet labels and visual station reactions.
- Automatic local-time lighting and continuous-operation validation.

CI exercises Beacon contract fixtures, build, type check and container startup. A separate required-to-pass live Beacon job runs on pushes to dev/main, pull requests and manual dispatch, independently of the frontend build. It starts the real Bun backend with a fresh SQLite database, connects to Meshat's public Beacon instance (https://beacon.meshat.se, no key needed for public endpoints), subscribes the live WebSocket, waits up to five minutes for a fresh packet observation, verifies its SQLite persistence and API representation, and checks WebSocket notifications. It never publishes anything or logs packet contents, keys or identifying radio details. A Beacon outage or absence of valid live traffic fails this integration job; it does not silently skip. The production Beacon instance remains configurable and is not changed by CI.

## Production UI screenshots

**UI screenshots** (desktop, kiosk, mobile), **Live Beacon screenshots** (geographic detail and station focus) and **Production appearance screenshots** (day and night) run on PRs and dev/main pushes. They build and launch the actual production Docker image with a fresh database and the public read-only Beacon at `https://beacon.meshat.se`. All geographic sources and visual defaults are the same as production. Playwright opens the normal application, using only existing public navigation preferences for detail views. There is no screenshot-specific application mode, mocked data, synthetic tiles or injected styling. Appearance captures select the same day/night lighting offered in the UI.

Download the `meshdisplay-ui` or `meshdisplay-live-ui` artifacts (PNGs, logs and manifest) from the respective workflow runs. The main overview artifact is linked in the PR comment. Artifacts expire after 14 days. A failed view may contain an actual production failure screenshot, marked as failed.

The separate **UI regression** workflow runs deterministic browser assertions against local fixtures, including terrain and WebGL recovery, city navigation, terrain seams, voxel sculptures, packet animations and controls. It uploads fixture screenshots, logs and diagnostics separately from live production captures. It does not expose a test mode in the application.

For local screenshots, run the production container normally against Beacon, install browser tooling with `bun install --frozen-lockfile` and `bunx playwright install chromium`, then run `bun run ui:screenshots`. Output defaults to `live-ui-artifacts/`. `UI_BASE_URL` can target another running production deployment. `UI_VIEW_GROUP` selects overview, detail, appearance or all; it is a browser runner setting, not an application setting.

## Typography

MeshDisplay uses exactly two project typefaces: **Pixelify Sans** (400–700, display headings and prominent labels) and **Rubik** (300–900, UI, body text and ordinary labels). The original variable fonts and SIL Open Font License 1.1 texts are vendored in `public/fonts/` and served from the same origin. Vite copies them into the production client output, including the Docker image. No runtime font service, new package dependency or CDN is needed. Both support Swedish Å, Ä and Ö. See [font provenance](public/fonts/README.md) and [design rules](docs/DESIGN.md).

Visual relief is fixed at twice the real elevation to make hills and valleys legible. The former `MAP_TERRAIN_EXAGGERATION` environment variable is no longer used. Station and packet anchors and camera clearance use the rendered terrain, not a second unscaled surface.

Real 3D terrain, live-traffic links, station bubbles, automatic world text and the normal 64 CSS-pixel peak packet size are fixed design defaults. The old terrain, linkMode, textScale, bubbles, packetFollow, historicalReplays and packetSize URL options are ignored. Station information is shown through the world-anchored station bubble; there is no separate station details panel. Terrain provider failures use the existing retry/fallback state, not a selectable flat map.

Packet animation always uses the 3D packet catalogue, with automatic outlined-pulse fallback for subpixel/over-budget packets. There is no packet-animation selector; legacy `packetDisplay=off` or `pulse` parameters are ignored.

## Region selection

Beacon's `/api/v1/iatas` directory supplies region codes, friendly names and map centres. Press the regions icon in temporary Explore to choose one, several, or All; the chosen scope is stored locally in the browser. `?iata=jkg`, `?iata=JKG,GOT`, or `?iata=all` locks the scope and hides the picker. The server maintains one shared all-IATA Beacon ingestion connection; `BEACON_IATAS` supplies the initial browser selection only. Scoped HTTP snapshots and WebSocket channels use stored Beacon membership; up to 500 mapped stations per scope, with 16 shared cached scopes. Existing site-radius API requests without `iata` remain compatible. Public text defaults on; discover the unique canonical Public channel from Beacon's hash-filtered catalogue, or pin an explicit server channel ID. The channel must pass verification before content is fetched. Sky is a procedural day/night gradient without atmospheric terrain fog. Adjacent LODs are warmed within the existing terrain cache budget.

Scoped traffic and replay use the IATA attached to the actual reception, not a guess from an observer's present location. Existing SQLite rows without IATA evidence are not treated as regional observations. Scoped packet summary counts are intentionally omitted rather than reuse global packet totals.
