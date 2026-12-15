import {expect, test} from 'bun:test'
import * as THREE from 'three'
import type {Link, Snapshot} from '../src/shared/types'
import {
  curveMayBeVisible,
  trafficAnchorHeight,
  trafficFrustum,
  visibleTrafficCandidates,
} from '../src/engine/map/trafficVisibility'

test('missing offscreen DEM uses cached or reference height only for traffic', () => {
  expect(trafficAnchorHeight(130, 120, 100)).toBe(130)
  expect(trafficAnchorHeight(null, 120, 100)).toBe(120)
  expect(trafficAnchorHeight(null, undefined, 100)).toBe(100)
  expect(trafficAnchorHeight(null, undefined, null)).toBeUndefined()
})

test('incoming, outgoing and crossing links survive viewport culling and live links win the budget', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 10000)
  camera.position.set(0, 1000, 0)
  camera.up.set(0, 0, -1)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  const frustum = trafficFrustum(camera)
  const nodes = new Map([
    ['visible', new THREE.Vector3(0, 0, 0)],
    ['west', new THREE.Vector3(-1200, 0, 0)],
    ['east', new THREE.Vector3(1200, 0, 0)],
    ['remote', new THREE.Vector3(1800, 0, 0)],
  ])
  const link = (from: string, to: string, time: number): Link => ({
    id: from + '>' + to,
    from,
    to,
    time,
    confidence: 'inferred',
  })
  const incoming = link('west', 'visible', 100)
  const outgoing = link('visible', 'east', 101)
  const crossing = link('west', 'east', 102)
  const invisible = link('east', 'remote', 103)
  const data = {
    links: [invisible, crossing, outgoing, incoming],
    trafficEvents: [
      {
        id: 'packet',
        from: 'west',
        to: 'visible',
        heardAt: 100,
        confidence: 'inferred',
        payloadType: 4,
      },
    ],
  } as Snapshot
  const candidates = (limit: number) =>
    visibleTrafficCandidates(
      data,
      104,
      (id) => nodes.get(id),
      (curve) => curveMayBeVisible(curve, frustum),
      limit,
    )
  expect(candidates(1).map((candidate) => candidate.key)).toEqual(['west>visible'])
  expect(candidates(10).map((candidate) => candidate.key)).toEqual([
    'west>visible',
    'west>east',
    'visible>east',
  ])
  const route = candidates(1)[0].curve
  expect(route.v0.equals(nodes.get('west')!)).toBe(true)
  expect(route.v2.equals(nodes.get('visible')!)).toBe(true)
})

test('miniature shows one arc per pair in the most recent packet direction', () => {
  const a = new THREE.Vector3(0, 0, 0)
  const b = new THREE.Vector3(100, 0, 0)
  const data = {
    links: [
      {id: 'ab', from: 'a', to: 'b', time: 100, confidence: 'inferred'},
      {id: 'ba', from: 'b', to: 'a', time: 101, confidence: 'inferred'},
    ],
  } as Snapshot
  const candidates = visibleTrafficCandidates(
    data,
    102,
    (id) => (id === 'a' ? a : b),
    () => true,
    20,
    true,
  )
  expect(candidates.map(({key}) => key)).toEqual(['b>a'])
  expect(candidates[0].curve.v0.equals(b)).toBe(true)
})
