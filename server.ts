import {resolve, sep} from 'node:path'
import {config} from './backend/config'
import {closeDatabase, prune, snapshot} from './backend/database'
import {startMqtt} from './backend/mqtt'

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
const mqtt = startMqtt(() => {
  dirty = true
})
prune()
const server = Bun.serve({
  hostname: '0.0.0.0',
  port: config.PORT,
  async fetch(req, server) {
    const url = new URL(req.url)
    if (url.pathname === '/healthz') return Response.json({ok: true, mqtt: mqtt.state()})
    if (url.pathname === '/api/snapshot' && req.method === 'GET')
      return Response.json(snapshot(mqtt.state()), {headers: {'Cache-Control': 'no-store'}})
    if (url.pathname === '/live') {
      const origin = req.headers.get('origin')
      if (origin && !apiOnly) {
        try {
          if (new URL(origin).host !== url.host) return new Response('Forbidden', {status: 403})
        } catch {
          return new Response('Forbidden', {status: 403})
        }
      }
      if (server.upgrade(req)) return
      return new Response('WebSocket required', {status: 426})
    }
    if (apiOnly) return new Response('Not found', {status: 404})
    if (req.method === 'GET' || req.method === 'HEAD') {
      let path: string
      try {
        path = resolve(root, '.' + decodeURIComponent(url.pathname))
      } catch {
        return new Response('Bad path', {status: 400})
      }
      if (path.startsWith(root + sep)) {
        const file = Bun.file(path)
        if (await file.exists())
          return new Response(req.method === 'HEAD' ? null : file, {
            headers: {
              'Content-Type': file.type,
              'Cache-Control': url.pathname.startsWith('/assets/')
                ? 'public,max-age=31536000,immutable'
                : 'no-cache',
            },
          })
      }
    }
    return handler!.fetch(req)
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
  await mqtt.stop()
  await server.stop(true)
  closeDatabase()
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
console.log('MeshDisplay listening on port', server.port)
