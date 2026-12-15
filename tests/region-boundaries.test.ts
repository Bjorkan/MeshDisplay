import {expect, test} from 'bun:test'
import {
  insideBoundaries,
  segmentInsideBoundaries,
  type RegionBoundary,
} from '../src/shared/regionBoundaries'
const b: RegionBoundary = {
  iata: 'JKG',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
        [0, 0],
      ],
      [
        [1, 1],
        [3, 1],
        [3, 3],
        [1, 3],
        [1, 1],
      ],
    ],
  },
}
test('polygon holes and borders constrain stations and links', () => {
  expect(insideBoundaries([b], {lon: 0, lat: 2})).toBe(true)
  expect(insideBoundaries([b], {lon: 2, lat: 2})).toBe(false)
  expect(insideBoundaries([b], {lon: 5, lat: 2})).toBe(false)
  expect(segmentInsideBoundaries([b], {lon: 0.5, lat: 2}, {lon: 3.5, lat: 2})).toBe(false)
  expect(segmentInsideBoundaries([b], {lon: 0.5, lat: 0.5}, {lon: 3.5, lat: 0.5})).toBe(true)
})
