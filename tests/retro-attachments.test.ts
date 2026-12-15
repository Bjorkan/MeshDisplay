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
            primary.clone().addScaledVector(new THREE.Vector3(...STATION_CABLE_PORT[family]), 15),
          ),
      ).toBeLessThan(1e-6)
      expect(
        new THREE.Vector3(...CABLE_END)
          .applyMatrix4(matrix)
          .distanceTo(
            observer.clone().addScaledVector(new THREE.Vector3(...STATION_CABLE_PORT.observer), 15),
          ),
      ).toBeLessThan(1e-6)
    }
  }
  expect(
    cableTransform('repeater', new THREE.Vector3(), new THREE.Vector3(0, 100, -31.5)),
  ).toBeNull()
})
