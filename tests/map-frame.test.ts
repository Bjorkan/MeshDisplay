import {describe, expect, test} from 'bun:test'
import {MercatorCoordinate} from 'maplibre-gl'
import {cameraMatrix, originAt, localPosition} from 'maplibre-landmarks'
import {Matrix4, Vector3} from 'three'
import {localFrame} from '../src/engine/geo/mapFrame'
import {landscapeStyle} from '../src/engine/map/style'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, mapConfigSchema} from '../src/shared/mapConfig'

describe('MapLibre shared local frame', () => {
  test('station positions agree with geographic map projection to sub-metre tolerance', () => {
    const frame = localFrame(14.1618, 57.7826)
    const matrix = cameraMatrix(new Matrix4().elements, frame.origin)
    for (const [lon, lat, height] of [
      [14.1618, 57.7826, 105.5],
      [13.89, 57.76, 240],
      [14.44, 57.85, 180],
      [15.2, 58.2, 40],
    ]) {
      const projected = frame.point(lon, lat, height).applyMatrix4(matrix)
      const expected = MercatorCoordinate.fromLngLat([lon, lat], height)
      const unit = expected.meterInMercatorCoordinateUnits()
      expect(Math.hypot(projected.x - expected.x, projected.y - expected.y) / unit).toBeLessThan(1)
      expect(Math.abs(projected.z - expected.z) / unit).toBeLessThan(0.5)
      const top = frame.point(lon, lat, height + 20)
      expect((top.y - frame.point(lon, lat, height).y) / frame.scale(lon, lat)).toBeCloseTo(20, 6)
      // Landmarks changes its render origin with the camera; the same model
      // must remain aligned when the camera travels away from the site.
      const origin = originAt([15.3, 58.4])
      const rebased = frame
        .point(lon, lat, height)
        .multiplyScalar(frame.origin.scale / origin.scale)
        .add(new Vector3(...localPosition(origin, [14.1618, 57.7826])))
        .applyMatrix4(cameraMatrix(new Matrix4().elements, origin))
      expect(Math.hypot(rebased.x - expected.x, rebased.y - expected.y) / unit).toBeLessThan(1)
      expect(Math.abs(rebased.z - expected.z) / unit).toBeLessThan(0.5)
    }
  })
})

const config = {
  landmarksUrl: null,
  woodlandUrl: null,
  infrastructureUrl: null,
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
  const disabled = landscapeStyle(
    mapConfigSchema.parse({...config, terrainEnabled: false, vectorEnabled: false}),
  )
  expect(disabled.terrain).toBeUndefined()
  expect(Object.keys(disabled.sources)).toEqual([])
  expect(disabled.layers.map((layer) => layer.id)).toEqual(['ground'])
  expect(() => mapConfigSchema.parse({...config, exaggeration: 0})).toThrow()
  expect(() =>
    mapConfigSchema.parse({...config, demUrl: 'https://secret:pass@example.com/tiles'}),
  ).toThrow()
})
