/** The deliberately limited miniature palette, applied in the chunk worker. */
export const RETRO_PALETTE = {
  ground: '#8fa66e',
  meadow: '#b0b981',
  woodland: '#547551',
  park: '#97ad73',
  settlement: '#b9b095',
  industry: '#a29e8d',
  water: '#3e7893',
  road: '#d8c8a4',
  mainRoad: '#f0dfb9',
  footprint: '#97866f',
} as const

export const BUILDING_COLORS = ['#d3b58a', '#b69b79', '#b78c73', '#a8a99a'] as const
const rgb = Object.values(RETRO_PALETTE).map((hex) => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
])

/** Remove canvas antialias colour noise, leaving discrete map colours. */
export function quantizePalette(pixels: Uint8ClampedArray): Uint8Array {
  const result = new Uint8Array(pixels.length)
  for (let i = 0; i < pixels.length; i += 4) {
    let best = rgb[0]
    let distance = Infinity
    for (const candidate of rgb) {
      const d =
        (pixels[i] - candidate[0]) ** 2 +
        (pixels[i + 1] - candidate[1]) ** 2 +
        (pixels[i + 2] - candidate[2]) ** 2
      if (d < distance) {
        best = candidate
        distance = d
        if (d === 0) break
      }
    }
    result[i] = best[0]
    result[i + 1] = best[1]
    result[i + 2] = best[2]
    result[i + 3] = 255
  }
  return result
}

/** Quantize actual DEM metres before exaggeration and Mercator scaling.
 * City rounding error is at most two metres. Sea level remains zero. */
export function retroElevation(height: number, zoom: number): number {
  const step = zoom >= 13 ? 4 : zoom >= 10 ? 8 : 16
  return Math.round(height / step) * step || 0
}

export type RetroBuilding = {
  u: number
  v: number
  width: number
  depth: number
  height: number
  rotation: number
  roof: 'flat' | 'gable'
  color: number
}
type Point = {x: number; y: number}

/** Oriented rectangle from the longest footprint edge, with quantized
 * dimensions. Keep the centre geographic, rather than snapping its location. */
export function retroBuilding(
  rings: Point[][],
  size: number,
  properties: Record<string, unknown>,
): RetroBuilding | null {
  let angle = 0
  let longest = 0
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const dx = b.x - a.x
      const dz = b.y - a.y
      const length = dx * dx + dz * dz
      if (length > longest) {
        longest = length
        angle = Math.atan2(dx, dz)
      }
    }
  }
  if (!longest) return null
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const ring of rings) {
    for (const p of ring) {
      const x = cos * p.x - sin * p.y
      const z = sin * p.x + cos * p.y
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
  }
  const x = (minX + maxX) / 2
  const z = (minZ + maxZ) / 2
  const u = cos * x + sin * z
  const v = -sin * x + cos * z
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return null
  const w = (maxX - minX) * size
  const d = (maxZ - minZ) * size
  if (Math.min(w, d) < 2 || Math.max(w, d) > size * 0.2) return null
  const snap = (metres: number) => Math.max(2, Math.round(metres / 2) * 2)
  const width = snap(Math.min(w, d))
  const depth = snap(Math.max(w, d))
  const rawHeight = Number(properties.render_height)
  const height = Math.min(
    99,
    Math.max(3, Math.round((Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 9) / 3) * 3),
  )
  const shape = String(properties.roof_shape ?? '')
  const roof =
    shape === 'flat'
      ? 'flat'
      : ['gabled', 'hipped', 'pyramidal'].includes(shape) || (!shape && height <= 15 && width <= 25)
        ? 'gable'
        : 'flat'
  const color =
    Math.abs(Math.floor(u * 1009) * 31 + Math.floor(v * 1013) * 17) % BUILDING_COLORS.length
  return {
    u,
    v,
    width: width / size,
    depth: depth / size,
    height,
    rotation: angle + (w > d ? Math.PI / 2 : 0),
    roof,
    color,
  }
}

/** Retain multiple neighbourhoods under the hard instance budget. */
export function chooseBuildings(buildings: RetroBuilding[], limit: number): RetroBuilding[] {
  const cells: RetroBuilding[][] = Array.from({length: 16}, () => [])
  for (const building of buildings) {
    cells[
      Math.min(3, Math.floor(building.v * 4)) * 4 + Math.min(3, Math.floor(building.u * 4))
    ].push(building)
  }
  for (const cell of cells) {
    cell.sort((a, b) => b.width * b.depth - a.width * a.depth || a.u - b.u || a.v - b.v)
  }
  const chosen: RetroBuilding[] = []
  for (let round = 0; chosen.length < limit; round++) {
    let added = false
    for (const cell of cells) {
      if (!cell[round]) continue
      chosen.push(cell[round])
      added = true
      if (chosen.length >= limit) break
    }
    if (!added) break
  }
  return chosen
}
