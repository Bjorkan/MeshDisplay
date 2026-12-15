import {expect, test} from 'bun:test'
import type {Snapshot, TrafficEvent} from '../src/shared/types'
import {recentTraffic, TrafficPriority} from '../src/engine/miniature/trafficPriority'

const now = 100000000
const event = (id: string, packetRef = id, heardAt = now): TrafficEvent => ({
  id,
  packetRef,
  from: 'a',
  to: 'b',
  heardAt,
  payloadType: 4,
  confidence: 'inferred',
})
const snapshot = (trafficEvents: TrafficEvent[]) =>
  ({
    nodes: [{id: 'a'}, {id: 'b'}],
    trafficEvents,
  }) as Snapshot

test('activity deduplicates overlapping deliveries and excludes stale or out-of-scope events', () => {
  const events = [
    event('1'),
    event('1'),
    event('2', 'p', now - 16000),
    {...event('3'), to: 'outside'},
    event('4', 'p', now + 1000),
  ]
  expect(recentTraffic(snapshot(events), now).map((e) => e.id)).toEqual(['1'])
})

test('packet and hop thresholds are distinct and quiet hysteresis prevents oscillation', () => {
  const priority = new TrafficPriority()
  const five = snapshot(Array.from({length: 5}, (_, i) => event(String(i))))
  expect(priority.update(five, now)).toBe(false)
  const six = snapshot([...five.trafficEvents!, event('6')])
  expect(priority.update(six, now)).toBe(true)
  expect(priority.update(six, now + 16000)).toBe(true)
  expect(priority.update(six, now + 45000)).toBe(true)
  expect(priority.update(six, now + 46000)).toBe(false)
  const hops = snapshot(Array.from({length: 12}, (_, i) => event(String(i), 'same')))
  expect(priority.update(hops, now)).toBe(true)
  expect(priority.packets).toBe(1)
  expect(priority.legs).toBe(12)
})
