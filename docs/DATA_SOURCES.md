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

## MapLibre visualization: Mapterhorn and OpenFreeMap

- **Terrain:** [Mapterhorn](https://mapterhorn.com/data-access/) public TileJSON,
  `https://tiles.mapterhorn.com/tilejson.json`, 512 px Terrarium WebP tiles.
  [Source attribution](https://mapterhorn.com/attribution/) lists the original
  data licences; Mapterhorn adds no licence of its own. Its
  [FAQ](https://mapterhorn.com/faq/) allows commercial and non-commercial
  display, caching and optional self-hosting subject to original licences.
  No current rate limit is stated; do not bulk-download the public endpoint.
  Actual Swedish source coverage, vertical datum and rendered resolution
  still need visual and point-fixture validation before release.
- **Vector:** [OpenFreeMap](https://openfreemap.org/), `https://tiles.openfreemap.org/planet`,
  OpenMapTiles schema with OpenStreetMap data. Project MIT; OSM data ODbL.
  Display the OpenMapTiles and OSM credits. Commercial display is allowed,
  no key or SLA. [Terms dated 2026-11-24](https://openfreemap.org/tos/) limit
  offline downloads to user-initiated areas of at most 3,000 tiles/50 MB,
  four parallel requests and an identifying User-Agent. No automated bulk
  prewarming is implemented. Normal browser tile requests only.
- **Configuration:** runtime `MAP_DEM_URL`, `MAP_VECTOR_URL`,
  `MAP_DEM_ATTRIBUTION`, `MAP_VECTOR_ATTRIBUTION`, `TERRAIN_ENABLED`,
  `VECTOR_ENABLED` and `MAP_TERRAIN_EXAGGERATION` (0.5–4, default 1).
  Custom endpoints need attribution and must be browser-accessible without
  credentials. The app never sends Beacon API keys, node IDs or packet
  contents to map providers; they can observe client IP and requested tile
  areas, including areas approached by automatic station focus. Self-host
  compatible sources or disable individual layers to avoid those requests.
- **Rendering:** MapLibre owns terrain, tile LOD, vector fills and building
  extrusions; Three.js uses its shared context for blocky symbolic masts
  and illustrative links. No satellite imagery, measured antenna heights
  or RF analysis. Browser cache only in this initial implementation; no
  persistent map cache or full offline guarantee claimed.

## Legacy API compatibility: AWS Terrain Tiles (Terrarium)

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

## Planned (not yet sourced)

- **Weather:** Open-Meteo, caching and attribution TBD (M3).

## Open Landmarks

The display uses the MIT-licensed `maplibre-landmarks` layer with the public
approved catalogue at `https://open-landmarks.benmaps.fr/api/v1/latest.json`.
At close zoom the browser checks the catalogue and fetches cells and models
for covered views. The provider can see the client's IP and requested area.
`MAP_LANDMARKS_URL` accepts a compatible API base URL. Set it empty to disable
requests. Disabling vector geography also disables landmarks.

The footer credits visible models by author and links to the project's licence
notices. Artistic contributions generally use CC BY 4.0. Imported models keep
their individual licences. OpenStreetMap-derived placement and index data are
ODbL. [Provider licensing](https://open-landmarks.benmaps.fr/licenses/).

The approved release checked on 15 December 2026 contained 24 models in the
Paris area. Swedish views continue to show mapped building extrusions until
models become available at those locations. The observatory in the synthetic
browser test is an original fixture.
