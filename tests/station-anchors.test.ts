import {expect, test} from 'bun:test'
import {drawnMastHeight, emitterY, unknownAnchors} from '../src/engine/nodes/anchors'

test('mast heights differ by role and stay marker-scale', () => {
  expect(drawnMastHeight('repeater')).toBeGreaterThan(drawnMastHeight('observer'))
  expect(drawnMastHeight('observer')).toBeGreaterThan(drawnMastHeight('room'))
  expect(drawnMastHeight('something-else')).toBe(1.3)
})

test('emitter sits above the mast top and unknown stays unknown', () => {
  expect(emitterY({groundY: 0.5}, 'repeater')).toBeCloseTo(0.5 + 1.3 + 0.05, 9)
  expect(emitterY({groundY: 0}, 'observer')).toBeCloseTo(0.85, 9)
  const u = unknownAnchors(0.2)
  expect(u.antennaAglM).toBeNull()
  expect(u.heightSource).toBe('unknown')
})
