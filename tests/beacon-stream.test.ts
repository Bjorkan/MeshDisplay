import {expect, test} from 'bun:test'
import {readDiagnostics} from '../backend/diagnostics'
import {startBeaconStream} from '../backend/beacon/stream'

/** In-process fake Beacon WS server speaking the documented protocol. */
function fakeBeacon() {
  const received: unknown[][] = []
  let hellos = 0
  const sockets = new Set<{close(): void; send(s: string): void}>()
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, server) {
      if (server.upgrade(req)) return
      return new Response('expected websocket', {status: 426})
    },
    websocket: {
      open(ws) {
        sockets.add(ws as unknown as {close(): void; send(s: string): void})
        hellos++
        ws.send(
          JSON.stringify({v: 1, type: 'hello', serverTime: Date.now(), connectionId: 'test-conn'}),
        )
      },
      message(ws, message) {
        const msg = JSON.parse(String(message)) as {type: string}
        received.push([msg.type, JSON.parse(String(message))])
        if (msg.type === 'subscribe') {
          ws.send(JSON.stringify({v: 1, type: 'subscribed', id: 's1', subscriptionId: 'sub-1'}))
        }
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({v: 1, type: 'pong', id: 'ping-1'}))
        }
      },
      close(ws) {
        sockets.delete(ws)
      },
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    received,
    hellos: () => hellos,
    broadcast(obj: unknown) {
      for (const ws of sockets) ws.send(JSON.stringify(obj))
    },
    broadcastRaw(s: string) {
      for (const ws of sockets) ws.send(s)
    },
    dropAll() {
      for (const ws of [...sockets]) {
        try {
          ws.close()
        } catch {
          // Already gone.
        }
      }
    },
    async stop() {
      await server.stop(true)
    },
  }
}

const packetEvent = {
  type: 'event',
  event: 'packetObservation',
  data: {
    packetHash: 'aaaaaaaaaaaaaaaa',
    packet: {
      payloadType: 5,
      payloadTypeName: 'GRP_TXT',
      routeType: 1,
      routeTypeName: 'FLOOD',
      isFirstObservation: true,
      observationCount: 1,
    },
    observation: {
      observerId: 'observer-uuid-1',
      iata: 'JKG',
      heardAt: Date.now(),
      rssi: -90,
      snr: 5,
      pathBytes: 'aabb',
      pathLength: {raw: '42', hashSize: 2, hopCount: 2},
    },
  },
}

async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await Bun.sleep(50)
  }
}

test('stream subscribes, pings and dispatches typed events', async () => {
  const fake = fakeBeacon()
  const seen: string[] = []
  let packets = 0
  const rejectedBefore = readDiagnostics().rejected.schema
  const stream = startBeaconStream(fake.url, ['JKG'], {
    onPacketObservation: (e) => {
      packets++
      seen.push(e.packetHash)
    },
    onObserverStatus: () => {},
    onNodeUpdate: () => {},
    onStateChange: () => {},
  })
  try {
    await until(() => stream.details().connection === 'connected')
    expect(stream.details().subscribed).toBe(true)
    const sub = fake.received.find(([t]) => t === 'subscribe') as unknown as [
      string,
      {scope: {iatas: string[]; events: string[]}},
    ]
    expect(sub[1].scope.iatas).toEqual(['JKG'])
    expect(sub[1].scope.events).toEqual(['packetObservation', 'observerStatus', 'nodeUpdate'])
    fake.broadcast(packetEvent)
    fake.broadcastRaw('not-json{{{')
    fake.broadcast({type: 'event', event: 'somethingNew', data: {}})
    await until(() => packets >= 1)
    expect(seen).toEqual(['aaaaaaaaaaaaaaaa'])
    // Malformed JSON counted, unknown event types ignored silently.
    await until(() => readDiagnostics().rejected.schema > rejectedBefore)
    const pings = fake.received.filter(([t]) => t === 'ping')
    expect(pings.length).toBe(0) // 30 s ping interval; not due yet
  } finally {
    await stream.stop()
    await fake.stop()
  }
}, 15000)

test('stream reconnects after a drop and resubscribes', async () => {
  const fake = fakeBeacon()
  const stream = startBeaconStream(fake.url, [], {
    onPacketObservation: () => {},
    onObserverStatus: () => {},
    onNodeUpdate: () => {},
    onStateChange: () => {},
  })
  try {
    await until(() => stream.details().connection === 'connected')
    expect(fake.hellos()).toBe(1)
    fake.dropAll()
    await until(() => stream.details().connection !== 'connected')
    await until(() => fake.hellos() >= 2, 8000)
    await until(() => stream.details().connection === 'connected', 8000)
    const subs = fake.received.filter(([t]) => t === 'subscribe')
    expect(subs.length).toBeGreaterThanOrEqual(2)
  } finally {
    await stream.stop()
    await fake.stop()
  }
}, 20000)
