import {expect, test} from 'bun:test'
import {effectiveTerrain} from '../src/shared/quality'
import {stationGeometrySignature, trafficFrameDelay} from '../src/engine/map/performance'

const delay = (times: number[], now: number, dirty = false, reducedMotion = false) =>
  trafficFrameDelay(times, now, dirty, reducedMotion, 300000, 3500)

test('traffic schedules pulses, slow fades, and finally stops requesting frames', () => {
  expect(delay([1000], 2000)).toBe(33)
  expect(delay([1000], 5000)).toBe(250)
  expect(delay([1000], 301000)).toBe(false)
  expect(delay([], 1000)).toBe(false)
  expect(delay([], 1000, true)).toBe(100)
  expect(delay([1000], 2000, false, true)).toBe(250)
})

test('station geometry ignores packet timestamps and order but detects movement', () => {
  const a = {id: 'a', name: 'A', kind: 'repeater', lat: 57, lon: 14, lastSeen: 100}
  const b = {...a, id: 'b', name: 'B'}
  const before = stationGeometrySignature([a, b])
  expect(stationGeometrySignature([{...b, lastSeen: 200}, a])).toBe(before)
  expect(stationGeometrySignature([a, {...b, lon: 14.1}])).not.toBe(before)
})

test('all profiles default to real DEM while explicit flat or server disable wins', () => {
  expect(effectiveTerrain(true, 'performance')).toBe(true)
  expect(effectiveTerrain(true, 'performance', false)).toBe(false)
  expect(effectiveTerrain(true, 'performance', true)).toBe(true)
  expect(effectiveTerrain(true, 'balanced')).toBe(true)
  expect(effectiveTerrain(true, 'quality', false)).toBe(false)
  expect(effectiveTerrain(false, 'quality', true)).toBe(false)
})
