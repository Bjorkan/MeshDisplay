import {expect, test} from 'bun:test'
import {ReplayClock} from '../src/engine/miniature/historicalReplay'
test('historical playback is sequential and does not catch up after stalls', () => {
  const clock = new ReplayClock(2)
  expect(clock.advance(50000)).toMatchObject({index: 0, t: 0, moving: false, done: false})
  for (let i = 0; i < 11; i++) clock.advance(100)
  expect(clock.advance(100)).toMatchObject({index: 0, moving: true})
  for (let i = 0; i < 21; i++) clock.advance(100)
  expect(clock.advance(100)).toMatchObject({index: 1, moving: true})
  for (let i = 0; i < 40; i++) clock.advance(100)
  expect(clock.advance(100).done).toBe(true)
})
