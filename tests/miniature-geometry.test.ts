import {expect, test} from 'bun:test'
import {
  cover,
  horizonCover,
  horizonLayers,
  tileExtent,
  containsExtent,
  HORIZON_RADIUS_M,
  chunkLevel,
  prefetchLevel,
  buildingBudget,
  buildingTerrainRange,
  cameraClipRange,
  terrainDrapeSize,
  frameAt,
  geographic,
  GRID,
  local,
  MAX_CHUNKS,
  meshLayout,
  demSampleLocation,
  terrainPositions,
  terrainEdgeMatches,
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
  expect(mesh.indices.length / 3).toBe(2 * GRID ** 2)
  expect(mesh.positions.length / 3).toBe((GRID + 1) ** 2)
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

test('DEM ownership is identical on every shared edge and corner, including overzoom', () => {
  const tile = {z: 14, x: 8835, y: 4951}
  const east = {...tile, x: tile.x + 1}
  const south = {...tile, y: tile.y + 1}
  const diagonal = {...east, y: east.y + 1}
  for (const maxzoom of [16, 14, 13, 12]) {
    for (let i = 0; i <= GRID; i++) {
      expect(demSampleLocation(tile, maxzoom, GRID, i)).toEqual(
        demSampleLocation(east, maxzoom, 0, i),
      )
      expect(demSampleLocation(tile, maxzoom, i, GRID)).toEqual(
        demSampleLocation(south, maxzoom, i, 0),
      )
    }
    expect(demSampleLocation(tile, maxzoom, GRID, GRID)).toEqual(
      demSampleLocation(diagonal, maxzoom, 0, 0),
    )
  }
  expect(demSampleLocation({z: 3, x: 7, y: 7}, 3, GRID, GRID)).toEqual({
    tile: {z: 3, x: 7, y: 7},
    u: 1,
    v: 1,
  })
})

test('actual Float32 terrain positions match exactly across adjacent tiles at regional offsets', () => {
  const frame = frameAt(14.16, 57.78)
  for (const z of [3, 10, 13, 14]) {
    const tile = tileAt(frame.x, frame.y, z)
    const size = frame.metres / 2 ** z
    const make = (sampleTile: typeof tile) => {
      const heights = new Float32Array((GRID + 1) ** 2)
      for (let y = 0; y <= GRID; y++)
        for (let x = 0; x <= GRID; x++) {
          const owner = demSampleLocation(sampleTile, 12, x, y)
          // Deliberately different source tile values; exact shared edges
          // depend on canonical ownership rather than a continuous fixture.
          heights[y * (GRID + 1) + x] =
            owner.tile.x + owner.tile.y * 0.1 + owner.u * 12 + owner.v * 5
        }
      return terrainPositions(heights, size, {tile: sampleTile, frame})
    }
    const a = make(tile)
    const b = make({...tile, x: tile.x + 1})
    const c = make({...tile, y: tile.y + 1})
    expect(terrainEdgeMatches(a, b, 'east')).toBe(true)
    expect(terrainEdgeMatches(a, c, 'south')).toBe(true)
    b[1] += 4
    expect(terrainEdgeMatches(a, b, 'east')).toBe(false)
  }
})

test('building base and roof enclose the terrain even with an interior raised vertex', () => {
  const heights = new Float32Array((GRID + 1) ** 2)
  heights[16 * (GRID + 1) + 16] = 20
  const b = {
    u: 0.5,
    v: 0.5,
    width: 0.1,
    depth: 0.1,
    height: 9,
    rotation: 0.5,
    roof: 'flat' as const,
    color: 0,
  }
  expect(buildingTerrainRange(heights, b)).toEqual({base: -0.1, top: 29})
})
test('city drapes are sharper and camera clipping has bounded depth ratios', () => {
  expect(terrainDrapeSize(12)).toBe(128)
  expect(terrainDrapeSize(13)).toBe(256)
  expect(terrainDrapeSize(14)).toBe(256)
  for (const range of [8, 650, 15000, 100000]) {
    const clip = cameraClipRange(range)
    expect(clip.near).toBeLessThan(range / 2)
    expect(clip.far).toBeGreaterThan(range)
    expect(clip.far / clip.near).toBeLessThanOrEqual(40000)
  }
})

test('adjacent LOD warms before crossing the hysteresis boundary in either direction', () => {
  expect(prefetchLevel(14.4, 13, 1)).toBe(14)
  expect(prefetchLevel(15.1, 13, 1)).toBe(14)
  expect(prefetchLevel(15.5, 14, -1)).toBe(13)
  expect(prefetchLevel(14.4, 13, -1)).toBe(12)
  expect(prefetchLevel(20, 14, 1)).toBe(14)
  expect(prefetchLevel(4, 3, -1)).toBe(3)
})

test('close terrain has nested broad and intermediate covers in every direction', () => {
  const [x, y] = world(14.16, 57.78)
  const frame = frameAt(14.16, 57.78)
  const detail = cover(x, y, 17)
  const layers = horizonLayers(detail, frame.metres)
  expect(layers).toHaveLength(2)
  expect(horizonCover(detail, frame.metres).length).toBeLessThanOrEqual(32)
  const outer = tileExtent(layers[0])
  expect(containsExtent(outer, tileExtent(layers[1]))).toBe(true)
  expect(containsExtent(tileExtent(layers[1]), tileExtent(detail))).toBe(true)
  const distance = Math.min(x - outer.minX, outer.maxX - x, y - outer.minY, outer.maxY - y)
  expect(distance * frame.metres).toBeGreaterThanOrEqual(HORIZON_RADIUS_M)
  expect(cameraClipRange(900).far).toBe(60000)
  expect(horizonLayers(cover(x, y, 4), frame.metres)).toEqual([])
})
