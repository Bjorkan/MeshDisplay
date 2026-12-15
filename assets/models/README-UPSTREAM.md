# Retro Communication Landmarks

Low-poly miniature public sculptures for an interactive MeshCore/LoRa map —
recognizable communication symbols transformed into retro-Scandinavian
artworks, built in **Blender 5.3** with real metric dimensions.

## Artistic direction

- Scandinavian public art + 1960s/1970s industrial and graphic design.
- Vintage telecom hardware and retro computer terminals as inspiration.
- Familiar symbols (radio waves, speech bubbles, handheld radio, monitoring
  terminal) made physical: thick, substantial, softly bevelled geometry.
- Satin-painted surfaces, coherent warm-grey concrete plinths, restrained
  retro palettes — no neon, no chrome, no textures.
- Readable under simple directional + ambient light (daylight, dusk, night).

## Collection (reference height = sculpture crown, identical in all LODs)

| Family        | Concept                                                                                                             | Height | LOD0 | LOD1 | LOD2 |
| ------------- | ------------------------------------------------------------------------------------------------------------------- | ------ | ---- | ---- | ---- |
| `repeater`    | Wireless-signal sculpture: ochre orb + 3 concentric broadcast arcs on a dark post                                   | 2,0 m  | 1342 | 540  | 132  |
| `room_server` | Conversation sculpture: large sage + small ivory speech bubble, integral tails, cream message dots, blade support   | 2,0 m  | 596  | 422  | 168  |
| `companion`   | Monumental vintage handheld radio: terracotta body, cream display, dark screen, ivory keys, grey-green antenna      | 2,0 m  | 440  | 268  | 100  |
| `observer`    | Retro MQTT monitoring terminal (~1 m accessory): beige instrument, dark-green CRT with phosphor “MQTT”, knob, lamps | 1,0 m  | 428  | 144  | 72   |

Triangle budgets are guidelines: LOD0 targets ~500–1 500 (repeater 1342
justified by three bevelled arcs), LOD2 ~50–200. All 12 GLBs < 100 KB.

### LOD strategy

- **LOD0** — full sculptural detail: soft bevels, dots, lettering (observer),
  controls, vents, refined plinths.
- **LOD1** — simplified bevels/curves, fewer arcs (repeater 3→2), front dots
  only, no lettering, merged details; thin members thickened.
- **LOD2** — bold silhouette only: repeater 1 arc + orb, room server crisp
  bubbles + dots, companion body + display + antenna, observer beige box +
  dark screen. No lettering, no small controls.

Heights, origins and all four anchor nodes are identical across LODs.

## Materials (standard PBR, no textures)

Satin paints/enamels (metallic 0.0–0.3), dark steel parts at 0.35/0.65,
concrete rough. Emissive only for the observer's phosphor lettering and
indicator lamps. Full list per model in `manifest.json`.

**Colour-space discipline:** all palette hex values are authoring-space
sRGB and are converted to linear RGB on assignment (`hex_to_linear` in the
build scripts, applied to base _and_ emission colours). Blender shading
inputs are linear, so assigning normalized sRGB values directly produced
the washed-out look of the previous iteration; the current assets use the
intended richer, muted retro tones. Preview lighting uses the same
conversion for backdrops and floors, so renders are judged under
representative tone mapping rather than raw albedo.

## Coordinates

- **Sources (`.blend`)**: Blender Z-up, metres, origin at base centre,
  lowest geometry at Z = 0.
- **Exports (`.glb`)**: glTF Y-up via `export_yup`; Blender (x, y, z) →
  GLB (x, z, −y). Models are front/back asymmetric only where intended.
- **Verification**: `verify.py` reads the binary POSITION/NORMAL/index data
  (finite coords, unit normals, no degenerate tris, valid bounds, Y-up
  anchors identical across LODs, material audit, no external assets).
  Every check reports _measured_ exported triangles, vertices, meshes and
  primitives — `manifest.json` keeps Blender source counts and exported
  counts side by side. A union-find over mesh pairs additionally proves
  physical connectivity: meshes join on ≤ 6 mm sample contact _or_ exact
  edge/triangle piercing, so interpenetrating coarse structure counts as
  connected. All delivered LODs form exactly one component.

## Previews

- `<model>_{front,rear,side,elevated}.png` + `sheet_<model>.png` + `overview.png`
- `compare_<model>.png` — LOD0/1/2, identical framing
- `pair_<primary>_observer.png` — accessory next to each primary
- `silhouette_<model>.png` + `silhouettes.png` — black-on-white front views
- `visibility_<model>_{terrain,urban,night}.png` — each LOD at 16/32/64/128 px
  projected height (orthographic, exact by construction)

## Regenerate (portable, project-relative paths)

```bash
blender --background --python src/build_models.py         # blend/ + glb/
blender --background --python src/build_models.py -- observer   # one family
blender --background --python src/render_previews.py     # 16 LOD0 views
blender --background --python src/render_lod_compare.py  # LOD + visibility
blender --background --python src/render_extra.py        # pairs + silhouettes
python3 src/montage.py                                   # contact sheets (PIL)
python3 src/verify.py                                    # binary verification
```

`.blend` sources hold `<family>_lod0/1/2` collections plus the four anchor
empties (`mount_base`, `antenna_tip`, `antenna_center`, `label_anchor`);
export is per-collection with applied transforms. Raw Blender panels live in
`previews/work/`.
