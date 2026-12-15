# Rendering ownership

Miniature is the sole geographic renderer. It renders a site-local Mercator world in Three.js, using a single WebGL context. The former MapLibre implementation was retired in PR #17.

| Responsibility                                                                | Owner                                |
| ----------------------------------------------------------------------------- | ------------------------------------ |
| DEM and vector fetch, decoding, categorical texture and simplified footprints | Chunk worker                         |
| Terrain meshes, cache, shared seams, building instances and cover transitions | MiniatureChunks                      |
| Projection, navigation, camera bookmarks and lighting                         | MiniatureScene / OrbitControls       |
| Station layout, LOD, instanced sculptures, cables, markers and labels         | MiniatureNetwork and station helpers |
| Local close-mode layout transitions                                           | StationPresentation                  |
| SNR beams and observed packet animations                                      | MiniatureNetwork / PacketTraffic     |
| Geographic attribution, fullscreen, focus and UI preferences                  | MiniatureScene and route             |

Terrain and buildings use the same rendered height field as stations. Missing DEM is not sea level. Distant traffic may use provisional terrain-only reference heights; that never changes geographic node coordinates or radio measurements. Data provenance and actual observations remain independent of illustrative geometry.

Regional station monuments are 180/90 m. The existing close-mode presentation halves the size of nearby stations with hysteresis and a short transition; actual node coordinates remain unchanged. Preserve current LODs, cable ports, collision layout, measured SNR semantics and event timeline.

The map uses neutral white directional and hemisphere lighting and a categorical retro palette. No warm global tint or post-processing filter. Day/night are supported; retired weather, seasonal vegetation, external landmark and infrastructure layers are not active features.

Run exact-head CI, deterministic browser regressions and actual production screenshots before merge. Software WebGL timings are not target-hardware benchmarks.
