import {resolve, sep} from 'node:path'
import {SNAPSHOT_VERSION} from '../src/shared/api'
import type {Snapshot} from '../src/shared/types'
import {snapshot} from './database'
import type {MqttDetails} from './mqtt'

export type BrokerState = () => Snapshot['broker']
export type DetailsState = () => MqttDetails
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
    mqtt: d.connection,
    subscribed: d.subscribed,
    reconnectAttempt: d.reconnectAttempt,
    uptimeSec: Math.floor(process.uptime()),
    snapshotVersion: SNAPSHOT_VERSION,
    ingestion: d.diagnostics,
  })
}

export function snapshotResponse(brokerState: BrokerState): Response {
  return Response.json(snapshot(brokerState()), {headers: {'Cache-Control': 'no-store'}})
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
  brokerState: BrokerState
  detailsState: DetailsState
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
      return snapshotResponse(deps.brokerState)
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
