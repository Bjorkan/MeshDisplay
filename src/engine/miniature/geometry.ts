import type {RetroBuilding} from './retro'

/**
 * A local Web Mercator frame, in metres at the site latitude. The same
 * projection and piecewise-linear surface are used by chunks and stations.
 * This is a bounded regional renderer, not a globe.
 */
export const GRID = 32
export const DRAPE = 128
export const MAX_CHUNKS = 25
export const MAX_CACHE = 64
export const MAX_BUILDINGS = 512
export const buildingBudget = (z: number) => (z >= 14 ? MAX_BUILDINGS : z >= 13 ? 240 : 0)
export const CIRCUMFERENCE = 40075016.686

export type Tile = {z: number; x: number; y: number}
export type Frame = {x: number; y: number; metres: number}
export type Building = RetroBuilding
export type ChunkData = {
  tile: Tile
  positions: Float32Array
  heights: Float32Array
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

/** Fixed 2048 surface triangles plus boundary skirts. Skirts cover small
 * differences at DEM tile edges; neither slopes nor altitude are flattened. */
export function meshLayout(heights: Float32Array, size: number) {
  const count = (GRID + 1) ** 2
  const positions = new Float32Array((count + 4 * (GRID + 1)) * 3)
  const uv = new Float32Array((positions.length / 3) * 2)
  const indices: number[] = []
  const put = (i: number, x: number, z: number, h: number) => {
    positions.set([x * size, h, z * size], i * 3)
    uv.set([x, z], i * 2)
  }
  for (let y = 0; y <= GRID; y++) {
    for (let x = 0; x <= GRID; x++) {
      const i = y * (GRID + 1) + x
      put(i, x / GRID, y / GRID, heights[i])
      if (x < GRID && y < GRID) {
        const c = i + GRID + 1
        indices.push(i, c, i + 1, i + 1, c, c + 1)
      }
    }
  }
  const edges = [
    Array.from({length: GRID + 1}, (_, i) => GRID - i),
    Array.from({length: GRID + 1}, (_, i) => i * (GRID + 1)),
    Array.from({length: GRID + 1}, (_, i) => GRID * (GRID + 1) + i),
    Array.from({length: GRID + 1}, (_, i) => (GRID - i) * (GRID + 1) + GRID),
  ]
  for (const [edgeIndex, edge] of edges.entries()) {
    const start = count + edgeIndex * (GRID + 1)
    for (const [i, vertex] of edge.entries()) {
      put(start + i, uv[vertex * 2], uv[vertex * 2 + 1], heights[vertex] - Math.max(50, size / 16))
      if (i < GRID)
        indices.push(vertex, start + i, edge[i + 1], edge[i + 1], start + i, start + i + 1)
    }
  }
  return {positions, uv, indices: Uint16Array.from(indices)}
}

export function tileUrl(template: string, tile: Tile, scheme = 'xyz'): string {
  const y = scheme === 'tms' ? 2 ** tile.z - 1 - tile.y : tile.y
  return template
    .replaceAll('{z}', String(tile.z))
    .replaceAll('{x}', String(tile.x))
    .replaceAll('{y}', String(y))
    .replaceAll('{ratio}', '')
}
