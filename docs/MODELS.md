# Station models

MeshDisplay stations are original miniature sculptures created expressly for
this project in Blender 5.3: retro-Scandinavian communication landmarks with
real metric dimensions. In the map they stand as permanent geographical
landmarks: primary families 60 m tall, observer accessory 30 m. These world
heights are deliberate illustrative monument sizes, not measured radio
hardware, and they never change with the camera. Only the representation
(GLB LOD or native marker) follows the projected screen size.

## Collection

| Family        | Concept                                                 | Asset | World height | Beacon kinds                    |
| ------------- | ------------------------------------------------------- | ----- | ------------ | ------------------------------- |
| `repeater`    | Ochre orb with three broadcast arcs on a dark post      | 2.0 m | 60 m         | `repeater`                      |
| `room_server` | Sage and ivory speech bubbles with cream message dots   | 2.0 m | 60 m         | `room`, `room_server`           |
| `companion`   | Monumental terracotta handheld radio with cream display | 2.0 m | 60 m         | `companion`                     |
| `observer`    | Beige MQTT monitoring terminal, dark-green phosphor CRT | 1.0 m | 30 m         | Accessory only, via association |

Sensor, unknown and observer node kinds have no sculpture of their own and
stay on neutral native markers. The observer renders only as an accessory on
a primary node with a verified Beacon observer association (never from name
similarity or guessed coordinates): fixed 6 m east offset, own terrain
sample, never a traffic endpoint, no second overview marker. Observer nodes
without an explicit position or association are reported in diagnostics and
stay markers.

## LOD policy — detail changes, never size

Projected screen extent in CSS pixels per node, evaluated from the real
camera (viewport height, field of view, pitch, bearing) with hysteresis:

| Extent          | Representation     |
| --------------- | ------------------ |
| Below 8 px      | Native marker only |
| 8–32 px         | LOD2               |
| 32–64 px        | LOD1               |
| 64 px and above | LOD0               |

A 15% band around each boundary promotes late and demotes late, so hovering
nodes never oscillate; offscreen and behind-camera nodes are markers. A near
and a distant node at the same zoom may use different LODs. Selection never
enlarges the asset. All LODs of a family share scale, anchors and dimensions;
the instance transform applies the uniform scale (30×) exactly once about
the ground anchor.

## Coordinates and anchors

- Blender sources are Z-up, metres, origin at base centre, lowest geometry
  at Z = 0. Exports are glTF Y-up; `(x, y, z)` becomes `(x, z, −y)`.
- Anchors (GLB Y-up metres): `mount_base` ground contact, `antenna_tip`
  sculpture crown, `antenna_center` mid detail, `label_anchor` above the
  crown. Anchor names, heights and cross-LOD consistency are verified from
  the loaded hierarchy at runtime and pinned by test against the delivered
  files. Traffic endpoints use the registry's measured `antenna_tip` world
  position (identical transform as the rendered instances); labels float at
  the nominal `label_anchor` lift, within centimetres of the measured crown.
- Colour discipline: palette hex values are authoring-space sRGB converted
  to linear on assignment. Emissive is limited to the observer phosphor
  lettering and indicator lamps.

## Repository layout

| Path                               | Content                                                              | Shipped in the container |
| ---------------------------------- | -------------------------------------------------------------------- | ------------------------ |
| `assets/models/blend/`             | Blender sources (`<family>.blend`)                                   | No                       |
| `assets/models/src/`               | Build, render and verify scripts                                     | No                       |
| `assets/models/manifest.json`      | Canonical build manifest (Blender + exported counts, anchors, bytes) | No                       |
| `assets/models/verification.json`  | Binary GLB verification report                                       | No                       |
| `assets/models/previews/`          | Curated `overview.png` + per-family `compare_*.png` LOD sheets       | No                       |
| `assets/models/README-UPSTREAM.md` | Original modelling notes from the asset drop                         | No                       |
| `public/models/`                   | Runtime GLBs plus a copy of `manifest.json`, served at `/models/*`   | Yes, via `dist/`         |

Only a curated preview subset is versioned; the full render set
(`visibility_*`, `silhouette_*`, per-view PNGs, `previews/work/`) is
regenerable from Blender and intentionally left out to keep the repository
and build context lean.

## Rendering

`src/engine/map/stationModels.ts` implements a `maplibre-landmarks`
`LayerModule` hosted in a `ModuleLayer`, the same extension pattern as the
link layer. GLBs load once through Three.js `GLTFLoader` into a shared
asset cache; each authored primitive batch renders through `InstancedMesh`
with per-instance ground matrices, preserving normals, PBR materials and
emission. Placement, anchors and representation live in
`src/engine/map/stationPlacement.ts`, one authoritative registry shared by
landmarks, native labels and traffic. The map container reports loaded
families, visible instances per LOD, overview marker counts and the
unassociated-observer gap in its dataset for diagnostics and screenshots.

## Regenerate

```sh
blender --background --python assets/models/src/build_models.py
blender --background --python assets/models/src/render_previews.py
python3 assets/models/src/verify.py
```

Sources hold `<family>_lod0/1/2` collections plus the four anchor empties;
export is per-collection with applied transforms. See
`assets/models/README-UPSTREAM.md` for the full modelling notes.

## Licence and attribution

These sculptures are original assets made for MeshDisplay. No third-party
models, textures or proprietary RFParty artwork are included. Keep this
notice and the upstream modelling notes in the repository and any
distribution that carries the GLBs.
