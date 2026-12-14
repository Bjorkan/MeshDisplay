import {expect, test} from 'bun:test'
import {hasUsableGround, terrainRenderSource} from '../src/engine/terrain/readiness'

test('zero or failed ground coverage is not usable even after init resolves', () => {
  expect(hasUsableGround(() => undefined)).toBe(false)
  expect(hasUsableGround(() => null)).toBe(false)
  expect(
    hasUsableGround(() => {
      throw new Error('Tile unavailable')
    }),
  ).toBe(false)
})

test('ground coverage requires finite coordinates, including legitimate zero height', () => {
  expect(hasUsableGround(() => ({x: 0, y: 0, z: 0}))).toBe(true)
  expect(hasUsableGround(() => ({x: 0, y: 0, z: -5}))).toBe(true)
  expect(hasUsableGround(() => ({x: NaN, y: 0, z: 0}))).toBe(false)
  expect(hasUsableGround(() => ({x: 0, y: Infinity, z: 0}))).toBe(false)
  expect(hasUsableGround(() => ({x: 0, y: 0, z: NaN}))).toBe(false)
})

test('fallback is selected until the tile map has usable coverage', () => {
  expect(terrainRenderSource(false, false)).toBe('flat')
  expect(terrainRenderSource(false, true)).toBe('grid')
  expect(terrainRenderSource(true, true)).toBe('tiles')
  expect(terrainRenderSource(true, false)).toBe('tiles')
})
