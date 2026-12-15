import {expect, test} from 'bun:test'
import type {Node, Snapshot, TrafficEvent} from '../src/shared/types'
import {stationBubbleContent} from '../src/engine/miniature/stationBubble'

test('station bubbles count unique recent resolved hops, never total RF activity', () => {
  const node: Node = {id: 'a', name: 'Repeater A', kind: 'repeater', lat: 57, lon: 14, lastSeen: 0}
  const leg = (id: string, from: string, to: string, heardAt: number): TrafficEvent => ({
    id,
    from,
    to,
    heardAt,
    confidence: 'inferred',
    payloadType: 4,
  })
  const incoming = leg('1', 'b', 'a', 90000)
  const data = {
    trafficEvents: [incoming, incoming, leg('2', 'a', 'c', 99000), leg('3', 'b', 'a', 1000)],
  } as unknown as Snapshot
  expect(stationBubbleContent(node, data, 100000)).toEqual({
    name: 'Repeater A',
    kind: 'Repeater',
    activity: 'Observed 15s: ↓ 1  ↑ 1',
  })
  expect(stationBubbleContent(node, data, 130000).activity).toBe('No resolved hops in 15s')
})
