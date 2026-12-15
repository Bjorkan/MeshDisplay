import {expect, test} from 'bun:test'
import {
  stationLayout,
  stationYaw,
  MAX_STATION_DISPLACEMENT_M,
} from '../src/engine/map/stationLayout'
import type {Node} from '../src/shared/types'

const node = (id: string, lon = 14.16, kind = 'repeater'): Node => ({
  id,
  lon,
  lat: 57.78,
  name: id,
  kind,
  lastSeen: 0,
})
const metres = (a: [number, number], b: [number, number]) =>
  Math.hypot(
    (a[0] - b[0]) * 111319.49 * Math.cos((57.78 * Math.PI) / 180),
    (a[1] - b[1]) * 111319.49,
  )

test('coincident monuments are separated without mutating actual node coordinates', () => {
  const nodes = [node('a'), node('b'), node('c'), node('far', 14.2)]
  const layout = stationLayout(nodes)
  expect(layout.get('a')?.offsetM).toBe(0)
  expect(layout.get('far')?.offsetM).toBe(0)
  for (const id of ['a', 'b', 'c']) {
    const p = layout.get(id)!
    expect(p.markerOnly).toBe(false)
    expect(p.offsetM).toBeLessThanOrEqual(MAX_STATION_DISPLACEMENT_M)
    for (const other of ['a', 'b', 'c'])
      if (other !== id) expect(metres(p.coord, layout.get(other)!.coord)).toBeGreaterThan(85)
  }
  expect(nodes[1].lon).toBe(14.16)
  expect(stationLayout([...nodes].reverse())).toBe(layout)
  expect(stationLayout(nodes.map((n) => ({...n, lastSeen: 999})))).toBe(layout)
})

test('associated terminal assembly rotates together and reserves space for both sculptures', () => {
  const nodes = [
    {...node('a'), observerIds: ['obs']},
    {...node('obs', 14.16, 'observer'), assoc: 'a'},
    node('b'),
  ]
  const layout = stationLayout(nodes)
  const a = layout.get('a')!
  expect(a.accessory).toBeDefined()
  expect(metres(a.coord, a.accessory!)).toBeCloseTo(78.75, 1)
  expect(layout.get('obs')?.coord).toEqual(a.coord)
  expect(metres(layout.get('b')!.coord, a.accessory!)).toBeGreaterThan(75)
  const headings = new Set(Array.from({length: 50}, (_, i) => stationYaw('node-' + i)))
  expect(headings.size).toBeGreaterThan(3)
})

test('extreme co-location is bounded and safely falls back to markers', () => {
  const layout = stationLayout(Array.from({length: 50}, (_, i) => node('dense-' + i)))
  expect([...layout.values()].some((p) => p.markerOnly)).toBe(true)
  expect([...layout.values()].every((p) => p.offsetM <= MAX_STATION_DISPLACEMENT_M)).toBe(true)
})
