import {expect, test} from 'bun:test'
import {
  cameraPosition,
  CameraFlight,
  type CameraPose,
} from '../src/engine/miniature/cameraController'
import {chooseStationView, stationVisible} from '../src/engine/miniature/stationSight'

const pose: CameraPose = {x: 0, y: 0, z: 0, range: 900, bearing: 0, pitch: Math.PI * 0.4}
const target = {x: 0, y: 15, z: 0}

test('clear eye position does not imply a clear view across a ridge', () => {
  const hill = (x: number, z: number) => (Math.abs(x) < 110 && z > 200 && z < 320 ? 180 : 0)
  const eye = cameraPosition(pose)
  expect(eye.y).toBeGreaterThan(hill(eye.x, eye.z))
  expect(stationVisible(pose, target, hill)).toBe(false)
  const view = chooseStationView(pose, target, hill)!
  expect(view).toBeDefined()
  expect(stationVisible(view, target, hill)).toBe(true)
  expect(view.range).toBe(pose.range)
})

test('surrounding ridge forces a higher view and neighbor bearing is preserved', () => {
  const hill = (x: number, z: number) =>
    Math.hypot(x, z) > 180 && Math.hypot(x, z) < 320 ? 250 : 0
  const view = chooseStationView(pose, target, hill, undefined, true)!
  expect(view.pitch).toBeLessThan(pose.pitch)
  expect(view.bearing).toBe(pose.bearing)
  expect(stationVisible(view, target, hill)).toBe(true)
})

test('obstacle envelope can force another bearing; unknown DEM is never clear', () => {
  const roof = (eye: {x: number; z: number}) => Math.abs(eye.x) < 100 && eye.z > 100
  expect(stationVisible(pose, target, () => 0, roof)).toBe(false)
  const view = chooseStationView(pose, target, () => 0, roof)!
  expect(stationVisible(view, target, () => 0, roof)).toBe(true)
  expect(chooseStationView(pose, target, () => null)).toBeUndefined()
})

test('approach can be refined before motion starts but not during motion', () => {
  const flight = new CameraFlight(pose, {...pose, bearing: 0.1}, 10000)
  expect(flight.approachTarget).toBeDefined()
  const aim = {...pose, bearing: 1, pitch: 0.5}
  flight.aimApproach(aim)
  flight.advance(0, (p) => p)
  flight.advance(50, (p) => p)
  expect(flight.approachTarget).toBeUndefined()
  flight.aimApproach({...aim, bearing: -1})
  for (let now = 100; now < 3000 && !flight.outcome; now += 50) flight.advance(now, (p) => p)
  expect(flight.pose.bearing).toBeCloseTo(1)
})
