import {expect, test} from 'bun:test'
import {stationFeatures, stationLabelStyle, stationMarkerStyle} from '../src/engine/map/labels'

const nodes = [
  {id: 'a', name: 'Jönköping Åäö', kind: 'repeater', lon: 14.16, lat: 57.78, lastSeen: 0},
  {id: 'b', name: 'Observer', kind: 'observer', lon: 14.2, lat: 57.79, lastSeen: 0},
  {id: 'bad', name: 'Invalid', kind: 'room', lon: null, lat: 57.78, lastSeen: 0},
]

test('native label source preserves Unicode and geographical coordinates; selected sorts first', () => {
  const features = stationFeatures(nodes, 'b').features
  expect(features.map((f) => f.id)).toEqual(['a', 'b'])
  expect(features[0]?.geometry.coordinates).toEqual([14.16, 57.78])
  expect(features.map((f) => f.properties.nodeId)).toEqual(['a', 'b'])
  expect(features[0]?.properties.name).toBe('Jönköping Åäö')
  expect(features.map((f) => f.properties.priority)).toEqual([1, 0])
})

test('native label style uses terrain height, collision placement and selected priority', () => {
  const layout = stationLabelStyle(57.78).layout
  expect(layout?.['symbol-height-anchor']).toBe('ground')
  expect(layout?.['symbol-height-offset']).toBeDefined()
  expect(layout?.['symbol-sort-key']).toEqual(['get', 'priority'])
  expect(layout?.['text-allow-overlap']).toBeUndefined()
})

test('native station markers remain visible independently of name collisions', () => {
  const marker = stationMarkerStyle(57.78)
  expect(marker.layout?.['text-allow-overlap']).toBe(true)
  expect(marker.layout?.['text-ignore-placement']).toBe(true)
  expect(marker.layout?.['symbol-height-anchor']).toBe('ground')
})
