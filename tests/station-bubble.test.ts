import {expect, test} from 'bun:test'
import type {Node, Snapshot, TrafficEvent} from '../src/shared/types'
import {
  stationBubbleContent,
  stationInfo,
  neighborSignal,
} from '../src/engine/miniature/stationBubble'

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

test('station panel uses measured pair quality, not an unrelated strong link', () => {
  const a: Node = {
    id: 'a',
    name: 'A',
    kind: 'repeater',
    lat: 57,
    lon: 14,
    lastSeen: 100000,
    details: {radio: '869.618,62.5,8', meshmapper: {iata: 'JKG', scopes: ['se-jkp']}},
  }
  const b: Node = {...a, id: 'b', name: 'B', details: undefined}
  const data = {
    nodes: [a, b],
    links: [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        time: 100000,
        confidence: 'inferred',
        quality: {
          snr: -7,
          rssi: -118,
          samples: 3,
          lastSeen: 100000,
          source: 'receptions',
          direction: 'directed',
        },
      },
    ],
  } as Snapshot
  expect(neighborSignal(data, 'a', 'b')).toMatchObject({strength: 'Weak', snr: -7, rssi: -118})
  expect(neighborSignal(data, 'a', 'missing')).toEqual({strength: 'Not measured'})
  const info = stationInfo(a, data, 100000, 'b')
  expect(info.mesh).toContainEqual(['Scopes', 'se-jkp'])
  expect(info.neighbor?.rows).toContainEqual(['RSSI', '-118 dBm'])
})
