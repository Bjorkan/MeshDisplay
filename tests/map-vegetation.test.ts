import {expect, test} from 'bun:test'
import {insideArea, treeCandidates, treeFeatureId} from '../src/engine/map/vegetationGrid'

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

test('near forest LOD is denser while retaining stable shared tree coordinates', () => {
  const coarse = treeCandidates(14.16, 57.78, 14)
  const fine = treeCandidates(14.16, 57.78, 18)
  const key = (tree: (typeof fine)[number]) =>
    [tree.lon, tree.lat, tree.height, tree.variant].join(',')
  const coarseKeys = new Set(coarse.map(key))
  expect(fine.some((tree) => coarseKeys.has(key(tree)))).toBe(true)
  expect(fine).toHaveLength(361)
  const span = (trees: typeof fine) =>
    Math.max(...trees.map((tree) => tree.lat)) - Math.min(...trees.map((tree) => tree.lat))
  expect(span(fine)).toBeLessThan(span(coarse) / 3)
})

test('woodland point IDs survive numeric vector tile encoding without collisions', () => {
  const points = treeCandidates(14.16, 57.78, 18)
  const ids = points.map(({lon, lat}) => treeFeatureId(lon, lat))
  expect(ids.every(Number.isSafeInteger)).toBe(true)
  expect(new Set(ids).size).toBe(points.length)
})
