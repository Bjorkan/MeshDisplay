/** MapLibre returns exaggerated terrain height in metres. Missing terrain is not sea level. */
export type TerrainAnchor = {
  groundMeters: number
  renderedGroundMeters: number
  modelBaseMeters: number
}

export function validMapCoordinate(lon: number, lat: number): boolean {
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 85.05112878
  )
}

export function terrainAnchor(
  renderedGroundMeters: number | null | undefined,
  exaggeration: number,
  modelOffsetMeters = 0,
): TerrainAnchor | null {
  if (
    renderedGroundMeters == null ||
    !Number.isFinite(renderedGroundMeters) ||
    !Number.isFinite(exaggeration) ||
    exaggeration <= 0 ||
    !Number.isFinite(modelOffsetMeters) ||
    modelOffsetMeters < 0
  ) {
    return null
  }
  return {
    groundMeters: renderedGroundMeters / exaggeration,
    renderedGroundMeters,
    modelBaseMeters: renderedGroundMeters + modelOffsetMeters,
  }
}
