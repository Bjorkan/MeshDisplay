/** The deliberately limited miniature palette, applied in the chunk worker. */
export const RETRO_PALETTE = {
  ground: '#76a47f',
  meadow: '#94ba9b',
  woodland: '#42765a',
  park: '#85af92',
  settlement: '#b0b4b6',
  industry: '#9fa4a8',
  water: '#377c9c',
  road: '#c5c9cc',
  mainRoad: '#e0e3e5',
  footprint: '#8a8e92',
} as const

export const BUILDING_COLORS = ['#c4c7c9', '#a8aeb4', '#b08e85', '#a4abb0'] as const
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
  if (!Number.isFinite(w + d) || Math.min(w, d) < 0.75) return null
  const snap = (metres: number) => Math.max(2, Math.round(metres / 2) * 2)
  const width = snap(Math.min(w, d, size * 0.85))
  const depth = snap(Math.min(Math.max(w, d), size * 0.85))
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
  // Divide each neighbourhood into small, medium and large footprints.
  // Interleave size classes instead of exhausting the budget on warehouses.
  const cells: RetroBuilding[][] = Array.from({length: 64 * 3}, () => [])
  const sizes = buildings.map((b) => b.width * b.depth).sort((a, b) => a - b)
  const small = sizes[Math.floor(sizes.length / 3)] ?? 0
  const medium = sizes[Math.floor((sizes.length * 2) / 3)] ?? 0
  for (const building of buildings) {
    const area = building.width * building.depth
    const kind = area <= small ? 0 : area <= medium ? 1 : 2
    const cell =
      Math.min(7, Math.floor(building.v * 8)) * 8 + Math.min(7, Math.floor(building.u * 8))
    cells[cell * 3 + kind].push(building)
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

/** MVT rings use opposite winding for holes. Handle separate outer polygons
 * independently so a multipolygon does not turn an entire block into one box. */
export function outerRings(rings: Point[][]): Point[][] {
  let sign = 0
  return rings.filter((ring) => {
    let area = 0
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      area += a.x * b.y - b.x * a.y
    }
    if (Math.abs(area) < 1e-12) return false
    if (!sign) sign = Math.sign(area)
    return Math.sign(area) === sign
  })
}
