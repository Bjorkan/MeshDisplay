import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {
  STATION_LOD1_MAX_PX,
  STATION_CABLE_PORT,
  STATION_LOD2_MAX_PX,
  STATION_MARKER_ONLY_PX,
  accessoryOffsetM,
  hasObserverAccessory,
  labelHeightM,
  nextRepresentation,
  nominalLod,
  stationScale,
  familyForKind,
  modelUrl,
  tipHeightM,
  type LodIndex,
} from '../src/engine/map/stationModelCatalogue'
import {
  offsetLngLat,
  projectedExtentPx,
  pinholeCamera,
  stationModelNodes,
  stationModelInventory,
} from '../src/engine/map/stationModels'
import type {StationModelFamily} from '../src/engine/map/stationModelCatalogue'
import {validateStationAsset, writeInstanceTransform} from '../src/engine/map/stationAssets'

test('Only primary roles get sculptures; sensors and unknown stay markers', () => {
  expect(familyForKind('repeater')).toBe('repeater')
  expect(familyForKind('room')).toBe('room_server')
  expect(familyForKind('room_server')).toBe('room_server')
  expect(familyForKind('companion')).toBe('companion')
  expect(familyForKind('sensor')).toBeNull()
  expect(familyForKind('unknown')).toBeNull()
  expect(familyForKind('observer')).toBeNull()
})

test('World height is uniform and zoom-independent', () => {
  expect(stationScale('repeater')).toBe(90)
  expect(stationScale('room_server')).toBe(90)
  expect(stationScale('companion')).toBe(90)
  expect(stationScale('observer')).toBe(90)
})

test('Anchors are fixed world heights: 180 m tip, 210 m label lift', () => {
  expect(tipHeightM('repeater')).toBe(180)
  expect(tipHeightM('room_server')).toBe(180)
  expect(tipHeightM('companion')).toBe(180)
  expect(tipHeightM('observer')).toBe(90)
  expect(tipHeightM(null)).toBe(30)
  expect(labelHeightM('repeater')).toBeCloseTo(210, 9)
  expect(labelHeightM('observer')).toBe(111)
  expect(labelHeightM(null)).toBe(12)
})

test('Observer accessory needs a verified association on a modelled primary', () => {
  expect(hasObserverAccessory({kind: 'repeater', observerIds: ['a']})).toBe(true)
  expect(hasObserverAccessory({kind: 'repeater', observerIds: []})).toBe(false)
  expect(hasObserverAccessory({kind: 'repeater'})).toBe(false)
  expect(hasObserverAccessory({kind: 'sensor', observerIds: ['a']})).toBe(false)
  expect(hasObserverAccessory({kind: 'unknown', observerIds: ['a']})).toBe(false)
  expect(hasObserverAccessory({kind: 'observer', observerIds: ['a']})).toBe(false)
})

test('Nominal LOD follows projected extent thresholds', () => {
  expect(nominalLod(0)).toBe('marker')
  expect(nominalLod(7.9)).toBe('marker')
  expect(nominalLod(STATION_MARKER_ONLY_PX)).toBe(2)
  expect(nominalLod(31.9)).toBe(2)
  expect(nominalLod(STATION_LOD2_MAX_PX)).toBe(1)
  expect(nominalLod(63.9)).toBe(1)
  expect(nominalLod(STATION_LOD1_MAX_PX)).toBe(0)
  expect(nominalLod(400)).toBe(0)
  expect(nominalLod(Number.NaN)).toBe('marker')
  expect(nominalLod(Number.POSITIVE_INFINITY)).toBe('marker')
})

test('Hysteresis prevents threshold oscillation', () => {
  // Rising through the marker boundary needs +15%.
  expect(nextRepresentation('marker', 8)).toBe('marker')
  expect(nextRepresentation('marker', 9.2)).toBe(2)
  // A lod2 node hovering at the boundary stays put.
  expect(nextRepresentation(2, 8)).toBe(2)
  expect(nextRepresentation(2, 7)).toBe(2)
  expect(nextRepresentation(2, 6.7)).toBe('marker')
  // Promote only 15% above, demote only 15% below.
  expect(nextRepresentation(2, 36)).toBe(2)
  expect(nextRepresentation(2, 36.9)).toBe(1)
  expect(nextRepresentation(1, 28)).toBe(1)
  expect(nextRepresentation(1, 27.1)).toBe(2)
  expect(nextRepresentation(1, 74)).toBe(0)
  expect(nextRepresentation(0, 55)).toBe(0)
  expect(nextRepresentation(0, 54.3)).toBe(1)
  // A noisy hover around 32 px never flaps between lod1 and lod2.
  let rep: ReturnType<typeof nominalLod> = 2
  for (const extent of [31, 33, 31, 33, 31, 33, 30, 34]) {
    rep = nextRepresentation(rep, extent)
  }
  expect(rep).toBe(2)
})

test('Projected extent is monotonic, DPR-free and guards degenerate views', () => {
  const center = new THREE.Vector3(0, 100, 0)
  const camera = pinholeCamera(center, 57.78, 13, 55, 0, 30, 800)
  const near = new THREE.Vector3(0, 100, -500)
  const far = new THREE.Vector3(0, 100, -5000)
  const nearPx = projectedExtentPx(30, near, camera)
  const farPx = projectedExtentPx(30, far, camera)
  expect(nearPx).toBeGreaterThan(farPx)
  expect(farPx).toBeGreaterThan(0)
  expect(projectedExtentPx(15, near, camera)).toBeCloseTo(nearPx / 2, 9)
  // Same inputs always give the same CSS pixels: no DPR term anywhere.
  const again = pinholeCamera(center.clone(), 57.78, 13, 55, 0, 30, 800)
  expect(projectedExtentPx(30, far.clone(), again)).toBe(farPx)
  // Behind the camera and closer than one metre are marker-only.
  const behind = new THREE.Vector3(0, 6000, 30000)
  expect(projectedExtentPx(30, behind, camera)).toBe(-1)
  expect(projectedExtentPx(30, camera.position.clone(), camera)).toBe(-1)
})

test('Near and far nodes at the same zoom may use different LODs', () => {
  const center = new THREE.Vector3(0, 0, 0)
  const camera = pinholeCamera(center, 57.78, 13, 55, 0, 30, 800)
  const nearTarget = camera.position
    .clone()
    .addScaledVector(camera.direction, 400)
    .add(new THREE.Vector3(0, 60, 0))
  const farTarget = camera.position
    .clone()
    .addScaledVector(camera.direction, 30000)
    .add(new THREE.Vector3(0, 60, 0))
  const nearLod = nominalLod(projectedExtentPx(30, nearTarget, camera))
  const farLod = nominalLod(projectedExtentPx(30, farTarget, camera))
  expect(nearLod).toBe(0)
  expect(farLod).toBe('marker')
})

test('Projected extent is viewport-height independent at fixed zoom', () => {
  // Same zoom, taller viewport: the camera sits further back and the world
  // scale holds, so CSS-pixel extents match. No DPR term is involved.
  const center = new THREE.Vector3(0, 0, 0)
  const target = new THREE.Vector3(0, 0, -2000)
  const small = pinholeCamera(center, 57.78, 13, 0, 0, 30, 800)
  const large = pinholeCamera(center, 57.78, 13, 0, 0, 30, 1600)
  expect(projectedExtentPx(30, target, large)).toBeCloseTo(projectedExtentPx(30, target, small), 9)
})
test('Camera pitch and bearing rotate the view direction, not the size law', () => {
  const center = new THREE.Vector3(0, 0, 0)
  const topDown = pinholeCamera(center, 57.78, 13, 0, 0, 30, 800)
  expect(topDown.direction.y).toBeCloseTo(-1, 9)
  const tilted = pinholeCamera(center, 57.78, 13, 55, 90, 30, 800)
  expect(tilted.direction.x).toBeGreaterThan(0.5)
  expect(tilted.direction.y).toBeLessThan(-0.5)
})

test('Accessory offset clears both plinths plus clearance', () => {
  expect(accessoryOffsetM('repeater')).toBeCloseTo(2.1, 9)
  expect(accessoryOffsetM('room_server')).toBeCloseTo(2.2, 9)
  expect(accessoryOffsetM('companion')).toBeCloseTo(2.1, 9)
  // In world metres the terminal stands well clear of the monument.
  expect(accessoryOffsetM('repeater') * stationScale('repeater')).toBeCloseTo(189, 9)
})

test('offsetLngLat moves metres east/north', () => {
  const [lng, lat] = offsetLngLat(14.16, 57.78, 6, 0)
  expect(lng).toBeGreaterThan(14.16)
  expect(lat).toBe(57.78)
  // Six metres east at this latitude is about a ten-thousandth of a degree.
  expect(lng - 14.16).toBeCloseTo(0.0001, 4)
  const [, lat2] = offsetLngLat(14.16, 57.78, 0, 6)
  expect(lat2).toBeGreaterThan(57.78)
  expect(lat2 - 57.78).toBeCloseTo(0.00005, 4)
})

test('Station nodes keep invalid coordinates off the map', () => {
  const nodes = [
    {id: 'a', name: 'Repeater', kind: 'repeater', lon: 14.16, lat: 57.78, lastSeen: 0},
    {id: 'b', name: 'Invalid', kind: 'room', lon: null, lat: 57.78, lastSeen: 0},
  ]
  const filtered = stationModelNodes(nodes)
  expect(filtered).toHaveLength(1)
  expect(filtered[0]?.id).toBe('a')
})

test('Station inventory covers every family in every LOD', () => {
  for (const entry of stationModelInventory()) {
    expect(entry.url).toBe(`/models/retro/${entry.family}_lod${entry.lod}.glb`)
    expect(entry.url).toBe(modelUrl(entry.family, entry.lod))
  }
})

function syntheticAsset(family: StationModelFamily, height: number, anchors = true) {
  const object = new THREE.Group()
  if (anchors) {
    for (const [name, y] of [
      ['mount_base', 0],
      ['antenna_tip', 2],
      ['antenna_center', 1.2],
      ['label_anchor', 2.3],
    ] as const) {
      const empty = new THREE.Object3D()
      empty.name = name
      empty.position.set(0, y, 0)
      object.add(empty)
    }
  }
  if (anchors) {
    const port = new THREE.Object3D()
    port.name = 'cable_port'
    port.position.set(...STATION_CABLE_PORT[family])
    object.add(port)
  }
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, height, 1).translate(0, height / 2, 0),
    new THREE.MeshStandardMaterial(),
  )
  mesh.name = family === 'observer' ? 'part_beige' : 'part_test'
  object.add(mesh)
  return object
}

test('Asset validation accepts a well-formed hierarchy', () => {
  const asset = validateStationAsset('repeater', 0 as LodIndex, syntheticAsset('repeater', 2), 100)
  expect(asset.heightM).toBeCloseTo(2, 9)
  expect(asset.anchors.antennaTip.y).toBeCloseTo(2, 9)
  expect(asset.primitives).toHaveLength(1)
})

test('Asset validation rejects missing anchors and wrong dimensions', () => {
  expect(() =>
    validateStationAsset('repeater', 0 as LodIndex, syntheticAsset('repeater', 2, false), 0),
  ).toThrow(/anchor/)
  expect(() =>
    validateStationAsset('repeater', 0 as LodIndex, syntheticAsset('repeater', 5), 0),
  ).toThrow(/height/)
})

test('Actual rendered instance matrices retain enlarged fixed dimensions at every heading', () => {
  for (const family of ['repeater', 'room_server', 'companion', 'observer'] as const) {
    const reference = family === 'observer' ? 1 : 2
    const geometry = new THREE.BoxGeometry(1, reference, 1).translate(0, reference / 2, 0)
    const material = new THREE.MeshBasicMaterial()
    const mesh = new THREE.InstancedMesh(geometry, material, 1)
    const ground = new THREE.Vector3(100, 150, 200)
    for (const yaw of [0, Math.PI / 4, Math.PI]) {
      writeInstanceTransform(mesh, 0, ground, stationScale(family), new THREE.Matrix4(), yaw)
      const matrix = new THREE.Matrix4()
      mesh.getMatrixAt(0, matrix)
      expect(new THREE.Vector3().applyMatrix4(matrix).distanceTo(ground)).toBeLessThan(0.001)
      expect(new THREE.Vector3(0, reference, 0).applyMatrix4(matrix).y - ground.y).toBe(
        family === 'observer' ? 90 : 180,
      )
    }
    mesh.dispose()
    geometry.dispose()
    material.dispose()
  }
})
