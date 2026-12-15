import {expect, test} from 'bun:test'
import * as THREE from 'three'
import type {Link, Snapshot} from '../src/shared/types'
import {
  advanceGrowth,
  installLinkGrowth,
  LinkGrowth,
  linkRetraction,
  LINK_RETRACT_MS,
} from '../src/engine/map/linkGrowth'
import {LINK_WINDOW_MS} from '../src/shared/api'
import {PACKET_DURATION_MS} from '../src/engine/map/trafficTimeline'

test('fresh links grow sender to receiver and never restart on geometry rebuild', () => {
  const link: Link = {id: 'x', from: 'a', to: 'b', time: 10000, confidence: 'inferred'}
  const data = {generatedAt: 10001} as Snapshot
  const growth = new LinkGrowth()
  const state = growth.track(link, data, 0, false)
  expect(state.value).toBe(0)
  expect(advanceGrowth(state, 0, 1000)).toBe(0)
  expect(advanceGrowth(state, 0.4, 1500)).toBe(0.4)
  expect(growth.track({...link, time: 10050}, data, 1700, false)).toBe(state)
  expect(advanceGrowth(state, undefined, 2300)).toBe(1)
  expect(advanceGrowth(state, 0.1, 2400)).toBe(1)
  expect(growth.track({...link, persistent: true}, data, 2500, false).value).toBe(1)
})

test('native tube reveal uses source-to-destination UV and a shared shader key', () => {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(),
    new THREE.Vector3(1, 3, 0),
    new THREE.Vector3(2, 0, 0),
  )
  const geometry = new THREE.TubeGeometry(curve, 8, 1, 4)
  const material = new THREE.MeshBasicMaterial()
  const uniform = installLinkGrowth(geometry, material, {
    value: 0,
    createdAt: 0,
    lastHeard: 0,
    followsPacket: false,
  })
  const progress = geometry.getAttribute('trafficProgress')
  expect(progress.getX(0)).toBe(0)
  expect(progress.getX(progress.count - 1)).toBe(1)
  expect(uniform.value).toBe(0)
  geometry.dispose()
  material.dispose()
})

test('expired links erase from source to receiver at the same speed as growth', () => {
  const time = 10000
  const expires = time + LINK_WINDOW_MS
  expect(LINK_RETRACT_MS).toBe(PACKET_DURATION_MS)
  expect(linkRetraction(time, expires - 1)).toBe(0)
  expect(linkRetraction(time, expires)).toBe(0)
  expect(linkRetraction(time, expires + LINK_RETRACT_MS / 2)).toBe(0.5)
  expect(linkRetraction(time, expires + LINK_RETRACT_MS)).toBe(1)
  expect(linkRetraction(expires, expires + 1000)).toBe(0)
  expect(linkRetraction(time, expires + 1000, true)).toBe(0)
  expect(linkRetraction(time, expires, false, true)).toBe(1)
})
