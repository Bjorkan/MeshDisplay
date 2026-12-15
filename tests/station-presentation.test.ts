import {expect, test} from 'bun:test'
import type {Node} from '../src/shared/types'
import {frameAt} from '../src/engine/miniature/geometry'
import {
  StationPresentation,
  STATION_TRANSITION_MS,
} from '../src/engine/miniature/stationPresentation'

const node = (id: string, lon: number): Node => ({
  id,
  lon,
  lat: 57.78,
  name: id,
  kind: 'repeater',
  lastSeen: 0,
})

test('two fixed scales, hysteresis, smooth close transition and unchanged background', () => {
  const nodes = [node('a', 14.16), node('far', 14.2)]
  const frame = frameAt(14.16, 57.78)
  const view = new StationPresentation()
  const regional = view.update(nodes, frame, 0, 0, 2000, 0)!
  expect(regional.get('a')!.factor).toBe(1)
  view.update(nodes, frame, 0, 0, 700, 100)
  const mid = view.update(nodes, frame, 0, 0, 700, 160)!
  expect(mid.get('a')!.factor).toBeLessThan(1)
  expect(mid.get('a')!.factor).toBeGreaterThan(0.5)
  const close = view.update(nodes, frame, 0, 0, 500, 100 + STATION_TRANSITION_MS)!
  expect(close.get('a')!.factor).toBe(0.5)
  expect(close.get('far')).toEqual(regional.get('far'))
  expect(view.update(nodes, frame, 0, 0, 200, 800)).toBeUndefined()
  expect(view.update(nodes, frame, 0, 0, 950, 900)).toBeUndefined()
  expect(view.close).toBe(true)
  view.update(nodes, frame, 0, 0, 1200, 1000)
  expect(view.update(nodes, frame, 0, 0, 1200, 1600)!.get('a')!.factor).toBe(1)
})
