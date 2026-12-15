import {expect, test} from 'bun:test'
import type {Node} from '../src/shared/types'
import {chooseNeighborhood, neighborhoodRange} from '../src/engine/miniature/neighborhood'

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
