import {offsetKm} from '../../shared/geo'
import type {Node, Snapshot} from '../../shared/types'

/**
 * Scene placement for a node on the current flat-grid approximation.
 *
 * X is kilometres east of the site centre, Z is kilometres south (so north
 * is -Z, matching the Three.js default camera orientation), Y is up on the
 * ground plane. Real terrain heights arrive via sampleGridHeight once a
 * terrain grid is loaded; the returned Y here stays 0 by design.
 */
export function position(n: Node, site: Snapshot['site']): [number, number, number] {
  const {eastKm, northKm} = offsetKm(n, site)
  return [eastKm, 0, -northKm]
}

/**
 * Documented vertical exaggeration for terrain display. Hills of a few
 * hundred metres would be invisible at a 50 km site radius otherwise.
 * Display-only: never treat exaggerated heights as measurements.
 */
export const TERRAIN_EXAGGERATION = 3

export type GridBounds = {minLon: number; minLat: number; maxLon: number; maxLat: number}

function gridValue(
  grid: {rows: number; cols: number; heights: (number | null)[]},
  row: number,
  col: number,
): number {
  return (
    grid.heights[
      Math.max(0, Math.min(grid.rows - 1, row)) * grid.cols +
        Math.max(0, Math.min(grid.cols - 1, col))
    ] ?? 0
  )
}

/** Bilinear sample of a terrain grid in metres, or null without coverage. */
export function sampleGridHeight(
  grid: {rows: number; cols: number; heights: (number | null)[]},
  bounds: GridBounds,
  lon: number,
  lat: number,
): number | null {
  if (grid.rows < 2 || grid.cols < 2) return null
  if (lon < bounds.minLon || lon > bounds.maxLon || lat < bounds.minLat || lat > bounds.maxLat)
    return null
  const fx = ((lon - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * (grid.cols - 1)
  const fy = ((bounds.maxLat - lat) / (bounds.maxLat - bounds.minLat)) * (grid.rows - 1)
  const x0 = Math.min(grid.cols - 2, Math.floor(fx))
  const y0 = Math.min(grid.rows - 2, Math.floor(fy))
  const tx = fx - x0
  const ty = fy - y0
  const top = gridValue(grid, y0, x0) * (1 - tx) + gridValue(grid, y0, x0 + 1) * tx
  const bottom = gridValue(grid, y0 + 1, x0) * (1 - tx) + gridValue(grid, y0 + 1, x0 + 1) * tx
  return top * (1 - ty) + bottom * ty
}
