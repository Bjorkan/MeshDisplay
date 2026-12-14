import {expect, test} from 'bun:test'
import {SourceTiles} from '../node_modules/three-map-terrain/src/sources/source-tiles'
import {VectorTiles} from '../node_modules/three-map-terrain/src/sources/vector-tiles'
import {WaterSource} from '../node_modules/three-map-terrain/src/layers/water/water-source'
import {
  MAX_MERCATOR_LAT,
  VECTOR_SOURCE_MIN_ZOOM,
  zoomForSiteRadius,
} from '../src/engine/geo/geographic'

/**
 * QA-01 regression: the vector source must serve the terrain's own zoom at
 * every supported site. The library (`TileFeatureSource` with custom tiles)
 * defaults a source to minZoom 14 and `SourceTiles.covering` refuses
 * sources more than two levels deeper than the terrain tile — at map zoom
 * 11 (8 km region) that silently emptied water/roads/buildings/vegetation
 * (features 0, meshes 0). Vector layers in `GeographicWorld` must therefore
 * pass an explicit source `minZoom` at or below the shallowest map zoom
 * (wired in PR #2/#3; this PR #1 candidate only pins the floor value and
 * the library mechanism).
 */
test('source floor covers the whole supported site envelope', () => {
  const radii = [1, 8, 35, 50, 250]
  const lats = [0, 57.78, -33.8, MAX_MERCATOR_LAT, -MAX_MERCATOR_LAT]
  for (const radiusKm of radii) {
    for (const lat of lats) {
      expect(VECTOR_SOURCE_MIN_ZOOM <= zoomForSiteRadius(radiusKm, lat, 3, 15)).toBe(true)
    }
  }
  // The QA-01 poses the E2E exercises: 8 km region and 1 km station.
  expect(zoomForSiteRadius(8, 57.78, 3, 15)).toBe(11)
  expect(zoomForSiteRadius(1, 57.78, 3, 15)).toBe(14)
  expect(VECTOR_SOURCE_MIN_ZOOM).toBeLessThanOrEqual(11)
})

test('covering() yields source tiles at every zoom the map can select', () => {
  const source = new SourceTiles('Buildings', async () => [])
  for (let z = VECTOR_SOURCE_MIN_ZOOM; z <= 15; z++) {
    const keys = source.covering({z, x: 1, y: 1}, VECTOR_SOURCE_MIN_ZOOM, 14)
    expect(keys.length).toBeGreaterThan(0)
  }
  // Explicit trap assertions independent of the constant's value: with the
  // library default (14) a regional terrain zoom yields nothing, with the
  // floor it yields tiles.
  expect(source.covering({z: 11, x: 1, y: 1}, 14, 14).length).toBe(0)
  expect(source.covering({z: 11, x: 1, y: 1}, 4, 14).length).toBeGreaterThan(0)
})

test('library default source minZoom is 14 for custom tiles: explicit floor required', () => {
  // Documents the trap, pinned to three-map-terrain@3.5.7: `source:
  // {tiles}` without minZoom defaults to 14, so omitting the explicit
  // floor reintroduces the regional empty-layer failure. No fetch happens.
  const shared = new VectorTiles({
    url: 'http://127.0.0.1:3001/vectors/{z}/{x}/{y}.pbf',
    schema: 'openmaptiles',
    maxZoom: 14,
  })
  expect(shared.api).toBe('custom')
  const implicit = new WaterSource({tiles: shared})
  expect(implicit.minZoom).toBe(14)
  const explicit = new WaterSource({tiles: shared, minZoom: VECTOR_SOURCE_MIN_ZOOM})
  expect(explicit.minZoom).toBe(VECTOR_SOURCE_MIN_ZOOM)
})
