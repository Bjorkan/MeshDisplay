import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {cableTransform} from '../src/engine/map/retroAttachments'
import {
  accessoryOffsetM,
  CABLE_START,
  CABLE_END,
  STATION_CABLE_PORT,
  stationScale,
} from '../src/engine/map/stationModelCatalogue'

test('approved cable attaches exactly to both ports even on gentle slopes', () => {
  for (const family of ['repeater', 'room_server', 'companion'] as const) {
    for (const slope of [0, 1, -1]) {
      const primary = new THREE.Vector3(100, 150, 200)
      const observer = primary
        .clone()
        .add(new THREE.Vector3(0, slope, -accessoryOffsetM(family) * stationScale(family)))
      const matrix = cableTransform(family, primary, observer)!
      expect(
        new THREE.Vector3(...CABLE_START)
          .applyMatrix4(matrix)
          .distanceTo(
            primary
              .clone()
              .addScaledVector(
                new THREE.Vector3(...STATION_CABLE_PORT[family]),
                stationScale(family),
              ),
          ),
      ).toBeLessThan(1e-6)
      expect(
        new THREE.Vector3(...CABLE_END)
          .applyMatrix4(matrix)
          .distanceTo(
            observer
              .clone()
              .addScaledVector(
                new THREE.Vector3(...STATION_CABLE_PORT.observer),
                stationScale('observer'),
              ),
          ),
      ).toBeLessThan(1e-6)
    }
  }
  expect(
    cableTransform('repeater', new THREE.Vector3(), new THREE.Vector3(0, 100, -31.5)),
  ).toBeNull()
})

test('rotated terminal and cable preserve exact attachment points', () => {
  const family = 'repeater'
  const up = new THREE.Vector3(0, 1, 0)
  const primary = new THREE.Vector3(100, 150, 200)
  const scale = stationScale(family)
  for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const observer = new THREE.Vector3(0, 1, -accessoryOffsetM(family) * scale)
      .applyAxisAngle(up, yaw)
      .add(primary)
    const matrix = cableTransform(family, primary, observer, yaw)!
    const start = new THREE.Vector3(...STATION_CABLE_PORT[family])
      .multiplyScalar(scale)
      .applyAxisAngle(up, yaw)
      .add(primary)
    const end = new THREE.Vector3(...STATION_CABLE_PORT.observer)
      .multiplyScalar(scale)
      .applyAxisAngle(up, yaw)
      .add(observer)
    expect(new THREE.Vector3(...CABLE_START).applyMatrix4(matrix).distanceTo(start)).toBeLessThan(
      1e-6,
    )
    expect(new THREE.Vector3(...CABLE_END).applyMatrix4(matrix).distanceTo(end)).toBeLessThan(1e-6)
  }
})
