/**
 * MapLibre 6.22.0 allocates each terrain drape at source.tileSize * 2 * 2:
 * a 512 px DEM produces a 2048 px RGBA texture (plus mipmaps).
 *
 * No public drape-resolution setting exists in this pinned version. Keep this
 * compatibility seam isolated and fail open on a different version or shape.
 * It changes the colour texture only, NOT DEM pixels, terrain elevation,
 * mesh tessellation, depth, camera collision or station anchors.
 */
const SUPPORTED_VERSION = '6.22.0'

type TerrainDrape = {terrain: unknown; rttSize: number}
type TerrainBudget = {drapeSize: number; nativeDrapeSize: number}

export function configureTerrainBudget(
  version: string,
  terrain: unknown,
  renderer: unknown,
  cap: number | undefined,
): TerrainBudget | null {
  if (
    !terrain ||
    !renderer ||
    typeof renderer !== 'object' ||
    !('terrain' in renderer) ||
    !('rttSize' in renderer) ||
    renderer.terrain !== terrain ||
    typeof renderer.rttSize !== 'number' ||
    !Number.isInteger(renderer.rttSize) ||
    renderer.rttSize <= 0
  ) {
    return null
  }
  const drape = renderer as TerrainDrape
  const nativeDrapeSize = drape.rttSize
  if (version === SUPPORTED_VERSION && cap && cap < drape.rttSize) {
    // Set before the first render (terrain event, including context restore).
    // The native renderer still owns textures, mipmaps, FBOs and disposal.
    drape.rttSize = cap
  }
  return {drapeSize: drape.rttSize, nativeDrapeSize}
}
