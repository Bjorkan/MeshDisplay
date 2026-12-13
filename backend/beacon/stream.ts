import {
  beaconNodeUpdateSchema,
  beaconObserverStatusSchema,
  beaconPacketObservationSchema,
  type BeaconNodeUpdate,
  type BeaconObserverStatus,
  type BeaconPacketObservation,
} from './types'
import {noteRejected} from '../diagnostics'

const BASE_RECONNECT_MS = 1000
const MAX_RECONNECT_MS = 60000
const PING_INTERVAL_MS = 30000

export type StreamHandlers = {
  onPacketObservation: (obs: BeaconPacketObservation) => void
  onObserverStatus: (status: BeaconObserverStatus) => void
  onNodeUpdate: (node: BeaconNodeUpdate) => void
  onStateChange: () => void
}

export type StreamDetails = {
  connection: 'connecting' | 'connected' | 'offline'
  subscribed: boolean
  reconnectAttempt: number
  lastEventAt: number | null
}

function wsUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws') + '/ws'
}

/**
 * Live Beacon event stream. HELLO → configure (resolved paths + observer
 * keys) → subscribe (site IATAs, packet/observer/node events) → ping every
 * 30 s. Drops and malformed events are counted, never thrown; reconnect uses
 * exponential backoff with jitter and resubscribes from scratch.
 */
export function startBeaconStream(
  baseUrl: string,
  iatas: string[],
  handlers: StreamHandlers,
  wsFactory?: (url: string) => WebSocket,
): {
  state: () => StreamDetails['connection']
  details: () => StreamDetails
  stop: () => Promise<void>
} {
  let connection: StreamDetails['connection'] = 'connecting'
  let subscribed = false
  let reconnectAttempt = 0
  let lastEventAt: number | null = null
  let stopping = false
  let socket: WebSocket | undefined
  let pingTimer: ReturnType<typeof setInterval> | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined

  const set = (v: StreamDetails['connection']) => {
    if (connection !== v) {
      connection = v
      handlers.onStateChange()
    }
  }
  const details = (): StreamDetails => ({connection, subscribed, reconnectAttempt, lastEventAt})
  const openSocket = wsFactory ?? ((url: string) => new WebSocket(url))

  function scheduleReconnect() {
    if (stopping) return
    reconnectAttempt += 1
    const backoff = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * 2 ** (reconnectAttempt - 1))
    const delay = Math.min(MAX_RECONNECT_MS, backoff * (0.75 + Math.random() * 0.5))
    set('offline')
    reconnectTimer = setTimeout(() => {
      if (stopping) return
      set('connecting')
      connect()
    }, delay)
  }

  function send(obj: unknown) {
    try {
      socket?.send(JSON.stringify(obj))
    } catch {
      // Send failures surface as close/error; no separate handling needed.
    }
  }

  function handleEvent(event: string, data: unknown) {
    lastEventAt = Date.now()
    try {
      if (event === 'packetObservation') {
        handlers.onPacketObservation(beaconPacketObservationSchema.parse(data))
      } else if (event === 'observerStatus') {
        handlers.onObserverStatus(beaconObserverStatusSchema.parse(data))
      } else if (event === 'nodeUpdate') {
        handlers.onNodeUpdate(beaconNodeUpdateSchema.parse(data))
      }
      // Unknown event types are ignored: the protocol may grow.
    } catch {
      noteRejected('schema')
    }
  }

  function connect() {
    clearTimeout(reconnectTimer)
    let ws: WebSocket
    try {
      ws = openSocket(wsUrl(baseUrl))
    } catch {
      scheduleReconnect()
      return
    }
    socket = ws
    const onOpen = () => {
      if (socket !== ws || stopping) return
      send({v: 1, type: 'configure', id: 'cfg-1', resolvePath: true, includeObserverKey: true})
      send({
        v: 1,
        type: 'subscribe',
        id: 'sub-1',
        scope: {
          ...(iatas.length ? {iatas} : {}),
          events: ['packetObservation', 'observerStatus', 'nodeUpdate'],
        },
      })
      clearInterval(pingTimer)
      pingTimer = setInterval(() => send({v: 1, type: 'ping', id: 'ping-1'}), PING_INTERVAL_MS)
    }
    const onMessage = (e: MessageEvent) => {
      if (socket !== ws || stopping) return
      if (String(e.data).length > 2 * 1024 * 1024) {
        noteRejected('too-large')
        ws.close()
        return
      }
      let msg: {type?: string; event?: string; data?: unknown} | null
      try {
        msg = JSON.parse(String(e.data)) as {type?: string; event?: string; data?: unknown}
      } catch {
        noteRejected('schema')
        return
      }
      if (!msg || typeof msg !== 'object') {
        noteRejected('schema')
        return
      }
      clearTimeout(watchdog)
      watchdog = setTimeout(() => ws.close(), 75000)
      if (msg.type === 'subscribed') {
        reconnectAttempt = 0
        subscribed = true
        set('connected')
        return
      }
      if (msg.type === 'event' && typeof msg.event === 'string') {
        handleEvent(msg.event, msg.data)
        return
      }
      // hello/pong/lagged and future types need no action.
    }
    const onDown = () => {
      if (socket !== ws) return
      socket = undefined
      subscribed = false
      clearInterval(pingTimer)
      clearTimeout(watchdog)
      try {
        ws.close()
      } catch {
        // Already disconnected.
      }
      scheduleReconnect()
    }
    watchdog = setTimeout(() => ws.close(), 20000)
    ws.addEventListener('open', onOpen)
    ws.addEventListener('message', onMessage as (e: Event) => void)
    ws.addEventListener('close', onDown)
    ws.addEventListener('error', onDown)
  }

  connect()

  async function stop() {
    stopping = true
    clearTimeout(reconnectTimer)
    clearInterval(pingTimer)
    clearTimeout(watchdog)
    try {
      socket?.close()
    } catch {
      // Already gone.
    }
  }

  return {state: () => connection, details, stop}
}
