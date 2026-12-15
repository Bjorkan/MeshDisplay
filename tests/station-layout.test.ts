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
      if (other !== id) expect(metres(p.coord, layout.get(other)!.coord)).toBeGreaterThan(196.7)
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
  expect(metres(a.coord, a.accessory!)).toBeCloseTo(189, 1)
  expect(layout.get('obs')?.coord).toEqual(a.coord)
  expect(metres(layout.get('b')!.coord, a.accessory!)).toBeGreaterThan(183)
  const headings = new Set(Array.from({length: 50}, (_, i) => stationYaw('node-' + i)))
  expect(headings.size).toBeGreaterThan(3)
})

test('extreme co-location is bounded and safely falls back to markers', () => {
  const layout = stationLayout(Array.from({length: 50}, (_, i) => node('dense-' + i)))
  expect([...layout.values()].some((p) => p.markerOnly)).toBe(true)
  expect([...layout.values()].every((p) => p.offsetM <= MAX_STATION_DISPLACEMENT_M)).toBe(true)
})

test('larger footprints remain separate across spatial hash boundaries', () => {
  const east = (metres: number) => 14.16 + metres / (111319.49 * Math.cos((57.78 * Math.PI) / 180))
  const nodes = [
    node('a', east(0)),
    node('b', east(195)),
    node('c', east(205)),
    node('d', east(390)),
  ]
  const positions = stationLayout(nodes)
  for (const a of nodes) {
    const p = positions.get(a.id)!
    if (p.markerOnly) continue
    for (const b of nodes) {
      const q = positions.get(b.id)!
      if (a.id !== b.id && !q.markerOnly) expect(metres(p.coord, q.coord)).toBeGreaterThan(196.7)
    }
  }
})


test('close footprint restores real coordinates without moving distant regional stations', () => {
  const east = (m: number) => 14.16 + m / (111319.49 * Math.cos((57.78 * Math.PI) / 180))
  const nodes = [node('a', east(0)), node('b', east(130)), node('far', east(2000))]
  const regional = stationLayout(nodes)
  const close = stationLayout(nodes, new Set(['a', 'b']))
  expect(regional.get('b')!.offsetM).toBeGreaterThan(0)
  expect(close.get('a')!.offsetM).toBe(0)
  expect(close.get('b')!.offsetM).toBe(0)
  expect(close.get('far')).toEqual(regional.get('far'))
  expect(nodes[1].lon).toBe(east(130))
})

test('coincident close models still separate, but with their smaller footprint', () => {
  const nodes = [node('a'), node('b')]
  const regional = stationLayout(nodes)
  const close = stationLayout(nodes, new Set(['a', 'b']))
  expect(close.get('b')!.offsetM).toBeLessThan(regional.get('b')!.offsetM)
  expect(metres(close.get('a')!.coord, close.get('b')!.coord)).toBeGreaterThan(101)
})
