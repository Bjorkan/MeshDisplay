# Data source registry

Every external geographic or environmental provider MeshDisplay depends on,
with the terms that were verified before use. A provider ships as default
only with an entry here. No provider is assumed to permit caching or
redistribution; the notes below record what was actually confirmed.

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
  cache (`/data/cache/terrain`, LRU, ETag revalidation) instead of
  refetching continuously.
- **Caching / redistribution:** tiles are cached on disk for display use;
  no bulk download or redistribution. Respect provider terms if they change.
- **Fallback:** any fetch, decode or cache failure yields nulls, and the
  scene falls back to the flat grid. A warmed cache keeps the last usable
  landscape through a provider outage. Offline CI runs with
  `TERRAIN_ENABLED=""` and tests the flat path; real-provider compatibility
  is verified manually against the tiles above.

## Planned (not yet sourced)

- **Vector land cover / roads / buildings:** OpenFreeMap / OpenFreeMapTiles,
  terms and layer selection to be recorded here before integration (M2.2).
- **Weather:** Open-Meteo, caching and attribution TBD (M3).
