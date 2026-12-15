# MeshDisplay performance

The default `MAP_QUALITY=performance` targets low-power integrated graphics. Real 3D DEM terrain is enabled in all three profiles, with an explicit flat-map switch for diagnosis only. The low-end profile reduces the colour texture draped over terrain rather than removing the terrain itself.
Use Settings → Graphics quality or the normal URL parameter
`?quality=performance`, `?quality=balanced` or `?quality=quality`.
Changing quality recreates the native map; the camera hash preserves its location.

| Feature                         | Performance                      | Balanced | Quality  |
| ------------------------------- | -------------------------------- | -------- | -------- |
| Real DEM terrain                | On                               | On       | On       |
| Terrain drape texture cap       | 512 px                           | 1024 px  | Native   |
| Station models                  | On                               | On       | On       |
| Native building extrusions      | Footprints only                  | Zoom 14+ | Zoom 13+ |
| 3D trees                        | Off (native forest fill remains) | 600      | 1600     |
| Detailed roofs / street objects | Off                              | Off      | On       |
| Volumetric weather              | Off                              | Reduced  | On       |
| Water triangles                 | Native fill                      | 15000    | 50000    |
| Pixel ratio cap                 | 1                                | 1.25     | 2        |
| Traffic links                   | 20                               | 40       | 60       |

Auto-orbit is opt-in. On Performance and Balanced, sustained slow frames
can lower pixel ratio at the end of movement, with a 10-second cooldown
and recovery only after sustained fast frames. There is no global MapLibre
FPS cap; traffic pulses and slow fades request 33 ms and 250 ms frames.

## Reproduce the reported 3–5 second urban stalls

- In a normal browser on the target machine, check hardware acceleration
  in chrome://gpu and use 1080p.
- Compare the three profiles at the same city bookmark, e.g.
  `/?quality=performance&orbit=false#map=14/57.782/14.162/-28/40`.
  Repeat with `terrain=false` to isolate the DEM/render-to-texture path.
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

Performance caps vector source requests at zoom 14 and DEM at zoom 13,
uses normal overzooming rather than worker-side subdivision at each higher zoom,
and limits pitch to 40 degrees. POI labels and building extrusion buckets are
not created in that profile. Balanced limits pitch to 55 degrees. Both use
MapLibre's public source LOD controls. Station geometry and traffic
reconciliation wait until camera movement settles; Quality defers expensive
reconciliation during zoom only. Native camera controls remain responsive.

## Terrain texture budget (MapLibre 6.22.0)

The native renderer constructs a terrain tile at twice the DEM source tile
size (1024 for a 512 px source) and multiplies that by its RTT quality factor
of two. A native drape is therefore 2048 × 2048 pixels, or 16 MiB RGBA8 before
mipmaps. Lowering the canvas pixel ratio does not reduce this texture size.

`terrainBudget.ts` is an isolated, version-guarded compatibility adapter
because MapLibre 6.22.0 does not expose a public RTT resolution option.
It sets the native RTT renderer's size before the first frame and reapplies
on terrain/context recreation. Performance uses 512 px (16× fewer texture
pixels), Balanced 1024 px (4× fewer), Quality unchanged. This is a theoretical
texture-work reduction, not a measured frame-rate multiplier. The DEM source
pixels, native 128-cell mesh, elevation sampler, skirts, depth and station
anchors remain untouched. Map labels remain native symbols; ground roads and
building footprints may look softer. An incompatible renderer/version uses
the native defaults, never silently disables terrain.

The dense-city UI regression now requires real positive elevation and checks
the actual 512 px drape / 128-cell mesh on the running renderer, before and
after a scroll zoom. The optional flat switch remains available for A/B
diagnosis, not as the recommended configuration.

## Experimental Miniature engine

Select Map engine → Miniature (experimental), or use
`/?engine=miniature&quality=performance&orbit=false`.
The original MapLibre engine remains the default and is available with
`engine=native`. Both share the existing camera hash format and snapshot API.

This prototype renders a regional local-Mercator world directly in Three.js.
It uses one Web Worker and four in-flight requests to decode Terrarium DEMs,
simplify the surface to a 32 × 32-cell mesh per chunk, paint landuse, woods,
water, major roads and building footprints onto a static 128 × 128 colour
bitmap, and extract up to 512 illustrative buildings per city chunk.
A maximum 25 active chunks and 64 cached chunks limits geometry and memory.
The previous cover remains visible while a new LOD is loaded; work is deferred
until a scroll/pan settles. Beyond tile zoom 14, camera zoom is independent
of tile loading. Station height uses the same triangles that are rendered.
Stations reuse the existing GLB LOD2 assets; labels and traffic are bounded.

There is no native MapLibre terrain, GPU render-to-texture pass, per-tile
vector style compilation, hillshade, weather, landmark catalogue or detailed
building/vegetation module in this mode. This is intentionally a simplified
miniature, not a fully compatible replacement. Map tiles remain browser-fetched
with a bounded in-memory cache; server pre-generation / persistent chunk cache
and adaptive Martini triangulation are future experiments, not implemented.

### Retro visual direction

The Miniature map deliberately uses a ten-colour ground palette, quantized
after worker rasterization to eliminate blended colour noise. Major roads
are distinct from local roads; urban areas are broad colour fields. Real
DEM heights are rounded to 4 m at city LOD (8/16 m farther out) before
exaggeration and Mercator scaling, with station placement still sampled
from the actual rendered triangles. This is illustrative terrain, not a
survey-grade elevation display.

Houses retain their geographic centre and dominant footprint orientation.
Dimensions snap to 2 m and heights to 3 m. Two shared flat/gabled meshes
(12/16 triangles), vertex-coloured roofs and a small wall palette replace
generic axis-aligned boxes. The city cap is now 240 at z13 and 512 at z14; spatial selection
keeps multiple neighbourhoods visible instead of taking the first features.
At most two instanced building batches per chunk, no new textures or
real-time shadows. Distance haze and compact monospace labels reinforce
the retro aesthetic. Existing station sculptures remain unchanged.

### City density and zoom transitions

Small and large footprints and separate outer polygons are retained; holes
do not become buildings. The selection spreads across an 8 × 8 grid and
three footprint size classes. City tile z13 allows 240 buildings, z14 allows
512; the same two instanced batches are used. Unselected footprints remain
visible on the ground. No extra building textures are loaded.

Wheel input eases the camera distance over time; chunk LOD has a 0.4-zoom
hysteresis band. The worker prefetches the target cover while moving (at most
two in-flight requests), while geometry materialization waits until settled
and processes at most two chunks per frame. A completed LOD replacement
uses a 220 ms complementary screen-door fade with depth testing, not
transparent overlapping terrain. At most two covers are temporarily visible;
reduced-motion users get an immediate swap. The camera target height eases
to the new surface. No adaptive mesh or vertex geomorph is introduced.

### Retro traffic beams

Miniature uses capped square-section beams instead of one-pixel WebGL
lines: 12 faceted arc segments, four faces, 100 triangles per link. A
small vertex shader adjusts width to approximately four CSS pixels at
typical viewing distances, bounded by the hop length and a 160 m half-width
ceiling. Face shades are baked into vertex colours; cyan/amber confidence
colours and age fading remain. The same 20-link cap and endpoint-keyed
geometry cache apply. Packet pulses are square points moving in discrete
steps, backed by one reusable buffer rather than recreated geometry.
Native MapLibre traffic is unchanged.

### Link quality

The map now colours links by received SNR, with five fixed illustrative
bands from green (≥5 dB) to red (<−10 dB), and grey for unknown. These are
not LoRa decoding thresholds or packet delivery probabilities. Traffic
mode keeps the five-minute lifetime; Network quality mode shows persistent
site-local relationships from the last 24 hours, with separate real packet
pulses. Quality mode pools received SNR samples across both directions of
a pair; live traffic uses the directed mean. A relay observation's SNR
belongs exclusively to the final uniquely resolved transmitter→observer
hop; earlier legs are unknown unless measured independently. Trace packets
are excluded from this ordinary-observation calculation pending a dedicated
trace adapter.

Existing SQLite observation history supplies the rolling mean and mean RSSI
(where available). Production aggregation reads at most 20,000 recent
eligible observations per 30 seconds, shared across clients. Neighbor
details are fetched round-robin (12 local nodes per two minutes); the
latest reported SNR is only a fallback, not an average or proof of direction
or freshness of the signal itself. No repeated polling samples are invented.
A quality snapshot contains at most 250 pairs; existing renderer caps
apply after visible endpoint filtering. Static quality arcs do not request
continuous animation. The station card exposes sample counts and source.

### Approved retro voxel assets v2

The existing station pipeline serves the approved GLBs unchanged from
`public/models/retro/`. All 27 runtime hashes are checked against the
imported manifests. Primary sculptures are 180 m high; the optional
associated Observer terminal is 90 m high. Both use a constant scale 90
and 8/32/64 CSS-pixel representation thresholds with 15% hysteresis.
Miniature uses its cheap point markers at distance; native uses native
markers. The supplied cable connects the named ports along the authored
northward layout, with gentle slope adaptation; on steep terrain the
terminal remains independently grounded and the cable is omitted.
Station and cable batches reuse the authored one/two material primitives.

Payload codes travel on the same link as the newest observation; persistent
quality edges carry the payload only from real recent traffic. The approved
packet catalogue maps 0x00–0x0B and 0x0F, with unknown fallback. Quality
profile can show up to 12 in-flight GLB instances above 12 projected CSS
pixels; Balanced/Performance and distant packets use existing lightweight
pulses. Independent Packet animation and Packet size preferences leave
SNR colours and link visibility intact. Default packet model size is 6 m,
with 3/12 m options. All 14 packet asset types and the cable are lazy loaded
from a finite cache. No new renderer or external libraries.

### Monument arrangement

Stations use fixed illustrative monument dimensions of 180 m and 90 m (2.4× the previous 75/37.5 m).
A stable per-ID heading chooses one of eight orientations; the whole paired
terminal and cable assembly rotates together. A cached, camera-independent
spatial hash reserves conservative footprint disks, tries the real position
first and searches nearest 15 m rings up to 360 m only when necessary.
Extremely crowded sites that cannot fit within the bound fall back to a
marker. Real geographic coordinates are unchanged in the snapshot and
station details. Display labels, selection/focus, terrain samples and
traffic endpoints use the same displaced geographical anchor in both engines.

### Seam-free same-level terrain

Adjacent Miniature tiles use one canonical DEM source owner per global
grid vertex, including corners and overzoomed parent boundaries. The
worker reuses neighboring DEM images (36-image bounded LRU; at most
one east, south and diagonal halo per source tile). If an owner cannot
be fetched, local edge sampling remains available and the cover is
reported degraded. All ground meshes share an identical model transform
and bit-identical site-local Float32 lattice coordinates. Building batches
retain their original tile-local transform. Duplicate vertical skirts are
removed because active covers contain a single LOD; a complementary fade
still handles transitions between complete covers. Terrain geometry drops
from 2,304 to 2,048 triangles per tile. The same rendered height field
continues to anchor buildings and stations. Diagnostics check actual
shared XYZ vertices on cover changes, not on each frame; browser
regressions require zero mismatched edges and zero missing halo owners.

Explicit station focus uses a proportionally larger camera standoff so the enlarged sculptures and terminal fit in the frame. The camera-independent spatial hash cell size is derived from the largest reservation diameter; no extra per-frame work or zoom-dependent model scaling is introduced.
