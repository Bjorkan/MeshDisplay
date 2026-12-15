import {expect, test} from 'bun:test'
import {effectiveTerrain} from '../src/shared/quality'
import {stationGeometrySignature} from '../src/engine/map/performance'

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
