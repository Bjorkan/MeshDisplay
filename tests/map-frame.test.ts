import {expect, test} from 'bun:test'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, mapConfigSchema} from '../src/shared/mapConfig'

const config = {
  terrainEnabled: true,
  vectorEnabled: true,
  demUrl: DEFAULT_DEM_URL,
  vectorUrl: DEFAULT_VECTOR_URL,
  demAttribution: 'DEM fixture',
  vectorAttribution: 'Vector fixture',
  exaggeration: 1.5,
}

test('map configuration validates sources and ignores retired settings', () => {
  expect(mapConfigSchema.parse(config).exaggeration).toBe(1.5)
  expect(mapConfigSchema.parse({...config, terrainEnabled: false}).terrainEnabled).toBe(false)
  expect(mapConfigSchema.parse({...config, woodlandUrl: 'ignored'})).not.toHaveProperty(
    'woodlandUrl',
  )
  expect(() => mapConfigSchema.parse({...config, exaggeration: 0})).toThrow()
  expect(() =>
    mapConfigSchema.parse({...config, demUrl: 'https://secret:pass@example.com/tiles'}),
  ).toThrow()
})
