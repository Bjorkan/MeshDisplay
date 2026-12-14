import {join, resolve} from 'node:path'
import {config} from './backend/config'
import {closeDatabase, prune} from './backend/database'
import {createTileCache} from './backend/geo/cache'
import {DEFAULT_TERRAIN_PROVIDER, type TerrainDeps} from './backend/geo/terrain'
import {
  DEFAULT_VECTOR_PROVIDER,
  DEFAULT_VECTOR_TILEJSON_URL,
  resolveVectorTemplate,
  type VectorDeps,
} from './backend/geo/vector'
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
const terrain: TerrainDeps | null = config.TERRAIN_ENABLED
  ? (() => {
      // Fail fast on a malformed template so a typo degrades to flat
      // terrain at startup, not to per-request 500s.
      try {
        const probe = config.TERRAIN_URL.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0')
        const url = new URL(probe)
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('unsupported protocol')
      } catch {
        throw new Error(`Invalid TERRAIN_URL: ${config.TERRAIN_URL}`)
      }
      return {
        provider: {
          urlTemplate: config.TERRAIN_URL,
          maxZoom: DEFAULT_TERRAIN_PROVIDER.maxZoom,
          attribution: config.TERRAIN_ATTRIBUTION || DEFAULT_TERRAIN_PROVIDER.attribution,
        },
        cache: createTileCache(
          join(config.DATA_DIR, 'cache', 'terrain'),
          config.TERRAIN_CACHE_MB * 1024 * 1024,
        ),
        timeoutMs: config.TERRAIN_TIMEOUT_MS,
      }
    })()
  : null
// Vector tiles are optional: a TileJSON or template failure degrades to
// terrain without water/vegetation layers, never a failed boot.
const vector: VectorDeps | null = config.VECTOR_ENABLED
  ? await (async (): Promise<VectorDeps | null> => {
      try {
        const provider = await resolveVectorTemplate({
          tilejsonUrl: config.VECTOR_TILEJSON_URL || DEFAULT_VECTOR_TILEJSON_URL,
          override: config.VECTOR_URL,
          maxZoomFallback: DEFAULT_VECTOR_PROVIDER.maxZoom,
          attributionFallback: config.VECTOR_ATTRIBUTION || DEFAULT_VECTOR_PROVIDER.attribution,
          timeoutMs: config.VECTOR_TIMEOUT_MS,
        })
        return {
          provider,
          cache: createTileCache(
            join(config.DATA_DIR, 'cache', 'vectors'),
            config.VECTOR_CACHE_MB * 1024 * 1024,
          ),
          timeoutMs: config.VECTOR_TIMEOUT_MS,
        }
      } catch (e) {
        console.error('Vector tiles disabled:', e instanceof Error ? e.message : e)
        return null
      }
    })()
  : null
const http = createHttpHandler({
  apiOnly,
  root,
  tanstackFetch: (req) => handler!.fetch(req),
  sourceState: () => beacon.state(),
  detailsState: () => beacon.details(),
  terrain,
  vector,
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
      ws.subscribe('changes')
      ws.send('changed')
    },
    message() {},
    maxPayloadLength: 1024,
    backpressureLimit: 65536,
    closeOnBackpressureLimit: true,
  },
})
const notify = setInterval(() => {
  if (dirty) {
    dirty = false
    server.publish('changes', 'changed')
  }
}, 500)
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
