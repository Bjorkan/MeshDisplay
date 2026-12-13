// Runs against an actual MeshDisplay process fed by the live Beacon API.
// Do not publish anything or log packet contents, keys or identifying
// radio details. Asserts the full path: Beacon WS -> SQLite -> HTTP API
// -> browser WebSocket notifications.
import {Database} from 'bun:sqlite'
import {join} from 'node:path'
import {parseSnapshot} from '../src/shared/api'
const port = process.env.PORT ?? '3000'
const base = 'http://127.0.0.1:' + port
const sleep = (ms: number) => Bun.sleep(ms)
async function get<T>(path: string): Promise<T> {
  const r = await fetch(base + path, {signal: AbortSignal.timeout(3000)})
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + path)
  return r.json() as Promise<T>
}
async function until<T>(
  label: string,
  timeout: number,
  check: () => Promise<T | false>,
): Promise<T> {
  const end = Date.now() + timeout
  let last = 'condition not met'
  let nextLog = Date.now() + 15000
  while (Date.now() < end) {
    try {
      const value = await check()
      if (value !== false) {
        console.log('PASS:', label)
        return value
      }
    } catch (e) {
      last = e instanceof Error ? e.name : 'request failed'
    }
    if (Date.now() >= nextLog) {
      console.log('Waiting:', label)
      nextLog = Date.now() + 15000
    }
    await sleep(1000)
  }
  throw new Error(label + ' timed out: ' + last)
}
let ws: WebSocket | undefined
let updates = 0
let opened = false
try {
  await until(
    'HTTP server ready',
    20000,
    async () => (await get<{ok: boolean}>('/healthz')).ok || false,
  )
  ws = new WebSocket('ws://127.0.0.1:' + port + '/live')
  ws.onopen = () => {
    opened = true
  }
  ws.onmessage = (e) => {
    if (e.data === 'changed') updates++
  }
  await until(
    'WebSocket initial notification',
    10000,
    async () => (opened && updates >= 1) || false,
  )
  await until('Beacon stream connected and subscribed', 60000, async () => {
    const h = await get<{source: string; subscribed: boolean}>('/healthz')
    return (h.source === 'connected' && h.subscribed) || false
  })
  // Require a fresh observation after the WebSocket is ready.
  const readyAt = Date.now()
  const baselineUpdates = updates
  const result = await until(
    'Fresh Beacon observation decoded, exposed via API and change notified',
    300000,
    async () => {
      const s = parseSnapshot(await get<unknown>('/api/snapshot'))
      if (
        s.source !== 'connected' ||
        s.recent.length === 0 ||
        s.receptionsPerMinute < 1 ||
        s.lastPacket === null
      )
        return false
      const candidates = s.recent.filter(
        (p) =>
          p.time >= readyAt - 1000 &&
          Number.isInteger(p.id) &&
          Number.isInteger(p.kind) &&
          p.kind >= 0 &&
          p.kind <= 15 &&
          Number.isInteger(p.hops) &&
          p.hops >= 0 &&
          ['F', 'D'].includes(p.route) &&
          s.observers.some((o) => o.id === p.observerId),
      )
      if (!candidates.length || updates <= baselineUpdates) return false
      const db = new Database(join(process.env.DATA_DIR ?? './data', 'meshdisplay.db'), {
        readonly: true,
      })
      try {
        const query = db.query<{live: number}, [number]>('SELECT live FROM observations WHERE id=?')
        const p = candidates.find((candidate) => query.get(candidate.id)?.live === 1)
        return p ? {packet: p} : false
      } finally {
        db.close()
      }
    },
  )
  const db = new Database(join(process.env.DATA_DIR ?? './data', 'meshdisplay.db'), {
    readonly: true,
  })
  try {
    const row = db
      .query<{id: number; kind: number; observerId: string}, [number]>(
        'SELECT id,kind,observerId FROM observations WHERE id=?',
      )
      .get(result.packet.id)
    if (!row || row.kind !== result.packet.kind || row.observerId !== result.packet.observerId)
      throw new Error('API reception not persisted in SQLite')
    console.log('PASS: Reception persisted in SQLite')
  } finally {
    db.close()
  }
  console.log('PASS: WebSocket change notification received during live traffic')
  console.log('Live Beacon integration passed; no raw traffic logged.')
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Live Beacon integration failed')
  process.exitCode = 1
} finally {
  ws?.close()
}
