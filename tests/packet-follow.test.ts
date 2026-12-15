import {expect, test} from 'bun:test'
import type {TrafficEvent} from '../src/shared/types'
import type {CameraPose} from '../src/engine/miniature/cameraController'
import {chooseFollow, PacketFollow, type FollowSample} from '../src/engine/miniature/packetFollow'

const first: TrafficEvent = {
  id: 'first',
  packetRef: '1234567890abcdef@1',
  from: 'a',
  to: 'b',
  heardAt: 30000,
  payloadType: 4,
  confidence: 'inferred',
}
const second: TrafficEvent = {...first, id: 'second', previousId: 'first', from: 'b', to: 'c'}
const pose: CameraPose = {x: 0, y: 0, z: 0, range: 1000, pitch: 0.7, bearing: 0}
const sample = (event: TrafficEvent, x = 200): FollowSample => ({event, x, y: 50, z: 0, t: 0.2})

test('follow selects only a visible nearby real packet with a known consecutive successor', () => {
  expect(chooseFollow([sample(first)], [first], pose)).toBeUndefined()
  expect(chooseFollow([sample(first, 800)], [first, second], pose)).toBeUndefined()
  expect(
    chooseFollow([sample({...first, packetRef: undefined})], [first, second], pose),
  ).toBeUndefined()
  expect(chooseFollow([sample(first)], [first, second], pose)).toEqual({
    ref: first.packetRef!,
    legId: first.id,
  })
})

test('follow pans within a speed bound, keeps range and follows only its consecutive successor', () => {
  const follow = new PacketFollow({ref: first.packetRef!, legId: first.id}, 0)
  const moved = follow.advance(100, 100, pose, [sample(first)], 100)!
  expect(moved.x).toBeGreaterThan(0)
  expect(moved.x).toBeLessThan(18)
  expect(moved.range).toBe(pose.range)
  expect(moved.bearing).toBe(pose.bearing)
  const next = follow.advance(200, 100, moved, [sample(second, 300)], 200)!
  expect(next.x).toBeGreaterThan(moved.x)
  expect(
    follow.advance(
      500,
      100,
      next,
      [sample({...second, id: 'unrelated', previousId: undefined})],
      500,
    ),
  ).toBeUndefined()
})

test('stale or distant subjects stop without catching up or replay', () => {
  const follow = new PacketFollow({ref: first.packetRef!, legId: first.id}, 0)
  expect(follow.advance(300, 100, pose, [sample(first)], 0)).toBeUndefined()
  expect(follow.advance(100, 100, pose, [sample(first, 800)], 100)).toBeUndefined()
  expect(follow.advance(15000, 100, pose, [sample(first)], 6600)).toBeUndefined()
})
