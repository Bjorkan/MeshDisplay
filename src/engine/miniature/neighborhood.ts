import {KM_PER_DEGREE, wrapLongitudeDelta} from '../../shared/geo'
import type {Node} from '../../shared/types'

export type Neighborhood = {lon: number; lat: number; radiusM: number; nodeIds: string[]}

/** A real, compact group of distinct station positions. Associated observers
 * are part of their primary model, not an extra geographical station. */
export function chooseNeighborhood(
  nodes: readonly Node[],
  seedId: string | undefined,
): Neighborhood | undefined {
  const valid = nodes.filter(
    (node): node is Node & {lat: number; lon: number} =>
      !node.assoc &&
      node.lat !== null &&
      node.lon !== null &&
      Number.isFinite(node.lat) &&
      Number.isFinite(node.lon) &&
      Math.abs(node.lat) < 85 &&
      Math.abs(node.lon) <= 180,
  )
  const seed = valid.find((node) => node.id === seedId)
  if (!seed) return
  const metres = KM_PER_DEGREE * 1000
  const longitudeMetres = metres * Math.cos((seed.lat * Math.PI) / 180)
  const nearby = valid
    .map((node) => ({
      id: node.id,
      x: wrapLongitudeDelta(node.lon - seed.lon) * longitudeMetres,
      z: (node.lat - seed.lat) * metres,
    }))
    .filter((point) => Math.hypot(point.x, point.z) <= 1600)
    .sort(
      (a, b) =>
        Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || a.id.localeCompare(b.id),
    )
  const distinct: typeof nearby = []
  for (const point of nearby) {
    if (distinct.length >= 8) break
    if (distinct.every((other) => Math.hypot(point.x - other.x, point.z - other.z) >= 75))
      distinct.push(point)
  }
  if (distinct.length < 3) return
  const x = distinct.reduce((sum, point) => sum + point.x, 0) / distinct.length
  const z = distinct.reduce((sum, point) => sum + point.z, 0) / distinct.length
  const radiusM = Math.max(...distinct.map((point) => Math.hypot(point.x - x, point.z - z)))
  return {
    lon: wrapLongitudeDelta(seed.lon + x / longitudeMetres),
    lat: seed.lat + z / metres,
    radiusM,
    nodeIds: distinct.map((point) => point.id),
  }
}

/** Fit the group conservatively in the smaller viewport dimension, reserving
 * room for station models. This is a framing estimate, not a DEM query. */
export function neighborhoodRange(radiusM: number, fov: number, aspect: number) {
  const halfAngle = Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(1, aspect))
  return Math.max(1400, ((radiusM + 240) * 1.25) / Math.max(0.01, Math.sin(halfAngle)))
}
