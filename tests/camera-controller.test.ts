import {expect, test} from 'bun:test'
import {
  CameraController,
  CameraFlight,
  cameraPosition,
  interpolatePose,
  type CameraPose,
} from '../src/engine/miniature/cameraController'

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

const start: CameraPose = {x: 0, y: 120, z: 0, range: 650, bearing: 3, pitch: 0.7}
const destination: CameraPose = {...start, x: 6000, z: 1000, y: 80, bearing: -3}

test('camera pose preserves radius and takes the shortest bearing transition', () => {
  const pose = interpolatePose(start, destination, 0.5)
  const p = cameraPosition(pose)
  expect(Math.hypot(p.x - pose.x, p.y - pose.y, p.z - pose.z)).toBeCloseTo(pose.range, 8)
  expect(pose.bearing).toBeCloseTo(Math.PI, 8)
  expect(pose.x).toBe(3000)
})

test('flight lifts before travelling and approaches only after reaching its destination', () => {
  const flight = new CameraFlight(start, destination, 100000)
  let lifted = false
  let travelled = false
  for (let t = 0; t < 20000 && !flight.outcome; t += 50) {
    flight.advance(t, (pose, phase) => {
      if (phase === 'lift') expect(pose.x).toBe(start.x)
      if (phase === 'travel') {
        lifted = pose.range > 6000
      }
      if (phase === 'approach') {
        travelled = pose.x === destination.x
      }
      return pose
    })
  }
  expect(lifted).toBe(true)
  expect(travelled).toBe(true)
  expect(flight.outcome).toBe('arrived')
  expect(flight.pose.range).toBeCloseTo(650, 6)
})

test('missing terrain holds the actual pose and the flight clock', () => {
  const flight = new CameraFlight(start, destination, 100000)
  for (let t = 0; t <= 1000; t += 50) flight.advance(t, () => null)
  expect(flight.pose).toEqual(start)
  flight.suspend()
  flight.advance(60000, (pose) => pose)
  expect(flight.pose.range).toBeCloseTo(start.range, 8)
  flight.advance(60050, (pose) => pose)
  expect(flight.pose.range).toBeGreaterThan(start.range)
})

test('unavailable terrain eventually aborts instead of jumping to the destination', () => {
  const flight = new CameraFlight(start, destination, 100000)
  flight.advance(0, () => null)
  flight.advance(15001, () => null)
  expect(flight.outcome).toBe('blocked')
  expect(flight.pose).toEqual(start)
})
