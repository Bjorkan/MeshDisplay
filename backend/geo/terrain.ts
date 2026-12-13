import {createHash} from 'node:crypto'
import {PNG} from 'pngjs'
import {lonLatToTile, MAX_MERCATOR_LAT, zoomForBounds, type Bounds} from '../../src/shared/geo'
import {type TileCache} from './cache'

/**
 * Terrarium elevation tiles: fetch, decode and sample.
 *
 * Provider contract (verified December 2026, see docs/DATA_SOURCES.md):
 * 256 px PNGs, zooms 0-15, Web Mercator, elevation encoded per pixel as
 * (R * 256 + G + B / 256) - 32768 metres. Never apply this formula to a
 * different encoding. Tiles are fetched through a bounded disk cache and
 * degrade to null (flat fallback) on any failure; a missing mountain is
 * always preferable to a broken display or an invented one.
 */
export type TerrainProvider = {
  urlTemplate: string
  maxZoom: number
  attribution: string
}

export const DEFAULT_TERRAIN_PROVIDER: TerrainProvider = {
  urlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  maxZoom: 15,
  attribution:
    'Terrain: AWS Terrain Tiles (Mapzen Joerd). Europe: EU-DEM, Copernicus/EU. Global: SRTM/GMTED/ETOPO1, USGS/NOAA. Full credits: tilezen/joerd attribution.',
}

export type TerrainDeps = {
  provider: TerrainProvider
  cache: TileCache
  timeoutMs: number
  fetchFn?: FetchFn
}

/** Minimal fetch surface the terrain client needs; the global fetch satisfies it. */
export type FetchFn = (
  url: string,
  init?: {signal?: AbortSignal; headers?: Record<string, string>},
) => Promise<Response>

export type Heights = {
  z: number
  x: number
  y: number
  size: number
  /** Row-major metres, row 0 is the north edge of the tile. */
  heights: Float32Array
}

export function decodeTerrarium(png: Buffer): Heights & {width: number; height: number} {
  if (png.length < 24 || png.readUInt32BE(16) > 1024 || png.readUInt32BE(20) > 1024) {
    throw new Error('Invalid terrain PNG dimensions')
  }
  const image = PNG.sync.read(png)
  if (image.width !== image.height || image.width < 2)
    throw new Error(`Unexpected Terrarium tile size ${image.width}x${image.height}`)
  const heights = new Float32Array(image.width * image.height)
  for (let i = 0; i < image.width * image.height; i++) {
    const r = image.data[i * 4]!
    const g = image.data[i * 4 + 1]!
    const b = image.data[i * 4 + 2]!
    heights[i] = r * 256 + g + b / 256 - 32768
  }
  return {z: 0, x: 0, y: 0, size: image.width, heights, width: image.width, height: image.height}
}

function cacheKey(provider: TerrainProvider, z: number, x: number, y: number): string {
  const providerId = createHash('sha256').update(provider.urlTemplate).digest('hex')
  return `${providerId}/${z}/${x}/${y}`
}

function tileUrl(provider: TerrainProvider, z: number, x: number, y: number): string {
  return provider.urlTemplate
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

/** Fetch one tile: memory of upstream 404s, decoded heights, or null. */
type LoadedTile = Heights & {png: Buffer}

async function fetchTile(
  deps: TerrainDeps,
  z: number,
  x: number,
  y: number,
): Promise<LoadedTile | null> {
  const key = cacheKey(deps.provider, z, x, y)
  const cached = deps.cache.get(key)
  if (cached && !cached.negative && cached.data.length > 0) {
    try {
      const decoded = decodeTerrarium(cached.data)
      return {z, x, y, size: decoded.size, heights: decoded.heights, png: cached.data}
    } catch {
      // Corrupt cache entry: fall through to refetch.
    }
  }
  if (cached?.negative) return null
  const fetchFn = deps.fetchFn ?? fetch
  try {
    const response = await fetchFn(tileUrl(deps.provider, z, x, y), {
      signal: AbortSignal.timeout(deps.timeoutMs),
      headers: {},
    })
    if (response.status === 304 && cached && cached.data.length > 0) {
      try {
        const decoded = decodeTerrarium(cached.data)
        return {z, x, y, size: decoded.size, heights: decoded.heights, png: cached.data}
      } catch {
        return null
      }
    }
    if (response.status === 404) {
      deps.cache.put(key, null, null)
      return null
    }
    if (!response.ok) return null
    const reader = response.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > 4 * 1024 * 1024) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
    const data = Buffer.concat(chunks)
    const decoded = decodeTerrarium(data)
    deps.cache.put(key, data, response.headers.get('etag'))
    return {z, x, y, size: decoded.size, heights: decoded.heights, png: data}
  } catch {
    return null
  }
}

const inflight = new WeakMap<TerrainDeps, Map<string, Promise<LoadedTile | null>>>()

async function fetchTileResult(
  deps: TerrainDeps,
  z: number,
  x: number,
  y: number,
): Promise<LoadedTile | null> {
  let pending = inflight.get(deps)
  if (!pending) {
    pending = new Map()
    inflight.set(deps, pending)
  }
  const key = cacheKey(deps.provider, z, x, y)
  const existing = pending.get(key)
  if (existing) return existing
  if (pending.size >= 24) return null
  const task = fetchTile(deps, z, x, y)
  pending.set(key, task)
  try {
    return await task
  } finally {
    pending.delete(key)
  }
}

/** Original, validated PNG shared by the library and legacy height API. */
export async function fetchTerrainImage(deps: TerrainDeps, z: number, x: number, y: number) {
  const tile = await fetchTileResult(deps, z, x, y)
  if (tile) return {data: tile.png, missing: false}
  return {data: null, missing: deps.cache.get(cacheKey(deps.provider, z, x, y))?.negative === true}
}

export async function fetchTerrainTile(
  deps: TerrainDeps,
  z: number,
  x: number,
  y: number,
): Promise<Heights | null> {
  const tile = await fetchTileResult(deps, z, x, y)
  if (!tile) return null
  return {z, x, y, size: tile.size, heights: tile.heights}
}

/** Bilinear sample of a decoded tile in Web Mercator pixel coordinates. */
export function sampleTile(h: Heights, lon: number, lat: number): number {
  const n = 2 ** h.z
  const phi = (Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI) / 180
  const fx = (((lon + 180) / 360) * n - h.x) * (h.size - 1)
  const fy = (((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * n - h.y) * (h.size - 1)
  const x0 = Math.max(0, Math.min(h.size - 2, Math.floor(fx)))
  const y0 = Math.max(0, Math.min(h.size - 2, Math.floor(fy)))
  const tx = Math.max(0, Math.min(1, fx - x0))
  const ty = Math.max(0, Math.min(1, fy - y0))
  const at = (xx: number, yy: number) => h.heights[yy * h.size + xx]!
  const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx
  const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx
  return top * (1 - ty) + bottom * ty
}

export type HeightGrid = {
  rows: number
  cols: number
  /** Row-major metres, row 0 is the north (maxLat) edge. Nulls mark failed tiles. */
  heights: (number | null)[]
  zoom: number
  /** False when any covering tile failed: render fallback there, not zeros. */
  complete: boolean
}

const MAX_GRID = 64

/**
 * Heights over a bounding box at a zoom where the box fits in at most four
 * tiles. Returns null when the request itself is invalid; partial failures
 * are nulls inside an incomplete grid, never thrown. Boxes crossing the
 * antimeridian (minLon > maxLon) are rejected: Pacific sites fall back to
 * the flat grid until wrapping is implemented.
 */
export async function heightsForBounds(
  deps: TerrainDeps,
  bounds: Bounds,
  size: number,
): Promise<HeightGrid | null> {
  const n = Math.max(2, Math.min(MAX_GRID, Math.floor(size)))
  if (
    !Number.isFinite(bounds.minLon) ||
    !Number.isFinite(bounds.minLat) ||
    !Number.isFinite(bounds.maxLon) ||
    !Number.isFinite(bounds.maxLat) ||
    bounds.minLon >= bounds.maxLon ||
    bounds.minLat >= bounds.maxLat ||
    bounds.maxLon - bounds.minLon > 5 ||
    bounds.maxLat - bounds.minLat > 5
  )
    return null
  const z = zoomForBounds(bounds, deps.provider.maxZoom, 2)
  const sw = lonLatToTile(bounds.minLon, bounds.minLat, z)
  const ne = lonLatToTile(bounds.maxLon, bounds.maxLat, z)
  if (ne.x - sw.x + 1 > 2 || sw.y - ne.y + 1 > 2) return null
  const tiles = new Map<string, Heights | null>()
  for (let x = sw.x; x <= ne.x; x++) {
    for (let y = ne.y; y <= sw.y; y++) {
      tiles.set(`${x}/${y}`, await fetchTerrainTile(deps, z, x, y))
    }
  }
  const heights: (number | null)[] = []
  let complete = true
  for (let row = 0; row < n; row++) {
    const lat = bounds.maxLat - ((bounds.maxLat - bounds.minLat) * row) / (n - 1)
    for (let col = 0; col < n; col++) {
      const lon = bounds.minLon + ((bounds.maxLon - bounds.minLon) * col) / (n - 1)
      const t = lonLatToTile(lon, lat, z)
      const h = tiles.get(`${t.x}/${t.y}`)
      if (!h) {
        heights.push(null)
        complete = false
      } else {
        heights.push(sampleTile(h, lon, lat))
      }
    }
  }
  return {rows: n, cols: n, heights, zoom: z, complete}
}

/** Single-point height with parent-tile fallback for missing detail tiles. */
export async function heightAt(
  deps: TerrainDeps,
  lon: number,
  lat: number,
): Promise<{height: number; zoom: number} | null> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat))
  // Worst case is one fetch per zoom from maxZoom down to 8, each bounded by
  // timeoutMs; a missing tile falls back to its coarser parent instead of
  // failing the lookup.
  for (let z = deps.provider.maxZoom; z >= 8; z--) {
    const t = lonLatToTile(lon, clampedLat, z)
    const h = await fetchTerrainTile(deps, z, t.x, t.y)
    if (h) return {height: sampleTile(h, lon, lat), zoom: z}
  }
  return null
}
