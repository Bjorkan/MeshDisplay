# Data source registry

Every external geographic or environmental provider MeshDisplay depends on,
with the terms that were verified before use. A provider ships as default
only with an entry here. No provider is assumed to permit caching or
redistribution; the notes below record what was actually confirmed.

## Network source: MeshCore Beacon API (Meshat instance)

- **Base URL:** `https://beacon.meshat.se` (configurable via `BEACON_URL`).
- **Dataset:** live MeshCore observation network; REST (`/nodes`, `/observers/directory`, `/packets`, per-packet detail) plus WebSocket (`/ws`: hello → configure → subscribe → events, ping every 30 s). Server version observed 2.3.4; minimum versions advertised in `/info`.
- **Licence / attribution:** the Beacon server is AGPL-3.0-or-later, but MeshDisplay only consumes its public read API — no server code is vendored or redistributed. API data is publicly broadcast radio metadata. Attribution for the instance is shown in the UI footer area when configured; map/elevation attribution stays separate below.
- **Access terms:** public read endpoints need no key. Per-client rate limit 600 requests/minute with a 600-request burst cap; `429` carries `Retry-After` and is honored with backoff. WebSocket upgrades capped separately. The client coalesces concurrent identical requests, caps response bodies (8 MB), paginates list endpoints and isolates the site with an IATA filter (`BEACON_IATAS`, default `JKG`).
- **Caching:** observations and node metadata are persisted in the local SQLite store (the display's working set, 7-day retention) — an operational cache, not a redistribution. Terrain tiles follow their own provider terms below.
- **Fallback:** any fetch, decode or cache failure yields nulls; the scene retains the last valid terrain or falls back to a flat grid until recovery. Offline CI runs with `BEACON_URL=""` and tests the flat path; real-provider compatibility is verified by the live CI job against Meshat's instance.

## Terrain: AWS Terrain Tiles (Terrarium)

- **URL template:** `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`
- **EU replica:** `https://elevation-tiles-prod-eu.s3.eu-central-1.amazonaws.com/terrarium/{z}/{x}/{y}.png`
  (listed as a full replication in `eu-central-1`; override with `TERRAIN_URL`).
- **Dataset / version:** Tilezen Joerd Terrarium, zooms 0-15, 256 px PNG,
  Web Mercator, elevation `(R * 256 + G + B / 256) - 32768` metres. The
  decoding is pinned by `tests/terrain.test.ts` against the documented
  formula and was spot-checked against real tiles (Jönköping z12 shows the
  ~86 m lake level against ~270 m hills).
- **Licence / attribution:** source-dependent, see
  [joerd attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
  For the default Swedish site the applicable line is:
  _Europe terrain data produced using Copernicus data and information funded
  by the European Union - EU-DEM layers._ Surfaced in the UI via
  `/api/terrain/info`; commercial use of the hosted tiles was confirmed
  acceptable by the maintainer (tilezen/joerd#228). The service states no
  rate limits but is not CDN-cached; MeshDisplay keeps a bounded local
  cache (`/data/cache/terrain`, payload-and-metadata LRU, immutable tile cache) instead of
  refetching continuously.
- **Caching / redistribution:** tiles are cached on disk for display use;
  no bulk download or redistribution. Respect provider terms if they change.
- **Fallback:** any fetch, decode or cache failure yields nulls, and the
  scene falls back to the flat grid. A warmed cache keeps the last usable
  landscape through a provider outage. Offline CI uses a local synthetic Terrarium tile source through the production backend, including an incomplete-grid recovery scenario. Real-provider compatibility is verified separately.

## Vectors: OpenFreeMap / OpenMapTiles (MVT)

- **TileJSON:** `https://tiles.openfreemap.org/planet` (discovered at server
  startup; the advertised `tiles[0]` template carries a versioned planet-build
  segment, e.g. `.../planet/20261122_124456_pt/{z}/{x}/{y}.pbf`, which changes
  on every rebuild — never hard-code the template). Override with
  `VECTOR_URL` when a pinned template is required. Verified 2026-12-14.
- **Dataset / version:** OpenMapTiles schema, maxzoom 14. Layers used:
  `water`, `waterway` (lakes, rivers, coastline), woods/scrub vegetation,
  `building` (PR3), `transportation` (PR3). `render_height`/`render_min_height`
  where present, otherwise explicit configured estimates — never presented as
  measurements.
- **Licence / attribution:** map data © OpenMapTiles © OpenStreetMap
  contributors (ODbL). Surfaced in the UI via `/api/terrain/info`
  (`vectorAttribution`) next to the terrain credit.
- **Access terms:** openfreemap.org/tos (verified 2026-12-14) — free as-is
  service, no automated bulk collection. MeshDisplay proxies tiles on demand
  for display through the same bounded on-disk LRU cache pattern as terrain
  (`/data/cache/vectors`, per-provider keys, negative caching, no bulk
  download or redistribution). A TileJSON/provider outage degrades to
  terrain without vector layers, never a failed boot.
- **Fallback:** missing tiles hide water/vegetation locally via ancestor
  fallback inside the engine; failed vector fetches are nulls with `NO_STORE`.

## Planned (not yet sourced)

- **Weather:** Open-Meteo, caching and attribution TBD (M3).
