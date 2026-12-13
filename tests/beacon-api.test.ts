import {expect, test} from 'bun:test'
import {BeaconHttpError, createBeaconClient} from '../backend/beacon/client'
import type {BeaconNode, BeaconObserver} from '../backend/beacon/types'

const node = (i: number, lastSeen: number): BeaconNode => ({
  id: `00000000-0000-4000-8000-0000000000${i.toString().padStart(2, '0')}`,
  publicKey: i.toString(16).padStart(64, '0'),
  name: `Node${i}`,
  nodeType: 2,
  nodeTypeName: 'repeater',
  lat: 57.7,
  lng: 14.1,
  lastSeen,
  lastAdvertAt: lastSeen,
  firstSeen: lastSeen - 1000,
  iatas: [{iata: 'JKG', lastHeard: lastSeen}],
  isObserver: false,
  knownNeighborCount: 0,
  stale: false,
})

const observer = (i: number): BeaconObserver => ({
  id: `10000000-0000-4000-8000-0000000000${i.toString().padStart(2, '0')}`,
  publicKey: 'f' + i.toString(16).padStart(63, '0'),
  displayName: `Obs${i}`,
  iata: 'JKG',
  status: 'online',
  lastSeen: Date.now(),
})

function stubFetch(
  routes: Record<string, {status: number; body: unknown; headers?: Record<string, string>}>,
) {
  const calls: string[] = []
  const fetchFn = async (url: string) => {
    calls.push(url)
    const route = routes[url]
    if (!route) return new Response('missing', {status: 404})
    return new Response(JSON.stringify(route.body), {status: route.status, headers: route.headers})
  }
  return {fetchFn, calls}
}

const BASE = 'https://beacon.example'

test('node pagination follows cursors and stops', async () => {
  const page1 = {items: [node(1, 100), node(2, 99)], hasMore: true, nextPageCursor: 'c1'}
  const page2 = {items: [node(3, 98)], hasMore: false}
  const {fetchFn, calls} = stubFetch({
    [`${BASE}/api/v1/nodes?limit=500`]: {status: 200, body: page1},
    [`${BASE}/api/v1/nodes?limit=500&pageCursor=c1`]: {status: 200, body: page2},
  })
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, fetchFn})
  const nodes = await client.collectNodes({})
  expect(nodes).toHaveLength(3)
  expect(nodes.map((n) => n.name)).toEqual(['Node1', 'Node2', 'Node3'])
  expect(calls).toHaveLength(2)
})

test('backfill passes the observation cursor and iata filter', async () => {
  const item = {
    packetHash: 'ab'.repeat(8),
    payloadType: 4,
    payloadTypeName: 'advert',
    routeType: 1,
    routeTypeName: 'FLOOD',
    firstHeardAt: 1,
    lastHeardAt: 2,
    observationCount: 3,
  }
  const {fetchFn} = stubFetch({
    [`${BASE}/api/v1/packets/backfill?afterObservationId=4242&iatas=JKG&limit=100`]: {
      status: 200,
      body: [item],
    },
  })
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, fetchFn})
  const res = await client.backfill(4242, {iatas: 'JKG'})
  expect(res).toHaveLength(1)
  expect(res[0]!.packetHash).toBe('ab'.repeat(8))
})

test('http errors carry status, 429 carries retry-after', async () => {
  const {fetchFn} = stubFetch({
    [`${BASE}/api/v1/info`]: {
      status: 429,
      body: {error: {code: 'rate_limited'}},
      headers: {'Retry-After': '7'},
    },
  })
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, fetchFn})
  const err = await client.getInfo().catch((e) => e)
  expect(err).toBeInstanceOf(BeaconHttpError)
  expect((err as BeaconHttpError).status).toBe(429)
  expect((err as BeaconHttpError).retryAfterSec).toBe(7)
})

test('oversized bodies are rejected before buffering', async () => {
  const big = 'x'.repeat(100)
  const {fetchFn} = stubFetch({
    [`${BASE}/api/v1/info`]: {status: 200, body: {serverVersion: 'x', big}},
  })
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, maxBodyBytes: 10, fetchFn})
  await expect(client.getInfo()).rejects.toThrow('exceeded 10 bytes')
})

test('concurrent identical requests share one upstream fetch', async () => {
  let calls = 0
  const fetchFn = async () => {
    calls++
    await Bun.sleep(20)
    return new Response(JSON.stringify({serverVersion: '2.3.4'}), {status: 200})
  }
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, fetchFn})
  const [a, b] = await Promise.all([client.getInfo(), client.getInfo()])
  expect(a.serverVersion).toBe('2.3.4')
  expect(b.serverVersion).toBe('2.3.4')
  expect(calls).toBe(1)
})

test('observers and neighbors endpoints parse', async () => {
  const {fetchFn} = stubFetch({
    [`${BASE}/api/v1/observers?limit=200`]: {
      status: 200,
      body: {items: [observer(1)], hasMore: false},
    },
    [`${BASE}/api/v1/nodes/abc123/neighbors?limit=200`]: {
      status: 200,
      body: [
        {
          id: 'n1',
          publicKey: '00'.repeat(32),
          name: 'Peer',
          nodeType: 2,
          nodeTypeName: 'repeater',
          lastSeen: 5,
          snr: 7.5,
        },
      ],
    },
  })
  const client = createBeaconClient({baseUrl: BASE, timeoutMs: 5000, fetchFn})
  expect((await client.collectObservers({}))[0]!.displayName).toBe('Obs1')
  expect((await client.getNodeNeighbors('abc123'))[0]).toMatchObject({name: 'Peer', snr: 7.5})
})
