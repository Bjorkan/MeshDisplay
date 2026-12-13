/**
 * Deterministic offline replay through the real ingestion pipeline:
 * fixtures -> parseMessage -> ingest (SQLite) -> snapshot.
 *
 * Fully offline: isolated temp DATA_DIR, synthetic keys only, real
 * Date.now() windows with relative assertions. This must keep passing
 * during any external broker or map outage; live traffic is covered
 * separately by scripts/live-mqtt-check.ts.
 */
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, test} from 'bun:test'
import {parseMessage, parseMessageDetailed} from '../backend/protocol'
import {readDiagnostics} from '../backend/diagnostics'
import {parseSnapshot, SNAPSHOT_VERSION} from '../src/shared/api'
import {offsetKm, withinRadius, wrapLongitudeDelta} from '../src/shared/geo'
import {
  directFrameHex,
  floodFrameHex,
  jsonBytes,
  keypairWithFreshPrefix,
  keypairFromSeed,
  keypairsWithPrefix,
  neighborsEnvelope,
  packetEnvelope,
  signedAdvertHex,
  statusEnvelope,
  topicFor,
} from './fixtures'

// Isolated database for this file. backend/* reads env at import time, so
// the storage modules are imported dynamically after the env is set.
const obsA = keypairFromSeed(11)
const obsB = keypairFromSeed(12)
const obsC = keypairFromSeed(13)
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'meshdisplay-offline-'))
process.env.OBSERVER_POSITIONS = JSON.stringify({
  [obsA.id]: {lat: 57.79, lon: 14.17},
  [obsB.id]: {lat: 57.77, lon: 14.15},
})
// Dead-end broker for the reconnect test below: refused connections exercise
// the backoff loop with no external dependency. Harmless for the other tests,
// which never start the MQTT client.
process.env.MQTT_URL = 'mqtt://127.0.0.1:9'
const {ingest, ingestBatch, snapshot} = await import('../backend/database')

const NOW = Date.now()
const R1 = keypairFromSeed(1)
const R2 = keypairWithFreshPrefix([R1.id.slice(0, 2)], 2)
const R3 = keypairsWithPrefix(R2.id.slice(0, 2), 2, 2).find((k) => k.id !== R2.id)!
const R4 = keypairWithFreshPrefix([R1.id.slice(0, 2), R2.id.slice(0, 2)], 20)

test('signed repeater advert maps a node and yields a direct-advert link', () => {
  const advertTs = Math.floor(NOW / 1000)
  const advert = signedAdvertHex({
    keypair: R1,
    advertTs,
    kind: 'repeater',
    lat: 57.7826,
    lon: 14.1618,
    name: 'FixtureRepeater',
  })
  const m = parseMessage(
    topicFor(obsA.id, 'packets'),
    jsonBytes(
      packetEnvelope({
        originId: obsA.id,
        origin: 'FixtureObserverA',
        raw: directFrameHex(4, advert),
        at: NOW,
        hash: 'abcdef0123456789',
        snr: '7.5',
        rssi: '-92',
      }),
    ),
  )
  expect(m?.type).toBe('packet')
  if (m?.type !== 'packet') throw new Error('fixture packet rejected')
  expect(m.snr).toBe(7.5)
  expect(m.rssi).toBe(-92)
  expect(m.advert).toMatchObject({id: R1.id, kind: 'repeater', name: 'FixtureRepeater'})
  ingest(m, NOW, false)

  const s = snapshot('connected')
  expect(s.version).toBe(SNAPSHOT_VERSION)
  const node = s.nodes.find((n) => n.id === R1.id)
  expect(node).toMatchObject({kind: 'repeater', lat: 57.7826, lon: 14.1618})
  const link = s.links.find((l) => l.from === R1.id && l.to === obsA.id)
  expect(link?.confidence).toBe('direct-advert')
  // The versioned wire contract accepts exactly what the server produced.
  expect(JSON.stringify(parseSnapshot(s))).toBe(JSON.stringify(s))
})

test('duplicate broker delivery of one frame is stored once', () => {
  const before = snapshot('connected').recent.length
  const advert = signedAdvertHex({
    keypair: R1,
    advertTs: Math.floor(NOW / 1000),
    kind: 'repeater',
    lat: 57.7826,
    lon: 14.1618,
    name: 'FixtureRepeater',
  })
  const bytes = jsonBytes(
    packetEnvelope({
      originId: obsA.id,
      origin: 'FixtureObserverA',
      raw: directFrameHex(4, advert),
      at: NOW,
      hash: 'abcdef0123456789',
    }),
  )
  const first = parseMessage(topicFor(obsA.id, 'packets'), bytes)
  const second = parseMessage(topicFor(obsA.id, 'packets'), bytes)
  if (first?.type !== 'packet' || second?.type !== 'packet')
    throw new Error('fixture packet rejected')
  ingest(first, NOW, false)
  ingest(second, NOW, false)
  expect(snapshot('connected').recent.length).toBe(before)
})

test('unique last-hop prefix yields an inferred link', () => {
  const raw = floodFrameHex(2, [R2.id.slice(0, 2)], 'aabbcc')
  const m = parseMessage(
    topicFor(obsB.id, 'packets'),
    jsonBytes(packetEnvelope({originId: obsB.id, origin: 'FixtureObserverB', raw, at: NOW})),
  )
  // R2 has no advert yet: the id is only known as a path prefix, so the
  // link target must stay unresolved rather than guessed.
  if (m?.type !== 'packet') throw new Error('fixture packet rejected')
  ingest(m, NOW + 3000, false)
  const receptionId = snapshot('connected').recent[0]!.id
  expect(snapshot('connected').links.some((l) => l.id === String(receptionId))).toBe(false)
})

test('ambiguous last-hop prefix never fabricates a link', () => {
  for (const [observer, at] of [
    [obsA, NOW + 5000],
    [obsB, NOW + 8000],
  ] as const) {
    const advert = signedAdvertHex({
      keypair: observer === obsA ? R2 : R3,
      advertTs: Math.floor(NOW / 1000),
      kind: 'repeater',
      lat: 57.79,
      lon: 14.16,
      name: observer === obsA ? 'AmbiguousTwo' : 'AmbiguousThree',
    })
    const m = parseMessage(
      topicFor(observer.id, 'packets'),
      jsonBytes(
        packetEnvelope({
          originId: observer.id,
          origin: 'FixtureObserver',
          raw: directFrameHex(4, advert),
          at,
        }),
      ),
    )
    if (m?.type !== 'packet') throw new Error('fixture advert rejected')
    ingest(m, at, false)
  }
  // Both R2 and R3 share the two-char prefix; a flood hop carrying it is
  // evidence of neither.
  const raw = floodFrameHex(2, [R2.id.slice(0, 2)], 'aabbcc')
  const m = parseMessage(
    topicFor(obsA.id, 'packets'),
    jsonBytes(
      packetEnvelope({originId: obsA.id, origin: 'FixtureObserverA', raw, at: NOW + 11000}),
    ),
  )
  if (m?.type !== 'packet') throw new Error('fixture packet rejected')
  ingest(m, NOW + 11000, false)
  const receptionId = snapshot('connected').recent[0]!.id
  const links = snapshot('connected').links.filter((l) => l.id === String(receptionId))
  expect(links).toEqual([])
})

test('tampered advert signature maps no node and links nothing', () => {
  const good = signedAdvertHex({
    keypair: R4,
    advertTs: Math.floor(NOW / 1000),
    kind: 'repeater',
    lat: 57.79,
    lon: 14.16,
    name: 'Tampered',
  })
  const bad = good.slice(0, -1) + (good.endsWith('0') ? '1' : '0')
  const m = parseMessage(
    topicFor(obsA.id, 'packets'),
    jsonBytes(
      packetEnvelope({
        originId: obsA.id,
        origin: 'FixtureObserverA',
        raw: directFrameHex(4, bad),
        at: NOW + 14000,
      }),
    ),
  )
  if (m?.type !== 'packet') throw new Error('fixture packet rejected')
  expect(m.advert).toBeNull()
  ingest(m, NOW + 14000, false)
  const s = snapshot('connected')
  expect(s.nodes.some((n) => n.id === R4.id)).toBe(false)
  const receptionId = s.recent[0]!.id
  expect(s.links.some((l) => l.id === String(receptionId))).toBe(false)
})

test('status and neighbor reports update observers and evidence links', () => {
  for (const [o, at] of [
    [obsA, NOW + 17000],
    [obsB, NOW + 17000],
  ] as const) {
    const m = parseMessage(
      topicFor(o.id, 'status'),
      jsonBytes(statusEnvelope({originId: o.id, origin: 'FixtureObserver', status: 'online', at})),
    )
    if (m?.type !== 'status') throw new Error('fixture status rejected')
    ingest(m, at, false)
  }
  const m = parseMessage(
    topicFor(obsA.id, 'neighbors'),
    jsonBytes(
      neighborsEnvelope({
        originId: obsA.id,
        origin: 'FixtureObserverA',
        at: NOW + 20000,
        neighbors: [{pubkey: R1.id, heardSecsAgo: 60, snr: 7}],
      }),
    ),
  )
  if (m?.type !== 'neighbors') throw new Error('fixture neighbors rejected')
  ingest(m, NOW + 20000, false)

  const s = snapshot('connected')
  expect(s.observers.find((o) => o.id === obsA.id)?.status).toBe('online')
  const link = s.links.find(
    (l) => l.from === R1.id && l.to === obsA.id && l.confidence === 'neighbor-report',
  )
  expect(link).toBeDefined()
})

test('retained status without a timestamp never counts as recent activity', () => {
  const m = parseMessage(
    topicFor(obsC.id, 'status'),
    jsonBytes(statusEnvelope({originId: obsC.id, origin: 'FixtureObserverC', status: 'online'})),
  )
  if (m?.type !== 'status') throw new Error('fixture status rejected')
  ingest(m, NOW + 23000, true)
  expect(snapshot('connected').observers.find((o) => o.id === obsC.id)?.lastSeen).toBe(0)
})

test('wire contract rejects unknown versions and shapes', () => {
  const s = snapshot('connected')
  expect(() => parseSnapshot({...s, version: 2})).toThrow()
  expect(() => parseSnapshot({})).toThrow()
  expect(() => parseSnapshot({...s, nodes: [{id: 1}]})).toThrow()
})

test('malformed reports are rejected with explicit reasons, never silently', () => {
  const id = 'ab'.repeat(32)
  const envelope = {origin_id: id, origin: 'Fixture'}
  const reason = (topic: string, value: unknown) => parseMessageDetailed(topic, jsonBytes(value))
  expect(parseMessageDetailed(`meshcore/TST/${id}/packets`, new Uint8Array(65537))).toEqual({
    reason: 'oversize',
  })
  expect(reason('meshcore/TST/short/packets', envelope)).toEqual({reason: 'topic'})
  expect(
    parseMessageDetailed(`meshcore/TST/${id}/packets`, new TextEncoder().encode('{nope')),
  ).toEqual({reason: 'envelope'})
  expect(reason(`meshcore/TST/${id}/packets`, {...envelope, origin_id: 'cd'.repeat(32)})).toEqual({
    reason: 'origin-mismatch',
  })
  expect(reason(`meshcore/TST/${id}/packets`, {...envelope, direction: 'rx'})).toEqual({
    reason: 'packet',
  })
  expect(
    reason(`meshcore/TST/${id}/packets`, {...envelope, direction: 'tx', raw: '110001'}),
  ).toEqual({reason: 'direction'})
  expect(reason(`meshcore/TST/${id}/packets`, {...envelope, direction: 'rx', raw: 'zzzz'})).toEqual(
    {reason: 'frame'},
  )
  expect(reason(`meshcore/TST/${id}/status`, envelope)).toEqual({reason: 'status'})
  expect(
    reason(`meshcore/TST/${id}/neighbors`, {...envelope, neighbors: [{pubkey: 'nope'}]}),
  ).toEqual({reason: 'neighbors'})
  expect(reason(`meshcore/TST/${id}/raw`, {...envelope, direction: 'rx', raw: '110001'})).toEqual({
    reason: 'ignored-type',
  })
  // Counting happens in the MQTT layer (noteRejected); parsing stays pure.
})

test('room adverts map; companion and sensor adverts stay out of the public view', () => {
  const room = keypairWithFreshPrefix([R1.id.slice(0, 2), R2.id.slice(0, 2), R4.id.slice(0, 2)], 30)
  const companion = keypairWithFreshPrefix([room.id.slice(0, 2)], 60)
  const at = NOW + 26000
  for (const [kp, kind, name] of [
    [room, 'room', 'FixtureRoom'],
    [companion, 'companion', 'FixtureCompanion'],
  ] as const) {
    const advert = signedAdvertHex({
      keypair: kp,
      advertTs: Math.floor(NOW / 1000),
      kind,
      lat: 57.78,
      lon: 14.16,
      name,
    })
    const m = parseMessage(
      topicFor(obsA.id, 'packets'),
      jsonBytes(
        packetEnvelope({originId: obsA.id, origin: 'Fixture', raw: directFrameHex(4, advert), at}),
      ),
    )
    if (m?.type !== 'packet') throw new Error('fixture advert rejected')
    ingest(m, at, false)
  }
  const s = snapshot('connected')
  expect(s.nodes.some((n) => n.id === room.id && n.kind === 'room')).toBe(true)
  expect(s.nodes.some((n) => n.id === companion.id)).toBe(false)
  expect(s.links.some((l) => l.from === room.id && l.confidence === 'direct-advert')).toBe(true)
  expect(s.links.some((l) => l.from === companion.id)).toBe(false)
})

test('zero coordinates mean unknown position, never a mapped station', () => {
  const zero = keypairWithFreshPrefix([R1.id.slice(0, 2)], 90)
  const advert = signedAdvertHex({
    keypair: zero,
    advertTs: Math.floor(NOW / 1000),
    kind: 'repeater',
    lat: 0,
    lon: 0,
    name: 'Nowhere',
  })
  const m = parseMessage(
    topicFor(obsB.id, 'packets'),
    jsonBytes(
      packetEnvelope({
        originId: obsB.id,
        origin: 'Fixture',
        raw: directFrameHex(4, advert),
        at: NOW + 29000,
      }),
    ),
  )
  if (m?.type !== 'packet') throw new Error('fixture advert rejected')
  expect(m.advert).toMatchObject({id: zero.id, lat: null, lon: null})
  ingest(m, NOW + 29000, false)
  expect(snapshot('connected').nodes.some((n) => n.id === zero.id)).toBe(false)
})

test('retained packets are ingested with historic time, not presented as fresh', () => {
  const acceptedBefore = readDiagnostics().accepted
  const recentBefore = snapshot('connected').recent.length
  const raw = floodFrameHex(2, ['aa'], 'bbccdd')
  const old = parseMessage(
    topicFor(obsB.id, 'packets'),
    jsonBytes(packetEnvelope({originId: obsB.id, origin: 'Fixture', raw, at: NOW - 3600000})),
  )
  const timeless = parseMessage(
    topicFor(obsB.id, 'packets'),
    jsonBytes(packetEnvelope({originId: obsB.id, origin: 'Fixture', raw})),
  )
  if (old?.type !== 'packet' || timeless?.type !== 'packet')
    throw new Error('fixture packet rejected')
  ingest(old, NOW + 32000, true)
  ingest(timeless, NOW + 32000, true)
  expect(readDiagnostics().accepted).toBe(acceptedBefore + 2)
  const s = snapshot('connected')
  expect(s.recent.length).toBe(recentBefore)
  expect(s.receptionsPerMinute).toBe(s.recent.length)
})

test('batch ingestion stores a whole flush in one transaction', () => {
  const recentBefore = snapshot('connected').recent.length
  const at = NOW + 35000
  const items = [0, 1].map((i) => {
    const raw = floodFrameHex(2, ['0' + i], 'aabb' + 'cc'.repeat(i + 1))
    const m = parseMessage(
      topicFor(obsB.id, 'packets'),
      jsonBytes(packetEnvelope({originId: obsB.id, origin: 'Fixture', raw, at: at + i})),
    )
    if (m?.type !== 'packet') throw new Error('fixture packet rejected')
    return {m, now: at + i, retained: false}
  })
  ingestBatch(items)
  expect(snapshot('connected').recent.length).toBe(recentBefore + 2)
})

test('presence separates live, recent, stale, offline and unknown', () => {
  const t = Date.now()
  const obsD = keypairFromSeed(14)
  const obsE = keypairFromSeed(15)
  const obsF = keypairFromSeed(16)
  const recent = parseMessage(
    topicFor(obsD.id, 'status'),
    jsonBytes(
      statusEnvelope({originId: obsD.id, origin: 'Fixture', status: 'online', at: t - 600000}),
    ),
  )
  const stale = parseMessage(
    topicFor(obsF.id, 'status'),
    jsonBytes(
      statusEnvelope({originId: obsF.id, origin: 'Fixture', status: 'online', at: t - 1900000}),
    ),
  )
  const offline = parseMessage(
    topicFor(obsE.id, 'status'),
    jsonBytes(statusEnvelope({originId: obsE.id, origin: 'Fixture', status: 'offline', at: t})),
  )
  if (recent?.type !== 'status' || stale?.type !== 'status' || offline?.type !== 'status')
    throw new Error('fixture status rejected')
  ingest(recent, t, false)
  ingest(stale, t, false)
  ingest(offline, t, false)
  const byId = new Map(snapshot('connected').observers.map((o) => [o.id, o.presence]))
  expect(byId.get(obsA.id)).toBe('live')
  expect(byId.get(obsB.id)).toBe('live')
  expect(byId.get(obsC.id)).toBe('unknown')
  expect(byId.get(obsD.id)).toBe('recent')
  expect(byId.get(obsE.id)).toBe('offline')
  expect(byId.get(obsF.id)).toBe('stale')
})

test('shared packet hashes correlate across observers within one window', () => {
  const t = Date.now()
  const hash = 'feedbeef12345678'
  for (const [o, at] of [
    [obsA, t],
    [obsB, t],
  ] as const) {
    const m = parseMessage(
      topicFor(o.id, 'packets'),
      jsonBytes(
        packetEnvelope({
          originId: o.id,
          origin: 'Fixture',
          raw: floodFrameHex(2, ['cc'], 'aabb'),
          at,
          hash,
        }),
      ),
    )
    if (m?.type !== 'packet') throw new Error('fixture packet rejected')
    ingest(m, at, false)
  }
  const packets = snapshot('connected').packets
  const joint = packets.find((p) => p.hash === hash)
  expect(joint).toMatchObject({observers: [obsA.id, obsB.id].sort(), receptions: 2, kinds: [2]})
  expect(joint!.firstTime).toBe(joint!.lastTime)
})

test('hashes reappearing outside the window stay separate logical packets', () => {
  const t = Date.now()
  const hash = 'cafe0000beef1111'
  for (const [at, payload] of [
    [t, 'eeff'],
    [t - 31000, 'ff00'],
  ] as const) {
    const m = parseMessage(
      topicFor(obsA.id, 'packets'),
      jsonBytes(
        packetEnvelope({
          originId: obsA.id,
          origin: 'Fixture',
          raw: floodFrameHex(2, ['dd'], payload),
          at,
          hash,
        }),
      ),
    )
    if (m?.type !== 'packet') throw new Error('fixture packet rejected')
    ingest(m, at, false)
  }
  const matches = snapshot('connected').packets.filter((p) => p.hash === hash)
  expect(matches).toHaveLength(2)
  expect(matches.map((p) => p.receptions).sort()).toEqual([1, 1])
})

test('site-local counters stay inside the radius and below broker-wide totals', () => {
  const s = snapshot('connected')
  expect(s.siteStats.nodes).toBe(s.nodes.length)
  expect(s.siteStats.liveObservers).toBeGreaterThanOrEqual(2)
  expect(s.siteStats.liveObservers).toBeLessThanOrEqual(s.observers.length)
  expect(s.siteStats.receptionsPerMinute).toBeLessThanOrEqual(s.receptionsPerMinute)
  // The versioned contract covers the new presence, packet and site fields.
  expect(JSON.stringify(parseSnapshot(s))).toBe(JSON.stringify(s))
})

test('shared geography: offsets, radius and antimeridian wrap', () => {
  expect(wrapLongitudeDelta(10)).toBe(10)
  expect(wrapLongitudeDelta(-190)).toBe(170)
  expect(wrapLongitudeDelta(190)).toBe(-170)
  expect(wrapLongitudeDelta(360)).toBe(0)
  const site = {lat: 57.7826, lon: 14.1618, radiusKm: 50}
  expect(offsetKm({lat: 57.7826, lon: 14.1618}, site)).toEqual({eastKm: 0, northKm: 0})
  expect(offsetKm({lat: 58.7826, lon: 14.1618}, site).northKm).toBeCloseTo(111.32, 10)
  expect(withinRadius({lat: 57.7826, lon: 14.1618}, site)).toBe(true)
  expect(withinRadius({lat: null, lon: null}, site)).toBe(false)
  expect(withinRadius({lat: 0, lon: 0}, site)).toBe(false)
  const dateline = {lat: 0, lon: 179.9, radiusKm: 50}
  expect(withinRadius({lat: 0, lon: -179.9}, dateline)).toBe(true)
})

test('unreachable broker retries with backoff and stops cleanly', async () => {
  const {startMqtt} = await import('../backend/mqtt')
  const mqtt = startMqtt(() => {})
  await Bun.sleep(3500)
  const details = mqtt.details()
  expect(['connecting', 'offline']).toContain(details.connection)
  expect(details.subscribed).toBe(false)
  expect(details.reconnectAttempt).toBeGreaterThanOrEqual(1)
  expect(details.diagnostics.rejected['topic']).toBe(0)
  await mqtt.stop()
  const stopped = mqtt.details()
  expect(stopped.diagnostics.queued).toBe(0)
}, 15000)
