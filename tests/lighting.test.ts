import {expect, test} from 'bun:test'
import {LIGHTING_PRESETS, SHADOW_BOUNDS_KM, lightingPreset} from '../src/engine/atmosphere/lighting'

test('presets resolve by name and fall back to day', () => {
  expect(lightingPreset('dusk')).toBe(LIGHTING_PRESETS.dusk)
  expect(lightingPreset('night')).toBe(LIGHTING_PRESETS.night)
  expect(lightingPreset('dawn')).toBe(LIGHTING_PRESETS.day)
})

test('dusk sun sits lower than the day sun and reads warmer', () => {
  const {sunPosition: day} = LIGHTING_PRESETS.day
  const {sunPosition: dusk} = LIGHTING_PRESETS.dusk
  const elevation = (p: readonly [number, number, number]) => p[1] / Math.hypot(p[0], p[1], p[2])
  expect(elevation(dusk)).toBeLessThan(elevation(day))
  const horizon = LIGHTING_PRESETS.dusk.skyHorizon
  const r = parseInt(horizon.slice(1, 3), 16)
  const b = parseInt(horizon.slice(5, 7), 16)
  expect(r - b).toBeGreaterThan(60)
})

test('shadow frustum stays site-local', () => {
  expect(SHADOW_BOUNDS_KM).toBeGreaterThan(0)
  expect(SHADOW_BOUNDS_KM).toBeLessThanOrEqual(15)
})
