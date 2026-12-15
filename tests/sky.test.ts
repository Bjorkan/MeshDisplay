import {expect, test} from 'bun:test'
import {horizonFog} from '../src/engine/miniature/sky'
test('low angles blend distant terrain sooner while overhead retains detail', () => {
  const high = horizonFog(1000, (40 * Math.PI) / 180)
  const low = horizonFog(1000, (82 * Math.PI) / 180)
  expect(high.far).toBe(9000)
  expect(low.far).toBeLessThan(high.far)
  expect(low.near).toBeGreaterThan(0)
  expect(low.far).toBeGreaterThan(low.near)
})
