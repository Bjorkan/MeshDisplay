import {expect, test} from 'bun:test'
import {validMapCoordinate} from '../src/engine/geo/mapElevation'

test('regional map rejects coordinates outside finite Mercator coverage', () => {
  expect(validMapCoordinate(14.16, 57.78)).toBe(true)
  expect(validMapCoordinate(14, 90)).toBe(false)
  expect(validMapCoordinate(NaN, 57)).toBe(false)
  expect(validMapCoordinate(181, 57)).toBe(false)
})
