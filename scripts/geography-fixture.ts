import type * as GeoJSON from 'geojson'
import {GeoJSONVT} from '@maplibre/geojson-vt'
import {fromGeojsonVt} from '@maplibre/vt-pbf'
import {PNG} from 'pngjs'
import {EARTH_CIRCUMFERENCE_M, localMetersToWgs84} from '../src/engine/geo/geographic'
import {QA_FIXTURE_VERSION} from '../src/shared/readiness'

const origin = {lat: 57.78, lon: 14.150390625, radiusKm: 1}
export const geographyFixture = {
  version: QA_FIXTURE_VERSION,
  attribution: 'MeshDisplay synthetic QA geography',
  seed: 1,
  origin,
  station: {lat: origin.lat, lon: origin.lon, groundHeightM: 120},
  // Centre of the 16 × 12 m house, 38 m east and 35 m north of the station.
  landmark: {...localMetersToWgs84({eastM: 38, northM: 35}, origin), featureId: 31, heightM: 7},
  vectorMaxZoom: 14,
  terrainMaxZoom: 15,
}

type Offset = [number, number]
function coordinates([eastM, northM]: Offset): GeoJSON.Position {
  const {lon, lat} = localMetersToWgs84({eastM, northM}, origin)
  return [lon, lat]
}
function ring(points: Offset[]) {
  return [...points, points[0]].map(coordinates)
}
function rectangle(w: number, s: number, e: number, n: number): Offset[] {
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
  ]
}
function polygon(
  id: number,
  properties: GeoJSON.GeoJsonProperties,
  outline: Offset[],
  hole?: Offset[],
): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    properties,
    geometry: {type: 'Polygon', coordinates: hole ? [ring(outline), ring(hole)] : [ring(outline)]},
  }
}
function road(
  id: number,
  points: Offset[],
  properties: GeoJSON.GeoJsonProperties = {},
): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    properties: {class: 'minor', ...properties},
    geometry: {type: 'LineString', coordinates: points.map(coordinates)},
  }
}

// East-west road crosses the z14 tile boundary at the station longitude.
// Split its bridge at the two banks. The island sits north of the bridge.
const features = {
  water: [
    polygon(
      1,
      {class: 'lake'},
      [
        [100, -85],
        [230, -85],
        [275, -25],
        [240, 60],
        [175, 100],
        [100, 70],
      ],
      rectangle(155, 15, 183, 42).reverse(),
    ),
  ],
  landcover: [
    polygon(10, {class: 'wood'}, [
      [-280, 100],
      [80, 100],
      [145, 160],
      [250, 200],
      [230, 330],
      [-280, 320],
    ]),
    polygon(11, {class: 'grass'}, rectangle(-290, -200, 245, -125)),
  ],
  landuse: [polygon(12, {class: 'residential'}, rectangle(-180, -95, 85, 90))],
  transportation: [
    road(20, [
      [-230, -25],
      [100, -25],
    ]),
    road(
      21,
      [
        [100, -25],
        [275, -25],
      ],
      {brunnel: 'bridge', layer: 1},
    ),
    road(22, [
      [275, -25],
      [335, -25],
    ]),
    road(23, [
      [-52, -200],
      [-52, -25],
      [-52, 68],
    ]),
    road(
      24,
      [
        [-52, 68],
        [-64, 75],
        [-64, 88],
        [-52, 95],
        [-40, 88],
        [-40, 75],
        [-52, 68],
      ],
      {class: 'service'},
    ),
  ],
  building: [
    polygon(30, {render_height: 5, 'roof:shape': 'flat'}, rectangle(-98, -3, -79, 10)),
    polygon(31, {render_height: 7, 'roof:shape': 'gabled'}, rectangle(30, 29, 46, 41)),
    polygon(32, {render_height: 12, 'roof:shape': 'hipped'}, rectangle(-9, -75, 9, -60)),
  ],
}
const extent = 4096
const layers = Object.entries(features).map(([name, features]) => ({
  name,
  index: new GeoJSONVT(
    {type: 'FeatureCollection', features},
    {
      extent,
      maxZoom: geographyFixture.vectorMaxZoom,
      indexMaxZoom: 0,
      tolerance: 0,
      buffer: 0,
    },
  ),
}))

export function fixtureVectorTile(z: number, x: number, y: number) {
  const tiles = Object.fromEntries(
    layers.map(({name, index}) => [name, index.getTile(z, x, y) ?? {features: []}]),
  )
  return fromGeojsonVt(tiles, {version: 2, extent})
}

export function fixtureTileJson(providerOrigin: string) {
  return {
    tilejson: '3.0.0',
    name: geographyFixture.version,
    attribution: geographyFixture.attribution,
    minzoom: 0,
    maxzoom: geographyFixture.vectorMaxZoom,
    tiles: [providerOrigin + '/vectors/{z}/{x}/{y}.pbf'],
    vector_layers: [
      {id: 'water', fields: {class: 'String'}},
      {id: 'landcover', fields: {class: 'String'}},
      {id: 'landuse', fields: {class: 'String'}},
      {id: 'transportation', fields: {class: 'String', brunnel: 'String', layer: 'Number'}},
      {id: 'building', fields: {render_height: 'Number', 'roof:shape': 'String'}},
    ],
  }
}

const size = 256
const radians = (origin.lat * Math.PI) / 180
const originX = (origin.lon + 180) / 360
const originY = (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2
const localCircumference = EARTH_CIRCUMFERENCE_M * Math.cos(radians)

export function fixtureTerrainTile(z: number, x: number, y: number) {
  const png = new PNG({width: size, height: size})
  const count = 2 ** z
  for (let row = 0; row < size; row++) {
    const north = (originY - (y + row / (size - 1)) / count) * localCircumference
    for (let col = 0; col < size; col++) {
      const east = ((x + col / (size - 1)) / count - originX) * localCircumference
      // A level neighbourhood and lake, with continuous hills beyond the shore.
      const rise = Math.min(1, Math.max(0, (Math.hypot(east, north) - 320) / 1300))
      const wave = Math.sin(east / 1450 + geographyFixture.seed) * Math.cos(north / 1700)
      const height = geographyFixture.station.groundHeightM + rise * (50 + 45 * wave)
      const encoded = Math.round((height + 32768) * 256)
      const offset = (row * size + col) * 4
      png.data[offset] = encoded >> 16
      png.data[offset + 1] = (encoded >> 8) & 255
      png.data[offset + 2] = encoded & 255
      png.data[offset + 3] = 255
    }
  }
  return PNG.sync.write(png)
}
