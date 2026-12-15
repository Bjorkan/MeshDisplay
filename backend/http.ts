import {resolve, sep} from 'node:path'
import {SNAPSHOT_VERSION} from '../src/shared/api'
import type {Snapshot} from '../src/shared/types'
import type {MapConfig} from '../src/shared/mapConfig'
import {snapshot} from './database'
import type {BeaconDetails} from './beacon/sync'
import {regionCatalog} from './regions'
import {normalizeIatas} from '../src/shared/regions'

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
    lastBeaconEventAt: d.lastEventAt,
    lastPollAt: d.lastPollAt,
    ingestion: d.diagnostics,
  })
}

export function snapshotResponse(sourceState: SourceState): Response {
  return Response.json(snapshot(sourceState()), {headers: {'Cache-Control': 'no-store'}})
}

const NO_STORE = {'Cache-Control': 'no-store'}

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
  mapConfig: MapConfig
  cachedSnapshot?: () => string
  scopedSnapshot?: (scope: string) => string | undefined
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
    if (url.pathname === '/api/regions' && req.method === 'GET')
      return Response.json(regionCatalog(), {headers: NO_STORE})
    if (url.pathname === '/api/snapshot' && req.method === 'GET') {
      if (url.searchParams.has('iata')) {
        const scope = normalizeIatas(url.searchParams.getAll('iata'))
        if (!scope) return new Response('Invalid IATA selection', {status: 400})
        const body = deps.scopedSnapshot
          ? deps.scopedSnapshot(scope)
          : JSON.stringify(snapshot(deps.sourceState(), false, scope))
        return body === undefined
          ? new Response('Region capacity reached; retry shortly', {status: 503})
          : new Response(body, {headers: {...NO_STORE, 'Content-Type': 'application/json'}})
      }
      if (deps.cachedSnapshot) {
        return new Response(deps.cachedSnapshot(), {
          headers: {...NO_STORE, 'Content-Type': 'application/json'},
        })
      }
      return snapshotResponse(deps.sourceState)
    }
    if (url.pathname === '/api/map/config' && req.method === 'GET')
      return Response.json(deps.mapConfig, {headers: NO_STORE})
    if (url.pathname.startsWith('/api/terrain/'))
      return new Response('Legacy terrain API removed; use MapLibre TileJSON sources', {
        status: 410,
      })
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
