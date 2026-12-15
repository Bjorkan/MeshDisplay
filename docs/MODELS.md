# Retro voxel assets

The approved Retro Voxel Assets v2 collection is the only runtime station and packet catalogue. Original GLBs are unchanged.

- `public/models/retro/`: 27 runtime GLBs, including 12 station LODs, the cable and 14 packet models.
- `assets/models/retro/`: approved manifests, verification report and reproducible sources. See the collection's README and CHANGELOG.
- `src/engine/map/stationModelCatalogue.ts` defines the authored anchors, dimensions and projected-size LOD thresholds. Shared geometry and materials are loaded through GLTFLoader and GPU instances. Regional primary monuments are 180 m tall; observers 90 m. Close-mode presentation and collision layout are described in RENDERING-OWNERSHIP.md.
- A verified association enables the observer terminal and its cable. Terrain sampling grounds both models; the cable follows the rotated ports or is omitted on steep slopes.
- Packet models use verified payload codes and a finite asset cache; lightweight pulses remain available. Link colours represent SNR, not payload type.

`bun test tests/station-model-assets.test.ts` verifies the runtime GLB hashes and manifest contracts. The original, superseded station assets remain recoverable in Git history, not in the active tree.
