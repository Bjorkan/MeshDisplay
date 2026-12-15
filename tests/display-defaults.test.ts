import {expect, test} from 'bun:test'
import {worldTextScale} from '../src/shared/displayDefaults'

test('world text follows the viewport short edge rather than display mode', () => {
  expect(worldTextScale(390, 844)).toBe(1)
  expect(worldTextScale(1280, 720)).toBe(1)
  expect(worldTextScale(1920, 1080)).toBe(1.5)
  expect(worldTextScale(1080, 1920)).toBe(1.5)
  expect(worldTextScale(3840, 2160)).toBe(2)
})
