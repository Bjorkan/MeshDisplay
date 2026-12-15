import {expect, test} from 'bun:test'
import {trafficFrameDelay} from '../src/engine/map/performance'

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
