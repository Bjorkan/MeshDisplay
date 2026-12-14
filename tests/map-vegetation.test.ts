import {expect, test} from 'bun:test'
import {insideArea, treeCandidates} from '../src/engine/map/vegetationGrid'

test('forest polygon samples respect holes and multipolygons', () => {
  const coordinates = [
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
  ]
  expect(insideArea(2, 2, {type: 'Polygon', coordinates})).toBe(true)
  expect(insideArea(5, 5, {type: 'Polygon', coordinates})).toBe(false)
  expect(insideArea(11, 5, {type: 'MultiPolygon', coordinates: [coordinates]})).toBe(false)
})

test('forest candidates are bounded, stable and ordered nearest first', () => {
  const trees = treeCandidates(14.16, 57.78)
  expect(trees).toHaveLength(361)
  expect(trees).toEqual(treeCandidates(14.16, 57.78))
  expect(trees[0]?.distance).toBe(0)
  expect(trees.every((tree) => tree.height >= 9 && tree.height <= 15)).toBe(true)
})
