import {expect, test} from 'bun:test'
import {createSnapshotCache, snapshotDelta} from '../backend/snapshotCache'
import {applySnapshotDelta, SNAPSHOT_VERSION} from '../src/shared/api'
import type {Snapshot} from '../src/shared/types'

const fixture = (generatedAt: number): Snapshot => ({
  version: SNAPSHOT_VERSION,
  site: {name: 'Fixture', lat: 57, lon: 14, radiusKm: 50},
  source: 'connected',
  nodes: [],
  observers: [],
  recent: [],
  links: [],
  packets: [],
  siteStats: {nodes: 0, liveObservers: 0, receptionsPerMinute: 0},
  receptionsPerMinute: 0,
  lastPacket: null,
  generatedAt,
})

test('snapshot cache shares serialized data and refreshes after expiry', () => {
  let now = 1000
  let reads = 0
  const cache = createSnapshotCache(
    () => {
      reads++
      return fixture(now)
    },
    () => now,
  )
  expect(cache.get()).toBe(cache.get())
  expect(reads).toBe(1)
  now += 1000
  expect(cache.get().snapshot.generatedAt).toBe(now)
  expect(reads).toBe(2)
})

test('delta changes only relevant sections and rejects missing generations', () => {
  const previous = fixture(1000)
  const next = {...fixture(2000), receptionsPerMinute: 12}
  const delta = snapshotDelta(previous, next)
  expect(delta.changes).toEqual({receptionsPerMinute: 12})
  expect(applySnapshotDelta(previous, delta)).toEqual(next)
  expect(applySnapshotDelta(fixture(900), delta)).toBeNull()
  expect(applySnapshotDelta(undefined, delta)).toBeNull()
  expect(applySnapshotDelta(next, delta)).toBeNull()
})

test('quality edges round-trip as a separate optional snapshot section', () => {
  const previous = fixture(1000)
  const next: Snapshot = {
    ...fixture(2000),
    qualityLinks: [
      {
        id: 'quality:a>b',
        from: 'a',
        to: 'b',
        time: 1000,
        confidence: 'inferred',
        quality: {
          snr: 0,
          rssi: null,
          samples: 2,
          lastSeen: 1000,
          source: 'receptions',
          direction: 'directed',
        },
        persistent: true,
        trafficAt: null,
      },
    ],
  }
  expect(applySnapshotDelta(previous, snapshotDelta(previous, next))).toEqual(next)
})

test('traffic batches round-trip independently of static links', () => {
  const previous = {...fixture(1000), trafficEvents: []}
  const next: Snapshot = {
    ...fixture(2000),
    trafficEvents: [
      {id: 'packet:a', from: 'a', to: 'b', heardAt: 1000, payloadType: 4, confidence: 'inferred'},
      {id: 'packet:b', from: 'a', to: 'b', heardAt: 1100, payloadType: 2, confidence: 'inferred'},
    ],
  }
  const delta = snapshotDelta(previous, next)
  expect(delta.changes.links).toBeUndefined()
  expect(applySnapshotDelta(previous, delta)).toEqual(next)
  const expired = {...fixture(20000), trafficEvents: []}
  expect(applySnapshotDelta(next, snapshotDelta(next, expired))).toEqual(expired)
})
