# MeshDisplay performance

The default `MAP_QUALITY=performance` targets low-power integrated graphics. It now defaults to a flat map: real DEM terrain can be explicitly enabled with `?quality=performance&terrain=true`, or use Balanced/Quality. This avoids MapLibre's terrain render-to-texture allocation and invalidation during zoom.
Use Settings → Graphics quality or the normal URL parameter
`?quality=performance`, `?quality=balanced` or `?quality=quality`.
Changing quality recreates the native map; the camera hash preserves its location.

| Feature                             | Performance                      | Balanced | Quality  |
| ----------------------------------- | -------------------------------- | -------- | -------- |
| Real DEM terrain                    | Opt-in                           | On       | On       |
| Station models                      | On                               | On       | On       |
| Native building extrusions          | Footprints only                  | Zoom 14+ | Zoom 13+ |
| 3D trees                            | Off (native forest fill remains) | 600      | 1600     |
| Detailed roofs / street objects     | Off                              | Off      | On       |
| Volumetric weather                  | Off                              | Reduced  | On       |
| Water triangles                     | Native fill                      | 15000    | 50000    |
| Pixel ratio cap                     | 1                                | 1.25     | 2        |
| Traffic links                       | 20                               | 40       | 60       |

Auto-orbit is opt-in. On Performance and Balanced, sustained slow frames
can lower pixel ratio at the end of movement, with a 10-second cooldown
and recovery only after sustained fast frames. There is no global MapLibre
FPS cap; traffic pulses and slow fades request 33 ms and 250 ms frames.

## Reproduce the reported 3–5 second urban stalls

- In a normal browser on the target machine, check hardware acceleration
  in chrome://gpu and use 1080p.
- Compare the three profiles at the same city bookmark, e.g.
  `/?quality=performance&orbit=false#map=14/57.782/14.162/-28/40`.
  Repeat with `terrain=true` to isolate the DEM/render-to-texture path.
- Record a Chrome Performance trace while dragging repeatedly across the city,
  then repeat with traffic disabled. Inspect p95/p99 frame times, long tasks,
  GPU utilization, and heap/VRAM growth.
- Existing UI regression now includes a dense 500-node fixture with 60 traffic
  candidates and records `performance-city-pan.json` (rAF gaps, long tasks
  and pixel ratio). It exercises scroll zoom across city tile thresholds as well as dragging. Use the same fixture server as the UI regression workflow.
  Set `UI_MAX_PAN_GAP_MS=1000` on calibrated hardware to fail on long gaps.
  SwiftShader in CI is not a hardware performance benchmark.
- Verify 24-hour stability on a real kiosk and compare idle CPU and memory.
  Targets: 30 FPS during navigation (33.3 ms frame budget), no multi-second
  freezes, no continuous station or traffic repaint when the map is idle,
  and no unbounded memory growth. These are targets, not measured results.

## Data path

The version-2 HTTP snapshot remains compatible. The server shares a serialized
snapshot across clients and sends generation-checked section deltas once per
second when dirty (every five seconds for clock-driven expiry). Missing,
malformed or oversized deltas fall back to HTTP. The SQLite conflict index is
partial; measure write throughput and inspect EXPLAIN QUERY PLAN on a populated
database before further indexing.

The current changes preserve the existing geographic model anchors, the
MapLibre rendering ownership, and the Beacon confidence rules. They do not
guarantee that every upstream native tile or third-party module avoids main-thread
work. If Quality continues to stall, compare CPU/GPU traces of individual
Landmarks modules and report reproducible upstream issues.

## Zoom-specific changes

Performance caps vector source requests at zoom 14 and optional DEM at zoom 13,
uses normal overzooming rather than worker-side subdivision at each higher zoom,
and limits pitch to 40 degrees. POI labels and building extrusion buckets are
not created in that profile. Balanced limits pitch to 55 degrees. Both use
MapLibre's public source LOD controls. Station geometry and traffic
reconciliation wait until camera movement settles; Quality defers expensive
reconciliation during zoom only. Native camera controls remain responsive.
