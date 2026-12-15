import {resolve} from 'node:path'
import {config, mapConfig} from './backend/config'
import {closeDatabase, prune, snapshot} from './backend/database'
import {createSnapshotCache, snapshotDelta} from './backend/snapshotCache'
import type {Snapshot} from './src/shared/types'
import {createHttpHandler} from './backend/http'
import {startBeaconSync} from './backend/beacon/sync'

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
const beacon = startBeaconSync(() => {
  dirty = true
})
const snapshots = createSnapshotCache(() => snapshot(beacon.state(), true))
let published: Snapshot | undefined
let publishedBody: string | undefined
let connections = 0
const http = createHttpHandler({
  apiOnly,
  root,
  tanstackFetch: (req) => handler!.fetch(req),
  sourceState: () => beacon.state(),
  detailsState: () => beacon.details(),
  mapConfig,
  cachedSnapshot: () => publishedBody ?? snapshots.get().body,
})
prune()
const server = Bun.serve({
  hostname: '0.0.0.0',
  port: config.PORT,
  fetch(req, server) {
    return http(req, (r) => server.upgrade(r))
  },
  websocket: {
    open(ws) {
      connections++
      ws.subscribe('changes')
      ws.send('changed')
    },
    close() {
      connections = Math.max(0, connections - 1)
      if (!connections) {
        published = undefined
        publishedBody = undefined
      }
    },
    message() {},
    maxPayloadLength: 1024,
    backpressureLimit: 65536,
    closeOnBackpressureLimit: true,
  },
})
const notify = setInterval(() => {
  if (!connections) return
  const now = Date.now()
  if (!dirty && published && now - published.generatedAt < 5000) return
  let entry: ReturnType<typeof snapshots.get>
  try {
    entry = snapshots.get(true)
  } catch (error) {
    console.error('Snapshot refresh failed', error)
    dirty = true
    return
  }
  dirty = false
  const next = entry.snapshot
  // Older clients treat every message as a notification; new clients can apply
  // a delta only against the exact HTTP or previous websocket generation.
  const message = published ? JSON.stringify(snapshotDelta(published, next)) : 'changed'
  published = next
  publishedBody = entry.body
  server.publish('changes', Buffer.byteLength(message) < 60000 ? message : 'changed')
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
