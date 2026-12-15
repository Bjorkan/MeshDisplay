import {expect, test} from 'bun:test'
import {selectPacketHighlights, type HistoricalObservation} from '../backend/packetHighlights'
import type {Node, TrafficEvent} from '../src/shared/types'

const now = 100000000
const nodes: Node[] = ['a', 'b', 'c', 'd'].map((id, i) => ({
  id,
  name: id,
  kind: 'repeater',
  lat: 57,
  lon: 14 + i * 0.1,
  lastSeen: now,
}))
const row = (
  hash: string,
  observerId: string,
  id: number,
  time = now - 60000,
): HistoricalObservation => ({
  id,
  packetHash: hash,
  time,
  observerId,
  kind: 4,
  resolvedConfidence: 'high',
})
const a = 'a'.repeat(16),
  b = 'b'.repeat(16)
const leg = (id: string, from: string, to: string, previousId?: string): TrafficEvent => ({
  id,
  from,
  to,
  previousId,
  heardAt: now - 60000,
  payloadType: 4,
  confidence: 'inferred',
})
const resolve = (r: HistoricalObservation) =>
  r.packetHash === a ? [leg('1', 'a', 'b'), leg('2', 'b', 'd', '1')] : [leg('3', 'a', 'b')]
test('rank real contiguous distances and distinct observers independently', () => {
  const rows = [row(a, 'd', 1), row(b, 'b', 2), row(b, 'b', 3), row(b, 'c', 4), row(b, 'd', 5)]
  const result = selectPacketHighlights(rows, nodes, resolve, now, false)
  expect(result.map((r) => [r.kind, r.packetRef.split('@')[0], r.observerCount])).toEqual([
    ['distance', a, 1],
    ['observers', b, 3],
  ])
  expect(result[0].route).toEqual([
    {from: 'a', to: 'b'},
    {from: 'b', to: 'd'},
  ])
  expect(result[0].distanceKm).toBeGreaterThan(18)
})
test('reject conflicts, old and current observations; never stitch independent hops', () => {
  const rows = [
    row(a, 'd', 1),
    {...row(a, 'b', 2), resolvedConfidence: 'conflict'},
    row(b, 'c', 3),
    row(b, 'd', 4, now - 90000000),
    row(b, 'd', 5, now),
  ]
  const result = selectPacketHighlights(
    rows,
    nodes,
    () => [leg('1', 'a', 'b'), leg('2', 'b', 'c')],
    now,
    true,
  )
  expect(result).toHaveLength(1)
  expect(result[0].route).toHaveLength(1)
  expect(result[0].sampled).toBe(true)
})
