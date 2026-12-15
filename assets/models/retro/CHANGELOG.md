# Revision 2 — review of uploaded Blender results

## Observed in the supplied archive
- The original 24 Blender scenes and renders were present. The renders are extremely pale; the original lighting setup used high area-light energy, a bright ambient world and AgX tone mapping.
- The node overview used a square frame despite its long horizontal arrangement. The sculptures occupied only a small portion of the available image.
- The envelope and simple graphical packet symbols had unnecessary depth. Observer was very wide compared with its height.

## Changes
- Studio key/fill/rim power coefficients 700/330/500 → 145/48/85; world strength 0.45 → 0.24; initial exposure -0.65 EV, medium-high AgX contrast when available. Neutral warm studio floor. These are starting settings, not measured Blender results.
- Better aspect ratios for the node overview and observer pairs, tighter framing, relative render paths, optional exposure and sample overrides, unknown scene names rejected.
- Observer: narrower CRT housing, darker screen, new compact pixel MQTT lettering, same port location and anchor positions. All three LODs remain exactly 1 m high.
- REQ: replace manually drawn symbol with a stored raster outline from DejaVu Sans Bold. Depth reduced from 0.092308 m to 0.042106 m.
- TXT_MSG: thinner paper envelope, a distinct flap/seam contrast and smaller raised seal. Total depth including seal 0.10 → 0.05 m.
- ACK and RESPONSE: reduced depth from 0.075 to 0.05 m. Refined cassette hubs, map route and trace handle; slight palette refinements.
- All 27 GLBs rebuilt. 21 GLBs changed at byte level, including shared-palette changes. Asset names, packet codes, normalized node heights and packet extents, coordinate convention and all original anchors retained.
- Reproducible CPU diagnostic preview generation now includes all three cable pairings. Original Blender images retained only as a before-only contact sheet, not as current renderings.

## Validation and limitations
- 27/27 binary audits passed; 14 packet models contain 4,134 triangles in total. GLB library 964,680 bytes.
- Independently compared the original and revised manifests: payload codes and named anchor coordinates are identical. Cross-LOD anchors and flat-ground cable placement checked.
- Inspected updated CPU diagnostic renderings. They are flat-lit and are not an accurate simulation of Blender shadows, exposure or final material appearance.
- Revised Blender script syntax checked; not executed here, since Blender is unavailable. Regenerate `.blend` scenes and renders locally. The previous scenes and renders were removed from the delivery to avoid passing obsolete files off as current.
- The voxel surfaces still have sharp geometric edges, not the tiny individual bevels of the illustrated concept. This is a geometric interpretation rather than a pixel-exact reconstruction. No WebGL runtime verification.
