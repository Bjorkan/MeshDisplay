import {expect, test} from 'bun:test'
import {CameraController} from '../src/engine/miniature/cameraController'

function angle(stepMs: number) {
  const controller = new CameraController()
  let radians = 0
  for (let t = 0; t <= 3000; t += stepMs) radians += controller.orbit(t, true).radians
  return radians
}

test('orbit accelerates smoothly and integrates at different frame rates', () => {
  expect(angle(10)).toBeCloseTo(angle(50), 8)
  expect(angle(50)).toBeCloseTo((2.7 * Math.PI) / 180, 8)
})

test('orbit brakes to rest without overshoot and stops requesting frames', () => {
  const controller = new CameraController()
  for (let t = 0; t <= 1000; t += 20) controller.orbit(t, true)
  let distance = 0
  for (let t = 1020; t <= 1620; t += 20) distance += controller.orbit(t, false).radians
  expect(distance).toBeCloseTo((0.3 * Math.PI) / 180, 8)
  expect(controller.orbit(1640, false)).toEqual({radians: 0, needsFrame: false})
})

test('suspension and manual interruption never catch up or retain velocity', () => {
  const controller = new CameraController()
  controller.orbit(0, true)
  controller.orbit(50, true)
  expect(controller.orbit(10000, true).radians).toBe(0)
  expect(controller.orbit(10020, true).radians).toBeGreaterThan(0)
  controller.interrupt()
  expect(controller.orbit(11000, false)).toEqual({radians: 0, needsFrame: false})
  expect(controller.orbit(12000, true).radians).toBe(0)
})

test('a slow frame is bounded and does not jump the camera', () => {
  const controller = new CameraController()
  for (let t = 0; t <= 1000; t += 20) controller.orbit(t, true)
  expect(controller.orbit(1200, true).radians).toBeCloseTo((0.1 * Math.PI) / 180, 8)
})
