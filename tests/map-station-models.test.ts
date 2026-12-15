import {expect, test} from 'bun:test'
import {stationModelFeatures} from '../src/engine/map/stationModels'
import {symbolHeight} from '../src/engine/map/symbolHeight'

test('Beacon stations use native communication tower features with symbolic height', () => {
  const nodes = [
    {id: 'a', name: 'Repeater', kind: 'repeater', lon: 14.16, lat: 57.78, lastSeen: 0},
    {id: 'b', name: 'Invalid', kind: 'room', lon: null, lat: 57.78, lastSeen: 0},
  ]
  const features = stationModelFeatures(nodes, 15, 57.78).features
  expect(features).toHaveLength(1)
  expect(features[0]?.geometry.coordinates).toEqual([14.16, 57.78])
  expect(features[0]?.properties.class).toBe('communication_tower')
  expect(features[0]?.properties.id).toBe('a')
  expect(JSON.parse(features[0]!.properties.source_tags).height).toBe(symbolHeight(15, 57.78))
})
