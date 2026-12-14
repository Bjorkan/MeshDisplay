import {describe, expect, test} from 'bun:test'
import {MercatorCoordinate} from 'maplibre-gl'
import {localFrame} from '../src/engine/geo/mapFrame'
import {landscapeStyle} from '../src/engine/map/style'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, mapConfigSchema} from '../src/shared/mapConfig'

describe('MapLibre shared local frame', () => {
  test('station positions agree with geographic map projection to sub-metre tolerance', () => {
    const frame = localFrame(14.1618, 57.7826)
    for (const [lon, lat, height] of [
      [14.1618, 57.7826, 105.5],
      [13.89, 57.76, 240],
      [14.44, 57.85, 180],
      [15.2, 58.2, 40],
    ]) {
      const projected = frame.point(lon, lat, height).applyMatrix4(frame.transform)
      const expected = MercatorCoordinate.fromLngLat([lon, lat], height)
      const unit = expected.meterInMercatorCoordinateUnits()
      expect(Math.hypot(projected.x - expected.x, projected.y - expected.y) / unit).toBeLessThan(1)
      expect(Math.abs(projected.z - expected.z) / unit).toBeLessThan(0.5)
      const top = frame.point(lon, lat, height + 20)
      expect((top.y - frame.point(lon, lat, height).y) / frame.scale(lon, lat)).toBeCloseTo(20, 6)
    }
  })
})

const config = {
  landmarksUrl: null,
  terrainEnabled: true,
  vectorEnabled: true,
  demUrl: DEFAULT_DEM_URL,
  vectorUrl: DEFAULT_VECTOR_URL,
  demAttribution: 'DEM fixture',
  vectorAttribution: 'Vector fixture',
  exaggeration: 1.5,
}

test('map config controls optional sources and exaggeration', () => {
  expect(landscapeStyle(mapConfigSchema.parse(config)).terrain?.exaggeration).toBe(1.5)
  const disabled = landscapeStyle({...config, terrainEnabled: false, vectorEnabled: false})
  expect(disabled.terrain).toBeUndefined()
  expect(Object.keys(disabled.sources)).toEqual([])
  expect(disabled.layers.map((layer) => layer.id)).toEqual(['ground'])
  expect(() => mapConfigSchema.parse({...config, exaggeration: 0})).toThrow()
  expect(() =>
    mapConfigSchema.parse({...config, demUrl: 'https://secret:pass@example.com/tiles'}),
  ).toThrow()
})
