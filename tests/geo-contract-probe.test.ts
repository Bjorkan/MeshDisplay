import {expect, test} from 'bun:test'
import {decodeTerrarium} from 'three-map-terrain'
import {
  analyticHeight,
  CROSS_POINTS,
  FIXTURE,
  latToY,
  lonToX,
  pngDecode,
  pngEncode,
  samplePoints,
  terrariumEncode,
  tileLat,
  tileLon,
  tileRgba,
} from '../scripts/geo-contract-probe'

test('analytic fixture peaks exactly over the origin', () => {
  expect(analyticHeight(FIXTURE.origin.lat, FIXTURE.origin.lon)).toBeCloseTo(
    FIXTURE.baseM + FIXTURE.hillM,
    9,
  )
  // Far field decays to the base level (5 sigma out).
  expect(analyticHeight(FIXTURE.origin.lat + 0.1, FIXTURE.origin.lon)).toBeGreaterThan(
    FIXTURE.baseM,
  )
  expect(analyticHeight(FIXTURE.origin.lat + 0.1, FIXTURE.origin.lon)).toBeLessThan(
    FIXTURE.baseM + 1,
  )
})

test('terrarium encode matches the library decoder within quantization', () => {
  for (const h of [40, 40.123, 100, 160, -50, 8848.86]) {
    const [r, g, b] = terrariumEncode(h)
    expect(Math.abs(decodeTerrarium(r, g, b) - h)).toBeLessThanOrEqual(1 / 512 + 1e-9)
  }
})

test('tile math contains the origin and tile bounds invert', () => {
  for (const z of [9, 14, 15]) {
    const x = lonToX(FIXTURE.origin.lon, z)
    const y = latToY(FIXTURE.origin.lat, z)
    expect(tileLon(x, z, 0)).toBeLessThanOrEqual(FIXTURE.origin.lon)
    expect(tileLon(x, z, 1)).toBeGreaterThanOrEqual(FIXTURE.origin.lon)
    expect(tileLat(y, z, 0)).toBeGreaterThanOrEqual(FIXTURE.origin.lat)
    expect(tileLat(y, z, 1)).toBeLessThanOrEqual(FIXTURE.origin.lat)
  }
})

test('PNG round-trips exact bytes', () => {
  const px = new Uint8Array([1, 2, 3, 255, 250, 251, 252, 128, 0, 0, 0, 0, 255, 255, 255, 255])
  for (const filter of [0, 1, 2, 3, 4]) {
    const rt = pngDecode(pngEncode(2, 2, px, filter))
    expect(rt.w).toBe(2)
    expect(rt.h).toBe(2)
    expect(Array.from(rt.rgba)).toEqual(Array.from(px))
  }
})

test('served tile bytes decode to the analytic field', () => {
  const z = 14
  const x = lonToX(FIXTURE.origin.lon, z)
  const y = latToY(FIXTURE.origin.lat, z)
  const back = pngDecode(pngEncode(FIXTURE.tilePx, FIXTURE.tilePx, tileRgba(z, x, y)))
  expect(back.w).toBe(FIXTURE.tilePx)
  let maxErr = 0
  for (let j = 0; j < FIXTURE.tilePx; j += 32) {
    for (let i = 0; i < FIXTURE.tilePx; i += 32) {
      const o = (j * FIXTURE.tilePx + i) * 4
      const decoded = decodeTerrarium(back.rgba[o], back.rgba[o + 1], back.rgba[o + 2])
      const expected = analyticHeight(
        tileLat(y, z, (j + 0.5) / FIXTURE.tilePx),
        tileLon(x, z, (i + 0.5) / FIXTURE.tilePx),
      )
      maxErr = Math.max(maxErr, Math.abs(decoded - expected))
    }
  }
  expect(maxErr).toBeLessThanOrEqual(0.01)
})

test('cross points are fixed WGS84 near the origin with analytic heights', () => {
  expect(CROSS_POINTS.length).toBe(5)
  expect(CROSS_POINTS[0].lat).toBe(FIXTURE.origin.lat)
  expect(CROSS_POINTS[0].lon).toBe(FIXTURE.origin.lon)
  for (const p of CROSS_POINTS) {
    expect(p.h).toBeCloseTo(analyticHeight(p.lat, p.lon), 12)
  }
})

test('sample grid covers the 3x3 neighbourhood', () => {
  const pts = samplePoints(9)
  expect(pts.length).toBe(18)
  const cx = lonToX(FIXTURE.origin.lon, 9)
  const cy = latToY(FIXTURE.origin.lat, 9)
  for (const p of pts) {
    const dx = lonToX(p.lon, 9) - cx
    const dy = latToY(p.lat, 9) - cy
    expect(Math.abs(dx)).toBeLessThanOrEqual(1)
    expect(Math.abs(dy)).toBeLessThanOrEqual(1)
  }
})
