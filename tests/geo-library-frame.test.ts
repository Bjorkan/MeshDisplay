import {expect, test} from 'bun:test'
import {Map as TerrainMap} from 'three-map-terrain'
import {LEGACY_UNITS_PER_METER, tileWidthMeters} from '../src/engine/geo/geographic'
import {createWorldFrame} from '../src/engine/geo/worldFrame'
import {
  tileFrameForStatus,
  type GeographicStatus,
} from '../src/engine/terrain/GeographicWorld'

const SITE = {lat: 57.7826, lon: 14.1618, radiusKm: 50}
const TILE_SIZE = 600

function makeFrame(site: typeof SITE, zoom: number) {
  // Construct the real pinned terrain engine without init() or network IO.
  const map = new TerrainMap({
    source: {api: 'none'},
    location: {lat: site.lat, lon: site.lon},
    options: {
      nTiles: 3,
      zoom,
      tileSize: TILE_SIZE,
      tileSegments: 64,
      exaggeration: 3,
      baseAltitude: 0,
    },
  })
  const status: GeographicStatus = {
    map,
    ready: true,
    enabled: true,
    error: null,
    scaleK: (tileWidthMeters(site.lat, zoom) / TILE_SIZE) * LEGACY_UNITS_PER_METER,
    zoom,
    progress: 1,
    coverage: 'ready',
  }
  const tile = tileFrameForStatus(status)
  if (!tile) throw new Error('Expected an active terrain frame')
  return {map, tile, frame: createWorldFrame(site, tile)}
}

test('real terrain map anchors site origin at world zero without fetching tiles', () => {
  for (const zoom of [9, 14, 15]) {
    const {map, frame, tile} = makeFrame(SITE, zoom)
    const world = frame.geoToWorld(SITE.lon, SITE.lat, 0)
    expect(world).not.toBeNull()
    expect(world![0]).toBeCloseTo(0, 9)
    expect(world![1]).toBeCloseTo(0, 9)
    expect(world![2]).toBeCloseTo(0, 9)
    expect(tile.ground({lon: SITE.lon, lat: SITE.lat})).toBeUndefined()
    expect(Object.keys(map.tileCache)).toHaveLength(0)
    map.clean()
  }
})

test('real library frame round-trips east/north/altitude across tile edges and LODs', () => {
  const locations = [
    {lat: SITE.lat + 0.002, lon: SITE.lon + 0.003, heightM: 123.45},
    {lat: SITE.lat - 0.02, lon: SITE.lon - 0.04, heightM: -12},
    {lat: SITE.lat + 0.15, lon: SITE.lon + 1, heightM: 700},
  ]
  for (const zoom of [9, 14, 15]) {
    const {map, frame, tile} = makeFrame(SITE, zoom)
    for (const location of locations) {
      const actual = frame.geoToWorld(location.lon, location.lat, location.heightM)
      expect(actual).not.toBeNull()
      const projected = tile.position(location)
      // Landmark, station, link endpoint and terrain all share the same
      // physical frame. Compare against the library, not legacy offsets.
      const expected = [
        (projected.x - tile.origin.x) * tile.scaleK,
        (projected.z - tile.origin.z) * tile.scaleK,
        -(projected.y - tile.origin.y) * tile.scaleK,
      ]
      for (let i = 0; i < 3; i++) {
        expect(Math.abs(actual![i] - expected[i]) * 1000).toBeLessThan(0.001)
      }
      const back = frame.worldToGeo(actual!)
      expect(back).not.toBeNull()
      expect(back!.lat).toBeCloseTo(location.lat, 7)
      expect(back!.lon).toBeCloseTo(location.lon, 7)
      expect(back!.heightM).toBeCloseTo(location.heightM, 7)
    }
    expect(Object.keys(map.tileCache)).toHaveLength(0)
    map.clean()
  }
})

test('real library frame preserves east, north and physical height directions at high latitude', () => {
  const site = {...SITE, lat: 78.25, lon: 18.3}
  const {map, frame} = makeFrame(site, 14)
  const east = frame.geoToWorld(site.lon + 0.002, site.lat)!
  const north = frame.geoToWorld(site.lon, site.lat + 0.002)!
  const up = frame.geoToWorld(site.lon, site.lat, 100)!
  expect(east[0]).toBeGreaterThan(0)
  expect(north[2]).toBeLessThan(0)
  expect(up[1]).toBeCloseTo(0.3, 6)
  expect(frame.worldToGeo(north)?.lat).toBeCloseTo(site.lat + 0.002, 7)
  expect(Object.keys(map.tileCache)).toHaveLength(0)
  map.clean()
})
