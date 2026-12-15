import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {
  linkHalfWidthLimit,
  retroLinkGeometry,
  retroLinkMaterial,
  RETRO_LINK_TRIANGLES,
} from '../src/engine/miniature/trafficGeometry'

test('retro beam is a bounded square-section mesh with capped ends and shaded faces', () => {
  const a = new THREE.Vector3(0, 10, 0)
  const b = new THREE.Vector3(120, 20, 200)
  const curve = new THREE.QuadraticBezierCurve3(a, new THREE.Vector3(60, 100, 100), b)
  const geometry = retroLinkGeometry(curve, 12)
  const positions = geometry.getAttribute('position')
  const offsets = geometry.getAttribute('retroOffset')
  expect(positions.count / 3).toBe(RETRO_LINK_TRIANGLES)
  expect(offsets.count).toBe(positions.count)
  expect(geometry.getAttribute('color').count).toBe(positions.count)
  const progress = geometry.getAttribute('trafficProgress')
  expect(progress.count).toBe(positions.count)
  expect(progress.getX(0)).toBe(0)
  expect(progress.getX(progress.count - 1)).toBe(1)
  expect(new THREE.Vector3().fromBufferAttribute(positions, 0).equals(a)).toBe(true)
  expect(new THREE.Vector3().fromBufferAttribute(positions, positions.count - 1).equals(b)).toBe(
    true,
  )
  for (let i = 0; i < offsets.count; i++) {
    expect(new THREE.Vector3().fromBufferAttribute(offsets, i).length()).toBeCloseTo(Math.SQRT2, 5)
  }
  expect(geometry.boundingSphere!.radius).toBeGreaterThan(a.distanceTo(b) / 2)
  geometry.dispose()
})

test('vertical links remain finite and thickness is bounded for short and long hops', () => {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(),
    new THREE.Vector3(0, 40, 0),
    new THREE.Vector3(0, 100, 0),
  )
  const geometry = retroLinkGeometry(curve, 6)
  expect([...geometry.getAttribute('retroOffset').array].every(Number.isFinite)).toBe(true)
  expect(linkHalfWidthLimit(1)).toBe(2)
  expect(linkHalfWidthLimit(100)).toBe(6)
  expect(linkHalfWidthLimit(100000)).toBe(160)
  const material = retroLinkMaterial({value: 800}, 6)
  expect(material.vertexColors).toBe(true)
  expect(material.depthWrite).toBe(false)
  expect(material.customProgramCacheKey()).toBe('miniature-retro-beam-v1')
  material.dispose()
  geometry.dispose()
})
