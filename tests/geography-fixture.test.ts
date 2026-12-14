import {expect, test} from 'bun:test'
import {
  buildingsFromVectorTile,
  roadsFromVectorTile,
  vegetationFromVectorTile,
  waterFromVectorTile,
} from 'three-map-terrain'
import {decodeTerrarium, sampleTile} from '../backend/geo/terrain'
import {geographyFixture} from '../scripts/geography-fixture'
import {serveFixture} from '../scripts/terrain-fixture'

const provider = 'http://127.0.0.1:3001'
const get = (path: string) => serveFixture(new Request(provider + path))
// Fixed external control address of the survey station on the z14 meridian.
const east = {z: 14, x: 8836, y: 4953}
const west = {...east, x: east.x - 1}

test('fixture advertises its synthetic data, coordinate controls and bounded resources', async () => {
  const metadata = await get('/fixture.json').json()
  expect(metadata.version).toBe('qa-neighborhood-v1')
  expect(metadata.station).toEqual({lon: 14.150390625, lat: 57.78, groundHeightM: 120})
  const tileJson = await get('/tilejson.json').json()
  expect(tileJson.tiles).toEqual([provider + '/vectors/{z}/{x}/{y}.pbf'])
  expect(tileJson.attribution).toBe(metadata.attribution)
  for (const path of [
    '/14/8836/4953.jpg',
    '/15/32768/3.png',
    '/vectors/15/8836/4953.pbf',
    '/oops',
  ]) {
    expect(get(path).status).toBe(404)
  }
})

test('Terrarium heights meet the surveyed station elevation and join across the tile seam', async () => {
  const load = async (x: number) =>
    decodeTerrarium(Buffer.from(await get('/14/' + x + '/4953.png').arrayBuffer()))
  const left = await load(west.x)
  const right = await load(east.x)
  expect(right.width).toBe(256)
  expect(right.height).toBe(256)
  expect(right.heights).not.toEqual(left.heights)
  for (let row = 0; row < right.height; row++) {
    expect(right.heights[row * 256]).toBe(left.heights[row * 256 + 255])
  }
  expect(
    sampleTile({...right, ...east}, geographyFixture.station.lon, geographyFixture.station.lat),
  ).toBe(120)
  expect(Math.max(...right.heights)).toBeGreaterThan(140)
})

test('production layer decoders recover the lake island, bridge, woods and surveyed building', async () => {
  const response = get('/vectors/14/8836/4953.pbf')
  expect(response.headers.get('Content-Type')).toBe('application/vnd.mapbox-vector-tile')
  const bytes = await response.arrayBuffer()
  expect(bytes).toEqual(await get('/vectors/14/8836/4953.pbf').arrayBuffer())
  const [lake] = await waterFromVectorTile(bytes, east)
  expect(lake.geometry.coordinates).toHaveLength(2)
  expect(lake.kind).toBe('lake')
  const buildings = await buildingsFromVectorTile(bytes, east)
  const house = buildings.find((b) => b.id === geographyFixture.landmark.featureId)!
  expect(house.height).toBe(geographyFixture.landmark.heightM)
  expect(house.properties['roof:shape']).toBe('gabled')
  if (house.geometry.type !== 'Polygon') throw new Error('Expected one landmark footprint')
  const corners = house.geometry.coordinates[0]
  expect(
    (Math.min(...corners.map((p) => p[0])) + Math.max(...corners.map((p) => p[0]))) / 2,
  ).toBeCloseTo(geographyFixture.landmark.lon, 5)
  expect(
    (Math.min(...corners.map((p) => p[1])) + Math.max(...corners.map((p) => p[1]))) / 2,
  ).toBeCloseTo(geographyFixture.landmark.lat, 5)
  expect((await vegetationFromVectorTile(bytes, east)).map((f) => f.id)).toEqual([10])
  const eastRoads = await roadsFromVectorTile(bytes, east)
  const bridge = eastRoads.find((f) => f.id === 21)!
  expect(bridge.bridge).toBe(true)
  expect(bridge.layer).toBe(1)
  const westBytes = await get('/vectors/14/8835/4953.pbf').arrayBuffer()
  const westRoads = await roadsFromVectorTile(westBytes, west)
  const left = westRoads.find((f) => f.id === 20)!.geometry.coordinates
  const right = eastRoads.find((f) => f.id === 20)!.geometry.coordinates
  expect(left.at(-1)).toEqual(right[0])
  expect(right[0][0]).toBe(geographyFixture.origin.lon)
})
