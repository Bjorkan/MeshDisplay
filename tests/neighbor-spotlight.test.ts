import {expect, test} from 'bun:test'
import {
  approachOpacity,
  neighborHop,
  SPOTLIGHT_HOP_MS,
} from '../src/engine/miniature/neighborSpotlight'

test('neighbor hop ends exactly at original ground and orientation', () => {
  expect(neighborHop(0).lift).toBe(0)
  expect(neighborHop(100 + SPOTLIGHT_HOP_MS / 2).lift).toBeCloseTo(1)
  const end = neighborHop(100 + SPOTLIGHT_HOP_MS)
  expect(end.active).toBe(false)
  expect(end.lift).toBe(0)
  expect(end.turn).toBeCloseTo(2 * Math.PI)
})

test('spotlight fades and reverses without overshoot', () => {
  let opacity = 1
  for (let i = 0; i < 5; i++) opacity = approachOpacity(opacity, 0, 100)
  expect(opacity).toBe(0)
  for (let i = 0; i < 5; i++) opacity = approachOpacity(opacity, 1, 100)
  expect(opacity).toBe(1)
})
