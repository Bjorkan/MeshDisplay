import {resolve} from 'node:path'
import {config, mapConfig} from './backend/config'
import {
  closeDatabase,
  liveTrafficEvents,
  prune,
  snapshot,
  type ObservationRow,
} from './backend/database'
import {createSnapshotCache, snapshotDelta} from './backend/snapshotCache'
import type {Snapshot} from './src/shared/types'
import {noteLivePublished} from './backend/diagnostics'
import {createHttpHandler} from './backend/http'
import {startBeaconSync} from './backend/beacon/sync'
import {normalizeIatas} from './src/shared/regions'

const apiOnly = process.argv.includes('--api-only')
const root = resolve('dist/client')
let handler: {fetch: (request: Request) => Response | Promise<Response>} | undefined
if (!apiOnly) {
  for (const path of ['dist/server/server.js', 'dist/server/index.js']) {
    if (await Bun.file(path).exists()) {
      handler = (await import('./' + path)).default
      break
    }
  }
  if (!handler?.fetch) throw new Error('Missing TanStack server build; run bun run build')
}
let dirty = true
const beacon = startBeaconSync(
  () => {
    dirty = true
  },
  {onLiveRows: publishTraffic, allRegions: true},
)
type ScopeCache = {
  cache: ReturnType<typeof createSnapshotCache>
  published?: Snapshot
  body?: string
  connections: number
  lastUsed: number
  sent: Map<string, number>
}
const scopes = new Map<string, ScopeCache>()
function scopeCache(scope: string): ScopeCache | undefined {
  beacon.ensureBorders(scope)
  let item = scopes.get(scope)
  if (!item) {
    if (scopes.size >= 16) {
      const idle = [...scopes]
        .filter(([, entry]) => !entry.connections)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]
      if (!idle) return undefined
      scopes.delete(idle[0])
    }
    item = {
      cache: createSnapshotCache(() => snapshot(beacon.state(), true, scope)),
      connections: 0,
      lastUsed: Date.now(),
      sent: new Map(),
    }
    scopes.set(scope, item)
  }
  item.lastUsed = Date.now()
  return item
}
function scopedBody(scope: string) {
  const entry = scopeCache(scope)
  return entry?.body ?? entry?.cache.get().body
}
const http = createHttpHandler({
  apiOnly,
  root,
  tanstackFetch: (req) => handler!.fetch(req),
  sourceState: () => beacon.state(),
  detailsState: () => beacon.details(),
  mapConfig,
  cachedSnapshot: () => scopedBody('') ?? JSON.stringify(snapshot(beacon.state(), true)),
  scopedSnapshot: scopedBody,
})
prune()
const server = Bun.serve<{scope: string}>({
  hostname: '0.0.0.0',
  port: config.PORT,
  fetch(req, server) {
    const url = new URL(req.url)
    const scope = url.searchParams.has('iata')
      ? normalizeIatas(url.searchParams.getAll('iata'))
      : ''
    if (url.pathname === '/live' && scope === undefined)
      return new Response('Invalid IATA selection', {status: 400})
    return http(
      req,
      (r) =>
        scope !== undefined && Boolean(scopeCache(scope)) && server.upgrade(r, {data: {scope}}),
    )
  },
  websocket: {
    open(ws) {
      const entry = scopeCache(ws.data.scope)!
      entry.connections++
      ws.subscribe('changes:' + ws.data.scope)
      ws.send('changed')
    },
    close(ws) {
      const entry = scopes.get(ws.data.scope)
      if (!entry) return
      entry.connections = Math.max(0, entry.connections - 1)
      if (!entry.connections) {
        entry.published = undefined
        entry.body = undefined
      }
    },
    message() {},
    maxPayloadLength: 1024,
    backpressureLimit: 65536,
    closeOnBackpressureLimit: true,
  },
})
function publishTraffic(rows: ObservationRow[]) {
  const now = Date.now()
  for (const [scope, entry] of scopes) {
    if (!entry.connections) continue
    beacon.ensureBorders(scope)
    for (const [id, at] of entry.sent) if (now - at > 60000) entry.sent.delete(id)
    const events = liveTrafficEvents(
      rows,
      (entry.published ?? entry.cache.get().snapshot).nodes,
      now,
      scope,
    ).filter((event) => {
      if (entry.sent.has(event.id)) return false
      entry.sent.set(event.id, now)
      return true
    })
    while (entry.sent.size > 8192) entry.sent.delete(entry.sent.keys().next().value!)
    for (let i = 0; i < events.length; i += 32) {
      const batch = events.slice(i, i + 32)
      server.publish(
        'changes:' + scope,
        JSON.stringify({type: 'traffic-events', generatedAt: now, events: batch}),
      )
      noteLivePublished(batch.length, now)
    }
  }
}
const notify = setInterval(() => {
  const now = Date.now()
  const changed = dirty
  dirty = false
  for (const [scope, entry] of scopes) {
    if (
      !entry.connections ||
      (!changed && entry.published && now - entry.published.generatedAt < 5000)
    )
      continue
    try {
      const next = entry.cache.get(true)
      const message = entry.published
        ? JSON.stringify(snapshotDelta(entry.published, next.snapshot))
        : 'changed'
      entry.published = next.snapshot
      entry.body = next.body
      server.publish('changes:' + scope, Buffer.byteLength(message) < 60000 ? message : 'changed')
    } catch (error) {
      dirty = true
      console.error('Snapshot refresh failed', error)
    }
  }
}, 1000)
const maintenance = setInterval(prune, 3600000)
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  clearInterval(notify)
  clearInterval(maintenance)
  await beacon.stop()
  await server.stop(true)
  closeDatabase()
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
console.log('MeshDisplay listening on port', server.port)
