import {expect, test} from 'bun:test'
import {
  createWorldFrame,
  libraryToWorld,
  worldToLibrary,
  terrainWorldOffset,
  type TileFrame,
} from '../src/engine/geo/worldFrame'

const site = {lon: 14.1618, lat: 57.7826, radiusKm: 50}
const tile: TileFrame = {
  scaleK: 0.05,
  origin: {x: 240, y: -180, z: 0},
  zoom: 9,
  exaggeration: 3,
  baseAltitudeM: 0,
  position: ({lon, lat, heightM}) => ({
    x: 240 + (lon - site.lon) * 1200,
    y: -180 + (lat - site.lat) * 2220,
    z: (heightM * 0.003) / 0.05,
  }),
  location: ({x, y, z}) => ({
    lon: site.lon + (x - 240) / 1200,
    lat: site.lat + (y + 180) / 2220,
    heightM: (z * 0.05) / 0.003,
  }),
  ground: ({lon, lat}) => ({
    x: 240 + (lon - site.lon) * 1200,
    y: -180 + (lat - site.lat) * 2220,
    z: 12,
  }),
}

test('library transform uses exactly the rendered group axes and scale', () => {
  const p = {x: 4, y: 6, z: 8}
  expect(libraryToWorld(p, 0.25)).toEqual([1, 2, -1.5])
  expect(worldToLibrary([1, 2, -1.5], 0.25)).toEqual(p)
  const origin = {x: 4, y: 6, z: 0}
  expect(terrainWorldOffset(origin, 0.25)).toEqual([-1, 0, 1.5])
  expect(libraryToWorld(p, 0.25, origin)[0]).toBe(0)
  expect(worldToLibrary([0, 2, 0], 0.25, origin)).toEqual(p)
})

test('tile frame uses engine projection and round-trips true height', () => {
  const frame = createWorldFrame(site, tile)
  const origin = frame.geoToWorld(site.lon, site.lat)
  expect(origin?.[0]).toBeCloseTo(0)
  expect(origin?.[2]).toBeCloseTo(0)
  const point = frame.geoToWorld(site.lon + 0.1, site.lat + 0.1, 200)!
  expect(point[0]).toBeCloseTo(6)
  expect(point[1]).toBeCloseTo(0.6)
  expect(point[2]).toBeCloseTo(-11.1)
  const back = frame.worldToGeo(point)!
  expect(back.lon).toBeCloseTo(site.lon + 0.1, 8)
  expect(back.lat).toBeCloseTo(site.lat + 0.1, 8)
  expect(back.heightM).toBeCloseTo(200, 8)
})

test('anchor comes from the actual mesh, not a fallback grid or mixed X/Z', () => {
  const frame = createWorldFrame(site, tile)
  const anchor = frame.sampleGround(site.lon + 0.1, site.lat + 0.1, 999)!
  expect(anchor.point[0]).toBeCloseTo(6)
  expect(anchor.point[1]).toBeCloseTo(0.6)
  expect(anchor.point[2]).toBeCloseTo(-11.1)
  expect(anchor.heightM).toBeCloseTo(200)
  expect(anchor.source).toBe('rendered')
  expect(anchor.zoom).toBe(9)
  const missing = createWorldFrame(site, {...tile, ground: () => undefined})
  expect(missing.sampleGround(site.lon, site.lat, 999)).toBeNull()
})

test('fallback preserves unknown height and supports wrapped longitude', () => {
  const frame = createWorldFrame({...site, lon: 179.9}, null)
  const anchor = frame.sampleGround(-179.9, site.lat, null)!
  expect(anchor.source).toBe('unknown')
  expect(anchor.heightM).toBeNull()
  expect(anchor.point[1]).toBe(0)
  expect(Math.abs(anchor.point[0])).toBeLessThan(20)
  expect(frame.worldToGeo(anchor.point)?.lon).toBeCloseTo(-179.9, 8)
  expect(frame.sampleGround(null, site.lat, 5)).toBeNull()
  expect(frame.geoToWorld(14, 89)).toBeNull()
  expect(frame.geoToWorld(NaN, site.lat)).toBeNull()
})

test('unsupported tile antimeridian crossing degrades explicitly', () => {
  const frame = createWorldFrame({...site, lon: 179.9}, tile)
  expect(frame.geoToWorld(-179.9, site.lat)).toBeNull()
  expect(frame.geoToWorld(180, site.lat)).toBeNull()
})
