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

// A concave footprint must not become a box spanning the courtyard or street.
function containsPoint(ring: Point[], x: number, y: number) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

// Does a polygon edge enter the open interior of a rectangle? The small
// inset permits exact boundary contact without treating it as an overlap.
function crossesInterior(a: Point, b: Point, x: number, y: number, w: number, h: number) {
  const epsilon = 1e-10
  let lo = 0,
    hi = 1
  for (const [start, delta, min, max] of [
    [a.x, b.x - a.x, x - w + epsilon, x + w - epsilon],
    [a.y, b.y - a.y, y - h + epsilon, y + h - epsilon],
  ]) {
    if (Math.abs(delta) < epsilon) {
      if (start <= min || start >= max) return false
      continue
    }
    const t0 = (min - start) / delta,
      t1 = (max - start) / delta
    lo = Math.max(lo, Math.min(t0, t1))
    hi = Math.min(hi, Math.max(t0, t1))
    if (lo >= hi) return false
  }
  return hi > lo
}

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
  // Never round beyond the footprint. A small inward margin avoids shared
  // coplanar walls between terraced houses. Keep the centre geographic.
  const snap = (metres: number) => Math.max(0.75, Math.floor((metres + 1e-7) / 2) * 2)
  const ring = rings[0].map((p) => ({x: cos * p.x - sin * p.y, y: sin * p.x + cos * p.y}))
  if (!containsPoint(ring, x, z)) return null
  let fittedW = 0,
    fittedD = 0
  for (const factor of [1, 0.85, 0.7, 0.55, 0.4, 0.25]) {
    const a = Math.min(w * factor, snap(w * factor), size * 0.85) * 0.99
    const b = Math.min(d * factor, snap(d * factor), size * 0.85) * 0.99
    if (Math.min(a, b) < 0.7) break
    const hw = a / size / 2,
      hd = b / size / 2
    if (ring.some((p, i) => crossesInterior(p, ring[(i + 1) % ring.length], x, z, hw, hd))) continue
    // Do not let clipped/buffered MVT features overlap their neighbouring
    // tile's independent instances. The original ground footprint remains.
    const corners = [-hw, hw].flatMap((dx) =>
      [-hd, hd].map((dz) => ({
        u: u + cos * dx + sin * dz,
        v: v - sin * dx + cos * dz,
      })),
    )
    if (corners.some((p) => p.u < 0 || p.u > 1 || p.v < 0 || p.v > 1)) continue
    fittedW = a
    fittedD = b
    break
  }
  if (!fittedW || !fittedD) return null
  const width = Math.min(fittedW, fittedD)
  const depth = Math.max(fittedW, fittedD)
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
    rotation: angle + (fittedW > fittedD ? Math.PI / 2 : 0),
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

type BuildingBounds = {
  building: RetroBuilding
  axes: [Point, Point]
  minX: number
  maxX: number
  minY: number
  maxY: number
}
function bounds(building: RetroBuilding): BuildingBounds {
  const c = Math.cos(building.rotation),
    s = Math.sin(building.rotation)
  const hx = (Math.abs(c) * building.width) / 2 + (Math.abs(s) * building.depth) / 2
  const hy = (Math.abs(s) * building.width) / 2 + (Math.abs(c) * building.depth) / 2
  return {
    building,
    axes: [
      {x: c, y: -s},
      {x: s, y: c},
    ],
    minX: building.u - hx,
    maxX: building.u + hx,
    minY: building.v - hy,
    maxY: building.v + hy,
  }
}
function intersects(a: BuildingBounds, b: BuildingBounds) {
  if (a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY) return false
  const dx = a.building.u - b.building.u,
    dy = a.building.v - b.building.v
  const radius = (box: BuildingBounds, axis: Point) =>
    (Math.abs(axis.x * box.axes[0].x + axis.y * box.axes[0].y) * box.building.width +
      Math.abs(axis.x * box.axes[1].x + axis.y * box.axes[1].y) * box.building.depth) /
    2
  return [...a.axes, ...b.axes].every(
    (axis) => Math.abs(dx * axis.x + dy * axis.y) < radius(a, axis) + radius(b, axis) - 1e-10,
  )
}

/** Remove duplicate/overlapping approximations from OSM building parts.
 * Keep the existing neighbourhood/size fairness, with bounded spatial bins
 * and at most three candidate attempts per instance budget. */
export function nonOverlappingBuildings(buildings: RetroBuilding[], limit: number) {
  const cells: BuildingBounds[][] = Array.from({length: 16 * 16}, () => [])
  const chosen: RetroBuilding[] = []
  const cell = (n: number) => Math.max(0, Math.min(15, Math.floor(n * 16)))
  for (const building of chooseBuildings(buildings, limit * 3)) {
    const box = bounds(building)
    const bins: BuildingBounds[][] = []
    for (let y = cell(box.minY); y <= cell(box.maxY); y++)
      for (let x = cell(box.minX); x <= cell(box.maxX); x++) bins.push(cells[y * 16 + x])
    if (bins.some((bin) => bin.some((other) => intersects(box, other)))) continue
    chosen.push(building)
    for (const bin of bins) bin.push(box)
    if (chosen.length >= limit) break
  }
  return chosen
}
