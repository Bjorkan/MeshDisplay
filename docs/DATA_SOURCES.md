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

## Retired terrain API

The server-side AWS Terrarium decoder, tile cache and `/api/terrain/*` endpoints have been removed. MapLibre now requests the configured DEM directly. Existing disk cache files are not automatically deleted.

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

## Native environmental data (candidate integration)

- Woodland: `https://tiles.jasontally.com/basemap.pmtiles`, public Protomaps schema archive. The provider explicitly offers keyless range access and no quota at https://tiles.jasontally.com/en/. OSM-derived data is ODbL. This is an independently operated service without verified SLA; actual Swedish data, CORS and availability still require live testing. Override `MAP_WOODLAND_URL` with compatible Protomaps TileJSON or PMTiles, or empty to disable.
- Infrastructure: Overture prebuilt base PMTiles, documented by Landmarks at https://am2222.github.io/maplibre-landmarks/guide/power. Source version 2026-11-18.0, OSM and Overture attribution; https://docs.overturemaps.org/attribution/. These prebuilt tiles are intended for exploration, not a production-ready basemap. Used only for optional environmental props; override or disable with `MAP_INFRASTRUCTURE_URL`. No keys or extra server required. Actual coverage and performance require validation. Both services receive browser IP and geographic range requests; no Beacon payloads.

Buildings are a single OpenFreeMap wall system (`building-blocks` extrusions
with `render_height`). The Overture `buildings.pmtiles` experiment was removed:
their tiles are documented for exploration, not production use, Swedish tagged
roof coverage is negligible, and two overlapping wall systems caused visible
glitches while panning. Pitched roofs still render through RoofsLayer wherever
the source carries roof tags (covered by the deterministic fixture).
