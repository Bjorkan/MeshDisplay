import {randomBytes} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import mqtt from 'mqtt'
import type {Snapshot} from '../src/shared/types'
import {config} from './config'
import {ingestBatch, type IngestItem} from './database'
import {
  noteDroppedDb,
  noteDroppedQueue,
  noteQueued,
  noteRejected,
  readDiagnostics,
  type DiagnosticsSnapshot,
} from './diagnostics'
import {parseMessageDetailed, isRejection} from './protocol'

const MAX_QUEUE = 5000
const FLUSH_INTERVAL_MS = 250
const FLUSH_MIN_ITEMS = 200
const BASE_RECONNECT_MS = 1000
const MAX_RECONNECT_MS = 60000

export type MqttDetails = {
  connection: Snapshot['broker']
  subscribed: boolean
  reconnectAttempt: number
  diagnostics: DiagnosticsSnapshot
}

/**
 * Subscriber-only MQTT ingestion with a bounded batch pipeline.
 *
 * - Manual reconnect with exponential backoff, jitter and a 60 s cap, so a
 *   dead broker does not hammer the network and recovery is automatic.
 * - A bounded in-memory queue (5000 reports) flushed to SQLite in one
 *   transaction per batch. Overflow is counted and exposed, never silently
 *   discarded; persistence errors are counted via the flush path.
 * - Retained reports are ingested with their retain flag, not dropped:
 *   ingest() clamps historic timestamps, and reports without a timestamp
 *   never count as recent activity.
 * - Every rejection is counted by explicit reason for /healthz. Nothing
 *   logs payloads, identities or credentials.
 */
export function startMqtt(onChange: () => void) {
  let connection: Snapshot['broker'] = config.MQTT_URL ? 'connecting' : 'unconfigured'
  let subscribed = false
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let stopping = false
  const set = (v: Snapshot['broker']) => {
    if (connection !== v) {
      connection = v
      onChange()
    }
  }
  const details = (): MqttDetails => ({
    connection,
    subscribed,
    reconnectAttempt,
    diagnostics: readDiagnostics(),
  })

  if (!config.MQTT_URL) return {state: () => connection, details, stop: async () => {}}

  let ca: Buffer | undefined
  if (config.MQTT_TLS_CA_FILE) {
    if (!existsSync(config.MQTT_TLS_CA_FILE))
      throw new Error(`MQTT_TLS_CA_FILE not found: ${config.MQTT_TLS_CA_FILE}`)
    ca = readFileSync(config.MQTT_TLS_CA_FILE)
  }
  const client = mqtt.connect(config.MQTT_URL, {
    username: config.MQTT_USERNAME || undefined,
    password: config.MQTT_PASSWORD || undefined,
    clientId: `meshdisplay-${randomBytes(8).toString('hex')}`,
    reconnectPeriod: 0,
    connectTimeout: 15000,
    clean: true,
    rejectUnauthorized: true,
    resubscribe: false,
    ...(ca ? {ca} : {}),
  })
  const queue: IngestItem[] = []
  let consecutiveDbFailures = 0

  function flush() {
    if (!queue.length) return
    const items = queue.splice(0, queue.length)
    try {
      ingestBatch(items)
    } catch {
      consecutiveDbFailures += 1
      if (consecutiveDbFailures >= 3) {
        // Poison protection: a batch that persistently fails SQLite is
        // counted and dropped instead of blocking the queue forever.
        consecutiveDbFailures = 0
        noteDroppedDb(items.length)
      } else {
        queue.unshift(...items)
      }
      noteQueued(queue.length)
      console.error('Reception persistence failed')
      return
    }
    consecutiveDbFailures = 0
    noteQueued(queue.length)
    onChange()
  }

  function scheduleReconnect() {
    if (stopping) return
    reconnectAttempt += 1
    const backoff = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * 2 ** (reconnectAttempt - 1))
    const delay = backoff * (0.75 + Math.random() * 0.5)
    set('offline')
    reconnectTimer = setTimeout(() => {
      if (stopping) return
      set('connecting')
      void client.reconnect()
    }, delay)
  }

  client.on('connect', () => {
    reconnectAttempt = 0
    clearTimeout(reconnectTimer)
    client.subscribe(config.MQTT_TOPIC, {qos: config.MQTT_QOS as 0 | 1}, (error, granted) => {
      if (error || !granted?.length || granted.some((g) => g.qos > 1)) {
        console.error('MQTT subscription rejected')
        subscribed = false
        set('offline')
        return
      }
      subscribed = true
      set('connected')
    })
  })
  client.on('close', () => {
    subscribed = false
    clearTimeout(reconnectTimer)
    scheduleReconnect()
  })
  client.on('offline', () => {
    subscribed = false
    set('offline')
  })
  client.on('error', () => console.error('MQTT connection error'))
  client.on('message', (topic, bytes, packet) => {
    const result = parseMessageDetailed(topic, bytes)
    if (isRejection(result)) {
      noteRejected(result.reason)
      return
    }
    if (queue.length >= MAX_QUEUE) {
      noteDroppedQueue()
      return
    }
    queue.push({m: result, now: Date.now(), retained: Boolean(packet.retain)})
    noteQueued(queue.length)
    if (queue.length >= FLUSH_MIN_ITEMS) flush()
  })

  const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS)

  async function stop() {
    stopping = true
    clearTimeout(reconnectTimer)
    clearInterval(flushTimer)
    flush()
    await client.endAsync(true)
  }

  return {state: () => connection, details, stop}
}
