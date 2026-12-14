import {expect, test} from 'bun:test'
import type {MapGeoJSONFeature} from 'maplibre-gl'
import {woodlandPolygons} from '../src/engine/map/vegetation'

type Input = Pick<MapGeoJSONFeature, 'geometry' | 'properties'>
const geometry = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
    [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ],
  ],
}

test('woodland adapter preserves original polygons and holes without generating tree points', () => {
  const inputs: Input[] = [
    {geometry, properties: {class: 'wood'}},
    {
      geometry: {type: 'MultiPolygon', coordinates: [geometry.coordinates]},
      properties: {class: 'wood'},
    },
    {geometry, properties: {class: 'grass'}},
    {geometry: {type: 'Point', coordinates: [2, 2]}, properties: {class: 'wood'}},
  ]
  const output = woodlandPolygons(inputs)
  expect(output.features).toHaveLength(2)
  expect(output.features[0]?.geometry).toEqual(geometry)
  expect(output.features[1]?.geometry).toEqual(inputs[1]?.geometry)
  expect(output.features.every((feature) => feature.properties.kind === 'wood')).toBe(true)
})
