import type {RetroBuilding} from './retro'

/**
 * A local Web Mercator frame, in metres at the site latitude. The same
 * projection and piecewise-linear surface are used by chunks and stations.
 * This is a bounded regional renderer, not a globe.
 */
export const GRID = 32
export const DRAPE = 128
export const terrainDrapeSize = (z: number) => (z >= 13 ? 256 : DRAPE)
/** Keep sufficient depth-buffer precision at both station and regional scale. */
export const cameraClipRange = (range: number) => ({
  near: Math.max(1.5, range / 200),
  far: Math.max(60000, range * 15),
})
export const MAX_CHUNKS = 25
// Includes a retained horizon and two detail covers during a handoff.
export const MAX_CACHE = 112
export const HORIZON_RADIUS_M = 50000
export const MAX_BUILDINGS = 512
export const buildingBudget = (z: number) => (z >= 14 ? MAX_BUILDINGS : z >= 13 ? 240 : 0)
export const CIRCUMFERENCE = 40075016.686

export type Tile = {z: number; x: number; y: number}
export type Frame = {x: number; y: number; metres: number}
export type Building = RetroBuilding
export type ChunkData = {
  tile: Tile
  heights: Float32Array
  seamFallback: boolean
  colors: Uint8Array
  buildings: Building[]
  vectorReady: boolean
  elevationReady: boolean
}
export type ChunkRequest = {
  tile: Tile
  metres: number
  demUrl: string | null
  vectorUrl: string | null
  exaggeration: number
}
export const tileKey = ({z, x, y}: Tile) => z + '/' + x + '/' + y
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export function world(lon: number, lat: number): [number, number] {
  const phi = (clamp(lat, -85.05112878, 85.05112878) * Math.PI) / 180
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2]
}

export function geographic(x: number, y: number): [number, number] {
  return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI]
}

export function frameAt(lon: number, lat: number): Frame {
  const [x, y] = world(lon, lat)
  return {x, y, metres: CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180)}
}

export function local(frame: Frame, lon: number, lat: number): [number, number] {
  const [x, y] = world(lon, lat)
  return [(x - frame.x) * frame.metres, (y - frame.y) * frame.metres]
}

export function tileAt(x: number, y: number, z: number): Tile {
  const n = 2 ** z
  return {z, x: clamp(Math.floor(x * n), 0, n - 1), y: clamp(Math.floor(y * n), 0, n - 1)}
}

/** A small, nearest-first cover with a stable integer LOD. At the maximum
 * LOD, zooming further only changes the camera, not the chunk inventory. */
export function chunkLevel(zoom: number, previous?: number): number {
  if (previous === undefined) return clamp(Math.floor(zoom + 1e-6) - 1, 3, 14)
  let level = previous
  while (level < 14 && zoom >= level + 2.2) level++
  while (level > 3 && zoom < level + 0.8) level--
  return level
}

/** Start warming the adjacent cover before crossing the hysteresis boundary. */
export function prefetchLevel(zoom: number, level: number, direction: number): number {
  const ahead = chunkLevel(zoom + (direction < 0 ? -1 : 1), level)
  return level + Math.sign(ahead - level)
}

export function cover(x: number, y: number, zoom: number, previous?: number): Tile[] {
  const z = chunkLevel(zoom, previous)
  const center = tileAt(x, y, z)
  const n = 2 ** z
  const result: Tile[] = []
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const tx = center.x + dx
      const ty = center.y + dy
      if (tx >= 0 && tx < n && ty >= 0 && ty < n) result.push({z, x: tx, y: ty})
    }
  }
  return result.sort(
    (a, b) =>
      (a.x - center.x) ** 2 +
      (a.y - center.y) ** 2 -
      ((b.x - center.x) ** 2 + (b.y - center.y) ** 2),
  )
}

export type TileExtent = {minX: number; maxX: number; minY: number; maxY: number}

export function tileExtent(tiles: readonly Tile[]): TileExtent {
  return {
    minX: Math.min(...tiles.map((tile) => tile.x / 2 ** tile.z)),
    maxX: Math.max(...tiles.map((tile) => (tile.x + 1) / 2 ** tile.z)),
    minY: Math.min(...tiles.map((tile) => tile.y / 2 ** tile.z)),
    maxY: Math.max(...tiles.map((tile) => (tile.y + 1) / 2 ** tile.z)),
  }
}

export function containsExtent(outer: TileExtent, inner: TileExtent) {
  return (
    outer.minX <= inner.minX &&
    outer.maxX >= inner.maxX &&
    outer.minY <= inner.minY &&
    outer.maxY >= inner.maxY
  )
}

/** Complete nested rectangles, coarse first. A 3x3 outer grid at a tile
 * width of at least 50 km guarantees a broad, direction-independent backdrop
 * at close zooms (except at the finite Mercator world boundary). */
export function horizonLayers(tiles: Tile[], metres: number): Tile[][] {
  const centre = tiles[0]
  if (!centre || centre.z <= 3) return []
  const x = (centre.x + 0.5) / 2 ** centre.z
  const y = (centre.y + 0.5) / 2 ** centre.z
  const outerLevel = Math.max(
    3,
    Math.min(centre.z - 1, Math.floor(Math.log2(metres / HORIZON_RADIUS_M))),
  )
  const rectangle = (level: number, inner: TileExtent) => {
    const n = 2 ** level
    const c = tileAt(x, y, level)
    const minX = Math.max(0, Math.min(c.x - 1, Math.floor(inner.minX * n)))
    const minY = Math.max(0, Math.min(c.y - 1, Math.floor(inner.minY * n)))
    const maxX = Math.min(n - 1, Math.max(c.x + 1, Math.ceil(inner.maxX * n) - 1))
    const maxY = Math.min(n - 1, Math.max(c.y + 1, Math.ceil(inner.maxY * n) - 1))
    const result: Tile[] = []
    for (let ty = minY; ty <= maxY; ty++)
      for (let tx = minX; tx <= maxX; tx++) result.push({z: level, x: tx, y: ty})
    return result.sort(
      (a, b) => (a.x - c.x) ** 2 + (a.y - c.y) ** 2 - (b.x - c.x) ** 2 - (b.y - c.y) ** 2,
    )
  }
  const inner =
    centre.z - outerLevel >= 3 ? rectangle(centre.z - 2, tileExtent(tiles)) : undefined
  const outer = rectangle(outerLevel, tileExtent(inner ?? tiles))
  return inner ? [outer, inner] : [outer]
}

/** Flattened request inventory, ordered broadest cover first. */
export function horizonCover(tiles: Tile[], metres = CIRCUMFERENCE): Tile[] {
  return horizonLayers(tiles, metres).flat()
}

export function parentTile(
  tile: Tile,
  maxzoom: number,
): {tile: Tile; u: number; v: number; scale: number} {
  const z = Math.min(tile.z, maxzoom)
  const scale = 2 ** (tile.z - z)
  const x = Math.floor(tile.x / scale)
  const y = Math.floor(tile.y / scale)
  return {tile: {z, x, y}, u: tile.x / scale - x, v: tile.y / scale - y, scale: 1 / scale}
}

/** Assign every lattice vertex to a single DEM source tile, including
 * east/south borders and corners. Both sides of a boundary address the
 * same pixel-centre-clamped sample, even with parent-tile overzoom. */
export function demSampleLocation(tile: Tile, maxzoom: number, x: number, y: number) {
  const z = Math.min(tile.z, maxzoom)
  const n = 2 ** z
  const factor = 2 ** (tile.z - z) * GRID
  const sx = (tile.x * GRID + x) / factor
  const sy = (tile.y * GRID + y) / factor
  const tx = clamp(Math.floor(sx), 0, n - 1)
  const ty = clamp(Math.floor(sy), 0, n - 1)
  return {tile: {z, x: tx, y: ty}, u: sx - tx, v: sy - ty}
}

export function terrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768
}

export function sampleDem(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  u: number,
  v: number,
): number {
  const x = clamp(u * width - 0.5, 0, width - 1)
  const y = clamp(v * height - 0.5, 0, height - 1)
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const read = (px: number, py: number) => {
    const i = (py * width + px) * 4
    return terrarium(pixels[i], pixels[i + 1], pixels[i + 2])
  }
  const a = read(ix, iy)
  const b = read(Math.min(ix + 1, width - 1), iy)
  const c = read(ix, Math.min(iy + 1, height - 1))
  const d = read(Math.min(ix + 1, width - 1), Math.min(iy + 1, height - 1))
  const fx = x - ix
  const fy = y - iy
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
}

/** Interpolate the actual two triangles, not a different bilinear surface.
 * Indices use the diagonal between the north-east and south-west vertices. */
export function surfaceHeight(heights: Float32Array, u: number, v: number): number {
  const x = clamp(u, 0, 1) * GRID
  const y = clamp(v, 0, 1) * GRID
  const ix = Math.min(GRID - 1, Math.floor(x))
  const iy = Math.min(GRID - 1, Math.floor(y))
  const fx = x - ix
  const fy = y - iy
  const a = iy * (GRID + 1) + ix
  const b = a + 1
  const c = a + GRID + 1
  const d = c + 1
  return fx + fy <= 1
    ? heights[a] + (heights[b] - heights[a]) * fx + (heights[c] - heights[a]) * fy
    : heights[d] + (heights[c] - heights[d]) * (1 - fx) + (heights[b] - heights[d]) * (1 - fy)
}

/** Bound the complete terrain surface beneath an oriented footprint. The
 * enclosing lattice vertices bound every interpolated triangle, including
 * a raised interior vertex that corner-only sampling misses. */
export function buildingTerrainRange(heights: Float32Array, b: RetroBuilding) {
  const cos = Math.cos(b.rotation),
    sin = Math.sin(b.rotation)
  const du = (Math.abs(cos) * b.width + Math.abs(sin) * b.depth) / 2
  const dv = (Math.abs(sin) * b.width + Math.abs(cos) * b.depth) / 2
  const x0 = Math.max(0, Math.floor((b.u - du) * GRID)),
    x1 = Math.min(GRID, Math.ceil((b.u + du) * GRID))
  const y0 = Math.max(0, Math.floor((b.v - dv) * GRID)),
    y1 = Math.min(GRID, Math.ceil((b.v + dv) * GRID))
  let min = surfaceHeight(heights, b.u, b.v),
    max = min
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const h = heights[y * (GRID + 1) + x]
      min = Math.min(min, h)
      max = Math.max(max, h)
    }
  return {base: min - 0.1, top: max + b.height}
}

/** All ground meshes use the same site-local coordinate system and model
 * transform. Integer lattice indices produce bit-identical Float32 edge
 * coordinates, instead of independently rounded tile offsets. */
export function terrainPositions(
  heights: Float32Array,
  size: number,
  placement?: {tile: Tile; frame: Frame},
): Float32Array {
  const positions = new Float32Array((GRID + 1) ** 2 * 3)
  for (let y = 0; y <= GRID; y++) {
    for (let x = 0; x <= GRID; x++) {
      const i = y * (GRID + 1) + x
      const px = placement
        ? ((placement.tile.x * GRID + x) / (GRID * 2 ** placement.tile.z) - placement.frame.x) *
          placement.frame.metres
        : (x / GRID) * size
      const pz = placement
        ? ((placement.tile.y * GRID + y) / (GRID * 2 ** placement.tile.z) - placement.frame.y) *
          placement.frame.metres
        : (y / GRID) * size
      positions[i * 3] = px
      positions[i * 3 + 1] = heights[i]
      positions[i * 3 + 2] = pz
    }
  }
  return positions
}

/** A same-level cover has shared edge vertices and needs no vertical
 * skirts. Removing the duplicate walls also removes edge z-fighting. */
export function meshLayout(heights: Float32Array, size: number) {
  const positions = terrainPositions(heights, size)
  const uv = new Float32Array((GRID + 1) ** 2 * 2)
  const indices: number[] = []
  for (let y = 0; y <= GRID; y++) {
    for (let x = 0; x <= GRID; x++) {
      const i = y * (GRID + 1) + x
      uv[i * 2] = x / GRID
      uv[i * 2 + 1] = y / GRID
      if (x < GRID && y < GRID) {
        const c = i + GRID + 1
        indices.push(i, c, i + 1, i + 1, c, c + 1)
      }
    }
  }
  return {positions, uv, indices: Uint16Array.from(indices)}
}

/** Compare actual rendered Float32 xyz vertices along a same-LOD seam. */
export function terrainEdgeMatches(
  a: Float32Array,
  b: Float32Array,
  direction: 'east' | 'south',
): boolean {
  for (let i = 0; i <= GRID; i++) {
    const ai = direction === 'east' ? i * (GRID + 1) + GRID : GRID * (GRID + 1) + i
    const bi = direction === 'east' ? i * (GRID + 1) : i
    for (let axis = 0; axis < 3; axis++) {
      if (a[ai * 3 + axis] !== b[bi * 3 + axis]) return false
    }
  }
  return true
}

export function tileUrl(template: string, tile: Tile, scheme = 'xyz'): string {
  const y = scheme === 'tms' ? 2 ** tile.z - 1 - tile.y : tile.y
  return template
    .replaceAll('{z}', String(tile.z))
    .replaceAll('{x}', String(tile.x))
    .replaceAll('{y}', String(y))
    .replaceAll('{ratio}', '')
}
