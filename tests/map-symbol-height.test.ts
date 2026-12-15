import {expect, test} from 'bun:test'
import {symbolHeight} from '../src/engine/map/symbolHeight'

test('illustrative mast LOD is bounded and shrinks towards close-up', () => {
  expect(symbolHeight(5, 57.78)).toBe(4000)
  expect(symbolHeight(9, 57.78)).toBeGreaterThan(3000)
  expect(symbolHeight(15, 57.78)).toBeGreaterThan(30)
  expect(symbolHeight(15, 57.78)).toBeLessThan(55)
  expect(symbolHeight(20, 57.78)).toBe(12)
})
