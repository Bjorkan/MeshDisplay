import {expect, test} from 'bun:test'
import {
  BUILDING_COLORS,
  chooseBuildings,
  outerRings,
  nonOverlappingBuildings,
  quantizePalette,
  RETRO_PALETTE,
  retroBuilding,
  retroElevation,
} from '../src/engine/miniature/retro'
import {buildingGeometry} from '../src/engine/miniature/buildingGeometry'

test('retro palette is categorical and opaque', () => {
  const pixels = new Uint8ClampedArray([118, 164, 127, 255, 119, 163, 128, 240, 55, 124, 156, 255])
  expect([...quantizePalette(pixels)]).toEqual([
    118, 164, 127, 255, 118, 164, 127, 255, 55, 124, 156, 255,
  ])
  expect(Object.keys(RETRO_PALETTE)).toHaveLength(10)
})

test('height steps preserve sea level and bound city rounding error', () => {
  expect(retroElevation(0, 14)).toBe(0)
  expect(retroElevation(157, 14)).toBe(156)
  expect(retroElevation(-7, 14)).toBe(-8)
  expect(retroElevation(157, 9)).toBe(160)
  for (let height = -100; height < 1000; height += 0.7) {
    expect(Math.abs(retroElevation(height, 14) - height)).toBeLessThanOrEqual(2)
  }
})

test('oriented houses preserve their centre and choose simple roofs', () => {
  const theta = Math.PI / 4
  const points = [
    [-0.01, -0.02],
    [0.01, -0.02],
    [0.01, 0.02],
    [-0.01, 0.02],
  ].map(([x, z]) => ({
    x: 0.5 + Math.cos(theta) * x + Math.sin(theta) * z,
    y: 0.5 - Math.sin(theta) * x + Math.cos(theta) * z,
  }))
  const b = retroBuilding([points], 1000, {render_height: 10, roof_shape: 'gabled'})!
  expect(b.u).toBeCloseTo(0.5, 8)
  expect(b.v).toBeCloseTo(0.5, 8)
  expect(b.width * 1000).toBeCloseTo(19.8)
  expect(b.depth * 1000).toBeCloseTo(39.6)
  expect(b.height).toBe(9)
  expect(b.roof).toBe('gable')
  expect(b.color).toBeLessThan(BUILDING_COLORS.length)
  expect(retroBuilding([points], 1000, {roof_shape: 'flat'})?.roof).toBe('flat')
  expect(retroBuilding([], 1000, {})).toBeNull()
})

test('building budget samples across the chunk', () => {
  const building = {
    width: 0.02,
    depth: 0.03,
    height: 9,
    rotation: 0,
    roof: 'flat' as const,
    color: 0,
  }
  const dense = Array.from({length: 100}, (_, i) => ({...building, u: 0.05 + i / 1000, v: 0.1}))
  const other = {...building, u: 0.9, v: 0.9}
  const chosen = chooseBuildings([...dense, other], 4)
  expect(chosen).toHaveLength(4)
  expect(chosen).toContain(other)
})

test('shared building archetypes have a fixed triangle budget and correct height anchors', () => {
  for (const [roof, triangles] of [
    ['flat', 12],
    ['gable', 16],
  ] as const) {
    const geometry = buildingGeometry(roof)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox?.min.y).toBe(0)
    expect(geometry.boundingBox?.max.y).toBe(1)
    expect((geometry.index?.count ?? geometry.getAttribute('position').count) / 3).toBe(triangles)
    expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count)
    geometry.dispose()
  }
})

test('small and large real footprints survive and multipolygon holes are ignored', () => {
  const ring = (u: number, v: number, w: number, d: number) => [
    {x: u, y: v},
    {x: u + w, y: v},
    {x: u + w, y: v + d},
    {x: u, y: v + d},
  ]
  const small = ring(0.1, 0.1, 0.001, 0.002)
  const large = ring(0.3, 0.3, 0.3, 0.2)
  expect(retroBuilding([small], 1000, {})).not.toBeNull()
  expect(retroBuilding([large], 1000, {})).not.toBeNull()
  expect(outerRings([small, ring(0.1, 0.1, 0.0001, 0.0001).reverse(), large])).toEqual([
    small,
    large,
  ])
})

test('roads and neutral built-up areas have no strong yellow bias', () => {
  for (const hex of [
    RETRO_PALETTE.road,
    RETRO_PALETTE.mainRoad,
    RETRO_PALETTE.settlement,
    RETRO_PALETTE.industry,
  ]) {
    const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(10)
  }
})

test('daylight palette keeps neutral structures neutral and vegetation green, not ochre', () => {
  for (const hex of [
    RETRO_PALETTE.ground,
    RETRO_PALETTE.meadow,
    RETRO_PALETTE.woodland,
    RETRO_PALETTE.park,
  ]) {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    expect(g).toBeGreaterThan(r)
    expect(g).toBeGreaterThan(b)
    expect(b).toBeGreaterThan(r)
  }
  for (const hex of [
    BUILDING_COLORS[0],
    BUILDING_COLORS[1],
    BUILDING_COLORS[3],
    RETRO_PALETTE.footprint,
  ]) {
    const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(12)
  }
})

test('concave and clipped footprints never expand into a courtyard or neighbouring tile', () => {
  const l = [
    {x: 0.1, y: 0.1},
    {x: 0.3, y: 0.1},
    {x: 0.3, y: 0.15},
    {x: 0.15, y: 0.15},
    {x: 0.15, y: 0.3},
    {x: 0.1, y: 0.3},
  ]
  expect(retroBuilding([l], 1000, {})).toBeNull()
  const crossing = [
    {x: 0.95, y: 0.1},
    {x: 1.02, y: 0.1},
    {x: 1.02, y: 0.2},
    {x: 0.95, y: 0.2},
  ]
  const b = retroBuilding([crossing], 1000, {})!
  expect(b).not.toBeNull()
  const extent =
    (Math.abs(Math.cos(b.rotation)) * b.width + Math.abs(Math.sin(b.rotation)) * b.depth) / 2
  expect(b.u + extent).toBeLessThanOrEqual(1)
})
test('building parts and duplicate footprints never render overlapping boxes', () => {
  const a = {
    u: 0.4,
    v: 0.4,
    width: 0.1,
    depth: 0.08,
    height: 9,
    rotation: 0,
    roof: 'flat' as const,
    color: 0,
  }
  const b = {...a, u: 0.43, rotation: Math.PI / 4, height: 12}
  const c = {...a, u: 0.7}
  const result = nonOverlappingBuildings([a, {...a}, b, c], 10)
  expect(result).toHaveLength(2)
  expect(result).toContain(c)
})
