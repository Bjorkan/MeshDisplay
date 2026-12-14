# Synthetic neighbourhood for visual regression

The screenshot job runs against **synthetic-neighbourhood-v1**, authored in
`scripts/visual-world.ts` without OSM data, imagery, external tiles, or a
random seed. The origin is WGS84 57.7826° N, 14.1618° E. Distances use local
Mercator metres at that latitude: east and south are positive. All features
are invented, including the fixture mast at (0, 0). This is not a map of the
actual site or a source of live radio observations.

- The Terrarium PNGs sample a continuous analytic terrain at pixel centres.
  Adjacent tiles represent the same hillside, not copies of one image.
- MVT 2.1 / OpenMapTiles layers include 28 footprints with known heights and
  roof attributes, woods and open ground, a lake with an island, a road
  crossing a tile edge, an intersection, a turning loop and a bridge.
  Dataset attributes are not promises that every renderer draws each detail.
- The production backend reads loopback TileJSON and serves PNG/PBF through
  the app's same-origin tile endpoints and normal cache. The browser checks
  the actual centre PBF with the production decoder and records its feature
  counts, URL, viewport, canvas size and draw samples for both views.
- Images 17 and 18 show an overview and a station-context view of the same
  world, using the existing camera. They are **not** a reference-quality R5
  near shot. They do not prove camera-driven LOD, physical mast scale, roofs
  or ground alignment. Live Beacon CI is separate.

Run locally in three terminals after `bun install --frozen-lockfile` and
`bun run build`:

```sh
bun scripts/terrain-fixture.ts
```

```sh
BEACON_URL='' TERRAIN_ENABLED=true VECTOR_ENABLED=true \
  TERRAIN_URL='http://127.0.0.1:3001/{z}/{x}/{y}.png' \
  TERRAIN_ATTRIBUTION='Synthetic terrain fixture' \
  VECTOR_TILEJSON_URL='http://127.0.0.1:3001/tilejson' VECTOR_URL='' VECTOR_ATTRIBUTION='Synthetic vector fixture' \
  DATA_DIR="$(mktemp -d)" bun server.ts
```

```sh
bunx playwright install chromium
bun run ui:screenshots
```

The outputs are `ui-artifacts/17-*.png`, `18-*.png` and `manifest.json`.
Run `bun test tests/visual-world.test.ts` for the decoder, winding, tile-seam,
height and determinism checks.

## Manifest fields (QA-01a)

Each `manifest.json` records the top-level `sha` (harness `git rev-parse HEAD`,
`'unknown'` when repository metadata is unavailable), `screenshots`,
`failures`, `browser`, `fixtureTime` and `fixture` string. Per capture in
`captures`:

| Field                                                                                     | Meaning                                                                                                                                                           |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sha`                                                                                     | Code revision the screenshot was taken against                                                                                                                    |
| `capturedAt`                                                                              | Harness wall-clock ISO timestamp of the capture                                                                                                                   |
| `pose`                                                                                    | Structured URL camera params: `sky`, `quality`, `orbit`, `labels`, `traffic`, `kiosk`, `selected` (`null` when absent)                                            |
| `probe`                                                                                   | `window.meshDisplayVisualSample()` report when the app runs a `--mode visual-test` build, otherwise `null` (see `docs/visual/QA-01-fixture.md` once consolidated) |
| `url`                                                                                     | Raw page path + query (pose source of truth)                                                                                                                      |
| `viewport`, `deviceScaleFactor`                                                           | Capture geometry (DPR is pinned to 1)                                                                                                                             |
| `dataOrigin`, `sourceState`, `nodes`                                                      | Snapshot provenance and node count                                                                                                                                |
| `canvasPixels`, `terrain`, `geography`, `tileZoom`, `tileProgress`, `webgl2DrawsPerFrame` | Rendered scene state and GPU draw samples                                                                                                                         |

`probe: null` on standard builds is documented behaviour, not an error: the
readiness probe only mounts in visual-test builds.
