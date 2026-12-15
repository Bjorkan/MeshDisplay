import {expect, test} from 'bun:test'
import {archiveSource, landscapeStyle} from '../src/engine/map/style'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, mapConfigSchema} from '../src/shared/mapConfig'

test('woodland and infrastructure are direct native vector sources', () => {
  const config = mapConfigSchema.parse({
    quality: 'quality',
    terrainEnabled: true,
    vectorEnabled: true,
    demUrl: DEFAULT_DEM_URL,
    vectorUrl: DEFAULT_VECTOR_URL,
    demAttribution: 'DEM',
    vectorAttribution: 'Vector',
    exaggeration: 1,
    woodlandUrl: 'https://example.com/forest.pmtiles',
    infrastructureUrl: 'https://example.com/base.json',
  })
  const style = landscapeStyle(config)
  expect(style.sources.woodland).toMatchObject({
    type: 'vector',
    url: 'pmtiles://https://example.com/forest.pmtiles',
  })
  expect(style.sources['environment-infrastructure']).toMatchObject({
    type: 'vector',
    url: 'https://example.com/base.json',
  })
  expect(archiveSource('https://example.com/base.json')).toBe('https://example.com/base.json')
})

test('buildings are a single OpenFreeMap wall system', () => {
  const config = mapConfigSchema.parse({
    quality: 'quality',
    terrainEnabled: true,
    vectorEnabled: true,
    demUrl: DEFAULT_DEM_URL,
    vectorUrl: DEFAULT_VECTOR_URL,
    demAttribution: 'DEM',
    vectorAttribution: 'Vector',
    exaggeration: 1,
  })
  const style = landscapeStyle(config)
  expect(style.layers.some((layer) => layer.id === 'building-blocks')).toBe(true)
  expect(style.layers.some((layer) => layer.id === 'detailed-walls')).toBe(false)
  expect('detailed-buildings' in (style.sources || {})).toBe(false)
})

test('performance profile supports optional terrain and uses native building footprints', () => {
  const config = mapConfigSchema.parse({
    quality: 'performance',
    terrainEnabled: true,
    vectorEnabled: true,
    woodlandUrl: 'https://example.com/woodland.pmtiles',
    infrastructureUrl: 'https://example.com/infrastructure.pmtiles',
    demUrl: DEFAULT_DEM_URL,
    vectorUrl: DEFAULT_VECTOR_URL,
    demAttribution: 'DEM',
    vectorAttribution: 'Vector',
    exaggeration: 1,
  })
  const style = landscapeStyle(config)
  expect(style.terrain).toBeDefined()
  expect(style.sources.woodland).toBeUndefined()
  expect(style.sources['environment-infrastructure']).toBeUndefined()
  expect(style.sources['relief-elevation']).toBeUndefined()
  expect(style.layers.some((layer) => layer.id === 'building-blocks')).toBe(false)
  expect(style.layers.some((layer) => layer.id === 'building-footprints')).toBe(true)
  expect(style.layers.some((layer) => layer.id === 'map-pois')).toBe(false)
  expect(style.sources.landscape).toMatchObject({maxzoom: 14})
  expect(style.sources.elevation).toMatchObject({maxzoom: 13})
})
