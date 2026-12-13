import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, test} from 'bun:test'
import {PNG} from 'pngjs'
import {parseTerrainGrid, parseTerrainHeight, parseTerrainInfo} from '../src/shared/api'
import {MAX_MERCATOR_LAT, lonLatToTile, tileToBounds, zoomForBounds} from '../src/shared/geo'
import {createTileCache} from '../backend/geo/cache'
import {
  DEFAULT_TERRAIN_PROVIDER,
  decodeTerrarium,
  fetchTerrainTile,
  fetchTerrainImage,
  heightAt,
  heightsForBounds,
  sampleTile,
  type TerrainDeps,
} from '../backend/geo/terrain'

function terrariumPng(values: number[], width: number, height: number): Buffer {
  const png = new PNG({width, height})
  for (let i = 0; i < width * height; i++) {
    const v = values[i]! + 32768
    png.data[i * 4] = Math.floor(v / 256)
    png.data[i * 4 + 1] = Math.floor(v % 256)
    png.data[i * 4 + 2] = Math.floor((v - Math.floor(v)) * 256)
    png.data[i * 4 + 3] = 255
  }
  return PNG.sync.write(png)
}

function stubDeps(tilePng: Buffer | null, dir?: string): TerrainDeps {
  return {
    provider: DEFAULT_TERRAIN_PROVIDER,
    cache: createTileCache(dir ?? mkdtempSync(join(tmpdir(), 'meshdisplay-terrain-')), 1024 * 1024),
    timeoutMs: 5000,
    fetchFn: async () =>
      tilePng
        ? new Response(new Uint8Array(tilePng), {status: 200, headers: {etag: '"stub'}})
        : new Response('missing', {status: 404}),
  }
}

test('terrain API contracts validate shapes and reject mismatches', () => {
  expect(parseTerrainInfo({enabled: true, attribution: 'Test', maxZoom: 15})).toEqual({
    enabled: true,
    attribution: 'Test',
    maxZoom: 15,
  })
  expect(() => parseTerrainInfo({enabled: 'yes', attribution: null, maxZoom: 15})).toThrow()
  expect(parseTerrainInfo({enabled: false, attribution: null, maxZoom: 0})).toEqual({
    enabled: false,
    attribution: null,
    maxZoom: 0,
  })
  const grid = {rows: 2, cols: 2, heights: [1, null, 3, 4], zoom: 9, complete: false}
  expect(parseTerrainGrid(grid)).toEqual(grid)
  expect(() => parseTerrainGrid({...grid, heights: [1, 2, 3]})).toThrow()
  expect(() => parseTerrainGrid({...grid, complete: true})).toThrow()
  expect(parseTerrainHeight({height: 105.5, zoom: 15})).toEqual({height: 105.5, zoom: 15})
  expect(parseTerrainHeight({height: null, zoom: null})).toEqual({height: null, zoom: null})
  expect(() => parseTerrainHeight({height: 1})).toThrow()
})

test('tile math: world tile, containment and zoom selection', () => {
  expect(lonLatToTile(0, 0, 0)).toEqual({z: 0, x: 0, y: 0})
  const world = tileToBounds({z: 0, x: 0, y: 0})
  expect(world.minLon).toBe(-180)
  expect(world.maxLon).toBe(180)
  expect(world.minLat).toBeCloseTo(-MAX_MERCATOR_LAT, 10)
  expect(world.maxLat).toBeCloseTo(MAX_MERCATOR_LAT, 10)
  const lon = 14.1618
  const lat = 57.7826
  for (const z of [0, 5, 9, 12, 15]) {
    const t = lonLatToTile(lon, lat, z)
    const b = tileToBounds(t)
    expect(b.minLon).toBeLessThanOrEqual(lon)
    expect(b.maxLon).toBeGreaterThanOrEqual(lon)
    expect(b.minLat).toBeLessThanOrEqual(lat)
    expect(b.maxLat).toBeGreaterThanOrEqual(lat)
  }
  expect(lonLatToTile(180, 0, 3).x).toBe(7)
  expect(lonLatToTile(-180, 0, 3).x).toBe(0)
  const site = {minLon: 13.5, minLat: 57.5, maxLon: 14.8, maxLat: 58.0}
  const z = zoomForBounds(site, 15, 2)
  const sw = lonLatToTile(site.minLon, site.minLat, z)
  const ne = lonLatToTile(site.maxLon, site.maxLat, z)
  expect(ne.x - sw.x + 1).toBeLessThanOrEqual(2)
  expect(sw.y - ne.y + 1).toBeLessThanOrEqual(2)
  expect(zoomForBounds({minLon: -180, minLat: -85, maxLon: 180, maxLat: 85}, 15, 2)).toBe(1)
  expect(zoomForBounds({minLon: -180, minLat: -85, maxLon: 180, maxLat: 85}, 15, 1)).toBe(0)
})

test('terrarium decoding follows the documented encoding exactly', () => {
  const png = terrariumPng([100, -50.5, 0, 12.75], 2, 2)
  const decoded = decodeTerrarium(png)
  expect(decoded.size).toBe(2)
  expect([...decoded.heights]).toEqual([100, -50.5, 0, 12.75])
})

test('bilinear sampling interpolates tile interiors and clamps edges', () => {
  const h = {z: 0, x: 0, y: 0, size: 2, heights: new Float32Array([0, 10, 20, 30])}
  expect(sampleTile(h, 0, 0)).toBeCloseTo(15, 10)
  const north = (Math.atan(Math.sinh(Math.PI / 2)) * 180) / Math.PI
  expect(sampleTile(h, 0, north)).toBeCloseTo(10, 10)
  expect(sampleTile(h, -180, MAX_MERCATOR_LAT)).toBeCloseTo(0, 10)
  expect(sampleTile(h, 180, -MAX_MERCATOR_LAT)).toBeCloseTo(30, 10)
})

test('grid assembly decodes tiles and reports completeness', async () => {
  const tile = terrariumPng(new Array(256 * 256).fill(123.25), 256, 256)
  const deps = stubDeps(tile)
  const grid = await heightsForBounds(
    deps,
    {minLon: 14.0, minLat: 57.7, maxLon: 14.3, maxLat: 57.9},
    8,
  )
  expect(grid).not.toBeNull()
  expect(grid!.rows).toBe(8)
  expect(grid!.cols).toBe(8)
  expect(grid!.complete).toBe(true)
  expect(grid!.heights.every((v) => v !== null && Math.abs(v - 123.25) < 0.01)).toBe(true)

  const failing = stubDeps(null)
  const partial = await heightsForBounds(
    failing,
    {minLon: 14.0, minLat: 57.7, maxLon: 14.3, maxLat: 57.9},
    4,
  )
  expect(partial).not.toBeNull()
  expect(partial!.complete).toBe(false)
  expect(partial!.heights.every((v) => v === null)).toBe(true)

  expect(
    await heightsForBounds(deps, {minLon: 15, minLat: 57, maxLon: 14, maxLat: 58}, 4),
  ).toBeNull()
  const clamped = await heightsForBounds(deps, {minLon: 0, minLat: 0, maxLon: 4, maxLat: 4}, 200)
  expect(clamped).not.toBeNull()
  expect(clamped!.rows).toBe(64)
  expect(clamped!.cols).toBe(64)
})

test('single-point height prefers detail tiles and falls back to parents', async () => {
  const tile = terrariumPng(new Array(256 * 256).fill(200), 256, 256)
  const seen: string[] = []
  const deps = stubDeps(tile)
  const counting: TerrainDeps = {
    ...deps,
    fetchFn: async (input: string) => {
      seen.push(input)
      return deps.fetchFn!(input)
    },
  }
  const result = await heightAt(counting, 14.1618, 57.7826)
  expect(result).not.toBeNull()
  expect(result!.height).toBeCloseTo(200, 6)
  expect(result!.zoom).toBe(15)
  expect(seen[0]).toContain('/15/')

  const failing = stubDeps(null)
  expect(await heightAt(failing, 14.1618, 57.7826)).toBeNull()
  expect(await heightAt(counting, Number.NaN, 0)).toBeNull()
})

test('tile cache stores hits, remembers 404s and evicts oldest first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshdisplay-cache-'))
  const cache = createTileCache(dir, 512)
  expect(cache.get('h/1/2/3')).toBeNull()
  cache.put('h/1/2/3', Buffer.from([1, 2, 3, 4]), '"a"')
  expect(cache.get('h/1/2/3')).toMatchObject({etag: '"a"', negative: false})
  expect(cache.get('h/1/2/3')!.data).toEqual(Buffer.from([1, 2, 3, 4]))
  cache.put('h/1/2/4', null, null)
  expect(cache.get('h/1/2/4')).toMatchObject({negative: true})
  // Metadata counts towards the budget as well as payloads.
  cache.put('h/2/0/0', Buffer.alloc(200, 1), null)
  cache.put('h/2/0/1', Buffer.alloc(200, 2), null)
  cache.put('h/2/0/2', Buffer.alloc(200, 3), null)
  expect(cache.get('h/2/0/0')).toBeNull()
  expect(cache.get('h/2/0/2')!.data).toEqual(Buffer.alloc(200, 3))
  for (let i = 0; i < 100; i++) cache.put('missing/0/0/' + i, null, null)
  expect(cache.get('missing/0/0/0')).toBeNull()
  expect(cache.get('missing/0/0/99')?.negative).toBe(true)
})

test('fetch path uses the cache and records upstream 404s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshdisplay-fetch-'))
  const tile = terrariumPng(new Array(256 * 256).fill(50), 256, 256)
  let calls = 0
  const deps = stubDeps(tile, dir)
  const counting: TerrainDeps = {
    ...deps,
    fetchFn: async (input: string) => {
      calls++
      return deps.fetchFn!(input)
    },
  }
  const first = await fetchTerrainTile(counting, 9, 100, 200)
  const second = await fetchTerrainTile(counting, 9, 100, 200)
  expect(first?.heights[0]).toBeCloseTo(50, 6)
  expect(second?.heights[0]).toBeCloseTo(50, 6)
  expect(calls).toBe(1)
  const original = await fetchTerrainImage(counting, 9, 100, 200)
  expect(original.data).toEqual(tile)
  expect(calls).toBe(1)

  const missing = stubDeps(null, dir)
  expect(await fetchTerrainTile(missing, 9, 101, 201)).toBeNull()
  expect(await fetchTerrainTile(missing, 9, 101, 201)).toBeNull()
})
