import {createHash} from 'node:crypto'
import {type TileCache} from './cache'

/**
 * OpenFreeMap/OpenMapTiles vector tiles: fetch, cache and serve.
 *
 * Provider contract (verified 2026-12-14):
 * TileJSON at `https://tiles.openfreemap.org/planet` advertises the
 * versioned tile template (e.g. `.../planet/20261122_124456_pt/{z}/{x}/{y}.pbf`);
 * the version segment changes on every planet rebuild, so the template is
 * discovered from the TileJSON at startup, never hard-coded. Schema is
 * OpenMapTiles, maxzoom 14, layers include water, waterway, building,
 * transportation, landcover, landuse and park.
 *
 * Terms (openfreemap.org/tos, verified 2026-12-14): free as-is service, no
 * automated bulk collection. MeshDisplay therefore proxies tiles on demand
 * for display through a bounded LRU disk cache — no bulk download, no
 * redistribution, no prewarm beyond the viewed site. Data © OpenMapTiles ©
 * OpenStreetMap contributors (ODbL); attribution is surfaced via
 * /api/terrain/info and rendered in the UI footer.
 *
 * Failures degrade to nulls: missing vector tiles hide water/vegetation
 * layers, never the terrain.
 */
export type VectorProvider = {
  tileTemplate: string
  maxZoom: number
  attribution: string
}

export const DEFAULT_VECTOR_TILEJSON_URL = 'https://tiles.openfreemap.org/planet'

export const DEFAULT_VECTOR_PROVIDER: VectorProvider = {
  tileTemplate: 'https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf',
  maxZoom: 14,
  attribution: '© OpenMapTiles © OpenStreetMap contributors. Tiles: OpenFreeMap.',
}

export type VectorDeps = {
  provider: VectorProvider
  cache: TileCache
  timeoutMs: number
  fetchFn?: FetchFn
}

export type FetchFn = (
  url: string,
  init?: {signal?: AbortSignal; headers?: Record<string, string>},
) => Promise<Response>

function cacheKey(provider: VectorProvider, z: number, x: number, y: number): string {
  const providerId = createHash('sha256').update(provider.tileTemplate).digest('hex')
  return `vectors/${providerId}/${z}/${x}/${y}`
}

function tileUrl(provider: VectorProvider, z: number, x: number, y: number): string {
  return provider.tileTemplate
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

const MAX_TILE_BYTES = 4 * 1024 * 1024

async function fetchTile(
  deps: VectorDeps,
  z: number,
  x: number,
  y: number,
): Promise<{data: Buffer; negative: boolean}> {
  const key = cacheKey(deps.provider, z, x, y)
  const cached = deps.cache.get(key)
  if (cached && !cached.negative && cached.data.length > 0) {
    return {data: cached.data, negative: false}
  }
  if (cached?.negative) return {data: Buffer.alloc(0), negative: true}
  const fetchFn = deps.fetchFn ?? fetch
  try {
    const response = await fetchFn(tileUrl(deps.provider, z, x, y), {
      signal: AbortSignal.timeout(deps.timeoutMs),
      headers: {},
    })
    if (response.status === 404) {
      deps.cache.put(key, null, null)
      return {data: Buffer.alloc(0), negative: true}
    }
    if (!response.ok) return {data: Buffer.alloc(0), negative: false}
    const reader = response.body?.getReader()
    if (!reader) return {data: Buffer.alloc(0), negative: false}
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > MAX_TILE_BYTES) {
        await reader.cancel()
        return {data: Buffer.alloc(0), negative: false}
      }
      chunks.push(value)
    }
    const data = Buffer.concat(chunks)
    if (data.length === 0) return {data: Buffer.alloc(0), negative: false}
    deps.cache.put(key, data, response.headers.get('etag'))
    return {data, negative: false}
  } catch {
    return {data: Buffer.alloc(0), negative: false}
  }
}

const inflight = new WeakMap<VectorDeps, Map<string, Promise<{data: Buffer; negative: boolean}>>>()

async function fetchTileResult(
  deps: VectorDeps,
  z: number,
  x: number,
  y: number,
): Promise<{data: Buffer; negative: boolean}> {
  let pending = inflight.get(deps)
  if (!pending) {
    pending = new Map()
    inflight.set(deps, pending)
  }
  const key = cacheKey(deps.provider, z, x, y)
  const existing = pending.get(key)
  if (existing) return existing
  if (pending.size >= 24) return {data: Buffer.alloc(0), negative: false}
  const task = fetchTile(deps, z, x, y)
  pending.set(key, task)
  try {
    return await task
  } finally {
    pending.delete(key)
  }
}

/** Raw MVT bytes for one tile, or a negative/empty miss. */
export async function fetchVectorTile(
  deps: VectorDeps,
  z: number,
  x: number,
  y: number,
): Promise<{data: Buffer | null; negative: boolean}> {
  const result = await fetchTileResult(deps, z, x, y)
  if (result.data.length === 0) return {data: null, negative: result.negative}
  return result
}

/**
 * Discover the versioned tile template from the provider TileJSON.
 * An explicit override template (VECTOR_URL) wins when set and valid;
 * otherwise the TileJSON `tiles[0]` entry is used. Throws when neither
 * yields a usable `{z}/{x}/{y}` template.
 */
export async function resolveVectorTemplate(args: {
  tilejsonUrl: string
  override: string
  maxZoomFallback: number
  attributionFallback: string
  fetchFn?: FetchFn
  timeoutMs: number
}): Promise<VectorProvider> {
  const usable = (t: string) => t.includes('{z}') && t.includes('{x}') && t.includes('{y}')
  if (args.override && usable(args.override)) {
    return {
      tileTemplate: args.override,
      maxZoom: args.maxZoomFallback,
      attribution: args.attributionFallback,
    }
  }
  const fetchFn = args.fetchFn ?? fetch
  const response = await fetchFn(args.tilejsonUrl, {
    signal: AbortSignal.timeout(args.timeoutMs),
    headers: {Accept: 'application/json'},
  })
  if (!response.ok) throw new Error(`Vector TileJSON unavailable: ${response.status}`)
  const body = (await response.json()) as {
    tiles?: unknown
    maxzoom?: unknown
    attribution?: unknown
  }
  const template = Array.isArray(body.tiles) ? body.tiles[0] : undefined
  if (typeof template !== 'string' || !usable(template)) {
    throw new Error('Vector TileJSON has no usable tile template')
  }
  const maxZoom =
    typeof body.maxzoom === 'number' && Number.isInteger(body.maxzoom)
      ? Math.max(0, Math.min(22, body.maxzoom))
      : args.maxZoomFallback
  return {
    tileTemplate: template,
    maxZoom,
    // The display renders plain text. Keep its configured credit for HTML-only attribution.
    attribution:
      typeof body.attribution === 'string' &&
      body.attribution.trim() &&
      !/[<>]/.test(body.attribution)
        ? body.attribution.trim()
        : args.attributionFallback,
  }
}
