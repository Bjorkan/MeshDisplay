import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {MiniatureSky} from '../src/engine/miniature/sky'

test('the procedural sky does not install atmospheric fog', () => {
  const scene = new THREE.Scene()
  const sky = new MiniatureSky(scene)
  sky.lighting(new THREE.Color('#a4b0b8'), 1)
  expect(scene.fog).toBeNull()
  expect(scene.children).toHaveLength(1)
  sky.dispose()
  expect(scene.children).toHaveLength(0)
})
