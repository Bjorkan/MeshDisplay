import {expect, test} from 'bun:test'
import type {Node, Snapshot} from '../src/shared/types'
import {
  activeNeighborhoods,
  chooseNeighborhood,
  chooseTourNeighborhood,
  flyoverPlan,
  neighborhoodActivity,
  neighborhoodRange,
} from '../src/engine/miniature/neighborhood'

const node = (id: string, lat: number, lon: number): Node => ({
  id,
  name: id,
  kind: 'repeater',
  lat,
  lon,
  lastSeen: 0,
})

test('neighborhood uses real distinct nearby stations and excludes associated duplicates', () => {
  const a = node('a', 57.7, 14.2)
  const b = node('b', 57.705, 14.2)
  const c = node('c', 57.7, 14.21)
  const d = node('d', 58, 15)
  const observer = {...node('observer', 57.701, 14.201), assoc: 'a'}
  expect(chooseNeighborhood([a, b, d, observer], 'a')).toBeUndefined()
  const cluster = chooseNeighborhood([a, b, c, d, observer, {...a, id: 'duplicate'}], 'a')!
  expect(cluster.nodeIds.sort()).toEqual(['a', 'b', 'c'])
  expect(cluster.lat).toBeCloseTo((a.lat! + b.lat! + c.lat!) / 3, 5)
  expect(cluster.radiusM).toBeGreaterThan(300)
  expect(cluster.radiusM).toBeLessThan(1600)
  expect(neighborhoodRange(cluster.radiusM, 45, 0.6)).toBeGreaterThan(
    neighborhoodRange(cluster.radiusM, 45, 1.8),
  )
})

test('neighborhood has a bounded station count and handles the antimeridian', () => {
  const nodes = Array.from({length: 20}, (_, i) =>
    node(String(i), 0, i < 10 ? 179.999 - i * 0.001 : -179.999 + (i - 10) * 0.001),
  )
  const cluster = chooseNeighborhood(nodes, '0')!
  expect(cluster.nodeIds).toHaveLength(8)
  expect(Math.abs(cluster.lon)).toBeGreaterThan(179.9)
})

test('recent connected city beats quiet groups, stale quality and out-of-scope endpoints', () => {
  const now = 1000000
  const nodes = [
    node('a', 57.7, 14.2),
    node('b', 57.71, 14.22),
    node('c', 57.72, 14.23),
    node('d', 58, 15),
    node('e', 58.001, 15.002),
    node('f', 58.002, 15.003),
  ]
  const link = (from: string, to: string, time: number) => ({
    id: from + to,
    from,
    to,
    time,
    confidence: 'inferred' as const,
  })
  const data = {
    nodes,
    links: [
      link('a', 'b', now - 1000),
      link('b', 'c', now - 2000),
      link('a', 'outside', now),
      {...link('d', 'e', now), persistent: true},
      link('e', 'f', now - 301000),
    ],
  } as Snapshot
  const active = activeNeighborhoods(data, now)
  expect(active).toHaveLength(1)
  expect([...active[0].nodeIds].sort()).toEqual(['a', 'b', 'c'])
  expect(active[0].activePairs).toBe(2)
  expect(chooseTourNeighborhood(data, 'd', [], now)?.activePairs).toBe(2)
  expect(neighborhoodActivity(data, ['a', 'b', 'c'], now)).toBe(now - 1000)
  expect(neighborhoodActivity(data, ['d', 'e', 'f'], now)).toBe(-Infinity)
  const plan = flyoverPlan(active[0].radiusM, 40, 1.7)
  expect(plan.offsetM).toBeGreaterThan(0)
  expect(plan.durationMs).toBeGreaterThanOrEqual(8000)
})
