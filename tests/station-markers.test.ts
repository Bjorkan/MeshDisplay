import {expect, test} from 'bun:test'
import {
  createStationMarkerMaterial,
  markerColor,
  markerSize,
} from '../src/engine/miniature/stationMarkers'
import {TERRAIN_RELIEF} from '../src/shared/mapConfig'

test('distant markers retain fixed CSS pixel sizes and distinct role colours', () => {
  expect(markerSize(false)).toBe(14)
  expect(markerSize(true)).toBe(18)
  expect(
    new Set(['repeater', 'observer', 'room', 'companion'].map((kind) => markerColor(kind, false)))
      .size,
  ).toBe(4)
  const material = createStationMarkerMaterial()
  expect(material.sizeAttenuation).toBe(false)
  expect(material.depthTest).toBe(true)
  expect(material.fog).toBe(false)
  material.dispose()
})

test('relief has a single fixed design value', () => {
  expect(TERRAIN_RELIEF).toBe(2)
})
