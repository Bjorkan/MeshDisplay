import {describe, expect, test} from 'bun:test'
import {terrainAnchor, validMapCoordinate} from '../src/engine/geo/mapElevation'

describe('MapLibre terrain anchors', () => {
  test('preserves physical height and model offset under visual exaggeration', () => {
    expect(terrainAnchor(360, 1.5, 20)).toEqual({
      groundMeters: 240,
      renderedGroundMeters: 360,
      modelBaseMeters: 380,
    })
  })

  test('distinguishes missing terrain from sea level and negative elevation', () => {
    expect(terrainAnchor(null, 1)).toBeNull()
    expect(terrainAnchor(undefined, 1)).toBeNull()
    expect(terrainAnchor(0, 1)?.groundMeters).toBe(0)
    expect(terrainAnchor(-5, 1)?.groundMeters).toBe(-5)
  })

  test('rejects invalid coordinates and height inputs', () => {
    expect(validMapCoordinate(14.16, 57.78)).toBe(true)
    expect(validMapCoordinate(14, 90)).toBe(false)
    expect(validMapCoordinate(NaN, 57)).toBe(false)
    expect(terrainAnchor(NaN, 1)).toBeNull()
    expect(terrainAnchor(240, 0)).toBeNull()
    expect(terrainAnchor(240, 1, -1)).toBeNull()
  })
})
