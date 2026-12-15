import {expect, test} from 'bun:test'
import {
  HighlightProvider,
  chooseHighlightCandidates,
  preferBeaconHighlights,
} from '../backend/beacon/highlightProvider'
import type {BeaconPacketSummary} from '../backend/beacon/types'
import type {PacketHighlight} from '../src/shared/types'

const now = 100000000
const summary = (i: number): BeaconPacketSummary => ({
  packetHash: i.toString(16).padStart(16, '0'),
  payloadType: 4,
  payloadTypeName: 'advert',
  routeType: 1,
  routeTypeName: 'flood',
  firstHeardAt: now - 60000,
  lastHeardAt: now - 60000 + i,
  observationCount: i,
  latestObserver: {id: 'observer', pathLength: {raw: '', hashSize: 2, hopCount: 30 - i}},
})
test('candidate list is bounded, deduplicated and uses both reception and hop rankings', () => {
  const packets = Array.from({length: 30}, (_, i) => summary(i))
  const chosen = chooseHighlightCandidates([...packets, packets[0]])
  expect(chosen).toHaveLength(12)
  expect(chosen.map((p) => p.packetHash)).toContain(packets[0].packetHash)
  expect(chosen.map((p) => p.packetHash)).toContain(packets[29].packetHash)
  expect(new Set(chosen.map((p) => p.packetHash)).size).toBe(12)
})
test('provider samples all four time slices, calls bounded details, caches and avoids unscoped queries', async () => {
  const provider = new HighlightProvider()
  const windows: {since?: number; until?: number}[] = []
  let details = 0
  const client = {
    listTopNodes: async () => ({items: [{publicKey: 'a'.repeat(64), observationCount: 42}]}),
    listTopObservers: async () => ({items: [{observerId: 'observer', observationCount: 8}]}),
    listPackets: async (opts: {since?: number; until?: number}) => {
      windows.push(opts)
      return {items: [summary(windows.length)], hasMore: true}
    },
    getPacketDetail: async (hash: string) => {
      details++
      return {
        packetHash: hash,
        firstHeardAt: now - 60000,
        lastHeardAt: now - 60000,
        observationCount: 1,
        observations: [],
      }
    },
  }
  const args = [client, 'JKG', () => [], () => null, () => 'b'.repeat(64)] as const
  expect(
    await provider.step(
      client,
      '',
      () => [],
      () => null,
      () => null,
      now,
    ),
  ).toBe(false)
  for (let i = 0; i < 20; i++) await provider.step(...args, now + i * 5000)
  expect(windows).toHaveLength(4)
  expect(windows[0].until).toBe(now)
  expect(windows[3].since).toBe(now - 86400000)
  expect(details).toBe(4)
  expect(provider.get(now + 100000)?.subjects).toHaveLength(2)
  expect(provider.get(now + 1800001)).toBeUndefined()
  provider.clear()
  expect(provider.get(now)).toBeUndefined()
})
test('Beacon wins per category; missing categories use explicitly marked SQLite fallback', () => {
  const item: PacketHighlight = {
    kind: 'distance',
    packetRef: '1234567890abcdef@1',
    heardAt: now - 60000,
    payloadType: 4,
    distanceKm: 1,
    observerCount: 2,
    observerIds: ['a', 'b'],
    route: [{from: 'a', to: 'b'}],
    sampled: true,
  }
  expect(
    preferBeaconHighlights(
      [item],
      [
        {...item, distanceKm: 10},
        {...item, kind: 'observers'},
      ],
    ).map((x) => [x.kind, x.source, x.distanceKm]),
  ).toEqual([
    ['distance', 'beacon', 1],
    ['observers', 'sqlite', 1],
  ])
})
