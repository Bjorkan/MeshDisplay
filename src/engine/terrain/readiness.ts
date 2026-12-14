/**
 * Initial terrain activation is a local coverage check, not a claim that
 * every tile or vector layer has loaded. three-map-terrain 3.5.7 can resolve
 * init() successfully after every elevation request fails (GEO-01).
 */
export function hasUsableGround(
  sample: () => {x: number; y: number; z: number} | null | undefined,
): boolean {
  try {
    const p = sample()
    return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
  } catch {
    return false
  }
}

export type TerrainRenderSource = 'tiles' | 'grid' | 'flat'

export function terrainRenderSource(usableMap: boolean, usableGrid: boolean): TerrainRenderSource {
  return usableMap ? 'tiles' : usableGrid ? 'grid' : 'flat'
}

/** Count only loaded tiles actually attached to the rendered terrain group. */
export function coverageState(loaded: number, expected: number, centre: boolean) {
  if (!centre || loaded <= 0 || expected <= 0) return 'error'
  return loaded >= expected ? 'ready' : 'partial'
}

/** Retry only missing tiles; never evict usable terrain to recover a hole. */
export function missingTiles<T extends {loaded: boolean; attached: boolean}>(tiles: T[]): T[] {
  return tiles.filter((tile) => !tile.loaded || !tile.attached)
}
