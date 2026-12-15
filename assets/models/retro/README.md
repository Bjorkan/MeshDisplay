# MeshDisplay — Retro Voxel communication assets

Revision 2 of the replacement voxel asset set. Based on the supplied reference and the actual Blender renders supplied in the follow-up archive. `reference/concept.png` is the supplied target image. This is a geometric interpretation of the concept, not a pixel-exact reconstruction.

## Quick start (Blender)

Extract the archive into a new directory. All 27 runtime GLBs are already built in `glb/`. Import any GLB directly into Blender if desired. The preparation script creates **native editable Blender scenes with cameras, studio lights and ground planes** locally; nothing needs to be modelled or exported first.

In the extracted directory:

```bash
# Prepare all 24 native .blend scenes, without rendering:
blender --background --python src/prepare_blender.py

# Prepare the same scenes and render PNG files (optional):
blender --background --python src/prepare_blender.py -- --render

# Prepare and render only selected scenes:
blender --background --python src/prepare_blender.py -- --only repeater_with_observer packet_text --render --resolution 1600
```

Open the created `blend/*.blend` files and press F12. Each node family file contains separate LOD0/1/2 collections; only LOD0 is initially visible. Enable one LOD at a time in both viewport and render. Packet files contain a single runtime mesh. Paired files attach the observer and cable using actual exported anchors. `node_overview.blend` and `packet_overview.blend` show the collections. The script assumes Blender 4.x/5.x with built-in glTF importer and Cycles (CPU defaults; choose your GPU in Blender if desired). Cameras and lights are ordinary editable scene objects. The studio floor is not part of the GLBs.

**Revision 2:** The original archive included 24 successfully generated Blender scenes and PNG renders, which were inspected. Those images were strongly washed out and the collection overview was poorly framed. The geometry and studio setup have now been revised. The original .blend files and renders are not bundled with the revised assets because they depict superseded geometry/lighting. Regenerate all scenes using the command above. `previews/before_blender.jpg` shows the original uploaded renders for comparison only.

The revised scripts have been syntax checked; the actual regenerated GLBs have been independently audited and diagnostic-rendered. Blender is not installed in the revision environment, so the new Cycles/EEVEE lighting has not been executed or visually approved. Use `--exposure 0.5` or `--exposure -0.5` to adjust the initial exposure by half a stop, and `--samples 96` for additional Cycles samples. Render paths inside regenerated Blender files are relative to the project. The render setup is intentionally separate from the runtime GLBs.


## Inventory

| Family | GLBs | Dimensions / appearance |
|---|---:|---|
| Repeater | 3 | 2 m high, paired blue RF arcs, gold signal element |
| Room Server | 3 | 2 m high, cream and teal speech bubbles |
| Companion | 3 | 2 m high, terracotta handheld radio, display and controls |
| Observer accessory | 3 | 1 m high, beige CRT with readable pixel MQTT text in LOD0 |
| Observer cable | 1 | 0.70 m between endpoint anchors, U-shaped voxel cable |
| Packets | 14 | 0.40 m maximum dimension, centered |

Observer is an accessory, not a fourth node role. It can connect to any main node. The exact packet codes and filenames are listed in `packet_manifest.json`. Names and node heights match the latest uploaded voxel collection. The latest uploaded archive used 0.4 m packets (20% of a 2 m node); that contract is retained, rather than the earlier 1 m normalization. All runtime dimensions are symbolic reference measures; map integration may apply a constant world scale. No zoom-dependent scaling is baked into the assets.

## Coordinate and attachment contract

- glTF coordinates are right-handed, Y-up, metres.
- Node fronts are **+X**, matching the latest uploaded node contract. Packet fronts are **+Z**; the volumetric megaphone's opening points +X and is visible in the angled preview.
- Node base origin at (0,0,0), actual node meshes reach exactly Y=2 m (Observer Y=1 m). Node models stand upright. The packet bounding box is centred on the origin for in-flight rotation.
- Named node anchors: `mount_base`, `antenna_tip`, `antenna_center`, `label_anchor`, `cable_port`. Existing four anchor heights are preserved. They are semantic anchors, not necessarily geometry tips at their exact X/Z coordinates.
- Cable asset: `observer_cable.glb`, local +X along the connection; `cable_start` and `cable_end` anchors are at the same height. Its trough touches Y=0. Both node ports are on facing sides in the paired arrangement. See `manifest.json` for actual exported anchor coordinates (GLB Y-up, **not** Blender Z-up).
- For a paired scene, rotate cable around GLB Y by +90° so its +X length points toward node-local -Z. Translate the cable's `cable_start` to the main `cable_port`, then translate the observer's `cable_port` to the cable's `cable_end`. In Blender this is +90° about Z. All three pair layouts are demonstrated in the preparation script. No application integration code is included.
- A fixed cable is supplied for flat ground. On uneven terrain or at different distances the application must choose an appropriate placement or create an adapted cable; it is not automatically terrain-following.

## Modelling and optimization

The voxel volumes are deliberately authored as connected block sculptures rather than smooth primitive approximations. True exterior geometry is generated: hidden faces between voxels are removed and same-colour coplanar faces are greedily merged. There are no independent cubes stacked inside the exported model. The resulting mesh has sharp voxel edges and flat normals, not rounded continuous curved surfaces. The reference's tiny bevels and individual block seams are interpreted through stepped geometry and selective colour bands, not an actual bevel on every cube. Vertex colours use correct sRGB-to-linear conversion; opaque geometry is consolidated into one material primitive, with separate emissive material only where necessary. No external textures. LOD1 and LOD2 simplify details and, for the repeater, reduce the number of radiowave arcs. Exact node heights and anchors remain constant. LODs are authored simplifications, not generated by zoom-dependent resizing. There is intentionally no LOD for packet or cable assets.

The revised REQ mask is a stored pixel approximation of a DejaVu Sans Bold question-mark glyph (DejaVu/Bitstream Vera font family); no font file is distributed or required. The envelope is thinner, with a more legible flap and seal; ACK and RESPONSE use reduced extrusion thickness. The Observer is more compact, retaining the exact original anchor positions. The `src/build.py` voxel masks and `src/voxel_cells.json` are editable source data. The latter is a snapshot of all authored cells, before metre scaling and orientation transforms. Change the builder functions to regenerate the complete asset library. All source is self-contained and project-relative.

## Rebuild and verification (no Blender required)

```bash
python3 src/build.py
python3 src/verify.py
```

Optional diagnostic preview regeneration (requires NumPy and Pillow):

```bash
python3 src/preview_cpu.py
```

`verification.json` records actual measured GLB triangle counts, vertex counts, primitive counts and bytes. The independent audit checks the binary container, finite vertices, unit normals, winding, indices, nondegenerate triangles, actual bounds, named anchors, data sizes and absence of external dependencies. A separate six-neighbour connectivity check on the authored voxels detects disconnected parts; the question mark's detached dot is intentional. This is not a watertight/manifold certification of the greedily merged exported topology. Geometry previews and visual review are distinct from binary checks. No new MeshDisplay WebGL or Blender rendering was performed in the revision environment. The original Blender renders were supplied by the user and inspected. Cross-LOD anchor identity and grounded cable layouts are also verified.

## Files

- `glb/` — all 27 ready-to-import GLBs.
- `src/build.py` — pure-Python asset construction and GLB export.
- `src/prepare_blender.py` — prepare local Blender scenes and optionally render.
- `src/verify.py` — independent binary/voxel connectivity audit.
- `src/preview_cpu.py` — optional diagnostic preview tool.
- `src/voxel_cells.json` — source volume snapshot.
- `manifest.json`, `packet_manifest.json`, `verification.json` — actual asset contract and measured verification.
- `previews/` — updated GLB raster diagnostics, including all three cable combinations, and a labelled before-only contact sheet of original Blender renders.
- `reference/concept.png` — supplied design reference.
