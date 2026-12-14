import {resolve, sep} from 'node:path'
import {SNAPSHOT_VERSION} from '../src/shared/api'
import type {Snapshot} from '../src/shared/types'
import {snapshot} from './database'
import {fetchTerrainImage, heightAt, heightsForBounds, type TerrainDeps} from './geo/terrain'
import {fetchVectorTile, type VectorDeps} from './geo/vector'
import type {BeaconDetails} from './beacon/sync'

export type SourceState = () => Snapshot['source']
export type DetailsState = () => BeaconDetails
export type TanstackFetch = (request: Request) => Response | Promise<Response>

/**
 * Plain HTTP handlers for health, the versioned snapshot API and static
 * assets. WebSocket upgrades and realtime notifications stay in server.ts;
 * this module owns request/response mapping only so it can be tested and
 * reasoned about without a socket server.
 */
export function healthResponse(details: DetailsState): Response {
  const d = details()
  return Response.json({
    ok: true,
    source: d.connection,
    subscribed: d.subscribed,
    reconnectAttempt: d.reconnectAttempt,
    uptimeSec: Math.floor(process.uptime()),
    snapshotVersion: SNAPSHOT_VERSION,
    ingestion: d.diagnostics,
  })
}

export function snapshotResponse(sourceState: SourceState): Response {
  return Response.json(snapshot(sourceState()), {headers: {'Cache-Control': 'no-store'}})
}

const CACHE_HEADERS = {'Cache-Control': 'public, max-age=86400'}
const NO_STORE = {'Cache-Control': 'no-store'}

function numParam(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name)
  if (raw === null) return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

/** Terrain height and grid API. Failures are nulls/incomplete grids, never errors, so the scene falls back to flat. */
export function terrainInfo(
  terrain: TerrainDeps | null,
  vectorEnabled = false,
  vectorAttribution: string | null = null,
): Response {
  if (!terrain)
    return Response.json(
      {
        enabled: false,
        attribution: null,
        maxZoom: 0,
        vectorEnabled: false,
        vectorAttribution: null,
      },
      {headers: CACHE_HEADERS},
    )
  return Response.json(
    {
      enabled: true,
      attribution: terrain.provider.attribution,
      maxZoom: terrain.provider.maxZoom,
      vectorEnabled,
      vectorAttribution,
    },
    {headers: CACHE_HEADERS},
  )
}

export async function terrainHeight(terrain: TerrainDeps | null, url: URL): Promise<Response> {
  const lat = numParam(url, 'lat')
  const lon = numParam(url, 'lon')
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return new Response('Bad lat/lon', {status: 400})
  if (!terrain) return Response.json({height: null, zoom: null}, {headers: CACHE_HEADERS})
  const result = await heightAt(terrain, lon, lat)
  // A missing height is transient (provider or cache failure), never a fact
  // about the landscape: do not let caches persist it.
  if (!result) return Response.json({height: null, zoom: null}, {headers: NO_STORE})
  return Response.json(result, {headers: CACHE_HEADERS})
}

export async function terrainGrid(terrain: TerrainDeps | null, url: URL): Promise<Response> {
  const minLat = numParam(url, 'minLat')
  const minLon = numParam(url, 'minLon')
  const maxLat = numParam(url, 'maxLat')
  const maxLon = numParam(url, 'maxLon')
  const size = numParam(url, 'size')
  if (minLat === null || minLon === null || maxLat === null || maxLon === null || size === null)
    return new Response('Missing bounds or size', {status: 400})
  if (
    Math.abs(minLat) > 90 ||
    Math.abs(maxLat) > 90 ||
    Math.abs(minLon) > 180 ||
    Math.abs(maxLon) > 180
  )
    return new Response('Bounds out of range', {status: 400})
  if (!terrain)
    return Response.json(
      {rows: 0, cols: 0, heights: [], zoom: 0, complete: false},
      {headers: NO_STORE},
    )
  const grid = await heightsForBounds(terrain, {minLat, minLon, maxLat, maxLon}, Math.floor(size))
  if (!grid) return new Response('Invalid bounds or size', {status: 400})
  // Incomplete grids reflect transient tile failures; never cache them.
  return Response.json(grid, {headers: grid.complete ? CACHE_HEADERS : NO_STORE})
}

/** Same-origin elevation tiles reuse validated provider PNGs and disk cache. */
export async function terrainTile(
  terrain: TerrainDeps | null,
  z: number,
  x: number,
  y: number,
): Promise<Response> {
  if (!terrain) return new Response('Terrain disabled', {status: 404, headers: NO_STORE})
  if (
    ![z, x, y].every(Number.isInteger) ||
    z < 0 ||
    z > terrain.provider.maxZoom ||
    x < 0 ||
    y < 0 ||
    x >= 2 ** z ||
    y >= 2 ** z
  ) {
    return new Response('Invalid terrain tile', {status: 400, headers: NO_STORE})
  }
  const result = await fetchTerrainImage(terrain, z, x, y)
  if (!result.data) {
    return new Response('Terrain unavailable', {
      status: result.missing ? 404 : 503,
      headers: NO_STORE,
    })
  }
  return new Response(new Uint8Array(result.data), {
    headers: {...CACHE_HEADERS, 'Content-Type': 'image/png'},
  })
}

/** Same-origin vector tiles reuse the validated provider template and disk cache. */
export async function vectorTile(
  vector: VectorDeps | null,
  z: number,
  x: number,
  y: number,
): Promise<Response> {
  if (!vector) return new Response('Vectors disabled', {status: 404, headers: NO_STORE})
  if (
    ![z, x, y].every(Number.isInteger) ||
    z < 0 ||
    z > vector.provider.maxZoom ||
    x < 0 ||
    y < 0 ||
    x >= 2 ** z ||
    y >= 2 ** z
  ) {
    return new Response('Invalid vector tile', {status: 400, headers: NO_STORE})
  }
  const result = await fetchVectorTile(vector, z, x, y)
  if (!result.data) {
    return new Response('Vector unavailable', {
      status: result.negative ? 404 : 503,
      headers: NO_STORE,
    })
  }
  return new Response(new Uint8Array(result.data), {
    headers: {...CACHE_HEADERS, 'Content-Type': 'application/x-protobuf'},
  })
}

export async function staticResponse(
  req: Request,
  url: URL,
  root: string,
): Promise<Response | null> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null
  let path: string
  try {
    path = resolve(root, '.' + decodeURIComponent(url.pathname))
  } catch {
    return new Response('Bad path', {status: 400})
  }
  if (!path.startsWith(root + sep)) {
    // The site root itself ("/") belongs to the TanStack router; anything
    // else outside the client directory is rejected explicitly.
    if (path === root) return null
    return new Response('Forbidden', {status: 403})
  }
  const file = Bun.file(path)
  if (!(await file.exists())) return null
  return new Response(req.method === 'HEAD' ? null : file, {
    headers: {
      'Content-Type': file.type,
      'Cache-Control': url.pathname.startsWith('/assets/')
        ? 'public,max-age=31536000,immutable'
        : 'no-cache',
    },
  })
}

export type HttpDeps = {
  apiOnly: boolean
  root: string
  tanstackFetch: TanstackFetch
  sourceState: SourceState
  detailsState: DetailsState
  terrain: TerrainDeps | null
  vector: VectorDeps | null
}

/**
 * Route a request to health, snapshot, live-upgrade, static or TanStack.
 * Returns undefined when the request was taken over as a WebSocket, so the
 * caller (Bun.serve) leaves the socket alone.
 */
export function createHttpHandler(deps: HttpDeps) {
  return async function http(
    req: Request,
    upgrade: (req: Request) => boolean,
  ): Promise<Response | undefined> {
    const url = new URL(req.url)
    if (url.pathname === '/healthz') return healthResponse(deps.detailsState)
    if (url.pathname === '/api/snapshot' && req.method === 'GET')
      return snapshotResponse(deps.sourceState)
    if (url.pathname === '/api/terrain/info' && req.method === 'GET')
      return terrainInfo(
        deps.terrain,
        deps.vector !== null,
        deps.vector?.provider.attribution ?? null,
      )
    if (url.pathname === '/api/terrain/height' && req.method === 'GET')
      return terrainHeight(deps.terrain, url)
    if (url.pathname === '/api/terrain/grid' && req.method === 'GET')
      return terrainGrid(deps.terrain, url)
    const tile = url.pathname.match(/^\/api\/terrain\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/)
    if (tile && req.method === 'GET') {
      return terrainTile(deps.terrain, Number(tile[1]), Number(tile[2]), Number(tile[3]))
    }
    const vector = url.pathname.match(/^\/api\/vectors\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/)
    if (vector && req.method === 'GET') {
      return vectorTile(deps.vector, Number(vector[1]), Number(vector[2]), Number(vector[3]))
    }
    if (url.pathname === '/live') {
      const origin = req.headers.get('origin')
      if (origin && !deps.apiOnly) {
        try {
          if (new URL(origin).host !== url.host) return new Response('Forbidden', {status: 403})
        } catch {
          return new Response('Forbidden', {status: 403})
        }
      }
      if (upgrade(req)) return undefined
      return new Response('WebSocket required', {status: 426})
    }
    if (deps.apiOnly) return new Response('Not found', {status: 404})
    return (await staticResponse(req, url, deps.root)) ?? deps.tanstackFetch(req)
  }
}
