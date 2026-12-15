import {expect, test} from 'bun:test'
import {
  ReplayClock,
  replayFrame,
  replayRange,
  replayParticipants,
  replayPaths,
} from '../src/engine/miniature/historicalReplay'
import {frameAt} from '../src/engine/miniature/geometry'
import type {Node, PacketHighlight} from '../src/shared/types'
test('historical playback is sequential and does not catch up after stalls', () => {
  const clock = new ReplayClock(2)
  expect(clock.advance(50000)).toMatchObject({index: 0, t: 0, moving: false, done: false})
  for (let i = 0; i < 48; i++) clock.advance(100)
  expect(clock.advance(100)).toMatchObject({index: 0, moving: true})
  for (let i = 0; i < 59; i++) clock.advance(100)
  expect(clock.advance(100)).toMatchObject({index: 1, moving: true})
  for (let i = 0; i < 129; i++) clock.advance(100)
  expect(clock.advance(100).done).toBe(true)
})

test('overhead replay fits wide routes tightly without cropping portrait views', () => {
  const nodes: Node[] = [
    {id: 'a', name: 'A', kind: 'repeater', lat: 57.7, lon: 14.1, lastSeen: 0},
    {id: 'b', name: 'B', kind: 'repeater', lat: 57.7, lon: 14.3, lastSeen: 0},
  ]
  const highlight: PacketHighlight = {
    kind: 'distance',
    packetRef: 'fixture',
    heardAt: 0,
    payloadType: 4,
    distanceKm: 12,
    observerCount: 1,
    observerIds: ['b'],
    route: [{from: 'a', to: 'b'}],
    sampled: false,
  }
  const bounds = replayFrame(highlight, nodes, frameAt(14.2, 57.7))!
  const wide = replayRange(bounds, 40, 16 / 9)
  const tall = replayRange(bounds, 40, 9 / 16)
  expect(wide).toBeLessThan(tall / 2)
  expect(wide * Math.tan(Math.PI / 9) * (16 / 9)).toBeGreaterThan(bounds.halfWidthM)
  expect(replayFrame(highlight, nodes.slice(0, 1), frameAt(14.2, 57.7))).toBeUndefined()
})

test('replay isolation retains only resolved participants and their real owner assemblies', () => {
  const nodes: Node[] = ['a', 'b', 'c', 'd'].map((id) => ({
    id,
    name: id,
    kind: 'repeater',
    lat: 57,
    lon: 14,
    lastSeen: 1,
  }))
  nodes.push({...nodes[0], id: 'observer', kind: 'observer', assoc: 'b'})
  const highlight: PacketHighlight = {
    kind: 'distance',
    packetRef: 'fixture',
    heardAt: 1,
    payloadType: 4,
    distanceKm: 1,
    observerCount: 2,
    observerIds: ['observer', 'c'],
    route: [{from: 'a', to: 'observer'}],
    sampled: false,
  }
  expect([...replayParticipants(highlight, nodes)].sort()).toEqual(['a', 'b'])
  expect([...replayParticipants({...highlight, kind: 'observers'}, nodes)].sort()).toEqual([
    'a',
    'b',
    'c',
  ])
})

test('receiver highlight fits and isolates every branch rather than only the representative route', () => {
  const nodes: Node[] = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    name: id,
    kind: 'repeater',
    lat: 57,
    lon: 14 + i * 0.1,
    lastSeen: 1,
  }))
  const highlight: PacketHighlight = {
    kind: 'observers',
    packetRef: 'fixture',
    heardAt: 1,
    payloadType: 4,
    distanceKm: 1,
    observerCount: 2,
    observerIds: ['b', 'd'],
    route: [{from: 'a', to: 'b'}],
    observationRoutes: [
      {observerId: 'b', route: [{from: 'a', to: 'b'}]},
      {
        observerId: 'd',
        route: [
          {from: 'a', to: 'c'},
          {from: 'c', to: 'd'},
        ],
      },
    ],
    sampled: false,
  }
  expect(replayPaths(highlight)).toHaveLength(2)
  expect([...replayParticipants(highlight, nodes)].sort()).toEqual(['a', 'b', 'c', 'd'])
  expect(replayFrame(highlight, nodes, frameAt(14, 57))!.halfWidthM).toBeGreaterThan(8000)
})
