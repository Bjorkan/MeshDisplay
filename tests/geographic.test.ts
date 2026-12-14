import {expect, test} from 'bun:test'
import {
  EARTH_CIRCUMFERENCE_M,
  clampLat,
  exaggerateHeightM,
  haversineDistanceM,
  isValidOrigin,
  legacyUnitsToMeters,
  localMetersToWgs84,
  metersToLegacyUnits,
  tileWidthMeters,
  wgs84ToLocalMeters,
  wrapLon,
  wrapLongitudeDelta,
  zoomForSiteRadius,
} from '../src/engine/geo/geographic'

const JKG = {lat: 57.7826, lon: 14.1618, radiusKm: 50}

test('local meters round-trip around the site origin', () => {
  const m = wgs84ToLocalMeters(14.3, 57.9, JKG)
  expect(m.eastM).toBeGreaterThan(0)
  expect(m.northM).toBeGreaterThan(0)
  const back = localMetersToWgs84(m, JKG)
  expect(back.lon).toBeCloseTo(14.3, 6)
  expect(back.lat).toBeCloseTo(57.9, 6)
  const origin = wgs84ToLocalMeters(JKG.lon, JKG.lat, JKG)
  expect(origin.eastM).toBeCloseTo(0, 9)
  expect(origin.northM).toBeCloseTo(0, 9)
})

test('antimeridian deltas stay small and lon wraps', () => {
  expect(wrapLongitudeDelta(190)).toBeCloseTo(-170, 9)
  expect(wrapLongitudeDelta(-190)).toBeCloseTo(170, 9)
  expect(wrapLon(190)).toBeCloseTo(-170, 9)
  expect(wrapLon(-540)).toBeCloseTo(-180, 9)
  const a = wgs84ToLocalMeters(179.9, 0, {lat: 0, lon: -179.9, radiusKm: 50})
  expect(Math.abs(a.eastM)).toBeLessThan(50000)
})

test('latitude clamps to Web Mercator domain', () => {
  expect(clampLat(90)).toBeCloseTo(85.05112877980659, 9)
  expect(clampLat(-100)).toBeCloseTo(-85.05112877980659, 9)
})

test('haversine matches a known Jönköping leg', () => {
  // ~13 km north, ~8 km east: straight-line ~15 km.
  const d = haversineDistanceM({lat: 57.7826, lon: 14.1618}, {lat: 57.9, lon: 14.3})
  expect(d).toBeGreaterThan(14000)
  expect(d).toBeLessThan(17000)
})

test('tile width halves per zoom and zoom covers the site', () => {
  const w9 = tileWidthMeters(JKG.lat, 9)
  const w10 = tileWidthMeters(JKG.lat, 10)
  expect(w9 / w10).toBeCloseTo(2, 9)
  expect(w9).toBeGreaterThan(30000)
  expect(w9).toBeLessThan(60000)
  const z = zoomForSiteRadius(50, JKG.lat, 3, 15)
  expect(z).toBeGreaterThanOrEqual(8)
  expect(z).toBeLessThanOrEqual(10)
  const coverage = tileWidthMeters(JKG.lat, z) * 3
  expect(coverage).toBeGreaterThanOrEqual(50 * 2 * 1000)
  // World-wide site degrades to zoom 0, never negative.
  expect(zoomForSiteRadius(250, 0, 3, 15)).toBeGreaterThanOrEqual(0)
  expect(EARTH_CIRCUMFERENCE_M).toBeGreaterThan(40000000)
})

test('legacy unit bridge and exaggeration stay explicit', () => {
  expect(metersToLegacyUnits(1000)).toBeCloseTo(1, 9)
  expect(legacyUnitsToMeters(2)).toBeCloseTo(2000, 9)
  expect(exaggerateHeightM(100, 3)).toBeCloseTo(300, 9)
})

test('origin validation rejects poles, NaN and bad radii', () => {
  expect(isValidOrigin(JKG)).toBe(true)
  expect(isValidOrigin({lat: 86, lon: 0, radiusKm: 50})).toBe(false)
  expect(isValidOrigin({lat: 0, lon: 0, radiusKm: 0})).toBe(false)
  expect(isValidOrigin({lat: Number.NaN, lon: 0, radiusKm: 50})).toBe(false)
})
