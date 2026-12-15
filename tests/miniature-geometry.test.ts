import {expect, test} from 'bun:test'
import {
  cover,
  chunkLevel,
  buildingBudget,
  frameAt,
  geographic,
  GRID,
  local,
  MAX_CHUNKS,
  meshLayout,
  parentTile,
  sampleDem,
  surfaceHeight,
  terrarium,
  tileAt,
  tileUrl,
  world,
} from '../src/engine/miniature/geometry'

test('regional projection and tile parent preserve coordinates', () => {
  const [x, y] = world(14.16, 57.78)
  const [lon, lat] = geographic(x, y)
  expect(lon).toBeCloseTo(14.16, 8)
  expect(lat).toBeCloseTo(57.78, 8)
  expect(local(frameAt(14.16, 57.78), 14.16, 57.78)).toEqual([0, 0])
  const p = parentTile({z: 14, x: 13, y: 7}, 12)
  expect(p).toEqual({tile: {z: 12, x: 3, y: 1}, u: 0.25, v: 0.75, scale: 0.25})
  expect(tileAt(x, y, 14).z).toBe(14)
  expect(tileUrl('https://tiles/{z}/{x}/{y}.png', {z: 3, x: 1, y: 2}, 'tms')).toBe(
    'https://tiles/3/1/5.png',
  )
})

test('camera cover is bounded and high zoom uses the same tiles', () => {
  const [x, y] = world(14.16, 57.78)
  expect(cover(x, y, 17)).toHaveLength(MAX_CHUNKS)
  expect(cover(x, y, 17)).toEqual(cover(x, y, 20))
  expect(cover(x, y, 14)[0]).toEqual(tileAt(x, y, 13))
})

test('Terrarium and surface interpolation preserve ground anchors including sea level', () => {
  expect(terrarium(128, 0, 0)).toBe(0)
  expect(terrarium(128, 150, 128)).toBe(150.5)
  const pixels = new Uint8ClampedArray([128, 0, 0, 255, 128, 100, 0, 255])
  expect(sampleDem(pixels, 2, 1, 0.5, 0)).toBe(50)
  const heights = new Float32Array((GRID + 1) ** 2)
  heights[1] = 10
  heights[GRID + 1] = 20
  heights[GRID + 2] = 100
  expect(surfaceHeight(heights, 0.25 / GRID, 0.25 / GRID)).toBe(7.5)
  expect(surfaceHeight(heights, 0.75 / GRID, 0.75 / GRID)).toBe(57.5)
  const mesh = meshLayout(heights, 1000)
  expect(mesh.indices.length / 3).toBe(2 * GRID ** 2 + 8 * GRID)
  expect(mesh.positions.length / 3).toBe((GRID + 1) ** 2 + 4 * (GRID + 1))
  expect(Math.max(...mesh.indices)).toBeLessThan(mesh.positions.length / 3)
})

test('LOD hysteresis prevents repeated threshold changes and city budget increases', () => {
  expect(chunkLevel(15.1, 13)).toBe(13)
  expect(chunkLevel(15.3, 13)).toBe(14)
  expect(chunkLevel(14.9, 14)).toBe(14)
  expect(chunkLevel(14.7, 14)).toBe(13)
  expect(chunkLevel(19, 13)).toBe(14)
  expect(buildingBudget(13)).toBe(240)
  expect(buildingBudget(14)).toBe(512)
})
