// Runs against an actual MeshDisplay process with a fresh SQLite database.
// Do not publish to the external broker or print live payloads/identities.
import {Database} from 'bun:sqlite'
import {join} from 'node:path'
import type {Snapshot} from '../src/shared/types'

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
      last = e instanceof Error ? e.message : 'request failed'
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
let updates = 0,
  opened = false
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
  await until('TLS MQTT connection and successful subscription', 45000, async () => {
    const h = await get<{mqtt: string}>('/healthz')
    return h.mqtt === 'connected' || false
  })
  // Require a reception after the WebSocket is ready, not a second packet
  // after the first successful API check. End immediately when all checks pass.
  const readyAt = Date.now(),
    baselineUpdates = updates
  const result = await until(
    'Fresh live RX packet decoded, exposed via API and change notified',
    300000,
    async () => {
      const s = await get<Snapshot>('/api/snapshot')
      if (
        s.broker !== 'connected' ||
        s.recent.length === 0 ||
        s.receptionsPerMinute < 1 ||
        s.lastPacket === null
      )
        return false
      const p = s.recent.find(
        (p) =>
          // Event-time stamping with a skew-tolerant margin: observer clocks
          // may lag the runner, so accept slightly older fresh receptions.
          p.time >= readyAt - 60000 &&
          Number.isInteger(p.id) &&
          Number.isInteger(p.kind) &&
          p.kind >= 0 &&
          p.kind <= 15 &&
          Number.isInteger(p.hops) &&
          p.hops >= 0 &&
          p.hops <= 63 &&
          ['F', 'D'].includes(p.route) &&
          s.observers.some((o) => o.id === p.observerId),
      )
      return p && updates > baselineUpdates ? {packet: p} : false
    },
  )
  const db = new Database(join(process.env.DATA_DIR ?? './data', 'meshdisplay.db'), {
    readonly: true,
  })
  try {
    const row = db
      .query<{id: number; kind: number; observerId: string}, [number]>(
        'SELECT id,kind,observerId FROM receptions WHERE id=?',
      )
      .get(result.packet.id)
    if (!row || row.kind !== result.packet.kind || row.observerId !== result.packet.observerId)
      throw new Error('API reception not persisted in SQLite')
    console.log('PASS: Reception persisted in SQLite')
  } finally {
    db.close()
  }
  console.log('PASS: WebSocket change notification received during live traffic')
  console.log('Live MQTT integration passed; no raw traffic logged.')
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Live MQTT integration failed')
  process.exitCode = 1
} finally {
  ws?.close()
}
