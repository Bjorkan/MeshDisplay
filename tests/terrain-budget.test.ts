import {expect, test} from 'bun:test'
import {configureTerrainBudget} from '../src/engine/map/terrainBudget'

test('pinned MapLibre drape budget reduces texture pixels without changing terrain', () => {
  const terrain = {meshSize: 128, exaggeration: 1.5, tileManager: {tileSize: 1024}}
  const renderer = {terrain, rttSize: 2048}
  expect(configureTerrainBudget('6.22.0', terrain, renderer, 512)).toEqual({
    drapeSize: 512,
    nativeDrapeSize: 2048,
  })
  expect(renderer.rttSize).toBe(512)
  expect(terrain).toEqual({meshSize: 128, exaggeration: 1.5, tileManager: {tileSize: 1024}})
})

test('quality stays native and unknown versions or renderer shapes fail open', () => {
  const terrain = {}
  const renderer = {terrain, rttSize: 2048}
  expect(configureTerrainBudget('6.22.0', terrain, renderer, undefined)?.drapeSize).toBe(2048)
  expect(configureTerrainBudget('6.23.0', terrain, renderer, 512)?.drapeSize).toBe(2048)
  expect(configureTerrainBudget('6.22.0', {}, renderer, 512)).toBeNull()
  expect(configureTerrainBudget('6.22.0', terrain, null, 512)).toBeNull()
  expect(renderer.rttSize).toBe(2048)
})
