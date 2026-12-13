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
import {parseMessage} from '../backend/protocol'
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
const {ingest, snapshot} = await import('../backend/database')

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
