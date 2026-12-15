# Rendering ownership in MeshDisplay

PR #15 targets one geographic/rendering stack: MapLibre GL JS 6.22.0, MapLibre Landmarks 0.6.1 and Three.js 0.186.0. No second production terrain engine.

## Delegate by responsibility

| Responsibility                                                                 | Owner                    |
| ------------------------------------------------------------------------------ | ------------------------ |
| DEM geometry, tile fetching/caching, vectors, roads, landcover, extruded walls | MapLibre                 |
| Projection, navigation, camera animations and bookmarks                        | MapLibre                 |
| Native station symbols, placement, collision and symbol hit testing            | MapLibre                 |
| Source attribution collection, fullscreen and map controls                     | MapLibre                 |
| WebGL renderer, render origin, camera matrices, lighting and module lifecycle  | Landmarks ModuleLayer    |
| Woodland scattering, instancing, visual LOD, shaders and disposal              | Landmarks TreesLayer     |
| Water surface geometry and materials                                           | Landmarks WaterLayer     |
| Tagged roof geometry and wall adjustment                                       | Landmarks RoofsLayer     |
| Catalogue model loading, residency and removal                                 | Landmarks LandmarksLayer |
| MeshCore feature data, observed links, packet animation and UI                 | MeshDisplay              |

Native `StreetFurnitureLayer` owns the communication tower meshes, instancing, placement and resource lifecycle. All MeshCore roles use its tower silhouette; labels distinguish roles. Source tags supply a symbolic zoom-dependent height rather than measured mast heights.

## Necessary application integration

- TreesLayer owns forest scattering, native models, water masking and elevation sampling using direct Protomaps-schema vector tiles. The old woodland GeoJSON schema adapter has been removed. Overture infrastructure tiles feed PowerLinesLayer and StreetFurnitureLayer directly. Provider availability and coverage must be verified.
- Keep the terrain coverage check and last-known station anchors. Zero metres is a valid sample, not the missing-data sentinel. MapLibre refreshes failed tiles; the application sets bounded retry and degraded-status policies.
- Use Landmarks localPosition/originAt for station coordinates. Apply MapLibre's local metre scale at each geographic anchor because the upstream origin-relative height is otherwise insufficient for our sub-metre fixture tolerance.
- Retain the application camera-distance/framing policy and station symbol-size policy. The libraries perform projection and actual camera rendering.
- Keep a small footer mount adapter and custom-layer reattachment hook. MapLibre restores its style/camera; Landmarks manages module/GL resources and injects its own model attribution source into MapLibre's native AttributionControl.
- Roofs require actual compatible tagged attributes and feature IDs. Ordinary untagged footprints stay native extrusions. No invented measured roof or antenna heights.
- The depth-probe LabelOcclusion module does not account for elevated station symbols. Do not hide correctly placed labels using a ground-only probe. MapLibre native symbol collisions remain enabled.
- The legacy backend terrain engine and API have been removed at the owner's direction. MapLibre owns DEM requests and caching; old endpoints return HTTP 410.

## Verification

Run exact-head CI, UI regression and production screenshot workflows without weakening gates. Deterministic fixtures verify forest, water, tagged roof, native label identity and selection, valid zero elevation, DEM outage, WebGL recovery and geographic alignment; they do not publish images. Screenshot workflows capture only ordinary production Docker UI with live Beacon and real geographic sources. Inspect actual production PNGs, not just counters. Human visual approval and independent review remain required before merging PR #15.

The remaining adapters are data, reliability and presentation policies, not independent renderers. Additional cloud, fog, precipitation or power-line effects are optional product decisions, not unfinished engine migration.

## Environment presets

Landmarks FogLayer, CloudsLayer, RainLayer and SnowLayer implement selectable visual weather. Native theme and season controls provide daylight, dawn, dusk, night and seasonal vegetation. LabelOcclusion manages ordinary place/POI labels, not elevated MeshCore station labels. Weather is illustrative, not live weather. Lightning disabled; capped particle counts. The default weather is clear.
